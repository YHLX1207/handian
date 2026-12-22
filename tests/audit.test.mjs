/**
 * 2026-10-28 全面审计发现的 bug 的回归测试。
 *
 * 审计方式：静态扫（未定义标识符 / 死导出 / 未用 import / 危险模式）
 * + 运行时扫（25 个端点逐个打）。
 *
 * 确认并修掉的两个**真 bug**：
 *   1. `changedSince()` 文档承诺「只读、不更新快照」，实现却调 `snapshot()` → `saveState()` 写盘
 *   2. `hd_incremental` 的 `reset: true` **文档写着、工具与路由都没实现**
 *      （`resetIncremental()` 存在却 0 处调用 → 敲了不报错、也什么都不做）
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const SRC = (p) => fs.readFileSync(path.join(ROOT, 'src', 'host', p), 'utf8')
const imp = (rel) => import('file:///' + path.join(ROOT, 'lib', 'host', rel).replace(/\\/g, '/'))

const P = await imp('paths.js')
const dbMod = await imp('db/db.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-audit-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  const paths = P.resolvePaths({ kbRoot: kb, projectRoot: root })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

// ── bug 1：changedSince 的「只读」承诺是假的 ──────────────────────

test('bug1：`changedSince` 已删除（文档说只读、实现却写盘）', async () => {
  const ch = await imp('changes.js')
  assert.equal(ch.changedSince, undefined,
    'changedSince 必须删掉 —— 它注释写「不更新快照」但调 snapshot() → saveState() 写盘')
})

test('bug1：只读版 `peek` 仍在，且**真的不写**快照', async () => {
  const ch = await imp('changes.js')
  assert.equal(typeof ch.peek, 'function', 'peek 是只读版本，必须留')
  const c = fresh()
  try {
    // 首次 peek：还没有基线
    const before = fs.existsSync(path.join(c.paths.derivedDir, 'changes.json'))
    ch.peek(c.paths)
    const after = fs.existsSync(path.join(c.paths.derivedDir, 'changes.json'))
    assert.equal(before, after,
      '**peek 不该创建 changes.json** —— 它承诺无副作用')
  } finally { c.cleanup() }
})

test('bug1：`snapshot` 才是写快照的那个（对照）', async () => {
  const ch = await imp('changes.js')
  const c = fresh()
  try {
    const f = path.join(c.paths.derivedDir, 'changes.json')
    assert.equal(fs.existsSync(f), false, '前置：还没有基线')
    ch.snapshot(c.paths)
    assert.equal(fs.existsSync(f), true, 'snapshot 应写出基线')
  } finally { c.cleanup() }
})

// ── bug 2：hd_incremental 的 reset ────────────────────────────────

test('bug2：`hd_incremental` 暴露 `reset` 参数', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => idx.getRuntime({}))
  const inc = tools['hd_incremental']
  assert.ok(inc, '应有 hd_incremental')
  assert.ok('reset' in inc.parameters.properties,
    '**必须暴露 reset** —— AGENTS.md 写着「重置：hd_incremental 带 reset: true」，早先工具里根本没这参数')
  idx.resetRuntime()
})

test('bug2：`resetIncremental` 真的被调用（不再是死代码）', () => {
  const t = SRC('tools.ts')
  const r = SRC('route.ts')
  assert.match(t, /resetIncremental\s*\(/, '工具侧应调用它')
  assert.match(r, /resetIncremental\s*\(/, '路由侧也应支持')
  assert.match(t, /import \{[^}]*resetIncremental[^}]*\} from '\.\/incremental\.ts'/, '要 import 进来')
})

test('bug2：reset 清空 findings，但**不动 proposals/docs**（只清指纹）', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const T = await imp('tasks.js')
  void T
  const c = fresh()
  try {
    // 造两条指纹 + 一条候选
    c.db.prepare(`INSERT INTO findings (fingerprint, check_name, identity, first_seen)
                  VALUES (?,?,?,?)`).run('fp1', 'r19', 'r19:x', new Date().toISOString())
    c.db.prepare(`INSERT INTO findings (fingerprint, check_name, identity, first_seen)
                  VALUES (?,?,?,?)`).run('fp2', 'r19', 'r19:y', new Date().toISOString())
    const beforeP = c.db.prepare('SELECT COUNT(*) AS n FROM proposals').get().n

    const tools = {}
    registerTools({ register: (t) => { tools[t.name] = t; return () => { } } },
      () => ({ db: c.db, paths: c.paths, config: {} }))
    const out = await tools['hd_incremental'].execute({ reset: true })

    assert.equal(out.ok, true)
    assert.equal(out.reset, true)
    assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM findings').get().n, 0,
      'reset 应清空 findings')
    assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM proposals').get().n, beforeP,
      '**reset 不该动 proposals** —— 它只清指纹，不删已建的候选')
  } finally { c.cleanup(); idx.resetRuntime() }
})

test('bug2：路由也认 reset', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    c.db.prepare(`INSERT INTO findings (fingerprint, check_name, identity, first_seen)
                  VALUES (?,?,?,?)`).run('fp3', 'r19', 'r19:z', new Date().toISOString())
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/incremental' && r.method === 'POST')
    assert.ok(post, '应有 POST /api/incremental')
    const out = post.handler({}, { reset: true })
    assert.equal(out.ok, true)
    assert.equal(out.reset, true)
    assert.equal(c.db.prepare('SELECT COUNT(*) AS n FROM findings').get().n, 0)
  } finally { c.cleanup(); idx.resetRuntime() }
})

// ── 死导出 / 未用 import（守规则，不只是守现状）──────────────────

test('清理：4 个未使用的 import 已移除', () => {
  const cases = [
    ['docvers.ts', 'diffLineCount'],
    ['review.ts', 'getSetting'],
  ]
  for (const [f, name] of cases) {
    const t = SRC(f)
    const n = (t.match(new RegExp('\\b' + name + '\\b', 'g')) || []).length
    assert.equal(n, 0, `${f} 里不该再出现 ${name}（只是 import 了从没用）`)
  }
})

test('清理：全仓 import 名都在文件里被用过（规则化）', async () => {
  const files = fs.readdirSync(path.join(ROOT, 'src', 'host')).filter((f) => f.endsWith('.ts'))
  const bad = []
  for (const f of files) {
    const t = SRC(f)
    const body = t.replace(/^import[\s\S]*?from\s*'[^']*'\n?/gm, '')
    for (const m of t.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
      for (const part of m[1].split(',')) {
        const k = part.trim().split(/\s+as\s+/).pop().trim()
        if (!k || k.startsWith('type ')) continue
        if (!new RegExp('\\b' + k.replace(/\$/g, '\\$') + '\\b').test(body)) bad.push(f + ' → ' + k)
      }
    }
  }
  assert.equal(bad.length, 0, '未使用的 import：\n' + bad.join('\n'))
})


// ── bug 3/4：appendToManual 的 BOM 与 CSV 转义 ─────────────────────

test('bug3：appendToManual **保留原文件的 BOM 状态**（不凭空加）', async () => {
  const L = await imp('learn.js')
  const c = fresh()
  try {
    const csv = path.join(c.kb, '20_术语库', 'terms_manual.csv')
    // 无 BOM + CRLF（照真实文件的形态）
    fs.writeFileSync(csv, ['en,domain,zh,type,scope,aliases,forbidden,note,status',
      'Battery,itemname,电池,misc,mod,,,原版,approved'].join('\r\n') + '\r\n', 'utf8')
    L.appendToManual(c.paths, [{ en: 'NewTerm', zh: '新词', count: 3, where: '已上传', strong: false }], { dryRun: false })
    const raw = fs.readFileSync(csv, 'utf8')
    assert.equal(raw.charCodeAt(0) === 0xFEFF, false,
      '**原文件没有 BOM 就不该加**（AGENTS.md 要求无 BOM，check.py R01 会拦）')
  } finally { c.cleanup() }
})

test('bug3：appendToManual **保留 CRLF 行尾**（不把全文改成 LF）', async () => {
  const L = await imp('learn.js')
  const c = fresh()
  try {
    const csv = path.join(c.kb, '20_术语库', 'terms_manual.csv')
    fs.writeFileSync(csv, ['en,domain,zh,type,scope,aliases,forbidden,note,status',
      'Battery,itemname,电池,misc,mod,,,原版,approved'].join('\r\n') + '\r\n', 'utf8')
    L.appendToManual(c.paths, [{ en: 'NewTerm', zh: '新词', count: 3, where: '已上传', strong: false }], { dryRun: false })
    const raw = fs.readFileSync(csv, 'utf8')
    assert.equal((raw.match(/(?<!\r)\n/g) || []).length, 0,
      '**不该出现裸 LF** —— 否则「只追加一行」会变成「全文 108 行全变」，git diff 一片红')
    assert.ok((raw.match(/\r\n/g) || []).length >= 3, '应保持 CRLF')
  } finally { c.cleanup() }
})

test('bug4：appendToManual **转义含逗号的字段**（否则整行列错位）', async () => {
  const L = await imp('learn.js')
  const c = fresh()
  try {
    const csv = path.join(c.kb, '20_术语库', 'terms_manual.csv')
    fs.writeFileSync(csv, 'en,domain,zh,type,scope,aliases,forbidden,note,status\r\n', 'utf8')
    // 实测候选里真有这种（Wandering spawn radius, tiles）
    L.appendToManual(c.paths, [
      { en: 'Wandering spawn radius, tiles', zh: '游荡生成半径', count: 5, where: '已上传', strong: true },
    ], { dryRun: false, domain: 'ig_ui' })
    const lines = fs.readFileSync(csv, 'utf8').split(/\r?\n/).filter(Boolean)
    const parse = (l) => { const o = []; let x = '', q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === ',' && !q) { o.push(x); x = '' } else x += ch } o.push(x); return o }
    const ncol = parse(lines[0]).length
    for (const l of lines.slice(1)) {
      assert.equal(parse(l).length, ncol, '**列数必须一致** —— join(\',\') 会让含逗号的 en 多一列：' + l)
    }
    // 且该字段被双引号包住
    assert.ok(/"Wandering spawn radius, tiles"/.test(fs.readFileSync(csv, 'utf8')),
      '含逗号的字段应被双引号包住')
  } finally { c.cleanup() }
})

test('bug4：dryRun 默认**不写文件**', async () => {
  const L = await imp('learn.js')
  const c = fresh()
  try {
    const csv = path.join(c.kb, '20_术语库', 'terms_manual.csv')
    fs.writeFileSync(csv, 'en,domain,zh,type,scope,aliases,forbidden,note,status\r\n', 'utf8')
    const before = fs.readFileSync(csv, 'utf8')
    const out = L.appendToManual(c.paths, [{ en: 'X', zh: '叉', count: 2, where: 'w', strong: false }])
    assert.ok('wouldAdd' in out, '默认应返回 wouldAdd（预演）')
    assert.equal(fs.readFileSync(csv, 'utf8'), before, '**预演不该动文件**')
  } finally { c.cleanup() }
})

test('体验：hd_learn 暴露 apply（挖出候选 → 入库的断链已接上）', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => idx.getRuntime({}))
  const learn = tools['hd_learn']
  assert.ok('apply' in learn.parameters.properties, '**必须暴露 apply** —— 早先只能手工粘贴 CSV')
  idx.resetRuntime()
})

test('体验：路由提供 POST /api/learn（面板入库按钮依赖它）', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const routes = buildRoutes(() => idx.getRuntime({}), undefined)
  const post = routes.find((r) => r.path === '/handian/api/learn' && r.method === 'POST')
  assert.ok(post, '应有 POST /handian/api/learn')
  // GET 也要带上 write 预告，免得点了才知道全跳过
  const get = routes.find((r) => r.path === '/handian/api/learn' && r.method === 'GET')
  const out = get.handler({ query: {} })
  assert.ok('write' in out, 'GET 应带 write 预告（会加几条）')
  idx.resetRuntime()
})


// ── bug 5：sources.locator 缺省会让批准崩掉 ────────────────────────

test('bug5：候选没写 locator 时，批准**不该崩**（node:sqlite 不接受 undefined）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    // 故意只给 kind + ref（locator 是类型上的可选项）
    const p = R.createProposal(c.db, 'create', {
      title: '无 locator 的候选', body: '内容', kind: 'issue',
      sources: [{ kind: 'session', ref: '某次会话' }],
    }, { origin: 'test' })
    // 原来这里 TypeError: Provided value cannot be bound to SQLite parameter 5
    assert.doesNotThrow(() => R.approve(c.db, c.paths, p.id, {}),
      '**locator 缺省不该让整次批准崩掉**')
    assert.equal(R.getProposal(c.db, p.id).status, 'approved')
  } finally { c.cleanup() }
})

test('bug5：locator 为空时写库**不抛**，且能读回来（空串）', async () => {
  const R = await imp('review.js')
  const store = await imp('store.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: '空 locator', body: '正文内容', kind: 'issue',
      sources: [{ kind: 'file', ref: 'x.md', locator: '' }],
    }, { origin: 'test' })
    // ⚠️ `createProposal` 的返回里**没有 slug**（那是 approve 的返回值）
    const ap = R.approve(c.db, c.paths, p.id, {})
    const d = store.getDoc(c.db, ap.slug)
    assert.ok(d, '应能读回文档：' + JSON.stringify(ap))
    const srcs = d.sources ?? []
    assert.equal(srcs.length, 1)
    assert.equal(srcs[0].locator, '', '缺省应落成空串，而不是 undefined/null')
  } finally { c.cleanup() }
})

// ── 体验：审核误拒之后能救回来 ────────────────────────────────────

test('审核误拒：`unreject` 把 rejected 退回 pending', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: '误拒', body: '内容', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.reject(c.db, p.id, '手滑')
    assert.equal(R.getProposal(c.db, p.id).status, 'rejected')
    const out = R.unreject(c.db, p.id, '点错了', 'test')
    assert.equal(out.status, 'pending', '**应退回待审**')
  } finally { c.cleanup() }
})

test('审核误拒：撤销会**清掉 decided_at / decided_by**（否则数据自相矛盾）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.reject(c.db, p.id, '手滑')
    const dec = R.getProposal(c.db, p.id)
    assert.ok(dec.decidedAt || dec.decidedBy, '拒绝后应有决定痕迹')
    R.unreject(c.db, p.id, '')
    const after = R.getProposal(c.db, p.id)
    assert.equal(after.decidedAt, '', '退回后 decided_at 应清空')
    assert.equal(after.decidedBy, '', '退回后 decided_by 应清空')
  } finally { c.cleanup() }
})

test('审核误拒：审核日志**只追加**（保留最初的 rejected 记录）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.reject(c.db, p.id, '手滑拒绝')
    R.unreject(c.db, p.id, '点错了')
    const acts = c.db.prepare('SELECT action FROM review_log WHERE proposal_id=? ORDER BY id')
      .all(p.id).map((r) => r.action)
    assert.deepEqual(acts, ['created', 'rejected', 'unrejected'],
      '历史不该被抹掉 —— 能看出「谁拒过、谁又捞回来」')
  } finally { c.cleanup() }
})

test('审核误拒：**已批准的不让撤销**（应走版本回退，不是撤销审批）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.approve(c.db, c.paths, p.id, {})
    assert.throws(() => R.unreject(c.db, p.id, ''), /已批准/)
  } finally { c.cleanup() }
})

test('审核误拒：**还待审的不让撤销**（无意义）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    assert.throws(() => R.unreject(c.db, p.id, ''), /只有/)
  } finally { c.cleanup() }
})

test('审核误拒：conflict 也能退回', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    // 直接置成 conflict（模拟「目标被改动」那条路）
    c.db.prepare("UPDATE proposals SET status='conflict' WHERE id=?").run(p.id)
    const out = R.unreject(c.db, p.id, '')
    assert.equal(out.status, 'pending')
  } finally { c.cleanup() }
})

test('体验：hd_review 暴露 unreject，路由也认它', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const { buildRoutes } = await imp('route.js')
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => idx.getRuntime({}))
  assert.ok('action' in tools['hd_review'].parameters.properties,
    '**工具应暴露 action=unreject** —— 早先只能靠重提新候选救')
  const routes = buildRoutes(() => idx.getRuntime({}), undefined)
  assert.ok(routes.some((r) => r.path === '/handian/api/review' && r.method === 'POST'),
    '路由应支持 POST（含 unreject）')
  idx.resetRuntime()
})

// ── 体验：hd_tasks 能取消/重试 ────────────────────────────────────

test('体验：hd_tasks 暴露 cancel / retry', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => idx.getRuntime({}))
  const tk = tools['hd_tasks']
  assert.deepEqual(tk.parameters.properties.action.enum, ['cancel', 'retry'],
    '**早先只能查、不能取消** —— agent 想中止长任务只能去点面板')
  idx.resetRuntime()
})

test('体验：hd_tasks 的 cancel 真的置标记', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const T = await imp('tasks.js')
  const c = fresh()
  try {
    const tools = {}
    registerTools({ register: (t) => { tools[t.name] = t; return () => { } } },
      () => ({ db: c.db, paths: c.paths, config: {} }))
    const h = T.beginTask(c.db, 'k', {})
    const out = await tools['hd_tasks'].execute({ action: 'cancel', id: h.id })
    assert.equal(out.ok, true)
    assert.equal(out.cancelled, true)
    assert.equal(T.isCancelled(c.db, h.id), true, '执行体应能查到已取消')
    // 无 id / 不存在
    assert.equal((await tools['hd_tasks'].execute({ action: 'cancel' })).ok, false)
    const gone = await tools['hd_tasks'].execute({ action: 'cancel', id: 'task_nope' })
    assert.equal(gone.ok, true)
    assert.equal(gone.cancelled, false, '不存在时应返回 cancelled=false，而不是抛')
  } finally { c.cleanup(); idx.resetRuntime() }
})

test('体验：hd_tasks 的 retry 另起新任务并记谱系', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const T = await imp('tasks.js')
  const c = fresh()
  try {
    const tools = {}
    registerTools({ register: (t) => { tools[t.name] = t; return () => { } } },
      () => ({ db: c.db, paths: c.paths, config: {} }))
    const h = T.beginTask(c.db, 'k', { a: 1 })
    h.fail('第一次失败')
    const out = await tools['hd_tasks'].execute({ action: 'retry', id: h.id })
    assert.equal(out.ok, true)
    assert.notEqual(out.task.id, h.id, '**必须是新任务**')
    assert.equal(out.task.retryOf, h.id)
    assert.equal(out.attempt, 2)
  } finally { c.cleanup(); idx.resetRuntime() }
})


// ── 本轮（第二轮全面分析）修的项 ───────────────────────────────────

test('② incremental：响应**回吐 dryRun**（早先是 undefined，调用方无法确认跑没跑）', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/incremental' && r.method === 'POST')
    const out = post.handler({}, {})
    assert.equal(out.dryRun, true, '默认应是预演')
    assert.ok(String(out.note).includes('预演'), '应说明这次是预演')
    assert.equal(out.ok, true)
  } finally { c.cleanup(); idx.resetRuntime() }
})

test('① propose：支持 `create: true` 新建（面板早先只能改已有文档）', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/review' && r.method === 'POST')

    // 新建缺来源 → 必须被 P6 挡住
    const noSrc = post.handler({}, {
      action: 'propose', create: true,
      payload: { title: '新知识', body: '正文' },
    })
    assert.equal(noSrc.ok, false, 'P6：没有来源不该进库')
    assert.equal(noSrc.code, 'SOURCES_REQUIRED')

    // 带来源 → 建出 create 候选
    const ok = post.handler({}, {
      action: 'propose', create: true,
      payload: {
        title: '新知识', body: '正文', kind: 'issue',
        sources: [{ kind: 'session', ref: '某次会话' }],
      },
    })
    assert.equal(ok.ok, true, '带来源应能新建')
    assert.equal(ok.created, true)
    assert.equal(ok.proposal.action, 'create')
    assert.equal(ok.proposal.status, 'pending', '**落草稿，批准才生效**')

    /**
     * 回归：**批准的 create 候选，文档必须是 approved**（2026-10-30 修）。
     *
     * 早期 `hd_propose` 在 payload 里写死 `status: 'draft'`，
     * `approve()` 的 create 分支又原样采用 payload.status →
     * 「点了批准、队列记 approved，正文却还是 draft」。
     * 实测批量批 23 条，23 篇全挂 draft，`hd_get`/`hd_ask` 也报 draft，
     * 后续 agent 按 AGENTS.md「draft 不能当已确认事实」直接拒用。
     *
     * 这里同时钉两件事：payload 里不该带 status；批准后文档应是 approved。
     */
    assert.ok(
      !('status' in (ok.proposal.payload ?? {})),
      'hd_propose 不该在 payload 里塞 status —— 会让批准后的文档停在 draft',
    )
    const R = await imp('review.js')
    const S = await imp('store.js')
    const out = R.approve(c.db, c.paths, ok.proposal.id)
    assert.equal(out.slug, '新知识')
    const doc = S.getDoc(c.db, out.slug)
    assert.equal(doc.status, 'approved', '批准后的知识必须是 approved，不能停在 draft')
    // 磁盘 frontmatter 也要跟上（否则只修了索引、正文还写着 draft）
    const md = fs.readFileSync(doc.path, 'utf8')
    assert.ok(/^status:\s*approved\s*$/m.test(md), '正文 frontmatter 的 status 也必须是 approved')

    /**
     * 回归：**update 候选能改 sources**（2026-10-30 修）。
     *
     * 早先 `approve()` 的 update 分支给 8 个字段都写了 `if (payload.x)`，
     * 唯独漏掉 `sources` —— 它在 create 用过两次（校验、写入），
     * update 时被**静默丢弃**：提交成功、批准成功，证据链却一字未变。
     */
    const upd = R.createProposal(c.db, 'update', {
      body: doc.body,
      sources: [{ kind: 'file', ref: '新证据.md' }],
    }, { targetSlug: out.slug })
    R.approve(c.db, c.paths, upd.id)
    const after = S.getDoc(c.db, out.slug)
    assert.equal(after.sources.length, 1, 'update 后 sources 应被替换为新证据')
    assert.equal(after.sources[0].ref, '新证据.md', 'sources 内容要真的变过来')
  } finally { c.cleanup(); idx.resetRuntime() }
})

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

