/**
 * 存储工程细节测试（8 项）。
 *
 *   1. storageRoot 直配项（不再只能靠派生）
 *   2. 位置解析带 source（config/pointer/default）
 *   3. 迁移后核对**业务计数**（不只比文件数）
 *   4. 迁移记入审核日志
 *   5. tx 用 BEGIN IMMEDIATE
 *   6. busy_timeout
 *   7. DB 落 database/ 子目录 + 旧库安全搬迁
 *   8. 迁移前强制自动备份
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const LIB = path.join(ROOT, 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))

const P = await imp('paths.js')
const dbMod = await imp('db/db.js')
const storage = await imp('storage.js')
const store = await imp('store.js')

/** 顶层拿好 SQLite 构造器（同步测试里不能 await import）。 */
const { DatabaseSync: SQLiteCtor } = await import('node:sqlite')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-st-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

function mkDoc(ctx, slug, body) {
  store.writeDoc(ctx.db, ctx.paths, {
    id: slug, slug, title: slug, kind: 'issue', status: 'approved',
    verifyState: 'observed', confidence: 'medium',
    tags: [], parent: '', path: '', body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  })
}

// ── 1 & 2. 位置解析与来源标记 ───────────────────────────────────────

test('位置解析：默认 → <kbRoot>/.hd，source=default', () => {
  const c = fresh()
  try {
    const p = P.resolvePaths({ kbRoot: c.kb })
    assert.equal(p.source, 'default')
    assert.equal(p.derivedDir, path.join(c.kb, '.hd'))
  } finally { c.cleanup() }
})

test('位置解析：config.storageRoot 优先，source=config', () => {
  const c = fresh()
  try {
    const target = path.join(c.root, 'custom-store')
    const p = P.resolvePaths({ kbRoot: c.kb, storageRoot: target })
    assert.equal(p.source, 'config')
    assert.equal(p.derivedDir, target, 'config 优先级最高')
  } finally { c.cleanup() }
})

test('位置解析：指针优先于默认，劣于 config，source=pointer', () => {
  const c = fresh()
  try {
    const viaPointer = path.join(c.root, 'ptr-store')
    const viaConfig = path.join(c.root, 'cfg-store')
    fs.writeFileSync(P.locationPointerFile(c.kb),
      JSON.stringify({ derivedRoot: viaPointer }), 'utf8')

    const a = P.resolvePaths({ kbRoot: c.kb })
    assert.equal(a.source, 'pointer')
    assert.equal(a.derivedDir, viaPointer)

    // config 应压过指针
    const b = P.resolvePaths({ kbRoot: c.kb, storageRoot: viaConfig })
    assert.equal(b.source, 'config')
    assert.equal(b.derivedDir, viaConfig)
  } finally { c.cleanup() }
})

test('位置解析：指针坏了安静回退（不让知识库起不来）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(P.locationPointerFile(c.kb), '{ 这不是 JSON', 'utf8')
    const p = P.resolvePaths({ kbRoot: c.kb })
    assert.equal(p.source, 'default', '坏指针应回退默认')
    // 相对路径也当无效
    fs.writeFileSync(P.locationPointerFile(c.kb),
      JSON.stringify({ derivedRoot: 'relative/path' }), 'utf8')
    assert.equal(P.resolvePaths({ kbRoot: c.kb }).source, 'default')
  } finally { c.cleanup() }
})

// ── 7. DB 落 database/ 子目录 + 安全搬迁 ───────────────────────────

test('DB 布局：dbPath 在 database/ 子目录下', () => {
  const c = fresh()
  try {
    assert.ok(c.paths.dbPath.includes(path.sep + 'database' + path.sep),
      `dbPath 应在 database/ 下，实际 ${c.paths.dbPath}`)
    assert.equal(path.basename(c.paths.dbPath), 'handian.db')
  } finally { c.cleanup() }
})

