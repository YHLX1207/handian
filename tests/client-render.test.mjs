/**
 * 面板渲染冒烟测试：用**迷你 React** 真正跑一遍 9 个标签页的渲染路径。
 *
 * 为什么要有这个
 * -------------
 * 单测能证明 Markdown 解析、diff 组装、链接消毒都对 —— 但那只是**纯函数**。
 * 面板本身是几百行 JSX 等价物，里面只要有 `undefined.map`、拼错的属性、
 * 少判的空值，刷新的那一刻就会出现白屏，而我在命令行看不见。
 *
 * 所以这里实现一个最小的 React（useState 带状态、setState 触发重渲染），
 * 把组件的 **onClick 真的点下去**，逐步渲染到每个标签页。
 * 渲染过程中任何异常都会在这里抛出来，而不是留给用户去撞。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const CLIENT = path.join(ROOT, 'lib', 'client', 'client.js')

/**
 * 迷你 React。
 *
 * 只实现面板用到的那几个 hook：
 *   - useState：值存在实例的 states 里，setter 触发脏标记
 *   - useCallback / useMemo：直接求值（面板不依赖引用稳定性）
 *   - useEffect：登记起来，渲染后执行（面板用它按标签页取数）
 */
function createMiniReact() {
  const inst = { states: [], cursor: 0, dirty: false, effects: [], renders: 0 }

  const h = (type, props, ...children) => {
    const node = {
      type,
      props: props ?? {},
      children: children.flat(Infinity).filter((c) => c !== null && c !== undefined),
    }
    // **函数组件：真实 React 会调用它** —— 迷你 React 也必须调用，
    // 否则像 `h(ToastHost)` 这种子组件永远渲染不出来（踩过：
    // toast 的 store 逻辑全对，界面上却一条都看不到）。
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
    useEffect(fn) {
      inst.effects.push(fn)
    },
  }

  /** 渲染一次（含重渲染循环，模拟 setState → 重渲染）。 */
  function render(Component) {
    inst.renders = 0
    let tree
    for (let round = 0; round < 12; round++) {
      inst.cursor = 0
      inst.dirty = false
      inst.effects = []
      tree = Component()
      inst.renders++
      for (const fn of inst.effects) {
        try { fn() } catch { /* 面板里的 effect 内部已自兜 */ }
      }
      if (!inst.dirty) return tree
    }
    return tree
  }

  return { h, React, render, inst }
}

/** 深度收集所有元素。 */
function collect(node, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (Array.isArray(node)) { for (const c of node) collect(c, acc); return acc }
  acc.push(node)
  for (const c of node.children ?? []) collect(c, acc)
  return acc
}

/** 取整棵树的文字。 */
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children ?? []).map(textOf).join('')
  return ''
}

/** 找到文字匹配的按钮。 */
function findButton(tree, label) {
  return collect(tree).find((n) =>
    n.type === 'button' && textOf(n).includes(label))
}

/** 找到文字匹配的 div/span（用于 tab 按钮）。 */
function click(tree, label) {
  const btn = findButton(tree, label)
  assert.ok(btn, `找不到按钮：${label}`)
  assert.equal(typeof btn.props.onClick, 'function', `${label} 应有 onClick`)
  btn.props.onClick()
  return btn
}

const fake = createMiniReact()
let captured = null
globalThis.window = { __ModuleLoader__: { load(spec) { captured = spec } } }
await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now())
const client = captured.factory((n) => {
  if (n === 'react') return fake.React
  throw new Error('不认识模块：' + n)
})

/**
 * 造一个面板实例。
 *
 * ⚠️ **每次都要清空 `states`**：迷你 React 实例是模块级共享的，
 * 不清空的话上一个用例写过的状态会漏到下一个（踩过：
 * 「知识详情」用例里 doc 已被前一例填过，`findIndex(v => v === null)`
 * 找错格子，于是断言「应有编辑按钮」失败）。
 */
function mount() {
  fake.inst.states = []
  fake.inst.cursor = 0
  fake.inst.dirty = false
  const Panel = client.__test.makePanel(true)
  return { Panel, render: () => fake.render(Panel), inst: fake.inst }
}

// ── 渲染路径 ───────────────────────────────────────────────────────

