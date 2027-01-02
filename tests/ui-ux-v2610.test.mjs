/**
 * v2.6.10 UX 改进的交互回归测试（用迷你 React 真渲染、真点按钮）。
 *
 * 覆盖：
 *  1. api/post 错误信息可读化（读后端 error、404 提示、断网中文提示、非 JSON 容错）
 *  2. 译文审查 dirty 归一化：改回原值立即消脏、保存按钮恢复禁用
 *  3. 写操作请求未返回期间按钮 disabled 防连点（用可控 deferred fetch 验证）
 *  4. 知识编辑未保存保护：取消弹确认、Esc 取消确认、确认放弃后才退出；改回原值直接退出
 *  5. 主标签切换保护扩展到知识编辑与新建表单
 *  6. 确认条换行样式（pre-wrap）、role=alertdialog、防覆盖与 beforeunload 监听
 *  7. 知识候选「批准并看下一条」自动打开下一条 diff，最后一条审完回列表
 *  8. 批量审批部分失败：提示具体失败原因且只保留失败项勾选
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const CLIENT = path.join(ROOT, 'lib', 'client', 'client.js')

function createMiniReact() {
  const inst = { states: [], cursor: 0, effectCursor: 0, effectStore: [], dirty: false, pendingEffects: [], renders: 0 }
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
    // 按依赖数组比较的 useEffect：与真实 React 一致，只在挂载和依赖变化时执行并跑 cleanup
    useEffect(fn, deps) {
      const i = inst.effectCursor++
      const prev = inst.effectStore[i]
      const changed = !prev || !deps || !prev.deps
        || deps.length !== prev.deps.length
        || deps.some((d, j) => !Object.is(d, prev.deps[j]))
      if (changed) {
        inst.pendingEffects.push(() => {
          try { prev?.cleanup?.() } catch { /* 清理异常忽略 */ }
          const cleanup = fn()
          inst.effectStore[i] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : null }
        })
      }
    },
  }
  function render(Component) {
    inst.renders = 0
    let tree
    for (let round = 0; round < 12; round++) {
      inst.cursor = 0
      inst.effectCursor = 0
      inst.dirty = false
      inst.pendingEffects = []
      tree = Component()
      const toRun = inst.pendingEffects
      inst.pendingEffects = []
      for (const run of toRun) { try { run() } catch { /* 内部自兜 */ } }
      if (!inst.dirty) return tree
    }
    return tree
  }
  return { React, render, inst }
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
  assert.notEqual(btn.props.disabled, true, `按钮当前应为可点状态：${label}`)
  btn.props.onClick()
  return btn
}
const flush = (ms = 30) => new Promise((r) => setTimeout(r, ms))
/** 迷你 React 的 useEffect 不看依赖、每次渲染都跑，这里多轮渲染+等待让后台取数彻底稳定。 */
async function settle(p) {
  for (let i = 0; i < 4; i++) { p.render(); await flush(25) }
  return p.render()
}
const okRes = (data) => ({ ok: true, status: 200, json: async () => data })

const fake = createMiniReact()
let captured = null
globalThis.window = { __ModuleLoader__: { load(spec) { captured = spec } } }
await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now())
const client = captured.factory((n) => {
  if (n === 'react') return fake.React
  throw new Error('不认识模块：' + n)
})
const prevFetch = globalThis.fetch

function mount() {
  fake.inst.states = []
  fake.inst.cursor = 0
  fake.inst.dirty = false
  client.__test.toastState.items = []
  const Panel = client.__test.makePanel(true)
  return { render: () => fake.render(Panel), inst: fake.inst }
}

