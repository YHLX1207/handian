/**
 * command 重复注册测试（2026-12-16）。
 *
 * 背景：/hd 挂在 agent.ctx 上；DSH 的规则是「插件卸载不会清理 agent 作用域注册」。
 * 插件 HMR 重载后，旧一代处理器还在，同名再注册会抛 "already registered"。
 * 修法：registerHandianCommand 每次先注销该 ctx 上的旧注册。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHandianCommand } from '../lib/host/command.js'

const paths = { kbRoot: 'K', projectRoot: 'P' }

/** 模拟 dsh-commands：同名重复注册会抛错。 */
function makeStrictCtx() {
  const live = new Map()
  const ctx = {
    inject: (_names, cb) => {
      cb({
        commands: {
          register: (def) => {
            if (live.has(def.name)) throw new Error(`command "${def.name}" is already registered in this scope`)
            live.set(def.name, def)
            return () => { if (live.get(def.name) === def) live.delete(def.name) }
          },
        },
      })
    },
  }
  return { ctx, live }
}

test('重复注册同一 ctx 不会抛 already registered', () => {
  const { ctx, live } = makeStrictCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  assert.ok(live.has('hd'))
  // 模拟插件重载：同一个 agent.ctx 上再注册一次
  assert.doesNotThrow(() => registerHandianCommand(ctx, { paths: () => paths }))
  assert.equal(live.size, 2, '应仍是 hd + handian 两个')
})

test('重注册后处理器是新一代（旧处理器被替换）', async () => {
  const { ctx, live } = makeStrictCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const first = live.get('hd')
  registerHandianCommand(ctx, { paths: () => paths })
  const second = live.get('hd')
  assert.notEqual(first, second, '应替换成新处理器')
  // 新处理器可正常调用
  const r = await second.handler({ agent: {}, rawInput: 'off' })
  assert.equal(r.kind, 'success')
})

test('注销函数被保存，供下一次重注册清理', () => {
  const { ctx } = makeStrictCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const saved = ctx[Symbol.for('handian.command.dispose')]
  assert.ok(Array.isArray(saved) && saved.length >= 2, '应记下两个名字的注销函数')
})
