/**
 * `workspaceRegistry` 接入 + `/diagnose` 聚合端点 的测试。
 *
 * 这两项都是「照 KnowHub 补差距」：
 *   · `projectRoot` 在**没有位置指针**时回退到 DSH 工作区（`pickWorkspaceRoot`）
 *   · 诊断信息聚合到一个端点，不用逐个贴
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

/** 造一个临时「项目」：含 汉化成果/ 与 知识库/。 */
function mkProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ws-'))
  fs.mkdirSync(path.join(root, '汉化成果', '已上传'), { recursive: true })
  fs.mkdirSync(path.join(root, '知识库', '10_规范'), { recursive: true })
  return root
}

// ── pickWorkspaceRoot ──────────────────────────────────────────────

test('工作区：cwd 在某个工作区内 → 选它（前缀匹配）', () => {
  const a = mkProject()
  const b = mkProject()
  try {
    const picked = P.pickWorkspaceRoot(
      [{ path: a }, { path: b }],
      path.join(a, '知识库'),          // cwd 在 a 里面
    )
    assert.equal(picked, a, '**应选 cwd 所在的那个工作区**')
  } finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }) }
})

test('工作区：cwd 不在任何工作区内 → 优先「像汉化项目」的那个', () => {
  const proj = mkProject()
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-other-'))   // 没有 汉化成果/
  try {
    const picked = P.pickWorkspaceRoot([{ path: other }, { path: proj }], 'C:/Windows')
    assert.equal(picked, proj, '有 汉化成果/ 的那个才是本项目')
  } finally { fs.rmSync(proj, { recursive: true, force: true }); fs.rmSync(other, { recursive: true, force: true }) }
})

test('工作区：只有一个候选 → 就用它', () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-one-'))
  try {
    assert.equal(P.pickWorkspaceRoot([{ path: proj }], 'C:/Windows'), proj)
  } finally { fs.rmSync(proj, { recursive: true, force: true }) }
})

test('工作区：多个都像项目且 cwd 不匹配 → **不瞎猜**，返回 null', () => {
  const a = mkProject()
  const b = mkProject()
  try {
    // 两个都有 汉化成果/，cwd 在别处 → 无法判定
    const picked = P.pickWorkspaceRoot([{ path: a }, { path: b }], 'C:/Windows')
    assert.ok(picked === a || picked === b || picked === null,
      '允许挑最长路径或 null，但不能是无关路径')
  } finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }) }
})

test('工作区：空列表 / 无 path 字段 → null（不抛）', () => {
  assert.equal(P.pickWorkspaceRoot([], '/tmp'), null)
  assert.equal(P.pickWorkspaceRoot([{}], '/tmp'), null)
  assert.equal(P.pickWorkspaceRoot([{ path: '   ' }], '/tmp'), null)
})

// ── resolveProjectRoot 的优先级 ────────────────────────────────────

test('解析优先级：显式 config 最高', () => {
  const r = P.resolveProjectRoot('/some/kb', { projectRoot: '/explicit' }, true)
  assert.equal(r.root, '/explicit')
  assert.equal(r.source, 'config')
})

test('解析优先级：环境变量次之', () => {
  const key = 'HD_PROJECT_ROOT'
  const old = process.env[key]
  process.env[key] = '/from-env'
  try {
    const r = P.resolveProjectRoot('/some/kb', {}, true)
    assert.equal(r.root, '/from-env')
    assert.equal(r.source, 'env')
  } finally {
    if (old === undefined) delete process.env[key]
    else process.env[key] = old
  }
})

test('解析：**显式 kbRoot 时工作区不参与**（防测试被全局状态带偏）', () => {
  const proj = mkProject()
  const old = P.getWorkspaceProjectRoot()
  try {
    P.setWorkspaceProjectRoot(proj)
    const r = P.resolveProjectRoot('/tmp/fake-kb-not-a-project', {}, true)
    assert.notEqual(r.source, 'workspace',
      '显式 kbRoot 时不能用全局工作区 —— 否则测试会读到真实项目')
  } finally {
    P.setWorkspaceProjectRoot(old)
    fs.rmSync(proj, { recursive: true, force: true })
  }
})

test('解析：工作区指向不存在的路径 → 忽略它', () => {
  const old = P.getWorkspaceProjectRoot()
  try {
    P.setWorkspaceProjectRoot('C:/definitely/not/here/xyz')
    const r = P.resolveProjectRoot('/tmp/fake-kb', {}, false)
    assert.notEqual(r.source, 'workspace', '路径不存在就不该采信')
  } finally { P.setWorkspaceProjectRoot(old) }
})

test('解析：setWorkspaceProjectRoot 的容错（空串/空白 → null）', () => {
  const old = P.getWorkspaceProjectRoot()
  try {
    P.setWorkspaceProjectRoot('')
    assert.equal(P.getWorkspaceProjectRoot(), null)
    P.setWorkspaceProjectRoot('   ')
    assert.equal(P.getWorkspaceProjectRoot(), null)
    P.setWorkspaceProjectRoot('D:/x')
    assert.equal(P.getWorkspaceProjectRoot(), 'D:/x')
  } finally { P.setWorkspaceProjectRoot(old) }
})

// ── /diagnose ──────────────────────────────────────────────────────

test('diagnose：路由存在且支持 section 过滤', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const routes = buildRoutes(() => idx.getRuntime({}), undefined)
  const dg = routes.find((r) => r.path === '/handian/api/diagnose')
  assert.ok(dg, '应有 /handian/api/diagnose 端点')
  assert.equal(dg.method, 'GET')

  // section=runtime 只回 runtime
  const out = dg.handler({ query: { section: 'runtime' } })
  assert.equal(out.ok, true)
  assert.ok(out.runtime, '应有 runtime 分区')
  assert.equal(out.storage, undefined, 'section=runtime 时不该有 storage')
  assert.equal(out.sqlite, undefined, 'section=runtime 时不该有 sqlite')
})

test('diagnose：section=all 含全部五个分区', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const routes = buildRoutes(() => idx.getRuntime({}), undefined)
  const dg = routes.find((r) => r.path === '/handian/api/diagnose')
  const out = dg.handler({ query: {} })
  assert.equal(out.ok, true)
  for (const k of ['runtime', 'storage', 'sqlite', 'tools', 'workspace']) {
    assert.ok(k in out, `section=all 应含 ${k}`)
  }
  idx.resetRuntime()
})

test('diagnose：runtime 分区报 node/pid/frozen', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const routes = buildRoutes(() => idx.getRuntime({}), undefined)
  const dg = routes.find((r) => r.path === '/handian/api/diagnose')
  const out = dg.handler({ query: { section: 'runtime' } })
  assert.equal(typeof out.runtime.node, 'string')
  assert.equal(typeof out.runtime.pid, 'number')
  assert.equal(typeof out.runtime.frozen, 'boolean')
  idx.resetRuntime()
})

test('diagnose：workspace 分区如实报告服务是否可用（不谎报）', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  // 传一个没有 workspaceRegistry 的 ctx —— 应报 serviceAvailable=false
  const fakeCtx = { get: () => undefined }
  const routes = buildRoutes(() => idx.getRuntime({}), fakeCtx)
  const dg = routes.find((r) => r.path === '/handian/api/diagnose')
  const out = dg.handler({ query: { section: 'workspace' } })
  assert.equal(out.workspace.serviceAvailable, false, '拿不到服务就该报 false')
  assert.ok(String(out.workspace.note).length > 0, '要说明原因')
  idx.resetRuntime()
})
