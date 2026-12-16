/**
 * translator 单元测试（不调真实模型，用假 fetch）。
 *
 * 重点测「模型返回不听话」的各种情形：围栏、漏条目、key 写错大小写、
 * 数组外面包了一层对象。这些都是实测会发生的。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildSystemPrompt, domainHint, buildBatchPrompt, parseTranslations,
  translateBatch, chunk, mergeBatches, BATCH_SIZE,
} from '../lib/host/translator.js'

const units = [
  { key: 'K1', en: 'Heater' },
  { key: 'K2', en: 'Fridge' },
]

test('系统提示含全部硬规则', () => {
  const p = buildSystemPrompt({})
  for (const k of ['半角', '补一个空格', '%1', '不留空格', 'JSON 数组', '僵尸', '概率']) {
    assert.ok(p.includes(k), `缺少关键约束：${k}`)
  }
})

test('系统提示可按需附加档案与术语', () => {
  const p = buildSystemPrompt({ modName: 'Theodore', glossary: 'Heater=加热器' })
  assert.match(p, /Theodore/)
  assert.match(p, /Heater=加热器/)
})

test('domainHint 覆盖关键域', () => {
  assert.match(domainHint('IG_UI'), /2–6 字/)
  assert.match(domainHint('Tooltip'), /完整句子/)
  assert.match(domainHint('Sandbox'), /同词根/)
  assert.match(domainHint('Recipes'), /装盒/)
  assert.equal(domainHint('未知域'), '')
})

test('批次提示列出全部 key', () => {
  const p = buildBatchPrompt(units)
  assert.match(p, /K1/)
  assert.match(p, /K2/)
  assert.match(p, /恰好 2 个元素/)
})

test('解析纯净数组', () => {
  const r = parseTranslations('[{"key":"K1","zh":"加热器"},{"key":"K2","zh":"冰箱"}]', units)
  assert.equal(r.translated.length, 2)
  assert.deepEqual(r.failed, [])
})

test('解析 ```json 围栏', () => {
  const t = '```json\n[{"key":"K1","zh":"加热器"},{"key":"K2","zh":"冰箱"}]\n```'
  assert.equal(parseTranslations(t, units).translated.length, 2)
})

test('解析前后有说明文字', () => {
  const t = '以下是译文：\n[{"key":"K1","zh":"加热器"},{"key":"K2","zh":"冰箱"}]\n以上。'
  assert.equal(parseTranslations(t, units).translated.length, 2)
})

test('解析 {items:[...]} 形态', () => {
  const t = '{"items":[{"key":"K1","zh":"加热器"},{"key":"K2","zh":"冰箱"}]}'
  assert.equal(parseTranslations(t, units).translated.length, 2)
})

test('模型漏条目 → 进 failed，不伪造', () => {
  const r = parseTranslations('[{"key":"K1","zh":"加热器"}]', units)
  assert.equal(r.translated.length, 1)
  assert.deepEqual(r.failed, ['K2'])
})

test('key 大小写写错仍能匹配', () => {
  const r = parseTranslations('[{"key":"k1","zh":"加热器"},{"key":"K2","zh":"冰箱"}]', units)
  assert.equal(r.translated.length, 2)
  // 但输出用的是**我们传入的** key，不是模型写的
  assert.equal(r.translated[0].key, 'K1')
})

test('非法 JSON → 全部 failed 带错误', () => {
  const r = parseTranslations('完全不是 JSON', units)
  assert.equal(r.translated.length, 0)
  assert.equal(r.failed.length, 2)
  assert.ok(r.error)
})

test('空译文条目被丢弃并记 failed', () => {
  const r = parseTranslations('[{"key":"K1","zh":""},{"key":"K2","zh":"冰箱"}]', units)
  assert.deepEqual(r.failed, ['K1'])
})

test('chunk 正确分片', () => {
  const arr = Array.from({ length: 25 }, (_, i) => i)
  const c = chunk(arr, 12)
  assert.equal(c.length, 3)
  assert.equal(c[0].length, 12)
  assert.equal(c[2].length, 1)
})

test('BATCH_SIZE 保持克制（防止模型偷懒）', () => {
  assert.ok(BATCH_SIZE <= 20, '批太大模型会漏条目')
})

test('translateBatch 用假 fetch 走通', async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ finish_reason: 'stop', message: { content: '[{"key":"K1","zh":"加热器"},{"key":"K2","zh":"冰箱"}]' } }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
  })
  const r = await translateBatch(units, { baseURL: 'http://x/v1', model: 'm', apiKeyEnv: 'TEST_KEY' }, {
    fetchImpl: fakeFetch,
    glossary: 'Heater=加热器',
  })
  // 没有 API key 时会抛 NO_KEY，这里只验证不炸
  assert.ok(r.units.length === 2)
  assert.ok(r.model === 'm')
})

test('translateBatch 上游报错时不抛，返回 failed', async () => {
  const fakeFetch = async () => ({
    ok: false, status: 500, text: async () => 'boom',
  })
  const r = await translateBatch(units, { baseURL: 'http://x/v1', model: 'm', apiKeyEnv: 'TEST_KEY' }, {
    fetchImpl: fakeFetch,
  })
  // 504/500 在 RETRY_CODES 里，会重试后失败；关键是不抛
  assert.ok(Array.isArray(r.failed))
})

test('mergeBatches 汇总正确', () => {
  const m = mergeBatches([
    { units, translated: [{ key: 'K1', en: '', zh: '甲' }], failed: [], usage: { promptTokens: 1, completionTokens: 2, totalTokens: 3, elapsedMs: 4 }, model: 'm' },
    { units, translated: [{ key: 'K2', en: '', zh: '乙' }], failed: ['K3'], usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30, elapsedMs: 40 }, model: 'm' },
  ])
  assert.equal(m.translated.length, 2)
  assert.deepEqual(m.failed, ['K3'])
  assert.equal(m.usage.totalTokens, 33)
})
