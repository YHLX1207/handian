/**
 * 2026-10-31 审计修复的回归测试。
 *
 * 这一批的共同点：**测试全绿时它们也全绿** —— 因为没有任何测试覆盖那些路径。
 * 每一条都是「实际跑起来才暴露」的静默失败：
 *
 *   A1 增量：超配额 / 建候选失败的项被记成「已处理」→ 问题永久消失
 *   A2 检索：SQL 先 LIMIT 再排序 → 高权重知识被截掉
 *   A3 删除：只删索引不删 .md → 下次同步知识复活
 *   A7 凭据：路径拼成 `~/.dsh/.dsh/.credentials.yaml` → 永远读不到
 *   B3 来源：`split(':', 2)` 把 `file:D:/x.md#K` 削成 `file:D`
 *   B13 术语：look 只读生成物，回流入库后「体检认得、look 认不得」
 *   C3 备份：时间解析是恒等变换 → 永远退回 mtime
 *   A6 YAML：与键同缩进的块序列会让**整段文档**被丢弃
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
const review = await imp('review.js')
const searchMod = await imp('search.js')
const incr = await imp('incremental.js')
const yaml = await imp('yamlite.js')
const storage = await imp('storage.js')
const lookMod = await imp('look.js')

/** 建一个隔离的临时知识库 + 成果目录。 */
function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-audit31-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '汉化成果', '已上传'), { recursive: true })
  const paths = {
    kbRoot: kb,
    projectRoot: root,
    derivedDir: path.join(kb, '.hd'),
    databaseDir: path.join(kb, '.hd', 'database'),
    dbPath: path.join(kb, '.hd', 'database', 't.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: path.join(kb, '.hd', 'versions'),
    backupsDir: path.join(kb, '.hd', 'backups'),
    reviewDir: path.join(kb, '.hd', 'review'),
    tasksDir: path.join(kb, '.hd', 'tasks'),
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

function mkDoc(slug, extra = {}) {
  return {
    id: slug, slug, title: slug, kind: 'issue', status: 'approved',
    verifyState: 'observed', confidence: 'medium', tags: [], parent: '', path: '',
    body: '正文', sources: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    ...extra,
  }
}

// ── A1 增量：配额不够的项不能被标成「已处理」 ──────────────────────

test('A1 增量：超出配额的项下次仍会报（不再永久消失）', () => {
  const c = fresh()
  try {
    // 造 3 组跨文件一英多译 → R19 报 3 条
    const up = path.join(c.root, '汉化成果', '已上传')
    const pairs = [
      ['Battery Charger', '电池充电器', '电池充电机'],
      ['Water Purifier', '净水器', '水净化器'],
      ['Sleeping Bag', '睡袋', '睡眠袋'],
    ]
    pairs.forEach(([en, a, b], i) => {
      fs.writeFileSync(path.join(up, `a${i}.json`),
        JSON.stringify({ M: { G: { K: { OriginalText: en, 'Translated_zh-CN': a } } } }), 'utf8')
      fs.writeFileSync(path.join(up, `b${i}.json`),
        JSON.stringify({ M: { G: { K: { OriginalText: en, 'Translated_zh-CN': b } } } }), 'utf8')
    })

    const r1 = incr.runIncremental(c.db, c.paths, { maxNew: 1, dryRun: false })
    assert.equal(r1.new, 3, '应发现 3 个新问题')
    assert.equal(r1.created.length, 1, '配额 1 → 只建 1 条候选')
    assert.equal(r1.skipped.length, 2, '另 2 条应进 skipped')
    assert.equal(
      (c.db.prepare('SELECT COUNT(*) AS c FROM findings').get()).c, 1,
      '**只有真建了候选的那 1 条**能进指纹库（早先是全部 3 条）',
    )

    const r2 = incr.runIncremental(c.db, c.paths, { maxNew: 10, dryRun: false })
    assert.equal(r2.new, 2, '上次没建的 2 条这次必须还报（早先是 0）')
    assert.equal(r2.created.length, 2)
  } finally { c.cleanup() }
})

// ── A2 检索：排序必须在 LIMIT 之前 ─────────────────────────────────

test('A2 检索：高权重知识不会因命中数超限被截掉', () => {
  const c = fresh()
  try {
    // 200 篇低权重（todo/low）+ 1 篇最高权重（convention/high），全部含关键词
    for (let i = 0; i < 200; i++) {
      store.writeDoc(c.db, c.paths, mkDoc(`todo-${i}`, { kind: 'todo', confidence: 'low', body: '关键词' }), { snapshot: false })
    }
    store.writeDoc(c.db, c.paths, mkDoc('zzz-convention', { kind: 'convention', confidence: 'high', body: '关键词' }), { snapshot: false })

    const hits = searchMod.search(c.db, '关键词', {}, 10)
    assert.equal(hits.length, 10)
    assert.ok(
      hits.some((h) => h.doc.slug === 'zzz-convention'),
      '最高权重的那篇必须在结果里（早先被 SQL 的 LIMIT 40 提前截掉）',
    )
    assert.equal(hits[0].doc.slug, 'zzz-convention', '权重最高的应排第一')
  } finally { c.cleanup() }
})

test('A2 检索：sort=title / updated 也仍然可用', () => {
  const c = fresh()
  try {
    store.writeDoc(c.db, c.paths, mkDoc('b-doc', { title: 'B' }), { snapshot: false })
    store.writeDoc(c.db, c.paths, mkDoc('a-doc', { title: 'A' }), { snapshot: false })
    const byTitle = searchMod.search(c.db, '', {}, 10, 'title')
    assert.deepEqual(byTitle.map((h) => h.doc.slug), ['a-doc', 'b-doc'])
    const byUpdated = searchMod.search(c.db, '', {}, 10, 'updated')
    assert.equal(byUpdated.length, 2)
  } finally { c.cleanup() }
})

// ── A3 删除：.md 必须真的删掉，否则知识复活 ────────────────────────

test('A3 删除：批准 delete 后 .md 一并删除，再次同步不会复活', () => {
  const c = fresh()
  try {
    store.writeDoc(c.db, c.paths, mkDoc('gone', { tags: ['x'], sources: [{ kind: 'file', ref: 'a', locator: '' }] }))
    const doc = store.getDoc(c.db, 'gone')
    assert.ok(fs.existsSync(doc.path), '写入后 .md 应存在')

    const p = review.createProposal(c.db, 'delete', {}, { targetSlug: 'gone' })
    review.approve(c.db, c.paths, p.id)

    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM docs').get()).c, 0)
    assert.ok(!fs.existsSync(doc.path), '**.md 必须被删掉**（早先只删索引，文件还在）')
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM versions').get()).c, 0, '版本不该留孤儿')
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM tags').get()).c, 0)
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM sources').get()).c, 0)

    store.syncFromDisk(c.db, c.paths)
    assert.equal(
      (c.db.prepare('SELECT COUNT(*) AS c FROM docs').get()).c, 0,
      '再次同步后**不能复活**（早先会变回 1 条）',
    )
  } finally { c.cleanup() }
})

/**
 * 去掉注释后再做源码断言。
 *
 * 这两个缺陷的**修法说明**就写在函数上方的注释里（含旧代码原样），
 * 直接对全文正则会把注释里的旧写法当成「还在用」——假阳性。
 * 只留代码行，才是我们真正要守的东西。
 */
function codeOnly(rel) {
  return fs.readFileSync(path.join(ROOT, 'src', 'host', rel), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l))  // 行注释
    .join('\n')
}

// ── A7 凭据：路径不能拼成 ~/.dsh/.dsh/ ────────────────────────────

test('A7 凭据：resolveKey 读的是 <DSH_HOME>/.credentials.yaml，不是 <DSH_HOME>/.dsh/…', () => {
  const src = codeOnly('distill.ts')
  // 必须走 dshHome()，且不得再出现 path.join(home, '.dsh', ...) 这种双拼
  assert.match(src, /path\.join\(dshHome\(\),\s*'\.credentials\.yaml'\)/,
    '应使用 dshHome() 拼凭据路径')
  assert.doesNotMatch(src, /path\.join\(home,\s*'\.dsh',\s*'\.credentials\.yaml'\)/,
    '**不得**再拼成 ~/.dsh/.dsh/.credentials.yaml')
  // DSH_HOME 本身就是 ~/.dsh，再拼一级 .dsh 一定是错的
  assert.doesNotMatch(src, /process\.env\['DSH_HOME'\][\s\S]{0,80}'\.dsh'/,
    'DSH_HOME 已是 ~/.dsh，不得再拼 .dsh')
})

// ── B3 来源串：不能被 split(sep, 2) 截断 ──────────────────────────

test('B3 来源串：file: 与 url: 的完整路径不被截断', () => {
  const src = codeOnly('distill.ts')
  assert.doesNotMatch(src, /\.split\(':',\s*2\)/, "**不得**用 split(':', 2)（会丢弃剩余部分）")
  assert.doesNotMatch(src, /\.split\('#',\s*2\)/, "**不得**用 split('#', 2)")
  // 必须用 indexOf 只切第一个分隔符
  assert.match(src, /indexOf\(':'\)/, '应按第一个冒号切')
})

// ── B13 术语：look 必须也读 terms_manual.csv ──────────────────────

test('B13 术语：回流刚入库（未 build）的词，look 也认得', () => {
  const c = fresh()
  try {
    // 只写人工源头，不写生成物（模拟「刚入库、还没跑 build.py」）
    fs.writeFileSync(path.join(c.kb, '20_术语库', 'terms_manual.csv'),
      'en,domain,zh,type,scope,aliases,forbidden,note,status\n' +
      'Test Term X,,测试术语X,misc,mod,,,回流,approved\n', 'utf8')
    const r = lookMod.look(c.paths, 'Test Term X')
    assert.ok(r.terms.length > 0, '**look 必须能看到未 build 的人工术语**（早先只读 terms.csv → 0 条）')
    assert.equal(r.terms[0].zh, '测试术语X')
  } finally { c.cleanup() }
})

// ── C3 备份时间：必须真的从目录名解析出来 ─────────────────────────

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

// ── A6 YAML：同缩进的块序列不能吞掉后文 ──────────────────────────

test('A6 YAML：与键同缩进的块序列被正确解析，后续键不丢失', () => {
  const r = yaml.parseYaml('title: 测试\ntags:\n- 容器\n- 易错\nstatus: approved\nkind: convention')
  assert.deepEqual(r.tags, ['容器', '易错'], '块序列应被解析（早先是 null）')
  assert.equal(r.status, 'approved', '**后续键不能丢**（早先整段消失 → status 掉回 draft）')
  assert.equal(r.kind, 'convention')
})

test('A6 YAML：清单里 include 与键同缩进时，后续根与其它字段不丢', () => {
  const text = [
    'knowledge_roots:',
    '  - path: 30_语料',
    '    include:',
    '    - *.md',
    '  - path: 50_知识',
    '  - path: 40_模组档案',
    'scan_exclude:',
    '  dirs:',
    '  - .git',
    '  - .hd',
  ].join('\n')
  const r = yaml.parseYaml(text)
  assert.equal(r.knowledge_roots.length, 3, '**三个根都要在**（早先只剩 1 个）')
  assert.deepEqual(r.knowledge_roots[0].include, ['*.md'])
  assert.deepEqual(r.scan_exclude.dirs, ['.git', '.hd'])
})

test('A6 YAML：真实 .hd/sources.yml 仍解析出 4 个知识根', () => {
  const real = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'handian', '.hd', 'sources.yml')
  if (!fs.existsSync(real)) return       // 没装到本机时跳过
  const r = yaml.parseYaml(fs.readFileSync(real, 'utf8'))
  assert.equal(r.knowledge_roots.length, 4)
  assert.deepEqual(r.knowledge_roots.map((x) => x.path), ['10_规范', '30_语料', '40_模组档案', '50_知识'])
})
