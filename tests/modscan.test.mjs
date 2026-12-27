/**
 * modscan（界面域分析）与 rules（检查器↔规范对照）测试。
 *
 * 这两项都是**确定性**能力，不依赖 LLM —— 所以能在单测里完整验证。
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
const M = await imp('modscan.js')
const R = await imp('rules.js')

/**
 * 造一个假的工程根：知识库 + 待汉化 + check.py。
 *
 * `modscan` 与 `rules` 都从「项目根」推路径，所以必须造出那一层结构。
 */
function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ms-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '待汉化'), { recursive: true })
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  return { root, kb, paths, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

/** 写一个模组 JSON（4 层结构）。 */
function writeMod(ctx, file, data) {
  fs.writeFileSync(path.join(ctx.root, '待汉化', file), JSON.stringify(data, null, 1), 'utf8')
}

const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })

// ── modscan ────────────────────────────────────────────────────────

test('modscan：解析 4 层结构与双语叶子', () => {
  const c = fresh()
  try {
    writeMod(c, 'a.json', {
      MyMod: {
        ItemName: { 'MyMod.Battery': leaf('Car Battery', '汽车电池') },
        UI: { 'UI_x': leaf('Off', '关') },
      },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'a.json'))
    assert.equal(r.errors.length, 0)
    assert.equal(r.totals.mods, 1)
    assert.equal(r.totals.entries, 2)
    assert.equal(r.totals.translated, 2)
    assert.equal(r.totals.missing, 0)
    const mod = r.mods[0]
    assert.equal(mod.mod, 'MyMod')
    const doms = mod.domains.map((d) => d.domain).sort()
    assert.deepEqual(doms, ['ItemName', 'UI'])
  } finally { c.cleanup() }
})

test('modscan：能算未译条数（译文为空）', () => {
  const c = fresh()
  try {
    writeMod(c, 'b.json', {
      M: {
        UI: {
          k1: leaf('Hello', '你好'),
          k2: leaf('World', ''),
          k3: leaf('Foo', '   '),      // 空白也算未译
        },
      },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'b.json'))
    assert.equal(r.totals.translated, 1)
    assert.equal(r.totals.missing, 2, '空串与纯空白都算未译')
  } finally { c.cleanup() }
})

test('modscan：域大小写归一（Recipes 与 recipes 算同一域但显示原样）', () => {
  const c = fresh()
  try {
    writeMod(c, 'c.json', {
      M: {
        Recipes: { a: leaf('Cook', '烹饪') },
        recipes: { b: leaf('Bake', '烘焙') },
      },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'c.json'))
    assert.equal(r.totals.domains, 1, '归一后只算一个域')
    assert.equal(r.mods[0].domains.length, 2, '但两个域各自列出（保留原样）')
  } finally { c.cleanup() }
})

test('modscan：一个文件里有多个模组（实测 2851584592.json 有 235 个）', () => {
  const c = fresh()
  try {
    writeMod(c, 'd.json', {
      ModA: { UI: { a: leaf('Alpha', '甲') } },
      ModB: { UI: { b: leaf('Beta', '乙') } },
      ModC: { ItemName: { c: leaf('Gamma', '丙') } },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'd.json'))
    assert.equal(r.totals.mods, 3)
    assert.equal(r.totals.entries, 3)
  } finally { c.cleanup() }
})

test('modscan：**同英文不同译文**能被检出（语境分化）', () => {
  const c = fresh()
  try {
    writeMod(c, 'e.json', {
      M: {
        UI: { u: leaf('Off', '关') },
        ContextMenu: { m: leaf('Off', '关闭') },
      },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'e.json'))
    const v = r.sameEnDiffZh.find((x) => x.en === 'Off')
    assert.ok(v, '**应检出 Off 有两种译法**')
    assert.equal(v.variants.length, 2)
    const zh = v.variants.map((x) => x.zh).sort()
    assert.deepEqual(zh, ['关', '关闭'])
    // 每种译法要带它属于哪个域
    for (const va of v.variants) {
      assert.ok(va.domains.length >= 1, '每个译法应带域信息')
      assert.ok(va.count >= 1)
    }
  } finally { c.cleanup() }
})

