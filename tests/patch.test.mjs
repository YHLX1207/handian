/**
 * patch 单元测试。
 *
 * 重点守住三条硬约束：基线必须逐字相同、歧义即拒绝、没有依据不收。
 * 这些是「模型不能直接写文件」这个设计的承重墙。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  diffScale, hasEvidence, vetPatch, vetPatches,
  applyPatches, isMonotonicImprovement, renderPatches, parsePatchJson,
} from '../lib/host/patch.js'
import { checkInvariants } from '../lib/host/invariants.js'

const unit = (key, en, zh) => ({ key, en, zh })
const mk = (m) => new Map(m.map((u) => [u.key, u]))

/** 模拟 walkEntries：结构 {Mod:{Group:{Key:{...}}}} */
function walk(obj, cb) {
  const rec = (node, path) => {
    if (node && typeof node === 'object' && !Array.isArray(node)) {
      if (typeof node.OriginalText === 'string') {
        cb(path[path.length - 1], node)
        return
      }
      for (const [k, v] of Object.entries(node)) rec(v, [...path, k])
    }
  }
  rec(obj, [])
}

test('基线一致 + 有依据 + 不变量通过 → accepted', () => {
  const units = mk([unit('K1', 'Heater', '取暖器')])
  const v = vetPatch(
    { key: 'K1', old: '取暖器', new: '加热器', reason: 'AGENTS 已实证：Heater=加热器', kind: 'term' },
    units,
  )
  assert.equal(v.status, 'accepted')
})

test('基线不符 → conflict（不猜）', () => {
  const units = mk([unit('K1', 'Heater', '暖气')])
  const v = vetPatch(
    { key: 'K1', old: '取暖器', new: '加热器', reason: '改术语' },
    units,
  )
  assert.equal(v.status, 'conflict')
  assert.match(v.reason, /基线不符/)
})

test('key 不存在 → rejected', () => {
  const v = vetPatch({ key: 'NOPE', old: 'a', new: 'b', reason: 'r' }, new Map())
  assert.equal(v.status, 'rejected')
})

test('新值等于旧值 → rejected', () => {
  const units = mk([unit('K1', 'a', '甲')])
  const v = vetPatch({ key: 'K1', old: '甲', new: '甲', reason: 'r' }, units)
  assert.equal(v.status, 'rejected')
})

test('新值为空 → rejected（清空不是补丁的职责）', () => {
  const units = mk([unit('K1', 'a', '甲')])
  const v = vetPatch({ key: 'K1', old: '甲', new: '  ', reason: 'r' }, units)
  assert.equal(v.status, 'rejected')
})

test('没有依据 → 拒收（fail-closed）', () => {
  const units = mk([unit('K1', 'a', '甲')])
  assert.equal(vetPatch({ key: 'K1', old: '甲', new: '乙', reason: '' }, units).status, 'rejected')
})

test('空洞的「优化」理由不算依据', () => {
  const units = mk([unit('K1', 'a', '甲')])
  const v = vetPatch({ key: 'K1', old: '甲', new: '乙', reason: '优化' }, units)
  assert.equal(v.status, 'rejected')
})

test('明确依据的「润色」算依据', () => {
  const units = mk([unit('K1', 'a', '甲')])
  const v = vetPatch(
    { key: 'K1', old: '甲', new: '乙', reason: '口语语感：称呼语前置' },
    units,
  )
  assert.equal(v.status, 'accepted')
})

test('新值丢占位符 → 拒收（不变量拦住）', () => {
  const units = mk([unit('K1', '%1 坐在床边', '%1 坐在床边')])
  const v = vetPatch(
    { key: 'K1', old: '%1 坐在床边', new: '坐在床边', reason: '更简洁' },
    units,
  )
  assert.equal(v.status, 'rejected')
  assert.match(v.reason, /不变量/)
})

test('同一 key 多条补丁 → 全部拒收', () => {
  const units = mk([unit('K1', 'a', '甲')])
  const v = vetPatches([
    { key: 'K1', old: '甲', new: '乙', reason: '理由一' },
    { key: 'K1', old: '甲', new: '丙', reason: '理由二' },
  ], units)
  assert.equal(v.accepted.length, 0)
  assert.equal(v.rejected.length, 2)
  assert.match(v.rejected[0].reason, /顺序不明/)
})

