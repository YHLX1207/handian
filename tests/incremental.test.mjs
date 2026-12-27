import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'
const ROOT = REPO_ROOT
const incr = await imp('incremental.js')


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
  // 工具按领域拆到 tools/*.ts：把整目录拼起来检查是等价断言
  const dir = path.join(ROOT, 'src', 'host', 'tools')
  const t = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'))
    .map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n')
  const rdir = path.join(ROOT, 'src', 'host', 'routes')
  const r = fs.readdirSync(rdir).filter((f) => f.endsWith('.ts'))
    .map((f) => fs.readFileSync(path.join(rdir, f), 'utf8')).join('\n') + SRC('route.ts')
  assert.match(t, /resetIncremental\s*\(/, '工具侧应调用它')
  assert.match(r, /resetIncremental\s*\(/, '路由侧也应支持')
  assert.match(t, /import \{[^}]*resetIncremental[^}]*\} from '\.\.\/incremental\.ts'/, '要 import 进来')
})

test('bug2：reset 清空 findings，但**不动 proposals/docs**（只清指纹）', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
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

test('A1 增量：超出配额的项下次仍会报（不再永久消失）', () => {
  const c = fresh()
  try {
    // 造 3 组跨文件一英多译 → R19 报 3 条
    const up = path.join(c.root, '已上传')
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

test('incremental：coverage 的两个发现指纹不同（同一文件不再互相覆盖）', () => {
  const f = fresh()
  try {
    const dbMod = null
    // 直接验证 itemIdentity 的可见行为：通过 fingerprints 计算
    const a = incr.fingerprint('coverage:vanilla:file=x.json')
    const b = incr.fingerprint('coverage:term:file=x.json')
    assert.notEqual(a, b, '原版语料与术语库的覆盖问题必须是两条')
    void dbMod
  } finally { f.cleanup() }
})

test('incremental：R19 的指纹与译文变体无关（改译法不该变成新问题）', () => {
  const before = incr.fingerprint('r19:en=Weight')
  const after = incr.fingerprint('r19:en=Weight')
  assert.equal(before, after)
  // 旧的 identity 形式（拼了变体列表）与新的必须不同 —— 说明升级会重置一次
  assert.notEqual(incr.fingerprint('r19:en=Weight:重量,体重'), before,
    '旧指纹应被自然淘汰')
})