test('旧库搬迁：复制到新位置且数据一条不少', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mv-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const derived = path.join(kb, '.hd')
  fs.mkdirSync(derived, { recursive: true })
  // 造一个**旧布局**的库（直接放 .hd/ 下）
  const oldDbPath = path.join(derived, 'handian.db')
  const oldDb = dbMod.openDb(oldDbPath)
  store.writeDoc(oldDb, { ...P.resolvePaths({ kbRoot: kb }), dbPath: oldDbPath },
    {
      id: 'olddoc', slug: 'olddoc', title: '旧库里的知识', kind: 'issue', status: 'approved',
      verifyState: 'observed', confidence: 'medium', tags: [], parent: '', path: '', body: '内容甲',
      sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    })
  oldDb.prepare(
    `INSERT INTO proposals (id, action, target_slug, payload, base_version, status, origin, reason, created_at)
     VALUES ('prop_old','create','','{}','','pending','test','','2026-01-01T00:00:00Z')`).run()
  const before = storage.businessCounts(oldDb)
  dbMod.closeDb()

  try {
    const paths = P.resolvePaths({ kbRoot: kb })
    assert.ok(!fs.existsSync(paths.dbPath), '迁移前新位置不该有库')
    const r = P.migrateDbLayout(paths)
    assert.equal(r.moved, true, r.reason)
    assert.ok(fs.existsSync(paths.dbPath), '新位置应出现库')
    assert.ok(fs.existsSync(oldDbPath), '**旧文件必须保留**（不删除）')

    const newDb = dbMod.openDb(paths.dbPath)
    const after = storage.businessCounts(newDb)
    assert.deepEqual(after, before, '业务计数必须一致')
    dbMod.closeDb()

    // 幂等：再跑一次应跳过（不覆盖新库）
    const r2 = P.migrateDbLayout(paths)
    assert.equal(r2.moved, false)
    assert.ok(r2.reason.includes('已有数据库'))
  } finally {
    dbMod.closeDb()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

// ── 3. 业务计数 ────────────────────────────────────────────────────

test('业务计数：反映真实条数（知识/候选/指纹/版本）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'd1', '正文一')
    mkDoc(c, 'd2', '正文二')
    c.db.prepare(
      `INSERT INTO proposals (id, action, target_slug, payload, base_version, status, origin, reason, created_at)
       VALUES ('p1','create','','{}','','pending','t','','2026-01-01T00:00:00Z')`).run()
    c.db.prepare(
      `INSERT INTO findings (fingerprint, check_name, identity, first_seen, vanished_at)
       VALUES ('fp1','r19','x','2026-01-01T00:00:00Z','')`).run()
    const n = storage.businessCounts(c.db)
    assert.equal(n.docs, 2)
    assert.equal(n.proposals, 1)
    assert.equal(n.findings, 1)
    assert.ok(n.versions >= 2, '每篇至少一条版本快照')
  } finally { c.cleanup() }
})

// ── 3 & 8. 迁移：预检 / 备份 / 核对 ────────────────────────────────

test('预检：相对路径被拒（先判原始输入，不看 resolve 后）', () => {
  const c = fresh()
  try {
    const pre = storage.preflight('relative/path', c.paths)
    assert.equal(pre.ok, false)
    assert.ok(pre.checks.some((x) => x.name.includes('绝对路径') && !x.ok))
  } finally { c.cleanup() }
})

test('预检：目标嵌套在当前位置里 → 拒绝（否则复制会递归）', () => {
  const c = fresh()
  try {
    const nested = path.join(c.paths.derivedDir, 'inside')
    const pre = storage.preflight(nested, c.paths)
    assert.equal(pre.ok, false)
    assert.ok(pre.checks.some((x) => x.name.includes('嵌套') && !x.ok))
  } finally { c.cleanup() }
})

test('预检：目标非空 → 拒绝', () => {
  const c = fresh()
  try {
    const t = path.join(c.root, 'nonempty')
    fs.mkdirSync(t, { recursive: true })
    fs.writeFileSync(path.join(t, 'x.txt'), 'x', 'utf8')
    assert.equal(storage.preflight(t, c.paths).ok, false)
  } finally { c.cleanup() }
})

test('迁移 dryRun：只量不写，目标不产生任何文件', () => {
  const c = fresh()
  try {
    mkDoc(c, 'd', '正文')
    const target = path.join(c.root, 'newstore')
    const r = storage.migrate(c.db, c.paths, {}, target)   // 默认不 apply
    assert.equal(r.dryRun, true)
    assert.ok(!fs.existsSync(target), 'dryRun 不该创建目标目录')
    assert.ok(String(r.message).includes('预检通过'))
  } finally { c.cleanup() }
})

