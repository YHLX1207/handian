/**
 * llm.ts 记账测试。
 *
 * 为什么这项要单独测：记账**不能影响业务**（调模型已经成功了，
 * 不能因为记不上账就把成功当失败），而且**失败的那次也必须记**
 * —— 最难排查的调用反而最需要记录。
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
const L = await imp('llm.js')
const D = await imp('distill.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-llm-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

// ── schema ─────────────────────────────────────────────────────────

test('schema：llm_calls 表存在，版本升到 3', () => {
  const c = fresh()
  try {
    const t = c.db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='llm_calls'").get()
    assert.ok(t, 'llm_calls 表应存在')
    const v = c.db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()
    assert.equal(String(v.value), '3', 'schema_version 应为 3')
  } finally { c.cleanup() }
})

test('schema：旧库（v2）能平滑升到 v3（不丢数据）', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-v2-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  try {
    // 造一个 v2 库：建表、写数据、版本记为 2
    {
      const db = dbMod.openDb(paths.dbPath)
      db.prepare(
        `INSERT INTO docs (id, slug, title, kind, status, verify_state, confidence, parent, path, body_text, created_at, updated_at)
         VALUES ('d1','d1','甲','issue','approved','observed','medium','','','正文','2026-01-01','2026-01-01')`).run()
      db.prepare("UPDATE meta SET value='2' WHERE key='schema_version'").run()
      dbMod.closeDb()
    }
    // 再打开 → 应自动升到 3 且旧数据还在
    const db2 = dbMod.openDb(paths.dbPath)
    const v = db2.prepare("SELECT value FROM meta WHERE key='schema_version'").get()
    assert.equal(String(v.value), '3', '应升到 v3')
    const d = db2.prepare("SELECT title FROM docs WHERE slug='d1'").get()
    assert.equal(String(d.title), '甲', '**旧数据不能丢**')
    const t = db2.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='llm_calls'").get()
    assert.ok(t, '升级时应建出 llm_calls 表')
  } finally { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) }
})

// ── 记录 ───────────────────────────────────────────────────────────

test('记账：记一行并读回来（字段齐全）', () => {
  const c = fresh()
  try {
    const id = L.recordCall(c.db, {
      source: 'distill', model: 'deepseek-flash', ok: true,
      promptTokens: 100, completionTokens: 50, totalTokens: 150,
      elapsedMs: 1234, finishReason: 'stop',
      attempts: [{ model: 'deepseek-flash', status: 200 }],
      chars: 400,
    })
    assert.ok(id > 0, '应返回新行 id')
    const rows = L.listCalls(c.db, 10)
    assert.equal(rows.length, 1)
    const r = rows[0]
    assert.equal(r.source, 'distill')
    assert.equal(r.model, 'deepseek-flash')
    assert.equal(r.ok, true)
    assert.equal(r.promptTokens, 100)
    assert.equal(r.completionTokens, 50)
    assert.equal(r.totalTokens, 150)
    assert.equal(r.elapsedMs, 1234)
    assert.equal(r.finishReason, 'stop')
    assert.ok(r.attempts.includes('deepseek-flash=200'))
    assert.equal(r.chars, 400)
  } finally { c.cleanup() }
})

test('记账：**取不到 usage 也要记**（token 记 0，但这次调用留下）', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'moddraft-draft', model: 'm', ok: true, chars: 900 })
    const rows = L.listCalls(c.db, 5)
    assert.equal(rows.length, 1, '**必须有一条**')
    assert.equal(rows[0].totalTokens, 0)
    assert.equal(rows[0].chars, 900, '字符数至少能反映规模')
  } finally { c.cleanup() }
})

test('记账：**失败也要记**（带错误原因）', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, {
      source: 'distill', model: 'm', ok: false,
      error: '所有模型都没成功：m: HTTP 429',
      attempts: [{ model: 'm', status: 429 }],
    })
    const r = L.listCalls(c.db, 5)[0]
    assert.equal(r.ok, false)
    assert.ok(r.error.includes('429'), '错误原因要留下')
    assert.ok(r.attempts.includes('429'), '试过哪些也要留下')
  } finally { c.cleanup() }
})

test('记账：source 能区分不同路径（提炼 vs 起草 vs 复核）', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'm', ok: true })
    L.recordCall(c.db, { source: 'moddraft-draft', model: 'm', ok: true })
    L.recordCall(c.db, { source: 'moddraft-recheck', model: 'm', ok: true })
    const st = L.usageStats(c.db)
    const srcs = st.bySource.map((x) => x.source).sort()
    assert.deepEqual(srcs, ['distill', 'moddraft-draft', 'moddraft-recheck'])
  } finally { c.cleanup() }
})

test('记账：只追加 —— 重复记不覆盖（历史保留）', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'm', ok: true, totalTokens: 10 })
    L.recordCall(c.db, { source: 'distill', model: 'm', ok: true, totalTokens: 20 })
    const rows = L.listCalls(c.db, 10)
    assert.equal(rows.length, 2, '两条都在')
    assert.equal(rows[0].totalTokens, 20, '最新的在前')
    assert.equal(rows[1].totalTokens, 10)
  } finally { c.cleanup() }
})

test('记账：表不存在时安静返回 0（**不抛，不能影响业务**）', () => {
  const c = fresh()
  try {
    c.db.exec('DROP TABLE llm_calls')
    let id
    assert.doesNotThrow(() => {
      id = L.recordCall(c.db, { source: 'distill', model: 'm', ok: true })
    })
    assert.equal(id, 0, '记不上就返回 0，不抛')
  } finally { c.cleanup() }
})

test('记账：字符串截断（错误信息不会撑爆库）', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, {
      source: 'distill', model: 'm', ok: false,
      error: 'x'.repeat(2000),
      finishReason: 'y'.repeat(200),
    })
    const r = L.listCalls(c.db, 1)[0]
    assert.ok(r.error.length <= 400, `错误信息应截断，实际 ${r.error.length}`)
    assert.ok(r.finishReason.length <= 40)
  } finally { c.cleanup() }
})

// ── 统计 ───────────────────────────────────────────────────────────

test('统计：空库时全为 0（不抛）', () => {
  const c = fresh()
  try {
    const s = L.usageStats(c.db)
    assert.equal(s.total, 0)
    assert.equal(s.totalTokens, 0)
    assert.deepEqual(s.byModel, [])
    assert.deepEqual(s.bySource, [])
    assert.ok(L.renderUsage(c.db).includes('还没有'))
  } finally { c.cleanup() }
})

test('统计：总次数 / 成功失败 / token 合计 / 平均耗时', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'a', ok: true, promptTokens: 100, completionTokens: 50, totalTokens: 150, elapsedMs: 1000 })
    L.recordCall(c.db, { source: 'distill', model: 'a', ok: true, promptTokens: 200, completionTokens: 100, totalTokens: 300, elapsedMs: 2000 })
    L.recordCall(c.db, { source: 'moddraft-draft', model: 'b', ok: false, elapsedMs: 3000 })
    const s = L.usageStats(c.db)
    assert.equal(s.total, 3)
    assert.equal(s.ok, 2)
    assert.equal(s.failed, 1)
    assert.equal(s.totalTokens, 450)
    assert.equal(s.promptTokens, 300)
    assert.equal(s.completionTokens, 150)
    assert.equal(s.elapsedMs, 6000)
    assert.equal(s.avgMs, 2000)
    assert.equal(s.noUsage, 1, '有一次没拿到 token 数，要能看出来')
  } finally { c.cleanup() }
})

test('统计：按模型与按来源分组', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'a', ok: true, totalTokens: 100 })
    L.recordCall(c.db, { source: 'distill', model: 'a', ok: true, totalTokens: 100 })
    L.recordCall(c.db, { source: 'distill', model: 'b', ok: false, totalTokens: 50 })
    const s = L.usageStats(c.db)
    const a = s.byModel.find((x) => x.model === 'a')
    assert.equal(a.calls, 2)
    assert.equal(a.tokens, 200)
    assert.equal(a.failed, 0)
    const b = s.byModel.find((x) => x.model === 'b')
    assert.equal(b.failed, 1)
    const d = s.bySource.find((x) => x.source === 'distill')
    assert.equal(d.calls, 3)
  } finally { c.cleanup() }
})

test('统计：最近一次调用的时刻', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'm', ok: true })
    const s = L.usageStats(c.db)
    assert.ok(s.lastAt.startsWith('20'), `应是 ISO 时间，实际 ${s.lastAt}`)
  } finally { c.cleanup() }
})

test('统计：能渲染成可读文本', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'deepseek-flash', ok: true, totalTokens: 150, elapsedMs: 1000 })
    const txt = L.renderUsage(c.db)
    assert.ok(txt.includes('1 次'))
    assert.ok(txt.includes('150'))
    assert.ok(txt.includes('deepseek-flash'))
    assert.ok(txt.includes('按来源'))
  } finally { c.cleanup() }
})

test('清空：默认不执行（要显式 confirm）', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'distill', model: 'm', ok: true })
    const r1 = L.resetUsage(c.db)
    assert.equal(r1.cleared, false)
    assert.equal(L.usageStats(c.db).total, 1, '默认不该清')
    const r2 = L.resetUsage(c.db, true)
    assert.equal(r2.cleared, true)
    assert.equal(r2.rows, 1)
    assert.equal(L.usageStats(c.db).total, 0)
  } finally { c.cleanup() }
})

// ── callModel 返回 usage ───────────────────────────────────────────

test('callModel：返回 usage 与耗时（供记账）', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ finish_reason: 'stop', message: { content: '答案' } }],
      usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 },
    }),
  })
  const key = process.env.HD_LLM_TEST_KEY
  process.env.HD_LLM_TEST_KEY = 'k'
  try {
    const r = await D.callModel('p', {
      baseURL: 'http://127.0.0.1:1/v1', model: 'm', apiKeyEnv: 'HD_LLM_TEST_KEY', noRotate: true,
    }, { fetchImpl: fakeFetch })
    assert.equal(r.text, '答案')
    assert.equal(r.usage.promptTokens, 80)
    assert.equal(r.usage.completionTokens, 20)
    assert.equal(r.usage.totalTokens, 100)
    assert.equal(r.usage.finishReason, 'stop')
    assert.ok(r.usage.elapsedMs >= 0)
  } finally {
    if (key === undefined) delete process.env.HD_LLM_TEST_KEY
    else process.env.HD_LLM_TEST_KEY = key
  }
})

test('callModel：上游不给 usage 时也返回值（token 为 0）', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] }),
  })
  const key = process.env.HD_LLM_TEST_KEY2
  process.env.HD_LLM_TEST_KEY2 = 'k'
  try {
    const r = await D.callModel('p', {
      baseURL: 'http://127.0.0.1:1/v1', model: 'm', apiKeyEnv: 'HD_LLM_TEST_KEY2', noRotate: true,
    }, { fetchImpl: fakeFetch })
    assert.equal(r.text, 'ok')
    assert.equal(r.usage.totalTokens, 0, '取不到就记 0')
  } finally {
    if (key === undefined) delete process.env.HD_LLM_TEST_KEY2
    else process.env.HD_LLM_TEST_KEY2 = key
  }
})

// ── 缓存命中记账（2026-12-11 新增）──────────────────────────────────
//
// 汉化是长会话、大前缀的负载，缓存命中率直接决定成本量级。
// 这几条守住「命中量必须被单独记录、且没数据与全未命中可区分」。

test('缓存：命中/未命中分别记账，命中率可算', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, {
      source: 'distill', model: 'm', ok: true,
      promptTokens: 1000, completionTokens: 10, totalTokens: 1010,
      cacheHitTokens: 800, cacheMissTokens: 200,
    })
    const s = L.usageStats(c.db)
    assert.equal(s.cacheHitTokens, 800)
    assert.equal(s.cacheMissTokens, 200)
    assert.equal(s.cacheHitRate, 0.8)
    assert.equal(s.noCacheData, 0)
  } finally { c.cleanup() }
})

test('缓存：上游没给缓存字段时记 0，并标记 noCacheData', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, {
      source: 'distill', model: 'm', ok: true,
      promptTokens: 500, completionTokens: 5, totalTokens: 505,
    })
    const s = L.usageStats(c.db)
    assert.equal(s.cacheHitTokens, 0)
    assert.equal(s.cacheMissTokens, 0)
    assert.equal(s.cacheHitRate, 0)
    assert.equal(s.noCacheData, 1, '要能区分「没数据」与「全未命中」')
  } finally { c.cleanup() }
})

test('缓存：多次调用累计', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'a', model: 'm', ok: true, cacheHitTokens: 100, cacheMissTokens: 0 })
    L.recordCall(c.db, { source: 'a', model: 'm', ok: true, cacheHitTokens: 0, cacheMissTokens: 300 })
    const s = L.usageStats(c.db)
    assert.equal(s.cacheHitTokens, 100)
    assert.equal(s.cacheMissTokens, 300)
    assert.equal(s.cacheHitRate, 0.25)
  } finally { c.cleanup() }
})

test('缓存：renderUsage 报出命中率', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'a', model: 'm', ok: true, cacheHitTokens: 900, cacheMissTokens: 100 })
    const text = L.renderUsage(c.db)
    assert.match(text, /缓存/)
    assert.match(text, /90\.0%/)
  } finally { c.cleanup() }
})

test('缓存：全无数据时说明「无法计算」而不是报 0%', () => {
  const c = fresh()
  try {
    L.recordCall(c.db, { source: 'a', model: 'm', ok: true, promptTokens: 10, totalTokens: 10 })
    const text = L.renderUsage(c.db)
    assert.match(text, /未返回缓存字段/)
    assert.ok(!/0\.0%/.test(text))
  } finally { c.cleanup() }
})

test('callModel：读取 DeepSeek 的 prompt_cache_hit_tokens', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
      usage: {
        prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010,
        prompt_cache_hit_tokens: 700, prompt_cache_miss_tokens: 300,
      },
    }),
  })
  const key = process.env.HD_LLM_TEST_KEY3
  process.env.HD_LLM_TEST_KEY3 = 'k'
  try {
    const r = await D.callModel('p', {
      baseURL: 'http://127.0.0.1:1/v1', model: 'm', apiKeyEnv: 'HD_LLM_TEST_KEY3', noRotate: true,
    }, { fetchImpl: fakeFetch })
    assert.equal(r.usage.cacheHitTokens, 700)
    assert.equal(r.usage.cacheMissTokens, 300)
  } finally {
    if (key === undefined) delete process.env.HD_LLM_TEST_KEY3
    else process.env.HD_LLM_TEST_KEY3 = key
  }
})

test('callModel：读取 OpenAI 的 prompt_tokens_details.cached_tokens', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
      usage: {
        prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010,
        prompt_tokens_details: { cached_tokens: 640 },
      },
    }),
  })
  process.env.HD_LLM_TEST_KEY4 = 'k'
  try {
    const r = await D.callModel('p', {
      baseURL: 'http://127.0.0.1:1/v1', model: 'm', apiKeyEnv: 'HD_LLM_TEST_KEY4', noRotate: true,
    }, { fetchImpl: fakeFetch })
    assert.equal(r.usage.cacheHitTokens, 640)
    // 上游没给 miss，按 prompt - hit 推算
    assert.equal(r.usage.cacheMissTokens, 360)
  } finally {
    delete process.env.HD_LLM_TEST_KEY4
  }
})