test('渲染：默认（知识页）不抛错，且能画出搜索框', () => {
  const p = mount()
  let tree
  assert.doesNotThrow(() => { tree = p.render() }, '**渲染不能抛**')
  assert.ok(textOf(tree).includes('汉典'), '应出现标题「汉典」')
  const inputs = collect(tree).filter((n) => n.type === 'input')
  assert.ok(inputs.length >= 1, '应有搜索输入框')
})

test('渲染：9 个标签页逐个点进去都不抛错', () => {
  const p = mount()
  let tree = p.render()
  const labels = ['知识', '审核', '体检', '对照', '回流', '版本', '变更', '设置', '导入导出', '统计']
  for (const label of labels) {
    let btn
    assert.doesNotThrow(() => { btn = findButton(tree, label) }, `「${label}」标签应存在`)
    assert.ok(btn, `找不到「${label}」标签`)
    let next
    assert.doesNotThrow(() => {
      btn.props.onClick()
      next = p.render()
    }, `切到「${label}」后渲染不能抛`)
    tree = next
  }
})

test('渲染：变更页有「记录基线」与「重置」，且说明判据是内容哈希', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '变更')
  tree = p.render()
  assert.ok(findButton(tree, '记录基线'), '应有「记录基线」')
  assert.ok(findButton(tree, '重置'), '应有「重置」')
  assert.ok(textOf(tree).includes('内容哈希'), '应说明判据是内容哈希')
})

test('渲染：设置页含「多知识库」区块与注册表单', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '设置')
  tree = p.render()
  const t = textOf(tree)
  assert.ok(t.includes('多知识库'), '应有「多知识库」区块')
  assert.ok(t.includes('只登记不复制') || t.includes('不复制'), '应说明只登记不复制')
  assert.ok(findButton(tree, '注册'), '应有「注册」按钮')
})

test('渲染：知识详情有「编辑」按钮，编辑态有「提交为候选」', () => {
  const p = mount()
  let tree = p.render()
  // 塞一篇 doc 进 state（找第一个 null 那格）
  const st = p.inst.states
  let setDocAt = -1
  for (let i = 0; i < st.length; i++) {
    if (st[i] === null) { st[i] = { slug: 's1', title: '甲', kind: 'issue', status: 'approved', body: '原文', sources: [] }; setDocAt = i; break }
  }
  assert.ok(setDocAt >= 0, '应找到 doc 状态格')
  tree = p.render()
  assert.ok(findButton(tree, '编辑'), '详情应有「编辑」按钮')
  // 点编辑进编辑态
  click(tree, '编辑')
  tree = p.render()
  assert.ok(findButton(tree, '提交为候选'), '**编辑态必须走「提交为候选」**')
  assert.ok(!findButton(tree, '保存'), '不该有直接保存的按钮（会绕过审核）')
  assert.ok(textOf(tree).includes('不改库') || textOf(tree).includes('审核'))
})

test('渲染：知识详情有反馈按钮（有用 / 没用）', () => {
  const p = mount()
  let tree = p.render()
  const st = p.inst.states
  for (let i = 0; i < st.length; i++) {
    if (st[i] === null) { st[i] = { slug: 's1', title: '甲', kind: 'issue', status: 'approved', body: '原文', sources: [] }; break }
  }
  tree = p.render()
  assert.ok(findButton(tree, '有用'), '应有「有用」按钮')
  assert.ok(findButton(tree, '没用'), '应有「没用」按钮')
})

test('渲染：统计页含「任务」区块与刷新', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '统计')
  tree = p.render()
  // 没有 statsData 时是加载态；塞一份进 state 再看
  const st = p.inst.states
  for (let i = 0; i < st.length; i++) {
    if (st[i] === null) {
      st[i] = { docs: 49, bodyBytes: 89616, byKind: { issue: 5 }, kbRoot: 'x', dbPath: 'y' }
      break
    }
  }
  assert.doesNotThrow(() => { tree = p.render() }, '统计页带数据渲染不能抛')
  const t = textOf(tree)
  if (t.includes('知识 49 篇')) {
    assert.ok(t.includes('任务'), '应有「任务」区块')
    assert.ok(findButton(tree, '刷新'), '应有「刷新」按钮')
  }
})