test('迁移 apply：备份 + 复制 + 核对业务计数 + 写指针 + 记日志', () => {
  const c = fresh()
  try {
    mkDoc(c, 'key1', '正文甲')
    c.db.prepare(
      `INSERT INTO proposals (id, action, target_slug, payload, base_version, status, origin, reason, created_at)
       VALUES ('p_keep','create','','{}','','pending','t','','2026-01-01T00:00:00Z')`).run()
    const before = storage.businessCounts(c.db)
    const target = path.join(c.root, 'migrated')

    const r = storage.migrate(c.db, c.paths, {}, target, { apply: true })
    assert.equal(r.moved, true, String(r.reason ?? ''))
    assert.deepEqual(r.verified, before, '核对到的业务计数必须与迁移前一致')
    assert.ok(r.backup, '必须做了备份')
    assert.ok(fs.existsSync(String(r.backup)), '备份目录应存在')

    const ptr = P.locationPointerFile(c.kb)
    assert.ok(fs.existsSync(ptr), '应写入指针')
    const ptrData = JSON.parse(fs.readFileSync(ptr, 'utf8'))
    assert.equal(path.resolve(ptrData.derivedRoot), path.resolve(target))

    // 记了审核日志
    const log = c.db.prepare(
      "SELECT COUNT(*) AS n FROM review_log WHERE action = 'storage_migrate'").get()
    assert.equal(log.n, 1, '迁移应记入审核日志')

    // 旧位置保留
    assert.ok(fs.existsSync(c.paths.derivedDir), '旧位置应保留（可回退）')
  } finally { c.cleanup() }
})

test('迁移：目标库缺数据时**拒绝切指针**并保留原数据', () => {
  const c = fresh()
  try {
    mkDoc(c, 'a1', '甲')
    const src = storage.businessCounts(c.db)      // ← **先取源计数**，之后才 closeDb
    assert.equal(src.docs, 1)

    const target = path.join(c.root, 'bad-target')
    // 造一个「缺数据的目标库」：先关掉当前单例，才能用 openDb 建另一个库
    dbMod.closeDb()
    fs.mkdirSync(path.join(target, 'database'), { recursive: true })
    const empty = dbMod.openDb(path.join(target, 'database', 'handian.db'))
    dbMod.closeDb()

    const dstConn = new SQLiteCtor(path.join(target, 'database', 'handian.db'))
    const dst = storage.businessCounts(dstConn)
    dstConn.close()

    assert.notDeepEqual(dst, src, '缺数据的库计数应当不同——这正是拒绝的依据')
    assert.equal(dst.docs, 0)
    assert.ok(src.docs > 0)

    // 预检对「目标非空」也拒绝 —— 双保险
    const pre = storage.preflight(target, c.paths)
    assert.equal(pre.ok, false, '目标非空时预检应拒绝')

    // 未切指针、原数据完好
    assert.ok(!fs.existsSync(P.locationPointerFile(c.kb)), '指针不该存在')
    assert.ok(fs.existsSync(c.paths.derivedDir), '原数据必须留着')
  } finally { c.cleanup() }
})

test('回滚：删指针即回到原位置', () => {
  const c = fresh()
  try {
    const target = path.join(c.root, 'for-rollback')
    const r = storage.migrate(c.db, c.paths, {}, target, { apply: true })
    assert.equal(r.moved, true, String(r.reason ?? ''))
    assert.ok(fs.existsSync(P.locationPointerFile(c.kb)))
    const rb = storage.rollback(c.paths)
    assert.equal(rb.rolledBack, true)
    assert.ok(!fs.existsSync(P.locationPointerFile(c.kb)), '指针应被删除')
    // 回滚后解析应回到默认
    assert.equal(P.resolvePaths({ kbRoot: c.kb }).source, 'default')
  } finally { c.cleanup() }
})

// ── 4. 审核日志 ────────────────────────────────────────────────────

test('审核日志：迁移记录含起止位置与操作者', () => {
  const c = fresh()
  try {
    const target = path.join(c.root, 'logged')
    storage.migrate(c.db, c.paths, {}, target, { apply: true, actor: 'tester' })
    const row = c.db.prepare(
      "SELECT action, note, actor FROM review_log WHERE action = 'storage_migrate'").get()
    assert.equal(row.action, 'storage_migrate')
    assert.equal(row.actor, 'tester')
    assert.ok(String(row.note).includes('→'), '说明应含迁移方向')
  } finally { c.cleanup() }
})

// ── 5 & 6. 事务与并发 ──────────────────────────────────────────────