test('④ 内部辅助：7 个纯自用函数**不再 export**（避免误当对外 API）', async () => {
  const cases = [
    ['changes.js', 'hashFile'], ['changes.js', 'loadState'],
    ['incremental.js', 'itemIdentity'],
    ['kbs.js', 'defaultRegistry'], ['kbs.js', 'docsAt'], ['docvers.js', 'getVersion'],
  ]
  for (const [f, name] of cases) {
    const m = await imp(f)
    assert.equal(m[name], undefined,
      f + '.' + name + ' 是纯内部辅助（跨文件 0 引用），不该 export')
  }
})

// ── 客户端 bundle 不强制立即加载（2026-10-29） ────────────────────
//
// `dsh.client.immediately: true` 会让 159.7 KB 的客户端 bundle 在**每个会话**
// 启动时都加载 —— 与汉化无关的项目也要付这份代价。
// 实测其它带 UI 的插件（dsh-session-manager / dshmarket / dsh-providers-hub /
// dsh-web-search-fetch）都不设该字段，面板照样正常，说明默认是按需加载。

test('清单：`dsh.client` 不设 `immediately: true`（否则每个会话都加载面板 bundle）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const client = pkg?.dsh?.client ?? {}
  assert.notEqual(client.immediately, true,
    '`immediately: true` 会让客户端 bundle 全局立即加载，应移除（见本条注释）')
  assert.equal(client.platform, 'web', '面板是 web 端插件')
})

