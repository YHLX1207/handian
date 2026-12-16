/**
 * moddraft 测试（两项 LLM 辅助能力的**确定性部分**）。
 *
 * 模型调用本身不打真实请求（那会花钱且不稳），但下面这些必须测：
 *   · **不把 mod 名放进提示词**（放了它就会按名字编剧情）
 *   · 强制三栏解析，`unknown` 必须如实保留
 *   · `glossary` 的 key 校验（P6：没有来源的知识不进库）
 *   · 版本对比的「英文变了」判定（纯事实，不该交给模型）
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
const D = await imp('moddraft.js')
const dbMod = await imp('db/db.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-md-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '原始文件'), { recursive: true })
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  return { root, kb, paths, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })
function writeMod(ctx, file, data) {
  fs.writeFileSync(path.join(ctx.root, '原始文件', file), JSON.stringify(data), 'utf8')
  return path.join(ctx.root, '原始文件', file)
}

// ── 抽样 ───────────────────────────────────────────────────────────

test('抽样：按域分层取，不被某个大域撑满', () => {
  const c = fresh()
  try {
    const big = {}
    for (let i = 0; i < 200; i++) big['UI_' + i] = leaf('Text ' + i, '文本')
    const f = writeMod(c, 'a.json', {
      M: { UI: big, ItemName: { x: leaf('Battery', '电池'), y: leaf('Heater', '加热器') } },
    })
    const s = D.samplesOf(f, { perDomain: 5, maxTotal: 10 })
    const uiCount = s.samples.filter((x) => x.domain === 'UI').length
    const itemCount = s.samples.filter((x) => x.domain === 'ItemName').length
    assert.equal(uiCount, 5, 'UI 只取 5 条（perDomain 限制）')
    assert.equal(itemCount, 2, 'ItemName 全部取到（不足 perDomain）')
    assert.equal(s.total, 202, '总条目数照实报')
    assert.equal(s.truncated, true, '抽样少于总数应标截断')
  } finally { c.cleanup() }
})

test('抽样：**多模组文件按域合并**（2851584592.json 有 235 个模组共用 ItemName）', () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'b.json', {
      ModA: { ItemName: { a1: leaf('Alpha', '甲') } },
      ModB: { ItemName: { b1: leaf('Beta', '乙') } },
    })
    const s = D.samplesOf(f, { perDomain: 10 })
    assert.equal(s.domains.length, 1, '两个模组的 ItemName 合成一个域')
    assert.equal(s.samples.length, 2, '两条都取到')
  } finally { c.cleanup() }
})

test('抽样：跳过没有英文原文的条目', () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'c.json', {
      M: { UI: { a: leaf('', '空译文'), b: leaf('Real', '真的') } },
    })
    const s = D.samplesOf(f, { perDomain: 10 })
    assert.equal(s.samples.length, 1)
    assert.equal(s.samples[0].en, 'Real')
  } finally { c.cleanup() }
})

test('抽样：坏文件抛 ModDraftError（带 code）', () => {
  const c = fresh()
  try {
    const bad = path.join(c.root, '原始文件', 'bad.json')
    fs.writeFileSync(bad, '{ 不是 JSON', 'utf8')
    assert.throws(() => D.samplesOf(bad), (e) => e.code === 'BAD_JSON')
  } finally { c.cleanup() }
})

// ── 提示词（安全关键）──────────────────────────────────────────────

test('提示词：**绝不包含模组名**（给了名字它就会按名字编剧情）', () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'd.json', {
      BloodlustOverwhelming: {
        Moodles: { 'BloodlustO:instakill:5': leaf('Ah... good', '啊…不错') },
      },
    })
    const s = D.samplesOf(f, { perDomain: 10 })
    const prompt = D.buildDraftPrompt(s.samples)
    assert.ok(!prompt.includes('BloodlustOverwhelming'),
      '**提示词里不能出现模组名** —— 否则模型会按名字编出嗜血剧情')
    assert.ok(prompt.includes('Ah... good'), '英文原文要在')
    assert.ok(prompt.includes('BloodlustO:instakill:5'), 'key 要在')
  } finally { c.cleanup() }
})

test('提示词：三条硬约束都在（不编造 / 强制 unknown / key 原样）', () => {
  const p = P.resolvePaths({})
  const prompt = D.buildDraftPrompt([{ key: 'k', domain: 'UI', en: 'Hello' }])
  assert.ok(prompt.includes('不要编造'), '要禁止编造剧情')
  assert.ok(prompt.includes('unknown'), '要强制给 unknown 栏')
  assert.ok(prompt.includes('原样存在'), 'key 必须是原文里的原样字符串')
  assert.ok(prompt.includes('key + 界面域 + 英文原文'), '要说明输入格式')
  void p
})

// ── 解析 ───────────────────────────────────────────────────────────

test('解析：容忍代码围栏与前后废话，三栏齐全', () => {
  const t = '前言\n```json\n{"context":["给推车加承载功能"],"glossary":[{"key":"A","en":"x","zh":"甲"}],"unknown":["能否被NPC推动"]}\n```\n后记'
  const r = D.parseDraft(t)
  assert.deepEqual(r.context, ['给推车加承载功能'])
  assert.equal(r.glossary.length, 1)
  assert.equal(r.glossary[0].key, 'A')
  assert.deepEqual(r.unknown, ['能否被NPC推动'])
})

test('解析：**unknown 必须被保留**（那是要人补的部分，不能吞掉）', () => {
  const r = D.parseDraft('{"context":["a"],"glossary":[],"unknown":["不知道1","不知道2"]}')
  assert.deepEqual(r.unknown, ['不知道1', '不知道2'])
})

test('解析：缺栏位时给空数组（不抛）', () => {
  const r = D.parseDraft('{"context":["只有这一栏"]}')
  assert.deepEqual(r.context, ['只有这一栏'])
  assert.deepEqual(r.glossary, [])
  assert.deepEqual(r.unknown, [])
})

test('解析：非法 JSON / 空输入都给空结果', () => {
  assert.deepEqual(D.parseDraft('乱写').glossary, [])
  assert.deepEqual(D.parseDraft('').context, [])
  assert.deepEqual(D.parseDraft(null).unknown, [])
})

test('解析：glossary 里缺字段的条目被丢掉', () => {
  const r = D.parseDraft(JSON.stringify({
    glossary: [
      { key: 'A', en: 'x', zh: '甲' },
      { key: 'B', en: 'y' },              // 缺 zh
      { en: 'z', zh: '丙' },              // 缺 key
      { key: 'D', en: '', zh: '丁' },      // 缺 en
    ],
  }))
  assert.equal(r.glossary.length, 1)
  assert.equal(r.glossary[0].key, 'A')
})

// ── key 校验（P6）─────────────────────────────────────────────────

test('校验：key 不在原文里的直接丢掉（**没有来源的不进库**）', () => {
  const v = D.verifyKeys(
    [{ key: 'A', en: 'x', zh: '甲' }, { key: '编的', en: 'y', zh: '乙' }],
    new Set(['A']),
  )
  assert.equal(v.ok.length, 1)
  assert.deepEqual(v.dropped, ['编的'])
})

test('校验：全部通过时 dropped 为空', () => {
  const v = D.verifyKeys([{ key: 'A', en: 'x', zh: '甲' }], new Set(['A', 'B']))
  assert.equal(v.ok.length, 1)
  assert.deepEqual(v.dropped, [])
})

// ── 版本对比（纯事实）──────────────────────────────────────────────

test('版本对比：同名 key 英文变了 → 进 changed（带旧译文）', () => {
  const c = fresh()
  try {
    writeMod(c, 'old.json', { M: { UI: { k1: leaf('Battery', '电瓶'), k2: leaf('Same', '同') } } })
    writeMod(c, 'new.json', { M: { UI: { k1: leaf('Hand Battery', '电瓶'), k2: leaf('Same', '同') } } })
    const d = D.diffVersions(
      path.join(c.root, '原始文件', 'old.json'),
      path.join(c.root, '原始文件', 'new.json'),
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
      path.join(c.root, '原始文件', 'o.json'),
      path.join(c.root, '原始文件', 'n.json'),
    )
    assert.deepEqual(d.added, ['fresh'])
    assert.deepEqual(d.removed, ['gone'])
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

test('提示词（复核）：只问「旧译文还适用吗」，要求给理由', () => {
  const prompt = D.buildRecheckPrompt([
    { key: 'k1', domain: 'UI', oldEn: 'Battery', newEn: 'Hand Battery', oldZh: '电瓶' },
  ])
  assert.ok(prompt.includes('旧英文'), '要给出旧英文')
  assert.ok(prompt.includes('新英文'), '要给出新英文')
  assert.ok(prompt.includes('现译文'), '要给出现在的译文')
  assert.ok(prompt.includes('reason'), '要求给理由')
  assert.ok(prompt.includes('unknown'), '允许说「看不出来」')
})

test('解析（复核）：没有 reason 的条目丢掉；edit 必须给新译文', () => {
  const r = D.parseRecheck(JSON.stringify({
    items: [
      { key: 'a', verdict: 'keep', reason: '只是大小写变化' },
      { key: 'b', verdict: 'edit', reason: '词义变了', new: '手电电池' },
      { key: 'c', verdict: 'edit', reason: '词义变了' },            // 缺 new → 丢
      { key: 'd', verdict: 'keep' },                                // 缺 reason → 丢
      { key: 'e', verdict: '乱写', reason: 'x' },                   // 非法 verdict → 丢
      { key: 'f', verdict: 'unknown', reason: '要看游戏内效果' },
    ],
  }))
  assert.deepEqual(r.map((x) => x.key), ['a', 'b', 'f'])
  assert.equal(r[1].new, '手电电池')
})

// ── dryRun（不调模型）──────────────────────────────────────────────

test('起草：dryRun 只回提示词，**不产出候选**', async () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'p.json', { M: { UI: { a: leaf('Hello', '你好') } } })
    dbMod.closeDb()
    const db = dbMod.openDb(c.paths.dbPath)
    const r = await D.draftProfile(db, c.paths, f, { dryRun: true })
    assert.equal(r.dryRun, true)
    assert.ok(String(r.prompt).length > 100, '应给出提示词')
    assert.equal(r.proposal, undefined, '**不该产出候选**')
    assert.ok(r.samples >= 1)
    const n = db.prepare('SELECT COUNT(*) AS n FROM proposals').get()
    assert.equal(n.n, 0, '库里不该多出候选')
  } finally { c.cleanup() }
})

test('起草：默认关闭时不调模型（回 why 说明）', async () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'q.json', { M: { UI: { a: leaf('Hi', '嗨') } } })
    dbMod.closeDb()
    const db = dbMod.openDb(c.paths.dbPath)
    const r = await D.draftProfile(db, c.paths, f, {})
    assert.equal(r.dryRun, true)
    assert.ok(String(r.why).includes('未启用'))
  } finally { c.cleanup() }
})

test('起草：文件不存在时报错', async () => {
  const c = fresh()
  try {
    dbMod.closeDb()
    const db = dbMod.openDb(c.paths.dbPath)
    await assert.rejects(
      () => D.draftProfile(db, c.paths, '不存在.json', { dryRun: true }),
      /没有这个原始文件/,
    )
  } finally { c.cleanup() }
})

test('起草：没有样本的文件被拒（不空跑一次模型）', async () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'r.json', { M: { UI: {} } })
    dbMod.closeDb()
    const db = dbMod.openDb(c.paths.dbPath)
    await assert.rejects(() => D.draftProfile(db, c.paths, f, { dryRun: true }),
      /没有带英文原文的条目/)
  } finally { c.cleanup() }
})

test('升级复核：英文没变化时直接说明（不浪费一次调用）', async () => {
  const c = fresh()
  try {
    const f = writeMod(c, 'u.json', { M: { UI: { a: leaf('Same', '同') } } })
    dbMod.closeDb()
    const db = dbMod.openDb(c.paths.dbPath)
    const r = await D.reviewUpgrade(db, c.paths, f, f, { dryRun: true })
    assert.ok(String(r.note).includes('没有任何变化'))
    assert.equal(r.note !== undefined || r.items === undefined, true)
  } finally { c.cleanup() }
})