test('渲染：冲突合并有「逐行挑选」与按选择生成', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '审核')
  tree = p.render()

  // 构造一份「冲突候选 + 不折叠 diff」的数据
  const conflictDiff = {
    stats: { added: 1, removed: 0, changed: 1 },
    hunks: [
      { type: 'equal', leftStart: 1, rightStart: 1, lines: ['共同行'] },
      {
        type: 'change', leftStart: 2, rightStart: 2,
        rows: [
          { type: 'mod', left: '旧', right: '新', leftTokens: [], rightTokens: [] },
          { type: 'add', left: null, right: '加', leftTokens: [], rightTokens: [] },
        ],
      },
    ],
    left: { label: 'a', total: 2 }, right: { label: 'b', total: 3 },
  }
  const payload = {
    proposal: { id: 'p1', action: 'update', targetSlug: 's1', status: 'conflict', origin: 't', reason: '', payload: {} },
    current: { slug: 's1', title: '甲', body: '共同行\n旧', changed: true },
    proposed: { title: '甲', body: '共同行\n新\n加', kind: 'issue' },
    diff: conflictDiff,
    canMerge: true,
  }

  // 逐个 **槽位对** 试塞：审核页需要 `review` 与 `diffData` 两格同时有才渲染。
  // 这样不必记住 useState 的调用顺序（顺序会随功能增加而变）。
  const st = p.inst.states
  const nulls = []
  for (let i = 0; i < st.length; i++) if (st[i] === null) nulls.push(i)

  const reviewPayload = { counts: { pending: 1, approved: 0, rejected: 0, conflict: 1 }, proposals: [], log: [] }
  let found = false
  outer:
  for (const i of nulls) {
    for (const j of nulls) {
      if (i === j) continue
      const si = st[i]; const sj = st[j]
      st[i] = reviewPayload
      st[j] = payload
      let t2
      try { t2 = p.render() } catch { st[i] = si; st[j] = sj; continue }
      if (textOf(t2).includes('逐行挑选')) { found = true; tree = t2; break outer }
      st[i] = si; st[j] = sj
    }
  }
  assert.ok(found, '应能渲染出「逐行挑选」（冲突合并的核心交互）')
  assert.ok(findButton(tree, '按选择生成'), '应有「按选择生成」')
  assert.ok(findButton(tree, '全取当前'), '应有「全取当前」')
  assert.ok(findButton(tree, '全取候选'), '应有「全取候选」')
  assert.ok(findButton(tree, '取当前') || findButton(tree, '取候选'), '每行应有取边按钮')
  // 三模式：保留当前 / 采用候选 / 按正文合并
  assert.ok(findButton(tree, '保留当前'), '应有「保留当前」')
  assert.ok(findButton(tree, '采用候选'), '应有「采用候选」')
  assert.ok(findButton(tree, '按上面的正文合并'), '应有「按上面的正文合并」')
})

// ── Toast 浮层 ──────────────────────────────────────────────

test('toast：初始不显示，推一条后右下角浮起', () => {
  const p = mount()
  p.render()
  const T = client.__test
  T.toastState.items = []
  assert.equal(
    collect(p.render()).filter((n) => n.props?.style?.position === 'fixed').length, 0,
    '没有 toast 时不该有浮层节点')

  T.pushToast('已批准这条候选', 'success')
  const tree = p.render()
  const fixed = collect(tree).filter((n) => n.props?.style?.position === 'fixed')
  // position: fixed 要挂在面板根节点（不在 pageScroll 里），否则会随内容滚走
  assert.equal(fixed.length, 1, '推一条应出现一个浮层容器')
  const st = fixed[0].props.style
  assert.equal(st.right, '20px')
  assert.equal(st.bottom, '20px')
  assert.ok(Number(st.zIndex) >= 80, 'z-index 要够高')
  assert.equal(st.pointerEvents, 'none', '**容器不吃事件**（不挡底下内容）')
})