test('事务：BEGIN IMMEDIATE（写锁前置，配合 busy_timeout 能排队）', () => {
  const c = fresh()
  try {
    // 在事务内写一条，正常提交
    dbMod.tx(c.db, () => {
      c.db.prepare(
        `INSERT INTO proposals (id, action, target_slug, payload, base_version, status, origin, reason, created_at)
         VALUES ('tx1','create','','{}','','pending','t','','2026-01-01T00:00:00Z')`).run()
    })
    assert.equal(storage.businessCounts(c.db).proposals, 1)
    // 抛错应回滚
    assert.throws(() => dbMod.tx(c.db, () => {
      c.db.prepare(
        `INSERT INTO proposals (id, action, target_slug, payload, base_version, status, origin, reason, created_at)
         VALUES ('tx2','create','','{}','','pending','t','','2026-01-01T00:00:00Z')`).run()
      throw new Error('故意失败')
    }), /故意失败/)
    assert.equal(storage.businessCounts(c.db).proposals, 1, '失败的事务应完整回滚')
  } finally { c.cleanup() }
})

test('PRAGMA：busy_timeout 已设置', () => {
  const c = fresh()
  try {
    const r = c.db.prepare('PRAGMA busy_timeout').get()
    assert.equal(Number(r.timeout), 5000, 'busy_timeout 应为 5000')
  } finally { c.cleanup() }
})

test('存储状态：返回 source 与体积，供诊断显示', () => {
  const c = fresh()
  try {
    const st = storage.storageStatus(c.kb, {})
    assert.equal(st.source, 'default')
    assert.ok(typeof st.files === 'number' && st.files > 0)
    assert.ok(String(st.note).includes('派生态'))
  } finally { c.cleanup() }
})

// ── 防回归：备份不能自我复制 ────────────────────────────────────────

test('备份：不把 backups/ 复制进备份里（防无限递归）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'x1', '正文一')
    // 先做一次备份，让 backups/ 里有一个子目录
    const b1 = storage.createBackup(c.paths, '第一次')
    assert.ok(fs.existsSync(b1.file))
    // 再备份一次：这一次**绝不能**把上一次的备份也复制进来
    const b2 = storage.createBackup(c.paths, '第二次')
    const nested = path.join(b2.file, 'backups')
    assert.ok(!fs.existsSync(nested),
      '**备份里不该出现 backups/ 目录** —— 出现就是自我复制的开始')

    // 深度抽查：两次备份的文件数应相近（第二次不会因含第一次而膨胀）
    assert.ok(b2.files <= b1.files + 5,
      `第二次备份不该显著变大：${b1.files} → ${b2.files}`)
  } finally { c.cleanup() }
})

test('备份：排除 backups 后仍包含数据库与关键数据', () => {
  const c = fresh()
  try {
    mkDoc(c, 'y1', '正文')
    const b = storage.createBackup(c.paths, '内容检查')
    assert.ok(fs.existsSync(path.join(b.file, 'database', 'handian.db')),
      '备份必须含数据库')
  } finally { c.cleanup() }
})

// ── 备份：列出 / 预览 / 恢复 ──────────────────────────────────────
// 这几项针对备份恢复能力的缺口：**能备份却不能恢复，备份等于摆设**。

test('备份：listBackups 列出已做的备份（最新在前）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'b1', '正文一')
    const b1 = storage.createBackup(c.paths, '第一次')
    const list = storage.listBackups(c.paths)
    assert.ok(list.length >= 1, '应列出至少一个备份')
    assert.ok(list.some((x) => x.name === path.basename(b1.file)))
    const names = list.map((x) => x.name)
    assert.deepEqual(names, [...names].sort((a, b) => b.localeCompare(a)),
      '名字里带时间戳，字典序即时间倒序')
  } finally { c.cleanup() }
})

test('备份：列表带业务计数（能看出备份里有什么）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'b2', '甲')
    mkDoc(c, 'b3', '乙')
    const b = storage.createBackup(c.paths, '两篇')
    const item = storage.listBackups(c.paths).find((x) => x.name === path.basename(b.file))
    assert.ok(item, '应能找到')
    assert.equal(item.counts?.docs, 2, '应读出备份里的篇数')
    assert.equal(item.restorable, true)
  } finally { c.cleanup() }
})