const mkDiffPayload = (id, title, body) => ({
  ok: true,
  proposal: { id, action: 'update', targetSlug: id, status: 'pending', origin: 't', reason: '', payload: {} },
  current: { slug: id, title, body: body + '（旧）', changed: true },
  proposed: { title, body, kind: 'issue' },
  diff: {
    stats: { added: 1, removed: 0, changed: 1 },
    hunks: [{ type: 'change', leftStart: 1, rightStart: 1, rows: [{ type: 'mod', left: body + '（旧）', right: body, leftTokens: [], rightTokens: [] }] }],
    left: { label: 'a', total: 1 }, right: { label: 'b', total: 1 },
  },
  canMerge: true,
})

// ── 1. 错误可读化 ─────────────────────────────────────────────────
test('UX：api/post 把后端业务错误、404、断网翻译成可读提示并解包 value', async () => {
  const { api, post } = client.__test
  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => ({ ok: false, error: '候选基线已变化，请刷新' }) })
  await assert.rejects(() => post('/x', {}), /候选基线已变化/)
  await assert.rejects(() => api('/x'), /候选基线已变化/)

  globalThis.fetch = async () => ({ ok: false, status: 500, json: async () => { throw new Error('html') } })
  await assert.rejects(() => post('/x'), /服务端处理失败（HTTP 500）/)

  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) })
  await assert.rejects(() => post('/x'), /宿主未注册/)

  globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
  await assert.rejects(() => post('/x'), /连不上汉典后端服务/)

  globalThis.fetch = async () => okRes({ value: { n: 42 } })
  assert.deepEqual(await api('/x'), { n: 42 })
  globalThis.fetch = prevFetch
})

// ── 2 & 3. 译文审查 dirty 归一化 + busy 防连点 ─────────────────────
test('UX：译文审查改回原值立即消脏，保存请求未返回时按钮禁用', async () => {
  let releaseSave = null
  const auditData = {
    ok: true,
    file: { name: 'a.json', lane: '新译', entries: 1, filled: 1, empty: 0 },
    entries: [{ key: 'k1', en: 'Hello', zh: '你好', domain: 'ui', flags: [], issues: [] }],
    check: { summary: { error: 0, warn: 0 }, results: [] },
  }
  globalThis.fetch = async (url, init) => {
    const p = String(url).split('?')[0]
    if (p === '/handian/api/audit/list') {
      return okRes({ ok: true, files: [{ file: 'a.json', name: 'a.json', lane: '新译', entries: 1, filled: 1, empty: 0, size: 100, at: '2027-01-02T00:00:00Z', check: { summary: { error: 0, warn: 0 }, results: [] } }] })
    }
    if (p === '/handian/api/audit' && init?.method === 'POST') {
      return new Promise((resolve) => { releaseSave = () => resolve(okRes({ ok: true, applied: 1, check: { detail: '0 error' } })) })
    }
    if (p === '/handian/api/audit') return okRes(auditData)
    return okRes({ ok: true })
  }
  try {
    const p = mount()
    let t = p.render()
    click(t, '审查')
    t = await settle(p)
    const row = collect(t).find((n) => n.props?.role === 'button' && textOf(n).includes('a.json'))
    assert.ok(row, '待审查列表应出现文件 a.json')
    row.props.onClick()
    t = await settle(p)

    const getInput = () => collect(t).find((n) => n.type === 'input' && String(n.props['aria-label']).includes('k1'))
    assert.ok(getInput(), '应渲染 k1 译文输入框')

    getInput().props.onChange({ target: { value: '你们好' } })
    t = await settle(p)
    assert.ok(findButton(t, '保存修改（1）'), '改过之后应显示已改 1 条')
    assert.ok(textOf(t).includes('已改 1 条'), '应有已改计数徽标')

    // 原样打回「你好」→ 应立即消脏
    getInput().props.onChange({ target: { value: '你好' } })
    t = await settle(p)
    const saveClean = findButton(t, '保存修改')
    assert.equal(textOf(saveClean), '保存修改', '消脏后按钮不应再带条数')
    assert.equal(saveClean.props.disabled, true, '无改动时保存按钮必须禁用')

    // 再改一次并保存，POST 未 resolve 前 busy=true → 保存按钮 disabled
    getInput().props.onChange({ target: { value: '新译' } })
    t = p.render()
    const beforeClickSave = findButton(t, '保存修改（1）')
    beforeClickSave.props.onClick()
    t = p.render()
    const saveBusy = findButton(t, '保存修改')
    assert.equal(saveBusy.props.disabled, true, '保存请求进行中必须禁用防连点')

    assert.ok(releaseSave, '应已发出保存 POST')
    releaseSave()
    t = await settle(p)
    assert.ok(!textOf(t).includes('已改 1 条'), '保存完成后改动计数应清零')
  } finally { globalThis.fetch = prevFetch }
})