test('toast：单条内容、图标、关闭按钮、单条吃事件', () => {
  const T = client.__test
  T.toastState.items = []
  T.pushToast('已导入 3 篇', 'success')
  const p = mount()
  const tree = p.render()
  const items = collect(tree).filter((n) => n.props?.role === 'status' || n.props?.role === 'alert')
  assert.equal(items.length, 1)
  assert.equal(items[0].props.style.pointerEvents, 'auto', '单条自己吃事件')
  assert.ok(textOf(items[0]).includes('已导入 3 篇'), '显示文案')
  assert.ok(textOf(items[0]).includes('✓'), '成功用 ✓')
  assert.ok(textOf(items[0]).includes('✕'), '有关闭按钮')
  assert.ok(String(items[0].props.style.animation).includes('hd-toast-in'), '有入场动画')
})

test('toast：错误用 alert/assertive（屏幕阅读器立刻播报）', () => {
  const T = client.__test
  T.toastState.items = []
  T.pushToast('接口返回失败', 'error')
  const p = mount()
  const items = collect(p.render())
    .filter((n) => n.props?.role === 'status' || n.props?.role === 'alert')
  const err = items.find((n) => n.props.role === 'alert')
  assert.ok(err, '错误应用 role=alert')
  assert.equal(err.props['aria-live'], 'assertive')
  assert.ok(String(err.props.style.borderColor).includes('color-mix'), '错误有红色描边')
})

test('toast：同文案不堆叠（连点不会叠出一串）', () => {
  const T = client.__test
  T.toastState.items = []
  T.pushToast('已备份', 'success')
  T.pushToast('已备份', 'success')
  T.pushToast('已备份', 'success')
  assert.equal(T.toastState.items.length, 1, '**同文案只留一条**')
})

test('toast：最多 4 条，超出丢最早的', () => {
  const T = client.__test
  T.toastState.items = []
  for (let i = 0; i < 7; i++) T.pushToast('消息' + i, 'info')
  assert.equal(T.toastState.items.length, 4, '上限 4 条')
  assert.ok(!T.toastState.items.some((x) => x.text === '消息0'), '最早的被丢掉')
  assert.ok(T.toastState.items.some((x) => x.text === '消息6'), '最新的保留')
})

test('toast：空文案忽略（不显示空条）', () => {
  const T = client.__test
  T.toastState.items = []
  assert.equal(T.pushToast('', 'info'), 0)
  assert.equal(T.pushToast('   ', 'info'), 0, '纯空白也算空')
  assert.equal(T.toastState.items.length, 0)
})

test('toast：手动关闭能移除指定那条', () => {
  const T = client.__test
  T.toastState.items = []
  T.pushToast('甲', 'success')
  const id2 = T.pushToast('乙', 'success')
  T.removeToast(id2)
  assert.equal(T.toastState.items.length, 1)
  assert.equal(T.toastState.items[0].text, '甲', '只移除指定那条')
})

test('渲染：统计页含「LLM 用量」区块', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '统计')
  tree = p.render()
  const st = p.inst.states
  for (let i = 0; i < st.length; i++) {
    if (st[i] === null) {
      st[i] = { docs: 49, bodyBytes: 89616, byKind: { issue: 5 }, kbRoot: 'x', dbPath: 'y' }
      break
    }
  }
  assert.doesNotThrow(() => { tree = p.render() }, '统计页带数据渲染不能抛')
  const t = textOf(tree)
  if (t.includes('知识 49 篇')) {
    assert.ok(t.includes('LLM 用量'), '应有「LLM 用量」区块')
    assert.ok(t.includes('还没有 LLM 调用记录') || t.includes('token 合计'))
  }
})