test('modscan：单一译法不算分化（不制造噪声）', () => {
  const c = fresh()
  try {
    writeMod(c, 'f.json', {
      M: { UI: { a: leaf('Battery', '电池') }, ItemName: { b: leaf('Battery', '电池') } },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'f.json'))
    assert.equal(r.sameEnDiffZh.length, 0, '同译法不该报分化')
  } finally { c.cleanup() }
})

test('modscan：未译的条目不参与分化判断', () => {
  const c = fresh()
  try {
    writeMod(c, 'g.json', {
      M: { UI: { a: leaf('Off', '关') }, ItemName: { b: leaf('Off', '') } },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'g.json'))
    assert.equal(r.sameEnDiffZh.length, 0, '空译文不算一种「译法」')
  } finally { c.cleanup() }
})

test('modscan：跨域撞词能列出（带域清单）', () => {
  const c = fresh()
  try {
    writeMod(c, 'h.json', {
      M: {
        UI: { a: leaf('Battery charger', '电池充电器') },
        ItemName: { b: leaf('Battery box', '电池盒') },
      },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'h.json'))
    const w = r.crossDomain.find((x) => x.en === 'battery')
    assert.ok(w, 'battery 出现在两个域，应被列出')
    assert.deepEqual(w.domains.sort(), ['itemname', 'ui'])
  } finally { c.cleanup() }
})

test('modscan：虚词不进高频（the/and/you 之类）', () => {
  const c = fresh()
  try {
    writeMod(c, 'i.json', {
      M: { UI: { a: leaf('the battery and you', '电池和你') } },
    })
    const r = M.scanFile(path.join(c.root, '待汉化', 'i.json'))
    const freq = r.mods[0].domains[0].frequent.map((x) => x.en)
    assert.ok(freq.includes('battery'), '实词应在')
    assert.ok(!freq.includes('the'), '虚词应被排除')
    assert.ok(!freq.includes('and'), '虚词应被排除')
  } finally { c.cleanup() }
})

test('modscan：坏文件不炸（结构不对的层级跳过并记录）', () => {
  const c = fresh()
  try {
    // 模组值是字符串 → 应跳过并报错
    writeMod(c, 'j.json', { GoodMod: { UI: { a: leaf('Ok', '好') } }, BadMod: 'not an object' })
    const r = M.scanFile(path.join(c.root, '待汉化', 'j.json'))
    assert.equal(r.totals.mods, 1, '好的模组仍被统计')
    assert.ok(r.errors.some((e) => e.includes('BadMod')), '坏模组应记进 errors')
  } finally { c.cleanup() }
})

test('modscan：JSON 语法错也不抛（返回空结果 + 错误说明）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.root, '待汉化', 'k.json'), '{ 这不是 JSON', 'utf8')
    let r
    assert.doesNotThrow(() => { r = M.scanFile(path.join(c.root, '待汉化', 'k.json')) })
    assert.equal(r.totals.entries, 0)
    assert.ok(r.errors[0].includes('JSON 解析失败'))
  } finally { c.cleanup() }
})

test('modscan：scanAll 合并多文件（含跨文件的分化）', () => {
  const c = fresh()
  try {
    writeMod(c, 'x1.json', { A: { UI: { a: leaf('Off', '关') } } })
    writeMod(c, 'x2.json', { B: { UI: { b: leaf('Off', '关闭') } } })
    const all = M.scanAll(c.paths)
    assert.equal(all.files, 2)
    assert.equal(all.totals.entries, 2)
    const v = all.sameEnDiffZh.find((x) => x.en === 'Off')
    assert.ok(v, '**跨文件的分歧也要发现**')
    assert.equal(v.variants.length, 2)
  } finally { c.cleanup() }
})

test('modscan：listSources 只收 .json', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.root, '待汉化', 'note.txt'), 'x', 'utf8')
    writeMod(c, 'real.json', { M: { UI: {} } })
    const list = M.listSources(c.paths)
    assert.equal(list.length, 1)
    assert.ok(list[0].endsWith('real.json'))
  } finally { c.cleanup() }
})

