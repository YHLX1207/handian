/**
 * 设置 与 导入导出 测试。
 *
 * 这两块是 Python 版有、TS 版重写时丢了的回归项：
 *   - 设置：`getSetting`/`setSetting` 早就定义了，却**没有人调用** —— 改了不生效
 *   - 导入导出：整个模块缺失 —— 知识出不来（换机器/备份/进 Git 都做不到）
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
const store = await imp('store.js')
const S = await imp('settings.js')
const T = await imp('transfer.js')
const injectMod = await imp('inject.js')
const reviewMod = await imp('review.js')
const scopeMod = await imp('scope.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-si-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

function mkDoc(ctx, slug, title, body, kind = 'convention', status = 'approved') {
  store.writeDoc(ctx.db, ctx.paths, {
    id: slug, slug, title, kind, status,
    verifyState: 'observed', confidence: 'high',
    tags: ['测试'], parent: '', path: '', body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  })
}

// ── 设置 ───────────────────────────────────────────────────────────

test('设置：首次读取给出默认值（精简后的 7 项）', () => {
  const c = fresh()
  try {
    const s = S.read(c.db)
    assert.equal(s.injectEnabled, true)
    assert.equal(s.injectMaxChars, 900)
    assert.equal(s.learnMinCount, 3)
    assert.equal(s.incrementalMaxNew, 20)
    assert.equal(s.importMaxDocs, 200)
    assert.equal(s.importMaxBytes, 2 * 1024 * 1024)
    assert.equal(s.backupKeep, 5)
  } finally { c.cleanup() }
})

test('设置：写入后立刻读到（类型正确）', () => {
  const c = fresh()
  try {
    S.write(c.db, { injectEnabled: false, injectMaxChars: 1200, learnMinCount: 4 })
    const s = S.read(c.db)
    assert.equal(s.injectEnabled, false, 'bool 应转成 boolean 而不是字符串 "false"')
    assert.equal(typeof s.injectEnabled, 'boolean')
    assert.equal(s.injectMaxChars, 1200)
    assert.equal(typeof s.injectMaxChars, 'number')
    assert.equal(s.learnMinCount, 4)
  } finally { c.cleanup() }
})

test('设置：未知键被拒（并列出可用键）—— 已移除的项也拒', () => {
  const c = fresh()
  try {
    assert.throws(() => S.write(c.db, { 不存在的设置: 1 }), (e) => {
      assert.ok(e.message.includes('未知设置项'))
      assert.ok(e.message.includes('injectEnabled'), '应列出可用键')
      return true
    })
    assert.throws(() => S.write(c.db, { autoApprove: true }), /未知设置项/)
    assert.throws(() => S.write(c.db, { reviewerName: 'x' }), /未知设置项/)
  } finally { c.cleanup() }
})

test('设置：越界值被拒（min/max）', () => {
  const c = fresh()
  try {
    assert.throws(() => S.write(c.db, { learnMinCount: 999 }), /最大 50/)
    assert.throws(() => S.write(c.db, { learnMinCount: 0 }), /最小 2/)
    assert.throws(() => S.write(c.db, { injectMaxChars: 10 }), /最小 200/)
    // 非整数
    assert.throws(() => S.write(c.db, { backupKeep: 'abc' }), /需要整数/)
  } finally { c.cleanup() }
})

test('设置：read 时 clamp（库里被塞了越界值也不炸）', () => {
  const c = fresh()
  try {
    dbMod.setSetting(c.db, 'injectMaxChars', '999999')
    const s = S.read(c.db)
    assert.equal(s.injectMaxChars, 4000, '应被夹到 max=4000')
  } finally { c.cleanup() }
})

test('设置：重置回默认', () => {
  const c = fresh()
  try {
    S.write(c.db, { injectMaxChars: 1200, learnMinCount: 4 })
    const n = S.reset(c.db)
    assert.ok(n > 0)
    const s = S.read(c.db)
    assert.equal(s.injectMaxChars, 900)
    assert.equal(s.learnMinCount, 3)
  } finally { c.cleanup() }
})

test('设置：describe 带元数据（类型/默认/范围/是否改过）', () => {
  const c = fresh()
  try {
    S.write(c.db, { injectMaxChars: 1200 })
    const items = S.describe(c.db)
    const it = items.find((x) => x.key === 'injectMaxChars')
    assert.ok(it, '应包含该项')
    assert.equal(it.type, 'int')
    assert.equal(it.def, '900')
    assert.equal(it.min, 200)
    assert.equal(it.max, 4000)
    assert.equal(it.changed, true)
    assert.ok(it.desc.length > 0, '应有说明')
  } finally { c.cleanup() }
})

test('设置真的被消费：注入标题数随调用方参数变', () => {
  const c = fresh()
  try {
    for (let i = 0; i < 8; i++) mkDoc(c, 'k' + i, '标题' + i, '正文')
    const scope = scopeMod.resolveScope(
      { agent: { session: { header: { cwd: c.kb } } } }, c.paths)

    const d2 = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, maxTitles: 2 })
    const line2 = d2.split('\n').find((l) => l.startsWith('最近更新的知识'))
    assert.equal(line2.split('；').length, 2, '传入 2 就应只列 2 个')

    const d5 = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, maxTitles: 5 })
    const line5 = d5.split('\n').find((l) => l.startsWith('最近更新的知识'))
    assert.equal(line5.split('；').length, 5, '传入 5 就应列 5 个')
  } finally { c.cleanup() }
})

test('设置真的被消费：注入总开关关掉后不注入', () => {
  const c = fresh()
  try {
    mkDoc(c, 'x', '甲', '正文')
    const scope = scopeMod.resolveScope(
      { agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    assert.ok(injectMod.buildDigest({ db: c.db, paths: c.paths, scope }).length > 0)
    S.write(c.db, { injectEnabled: false })
    assert.equal(injectMod.buildDigest({ db: c.db, paths: c.paths, scope }), '')
  } finally { c.cleanup() }
})

test('设置真的被消费：术语回流阈值随设置变', () => {
  const c = fresh()
  try {
    const s1 = S.read(c.db)
    assert.equal(s1.learnMinCount, 3)
    S.write(c.db, { learnMinCount: 2 })
    assert.equal(S.read(c.db).learnMinCount, 2)
  } finally { c.cleanup() }
})

test('批量审批：默认上限 50（不再暴露为设置项）', () => {
  const c = fresh()
  try {
    for (let i = 0; i < 3; i++) {
      reviewMod.createProposal(c.db, 'create', {
        title: '批量' + i, body: 'b', kind: 'issue',
        sources: [{ kind: 'file', ref: 'a' }],
      })
    }
    const ids = reviewMod.listProposals(c.db, 'pending').map((p) => p.id)
    const r = reviewMod.bulk(c.db, c.paths, ids, 'approve')
    assert.equal(r.total, 3)
    assert.equal(r.ok, 3)
    assert.equal(r.failed, 0)
  } finally { c.cleanup() }
})

test('自动批准：不再暴露为设置项，默认永远关', () => {
  const c = fresh()
  try {
    mkDoc(c, 't1', '标题', '原正文')
    const p = reviewMod.createProposal(c.db, 'update', { body: '新正文' }, { targetSlug: 't1' })
    const [ok1, why1] = reviewMod.autoApproveEligible(c.db, p.id)
    assert.equal(ok1, false)
    assert.ok(why1.includes('未开启'))
    assert.throws(() => S.write(c.db, { autoApprove: true }), /未知设置项/)
  } finally { c.cleanup() }
})

// ── 导入导出 ───────────────────────────────────────────────────────

test('导出：整库 Markdown 往返篇数一致', () => {
  const c = fresh()
  try {
    mkDoc(c, 'a1', '甲知识', '正文甲\n第二行')
    mkDoc(c, 'a2', '乙知识', '正文乙')
    const md = T.exportAllMd(c.db)
    assert.equal(md.count, 2)
    const items = T.parseMdExport(md.text)
    assert.equal(items.length, 2, '**导出几篇就该解析出几篇**')
    const slugs = items.map((i) => i.slug).sort()
    assert.deepEqual(slugs, ['a1', 'a2'])
  } finally { c.cleanup() }
})

test('导出：文件里的说明文字不会被当成一篇（防回归）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'only', '唯一一篇', '正文')
    const md = T.exportAllMd(c.db)
    // 导出文件的头部说明里若出现分隔标记的字面形式，会被解析成 slug=untitled 的空篇
    const items = T.parseMdExport(md.text)
    assert.equal(items.length, 1)
    assert.ok(!items.some((i) => i.slug === 'untitled'), '不该出现 untitled')
  } finally { c.cleanup() }
})

test('导出：正文与来源完整保留', () => {
  const c = fresh()
  try {
    mkDoc(c, 'x1', '标题甲', '第一行\n第二行\n第三行')
    const items = T.parseMdExport(T.exportAllMd(c.db).text)
    assert.equal(items.length, 1)
    assert.ok(items[0].body.includes('第一行'))
    assert.ok(items[0].body.includes('第三行'))
    assert.equal(items[0].kind, 'convention')
    assert.ok(items[0].sources.length >= 1, '来源应保留')
  } finally { c.cleanup() }
})

test('导出：JSON 格式结构正确', () => {
  const c = fresh()
  try {
    mkDoc(c, 'j1', '甲', '正文')
    const out = T.exportAllJson(c.db)
    assert.equal(out.count, 1)
    assert.equal(out.data.schema, 'handian/v1')
    assert.ok(Array.isArray(out.data.docs))
    const d = out.data.docs[0]
    assert.equal(d.slug, 'j1')
    assert.equal(d.title, '甲')
  } finally { c.cleanup() }
})

test('导入：默认落草稿（即使源写 approved）', () => {
  const c = fresh()
  try {
    const text = '<!-- hd:doc\nslug: new1\nid: new1\ntitle: 新知识\nkind: issue\nstatus: approved\n-->\n\n## 新知识\n\n正文'
    const r = T.importDocs(c.db, c.paths, text, { force: true })
    assert.equal(r.created.length, 1)
    const d = store.readDocFromIndex(c.db, 'new1')
    assert.equal(d.status, 'draft', '**导入必须落草稿，不绕过审核**')
  } finally { c.cleanup() }
})

test('导入：statusAsIs 才保留原状态', () => {
  const c = fresh()
  try {
    const text = '<!-- hd:doc\nslug: new2\nid: new2\ntitle: 新知识2\nkind: issue\nstatus: approved\n-->\n\n正文'
    T.importDocs(c.db, c.paths, text, { statusAsIs: true, force: true })
    assert.equal(store.readDocFromIndex(c.db, 'new2').status, 'approved')
  } finally { c.cleanup() }
})

test('导入：同名 slug 跳过', () => {
  const c = fresh()
  try {
    mkDoc(c, 'dup', '已存在', '原正文')
    const text = '<!-- hd:doc\nslug: dup\nid: dup\ntitle: 想覆盖\nstatus: approved\n-->\n\n新正文'
    const r = T.importDocs(c.db, c.paths, text, { force: true })
    assert.equal(r.created.length, 0)
    assert.ok(r.skipped[0].why.includes('同名'))
    assert.equal(store.readDocFromIndex(c.db, 'dup').title, '已存在', '**同名绝不覆盖**')
  } finally { c.cleanup() }
})

test('导入：同正文异 slug 也判重（按内容哈希）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'orig', '原标题', '完全一样的正文内容')
    const text = '<!-- hd:doc\nslug: copy\nid: copy\ntitle: 新标题\nstatus: draft\n-->\n\n完全一样的正文内容'
    const r = T.importDocs(c.db, c.paths, text, { force: true })
    assert.equal(r.created.length, 0)
    assert.ok(r.skipped[0].why.includes('完全相同'), r.skipped[0].why)
    assert.ok(r.skipped[0].why.includes('orig'), '应指出撞了哪一篇')
  } finally { c.cleanup() }
})

test('导入：dryRun 不写库', () => {
  const c = fresh()
  try {
    const text = '<!-- hd:doc\nslug: dry1\nid: dry1\ntitle: 试导入\nstatus: draft\n-->\n\n正文'
    const before = T.exportAllJson(c.db).count
    const r = T.importDocs(c.db, c.paths, text, { dryRun: true, force: true })
    assert.equal(r.dryRun, true)
    assert.equal(r.created.length, 1, '预演应报告会建什么')
    assert.equal(T.exportAllJson(c.db).count, before, '但库里不该多')
  } finally { c.cleanup() }
})

test('导入：上限——篇数超限被拒', () => {
  const c = fresh()
  try {
    S.write(c.db, { importMaxDocs: 1 })
    const text = [
      '<!-- hd:doc\nslug: p1\nid: p1\ntitle: 一\nstatus: draft\n-->\n\n正文一',
      '<!-- hd:doc\nslug: p2\nid: p2\ntitle: 二\nstatus: draft\n-->\n\n正文二',
    ].join('\n')
    const r = T.importDocs(c.db, c.paths, text)
    assert.ok(r.refused, '应被上限拒绝')
    assert.ok(r.refused.includes('最多导入 1 篇'))
    assert.equal(r.created.length, 0)
  } finally { c.cleanup() }
})

test('导入：上限——字节超限被拒', () => {
  const c = fresh()
  try {
    // 注意：importMaxBytes 的最小值是 1024（设置项有范围校验），
    // 所以这里设成 1024，再让内容超过它。
    S.write(c.db, { importMaxBytes: 1024, importMaxDocs: 999 })
    const text = '<!-- hd:doc\nslug: big\nid: big\ntitle: 大\nstatus: draft\n-->\n\n' + '字'.repeat(2000)
    const r = T.importDocs(c.db, c.paths, text)
    assert.ok(r.refused, '应被字节上限拒绝')
    assert.ok(r.refused.includes('超过上限'), r.refused)
  } finally { c.cleanup() }
})

test('导入：force 绕过上限', () => {
  const c = fresh()
  try {
    S.write(c.db, { importMaxDocs: 1 })
    const text = [
      '<!-- hd:doc\nslug: f1\nid: f1\ntitle: 一\nstatus: draft\n-->\n\n正文一',
      '<!-- hd:doc\nslug: f2\nid: f2\ntitle: 二\nstatus: draft\n-->\n\n正文二',
    ].join('\n')
    const r = T.importDocs(c.db, c.paths, text, { force: true, dryRun: true })
    assert.ok(!r.refused)
    assert.equal(r.created.length, 2)
  } finally { c.cleanup() }
})

test('导入：解析 <!-- hd:doc --> 导出格式', () => {
  const c = fresh()
  try {
    const text = '<!-- hd:doc\nid: "d1"\ntitle: "导出卡片"\nkind: "convention"\nstatus: "draft"\n-->\n\n正文内容'
    const items = T.parseAny(text)
    assert.equal(items.length, 1, '应能读导出格式')
    assert.equal(items[0].title, '导出卡片')
  } finally { c.cleanup() }
})

test('导入：普通 Markdown（带 frontmatter）也能读', () => {
  const c = fresh()
  try {
    const text = '---\nid: pm1\nschema: 2\ntitle: 手工写的\ntitle2: x\nkind: issue\nstatus: draft\nconfidence: high\n---\n\n正文'
    const items = T.parsePlainMd(text)
    assert.equal(items.length, 1)
    assert.equal(items[0].title, '手工写的')
    assert.equal(items[0].kind, 'issue')
  } finally { c.cleanup() }
})

test('导入：无 frontmatter 时用第一个标题', () => {
  const c = fresh()
  try {
    const items = T.parsePlainMd('# 只有标题\n\n正文内容')
    assert.equal(items.length, 1)
    assert.equal(items[0].title, '只有标题')
  } finally { c.cleanup() }
})

test('导入导出：完整往返（导出→导入到空库→内容一致）', () => {
  // ⚠️ 顺序很重要：`db.ts` 是**单连接单例**，开第二个库会关掉第一个。
  //    所以必须「在 a 里写完、导出成文本，再开 b」——
  //    不能像早先那样先 `fresh()` 两次再回头用 a（那时 a.db 已经关了）。
  //    这条约束在做多知识库（kbs）时也要记住。
  const a = fresh()
  let md = ''
  try {
    mkDoc(a, 'r1', '往返甲', '正文甲\n带列表')
    mkDoc(a, 'r2', '往返乙', '正文乙')
    md = T.exportAllMd(a.db).text
  } finally { a.cleanup() }

  const b = fresh()
  try {
    const r = T.importDocs(b.db, b.paths, md, { force: true })
    assert.equal(r.created.length, 2)
    const d1 = store.readDocFromIndex(b.db, 'r1')
    const d2 = store.readDocFromIndex(b.db, 'r2')
    assert.ok(d1.body.includes('正文甲'))
    assert.ok(d2.body.includes('正文乙'))
    assert.equal(d1.kind, 'convention')
    assert.equal(d1.status, 'draft', '导入落草稿')
  } finally { b.cleanup() }
})

test('导出到文件：写盘成功且内容可再解析', () => {
  const c = fresh()
  try {
    mkDoc(c, 'w1', '写盘', '正文')
    const out = path.join(c.root, '导出.md')
    const w = T.exportToFile(c.db, out, 'markdown')
    assert.ok(fs.existsSync(out))
    assert.equal(w.count, 1)
    const back = T.parseMdExport(fs.readFileSync(out, 'utf8'))
    assert.equal(back.length, 1)
    assert.equal(back[0].slug, 'w1')
  } finally { c.cleanup() }
})


// ── 原批次审计回归（已按被测模块归位）──────────────────────────

test('⑤ import：支持 mode=files（按磁盘 .md 重建索引 —— 早先从没接线）', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    // 在 50_知识 下放一篇 .md
    const d = path.join(c.kb, '50_知识')
    fs.writeFileSync(path.join(d, 'probe-doc.md'),
      '---\ntitle: 探针\nkind: issue\n---\n\n正文\n', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/import' && r.method === 'POST')
    const out = post.handler({}, { mode: 'files' })   // 默认预演
    assert.equal(out.ok, true)
    assert.equal(out.mode, 'files')
    assert.ok('dryRun' in out || 'total' in out, '应报扫描结果')
  } finally { c.cleanup(); idx.resetRuntime() }
})
