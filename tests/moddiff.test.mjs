/**
 * `diffVersions` 的测试：模组升级时「哪些 key 的英文变了」是**纯事实**。
 *
 * 这条能力不调用任何模型 —— 汉典的 LLM 已于 2026-12-23 整体移除，
 * 但「先算清变了什么」仍然有用：结果交给当前会话 agent 或人判断译文是否仍适用。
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
const D = await imp('moddiff.js')
const dbMod = await imp('db/db.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mf-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '待汉化'), { recursive: true })
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  return { root, kb, paths, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })
function writeMod(ctx, file, data) {
  fs.writeFileSync(path.join(ctx.root, '待汉化', file), JSON.stringify(data), 'utf8')
  return path.join(ctx.root, '待汉化', file)
}

test('版本对比：同名 key 英文变了 → 进 changed（带旧译文）', () => {
  const c = fresh()
  try {
    writeMod(c, 'old.json', { M: { UI: { k1: leaf('Battery', '电瓶'), k2: leaf('Same', '同') } } })
    writeMod(c, 'new.json', { M: { UI: { k1: leaf('Hand Battery', '电瓶'), k2: leaf('Same', '同') } } })
    const d = D.diffVersions(
      path.join(c.root, '待汉化', 'old.json'),
      path.join(c.root, '待汉化', 'new.json'),
    )
    assert.equal(d.changed.length, 1, '只有 k1 的英文变了')
    assert.equal(d.changed[0].key, 'k1')
    assert.equal(d.changed[0].oldEn, 'Battery')
    assert.equal(d.changed[0].newEn, 'Hand Battery')
    assert.equal(d.changed[0].oldZh, '电瓶', '**要带旧译文**，否则没法判断是否还适用')
    assert.equal(d.unchanged, 1)
  } finally { c.cleanup() }
})

test('版本对比：新增与删除分别列出', () => {
  const c = fresh()
  try {
    writeMod(c, 'o.json', { M: { UI: { keep: leaf('K', 'k'), gone: leaf('G', 'g') } } })
    writeMod(c, 'n.json', { M: { UI: { keep: leaf('K', 'k'), fresh: leaf('F', 'f') } } })
    const d = D.diffVersions(
      path.join(c.root, '待汉化', 'o.json'),
      path.join(c.root, '待汉化', 'n.json'),
    )
    assert.deepEqual(d.added.map((x) => x.key), ['fresh'])
    assert.equal(d.added[0].en, 'F', '新增 key 要带英文原文')
    assert.equal(d.added[0].zh, 'f', '新增 key 要带当前译文')
    assert.equal(d.added[0].domain, 'UI')
    assert.deepEqual(d.removed.map((x) => x.key), ['gone'])
    assert.equal(d.removed[0].en, 'G', '删除 key 要带旧英文')
    assert.equal(d.removed[0].zh, 'g', '删除 key 要带旧译文')
    assert.equal(d.changed.length, 0)
  } finally { c.cleanup() }
})

test('版本对比：同一文件自比 → 零变化（不误报）', () => {
  const c = fresh()
  try {
    const f = writeMod(c, 's.json', {
      M: { UI: { a: leaf('A', '甲'), b: leaf('B', '乙') }, ItemName: { c: leaf('C', '丙') } },
    })
    const d = D.diffVersions(f, f)
    assert.equal(d.changed.length, 0)
    assert.equal(d.added.length, 0)
    assert.equal(d.removed.length, 0)
    assert.equal(d.unchanged, 3)
  } finally { c.cleanup() }
})