test('modscan：真机全库能在 5 秒内跑完', () => {
  const p = P.resolvePaths({})
  if (!fs.existsSync(M.sourceDir(p))) return   // 换机器时跳过
  // ⚠️ 不要断言「上千条目」——`待汉化/` 是**会变的工作目录**：
  // 用户随时会清掉处理完的模组、只留一两个在手的。2026-12-09 实测就只剩
  // 1 个文件 40 条，于是这条断言失败，但代码完全正常。
  // 改成「有文件就必须扫得动、且结构无解析错误」，这才是真正要守的东西。
  const t0 = Date.now()
  const all = M.scanAll(p)
  const ms = Date.now() - t0
  assert.ok(ms < 5000, `全库扫描应在 5 秒内，实际 ${ms}ms`)
  if (all.totals.entries > 0) {
    assert.equal(all.errors.length, 0, `扫描不该有解析错误：${JSON.stringify(all.errors).slice(0, 200)}`)
  }
})

// ── rules ──────────────────────────────────────────────────────────

test('rules：读 rules.json 得到 18 条规则', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '10_规范', 'rules.json'), JSON.stringify({
      rules: [
        { id: 'R01', name: '编码无 BOM', level: 'error', check: 'bom', doc: '编码强制性要求' },
        { id: 'R10', name: '不留空格', level: 'error', check: 'cjk_alnum_space', doc: '规范 1.' },
      ],
    }), 'utf8')
    const rules = R.loadRules(c.paths)
    assert.equal(rules.length, 2)
    assert.equal(rules[0].id, 'R01')
  } finally { c.cleanup() }
})

test('rules：规则函数名是 `r_<check>`（**先前的裸名匹配全是假阳性**）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '90_工具', 'check.py'),
      'def r_bom(ctx, rule):\n    return []\ndef r_cjk_alnum_space(ctx, rule):\n    return []\n', 'utf8')
    const fns = R.checkFunctions(c.paths)
    assert.ok(fns.has('r_bom'))
    assert.ok(fns.has('r_cjk_alnum_space'))
    assert.ok(!fns.has('bom'), '不该把裸名当函数名')
  } finally { c.cleanup() }
})

test('rules：对照表含 id/名称/级别/查什么/规范章节', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '10_规范', 'rules.json'), JSON.stringify({
      rules: [{ id: 'R10', name: '数字/英文与汉字不留空格', level: 'error', check: 'cjk_alnum_space', doc: '规范 1.' }],
    }), 'utf8')
    fs.writeFileSync(path.join(c.kb, '90_工具', 'check.py'), 'def r_cjk_alnum_space(ctx, rule):\n    pass\n', 'utf8')
    const t = R.rulesTable(c.paths)
    assert.equal(t.total, 1)
    const row = t.rows[0]
    assert.equal(row.id, 'R10')
    assert.equal(row.check, 'cjk_alnum_space')
    assert.equal(row.doc, '规范 1.')
    assert.equal(row.implemented, true, 'check.py 里有 r_cjk_alnum_space 就算已实现')
    assert.deepEqual(t.notImplemented, [])
  } finally { c.cleanup() }
})

test('rules：豁免表挂在对应规则上（不是塞在正文里）', () => {
  const p = P.resolvePaths({})
  if (!fs.existsSync(R.rulesFile(p))) return
  const t = R.rulesTable(p)
  const r10 = t.rows.find((r) => r.id === 'R10')
  assert.ok(r10, '应有 R10')
  assert.ok(r10.exemptions.some((e) => e.includes('ItemName')), 'R10 的豁免应提到 ItemName 整组豁免')
  const r11 = t.rows.find((r) => r.id === 'R11')
  assert.ok(r11.exemptions.some((e) => e.includes('单词术语')), 'R11 应说明单词术语不校验')
})

test('rules：能渲染成 Markdown 表格', () => {
  const p = P.resolvePaths({})
  if (!fs.existsSync(R.rulesFile(p))) return
  const md = R.renderRules(p)
  assert.ok(md.startsWith('# 检查器 ↔ 规范对照表'))
  assert.ok(md.includes('| 规则 | 名称 |'))
  assert.ok(md.includes('| R01 |'))
  assert.ok(md.includes('R10'), '应含 R10 行')
})

