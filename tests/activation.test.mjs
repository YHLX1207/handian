/**
 * activation 单元测试。
 *
 * 这层的关键是**状态来自会话日志**，所以测试直接构造事件数组，
 * 不依赖真实会话。重点覆盖：默认关闭、off 生效、status 不改变状态、恢复后仍正确。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  COMMAND_NAME, COMMAND_ALIAS, foldActivation, subcommandOf,
  isHandianActive, resetActivationCache, renderActivation,
} from '../lib/host/activation.js'

const run = (name, args) => ({
  type: 'command/run',
  seq: 1,
  time: 0,
  data: { commandId: 'c1', name, ...(args === undefined ? {} : { args }), source: { kind: 'user' } },
})

const fakeAgent = (id, events) => ({ id, session: { events } })

test('命令名是合法的 DSH 命令名（小写 ASCII）', () => {
  const RE = /^[a-z][a-z0-9_-]*$/
  assert.match(COMMAND_NAME, RE)
  assert.match(COMMAND_ALIAS, RE)
})

test('空日志 → 未启用（默认关闭）', () => {
  assert.equal(foldActivation([]), false)
})

test('无参数的 /handian → 启用', () => {
  assert.equal(foldActivation([run('handian', '')]), true)
})

test('/handian <文件> → 启用', () => {
  assert.equal(foldActivation([run('handian', ' 原始文件/a.json 请润色')]), true)
})

test('/handian off → 关闭', () => {
  assert.equal(foldActivation([run('handian', ''), run('handian', ' off')]), false)
})

test('关掉再开 → 启用', () => {
  assert.equal(foldActivation([run('handian', ''), run('handian', 'off'), run('handian', '')]), true)
})

test('/handian status 不改变状态（查询无副作用）', () => {
  // 未启用时 status 仍是未启用
  assert.equal(foldActivation([run('handian', 'status')]), false)
  // 启用后 status 不会关掉
  assert.equal(foldActivation([run('handian', ''), run('handian', 'status')]), true)
})

test('别名 /hd 同样生效', () => {
  assert.equal(foldActivation([run('hd', '')]), true)
  assert.equal(foldActivation([run('hd', ''), run('hd', 'off')]), false)
})

test('「快速」子命令**不改变**激活状态（零 token 快路不该点亮工具）', () => {
  assert.equal(foldActivation([run('hd', '快速 原始文件/a.json')]), false)
  assert.equal(foldActivation([run('hd', ''), run('hd', '快速 a.json')]), true,
    '已唤醒时跑快速不应把状态关掉')
})

test('「快」与 quick / auto 同义，都不改状态', () => {
  for (const w of ['快', 'quick', 'auto']) {
    assert.equal(foldActivation([run('hd', `${w} a.json`)]), false, `${w} 不该激活`)
  }
})

test('自然语言任务会激活', () => {
  assert.equal(foldActivation([run('hd', '把 3830500541 按规范翻了，术语统一')]), true)
})

test('别的命令不影响状态', () => {
  assert.equal(foldActivation([run('plan', ''), run('compact', '')]), false)
  assert.equal(foldActivation([run('handian', ''), run('plan', 'off')]), true)
})

test('非 command/run 事件被忽略', () => {
  const ev = [{ type: 'user/message', data: { name: 'handian', args: '' } }]
  assert.equal(foldActivation(ev), false)
})

test('子命令解析：大小写与多余空白', () => {
  assert.equal(subcommandOf('  OFF  '), 'off')
  assert.equal(subcommandOf(''), '')
  assert.equal(subcommandOf('auto x.json'), 'auto')
})

test('isHandianActive：无会话 → false（不抛）', () => {
  assert.equal(isHandianActive(undefined), false)
  assert.equal(isHandianActive({}), false)
  assert.equal(isHandianActive({ session: {} }), false)
})

test('isHandianActive：按 agent 隔离', () => {
  resetActivationCache()
  const on = fakeAgent('s1', [run('handian', '')])
  const off = fakeAgent('s2', [])
  assert.equal(isHandianActive(on), true)
  assert.equal(isHandianActive(off), false)
})

test('isHandianActive：日志增长后重新折叠（缓存按条数失效）', () => {
  resetActivationCache()
  const events = [run('handian', '')]
  const agent = fakeAgent('s3', events)
  assert.equal(isHandianActive(agent), true)
  events.push(run('handian', 'off'))
  assert.equal(isHandianActive(agent), false, '缓存必须随日志增长失效')
})

test('renderActivation 两种状态都可读', () => {
  const p = { kbRoot: 'K', projectRoot: 'P' }
  assert.match(renderActivation(true, p), /已唤醒/)
  assert.match(renderActivation(false, p), /未唤醒/)
  assert.match(renderActivation(false, p), /不占 token/)
  assert.match(renderActivation(false, p), /其他会话/)
})