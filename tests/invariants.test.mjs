/**
 * invariants 单元测试。
 *
 * 重点覆盖 2026-12-09 实测发现的真实错误类型：
 *   · 「热、汤」凭空多词（`check.py` 查不出的那一类）
 *   · `%1` 里的 1 被误当数字
 *   · 原文为空的分隔行不该报空译
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkInvariants, placeholders, numbers, tags,
  unexpectedLatin, summarize, renderInvariants,
} from '../lib/host/invariants.js'

test('正常译文无违例', () => {
  const r = checkInvariants('Hello there', '你好')
  assert.equal(r.violations.length, 0)
  assert.equal(r.blocked, false)
})

test('空译文拦截', () => {
  const r = checkInvariants('Hello', '')
  assert.equal(r.blocked, true)
  assert.equal(r.violations[0].kind, 'empty')
})

test('原文为空、译文为空 → 不报错（分隔行）', () => {
  const r = checkInvariants('', '')
  assert.equal(r.blocked, false)
  assert.equal(r.violations.length, 0)
})

test('原文为空但译文有内容 → 只 warn', () => {
  const r = checkInvariants('', '某内容')
  assert.equal(r.blocked, false)
  assert.equal(r.violations[0].kind, 'blank-source')
  assert.equal(r.violations[0].severity, 'warn')
})

test('占位符缺失 → 拦截', () => {
  const r = checkInvariants('%1 坐在床边', '坐在床边')
  assert.equal(r.blocked, true)
  assert.equal(r.violations[0].kind, 'placeholder')
})

test('占位符调换顺序是允许的', () => {
  const r = checkInvariants('%1 gave %2 to %3', '%3 从 %2 那里收到 %1')
  const ph = r.violations.filter((v) => v.kind === 'placeholder')
  assert.equal(ph.length, 0, '顺序不同但集合相同，不应报错')
})

test('占位符编号被改（%1 → %10）→ 拦截', () => {
  const r = checkInvariants('%1 个人', '%10 个人')
  assert.equal(r.blocked, true)
})

test('数字丢失 → 拦截（过时译文信号）', () => {
  const r = checkInvariants('Set to 30 minutes', '设置分钟数')
  assert.equal(r.blocked, true)
  assert.ok(r.violations.some((v) => v.kind === 'number' && v.severity === 'error'))
})

test('数字多余 → 只 warn（可能是中文补充表达）', () => {
  // 原文只有 5；译文多出 7
  const r = checkInvariants('Set to 5 minutes', '设置为5分钟, 最多7次')
  assert.equal(r.blocked, false)
  assert.ok(r.violations.some((v) => v.kind === 'number' && v.severity === 'warn'))
})

test('中文数字：3 译成「三」不算数字丢失', () => {
  const r = checkInvariants('Take 3 tablets', '吃三片药')
  assert.equal(r.blocked, false, '数字换成汉字是规范译法，不能拦')
  assert.equal(r.violations.filter((v) => v.kind === 'number').length, 0)
})

test('中文数字：十三 折算为 13', () => {
  const r = checkInvariants('Spend 13 days', '花费十三天')
  assert.equal(r.violations.filter((v) => v.kind === 'number').length, 0)
})

test('中文数字：三十五 折算为 35', () => {
  const r = checkInvariants('Reach 35 tiles', '到达三十五格')
  assert.equal(r.violations.filter((v) => v.kind === 'number').length, 0)
})

test('「两」折算为 2', () => {
  const r = checkInvariants('Spend 2 hours', '花两小时')
  assert.equal(r.violations.filter((v) => v.kind === 'number').length, 0)
})

test('英文无数字、中文「一个」不误报', () => {
  // 「一」作量词时不该被当成数字 1
  const r = checkInvariants('Take a small box', '拿一个小盒子')
  assert.equal(r.violations.filter((v) => v.kind === 'number').length, 0)
})

test('真丢了中文数字也要抓（英文 3 中文无任何数字）', () => {
  const r = checkInvariants('Take 3 tablets', '吃药')
  assert.equal(r.blocked, true)
})

test('%1 里的数字不被当成数字', () => {
  assert.deepEqual(numbers('%1 坐在床边'), [])
  assert.deepEqual(numbers('3 个 %2'), ['3'])
})

test('RGB 标签里的数字不算数字', () => {
  assert.deepEqual(numbers('<RGB:1,0,0>红色'), [])
})

test('标签丢失 → 拦截', () => {
  const r = checkInvariants('第一行<LINE>第二行', '第一行第二行')
  assert.equal(r.blocked, true)
  assert.equal(r.violations[0].kind, 'tag')
})

test('标签保留 → 通过', () => {
  const r = checkInvariants('A<LINE>B', '甲<LINE>乙')
  assert.equal(r.violations.filter((v) => v.kind === 'tag').length, 0)
})

test('换行数不一致 → warn', () => {
  const r = checkInvariants('a\nb\nc', '甲乙丙')
  assert.ok(r.violations.some((v) => v.kind === 'newline' && v.severity === 'warn'))
  assert.equal(r.blocked, false)
})

test('拉丁白名单：NPC / HP / mm 允许', () => {
  assert.deepEqual(unexpectedLatin('NPC的血量是 5 HP, 距离 30mm'), [])
})

test('拉丁残留：未登记英文词要报', () => {
  const w = unexpectedLatin('打开 Spiffo 的菜单')
  assert.ok(w.includes('Spiffo'))
})

test('单字母（T恤 的 T）不算残留', () => {
  assert.deepEqual(unexpectedLatin('穿着T恤'), [])
})

test('URL 不算拉丁残留', () => {
  assert.deepEqual(unexpectedLatin('访问 https://example.com 查看'), [])
})

test('原始与译文都有占位符且一致 → 干净', () => {
  const r = checkInvariants('Quest %1: %2', '任务 %1: %2')
  assert.equal(r.violations.filter((x) => x.kind === 'placeholder').length, 0)
})

test('summarize 统计正确', () => {
  const rs = [
    checkInvariants('a', '甲'),                 // clean
    checkInvariants('b', ''),                   // blocked (empty)
    checkInvariants('c 5', '丙'),               // blocked (数字丢失)
    checkInvariants('d', '丁  戊'),             // warn (两个空格)
  ]
  const s = summarize(rs)
  assert.equal(s.total, 4)
  assert.equal(s.clean, 1)
  assert.equal(s.blocked, 2)
  assert.equal(s.warned, 1)
})

test('连续空格确实被抓到', () => {
  const r = checkInvariants('d', '丁  戊')
  assert.ok(r.violations.some((v) => v.kind === 'noise'))
})

test('renderInvariants 输出可读', () => {
  const txt = renderInvariants([checkInvariants('x', '')])
  assert.match(txt, /拦截 1/)
})

test('placeholders / tags 辅助函数', () => {
  assert.deepEqual(placeholders('%% and %1'), ['%%', '%1'])
  assert.deepEqual(tags('a<LINE>b<SIZE:medium>c'), ['<LINE>', '<SIZE:medium>'])
})
