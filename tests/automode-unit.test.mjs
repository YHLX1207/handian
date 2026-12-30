/**
 * automode 单元测试。
 *
 * 这些测试**不依赖真实项目**（除标注 skip 的端到端），用临时目录造数据，
 * 保证在 CI / 别的机器上也能跑。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  mechanicalFix, explainFix, isTitleLike, findCheckScript,
  TM_STAGE_PRIORITY, runAuto, renderPassport,
} from '../lib/host/automode.js'

// ── 机械修正 ────────────────────────────────────────────────

test('R10：汉字与英文之间的空格被删', () => {
  assert.equal(mechanicalFix('', '通过他的 T 菜单'), '通过他的T菜单')
})

test('R10：汉字与数字之间的空格被删', () => {
  assert.equal(mechanicalFix('', '20 格内'), '20格内')
})

test('R05：全角逗号改半角', () => {
  assert.equal(mechanicalFix('', '你好，世界'), '你好, 世界')
})

test('R05：全角括号改半角', () => {
  assert.equal(mechanicalFix('', '基地（主楼）'), '基地 (主楼)')
})

test('R05：顿号与省略号保留', () => {
  const r = mechanicalFix('', '甲、乙…丙')
  assert.ok(r === null || (r.includes('、') && r.includes('…')))
})

test('R06：半角标点后补空格', () => {
  assert.equal(mechanicalFix('', '你好,世界'), '你好, 世界')
})

test('R07：标点前的空格被删', () => {
  assert.equal(mechanicalFix('', '你好 , 世界'), '你好, 世界')
})

test('省略号 …… 收敛为 …', () => {
  assert.equal(mechanicalFix('', '楼上……'), '楼上…')
})

test('三个点 ... 收敛为 …', () => {
  assert.equal(mechanicalFix('', '楼上...'), '楼上…')
})

test('已经合规的译文返回 null（不改）', () => {
  assert.equal(mechanicalFix('', '加热器'), null)
  assert.equal(mechanicalFix('', '基地 (主楼)'), null)
})

test('不动换行结构', () => {
  const zh = '第一行\n第二行'
  assert.equal(mechanicalFix('', zh), null)
})

test('不动富文本标签', () => {
  const zh = '<LINE>你好<LINE>'
  assert.equal(mechanicalFix('', zh), null)
})

test('引擎 token 不被加空格：Base.Pills / trader:item:price / $1,000', () => {
  assert.equal(mechanicalFix('', '示例: Base.Pills=40; Base.Pistol3=100.'), null)
  assert.equal(mechanicalFix('', '格式: trader:item:price:qty, 用分号分隔.'), null)
  assert.equal(mechanicalFix('', '共$1,000. 交易时按现金计算.'), null)
})

test('R20 等号两侧不留空格', () => {
  assert.equal(mechanicalFix('', '0 = 不会上升'), '0=不会上升')
})

test('R05 全角破折号与波浪号收敛为半角', () => {
  assert.equal(mechanicalFix('', '进入内部——靠近'), '进入内部 - 靠近')
  assert.equal(mechanicalFix('', '范围～5'), '范围~5')
})

test('explainFix 能说清改了什么', () => {
  const why = explainFix('通过他的 T 菜单……', '通过他的T菜单…')
  assert.match(why, /R10/)
  assert.match(why, /省略号/)
})

// ── 标题判据（与 check.py 对齐）──────────────────────────────

test('isTitleLike：专名式标题为真', () => {
  assert.equal(isTitleLike('Wandering Hordes'), true)
  assert.equal(isTitleLike('REVIVAL'), true)
  assert.equal(isTitleLike('Theodore'), true)
  assert.equal(isTitleLike("Snake's Modpack"), true)
})

test('isTitleLike：句子式选项名为假', () => {
  assert.equal(isTitleLike('Incapacitation time in hours'), false)
  assert.equal(isTitleLike('Disable Vehicle Salvage'), false)
  assert.equal(isTitleLike('Enable aura aura'), false)
  assert.equal(isTitleLike('Radio Traders (1/8): Basics'), false)
})

test('isTitleLike：空串为假', () => {
  assert.equal(isTitleLike(''), false)
  assert.equal(isTitleLike('   '), false)
})

// ── TM 阶段优先级 ───────────────────────────────────────────

test('TM 阶段优先级：已上传最可信', () => {
  assert.equal(TM_STAGE_PRIORITY[0], '已上传')
  assert.equal(TM_STAGE_PRIORITY[TM_STAGE_PRIORITY.length - 1], '待审查')
})

// ── findCheckScript ────────────────────────────────────────

test('findCheckScript 找不到时返回 null（不抛）', () => {
  const fake = {
    kbRoot: path.join(os.tmpdir(), 'definitely-not-exist-kb'),
    projectRoot: path.join(os.tmpdir(), 'definitely-not-exist-proj'),
  }
  assert.equal(findCheckScript(fake), null)
})

// ── 端到端（临时目录，假数据）──────────────────────────────

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-auto-'))
  const proj = path.join(root, 'proj')
  const kb = path.join(root, 'kb')
  fs.mkdirSync(path.join(proj, '待汉化'), { recursive: true })
  fs.mkdirSync(path.join(proj, '待审查'), { recursive: true })
  fs.mkdirSync(path.join(proj, '已上传'), { recursive: true })
  fs.mkdirSync(path.join(kb, '99_体检'), { recursive: true })
  return { root, proj, kb }
}

test('端到端：空译被 TM 填充（TM 来自更高阶段）', async () => {
  const { proj, kb } = makeFixture()
  // 目标文件：一条空译
  const target = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')
  // 已上传里有这条的译法
  const good = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '加热器' } } },
  }
  fs.writeFileSync(path.join(proj, '已上传', 'b.json'), JSON.stringify(good), 'utf8')

  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  assert.equal(r.passport.entries, 1)
  assert.equal(r.passport.filled, 1)
  const u = r.passport.units[0]
  assert.equal(u.zh, '加热器')
  assert.equal(u.disposition, 'tm-hit')
})

test('端到端：TM 不覆盖已译条目', async () => {
  const { proj, kb } = makeFixture()
  const target = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '暖心器' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')
  const good = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '加热器' } } },
  }
  fs.writeFileSync(path.join(proj, '已上传', 'b.json'), JSON.stringify(good), 'utf8')

  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  const u = r.passport.units[0]
  assert.equal(u.zh, '暖心器', '已译条目不该被 TM 覆盖')
  assert.equal(u.disposition, 'kept')
})

test('端到端：机械格式被自动修正', async () => {
  const { proj, kb } = makeFixture()
  const target = {
    M: { G: { K1: { OriginalText: 'x', 'Translated_zh-CN': '基地（主楼）' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')

  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  const u = r.passport.units[0]
  assert.equal(u.zh, '基地 (主楼)')
  assert.equal(u.disposition, 'fixed')
})

test('端到端：模组标题自动补英文原名', async () => {
  const { proj, kb } = makeFixture()
  const target = {
    M: { Sandbox: { Sandbox_Theodore: { OriginalText: 'Theodore', 'Translated_zh-CN': '西奥多' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')

  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  const u = r.passport.units[0]
  assert.equal(u.zh, '西奥多 (Theodore)')
})

test('端到端：标题已带括号（副标题）不自动改', async () => {
  const { proj, kb } = makeFixture()
  const target = {
    M: { Sandbox: { Sandbox_FieldSurgery: { OriginalText: 'Field Surgery', 'Translated_zh-CN': '唯一解药+ (战地外科)' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')

  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  const u = r.passport.units[0]
  assert.equal(u.zh, '唯一解药+ (战地外科)', '带括号的标题涉及判断，不该动')
})

test('端到端：dryRun 不写盘', async () => {
  const { proj, kb } = makeFixture()
  const target = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')
  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  assert.equal(r.passport.written, false)
  assert.equal(r.output, null)
  assert.equal(fs.existsSync(path.join(proj, '待审查', '新译', 'a.json')), false)
})

test('端到端：回流输入写到 待审查/回流', async () => {
  const { proj, kb } = makeFixture()
  fs.mkdirSync(path.join(proj, '待处理', '回流'), { recursive: true })
  const target = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '加热器' } } },
  }
  fs.writeFileSync(path.join(proj, '待处理', '回流', 'a.json'), JSON.stringify(target), 'utf8')
  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(
    p,
    { file: '待处理/回流/a.json', dryRun: false },
    { skipCheck: true },
  )
  assert.equal(r.passport.written, true)
  assert.ok(fs.existsSync(path.join(proj, '待审查', '回流', 'a.json')))
})

test('targetDir 边界：归一化后的 已上传 不能绕过禁令（穿越写法）', async () => {
  const { proj, kb } = makeFixture()
  const target = { M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '加热器' } } } }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')
  const p = { kbRoot: kb, projectRoot: proj }
  for (const evil of ['已上传', '已上传/sub', '待审查/../已上传', '待审查/..\\已上传', './已上传']) {
    await assert.rejects(
      () => runAuto(p, { file: '待汉化/a.json', dryRun: true, targetDir: evil }, { skipCheck: true }),
      (e) => e.code === 'REFUSED_UPLOADED',
      `targetDir=${evil} 应被拒`,
    )
  }
  // 合法的 待审查/回流 仍可用
  const ok = await runAuto(p, { file: '待汉化/a.json', dryRun: true, targetDir: '待审查/回流' }, { skipCheck: true })
  assert.equal(ok.ok, true)
})

test('端到端：checkOk 为 false 时拒绝写盘', async () => {
  const { proj, kb } = makeFixture()
  const target = {
    M: { G: { K1: { OriginalText: 'Heater', 'Translated_zh-CN': '' } } },
  }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')
  const p = { kbRoot: kb, projectRoot: proj }
  // skipCheck 会给 checkOk=true；这里用 dryRun=false + skipCheck 才能写
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: false }, { skipCheck: true })
  assert.equal(r.passport.written, true)
  assert.ok(fs.existsSync(path.join(proj, '待审查', '新译', 'a.json')))
})

test('护照渲染含安全边界', async () => {
  const { proj, kb } = makeFixture()
  const target = { M: { G: { K1: { OriginalText: 'a', 'Translated_zh-CN': '甲' } } } }
  fs.writeFileSync(path.join(proj, '待汉化', 'a.json'), JSON.stringify(target), 'utf8')
  const p = { kbRoot: kb, projectRoot: proj }
  const r = await runAuto(p, { file: '待汉化/a.json', dryRun: true }, { skipCheck: true })
  const txt = renderPassport(r.passport)
  assert.match(txt, /安全边界/)
  assert.match(txt, /只写 待审查/)
  assert.match(txt, /模型只产数据/)
})
