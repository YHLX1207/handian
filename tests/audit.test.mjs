/**
 * audit.ts：译文审核（真实工作流：待审查文件 → check.py 摘要 → 逐条审核/保存 → 通过进待上传）。
 *
 * 用临时工程 + 假的 check.py 桩（返回指定 summary / 命中）测：
 *   list 摘要、audit 的标记（error/warn/empty/sameEn/noCJK/diffUploaded/diffBase）、
 *   save 写回并复检、pass 门禁通过后移动、门禁不过不移动。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LIB = path.join(process.cwd(), 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))
const audit = await imp('audit.js')
const { resolvePaths } = await imp('paths.js')

const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })

function makeCheckStub(kb, errors, hits) {
  const dir = path.join(kb, '90_工具')
  fs.mkdirSync(dir, { recursive: true })
  const out = JSON.stringify({ summary: { error: errors, warn: hits.length, info: 0 }, results: hits.length ? [{ id: errors > 0 ? 'R05' : 'R21', name: errors > 0 ? '出错规则' : 'Recipes 动作', level: errors > 0 ? 'error' : 'warn', hits }] : [] })
  fs.writeFileSync(path.join(dir, 'check.py'), 'import sys\nsys.stdout.buffer.write(' + JSON.stringify(out) + '.encode("utf-8"))\n', 'utf8')
}

function fixture({ errors = 0, hits = [], uploaded = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-aud-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) fs.mkdirSync(path.join(kb, d), { recursive: true })
  for (const d of ['待审查/新译', '待审查/回流', '待上传', '已上传']) fs.mkdirSync(path.join(root, d), { recursive: true })
  fs.writeFileSync(path.join(root, '待审查', '新译', 'm.json'), JSON.stringify({ M: { ItemName: {
    k1: leaf('Starbucks Cup', '星巴克杯'), k2: leaf('Make .300 BLK', '制作 .300 BLK子弹'),
    k3: leaf('Empty One', ''), k4: leaf('GEN M3', 'GEN M3'), k5: leaf('Plain Word', '纯中文'),
  }, Recipes: { k6: leaf('Make .300 BLK', '制作 .300 BLK子弹') } } }), 'utf8')
  if (uploaded) fs.writeFileSync(path.join(root, '已上传', 'm.json'), JSON.stringify({ M: { ItemName: uploaded } }), 'utf8')
  makeCheckStub(kb, errors, hits)
  const paths = resolvePaths({ kbRoot: kb, projectRoot: root })
  return { root, kb, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test('listAuditFiles：列出待审查文件，统计条目与已译，带 check.py 摘要', () => {
  const c = fixture({ errors: 0, hits: [{ key: 'k2', msg: '空格' }] })
  try {
    const list = audit.listAuditFiles(c.paths)
    assert.equal(list.length, 1)
    const f = list[0]
    assert.equal(f.name, 'm.json')
    assert.equal(f.entries, 6)
    assert.equal(f.filled, 5, 'k3 空译')
    assert.equal(f.empty, 1)
    assert.equal(f.check.summary.warn, 1)
    assert.equal(f.check.ok, true)
    assert.equal(f.baseline, null, '没有同名基准')
  } finally { c.cleanup() }
})

test('auditFile：标记 error/warn/empty/sameEn/noCJK/diffUploaded', () => {
  const c = fixture({ errors: 2, hits: [{ key: 'k6', msg: '命中' }], uploaded: { k1: leaf('Starbucks Cup', '旧译') } })
  try {
    const r = audit.auditFile(c.paths, '待审查/新译/m.json')
    assert.equal(r.ok, true)
    const by = Object.fromEntries(r.entries.map((e) => [e.key, e]))
    assert.ok(by.k6.flags.includes('error'), '命中 error 级应标 error')
    assert.ok(by.k3.flags.includes('empty'), '空译')
    assert.ok(by.k4.flags.includes('sameEn'), '与英文相同')
    assert.ok(by.k4.flags.includes('noCJK'), '无中文')
    assert.ok(by.k1.flags.includes('diffUploaded'), '与已上传不同')
    assert.equal(by.k2.domain, 'ItemName')
    assert.ok(by.k1.flags.includes('diffBase'), '与基准不同（已上传）')
    assert.equal(by.k1.baseZh, '旧译', '应带出基准译文')
    assert.equal(by.k2.baseZh, undefined, '基准里没有的 key 也标 diffBase（新增）')
    assert.ok(by.k2.flags.includes('diffBase'))
  } finally { c.cleanup() }
})

test('saveAuditFile：写回修改并复检；只改给出的 key', () => {
  const c = fixture({ errors: 0, hits: [] })
  try {
    const r = audit.saveAuditFile(c.paths, '待审查/新译/m.json', { k3: '空的那条', k2: '制作.300 BLK子弹' })
    assert.equal(r.ok, true)
    assert.equal(r.applied, 2)
    const data = JSON.parse(fs.readFileSync(path.join(c.root, '待审查', '新译', 'm.json'), 'utf8'))
    assert.equal(data.M.ItemName.k3['Translated_zh-CN'], '空的那条')
    assert.equal(data.M.ItemName.k2['Translated_zh-CN'], '制作.300 BLK子弹')
    assert.equal(data.M.Recipes.k6['Translated_zh-CN'], '制作 .300 BLK子弹', '没给的 key 原样')
    assert.ok(r.check && r.check.ok === true)
  } finally { c.cleanup() }
})

test('passAuditFile：check.py 通过 → 移到待上传；门禁不过 → 不移动', () => {
  const c1 = fixture({ errors: 0, hits: [] })
  try {
    const out = audit.passAuditFile(c1.paths, '待审查/新译/m.json', {})
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.promoted, true)
    assert.ok(fs.existsSync(path.join(c1.root, '待上传', 'm.json')))
    assert.ok(!fs.existsSync(path.join(c1.root, '待审查', '新译', 'm.json')))
  } finally { c1.cleanup() }
  const c2 = fixture({ errors: 1, hits: [] })
  try {
    const out = audit.passAuditFile(c2.paths, '待审查/新译/m.json', {})
    assert.equal(out.ok, false)
    assert.equal(out.code, 'CHECK_FAILED')
    assert.ok(fs.existsSync(path.join(c2.root, '待审查', '新译', 'm.json')), '失败原地不动')
    assert.ok(!fs.existsSync(path.join(c2.root, '待上传', 'm.json')))
  } finally { c2.cleanup() }
})

test('passAuditFile：先保存 edits 再门禁；拒绝非待审查路径', () => {
  const c = fixture({ errors: 0, hits: [] })
  try {
    const bad = audit.passAuditFile(c.paths, '已上传/m.json', {})
    assert.equal(bad.ok, false)
    assert.match(String(bad.error), /待审查/)
    const out = audit.passAuditFile(c.paths, '待审查/新译/m.json', { k3: '补上空译' })
    assert.equal(out.ok, true)
    assert.equal(out.applied, 1)
    const moved = JSON.parse(fs.readFileSync(path.join(c.root, '待上传', 'm.json'), 'utf8'))
    assert.equal(moved.M.ItemName.k3['Translated_zh-CN'], '补上空译')
  } finally { c.cleanup() }
})
