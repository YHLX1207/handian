/**
 * 任务系统接入测试。
 *
 * 这套东西以前是**死代码**：11 个函数只有 2 个「读」被调用，
 * `createTask`/`startTask`/`logTask`/`recoverStale` 等 9 个全无调用者，
 * 面板还写着一句假提示「体检/增量会产生长任务」（它们只跑 173 ms，从不建任务）。
 *
 * 现在接上了：提炼 / 起草 / 复核 走任务；启动时清理遗留。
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
const T = await imp('tasks.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-task-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = P.resolvePaths({ kbRoot: kb, projectRoot: root })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

// ── 基本生命周期 ───────────────────────────────────────────────────

test('任务：beginTask 建出 running 状态并返回句柄', () => {
  const c = fresh()
  try {
    const h = T.beginTask(c.db, 'distill', { chars: 100 })
    assert.ok(h.id.startsWith('task_'))
    const t = T.getTask(c.db, h.id)
    assert.equal(t.status, 'running', 'beginTask 后应直接是 running')
    assert.equal(t.progress, 0)
    assert.equal(t.kind, 'distill')
    assert.deepEqual(t.input, { chars: 100 })
  } finally { c.cleanup() }
})

test('任务：log 更新 stage 与 progress，且 progress 被夹在 0-100', () => {
  const c = fresh()
  try {
    const h = T.beginTask(c.db, 'k', {})
    h.log('第一步', 30)
    let t = T.getTask(c.db, h.id)
    assert.equal(t.stage, '第一步')
    assert.equal(t.progress, 30)
    assert.equal(t.logs.length, 1)

    h.log('越界', 600)
    t = T.getTask(c.db, h.id)
    assert.equal(t.progress, 100, '**progress 应夹到 100**（面板直接显示它，不能出现 6000%）')

    h.log('负数', -5)
    assert.equal(T.getTask(c.db, h.id).progress, 0)
  } finally { c.cleanup() }
})

test('任务：runTask 成功 → succeeded，result 落库', async () => {
  const c = fresh()
  try {
    const out = await T.runTask(c.db, 'k', { a: 1 }, async (h) => {
      h.log('干活中', 50)
      return { ok: true, n: 7 }
    })
    assert.equal(out.ok, true)
    assert.equal(out.taskId.startsWith('task_'), true)
    const t = T.getTask(c.db, out.taskId)
    assert.equal(t.status, 'succeeded')
    assert.equal(t.progress, 100)
    assert.deepEqual(JSON.parse(t.result), { ok: true, n: 7 })
  } finally { c.cleanup() }
})

test('任务：runTask 抛错 → failed 且**不外抛**（调用方是后台跑，抛了没人接）', async () => {
  const c = fresh()
  try {
    let threw = false
    let out
    try {
      out = await T.runTask(c.db, 'k', {}, async () => { throw new Error('模型超时') })
    } catch { threw = true }
    assert.equal(threw, false, '**不应外抛**')
    assert.equal(out.ok, false)
    assert.equal(out.error, '模型超时')
    const t = T.getTask(c.db, out.taskId)
    assert.equal(t.status, 'failed')
    assert.equal(t.error, '模型超时')
  } finally { c.cleanup() }
})

test('任务：失败信息**截断到 400 字**（上游报错可能很长）', async () => {
  const c = fresh()
  try {
    const out = await T.runTask(c.db, 'k', {}, async () => { throw new Error('x'.repeat(2000)) })
    const t = T.getTask(c.db, out.taskId)
    assert.ok(t.error.length <= 400, `实际 ${t.error.length}`)
  } finally { c.cleanup() }
})

// ── 取消（协作式）──────────────────────────────────────────────────

test('任务：cancel 置标记，isCancelled 能查到', () => {
  const c = fresh()
  try {
    const h = T.beginTask(c.db, 'k', {})
    assert.equal(h.cancelled(), false)
    assert.equal(T.cancelTask(c.db, h.id), true)
    assert.equal(h.cancelled(), true, '**执行体靠它决定何时停**')
    assert.equal(T.getTask(c.db, h.id).status, 'cancelled')
  } finally { c.cleanup() }
})

test('任务：**被取消的执行体不会被 runTask 覆盖成成功**', async () => {
  const c = fresh()
  try {
    const out = await T.runTask(c.db, 'k', {}, async (h) => {
      T.cancelTask(c.db, h.id)   // 模拟「跑一半被取消」
      h.log('收到取消，提前返回')
      return { partial: true }
    })
    assert.equal(out.ok, false, '**取消优先于成功**')
    assert.equal(out.error, '用户取消')
    assert.equal(T.getTask(c.db, out.taskId).status, 'cancelled')
  } finally { c.cleanup() }
})

test('任务：已完成的任务不能取消（返回 false）', () => {
  const c = fresh()
  try {
    const h = T.beginTask(c.db, 'k', {})
    h.finish({ done: true })
    assert.equal(T.cancelTask(c.db, h.id), false)
  } finally { c.cleanup() }
})

test('任务：取消不存在的 id → false（不抛）', () => {
  const c = fresh()
  try {
    assert.equal(T.cancelTask(c.db, 'task_nope'), false)
  } finally { c.cleanup() }
})

// ── 重试与谱系 ─────────────────────────────────────────────────────

test('任务：retry **另起新任务**并记谱系（不覆盖历史）', () => {
  const c = fresh()
  try {
    const h = T.beginTask(c.db, 'distill', { chars: 50 })
    h.fail('第一次失败')
    const next = T.retryTask(c.db, h.id)
    assert.notEqual(next.id, h.id, '**必须是新任务**')
    assert.equal(next.retryOf, h.id)
    assert.equal(next.attempt, 2)
    assert.deepEqual(next.input, { chars: 50 }, '输入要带过来')
    // 原来那条仍在，失败原因没被抹掉
    const old = T.getTask(c.db, h.id)
    assert.equal(old.status, 'failed')
    assert.equal(old.error, '第一次失败')
  } finally { c.cleanup() }
})

test('任务：运行中不能重试（避免两条同时在跑）', () => {
  const c = fresh()
  try {
    const h = T.beginTask(c.db, 'k', {})
    assert.throws(() => T.retryTask(c.db, h.id), /正在运行/)
  } finally { c.cleanup() }
})

// ── 崩溃恢复 ───────────────────────────────────────────────────────

test('崩溃恢复：recoverStale 把 running 标成 interrupted（不再有假「进行中」）', () => {
  const c = fresh()
  try {
    const a = T.beginTask(c.db, 'k1', {})      // running
    const b = T.beginTask(c.db, 'k2', {})      // running
    b.finish({})                                // 这条已完成
    const n = T.recoverStale(c.db)
    assert.equal(n, 1, '只该收拾那一条 running 的')
    assert.equal(T.getTask(c.db, a.id).status, 'interrupted')
    assert.equal(T.getTask(c.db, a.id).error, '进程重启，任务中断')
    assert.equal(T.getTask(c.db, b.id).status, 'succeeded', '完成的不该被动')
  } finally { c.cleanup() }
})

test('崩溃恢复：**不误伤 queued**（还没起跑的任务不该判为中断）', () => {
  const c = fresh()
  try {
    const t = T.createTask(c.db, 'k', {})       // queued（没 startTask）
    const n = T.recoverStale(c.db)
    assert.equal(n, 0)
    assert.equal(T.getTask(c.db, t.id).status, 'queued', 'queued 不是 running，不该被收拾')
  } finally { c.cleanup() }
})

// ── 统计 ───────────────────────────────────────────────────────────

test('统计：按状态计数', () => {
  const c = fresh()
  try {
    const a = T.beginTask(c.db, 'k', {})
    const b = T.beginTask(c.db, 'k', {})
    a.finish({})
    b.fail('x')
    const s = T.stats(c.db)
    assert.equal(s.succeeded, 1)
    assert.equal(s.failed, 1)
  } finally { c.cleanup() }
})

test('统计：空库返回空对象（不抛）', () => {
  const c = fresh()
  try { assert.deepEqual(T.stats(c.db), {}) } finally { c.cleanup() }
})

// ── 路由 ───────────────────────────────────────────────────────────

test('路由：GET /api/tasks 返回任务与统计', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const get = routes.find((r) => r.path === '/handian/api/tasks' && r.method === 'GET')
    const h = T.beginTask(c.db, 'k', {})
    h.log('跑着', 40)
    const out = get.handler({ query: {} })
    assert.equal(out.ok, true)
    assert.ok(Array.isArray(out.tasks))
    assert.ok(out.tasks.some((x) => x.id === h.id))
    assert.equal(out.stats.running, 1, '统计里应有 1 个 running')
  } finally { c.cleanup(); idx.resetRuntime() }
})

test('路由：POST /api/tasks 支持 cancel 与 retry', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/tasks' && r.method === 'POST')

    const h = T.beginTask(c.db, 'k', {})
    const r1 = post.handler({}, { action: 'cancel', id: h.id })
    assert.equal(r1.ok, true)
    assert.equal(r1.cancelled, true)

    const r2 = post.handler({}, { action: 'retry', id: h.id })
    assert.equal(r2.ok, true)
    assert.ok(r2.taskId)
    assert.equal(r2.attempt, 2)

    const r3 = post.handler({}, { action: 'nope', id: h.id })
    assert.equal(r3.ok, false)
    assert.ok(String(r3.error).includes('cancel / retry'))

    const r4 = post.handler({}, { action: 'cancel' })
    assert.equal(r4.ok, false, '缺 id 应报错')
  } finally { c.cleanup(); idx.resetRuntime() }
})