/**
 * 边界：用户**没有逐条勾选**（reviewChecked 为空），直接点「批准 (N)」。
 * doBulk 走的是整表 pendingIds；部分失败后 prev 是空数组，
 * 仍应把失败项勾上，否则「只保留失败项勾选方便重试」在这个入口不生效。
 */
test('UX：未勾选直接批量批准部分失败时，失败项仍被勾上方便重试', async () => {
  let posts = []
  globalThis.fetch = async (url, init) => {
    const p = String(url).split('?')[0]
    if (p === '/handian/api/review' && init?.method === 'POST') {
      posts.push(JSON.parse(init.body))
      return okRes({
        ok: true, action: 'approve', total: 2, ok: 1, failed: 1, counts: { pending: 1 },
        results: [{ id: 'good-id', ok: true }, { id: 'bad-id-123', ok: false, error: '基线已变化转为冲突' }],
      })
    }
    if (p === '/handian/api/review') {
      const list = posts.length
        ? [{ id: 'bad-id-123', action: 'update', status: 'pending', targetSlug: 'b', origin: 't', payload: { title: '失败的候选' } }]
        : [
            { id: 'good-id', action: 'update', status: 'pending', targetSlug: 'g', origin: 't', payload: { title: '会成功的候选' } },
            { id: 'bad-id-123', action: 'update', status: 'pending', targetSlug: 'b', origin: 't', payload: { title: '会失败的候选' } },
          ]
      return okRes({ ok: true, counts: { pending: list.length }, limit: 500, proposals: list })
    }
    if (p === '/handian/api/audit/list') return okRes({ ok: true, files: [] })
    return okRes({ ok: true })
  }
  try {
    const p = mount()
    let tree = p.render()
    click(tree, '审查')
    tree = p.render()
    click(tree, '知识候选队列')
    tree = await settle(p)
    // 不勾任何 checkbox，直接点「批准 (2)」
    click(tree, '批准 (')
    tree = p.render()
    click(tree, '确定')
    tree = await settle(p)
    assert.equal(posts.length, 1, '应发出一次批量请求')
    assert.equal(posts[0].ids.length, 2, '未勾选时应处理整表 pendingIds')
    const errToast = client.__test.toastState.items.find((x) => x.kind === 'error' && x.text.includes('批量批准'))
    assert.ok(errToast, '部分失败应弹 error 级提示')
    const cbLeft = collect(tree).find((n) => n.type === 'input' && n.props.type === 'checkbox')
    assert.ok(cbLeft && cbLeft.props.checked === true, '未勾选入口下失败项也应勾上')
  } finally { globalThis.fetch = prevFetch }
})

// ── 4 & 5 & 6. 知识编辑未保存保护 + 确认条细节 + beforeunload ───────
async function enterEditWithChanges(t, extraText) {
  let tree = t.render()
  click(tree, '编辑')
  tree = t.render()
  const bodyInput = collect(tree).find((n) => n.type === 'textarea' && n.props['aria-label'] === '文档正文（Markdown）')
  assert.ok(bodyInput)
  bodyInput.props.onChange({ target: { value: bodyInput.props.value + extraText } })
  return t.render()
}

