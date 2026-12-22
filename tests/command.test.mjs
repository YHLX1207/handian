/**
 * command 单元测试（2026-12-16 重写）。
 *
 * 语义变了：`/hd <路径>` 让当前会话 agent 进入汉典工作模式。
 * 测试要守住：
 *   · 路径解析成范围（活种由路径决定）；
 *   · 工作消息含范围与关键约束；
 *   · off / status / help / 快速 四个控制词；
 *   · 快速不调模型；路径不存在报错；
 *   · 命令可注册到 agent 作用域（隔离）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  helpText, cleanPath, parseCommandInput, buildUserMessage,
  buildWorkMessage, registerHandianCommand,
} from '../lib/host/command.js'

test('帮助文本指向 /hd 并给出示例', () => {
  const h = helpText()
  assert.match(h, /\/hd <路径>/)
  assert.match(h, /快速/)
  assert.match(h, /off/)
  assert.match(h, /未唤醒时/)
})

test('cleanPath 去掉引号与空白', () => {
  assert.equal(cleanPath('"待汉化/a.json"'), '待汉化/a.json')
  assert.equal(cleanPath("'x.json'"), 'x.json')
  assert.equal(cleanPath('  x.json  '), 'x.json')
})

test('空输入 → help（不激活）', () => {
  assert.equal(parseCommandInput('').kind, 'help')
  assert.equal(parseCommandInput('   ').kind, 'help')
})

test('off / status / help 三个控制词', () => {
  assert.equal(parseCommandInput('off').kind, 'off')
  assert.equal(parseCommandInput(' OFF ').kind, 'off')
  assert.equal(parseCommandInput('status').kind, 'status')
  assert.equal(parseCommandInput('help').kind, 'help')
  assert.equal(parseCommandInput('?').kind, 'help')
})

test('路径 → task + 范围', () => {
  const base = path.resolve('P')
  const r = parseCommandInput('待汉化/3830500541.json', base)
  assert.equal(r.kind, 'task')
  assert.equal(r.scope.target, path.join(base, '待汉化/3830500541.json'))
  assert.equal(r.scope.kind, 'translate')
})

test('绝对路径也接受', () => {
  const abs = path.resolve('/tmp/xx/待汉化/a.json')
  const r = parseCommandInput(abs, 'P')
  assert.equal(r.kind, 'task')
  assert.equal(r.scope.target, abs)
  assert.equal(r.scope.kind, 'translate')
})

test('带引号的绝对路径（含空格）也能解析', () => {
  const abs = path.resolve('/tmp/My Project/待汉化/a b.json')
  const r = parseCommandInput(`"${abs}" 看术语`, 'P')
  assert.equal(r.kind, 'task')
  assert.equal(r.scope.target, abs)
  assert.equal(r.scope.note, '看术语')
})

test('~ 展开', () => {
  const r = parseCommandInput('~/x.json', 'P')
  assert.equal(r.kind, 'task')
  assert.equal(r.scope.target, path.join(os.homedir(), 'x.json'))
})

test('相对路径优先相对 projectRoot；找不到再试 cwd', () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cwd-'))
  fs.writeFileSync(path.join(cwd, 'only-in-cwd.json'), '{}', 'utf8')
  try {
    const r = parseCommandInput('only-in-cwd.json', 'P', cwd)
    assert.equal(r.kind, 'task')
    assert.equal(r.scope.target, path.join(cwd, 'only-in-cwd.json'))
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true })
  }
})

test('带空格的未加引号路径：按存在的路径切分', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-space-'))
  const dir = path.join(base, 'My Project')
  fs.mkdirSync(path.join(dir, '待汉化'), { recursive: true })
  const file = path.join(dir, '待汉化', 'a b.json')
  fs.writeFileSync(file, '{}', 'utf8')
  try {
    const r = parseCommandInput(`${file} 重点看术语`, base)
    assert.equal(r.kind, 'task')
    assert.equal(r.scope.target, file)
    assert.equal(r.scope.note, '重点看术语')
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('路径带说明：说明原样保留', () => {
  const r = parseCommandInput('待汉化/a.json 重点看术语', 'P')
  assert.equal(r.scope.note, '重点看术语')
})

test('成果路径 → proofread；目录 → batch', () => {
  assert.equal(parseCommandInput('待审查/a.json', 'P').scope.kind, 'proofread')
  assert.equal(parseCommandInput('待审查', 'P').scope.kind, 'batch')
})

test('待校正：旧翻译回流，与待汉化同流程', () => {
  assert.equal(parseCommandInput('待校正/a.json', 'P').scope.kind, 'translate')
  assert.equal(parseCommandInput('待校正', 'P').scope.kind, 'batch')
})

test('待处理：统一入口，新译/回流都按翻译处理', () => {
  assert.equal(parseCommandInput('待处理/新译/a.json', 'P').scope.kind, 'translate')
  assert.equal(parseCommandInput('待处理/回流/a.json', 'P').scope.kind, 'translate')
  assert.equal(parseCommandInput('待处理', 'P').scope.kind, 'batch')
})

test('维护 → maintain', () => {
  const r = parseCommandInput('维护', 'P')
  assert.equal(r.kind, 'task')
  assert.equal(r.scope.kind, 'maintain')
})

test('自然语言（不是路径）→ task，无范围', () => {
  const r = parseCommandInput('把 3830500541 按规范翻了，术语统一', 'P')
  assert.equal(r.kind, 'task')
  assert.equal(r.scope, undefined)
  assert.match(r.text, /术语统一/)
})

test('task 不做参数解析（不把 --xxx 当开关）', () => {
  const r = parseCommandInput('待汉化/a.json --重点看直译腔', 'P')
  assert.equal(r.kind, 'task')
  assert.equal(r.scope.note, '--重点看直译腔')
})

test('快速模式：解析文件与写入', () => {
  assert.deepEqual(parseCommandInput('快速 待汉化/a.json'), {
    kind: 'quick', file: '待汉化/a.json', write: false,
  })
  const w = parseCommandInput('快速 待汉化/a.json 写入')
  assert.equal(w.kind, 'quick')
  assert.equal(w.write, true)
})

test('快速模式：缺文件时报错', () => {
  const r = parseCommandInput('快速')
  assert.equal(r.kind, 'quick')
  assert.ok(r.error)
})

test('快速的中英文同义词都认', () => {
  for (const w of ['快', 'quick', 'auto']) {
    assert.equal(parseCommandInput(`${w} a.json`).kind, 'quick', `${w} 应进快速模式`)
  }
})

test('buildUserMessage 形状符合 createUserMessage', () => {
  const m = buildUserMessage('你好')
  assert.equal(m.role, 'user')
  assert.equal(typeof m.id, 'string')
  assert.deepEqual(m.content, [{ type: 'text', text: '你好' }])
  assert.deepEqual(m.source, { kind: 'user' })
  assert.notEqual(buildUserMessage('a').id, buildUserMessage('b').id)
})

test('工作消息含范围、活种与关键约束', () => {
  const p = { kbRoot: 'K', projectRoot: 'P' }
  const t = buildWorkMessage(
    { target: 'P/待汉化/a.json', kind: 'translate' }, '', p)
  assert.match(t, /汉典工作模式/)
  assert.match(t, /待汉化\/a\.json/)
  assert.match(t, /翻译/)
  assert.match(t, /hd_prep/)
  assert.match(t, /待审查/)
  assert.match(t, /已上传/)
})

test('工作消息对自然语言任务保留原文', () => {
  const p = { kbRoot: 'K', projectRoot: 'P' }
  const t = buildWorkMessage(undefined, '把 a.json 翻了', p)
  assert.match(t, /把 a\.json 翻了/)
})

test('多个路径 → 有序任务队列（不是说明）', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-queue-'))
  const dir = path.join(base, '待汉化')
  fs.mkdirSync(dir, { recursive: true })
  const a = path.join(dir, 'a.json')
  const b = path.join(dir, 'b.json')
  const c = path.join(dir, 'c.json')
  for (const f of [a, b, c]) fs.writeFileSync(f, '{}', 'utf8')
  try {
    const r = parseCommandInput(`"${a}" "${b}" "${c}"`, base)
    assert.equal(r.kind, 'task')
    assert.equal(r.scope.kind, 'queue')
    assert.deepEqual(r.scope.targets, [a, b, c])
    assert.equal(r.scope.note, undefined)
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('多路径之后仍保留说明', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-queue-note-'))
  const dir = path.join(base, '待汉化')
  fs.mkdirSync(dir, { recursive: true })
  const a = path.join(dir, 'a.json')
  const b = path.join(dir, 'b.json')
  for (const f of [a, b]) fs.writeFileSync(f, '{}', 'utf8')
  try {
    const r = parseCommandInput(`待汉化/a.json 待汉化/b.json 重点看术语`, base)
    assert.equal(r.scope.kind, 'queue')
    assert.deepEqual(r.scope.targets, [a, b])
    assert.equal(r.scope.note, '重点看术语')
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('批量工作消息：编号任务 + 严格一次一个 + 门禁', () => {
  const p = { kbRoot: 'K', projectRoot: 'P' }
  const t = buildWorkMessage({
    target: 'P/待汉化/a.json',
    kind: 'queue',
    targets: ['P/待汉化/a.json', 'P/待审查/b.json'],
  }, '', p)
  assert.match(t, /任务列表/)
  assert.match(t, /1\. \[翻译\] P\/待汉化\/a\.json/)
  assert.match(t, /2\. \[校对\/润色\] P\/待审查\/b\.json/)
  assert.match(t, /一次只处理一个/)
  assert.match(t, /不要并行/)
  assert.match(t, /check\.py/)
})

test('handler：目录展开成任务队列并 steer 完整列表', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-handler-queue-'))
  const dir = path.join(base, '待审查')
  fs.mkdirSync(dir, { recursive: true })
  for (const n of ['b.json', 'a.json']) fs.writeFileSync(path.join(dir, n), '{}', 'utf8')
  try {
    const { ctx, registered } = makeCtx()
    registerHandianCommand(ctx, { paths: () => ({ kbRoot: 'K', projectRoot: base }) })
    const steered = []
    const r = await registered[0].handler({
      agent: { steer: (m) => steered.push(m) },
      rawInput: '待审查',
    })
    assert.equal(r.kind, 'success')
    assert.match(r.text, /任务列表：2 个文件/)
    const text = steered[0].content[0].text
    assert.match(text, /任务列表/)
    const aAt = text.indexOf(path.join(dir, 'a.json'))
    const bAt = text.indexOf(path.join(dir, 'b.json'))
    assert.ok(aAt > 0 && bAt > aAt, '应按文件名排序')
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

test('handler：待处理展开为 新译 → 回流 的顺序队列', async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-pending-'))
  fs.mkdirSync(path.join(base, '待处理', '新译'), { recursive: true })
  fs.mkdirSync(path.join(base, '待处理', '回流'), { recursive: true })
  fs.writeFileSync(path.join(base, '待处理', '新译', 'new.json'), '{}', 'utf8')
  fs.writeFileSync(path.join(base, '待处理', '回流', 'old.json'), '{}', 'utf8')
  try {
    const { ctx, registered } = makeCtx()
    registerHandianCommand(ctx, { paths: () => ({ kbRoot: 'K', projectRoot: base }) })
    const steered = []
    const r = await registered[0].handler({
      agent: { steer: (m) => steered.push(m) },
      rawInput: '待处理',
    })
    assert.equal(r.kind, 'success')
    assert.match(r.text, /任务列表：2 个文件/)
    const text = steered[0].content[0].text
    const newAt = text.indexOf(path.join('待处理', '新译', 'new.json'))
    const oldAt = text.indexOf(path.join('待处理', '回流', 'old.json'))
    assert.ok(newAt > 0 && oldAt > newAt, '应先新译后回流')
  } finally {
    fs.rmSync(base, { recursive: true, force: true })
  }
})

/** 造一个能捕获注册的假 ctx。 */
function makeCtx() {
  const registered = []
  const ctx = {
    inject: (names, cb) => {
      assert.deepEqual(names, ['commands'])
      cb({ commands: { register: (def) => { registered.push(def); return () => {} } } })
    },
  }
  return { ctx, registered }
}