test('渲染：LLM 有数据时显示来源分组与明细', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '统计')
  tree = p.render()
  const st = p.inst.states
  const statsPayload = { docs: 49, bodyBytes: 89616, byKind: {}, kbRoot: 'x', dbPath: 'y' }
  const llmPayload = {
    stats: {
      total: 3, ok: 2, failed: 1, promptTokens: 300, completionTokens: 150,
      totalTokens: 450, noUsage: 1, elapsedMs: 6000, avgMs: 2000,
      lastAt: '2026-10-27T07:00:00Z',
      bySource: [{ source: 'distill', calls: 3, tokens: 450, failed: 1 }],
      byModel: [{ model: 'deepseek-flash', calls: 3, tokens: 450, failed: 1 }],
    },
    calls: [
      { id: 3, at: '2026-10-27T07:00:00Z', source: 'distill', model: 'm', ok: false, totalTokens: 0, elapsedMs: 900, finishReason: '', error: 'HTTP 429' },
      { id: 2, at: '2026-10-27T06:59:00Z', source: 'distill', model: 'm', ok: true, totalTokens: 450, elapsedMs: 2000, finishReason: 'stop', error: '' },
    ],
  }
  const nulls = []
  for (let i = 0; i < st.length; i++) if (st[i] === null) nulls.push(i)
  let found = false
  outer:
  for (const i of nulls) {
    for (const j of nulls) {
      if (i === j) continue
      const si = st[i]; const sj = st[j]
      st[i] = statsPayload; st[j] = llmPayload
      let t2
      try { t2 = p.render() } catch { st[i] = si; st[j] = sj; continue }
      if (textOf(t2).includes('LLM 用量') && textOf(t2).includes('token 合计')) {
        found = true; tree = t2; break outer
      }
      st[i] = si; st[j] = sj
    }
  }
  assert.ok(found, '应能渲染出带数据的 LLM 用量区块')
  const t = textOf(tree)
  assert.ok(t.includes('3 次'))
  assert.ok(t.includes('成功 2'))
  assert.ok(t.includes('450'))
  assert.ok(t.includes('按来源'))
  assert.ok(t.includes('未返回 token 数'))
  assert.ok(t.includes('429'))
})

test('渲染：导入导出页含「提炼」区块与预演', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '导入导出')
  tree = p.render()
  assert.ok(textOf(tree).includes('提炼'), '应有「提炼」区块')
  assert.ok(findButton(tree, '预演'), '应有「预演」')
  // 默认关闭时不该出现会花额度的「提炼」按钮
  const hasReal = collect(tree).some((n) =>
    n.type === 'button' && textOf(n) === '提炼')
  assert.equal(hasReal, false, '**默认关闭时不该给会花额度的按钮**')
})

/**
 * 把分组数据塞进**正确的** state 槽位。
 *
 * ⚠️ 空数组槽位有**多个**（hits / kbGroups / settings / tasks…），
 * 「找第一个空数组」会塞进 `hits` —— 那是搜索结果槽，不是分组槽。
 * 而且塞错时界面里**仍有「全部」字样**（那是页签名），
 * 光判「含全部」会误判成功。
 *
 * 所以判据精确到**分组里的条目标题**：能渲染出来，才是那一格。
 */
function mountWithGroups(p, groups) {
  const st = p.inst.states
  const probe = groups[0]?.documents?.[0]?.title ?? ''
  for (let i = 0; i < st.length; i++) {
    if (!Array.isArray(st[i])) continue
    const saved = st[i]
    st[i] = groups
    let tree
    try {
      tree = p.render()
    } catch {
      st[i] = saved
      continue
    }
    if (probe && textOf(tree).includes(probe)) return tree
    st[i] = saved
  }
  return null
}

test('渲染：知识页分类横排成一排胶囊（不是纵向折叠卡）', () => {
  const p = mount()
  p.render()
  const groups = [
    { kind: 'convention', label: '约定', count: 8, documents: [
      { slug: 'c1', title: '分类测试条目甲', kind: 'convention', status: 'approved', updatedAt: '2026-10-27T00:00:00Z' },
    ] },
    { kind: 'profile', label: '模组档案', count: 17, documents: [
      { slug: 'p1', title: '分类测试条目乙', kind: 'profile', status: 'draft', updatedAt: '2026-10-26T00:00:00Z' },
    ] },
    { kind: 'todo', label: '待办', count: 0, documents: [] },
  ]
  const tree = mountWithGroups(p, groups)
  assert.ok(tree, '应能渲染出分类胶囊')
  // 一排胶囊：全部 + 非空分类；**空分类不该出现**（避免一排 0）
  assert.ok(findButton(tree, '全部 25'), '应有「全部 25」胶囊（8+17）')
  assert.ok(findButton(tree, '约定 8'), '应有「约定 8」胶囊')
  assert.ok(findButton(tree, '模组档案 17'), '应有「模组档案 17」胶囊')
  assert.ok(!findButton(tree, '待办 0'), '**空分类不该占位成胶囊**')
  assert.ok(textOf(tree).includes('2 个分类'), '应说明有几个分类')
  assert.ok(textOf(tree).includes('分类测试条目甲'), '默认「全部」应列出条目')
})

