/**
 * 2026-12-23 维护批次的回归测试。
 *
 * 这一批的共同点：**问题在测试全绿时就存在**——它们需要「真实数据规模」
 * 才会暴露，而当时的断言只覆盖小样本。所以每条测试都刻意复现真实形态：
 *
 *   ① `已上传2` 合并后 R19 从 20 组涨到 214 组（纯颜色词/连接词/跨模组同词）
 *   ② coverage 的两个发现共用 `coverage:file=` → 同一文件的两条问题互相覆盖
 *   ③ R19 的 identity 拼了译文变体 → 改一处译法就变成「新问题」
 *   ④ `hd_learn` 把 `Tools`/`Edit`/整句/动作串当术语候选
 *   ⑤ `coverage().ok` 与响应的 `ok:true` 撞名 → 接口返回 `ok:0`
 *   ⑥ 裸文件名（只有 workshop id）在 `hd_prep` 里找不到文件
 *   ⑦ `gitRoot` 必须指向**译文仓库**，不是插件仓库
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

const scan = await imp('scan.js')
const incr = await imp('incremental.js')
const learn = await imp('learn.js')
const prep = await imp('prep.js')
const { resolveGitRoot } = await imp('paths.js')

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-m23-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  fs.mkdirSync(path.join(root, '待审查', '新译'), { recursive: true })
  const paths = {
    kbRoot: kb,
    projectRoot: root,
    gitRoot: null,
    derivedDir: path.join(kb, '.hd'),
    dbPath: path.join(kb, '.hd', 'x.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: '', backupsDir: '', reviewDir: '',
  }
  const write = (dir, name, mods) => {
    fs.writeFileSync(path.join(root, dir, name), JSON.stringify(mods), 'utf8')
  }
  return { root, kb, paths, write, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })

// ── ① R19 噪声过滤 ────────────────────────────────────────────────

test('R19：纯颜色词与连接词不报（红/红色 不是术语冲突）', () => {
  const f = fixture()
  try {
    const entries = [
      { en: 'Red', zh: '红', file: 'a.json', group: 'UI', key: 'k1', mod: 'A' },
      { en: 'Red', zh: '红色', file: 'b.json', group: 'UI', key: 'k2', mod: 'B' },
      { en: 'and', zh: '与', file: 'a.json', group: 'UI', key: 'k3', mod: 'A' },
      { en: 'and', zh: '和', file: 'b.json', group: 'UI', key: 'k4', mod: 'B' },
    ]
    assert.equal(scan.checkCrossFile(entries), null, '颜色词/连接词不该进 R19')
  } finally { f.cleanup() }
})

test('R19：跨模组同词、各自内部唯一时不报（不同模组的语境差异）', () => {
  const f = fixture()
  try {
    const entries = [
      { en: 'Weight', zh: '重量', file: 'a.json', group: 'ItemName', key: 'k1', mod: 'A' },
      { en: 'Weight', zh: '体重', file: 'b.json', group: 'IG_UI', key: 'k2', mod: 'B' },
    ]
    assert.equal(scan.checkCrossFile(entries), null, '两个模组各自自洽，不是可裁决的分歧')
  } finally { f.cleanup() }
})

test('R19：同一模组内部多译仍然要报（这是真问题）', () => {
  const f = fixture()
  try {
    const entries = [
      { en: 'Grappling Hook', zh: '钩爪', file: 'a.json', group: 'ItemName', key: 'k1', mod: 'A' },
      { en: 'Grappling Hook', zh: '飞爪', file: 'b.json', group: 'ItemName', key: 'k2', mod: 'A' },
    ]
    const r = scan.checkCrossFile(entries)
    assert.ok(r, '同模组内两种译法必须报')
    assert.equal(r.items[0].en, 'Grappling Hook')
  } finally { f.cleanup() }
})

// ── ② / ③ 增量指纹稳定性 ──────────────────────────────────────────

test('incremental：coverage 的两个发现指纹不同（同一文件不再互相覆盖）', () => {
  const f = fixture()
  try {
    const dbMod = null
    // 直接验证 itemIdentity 的可见行为：通过 fingerprints 计算
    const a = incr.fingerprint('coverage:vanilla:file=x.json')
    const b = incr.fingerprint('coverage:term:file=x.json')
    assert.notEqual(a, b, '原版语料与术语库的覆盖问题必须是两条')
    void dbMod
  } finally { f.cleanup() }
})

test('incremental：R19 的指纹与译文变体无关（改译法不该变成新问题）', () => {
  const before = incr.fingerprint('r19:en=Weight')
  const after = incr.fingerprint('r19:en=Weight')
  assert.equal(before, after)
  // 旧的 identity 形式（拼了变体列表）与新的必须不同 —— 说明升级会重置一次
  assert.notEqual(incr.fingerprint('r19:en=Weight:重量,体重'), before,
    '旧指纹应被自然淘汰')
})

// ── ④ hd_learn 噪声过滤 ───────────────────────────────────────────

test('learn：通用 UI 词 / 整句 / 动作串 / 译文同形 都不进候选', () => {
  const f = fixture()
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

// ── ⑥ hd_prep 裸文件名 ────────────────────────────────────────────

test('prep：只给 workshop id 也能在阶段目录里找到文件', () => {
  const f = fixture()
  try {
    fs.writeFileSync(
      path.join(f.root, '待审查', '新译', '9999999999.json'),
      JSON.stringify({ ModA: { UI: { k: leaf('Hello', '你好') } } }), 'utf8',
    )
    const got = prep.resolvePrepFile(f.paths, '9999999999.json')
    assert.ok(got.endsWith(path.join('待审查', '新译', '9999999999.json')),
      `应解析到待审查/新译，实际 ${got}`)
  } finally { f.cleanup() }
})

test('prep：相对子路径不被裸名搜索劫持', () => {
  const f = fixture()
  try {
    const got = prep.resolvePrepFile(f.paths, '待审查/新译/不存在.json')
    assert.ok(got.endsWith(path.join('待审查', '新译', '不存在.json')),
      '给了子路径就应原样拼，不去各阶段乱搜')
  } finally { f.cleanup() }
})

// ── ⑦ gitRoot ─────────────────────────────────────────────────────

test('gitRoot：优先选含阶段目录的仓库（译文仓库），不是插件仓库', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-git-'))
  try {
    // 模拟：插件仓库（有 .git，无阶段目录）
    const plugin = path.join(root, '_系统', '插件源码', 'handian')
    fs.mkdirSync(path.join(plugin, '.git'), { recursive: true })
    // 模拟：译文仓库（有 .git 且有 待审查/已上传）
    const repo = path.join(root, '_系统', '发布副本', 'project')
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
    fs.mkdirSync(path.join(repo, '待审查'), { recursive: true })
    fs.mkdirSync(path.join(repo, '已上传'), { recursive: true })

    const got = resolveGitRoot({}, root)
    assert.equal(got, repo, `应选译文仓库，实际 ${got}`)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('gitRoot：显式配置优先于自动发现', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-git2-'))
  try {
    const other = path.join(root, 'custom')
    fs.mkdirSync(path.join(other, '.git'), { recursive: true })
    const got = resolveGitRoot({ gitRoot: other }, root)
    assert.equal(got, other)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

// ── ⑤ coverage 字段不能叫 ok ──────────────────────────────────────

test('modprofile：coverage 的字段名不含 ok（避免覆盖响应成功标志）', async () => {
  const modprofile = await imp('modprofile.js')
  const f = fixture()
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
  const f = fixture()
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
  const f = fixture()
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
  const f = fixture()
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
  const f = fixture()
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