test('UX：知识编辑未保存切标签弹确认（Esc 取消/确定放弃），确认条样式与防覆盖、beforeunload', async () => {
  globalThis.fetch = async (url) => {
    const p = String(url).split('?')[0]
    if (p === '/handian/api/list') return okRes({ ok: true, groups: [] })
    if (p === '/handian/api/search') return okRes({ ok: true, results: [{ slug: 's1', title: '原标题', kind: 'issue', status: 'approved' }] })
    if (p === '/handian/api/doc') return okRes({ ok: true, document: { slug: 's1', title: '原标题', kind: 'issue', status: 'approved', body: '原正文', sources: [] } })
    return okRes({ ok: true })
  }
  const activeListeners = new Set()
  window.addEventListener = (type, fn) => { if (type === 'beforeunload') activeListeners.add(fn) }
  window.removeEventListener = (type, fn) => { if (type === 'beforeunload') activeListeners.delete(fn) }
  try {
    const p = mount()
    let tree = p.render()
    const searchInput = collect(tree).find((n) => n.props?.['aria-label'] === '检索知识')
    assert.ok(searchInput, '知识页应有搜索框')
    searchInput.props.onChange({ target: { value: '原标题' } })
    await flush(320) // 等 250ms 防抖触发搜索
    tree = await settle(p)
    const hit = collect(tree).find((n) => n.props?.role === 'button' && textOf(n).includes('原标题'))
    assert.ok(hit, '搜索后应出现原标题结果行')
    hit.props.onClick()
    tree = await settle(p)
    assert.ok(findButton(tree, '编辑'), '应进入知识详情')

    tree = await enterEditWithChanges(p, '（新加的一段）')
    assert.equal(activeListeners.size, 1, '存在未保存修改时应恰好注册 1 个 beforeunload 监听（切依赖不重复叠加）')
    const beforeFn = [...activeListeners][0]
    let prevented = false
    const ev = { preventDefault: () => { prevented = true }, returnValue: undefined }
    beforeFn(ev)
    assert.ok(prevented && ev.returnValue === '', 'beforeunload 事件应触发浏览器离开确认')

    // 点「← 取消」→ 弹 alertdialog，而不是直接退出
    click(tree, '← 取消')
    tree = p.render()
    const dlg = collect(tree).find((n) => n.props?.role === 'alertdialog')
    assert.ok(dlg, '未保存时点取消应弹出确认条（role=alertdialog）')
    assert.ok(textOf(dlg).includes('未保存'), '确认文案应说明未保存')
    const span = collect(dlg).find((n) => n.type === 'span' && n.props.style?.whiteSpace === 'pre-wrap')
    assert.ok(span, '确认文案 span 必须设置 whiteSpace: pre-wrap 保留换行')

    // Esc 取消确认 → 仍在编辑态
    dlg.props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = p.render()
    assert.ok(!collect(tree).some((n) => n.props?.role === 'alertdialog'), 'Esc 后确认条应关闭')
    assert.ok(collect(tree).some((n) => n.type === 'textarea'), 'Esc 不应放弃编辑内容')

    // 再点取消 → 确认条开着时再触发一个确认动作：前一个不被顶掉
    click(tree, '← 取消')
    tree = p.render()
    click(tree, '体检') // 主标签也走 ask → 被防覆盖拦下
    tree = p.render()
    const dlg2 = collect(tree).find((n) => n.props?.role === 'alertdialog')
    assert.ok(dlg2 && textOf(dlg2).includes('确定放弃'), '后触发的确认不应覆盖正在显示的第一个确认')
    assert.ok(client.__test.toastState.items.some((x) => String(x.text).includes('请先处理当前待确认')), '防覆盖应弹提示')

    // 点「确定」→ 放弃修改退出编辑，回到详情视图
    click(tree, '确定')
    tree = p.render()
    assert.ok(!collect(tree).some((n) => n.type === 'textarea'), '确定放弃后应退出编辑态')
    assert.ok(findButton(tree, '编辑'), '应回到知识详情页')

    // 改回原值后直接取消（不弹确认）
    click(tree, '编辑')
    tree = p.render()
    const ta = collect(tree).find((n) => n.type === 'textarea')
    ta.props.onChange({ target: { value: '原正文（新加的一段）' } })
    tree = p.render()
    ta.props.onChange({ target: { value: '原正文' } }) // 改回原值
    tree = p.render()
    click(tree, '← 取消')
    tree = p.render()
    assert.ok(!collect(tree).some((n) => n.props?.role === 'alertdialog'), '改回原值后取消不应再弹确认')
    assert.ok(findButton(tree, '编辑'))
    assert.equal(activeListeners.size, 0, '退出编辑且无未保存改动后应移除 beforeunload 监听')
  } finally {
    delete window.addEventListener
    delete window.removeEventListener
    globalThis.fetch = prevFetch
  }
})