const paths = { kbRoot: 'K', projectRoot: 'P' }

test('只注册 /hd（不注册 /handian）', () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  assert.deepEqual(registered.map((d) => d.name), ['hd'])
  for (const d of registered) {
    assert.ok(d.description)
    assert.ok(d.input.hint)
  }
})

test('没有 commands 注入时不抛', () => {
  assert.doesNotThrow(() => registerHandianCommand({}, { paths: () => paths }))
  assert.doesNotThrow(() => registerHandianCommand({ inject: () => {} }, { paths: () => paths }))
})

test('handler：空输入给帮助', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const r = await registered[0].handler({ agent: {}, rawInput: '' })
  assert.equal(r.kind, 'success')
  assert.match(r.text, /\/hd/)
})

test('handler：off 明确关闭', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const r = await registered[0].handler({ agent: {}, rawInput: 'off' })
  assert.match(r.text, /已关闭/)
})

test('handler：status 读状态', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const r = await registered[0].handler({
    agent: { id: 's1', session: { events: [] } },
    rawInput: 'status',
  })
  assert.match(r.text, /未唤醒/)
})

test('handler：自然语言任务 → steer 一条消息', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const steered = []
  const r = await registered[0].handler({
    agent: { steer: (m) => steered.push(m) },
    rawInput: '把 待汉化/a.json 按规范翻译',
  })
  assert.equal(r.kind, 'success')
  assert.equal(steered.length, 1)
  const text = steered[0].content[0].text
  assert.match(text, /把 待汉化\/a\.json 按规范翻译/)
})

test('handler：路径不存在 → error（不猜）', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const r = await registered[0].handler({ agent: {}, rawInput: '待汉化/不存在的文件.json' })
  assert.equal(r.kind, 'error')
  assert.match(r.text, /路径不存在/)
})

test('handler：没有 steer 时退回提示，不报错', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const r = await registered[0].handler({ agent: {}, rawInput: '翻译 a.json' })
  assert.equal(r.kind, 'success')
  assert.match(r.text, /直接发给我/)
})

test('handler：快速模式文件不存在 → error（不崩）', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, { paths: () => paths })
  const r = await registered[0].handler({ agent: {}, rawInput: '快速 不存在的.json' })
  assert.equal(r.kind, 'error')
})

test('handler 异常被包成 error（不抛）', async () => {
  const { ctx, registered } = makeCtx()
  registerHandianCommand(ctx, {
    paths: () => { throw new Error('路径炸了') },
  })
  const r = await registered[0].handler({ agent: {}, rawInput: 'off' })
  assert.equal(r.kind, 'error')
  assert.match(r.text, /路径炸了/)
})