// ── 作用域：库外会话的工具策略（2026-10-29） ──────────────────────

// 背景：DSH 的工具是**全局注册**的，别的项目的会话也能看到这 26 个 `hd_*`。
// 只做注入隔离不够 —— agent 可能因为「工具列表里有 hd_ask」去调用、读到汉化知识。
// 组合策略：检索类静默返回空，指名访问类抛 403。

test('作用域：库外会话 —— 检索类返回空，指名访问类抛 403', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const { ScopeError } = await imp('scope.js')
  const rt = idx.getRuntime({})
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => rt)

  const inside = { agent: { session: { header: { cwd: rt.paths.projectRoot } } } }
  const outside = { agent: { session: { header: { cwd: 'C:/definitely/not/this/project' } } } }
  try {
    // ① 项目内：正常返回
    const okAsk = await tools['hd_ask'].execute({ query: '空格' }, inside)
    assert.equal(okAsk.outside, undefined, '项目内不应被标记为库外')
    assert.ok((okAsk.total ?? 0) > 0, '项目内应能检索到结果')

    // ② 库外：检索类返回空 + 一行说明，**不抛错**
    const emptyAsk = await tools['hd_ask'].execute({ query: '空格' }, outside)
    assert.equal(emptyAsk.outside, true, 'hd_ask 应标为库外')
    assert.equal(emptyAsk.total, 0, 'hd_ask 库外应返回 0 条')
    assert.deepEqual(emptyAsk.results, [], 'hd_ask 库外不应返回内容')
    assert.ok(String(emptyAsk.note).includes('不在汉化项目内'), '应说明原因')

    // ③ 库外：指名访问类**抛 SCOPE_FORBIDDEN**
    for (const name of ['hd_get', 'hd_prep', 'hd_propose']) {
      await assert.rejects(
        () => tools[name].execute({ slug: 'x', file: 'x', title: 'x', body: 'x', sources: [] }, outside),
        (e) => e instanceof ScopeError || e.code === 'SCOPE_FORBIDDEN',
        `${name} 在库外应抛 SCOPE_FORBIDDEN`,
      )
    }

    // ④ 不传 exec（测试/脚本直接调）：**不拦**，交给工具自身处理
    const noExec = await tools['hd_ask'].execute({ query: '空格' })
    assert.equal(noExec.outside, undefined, '无 exec 时不做作用域拦截')
  } finally { idx.resetRuntime() }
})
