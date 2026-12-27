/**
 * proofread：校对建议（分类 + 译法建议 + 来源）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LIB = path.join(process.cwd(), 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))
const { classifyChange, advise } = await imp('proofread.js')
const { resolvePaths } = await imp('paths.js')

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-pf-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) fs.mkdirSync(path.join(kb, d), { recursive: true })
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  fs.writeFileSync(path.join(kb, '30_语料', 'ref_paired.jsonl'), [
    JSON.stringify({ k: 'k1', en: 'Battery', zh: '电池', f: 'ItemName' }),
    JSON.stringify({ k: 'k2', en: 'Battery', zh: '电池', f: 'ItemName' }),
    JSON.stringify({ k: 'k3', en: 'Battery', zh: '电瓶', f: 'IG_UI' }),
    JSON.stringify({ k: 'k4', en: 'Heater', zh: '加热器', f: 'ItemName' }),
  ].join('\n') + '\n', 'utf8')
  fs.writeFileSync(path.join(kb, '20_术语库', 'terms_manual.csv'),
    'en,domain,zh,type,scope,aliases,forbidden,note,status\nHeater,itemname,加热器,misc,mod,,,原版,approved\n', 'utf8')
  fs.writeFileSync(path.join(root, '已上传', 'x.json'), JSON.stringify({ M: { G: { k1: { OriginalText: 'Hand Heater', 'Translated_zh-CN': '手持加热器' } } } }), 'utf8')
  return { root, kb, paths: resolvePaths({ kbRoot: kb, projectRoot: root }), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test('classifyChange：大小写/标点 / 扩写 / 截短 / 重写', () => {
  assert.equal(classifyChange('Battery', 'BATTERY'), 'case-punct')
  assert.equal(classifyChange('Battery!', 'Battery'), 'case-punct')
  assert.equal(classifyChange('Hand Heater', 'Hand Heater Pro'), 'extend')
  assert.equal(classifyChange('Hand Heater Pro', 'Hand Heater'), 'trim')
  assert.equal(classifyChange('Hunting Knife', 'Bowie Hunting Knife'), 'extend')
  assert.equal(classifyChange('A sturdy blade.', 'A sturdy blade, balanced for the hunt.'), 'extend')
  assert.equal(classifyChange('Battery', 'Completely Different Words'), 'rewrite')
})

test('advise：精确原版配对 → 高置信 + 原版来源', () => {
  const c = fixture()
  try {
    const a = advise(c.paths, [{ key: 'k1', domain: 'ItemName', oldEn: 'Battery', newEn: 'Battery', oldZh: '电瓶' }])
    assert.equal(a.items.length, 1)
    const it = a.items[0]
    assert.equal(it.kind, 'case-punct')
    assert.equal(it.confidence, 'high')
    assert.equal(it.suggested, '电瓶', 'case-punct 应沿用旧译')
    assert.ok(it.sources.some((s) => s.kind === 'vanilla'), '应有原版配对来源')
  } finally { c.cleanup() }
})

test('advise：扩写 → 旧译可复用 + 新增片段', () => {
  const c = fixture()
  try {
    const a = advise(c.paths, [{ key: 'k2', domain: 'UI', oldEn: 'Hand Heater', newEn: 'Hand Heater Pro', oldZh: '手持加热器' }])
    const it = a.items[0]
    assert.equal(it.kind, 'extend')
    assert.equal(it.reuseOld, '手持加热器')
    assert.equal(it.addedEn, 'Pro')
    assert.ok(it.why.includes('Pro'), 'why 应提到新增片段')
  } finally { c.cleanup() }
})

test('advise：完全重写且无依据 → 低置信、suggested 为空', () => {
  const c = fixture()
  try {
    const a = advise(c.paths, [{ key: 'k3', domain: 'UI', oldEn: 'Old Thing', newEn: 'Zzz Unknown Thing', oldZh: '旧物' }])
    const it = a.items[0]
    assert.equal(it.confidence, 'low')
    assert.equal(it.suggested, '')
    assert.equal(it.kind, 'rewrite')
  } finally { c.cleanup() }
})