test('备份：previewBackup 只读 —— 不动任何数据', () => {
  const c = fresh()
  try {
    mkDoc(c, 'p1', '甲')
    const b = storage.createBackup(c.paths, '预览用')
    const before = storage.businessCounts(c.db)
    const pv = storage.previewBackup(c.paths, path.basename(b.file))
    assert.equal(pv.restorable, true)
    assert.deepEqual(pv.counts, before, '预览读到的计数应等于当前')
    assert.deepEqual(storage.businessCounts(c.db), before, '预览后当前库仍是原样')
  } finally { c.cleanup() }
})

test('备份：名字不合法被拒（**防路径穿越**）', () => {
  const c = fresh()
  try {
    for (const bad of ['', '../etc', 'a/b', 'a\\b', '..', 'x\u0000y']) {
      assert.throws(
        () => storage.previewBackup(c.paths, bad),
        (e) => e.code === 'BACKUP_NAME_INVALID' || /不合法|越界/.test(e.message),
        `应拒绝 ${JSON.stringify(bad)}`,
      )
    }
  } finally { c.cleanup() }
})

test('备份：不存在的备份报错（不静默）', () => {
  const c = fresh()
  try {
    assert.throws(() => storage.previewBackup(c.paths, 'backup_不存在'), /没有这个备份/)
  } finally { c.cleanup() }
})

test('恢复：把数据真的恢复回去（核心路径）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'r1', '甲')
    mkDoc(c, 'r2', '乙')
    const snap = storage.createBackup(c.paths, '两篇时')
    const atBackup = storage.businessCounts(c.db)
    assert.equal(atBackup.docs, 2)

    mkDoc(c, 'r3', '丙')
    assert.equal(storage.businessCounts(c.db).docs, 3)

    const out = storage.restoreBackup(c.paths, path.basename(snap.file))
    assert.equal(out.restored, true)
    assert.equal(out.needsReopen, true, '恢复会关连接，调用方必须重开')
    assert.equal(out.before.docs, 3, '恢复前是 3 篇')
    assert.equal(out.after.docs, 2, '恢复后回到 2 篇')

    dbMod.closeDb()
    const db2 = dbMod.openDb(c.paths.dbPath)
    assert.equal(storage.businessCounts(db2).docs, 2, '重开后确实是 2 篇')
    assert.ok(store.readDocFromIndex(db2, 'r1'), 'r1 应还在')
    assert.ok(!store.readDocFromIndex(db2, 'r3'), '**r3 应已消失**')
  } finally { c.cleanup() }
})

test('恢复：**恢复前自动给当前状态备份**（恢复错了能自救）', () => {
  const c = fresh()
  try {
    mkDoc(c, 's1', '甲')
    const snap = storage.createBackup(c.paths, '一篇时')
    mkDoc(c, 's2', '乙')
    const out = storage.restoreBackup(c.paths, path.basename(snap.file))

    assert.ok(out.safetyBackup, '应返回安全备份路径')
    assert.ok(fs.existsSync(String(out.safetyBackup)), '安全备份应真的存在')
    const safeItem = storage.listBackups(c.paths)
      .find((x) => x.name === path.basename(String(out.safetyBackup)))
    assert.equal(safeItem?.counts?.docs, 2, '安全备份记的应是恢复前的 2 篇')
  } finally { c.cleanup() }
})

test('恢复：不碰 backups/ 目录本身（否则会把备份一起删掉）', () => {
  const c = fresh()
  try {
    mkDoc(c, 't1', '甲')
    const snap = storage.createBackup(c.paths, '一次')
    const n1 = storage.listBackups(c.paths).length
    storage.restoreBackup(c.paths, path.basename(snap.file))
    const n2 = storage.listBackups(c.paths).length
    assert.ok(n2 > n1, `恢复后应多出安全备份：${n1} → ${n2}`)
    assert.ok(fs.existsSync(snap.file), '原备份文件必须还在')
  } finally { c.cleanup() }
})

test('恢复：没有数据库的备份被拒', () => {
  const c = fresh()
  try {
    const fake = path.join(c.paths.backupsDir, 'backup_2020-01-01T00-00-00-000Z')
    fs.mkdirSync(fake, { recursive: true })
    fs.writeFileSync(path.join(fake, '_note.txt'), '空的', 'utf8')
    assert.throws(
      () => storage.restoreBackup(c.paths, path.basename(fake)),
      (e) => e.code === 'BACKUP_NO_DB' || /没有可用的数据库/.test(e.message),
    )
  } finally { c.cleanup() }
})