test('UX：新建知识表单未提交时切标签也弹未保存确认', () => {
  globalThis.fetch = async () => okRes({ ok: true, groups: [] })
  const p = mount()
  try {
    let tree = p.render()
    // 找到打开新建表单的按钮（知识页列表态）
    const newBtn = findButton(tree, '新建知识') || findButton(tree, '新建')
    assert.ok(newBtn, '知识页应有新建入口')
    newBtn.props.onClick()
    tree = p.render()
    const titleInput = collect(tree).find((n) => n.props?.['aria-label'] === '新知识标题')
    assert.ok(titleInput, '应显示新建标题输入框')
    titleInput.props.onChange({ target: { value: '还没写完的标题' } })
    tree = p.render()
    click(tree, '体检')
    tree = p.render()
    const dlg = collect(tree).find((n) => n.props?.role === 'alertdialog')
    assert.ok(dlg && textOf(dlg).includes('新建知识'), '新建表单有内容时切标签应弹确认')
  } finally { globalThis.fetch = prevFetch }
})

// ── 7. 批准并看下一条 ──────────────────────────────────────────────
test('UX：知识候选「批准并看下一条」自动打开下一条 diff，审完最后一条回列表', async () => {
  let serverPending = [
    { id: 'c1', action: 'update', status: 'pending', targetSlug: 'one', origin: 'test', payload: { title: '候选一号' } },
    { id: 'c2', action: 'update', status: 'pending', targetSlug: 'two', origin: 'test', payload: { title: '候选二号' } },
  ]
  const bodies = { c1: '正文一号', c2: '正文二号' }
  globalThis.fetch = async (url, init) => {
    const u = String(url)
    const p = u.split('?')[0]
    if (p === '/handian/api/review' && init?.method === 'POST') {
      const body = JSON.parse(init.body)
      serverPending = serverPending.filter((x) => x.id !== body.id)
      return okRes({ ok: true, counts: { pending: serverPending.length, approved: 1, rejected: 0 } })
    }
    if (p === '/handian/api/review') {
      return okRes({ ok: true, counts: { pending: serverPending.length, approved: 0, rejected: 0 }, proposals: serverPending, limit: 500 })
    }
    if (p === '/handian/api/review/diff') {
      const id = new URL('http://x' + u).searchParams.get('id')
      return okRes(mkDiffPayload(id, id === 'c1' ? '候选一号' : '候选二号', bodies[id]))
    }
    if (p === '/handian/api/audit/list') return okRes({ ok: true, files: [] })
    return okRes({ ok: true })
  }
  try {
    const p = mount()
    let tree = p.render()
    click(tree, '审查')
    tree = p.render()
    click(tree, '知识候选队列')
    tree = await settle(p)
    assert.ok(findButton(tree, '看差异'), '待审列表应渲染出来')

    click(tree, '看差异') // 默认打开第一条 c1
    tree = await settle(p)
    assert.ok(findButton(tree, '批准并看下一条'), 'diff 详情里应有「批准并看下一条」')
    assert.ok(textOf(tree).includes('正文一号'), '当前打开的应是候选一号 diff')

    click(tree, '批准并看下一条')
    tree = p.render()
    assert.ok(collect(tree).some((n) => n.props?.role === 'alertdialog'), '批准并看下一条先弹确认')
    click(tree, '确定')
    tree = await settle(p)
    assert.ok(textOf(tree).includes('正文二号'), '确认后应自动打开下一条（候选二号）的 diff')
    assert.ok(!textOf(tree).includes('正文一号'), '不应再停留在已批准的一号 diff')

    // 审最后一条 → 无下一条 → 关闭 diff 回列表并提示
    click(tree, '批准并看下一条')
    tree = p.render()
    click(tree, '确定')
    tree = await settle(p)
    assert.ok(!findButton(tree, '批准并看下一条'), '没有下一条后应退回列表（不再显示 diff 详情按钮）')
    assert.ok(client.__test.toastState.items.some((x) => String(x.text).includes('这是最后一条候选了')), '应提示已审完最后一条')
  } finally { globalThis.fetch = prevFetch }
})

