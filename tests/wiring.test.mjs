/**
 * wiring —— 插件接线测试（2026-12-11 改为隔离版，2026-12-31 改用可见性 registry）。
 *
 * 守两件事：
 *   ① 工具按 agent 可见：未 `/hd` 的 agent 看不到任何一个 `hd_*`；
 *   ② `/hd` **只在汉化项目内的会话**注册（别的项目看不到命令）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../lib/host/index.js'
import { resetActivationCache } from '../lib/host/activation.js'

function makeHost() {
  const registeredTools = []
  const includedRegistries = []
  const registeredCommands = []
  const logs = []
  const listeners = new Map()

  const toolsService = {
    register: (def) => { registeredTools.push(def); return () => {} },
    include: (registry) => { includedRegistries.push(registry); return () => {} },
  }
  const commandsService = {
    register: (def) => { registeredCommands.push(def); return () => {} },
  }

  const ctx = {
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push('WARN ' + m) },
    get: () => undefined,
    effect: (fn) => { try { fn() } catch {} },
    on: (ev, cb) => {
      if (!listeners.has(ev)) listeners.set(ev, [])
      listeners.get(ev).push(cb)
      return () => {}
    },
    inject: (names, cb) => {
      const sub = {}
      if (names.includes('tools')) sub.tools = toolsService
      if (names.includes('commands')) sub.commands = commandsService
      if (names.includes('webServer')) sub.webServer = { register: () => () => {} }
      cb(sub)
    },
  }
  return { ctx, registeredTools, includedRegistries, registeredCommands, logs, listeners }
}

function tempConfig() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-wiring-'))
  const kb = path.join(root, 'kb')
  const proj = path.join(root, 'proj')
  fs.mkdirSync(path.join(kb, '99_体检'), { recursive: true })
  fs.mkdirSync(path.join(proj), { recursive: true })
  fs.mkdirSync(path.join(proj, '待汉化'), { recursive: true })
  return { kbRoot: kb, projectRoot: proj }
}

/** 造一个会话 agent：cwd 决定它是否「在项目内」。 */
function makeAgent(cwd, registerSink) {
  const agentCtx = {
    inject: (names, cb) => {
      cb({ commands: { register: (def) => { registerSink.push(def); return () => {} } } })
    },
  }
  return {
    id: 's-' + cwd,
    session: { header: { cwd }, events: [] },
    ctx: agentCtx,
  }
}

const cmdRun = (args) => ({
  type: 'command/run', seq: 1, time: 0,
  data: { commandId: 'c1', name: 'hd', args, source: { kind: 'user' } },
})

test('apply() 通过 include 注册可见性 registry，且工具齐全', () => {
  const { ctx, includedRegistries } = makeHost()
  apply(ctx, tempConfig())
  assert.equal(includedRegistries.length, 1, '应通过 tools.include 引入可见性 registry')
  const all = includedRegistries[0].getAll()
  assert.ok(all.length >= 20, `工具数偏少：${all.length}`)
  assert.ok(all.some((t) => t.name === 'hd_ask'))
})

test('可见性：未唤醒 agent 看不到任何工具', () => {
  const { ctx, includedRegistries } = makeHost()
  apply(ctx, tempConfig())
  const reg = includedRegistries[0]
  const agent = { id: 's1', session: { events: [] } }
  assert.deepEqual(reg.getAll(agent), [], '未唤醒 → 工具列表为空')
  assert.equal(reg.get('hd_ask', agent), undefined)
})

test('可见性：/hd 之后看到全部；/hd off 后清空', () => {
  const { ctx, includedRegistries } = makeHost()
  apply(ctx, tempConfig())
  const reg = includedRegistries[0]
  const on = { id: 'a', session: { events: [cmdRun('')] } }
  const off = { id: 'b', session: { events: [cmdRun(''), cmdRun('off')] } }
  assert.ok(reg.getAll(on).length >= 20)
  assert.deepEqual(reg.getAll(off), [])
})

test('可见性：「快速」不点亮工具（省缓存）', () => {
  const { ctx, includedRegistries } = makeHost()
  apply(ctx, tempConfig())
  const reg = includedRegistries[0]
  assert.deepEqual(reg.getAll({ id: 'q', session: { events: [cmdRun('快速 a.json')] } }), [])
})

test('可见性：拿不到 agent / 坏会话时返回空（不抛）', () => {
  const { ctx, includedRegistries } = makeHost()
  apply(ctx, tempConfig())
  const reg = includedRegistries[0]
  assert.deepEqual(reg.getAll({}), [])
  assert.deepEqual(reg.getAll({ id: 'x' }), [])
})

test('可见性：真实 DSH 会话形态（无 events 数组、只有 snapshotEvents）也能激活', () => {
  const { ctx, includedRegistries } = makeHost()
  apply(ctx, tempConfig())
  const reg = includedRegistries[0]
  const events = [cmdRun('')]
  const agent = {
    id: 'dsh-like',
    session: {
      header: { cwd: 'D:/x' },
      snapshotEvents: () => events,
      get seq() { return events.length },
    },
  }
  assert.ok(reg.getAll(agent).length >= 20, 'snapshotEvents 形态应能读到 /hd 激活')
  events.push(cmdRun('off'))
  assert.deepEqual(reg.getAll(agent), [], '/hd off 后应立即隐藏')
})

test('隔离：项目内会话注册 /hd', () => {
  const { ctx, registeredCommands, listeners } = makeHost()
  const cfg = tempConfig()
  apply(ctx, cfg)
  const sink = []
  for (const cb of listeners.get('agent/created') ?? []) {
    cb({ agent: makeAgent(cfg.projectRoot, sink) })
  }
  assert.ok(sink.some((d) => d.name === 'hd'), '项目内应注册 /hd')
  assert.ok(!sink.some((d) => d.name === 'handian'), '不应再注册 /handian')
  void registeredCommands
})

test('隔离：项目外会话**不注册**命令', () => {
  const { ctx, listeners } = makeHost()
  const cfg = tempConfig()
  apply(ctx, cfg)
  const sink = []
  for (const cb of listeners.get('agent/created') ?? []) {
    cb({ agent: makeAgent(path.join(os.tmpdir(), 'unrelated-project'), sink) })
  }
  assert.equal(sink.length, 0, '项目外的会话不该看到 /hd')
})

test('隔离：空 cwd 不注册（fail-closed）', () => {
  const { ctx, listeners } = makeHost()
  const cfg = tempConfig()
  apply(ctx, cfg)
  const sink = []
  for (const cb of listeners.get('agent/created') ?? []) {
    cb({ agent: makeAgent('', sink) })
  }
  assert.equal(sink.length, 0)
})

test('命令 handler 在项目内注册后可调用', async () => {
  const { ctx, listeners } = makeHost()
  const cfg = tempConfig()
  apply(ctx, cfg)
  const sink = []
  for (const cb of listeners.get('agent/created') ?? []) {
    cb({ agent: makeAgent(cfg.projectRoot, sink) })
  }
  const cmd = sink.find((d) => d.name === 'hd')
  const r = await cmd.handler({ agent: {}, rawInput: 'status' })
  assert.equal(r.kind, 'success')
  assert.match(r.text, /汉典/)
})

test('resetActivationCache 可重复调用', () => {
  resetActivationCache()
  resetActivationCache()
})
