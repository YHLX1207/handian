/**
 * wiring —— 插件接线测试（2026-12-11 改为隔离版）。
 *
 * 守两件事：
 *   ① 每个工具都带 `when`（漏一个就是全局污染）；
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
  const registeredCommands = []
  const logs = []
  const listeners = new Map()

  const toolsService = {
    register: (def, options) => { registeredTools.push({ def, options }); return () => {} },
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
  return { ctx, registeredTools, registeredCommands, logs, listeners }
}

function tempConfig() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-wiring-'))
  const kb = path.join(root, 'kb')
  const proj = path.join(root, 'proj')
  fs.mkdirSync(path.join(kb, '99_体检'), { recursive: true })
  fs.mkdirSync(path.join(proj, '汉化成果'), { recursive: true })
  fs.mkdirSync(path.join(proj, '原始文件'), { recursive: true })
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

test('apply() 注册了工具，且**每一个**都带 when', () => {
  const { ctx, registeredTools } = makeHost()
  apply(ctx, tempConfig())
  assert.ok(registeredTools.length >= 20, `工具数偏少：${registeredTools.length}`)
  const missing = registeredTools.filter((t) => typeof t.options?.when !== 'function')
  assert.equal(missing.length, 0,
    `这些工具没带 when：${missing.map((t) => t.def.name).join(',')}`)
})

test('when：未唤醒会话 → false', () => {
  const { ctx, registeredTools } = makeHost()
  apply(ctx, tempConfig())
  assert.equal(registeredTools[0].options.when({ agent: { id: 's1', session: { events: [] } } }), false)
})

test('when：/hd 之后 → true；/hd off 后 → false', () => {
  const { ctx, registeredTools } = makeHost()
  apply(ctx, tempConfig())
  const when = registeredTools[0].options.when
  assert.equal(when({ agent: { id: 'a', session: { events: [cmdRun('')] } } }), true)
  assert.equal(when({ agent: { id: 'b', session: { events: [cmdRun(''), cmdRun('off')] } } }), false)
})

test('when：「快速」不点亮工具（省缓存）', () => {
  const { ctx, registeredTools } = makeHost()
  apply(ctx, tempConfig())
  const when = registeredTools[0].options.when
  assert.equal(when({ agent: { id: 'q', session: { events: [cmdRun('快速 a.json')] } } }), false)
})

test('when：拿不到 agent 时 false（不抛）', () => {
  const { ctx, registeredTools } = makeHost()
  apply(ctx, tempConfig())
  assert.equal(registeredTools[0].options.when({}), false)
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