test('批量裁决分类正确', () => {
  const units = mk([unit('K1', 'a', '甲'), unit('K2', 'b', '乙')])
  const v = vetPatches([
    { key: 'K1', old: '甲', new: '丙', reason: '依据明确' },
    { key: 'K2', old: '错的', new: '丁', reason: '依据明确' },
    { key: 'K3', old: 'x', new: 'y', reason: '依据明确' },
  ], units)
  assert.equal(v.accepted.length, 1)
  assert.equal(v.conflicts.length, 1)
  assert.equal(v.rejected.length, 1)
})

test('applyPatches 只改匹配到的条目', () => {
  const doc = { M: { G: { K1: { OriginalText: 'a', 'Translated_zh-CN': '甲' } } } }
  const r = applyPatches(doc, [
    { key: 'K1', old: '甲', new: '乙', reason: 'r' },
  ], walk)
  assert.deepEqual(r.changed, ['K1'])
  assert.equal(doc.M.G.K1['Translated_zh-CN'], '乙')
})

test('applyPatches 跳过基线不符的条目', () => {
  const doc = { M: { G: { K1: { OriginalText: 'a', 'Translated_zh-CN': '甲' } } } }
  const r = applyPatches(doc, [
    { key: 'K1', old: '不对', new: '乙', reason: 'r' },
  ], walk)
  assert.deepEqual(r.changed, [])
  assert.equal(doc.M.G.K1['Translated_zh-CN'], '甲')
})

test('单调改进：error 增加 → 不通过', () => {
  const before = [checkInvariants('a %1', '甲 %1')]
  const after = [checkInvariants('a %1', '甲')]
  const r = isMonotonicImprovement(before, after)
  assert.equal(r.ok, false)
})

test('单调改进：error 持平 → 通过', () => {
  const before = [checkInvariants('a', '甲')]
  const after = [checkInvariants('a', '乙')]
  assert.equal(isMonotonicImprovement(before, after).ok, true)
})

test('单调改进：error 减少 → 通过', () => {
  const before = [checkInvariants('a %1', '甲')]
  const after = [checkInvariants('a %1', '甲 %1')]
  assert.equal(isMonotonicImprovement(before, after).ok, true)
})

test('diffScale 计算最小改动规模', () => {
  assert.equal(diffScale('abc', 'abc'), 0)
  assert.equal(diffScale('abc', 'abd'), 1)
  assert.equal(diffScale('T 恤', 'T恤'), 1)
})

test('hasEvidence 各种情形', () => {
  assert.equal(hasEvidence({ key: 'k', old: 'a', new: 'b', reason: '' }), false)
  assert.equal(hasEvidence({ key: 'k', old: 'a', new: 'b', reason: 'R10' }), true)
  assert.equal(hasEvidence({ key: 'k', old: 'a', new: 'b', reason: 'x', evidence: '术语表' }), true)
  assert.equal(hasEvidence({ key: 'k', old: 'a', new: 'b', reason: '润色' }), false)
})

test('parsePatchJson 处理 ```json 围栏', () => {
  const text = '```json\n[{"key":"K1","old":"a","new":"b","reason":"r"}]\n```'
  const { patches, error } = parsePatchJson(text)
  assert.equal(error, undefined)
  assert.equal(patches.length, 1)
  assert.equal(patches[0].key, 'K1')
})

test('parsePatchJson 处理前后有说明文字', () => {
  const text = '这是结果：\n[{"key":"K1","old":"a","new":"b","reason":"r"}]\n以上。'
  const { patches } = parsePatchJson(text)
  assert.equal(patches.length, 1)
})

test('parsePatchJson 支持 {patches:[...]} 形态', () => {
  const { patches } = parsePatchJson('{"patches":[{"key":"K","old":"a","new":"b","reason":"r"}]}')
  assert.equal(patches.length, 1)
})

test('parsePatchJson 非法 JSON 报错但不抛', () => {
  const { patches, error } = parsePatchJson('not json at all')
  assert.equal(patches.length, 0)
  assert.ok(error)
})

test('parsePatchJson 支持 from/to 别名', () => {
  const { patches } = parsePatchJson('[{"key":"K","from":"a","to":"b","why":"因为"}]')
  assert.equal(patches[0].old, 'a')
  assert.equal(patches[0].new, 'b')
  assert.equal(patches[0].reason, '因为')
})

test('renderPatches 输出可读', () => {
  const units = mk([unit('K1', 'a', '甲')])
  const v = vetPatches([{ key: 'K1', old: '甲', new: '乙', reason: '依据明确' }], units)
  const txt = renderPatches(v)
  assert.match(txt, /采纳 1/)
  assert.match(txt, /K1/)
})
