/**
 * stylist 单元测试。
 *
 * 这一层最容易毁在误报上：用户一旦开始无视告警，这层就等于不存在。
 * 所以测试里「不该报」的用例比「该报」的多。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkStyle, checkAllStyle, summarizeStyle, renderStyle, buildStylePrompt,
} from '../lib/host/stylist.js'

const kinds = (r) => r.issues.map((x) => x.kind)

test('干净译文不报任何疑点', () => {
  const r = checkStyle('Heater', '加热器', { domain: 'ItemName' })
  assert.equal(r.issues.length, 0)
})

test('空译文不在这里报（交给不变量层）', () => {
  assert.equal(checkStyle('Hello', '').issues.length, 0)
})

test('整句照抄英文 → verbatim-latin', () => {
  const r = checkStyle('Game Cartridge: Dino Catcher', 'Game Cartridge: Dino Catcher')
  assert.ok(kinds(r).includes('verbatim-latin'))
})

test('中文 + 保留专名 → 不报照抄', () => {
  const r = checkStyle("Spiffo's Kart Race", '斯皮福卡丁车赛')
  assert.equal(r.issues.filter((x) => x.kind === 'verbatim-latin').length, 0)
})

test('I\'ll say → 那当然，直译「我会说」要报', () => {
  const r = checkStyle("I'll say!", '我会说!')
  assert.ok(kinds(r).includes('literal-idiom'))
})

test('Pip pip 直译要报', () => {
  const r = checkStyle('Pip pip!', '皮普皮普!')
  assert.ok(kinds(r).includes('literal-idiom'))
})

test('I\'ll say 正确译法不报', () => {
  const r = checkStyle("I'll say!", '那当然!')
  assert.equal(r.issues.filter((x) => x.kind === 'literal-idiom').length, 0)
})

test('直译腔词「将会」→ stiff', () => {
  const r = checkStyle('It will rain', '将会下雨')
  assert.ok(kinds(r).includes('stiff'))
})

test('直译腔「进行」→ stiff', () => {
  const r = checkStyle('Perform a repair', '进行一次修理')
  assert.ok(kinds(r).includes('stiff'))
})

test('正常中文不报 stiff', () => {
  const r = checkStyle('Repair it', '把它修好')
  assert.equal(r.issues.filter((x) => x.kind === 'stiff').length, 0)
})

test('「的」字连用 → de-chain', () => {
  const r = checkStyle('The door of the house of the man', '那个男人的房子的门口的把手')
  assert.ok(kinds(r).includes('de-chain'))
})

test('两个「的」不报（避免误报）', () => {
  const r = checkStyle('The red door', '红色的门')
  assert.equal(r.issues.filter((x) => x.kind === 'de-chain').length, 0)
})

test('被动堆叠 → de-passive', () => {
  const r = checkStyle('It was taken and was broken', '它被拿走并被弄坏了')
  assert.ok(kinds(r).includes('de-passive'))
})

test('单个「被」不报', () => {
  const r = checkStyle('It was taken', '它被拿走了')
  assert.equal(r.issues.filter((x) => x.kind === 'de-passive').length, 0)
})

test('非 UI 域长句无标点 → long-sentence', () => {
  const zh = '他会在你不在的时候把家里的所有东西都整理好然后等你回来再告诉你今天发生了一些什么事情让他很担心'
  assert.ok(zh.length > 45, `样本长度 ${zh.length} 应超过阈值`)
  const r = checkStyle('x', zh, { domain: 'Tooltip' })
  assert.ok(kinds(r).includes('long-sentence'))
})

test('句中有顿号但整体过长 → 仍报 long-sentence', () => {
  // 顿号不算断句：并列项连成一片照样难读
  const zh = '你可以在家里的厨房里找到面粉、糖、盐、油、鸡蛋、牛奶、黄油以及一些其他的东西然后做成蛋糕'
  assert.ok(zh.length > 40, `样本长度 ${zh.length} 应超过阈值 40`)
  const r = checkStyle('x', zh, { domain: 'Tooltip' })
  assert.ok(kinds(r).includes('long-sentence'))
})

test('有句号的长句不报', () => {
  const zh = '他会在你不在的时候把家里的所有东西都整理好. 然后等你回来再告诉你今天发生了什么.'
  const r = checkStyle('x', zh, { domain: 'Tooltip' })
  assert.equal(r.issues.filter((x) => x.kind === 'long-sentence').length, 0)
})

test('UI 域长文本 → ui-too-long', () => {
  const r = checkStyle('x', '这是一个非常长的按钮标签文字', { domain: 'IG_UI' })
  assert.ok(kinds(r).includes('ui-too-long'))
})

test('短 UI 文案不报', () => {
  const r = checkStyle('Heater', '加热器', { domain: 'IG_UI' })
  assert.equal(r.issues.filter((x) => x.kind === 'ui-too-long').length, 0)
})

test('省略主语短问句 → missing-subject（info 级）', () => {
  const r = checkStyle('Tough day?', '艰难的一天?')
  assert.ok(kinds(r).includes('missing-subject'))
})

test('补了主语的译法不报 missing-subject', () => {
  const r = checkStyle('Tough day?', '你今天不顺心吗?')
  assert.equal(r.issues.filter((x) => x.kind === 'missing-subject').length, 0)
})

test('所有 issue 都是 warn/info，绝不阻断', () => {
  const r = checkStyle("I'll say!", '我会说!')
  assert.ok(r.issues.every((x) => x.severity === 'warn' || x.severity === 'info'))
})

test('真实样本：Theodore 的译文不该误报', () => {
  const samples = [
    ['How chatty he is', '健谈程度', 'Sandbox'],
    ['Quiet', '安静', 'Sandbox'],
    ['He says things about places you go (a burnt house, a toy store, an upstairs...)', '他会对你所去的地点发表评论 (烧毁的房子、玩具店、楼上…), 你可以用对话回应他.', 'Sandbox'],
    ['Long sleeves in the fall, his school jacket in November and March, and a hat and gloves in winter and in the snow. Off, he always wears his T-shirt.', '秋天穿长袖, 十一月和三月穿他的校服外套, 冬天和下雪时戴帽子和手套. 关闭时, 他始终穿着T恤.', 'Sandbox'],
    ['Game Cartridge: Dino Catcher', '游戏卡带: 恐龙捕手', 'ItemName'],
    ['Proud Parent moodle', '骄傲的家长状态图标', 'Sandbox'],
    ['How old Theodore is when a new game starts.', '新游戏开始时西奥多的年龄.', 'Sandbox'],
  ]
  for (const [en, zh, domain] of samples) {
    const r = checkStyle(en, zh, { domain })
    // 只要求不出现高危误报类
    const bad = r.issues.filter((x) =>
      ['verbatim-latin', 'literal-idiom', 'de-chain', 'de-passive'].includes(x.kind))
    assert.equal(bad.length, 0, `误报：${zh} → ${bad.map((x) => x.kind).join(',')}`)
  }
})

test('summarizeStyle 统计', () => {
  const rs = checkAllStyle([
    { key: 'a', en: 'Heater', zh: '加热器' },
    { key: 'b', en: "I'll say!", zh: '我会说!' },
  ])
  const s = summarizeStyle(rs)
  assert.equal(s.total, 2)
  assert.equal(s.flagged, 1)
})

test('renderStyle 可读', () => {
  const txt = renderStyle(checkAllStyle([{ key: 'b', en: "I'll say!", zh: '我会说!' }]))
  assert.match(txt, /有疑点 1/)
})

test('buildStylePrompt 含关键约束', () => {
  const p = buildStylePrompt([{ key: 'K', en: 'A', zh: '甲' }])
  assert.match(p, /old.*必须与.*一字不差/)
  assert.match(p, /不要任何解释文字/)
  assert.match(p, /%1/)
  assert.match(p, /拿不准就不要列/)
  assert.match(p, /- key: K/)
})