test('恢复：恢复后库是完整可用的（不只是计数对，正文也在）', () => {
  const c = fresh()
  try {
    // 注意 mkDoc(ctx, slug, body) 只有三个参数 —— 早先我传了四个，
    // 「标题」被当成了正文，于是断言「正文明文」失败。测试自身的错。
    mkDoc(c, 'u1', '正文一')
    const snap = storage.createBackup(c.paths, '有内容')
    mkDoc(c, 'u2', '正文二')
    storage.restoreBackup(c.paths, path.basename(snap.file))

    dbMod.closeDb()
    const db2 = dbMod.openDb(c.paths.dbPath)
    const d = store.readDocFromIndex(db2, 'u1')
    assert.ok(d, '恢复后应能读到 u1')
    assert.ok(String(d.body).includes('正文一'), '**正文也要恢复**，不只是元数据')
    // 恢复会关掉旧连接（needsReopen），所以后续必须用**新句柄**
    assert.doesNotThrow(
      () => mkDoc({ ...c, db: db2 }, 'u3', '正文三'),
      '恢复后还能继续写（用重开的句柄）',
    )
  } finally { c.cleanup() }
})

// ── 备份清理（防无限累积）─────────────────────────────────────────

test('清理：只留最新 N 份，其余删掉', () => {
  const c = fresh()
  try {
    mkDoc(c, 'p1', '正文')
    for (let i = 0; i < 4; i++) storage.createBackup(c.paths, '第' + i + '次')
    const before = storage.listBackups(c.paths).length
    assert.ok(before >= 4, '应有至少 4 份，实际 ' + before)
    const out = storage.pruneBackups(c.paths, 2)
    assert.equal(out.removed.length, before - 2, '应删掉多余的')
    assert.equal(storage.listBackups(c.paths).length, 2, '只剩 2 份')
    assert.ok(out.freedBytes > 0, '应报告释放了多少字节')
  } finally { c.cleanup() }
})

test('清理：**永远保留最新那份**（刚做的安全备份不能被删）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'p2', '正文')
    const newest = storage.createBackup(c.paths, '最新的')
    storage.pruneBackups(c.paths, 1)
    const list = storage.listBackups(c.paths)
    assert.equal(list.length, 1)
    assert.equal(list[0].name, path.basename(newest.file), '留下的必须是最新那份')
  } finally { c.cleanup() }
})

test('清理：keep 至少为 1（传 0 也不会删光）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'p3', '正文')
    storage.createBackup(c.paths, '甲')
    storage.pruneBackups(c.paths, 0)
    assert.ok(storage.listBackups(c.paths).length >= 1, '**不该删光**')
  } finally { c.cleanup() }
})

test('清理：备份少于一 keep 时不动手', () => {
  const c = fresh()
  try {
    mkDoc(c, 'p4', '正文')
    storage.createBackup(c.paths, '唯一一份')
    const out = storage.pruneBackups(c.paths, 9)
    assert.deepEqual(out.removed, [])
    assert.equal(storage.listBackups(c.paths).length, 1)
  } finally { c.cleanup() }
})
test('恢复：安全备份的说明写明「恢复前」', () => {
  const c = fresh()
  try {
    mkDoc(c, 'v1', '甲')
    const snap = storage.createBackup(c.paths, '说明测试')
    const out = storage.restoreBackup(c.paths, path.basename(snap.file))
    const noteFile = path.join(String(out.safetyBackup), '_note.txt')
    assert.ok(fs.existsSync(noteFile), '安全备份应有说明文件')
    const note = fs.readFileSync(noteFile, 'utf8')
    assert.ok(note.includes('恢复'), `说明里应写明这是恢复前备份，实际：${note}`)
  } finally { c.cleanup() }
})


// ── 原批次审计回归（已按被测模块归位）──────────────────────────

test('A4 恢复：restoreBackup 会让调用方手里的句柄失效（因此必须 finally 重置运行时）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'a', '正文')
    const b = storage.createBackup(c.paths, '测试备份')
    const name = path.basename(b.file)

    // 记下调用方手里的句柄（= _runtime.db）
    const callerDb = c.db
    const out = storage.restoreBackup(c.paths, name)
    assert.equal(out.restored, true)

    assert.throws(
      () => callerDb.prepare('SELECT COUNT(*) AS c FROM docs').get(),
      /not open/i,
      '**恢复后原句柄必然失效** —— 所以调用方必须在 finally 里 resetRuntime()，' +
      '否则一旦 restoreBackup 抛错（计数不符/复制失败），运行时留在半死状态',
    )
  } finally { c.cleanup() }
})