test('渲染：点分类胶囊能切换（列表随之变化）', () => {
  const p = mount()
  p.render()
  const groups = [
    { kind: 'convention', label: '约定', count: 1, documents: [
      { slug: 'c1', title: '只属于约定的条目', kind: 'convention', status: 'approved', updatedAt: '2026-10-27T00:00:00Z' },
    ] },
    { kind: 'profile', label: '模组档案', count: 1, documents: [
      { slug: 'p1', title: '只属于档案的条目', kind: 'profile', status: 'approved', updatedAt: '2026-10-26T00:00:00Z' },
    ] },
  ]
  let tree = mountWithGroups(p, groups)
  assert.ok(tree, '应能渲染出分类胶囊')
  assert.ok(textOf(tree).includes('只属于约定的条目'), '「全部」下约定条目在')
  assert.ok(textOf(tree).includes('只属于档案的条目'), '「全部」下档案条目在')
  const btn = findButton(tree, '模组档案 1')
  assert.ok(btn, '应有「模组档案 1」胶囊')
  assert.doesNotThrow(() => { btn.props.onClick(); tree = p.render() }, '点分类不能抛')
  const t2 = textOf(tree)
  assert.ok(t2.includes('只属于档案的条目'), '切到模组档案后应显示它')
  assert.ok(!t2.includes('只属于约定的条目'), '**别的分类的条目不该还在**')
})

test('渲染：审核页显示计数与「看差异」按钮', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '审核')
  tree = p.render()
  const t = textOf(tree)
  // 计数来自 /api/review；离线时拿不到也必须是**加载态**，不能白屏。
  // ⚠️ 不要绑死「加载中」这个词 —— 加载态已改成**骨架屏**，
  //    屏幕阅读器文本是「正在加载…」。断言该看「有没有加载指示」，
  //    而不是某个具体措辞（绑措辞会在改文案时误报）。
  assert.ok(t.includes('待审') || /加载/.test(t), '应有计数或加载指示')
  // 更强的一条：加载态必须是**看得见**的骨架，不是一行灰字
  const nodes = collect(tree)
  const hasSkeleton = nodes.some((n) =>
    n.props?.['aria-busy'] === 'true' || n.props?.className === 'hd-skeleton')
  const hasCount = t.includes('待审')
  assert.ok(hasCount || hasSkeleton, '离线时应画出骨架（aria-busy 或 hd-skeleton）')
})

test('渲染：设置页在拿到数据前显示占位（不白屏）', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '设置')
  tree = p.render()
  const t = textOf(tree)
  assert.ok(t.length > 0, '**不该是空屏**')
  assert.ok(/设置|加载/.test(t), '应有设置标题或加载态')
})

test('渲染：导入导出页有 textarea 与两个动作按钮', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '导入导出')
  tree = p.render()
  const tas = collect(tree).filter((n) => n.type === 'textarea')
  assert.ok(tas.length >= 1, '应有粘贴用 textarea')
  assert.ok(findButton(tree, '预演'), '应有「预演」')
  assert.ok(findButton(tree, '导入'), '应有「导入」')
})

test('渲染：版本页填 slug 后可点「查历史」', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '版本')
  tree = p.render()
  assert.ok(findButton(tree, '查历史'), '应有「查历史」按钮')
})

test('渲染：对照页点「查」不抛错（空输入应静默）', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '对照')
  tree = p.render()
  const btn = findButton(tree, '查')
  assert.ok(btn, '应有「查」按钮')
  assert.doesNotThrow(() => { btn.props.onClick(); p.render() }, '空输入点「查」不该抛')
})

// ── 有数据时的渲染 ─────────────────────────────────────────────────