test('rules：**check.py 读不到时报告「无法核对」，不假报已实现**', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '10_规范', 'rules.json'), JSON.stringify({
      rules: [{ id: 'R01', name: '编码无 BOM', level: 'error', check: 'bom', doc: 'x' }],
    }), 'utf8')
    // 故意不写 check.py
    const t = R.rulesTable(c.paths)
    assert.equal(t.canVerify, false, '**读不到 check.py 就该说无法核对**')
    assert.deepEqual(t.notImplemented, [], '不能瞎报「未实现」')
    assert.equal(t.rows[0].implemented, null, 'implemented 应是 null（未知），不是 true')
    assert.ok(t.sources.some((x) => x.includes('读不到')), '来源里要写明未核对')
  } finally { c.cleanup() }
})

test('rules：check.py 在时能确认实现（不会一律未知）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '10_规范', 'rules.json'), JSON.stringify({
      rules: [
        { id: 'R01', name: '有实现', level: 'error', check: 'bom', doc: 'x' },
        { id: 'R99', name: '没实现', level: 'error', check: 'nope', doc: 'x' },
      ],
    }), 'utf8')
    fs.writeFileSync(path.join(c.kb, '90_工具', 'check.py'), 'def r_bom(ctx, rule):\n    return []\n', 'utf8')
    const t = R.rulesTable(c.paths)
    assert.equal(t.canVerify, true)
    assert.equal(t.rows[0].implemented, true, 'R01 有 r_bom')
    assert.equal(t.rows[1].implemented, false, 'R99 确实没有实现')
    assert.deepEqual(t.notImplemented, ['R99(nope)'], '只在能核对时才报未实现')
  } finally { c.cleanup() }
})

test('rules：坏 rules.json 不抛（返回空表）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '10_规范', 'rules.json'), '{ 坏的', 'utf8')
    let t
    assert.doesNotThrow(() => { t = R.rulesTable(c.paths) })
    assert.equal(t.total, 0)
  } finally { c.cleanup() }
})


// ── 原批次审计回归（已按被测模块归位）──────────────────────────

test('B11 面板界面域：读 totals.* 与 byFile[].domains，不再读顶层 translated/untranslated', () => {
  // 去掉注释：修法说明里原样引用了旧字段名，全文正则会假阳性
  const client = fs.readFileSync(path.join(ROOT, 'src', 'client', 'client.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  assert.doesNotMatch(client, /modscanData\.translated/,
    '**不得**读顶层 translated（服务端给的是 totals.translated）')
  assert.doesNotMatch(client, /modscanData\.untranslated/,
    '**不得**读 untranslated（服务端字段是 totals.missing）')
  assert.doesNotMatch(client, /modscanData\.domains/,
    '**不得**读顶层 domains（域只在 byFile[].domains 里）')
  assert.match(client, /modscanData\?\.totals/, '应读 totals')
  assert.match(client, /sameEnDiffZh/, '「同英文不同译文」那一栏应接上')
})

test('B11 服务端 modscan 返回的形状确实是 totals + byFile', async () => {
  const modscan = await imp('modscan.js')
  const c = fresh()
  try {
    fs.mkdirSync(path.join(c.root, '已上传'), { recursive: true })
    fs.writeFileSync(path.join(c.root, '已上传', 'x.json'), JSON.stringify({
      M: { ItemName: { k1: { OriginalText: 'Thing', 'Translated_zh-CN': '东西' } } },
    }), 'utf8')
    fs.mkdirSync(path.join(c.root, '待汉化'), { recursive: true })
    fs.copyFileSync(path.join(c.root, '已上传', 'x.json'),
      path.join(c.root, '待汉化', 'x.json'))
    const r = modscan.scanAll(c.paths)
    assert.ok(r.totals, '必须有 totals')
    assert.equal(typeof r.totals.translated, 'number')
    assert.equal(typeof r.totals.missing, 'number')
    assert.ok(Array.isArray(r.byFile), '必须有 byFile')
    assert.ok(!('translated' in r), '顶层不该有 translated（面板早先就是读错的这个）')
  } finally { c.cleanup() }
})
