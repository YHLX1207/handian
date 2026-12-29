/**
 * 面板 P0 UI 回归（2026-12-27）：
 *   过期文案修正、单篇导出、按磁盘 .md 导入、备份清理、增量指纹重置。
 *
 * 用迷你 React 真实渲染面板，点按钮、看 fetch 调用与渲染结果。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientSource } from './_helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const CLIENT = path.join(ROOT, 'lib', 'client', 'client.js')

function createMiniReact() {
  const inst = { states: [], cursor: 0, dirty: false, effects: [], renders: 0 }
  const h = (type, props, ...children) => {
    const node = {
      type,
      props: props ?? {},
      children: children.flat(Infinity).filter((c) => c !== null && c !== undefined),
    }
    if (typeof type === 'function') return type(node.props)
    return node
  }
  const React = {
    createElement: h,
    useState(init) {
      const i = inst.cursor++
      if (!(i in inst.states)) inst.states[i] = init
      const set = (v) => {
        inst.states[i] = typeof v === 'function' ? v(inst.states[i]) : v
        inst.dirty = true
      }
      return [inst.states[i], set]
    },
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    useEffect(fn) { inst.effects.push(fn) },
  }
  function render(Component) {
    inst.renders = 0
    let tree
    for (let round = 0; round < 16; round++) {
      inst.cursor = 0
      inst.dirty = false
      inst.effects = []
      tree = Component()
      inst.renders++
      for (const fn of inst.effects) { try { fn() } catch { /* 自兜 */ } }
      if (!inst.dirty) return tree
    }
    return tree
  }
  return { h, React, render, inst }
}

function collect(node, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) { for (const c of node) collect(c, acc); return acc }
  acc.push(node)
  for (const c of node.children ?? []) collect(c, acc)
  return acc
}
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children ?? []).map(textOf).join('')
  return ''
}
function findButton(tree, label) {
  return collect(tree).find((n) => n.type === 'button' && textOf(n).includes(label))
}
function click(tree, label) {
  const btn = findButton(tree, label)
  assert.ok(btn, `找不到按钮：${label}`)
  btn.props.onClick()
  return btn
}

// ── fetch 替身：按 URL 分发；记录每次调用 ───────────────────────────
const calls = []
const fakeFetch = async (url, init) => {
  init = init || {}
  calls.push({ url, init })
  const u = new URL(url, 'http://x')
  const q = Object.fromEntries(u.searchParams.entries())
  const body = init?.body ? JSON.parse(init.body) : {}
  const ok = (data) => ({ ok: true, status: 200, json: async () => data })
  const p = u.pathname
  if (p === '/handian/api/list') return ok({ ok: true, groups: [] })
  if (p === '/handian/api/search') return ok({ ok: true, results: [] })
  if (p === '/handian/api/stats') return ok({ ok: true, docs: 1, bodyBytes: 100, byKind: {}, kbRoot: '/kb', dbPath: '/kb/.hd/db' })
  if (p === '/handian/api/doc') return ok({ ok: true, slug: 'x', title: 'X', kind: 'issue', status: 'approved', body: '正文' })
  if (p === '/handian/api/export') {
    if (q.slug) return ok({ ok: true, slug: q.slug, format: 'markdown', text: '# 单篇' })
    return ok({ ok: true, format: 'markdown', count: 1, text: '# 全库' })
  }
  if (p === '/handian/api/import') {
    if (body.mode === 'files') {
      return ok({ ok: true, mode: 'files', dryRun: body.dryRun !== false, created: [], skipped: [], errors: [], total: 3, note: 'n' })
    }
    return ok({ ok: true, dryRun: body.dryRun !== false, created: ['a'], skipped: [], errors: [] })
  }
  if (p === '/handian/api/backups') {
    if (body.action === 'prune') return ok({ ok: true, backups: [] })
    return ok({ ok: true, backups: [] })
  }
  if (p === '/handian/api/incremental') return ok({ ok: true, status: {}, new: 0, known: 0, vanished: [], created: [], dryRun: true })
  if (p === '/handian/api/settings') return ok({ ok: true, items: [], settings: [] })
  if (p === '/handian/api/storage') return ok({ ok: true })
  if (p === '/handian/api/kbs') return ok({ ok: true, kbs: [], stats: {} })
  if (p === '/handian/api/rules') return ok({ ok: true, rows: [] })
  if (p === '/handian/api/modscan') return ok({ ok: true, totals: {}, byFile: [] })
  if (p === '/handian/api/review') return ok({ ok: true, counts: {}, proposals: [] })
  if (p === '/handian/api/scan') return ok({ ok: true, findings: [] })
  return ok({ ok: true })
}

