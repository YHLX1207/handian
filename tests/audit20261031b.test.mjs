/**
 * 2026-10-31 审计修复（第二批）的回归测试：恢复/迁移的运行时状态、面板数据形状。
 *
 *   A4 恢复：`restoreBackup()` 无论成败都会 closeDb()+openDb()，
 *            调用方手里的句柄因此永久失效 → 必须在 finally 里 resetRuntime()
 *   A5 迁移：必须先 freeze，否则搬完到重启之间的写入落在旧库（重启后丢）
 *   B1 prep 的「原版语料里查不到的英文」早先是**恒空**（循环里一次 push 都没有）
 *   B2 prep 的「可复用」早先只在 keepSelf=true 时有值，而没人传它 → 恒空
 *   B11 面板「界面域」读的字段名与服务端不一致 → 永远 0 / 0、域分布永远空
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

const dbMod = await imp('db/db.js')
const store = await imp('store.js')
const storage = await imp('storage.js')
const prep = await imp('prep.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-audit31b-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  const paths = {
    kbRoot: kb,
    projectRoot: root,
    derivedDir: path.join(kb, '.hd'),
    databaseDir: path.join(kb, '.hd', 'database'),
    dbPath: path.join(kb, '.hd', 'database', 'handian.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: path.join(kb, '.hd', 'versions'),
    backupsDir: path.join(kb, '.hd', 'backups'),
    reviewDir: path.join(kb, '.hd', 'review'),
      source: 'default',
    projectRootSource: 'config',
  }
  fs.mkdirSync(paths.databaseDir, { recursive: true })
  const db = dbMod.openDb(paths.dbPath)
  return {
    root, kb, paths, db,
    cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) },
  }
}

function mkDoc(slug) {
  return {
    id: slug, slug, title: slug, kind: 'issue', status: 'approved',
    verifyState: 'observed', confidence: 'medium', tags: [], parent: '', path: '',
    body: '正文', sources: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
}

// ── A4 恢复后调用方句柄失效（这就是为什么必须 finally resetRuntime）──────

test('A4 恢复：restoreBackup 会让调用方手里的句柄失效（因此必须 finally 重置运行时）', () => {
  const c = fresh()
  try {
    store.writeDoc(c.db, c.paths, mkDoc('a'), { snapshot: false })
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
  for (const f of ['route.ts', 'tools.ts']) {
    const src = fs.readFileSync(path.join(ROOT, 'src', 'host', f), 'utf8')
    // 断言存在 `try { … restoreBackup … } finally { … resetRuntime() … }` 的形态
    assert.match(
      src,
      /try\s*\{[\s\S]{0,400}?[Rr]estore(?:Backup)?\([\s\S]{0,400}?\}\s*finally\s*\{[\s\S]{0,120}?resetRuntime\(\)/,
      `${f}: resetRuntime() 必须在 finally 里（早先只在成功路径）`,
    )
  }
})

// ── A5 迁移必须先冻结 ─────────────────────────────────────────────

test('A5 迁移：HTTP 入口先 setFrozen(true)，并自己开独立连接', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src', 'host', 'route.ts'), 'utf8')
  assert.match(src, /setFrozen\(true\)/, '迁移前必须冻结（否则面板轮询会把旧库重新打开并写入）')
  assert.match(src, /openIndependentDb\(/, '冻结后单例不可用，必须用独立连接喂给 migrate()')
  assert.match(src, /setFrozen\(false\)/, '搬完必须解冻')
})

test('A5 迁移：迁移后经旧连接写入的内容不会进新库（证明必须冻结）', () => {
  const c = fresh()
  try {
    store.writeDoc(c.db, c.paths, mkDoc('before'), { snapshot: false })
    const target = path.join(c.root, '新派生')
    const out = storage.migrate(c.db, c.paths, {}, target, { apply: true, keepOld: true, actor: 'test' })
    assert.equal(out.moved, true)

    // 迁移后仍用旧连接写（模拟「没有冻结 → 面板轮询把旧库重新打开」）
    store.writeDoc(c.db, c.paths, mkDoc('after'), { snapshot: false })

    // 按指针打开新库
    dbMod.closeDb()
    const dbNew = dbMod.openDb(path.join(target, 'database', 'handian.db'))
    assert.equal(
      dbNew.prepare("SELECT COUNT(*) AS c FROM docs WHERE slug='after'").get().c, 0,
      '**迁移后经旧连接写的内容在新库里看不到** —— 这正是必须冻结的理由',
    )
  } finally { c.cleanup() }
})

// ── B1 / B2 prep 的两段不能再是空的 ───────────────────────────────

test('B1 prep：原版语料里查不到的英文不再是空数组', () => {
  const c = fresh()
  try {
    // 成果文件里放一个「原版语料一定没有」的英文
    const file = path.join(c.root, '已上传', 'm.json')
    fs.writeFileSync(file, JSON.stringify({
      M: { ItemName: { k1: { OriginalText: 'Zzz Nonexistent Mod Item 9000', 'Translated_zh-CN': '某物' } } },
    }), 'utf8')
    // 回归：档案正文只是举例提到别的 mod 名，不应被当成本模组档案
    fs.mkdirSync(path.join(c.root, '40_模组档案'), { recursive: true })
    fs.writeFileSync(
      path.join(c.root, '40_模组档案', 'Other.md'),
      '---\nstatus: approved\n---\n# Other\n\n正文举例提到 m，但这不是本模组的档案。\n',
      'utf8',
    )
    const pack = prep.buildPrep(c.paths, path.join('已上传', 'm.json'))
    assert.ok(pack.vanilla.length > 0, '**必须产出条目**（早先循环里一次 push 都没有，恒空）')
    assert.ok(pack.vanilla.some((v) => v.en === 'Zzz Nonexistent Mod Item 9000'))
    assert.equal(pack.profiles.length, 0, '正文偶然提到 mod 名不应命中档案')
  } finally { c.cleanup() }
})

test('B2 prep：可复用译法默认就有值（不再要求 keepSelf）', () => {
  const c = fresh()
  try {
    const up = path.join(c.root, '已上传')
    fs.writeFileSync(path.join(up, 'a.json'), JSON.stringify({
      M: { G: { k1: { OriginalText: 'Shared Term', 'Translated_zh-CN': '共享术语' } } },
    }), 'utf8')
    fs.writeFileSync(path.join(up, 'b.json'), JSON.stringify({
      M: { G: { k1: { OriginalText: 'Shared Term', 'Translated_zh-CN': '共享术语' } } },
    }), 'utf8')

    const pack = prep.buildPrep(c.paths, path.join('已上传', 'a.json'))
    assert.ok(pack.reuse.count > 0, '**默认就要去找**（早先只在 keepSelf=true 时有值，而没人传它）')
    assert.equal(pack.reuse.samples[0].zh, '共享术语')
    assert.notEqual(pack.reuse.samples[0].from, 'a.json', '默认应排除本文件自指')
  } finally { c.cleanup() }
})

// ── B11 面板「界面域」字段名必须与服务端一致 ──────────────────────

test('B11 面板界面域：读 totals.* 与 byFile[].domains，不再读顶层 translated/untranslated', () => {
  // 去掉注释：修法说明里原样引用了旧字段名，全文正则会假阳性
  const client = fs.readFileSync(path.join(ROOT, 'src', 'client', 'client.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  assert.doesNotMatch(client, /modscanData\.translated/,
    '**不得**读顶层 translated（服务端给的是 totals.translated）')
  assert.doesNotMatch(client, /modscanData\.untranslated/,
    '**不得**读 untranslated（服务端字段是 totals.missing）')
  assert.doesNotMatch(client, /modscanData\.domains/,
    '**不得**读顶层 domains（域只在 byFile[].domains 里）')
  assert.match(client, /modscanData\?\.totals/, '应读 totals')
  assert.match(client, /sameEnDiffZh/, '「同英文不同译文」那一栏应接上')
})

test('B11 服务端 modscan 返回的形状确实是 totals + byFile', async () => {
  const modscan = await imp('modscan.js')
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.root, '已上传', 'x.json'), JSON.stringify({
      M: { ItemName: { k1: { OriginalText: 'Thing', 'Translated_zh-CN': '东西' } } },
    }), 'utf8')
    fs.mkdirSync(path.join(c.root, '待汉化'), { recursive: true })
    fs.copyFileSync(path.join(c.root, '已上传', 'x.json'),
      path.join(c.root, '待汉化', 'x.json'))
    const r = modscan.scanAll(c.paths)
    assert.ok(r.totals, '必须有 totals')
    assert.equal(typeof r.totals.translated, 'number')
    assert.equal(typeof r.totals.missing, 'number')
    assert.ok(Array.isArray(r.byFile), '必须有 byFile')
    assert.ok(!('translated' in r), '顶层不该有 translated（面板早先就是读错的这个）')
  } finally { c.cleanup() }
})
