import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT, leaf } from './_helpers.mjs'
const learn = await imp('learn.js')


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

test('learn：通用 UI 词 / 整句 / 动作串 / 译文同形 都不进候选', () => {
  const f = fresh()
  try {
    const rows = [
      // 通用词（早期真的进了预演结果）
      ['Tools', '工具'], ['Unassigned', '未分配'], ['Edit', '编辑'], ['Cook', '厨师'],
      // 整句
      ['An innate activity preference', '一种天生的活动偏好'],
      // 动作/配方串
      ['Open Box (20 Rounds)', '弹药拆盒 (20发)'], ['Open Gun Case', '打开枪箱'],
      // 译文与原文相同（纯型号）
      ['GEN M3', 'GEN M3'],
      // 真正的术语
      ['Muzzle device', '枪口配件'], ['Iron sight', '机械瞄准具'],
    ]
    const obj = { M: { ItemName: {} } }
    rows.forEach(([en, zh], i) => { obj.M.ItemName['k' + i] = leaf(en, zh) })
    for (let n = 0; n < 3; n++) {
      fs.writeFileSync(path.join(f.root, '已上传', `f${n}.json`), JSON.stringify(obj), 'utf8')
    }
    const cands = learn.mine(f.paths, { minCount: 3, limit: 100 })
    const ens = cands.map((x) => x.en)
    assert.ok(ens.includes('Muzzle device'), '真术语应保留')
    assert.ok(ens.includes('Iron sight'), '真术语应保留')
    for (const bad of ['Tools', 'Unassigned', 'Edit', 'Cook',
      'An innate activity preference', 'Open Box (20 Rounds)', 'Open Gun Case', 'GEN M3']) {
      assert.ok(!ens.includes(bad), `不该进候选：${bad}`)
    }
  } finally { f.cleanup() }
})