globalThis.fetch = fakeFetch
globalThis.window = { __ModuleLoader__: { load() {} } }
globalThis.document = {
  getElementById: () => null,
  createElement: () => ({ click() {}, set href(v) {}, set download(v) {} }),
}
globalThis.URL.createObjectURL = () => 'blob:x'
globalThis.URL.revokeObjectURL = () => {}

let captured = null
globalThis.window = { __ModuleLoader__: { load(s) { captured = s } } }
await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now())
const client = captured.factory((name) => {
  if (name === 'react') return createMiniReact().React
  throw new Error('未知模块 ' + name)
})
const fake = createMiniReact()
const captured2 = { spec: null }
globalThis.window = { __ModuleLoader__: { load(s) { captured2.spec = s } } }
await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now())
const realClient = captured2.spec.factory((name) => {
  if (name === 'react') return fake.React
  throw new Error('未知模块 ' + name)
})

function mount() {
  fake.inst.states.length = 0
  const P = realClient.__test.makePanel(true)
  return { render: () => fake.render(P), inst: fake.inst }
}

test('过期文案：面板不再提「任务」；新建来源占位符是 待处理/新译', () => {
  const src = clientSource()
  assert.doesNotMatch(src, /索引\/版本\/备份\/审核\/任务/)
  assert.doesNotMatch(src, /索引\/审核\/版本\/任务/)
  assert.doesNotMatch(src, /统计（含任务）/)
  assert.match(src, /待处理\/新译\/3807750510\.json/)
  assert.match(src, /21 条规则/)
  assert.doesNotMatch(src, /数据一次拿全（49 篇）/)
})

test('设置页：有「清理旧备份（保留 5 份）」按钮，点击发 prune', async () => {
  const p = mount()
  let tree = p.render()
  click(tree, '设置')
  tree = p.render()
  const btn = findButton(tree, '清理旧备份')
  assert.ok(btn, '应有清理旧备份按钮')
  calls.length = 0
  btn.props.onClick()            // 打开确认条
  tree = p.render()
  click(tree, '确定')
  tree = p.render()
  await new Promise((r) => setTimeout(r, 60))
  const hit = calls.find((c) => {
    if (c.url !== '/handian/api/backups' || !c.init?.body) return false
    try { return JSON.parse(c.init.body).action === 'prune' } catch { return false }
  })
  assert.ok(hit, '应 POST /api/backups {action:prune}')
  assert.equal(JSON.parse(hit.init.body).keep, 5)
})

test('体检 → 增量：有「重置指纹」按钮，点击发 reset', async () => {
  const p = mount()
  let tree = p.render()
  click(tree, '体检')
  tree = p.render()
  await new Promise((r) => setTimeout(r, 40))
  tree = p.render()
  click(tree, '增量')
  tree = p.render()
  await new Promise((r) => setTimeout(r, 40))
  tree = p.render()
  const btn = findButton(tree, '重置指纹')
  assert.ok(btn, '应有重置指纹按钮')
  calls.length = 0
  btn.props.onClick()
  tree = p.render()
  click(tree, '确定')
  tree = p.render()
  await new Promise((r) => setTimeout(r, 30))
  const hit = calls.find((c) => c.url === '/handian/api/incremental' && JSON.parse(c.init.body).reset === true)
  assert.ok(hit, '应 POST /api/incremental {reset:true}')
})

test('导入导出：有「按磁盘导入」与单篇导出输入框', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '设置')
  tree = p.render()
  click(tree, '导入导出')
  tree = p.render()
  assert.ok(findButton(tree, '按磁盘导入'), '应有按磁盘导入按钮')
  const input = collect(tree).find((n) => n.type === 'input' && n.props.name === 'exportSlug')
  assert.ok(input, '应有单篇 slug 输入框')
  const btn = findButton(tree, '导出这篇')
  assert.ok(btn, '应有导出这篇按钮')
  calls.length = 0
  input.props.onChange({ target: { value: 'my-slug' } })
  tree = p.render()
  findButton(tree, '导出这篇').props.onClick()
  return new Promise((resolve) => setTimeout(() => {
    const hit = calls.find((c) => c.url.includes('/handian/api/export') && c.url.includes('slug=my-slug'))
    assert.ok(hit, '应 GET /api/export?slug=my-slug')
    resolve()
  }, 30))
})
