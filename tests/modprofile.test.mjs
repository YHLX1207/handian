import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT, leaf } from './_helpers.mjs'
const modprofile = await imp('modprofile.js')


test('modprofile：coverage 的字段名不含 ok（避免覆盖响应成功标志）', async () => {
  const modprofile = await imp('modprofile.js')
  const f = fresh()
  try {
    f.write(path.join('已上传'), '1234567890.json', { M: { UI: { k: leaf('A', '甲') } } })
    const c = modprofile.coverage(f.paths)
    assert.equal('ok' in c, false, '**不能有 ok 字段** —— 展开会把 { ok: true } 覆盖成数字')
    assert.equal(typeof c.maintained, 'number')
    assert.equal(typeof c.missing, 'number')
    assert.equal(c.total, 1)
  } finally { f.cleanup() }
})

test('modprofile：coverage 认「标题行含 id」的档案（与 hd_prep 同判据）', async () => {
  const modprofile = await imp('modprofile.js')
  const f = fresh()
  try {
    f.write(path.join('已上传'), '1234567890.json', { M: { UI: { k: leaf('A', '甲') } } })
    fs.writeFileSync(path.join(f.kb, '40_模组档案', 'MyMod.md'),
      '---\nid: MyMod\nstatus: approved\n---\n\n# MyMod · 1234567890\n', 'utf8')
    const c = modprofile.coverage(f.paths)
    assert.equal(c.maintained, 1, '标题行含 id 应算已维护')
    assert.equal(c.missing, 0)
  } finally { f.cleanup() }
})

test('modprofile：draft 档案不算可用（prep 会过滤它）', async () => {
  const modprofile = await imp('modprofile.js')
  const f = fresh()
  try {
    f.write(path.join('已上传'), '1234567890.json', { M: { UI: { k: leaf('A', '甲') } } })
    fs.writeFileSync(path.join(f.kb, '40_模组档案', 'MyMod.md'),
      '---\nid: MyMod\nstatus: draft\n---\n\n# MyMod · 1234567890\n', 'utf8')
    const c = modprofile.coverage(f.paths)
    assert.equal(c.draft, 1)
    assert.equal(c.maintained, 0)
  } finally { f.cleanup() }
})

test('modprofile：核心设定只写译文实证，不编剧情', async () => {
  const modprofile = await imp('modprofile.js')
  const f = fresh()
  try {
    f.write(path.join('已上传'), '1234567890.json', {
      MyMod: { ItemName: {
        a: leaf('Muzzle device', '枪口配件'),
        b: leaf('Iron sight', '机械瞄准具'),
        c: leaf('Suppressor', '消音器'),
        d: leaf('Charging handle', '拉机柄'),
        e: leaf('Gas block', '导气块'),
        f: leaf('Foregrip', '前握把'),
      } },
    })
    const facts = modprofile.factsFor(f.paths, path.join(f.root, '已上传', '1234567890.json'))
    const body = modprofile.renderProfile(facts)
    assert.ok(body.includes('1234567890'), '应有 workshop id')
    assert.ok(body.includes('核心设定（译文实证）'), '核心设定应来自译文实证')
    assert.ok(body.includes('枪械 / 弹药'), '应按词频判出题材')
    assert.ok(body.includes('ItemName（6 条）'), '界面域应是 ItemName 而不是模组名')
    assert.ok(!/这是.*模组[，,].*玩法/.test(body), '不该出现编造的玩法描述')
    assert.ok(body.includes('Muzzle device') || body.includes('Weight'), '应列事实')
  } finally { f.cleanup() }
})

test('modprofile：walkEntries 的 group 是界面域、mod 是模组名', async () => {
  const modprofile = await imp('modprofile.js')
  const scan = await imp('scan.js')
  const f = fresh()
  try {
    const file = path.join(f.root, '已上传', '1234567890.json')
    f.write(path.join('已上传'), '1234567890.json', { MyMod: { UI: { k: leaf('Hello', '你好') } } })
    const rows = []
    scan.walkEntries(JSON.parse(fs.readFileSync(file, 'utf8')), rows, '1234567890.json')
    assert.equal(rows[0].group, 'UI', '第二层是界面域')
    assert.equal(rows[0].mod, 'MyMod', '第一层是模组名')
    assert.equal(rows[0].key, 'MyMod.UI.k')
  } finally { f.cleanup() }
})
