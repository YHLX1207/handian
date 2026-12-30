/**
 * handlers-smoke —— 真实调用工具处理器与 HTTP 路由（不是源码字符串断言）。
 *
 * 为什么必须有：2.1.0 拆分后 hd_propose / hd_auto / /api/auto / hd_export(out) /
 * hd_import(file) 因漏 import、相对路径写错在运行时报错，但只匹配源码文本的测试全部绿。
 * 这里在临时知识库 + 桩 check.py 下把这几个入口真正执行一遍。
 */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fresh, imp } from './_helpers.mjs'

const c = fresh('hd-hsmoke-')
const idx = await imp('index.js')
const { registerTools } = await imp('tools.js')
const { buildRoutes } = await imp('route.js')
const store = await imp('store.js')

// 桩 check.py：输出 0 error 的 JSON，避免依赖外部 check.py 与 Python 工具链
fs.mkdirSync(path.join(c.kb, '90_工具'), { recursive: true })
fs.writeFileSync(
  path.join(c.kb, '90_工具', 'check.py'),
  'import json\nprint(json.dumps({"summary": {"error": 0}, "results": []}))\n',
  'utf8',
)

const rt = idx.getRuntime({ kbRoot: c.kb, projectRoot: c.root })
const tools = {}
registerTools({ register: (t) => { tools[t.name] = t; return () => {} } }, () => rt)
const inside = { agent: { session: { header: { cwd: c.root } } } }

// 造一个待处理 JSON：模组 → 界面域 → key
const relIn = path.join('待处理', '新译', 'smoke123.json')
fs.mkdirSync(path.dirname(path.join(c.root, relIn)), { recursive: true })
c.write(path.join('待处理', '新译'), 'smoke123.json', { SmokeMod: { ItemName: { K1: { OriginalText: 'Canteen', 'Translated_zh-CN': '水壶' } } } })

after(() => {
  idx.resetRuntime()
  c.cleanup()
})

test('hd_auto 工具：预演与真写待审查目录可用，targetDir 越界被拒', async () => {
  const dry = await tools.hd_auto.execute({ file: relIn, dryRun: true }, inside)
  assert.equal(dry.ok, true, 'hd_auto 预演应成功：' + JSON.stringify(dry.error ?? dry.passport?.checkDetail ?? ''))
  assert.equal(dry.passport.entries, 1)

  const real = await tools.hd_auto.execute({ file: relIn, dryRun: false }, inside)
  assert.equal(real.ok, true, 'hd_auto 真跑应成功')
  assert.equal(real.written, true)
  assert.ok(fs.existsSync(path.join(c.root, '待审查', '新译', 'smoke123.json')), '应写入 待审查/新译')

  const evil = await tools.hd_auto.execute({ file: relIn, dryRun: false, targetDir: '../escape' }, inside)
  assert.equal(evil.ok, false, '越界 targetDir 不应成功')
  assert.equal(evil.error.code, 'PATH_FORBIDDEN')
})

test('POST /api/auto 路由：真正执行预演并返回护照', async () => {
  const routes = buildRoutes(() => rt, {})
  const r = routes.find((x) => x.path === '/handian/api/auto')
  assert.ok(r, '应有 /api/auto 路由')
  const out = await r.handler({ query: {} }, { file: relIn, dryRun: true })
  assert.equal(out.ok, true, 'API auto 预演应成功：' + JSON.stringify(out.error ?? ''))
  assert.ok(out.passport && out.passport.entries === 1)
})

test('hd_propose 工具：项目内会话可提交候选并带 proposalId', async () => {
  const r = await tools.hd_propose.execute(
    { title: '冒烟测试候选', body: '正文内容', kind: 'issue', sources: [{ kind: 'file', ref: 'smoke.json' }] },
    inside,
  )
  assert.equal(r.ok, true, 'hd_propose 应成功：' + JSON.stringify(r.error ?? ''))
  assert.ok(r.proposalId)
})

test('hd_export(out) 与 hd_import(file)：真实读写磁盘文件', async () => {
  const slug = 'smoke-export'
  store.writeDoc(rt.db, rt.paths, {
    id: slug, slug, title: '导出测试', kind: 'issue', status: 'approved',
    verifyState: 'observed', confidence: 'medium', tags: [], parent: '', path: '',
    body: '导出正文', sources: [{ kind: 'file', ref: 'a.json', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  })
  const outFile = path.join(c.root, 'smoke-out.md')
  const ex = await tools.hd_export.execute({ slug, out: outFile }, inside)
  assert.equal(ex.ok, true, '带 out 的单篇导出应成功：' + JSON.stringify(ex.error ?? ''))
  assert.ok(fs.existsSync(outFile))

  const inFile = path.join(c.root, 'smoke-in.md')
  fs.writeFileSync(inFile, '---\nslug: smoke-imported\ntitle: 导入测试\nkind: issue\nstatus: approved\n---\n导入正文\n', 'utf8')
  const im = await tools.hd_import.execute({ file: inFile, apply: true }, inside)
  assert.equal(im.ok, true, '带 file 的导入应成功：' + JSON.stringify(im.error ?? ''))
  const got = await tools.hd_get.execute({ slug: 'smoke-imported' }, inside)
  assert.equal(got.ok, true, '导入后应能通过 hd_get 读到')
  assert.equal(got.document.status, 'draft', '导入默认强制草稿，不直接继承 approved')
})

test('GET /api/diagnose：workspace 分区通过传入的 ctx 读取 workspaceRegistry', async () => {
  const fakeReg = { list: () => [{ id: 'w1', path: c.root, title: 'WS' }] }
  const mockCtx = { get: (n) => (n === 'workspaceRegistry' ? fakeReg : undefined) }
  const routes = buildRoutes(() => rt, mockCtx)
  const dg = routes.find((x) => x.path === '/handian/api/diagnose')
  const out = await dg.handler({ query: { section: 'workspace' } })
  assert.equal(out.ok, true)
  assert.equal(out.workspace.serviceAvailable, true, '应探测到 workspaceRegistry：' + JSON.stringify(out.workspace))
  assert.equal(out.workspace.workspaces.length, 1)
  assert.ok(!String(out.workspace.note).includes('ctx is not defined'))
})

test('review 状态守卫：拒绝不存在的候选或改已批准候选都会报错且不翻状态', async () => {
  const review = await imp('review.js')
  assert.throws(() => review.reject(rt.db, 'no_such_id'), /没有候选|NOT_FOUND/)
  const p = review.createProposal(rt.db, 'create', { title: '状态守卫', body: 'b', sources: [{ kind: 'file', ref: 'a' }] })
  review.approve(rt.db, rt.paths, p.id, {})
  assert.throws(() => review.reject(rt.db, p.id), /ALREADY_DECIDED|已是 approved/)
  assert.equal(review.getProposal(rt.db, p.id).status, 'approved', '已批准不能被 reject 翻回 rejected')
})