// ── 8. 批量部分失败明细 ────────────────────────────────────────────
test('UX：批量批准部分失败时 toast 带失败原因且只保留失败项勾选', async () => {
  let posts = []
  globalThis.fetch = async (url, init) => {
    const p = String(url).split('?')[0]
    if (p === '/handian/api/review' && init?.method === 'POST') {
      posts.push(JSON.parse(init.body))
      return okRes({
        ok: true, action: 'approve', total: 2, ok: 1, failed: 1, counts: { pending: 1 },
        results: [{ id: 'good-id', ok: true }, { id: 'bad-id-123', ok: false, error: '基线已变化转为冲突' }],
      })
    }
    if (p === '/handian/api/review') {
      const list = posts.length
        ? [{ id: 'bad-id-123', action: 'update', status: 'pending', targetSlug: 'b', origin: 't', payload: { title: '失败的候选' } }]
        : [
            { id: 'good-id', action: 'update', status: 'pending', targetSlug: 'g', origin: 't', payload: { title: '会成功的候选' } },
            { id: 'bad-id-123', action: 'update', status: 'pending', targetSlug: 'b', origin: 't', payload: { title: '会失败的候选' } },
          ]
      return okRes({ ok: true, counts: { pending: list.length }, limit: 500, proposals: list })
    }
    if (p === '/handian/api/audit/list') return okRes({ ok: true, files: [] })
    return okRes({ ok: true })
  }
  try {
    const p = mount()
    let tree = p.render()
    click(tree, '审查')
    tree = p.render()
    click(tree, '知识候选队列')
    tree = await settle(p)
    // 勾选两条候选（checkbox onChange）
    const boxes = collect(tree).filter((n) => n.type === 'input' && n.props.type === 'checkbox')
    assert.ok(boxes.length >= 2, '待审列表应有勾选框')
    boxes[0].props.onChange({ target: { checked: true } })
    tree = p.render()
    const boxes2 = collect(tree).filter((n) => n.type === 'input' && n.props.type === 'checkbox')
    boxes2[1].props.onChange({ target: { checked: true } })
    tree = p.render()
    click(tree, '批准 (')
    tree = p.render()
    click(tree, '确定')
    tree = await settle(p)
    assert.equal(posts.length, 1, '应发出一次批量请求')
    assert.equal(posts[0].ids.length, 2, '勾选了两条')
    const errToast = client.__test.toastState.items.find((x) => x.kind === 'error' && x.text.includes('批量批准'))
    assert.ok(errToast, '部分失败应弹 error 级提示')
    assert.ok(errToast.text.includes('基线已变化转为冲突'), '提示里应包含具体失败原因')
    // 失败后只保留失败项勾选：剩下的 bad-id 行勾选框仍勾选
    const cbLeft = collect(tree).find((n) => n.type === 'input' && n.props.type === 'checkbox')
    assert.ok(cbLeft && cbLeft.props.checked === true, '失败项应保持勾选方便重试')
  } finally { globalThis.fetch = prevFetch }
})