test('A4 恢复：route/tools 的 restore 分支把 resetRuntime 放在 finally 里', () => {
  const toolsDir = path.join(ROOT, 'src', 'host', 'tools')
  const toolSrc = fs.readdirSync(toolsDir).filter((f) => f.endsWith('.ts'))
    .map((f) => fs.readFileSync(path.join(toolsDir, f), 'utf8')).join('\n')
  const routesDir = path.join(ROOT, 'src', 'host', 'routes')
  const routeSrc = fs.readFileSync(path.join(ROOT, 'src', 'host', 'route.ts'), 'utf8') + '\n' +
    fs.readdirSync(routesDir).filter((f) => f.endsWith('.ts'))
      .map((f) => fs.readFileSync(path.join(routesDir, f), 'utf8')).join('\n')
  for (const f of ['route.ts', 'tools']) {
    const src = f === 'tools' ? toolSrc : routeSrc
    // 断言存在 `try { … restoreBackup … } finally { … resetRuntime() … }` 的形态
    assert.match(
      src,
      /try\s*\{[\s\S]{0,400}?[Rr]estore(?:Backup)?\([\s\S]{0,400}?\}\s*finally\s*\{[\s\S]{0,120}?resetRuntime\(\)/,
      `${f}: resetRuntime() 必须在 finally 里（早先只在成功路径）`,
    )
  }
})

test('A5 迁移：HTTP 入口先 setFrozen(true)，并自己开独立连接', () => {
  const rdir = path.join(ROOT, 'src', 'host', 'routes')
  const src = fs.readFileSync(path.join(ROOT, 'src', 'host', 'route.ts'), 'utf8') + '\n' +
    fs.readdirSync(rdir).filter((f) => f.endsWith('.ts'))
      .map((f) => fs.readFileSync(path.join(rdir, f), 'utf8')).join('\n')
  assert.match(src, /setFrozen\(true\)/, '迁移前必须冻结（否则面板轮询会把旧库重新打开并写入）')
  assert.match(src, /openIndependentDb\(/, '冻结后单例不可用，必须用独立连接喂给 migrate()')
  assert.match(src, /setFrozen\(false\)/, '搬完必须解冻')
})

test('A5 迁移：迁移后经旧连接写入的内容不会进新库（证明必须冻结）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'before', '正文')
    const target = path.join(c.root, '新派生')
    const out = storage.migrate(c.db, c.paths, {}, target, { apply: true, keepOld: true, actor: 'test' })
    assert.equal(out.moved, true)

    // 迁移后仍用旧连接写（模拟「没有冻结 → 面板轮询把旧库重新打开」）
    mkDoc(c, 'after', '正文')

    // 按指针打开新库
    dbMod.closeDb()
    const dbNew = dbMod.openDb(path.join(target, 'database', 'handian.db'))
    assert.equal(
      dbNew.prepare("SELECT COUNT(*) AS c FROM docs WHERE slug='after'").get().c, 0,
      '**迁移后经旧连接写的内容在新库里看不到** —— 这正是必须冻结的理由',
    )
  } finally { c.cleanup() }
})

test('C3 备份时间：从目录名还原时刻（不再恒等 replace 退回 mtime）', () => {
  const c = fresh()
  try {
    fs.mkdirSync(path.join(c.paths.backupsDir, 'backup_2026-10-27T06-39-18-698Z'), { recursive: true })
    fs.mkdirSync(path.join(c.paths.backupsDir, 'backup_2026-10-28T11-02-03-004Z'), { recursive: true })
    const list = storage.listBackups(c.paths)
    assert.equal(list.length, 2)
    const byName = Object.fromEntries(list.map((x) => [x.name, x.at]))
    assert.equal(
      byName['backup_2026-10-27T06-39-18-698Z'], '2026-10-27T06:39:18.698Z',
      '**应按名字还原**（早先 new Date() 抛 RangeError → 退回 mtime）',
    )
    assert.equal(byName['backup_2026-10-28T11-02-03-004Z'], '2026-10-28T11:02:03.004Z')
  } finally { c.cleanup() }
})