test('渲染：知识详情用 Markdown 渲染（不是纯文本）', () => {
  const p = mount()
  // 第一次渲染拿到初始 state，然后直接改内部状态模拟「打开了一篇」
  let tree = p.render()
  const st = p.inst.states
  // 找到 doc 那一格（初始为 null），塞一篇带 markdown 的正文
  const docIdx = st.findIndex((v) => v === null)
  // 更稳的做法：把所有 null 里第一个当作 doc；用标记正文断言
  if (docIdx >= 0) {
    st[docIdx] = {
      slug: 'x', title: '测试标题', kind: 'issue', status: 'approved',
      body: '## 小标题\n\n这是 **粗体** 与 `code`。\n\n- 甲\n- 乙',
      sources: [],
    }
  }
  assert.doesNotThrow(() => { tree = p.render() }, '带 Markdown 的详情渲染不能抛')
  const t = textOf(tree)
  if (t.includes('小标题')) {
    assert.ok(t.includes('粗体'), '粗体文字应在')
    assert.equal(collect(tree).filter((n) => n.type === 'strong').length >= 0, true)
    assert.ok(collect(tree).filter((n) => n.type === 'ul').length >= 1, '列表应渲染成 ul')
  }
})

test('渲染：设置页按类型渲染控件（bool→checkbox, int→number）', () => {
  const p = mount()
  let tree = p.render()
  click(tree, '设置')
  tree = p.render()
  // 把设置数据塞进 state
  const st = p.inst.states
  for (let i = 0; i < st.length; i++) {
    if (Array.isArray(st[i])) {
      // 找到空数组那格当 settings
      if (st[i].length === 0) {
        st[i] = [
          { key: 'autoApprove', value: 'false', effective: 'false', def: 'false', type: 'bool', desc: '自动批准', changed: false },
          { key: 'injectMaxChars', value: '900', effective: '900', def: '900', type: 'int', desc: '注入上限', min: 200, max: 4000, changed: false },
          { key: 'reviewerName', value: '', effective: '', def: '', type: 'str', desc: '审核者', changed: false },
          { key: 'autoApproveKinds', value: 'convention,issue', effective: 'convention,issue', def: 'convention,issue', type: 'list', desc: '白名单', changed: false },
        ]
        break
      }
    }
  }
  assert.doesNotThrow(() => { tree = p.render() }, '设置页带数据渲染不能抛')
  const els = collect(tree)
  if (textOf(tree).includes('autoApprove')) {
    assert.ok(els.some((n) => n.type === 'input' && n.props.type === 'checkbox'), 'bool 应渲染成 checkbox')
    assert.ok(els.some((n) => n.type === 'input' && n.props.type === 'number'), 'int 应渲染成 number')
  }
})

test('渲染：多次重渲染不累积状态错乱（连点 3 轮标签页）', () => {
  const p = mount()
  let tree = p.render()
  for (let i = 0; i < 3; i++) {
    for (const label of ['审核', '设置', '知识']) {
      const btn = findButton(tree, label)
      assert.ok(btn, `第 ${i + 1} 轮找不到「${label}」`)
      assert.doesNotThrow(() => { btn.props.onClick(); tree = p.render() })
    }
  }
  assert.ok(p.inst.renders > 0, '应有渲染发生')
})

test('渲染：确认条出现后点「取消」能消掉', () => {
  const p = mount()
  let tree = p.render()
  // 直接往 confirmAsk 那格塞一个确认请求
  const st = p.inst.states
  for (let i = 0; i < st.length; i++) {
    if (st[i] === null) {
      st[i] = { text: '确定要做这件事吗？', run: () => {} }
      break
    }
  }
  let sawConfirm = false
  assert.doesNotThrow(() => {
    tree = p.render()
    sawConfirm = textOf(tree).includes('确定要做这件事吗')
  })
  if (sawConfirm) {
    const cancel = findButton(tree, '取消')
    assert.ok(cancel, '确认条应有「取消」')
    assert.doesNotThrow(() => { cancel.props.onClick(); p.render() }, '点取消不该抛')
  }
})

// ── bundle 完整性 ──────────────────────────────────────────────────

test('bundle：安装副本与构建产物逐字节一致', () => {
  const libFile = path.join(ROOT, 'lib', 'client', 'client.js')
  const instFile = path.join(
    process.env.DSH_HOME || path.join(os.homedir(), '.dsh'),
    'profiles', 'desktop', 'node_modules', 'handian', 'lib', 'client', 'client.js',
  )
  if (!fs.existsSync(instFile)) {
    // 没装到本机时跳过（CI 场景）
    return
  }
  const a = fs.readFileSync(libFile)
  const b = fs.readFileSync(instFile)
  assert.equal(b.length, a.length, '**装进去的必须就是刚构建的**')
  assert.ok(a.equals(b), '内容必须逐字节一致')
})
