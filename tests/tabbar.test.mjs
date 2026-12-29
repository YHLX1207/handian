/**
 * 标签栏（TabBar）回归：语义、roving tabIndex、方向键切换。
 *
 * 面板跑在浏览器里，但 TabBar 是**纯函数**：给它 tabs/active/onSelect 就能渲染，
 * 不需要模拟 React 的 hook 生命周期。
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

function fakeReact() {
  const h = (type, props, ...children) => ({
    type,
    props: props ?? {},
    children: children.flat(Infinity).filter((c) => c !== null && c !== undefined),
  })
  return {
    createElement: h,
    useState: (v) => [v, () => {}],
    useCallback: (f) => f,
    useEffect: () => {},
    useMemo: (f) => f(),
  }
}

async function loadModule() {
  let captured = null
  globalThis.window = { __ModuleLoader__: { load: (s) => { captured = s } } }
  await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now())
  assert.ok(captured, 'client.js 应调用 __ModuleLoader__.load')
  return captured.factory(() => fakeReact())
}

test('TabBar：role=tablist / tab，aria-selected 与 roving tabIndex 正确', async () => {
  const mod = await loadModule()
  const calls = []
  const node = mod.__test.TabBar({
    tabs: [{ id: 'kb', label: '知识' }, { id: 'review', label: '审查' }],
    active: 'kb',
    onSelect: (id) => calls.push(id),
    S: { tabBar: {}, tab: {}, tabOn: {} },
  })
  assert.equal(node.props.role, 'tablist')
  assert.equal(node.children.length, 2)
  const [a, b] = node.children
  assert.equal(a.props.role, 'tab')
  assert.equal(a.props['aria-selected'], true)
  assert.equal(a.props.tabIndex, 0)
  assert.equal(b.props['aria-selected'], false)
  assert.equal(b.props.tabIndex, -1)
  assert.equal(a.props.id, 'hd-tab-kb')
  assert.equal(a.props['aria-controls'], 'hd-tabpanel')
})

test('TabBar：方向键 / Home / End 切换，并阻止默认滚动', async () => {
  const mod = await loadModule()
  const calls = []
  const prevent = []
  const node = mod.__test.TabBar({
    tabs: [{ id: 'kb', label: '知识' }, { id: 'review', label: '审查' }, { id: 'scan', label: '体检' }],
    active: 'kb',
    onSelect: (id) => calls.push(id),
    S: { tabBar: {}, tab: {}, tabOn: {} },
  })
  const key = (k) => node.props.onKeyDown({
    key: k,
    preventDefault: () => prevent.push(k),
    currentTarget: { querySelector: () => null },
  })
  key('ArrowRight')
  key('ArrowLeft')
  key('End')
  key('Home')
  assert.deepEqual(calls, ['review', 'scan', 'scan', 'kb'])
  assert.deepEqual(prevent, ['ArrowRight', 'ArrowLeft', 'End', 'Home'])
})

test('TabBar：非导航键不拦截', async () => {
  const mod = await loadModule()
  const calls = []
  const node = mod.__test.TabBar({
    tabs: [{ id: 'kb', label: '知识' }],
    active: 'kb',
    onSelect: (id) => calls.push(id),
    S: { tabBar: {}, tab: {}, tabOn: {} },
  })
  let prevented = false
  node.props.onKeyDown({ key: 'Enter', preventDefault: () => { prevented = true }, currentTarget: {} })
  assert.equal(prevented, false)
  assert.deepEqual(calls, [])
})

test('源码：标签元数据只有 TAB_LIST 一处，TabBar 使用 role/aria', () => {
  const src = clientSource()
  assert.match(src, /const TAB_LIST: TabMeta\[\] = \[/)
  assert.match(src, /const TAB_META: Record<string, TabMeta>/)
  assert.match(src, /role: 'tablist'/)
  assert.match(src, /role: 'tab'/)
  assert.match(src, /'aria-selected'/)
  assert.match(src, /'aria-controls'/)
  assert.match(src, /const TAB_ICONS: Record<string, string\[\]> = \{/)
  assert.match(src, /hd-tabbtn/)
  assert.match(src, /hd-tabbar-compact/)
  assert.match(src, /hd-tab-sep/)
})
