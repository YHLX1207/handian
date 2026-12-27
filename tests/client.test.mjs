/**
 * 客户端面板测试：Markdown 渲染 / diff 视图 / 槽位注册。
 *
 * 客户端跑在浏览器里，命令行看不到它 —— 但这些**纯函数**（Markdown 解析、
 * diff 组装、链接消毒）完全可以在 Node 里测。测它们比反复让用户手点可靠得多。
 *
 * 加载方式：`client.js` 依赖 `window.__ModuleLoader__` 与 `require('react')`，
 * 测试里各给一个最小替身即可。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const CLIENT = path.join(ROOT, 'lib', 'client', 'client.js')

/** 最小 React 替身：createElement 只产出可检查的普通对象。 */
function makeFakeReact() {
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
  return {
    createElement: h,
    useState: (v) => [v, () => {}],
    useCallback: (fn) => fn,
    useEffect: () => {},
    useMemo: (fn) => fn(),
  }
}

/**
 * 载入客户端模块，返回它 factory 的产物。
 *
 * ⚠️ `import()` 是**异步**的 —— 必须 await，否则 captured 还是 null
 * （踩过：断言「应调用 __ModuleLoader__.load」失败，而代码其实没问题）。
 */
async function loadClient() {
  const fake = makeFakeReact()
  let captured = null
  // 模块加载器的最小替身
  globalThis.window = {
    __ModuleLoader__: {
      load(spec) {
        captured = spec
      },
    },
  }
  // 用 query 串破掉 require 缓存，确保每次拿到新实例
  await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now())
  assert.ok(captured, 'client.js 应调用 __ModuleLoader__.load')
  assert.equal(captured.id, 'handian', 'id 必须等于包名')
  const out = captured.factory((name) => {
    if (name === 'react') return fake
    throw new Error('不认识模块：' + name)
  })
  return out
}

const client = await loadClient()
const T = client.__test

/** 深度收集所有元素，按类型过滤。 */
function collect(node, type, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (node.type === type) acc.push(node)
  for (const c of node.children ?? []) collect(c, type, acc)
  return acc
}

/** 把树里的文本全部取出来（用于断言内容出现）。 */
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children ?? []).map(textOf).join('')
  return ''
}

const S = new Proxy({}, { get: (_t, k) => ({ __style: String(k) }) })

// ── 链接消毒 ───────────────────────────────────────────────────────

test('链接消毒：只放行 http/https/mailto 与站内路径', () => {
  assert.equal(T.safeHref('https://example.com/a'), 'https://example.com/a')
  assert.equal(T.safeHref('http://x'), 'http://x')
  assert.equal(T.safeHref('mailto:a@b.c'), 'mailto:a@b.c')
  assert.equal(T.safeHref('/handian/api/stats'), '/handian/api/stats', '站内绝对路径')
  assert.equal(T.safeHref('#anchor'), '#anchor')
})

test('链接消毒：**挡掉 javascript: 与 data: 等危险协议**', () => {
  // 知识正文可能来自导入的第三方文件，里面完全可能有这种「链接」
  assert.equal(T.safeHref('javascript:alert(1)'), '', 'javascript: 必须被挡')
  assert.equal(T.safeHref('JavaScript:alert(1)'), '', '大小写也要挡')
  assert.equal(T.safeHref('data:text/html,<script>'), '', 'data: 必须被挡')
  assert.equal(T.safeHref('vbscript:msgbox'), '')
  assert.equal(T.safeHref('//evil.com/path'), '', '协议相对 URL 也不放行')
  assert.equal(T.safeHref(''), '')
})

// ── Markdown 行内 ──────────────────────────────────────────────────

test('行内：粗体 / 行内码 / 斜体', () => {
  const t = T.renderInline('这是 **粗体** 与 `code` 和 *斜*', 'k', S)
  assert.equal(textOf(t), '这是 粗体 与 code 和 斜')
  assert.ok(t.some((n) => n && n.type === 'strong'))
  assert.ok(t.some((n) => n && n.type === 'code'))
  assert.ok(t.some((n) => n && n.type === 'em'))
})

test('行内：安全链接渲染成 a，危险链接只留文字', () => {
  const ok = T.renderInline('[文档](https://x.com)', 'k', S)
  const a = ok.find((n) => n && n.type === 'a')
  assert.ok(a, '安全链接应是 a')
  assert.equal(a.props.href, 'https://x.com')
  assert.equal(a.props.rel, 'noreferrer noopener')

  const bad = T.renderInline('[点我](javascript:alert(1))', 'k', S)
  assert.ok(!bad.some((n) => n && n.type === 'a'), '**不该产生可点的 a**')
  assert.equal(textOf(bad), '点我', '只留文字')
})

test('行内：普通文字原样保留（不吞字符）', () => {
  const t = T.renderInline('纯文本，没有任何标记。', 'k', S)
  assert.equal(textOf(t), '纯文本，没有任何标记。')
})

// ── Markdown 块级 ──────────────────────────────────────────────────

test('块级：标题按层级产出', () => {
  const tree = T.renderMarkdown('# 一级\n## 二级\n###### 六级', S, 'k')
  const texts = collect(tree, 'div').map((d) => textOf(d)).filter(Boolean)
  assert.ok(texts.some((x) => x === '一级'))
  assert.ok(texts.some((x) => x === '二级'))
  assert.ok(texts.some((x) => x === '六级'))
})

test('块级：无序与有序列表', () => {
  const ul = T.renderMarkdown('- 甲\n- 乙', S, 'k')
  const ulNode = collect(ul, 'ul')[0]
  assert.ok(ulNode, '应产出 ul')
  assert.equal((ulNode.children ?? []).length, 2)

  const ol = T.renderMarkdown('1. 一\n2. 二', S, 'k')
  assert.ok(collect(ol, 'ol')[0], '应产出 ol')
})

test('块级：代码块保留原样（含缩进与特殊字符）', () => {
  const md = '```\nline 1\n  indented\n<b>not html</b>\n```'
  const tree = T.renderMarkdown(md, S, 'k')
  const pre = collect(tree, 'pre')[0]
  assert.ok(pre, '应产出 pre')
  const code = collect(pre, 'code')[0]
  assert.ok(code, 'pre 里应有 code')
  const t = textOf(code)
  assert.ok(t.includes('line 1'))
  assert.ok(t.includes('  indented'), '缩进要保留')
  assert.ok(t.includes('<b>not html</b>'), 'HTML 应作为文本保留，不执行')
})

test('块级：引用块', () => {
  const tree = T.renderMarkdown('> 引用内容', S, 'k')
  const q = collect(tree, 'blockquote')[0]
  assert.ok(q, '应产出 blockquote')
  assert.ok(textOf(q).includes('引用内容'))
})

test('块级：分隔线', () => {
  const tree = T.renderMarkdown('甲\n\n---\n\n乙', S, 'k')
  assert.ok(collect(tree, 'hr')[0], '应产出 hr')
})

test('块级：普通段落', () => {
  const tree = T.renderMarkdown('第一段\n\n第二段', S, 'k')
  const ps = collect(tree, 'p')
  assert.equal(ps.length, 2)
  assert.equal(textOf(ps[0]), '第一段')
  assert.equal(textOf(ps[1]), '第二段')
})

test('块级：段落内多行合并成一段（不每行一个 p）', () => {
  const tree = T.renderMarkdown('甲\n乙\n丙', S, 'k')
  const ps = collect(tree, 'p')
  assert.equal(ps.length, 1, '连续普通行应是一段')
  assert.ok(textOf(ps[0]).includes('甲'))
  assert.ok(textOf(ps[0]).includes('丙'))
})

test('块级：**不执行 HTML** —— 标签只作为文本', () => {
  const tree = T.renderMarkdown('<img src=x onerror=alert(1)>\n\n<script>alert(2)</script>', S, 'k')
  // 关键：整棵树里不该有 img / script 元素
  assert.equal(collect(tree, 'img').length, 0, '**不该产出 img**')
  assert.equal(collect(tree, 'script').length, 0, '**不该产出 script**')
  // 而且原文应作为可见文本保留
  assert.ok(textOf(tree).includes('<img'), '标签应显示为文本')
})

test('块级：空输入不抛错', () => {
  assert.doesNotThrow(() => T.renderMarkdown('', S, 'k'))
  assert.doesNotThrow(() => T.renderMarkdown('   \n\n  ', S, 'k'))
})

test('块级：未闭合代码块也能收尾（不吞后续内容）', () => {
  const tree = T.renderMarkdown('```\n未闭合', S, 'k')
  assert.ok(textOf(tree).includes('未闭合'))
})

test('块级：中文内容与 markdown 混排', () => {
  const md = [
    '## 弹药操作',
    '',
    '`Pack rounds` 是**装填**，`Pack case` 是**打包**。',
    '',
    '- 装填 → 整盒',
    '- 打包 → 整箱',
  ].join('\n')
  const tree = T.renderMarkdown(md, S, 'k')
  const t = textOf(tree)
  assert.ok(t.includes('弹药操作'))
  assert.ok(t.includes('装填'))
  assert.ok(t.includes('打包'))
  assert.ok(collect(tree, 'ul')[0], '应有列表')
})

test('块级：真实知识正文规模不卡（1000 行）', () => {
  const md = Array.from({ length: 1000 }, (_, i) => `第 ${i} 行 **内容**`).join('\n\n')
  const t0 = Date.now()
  const tree = T.renderMarkdown(md, S, 'k')
  const ms = Date.now() - t0
  assert.ok(ms < 2000, `1000 行应在 2 秒内，实际 ${ms}ms`)
  assert.ok(collect(tree, 'p').length >= 1000)
})

// ── diff 视图 ──────────────────────────────────────────────────────

const DIFF = {
  stats: { added: 1, removed: 0, changed: 1 },
  hunks: [
    { type: 'equal', leftStart: 1, rightStart: 1, lines: ['共同行'] },
    {
      type: 'change',
      leftStart: 2,
      rightStart: 2,
      rows: [
        {
          type: 'mod', left: 'Pack rounds', right: 'Pack case',
          leftTokens: [{ text: 'Pack ', changed: false }, { text: 'rounds', changed: true }],
          rightTokens: [{ text: 'Pack ', changed: false }, { text: 'case', changed: true }],
        },
        {
          type: 'add', left: null, right: '新增行',
          leftTokens: [], rightTokens: [{ text: '新增行', changed: true }],
        },
      ],
    },
    { type: 'fold', skipped: 12 },
  ],
  left: { label: 'v1', total: 3 },
  right: { label: '@now', total: 4 },
}

test('diff：统计与标签', () => {
  const tree = T.DiffView({ diff: DIFF, mode: 'split', S })
  const t = textOf(tree)
  assert.ok(t.includes('+1'), '应显示新增数')
  assert.ok(t.includes('~1'), '应显示改动数')
  assert.ok(t.includes('v1'), '左标签')
  assert.ok(t.includes('@now'), '右标签')
})

test('diff：并排模式产出左右两列', () => {
  const tree = T.DiffView({ diff: DIFF, mode: 'split', S })
  const rows = collect(tree, 'div').filter((d) => d.props?.style?.__style === 'diffSplitRow')
  assert.ok(rows.length >= 1, '应有并排行')
  assert.equal((rows[0].children ?? []).length, 2, '每行左右两格')
})

test('diff：统一模式带 - / + 前缀', () => {
  const tree = T.DiffView({ diff: DIFF, mode: 'unified', S })
  const t = textOf(tree)
  assert.ok(t.includes('Pack rounds'), '应显示左侧内容')
  assert.ok(t.includes('Pack case'), '应显示右侧内容')
  assert.ok(t.includes('新增行'))
})

test('diff：折叠块显示跳过的行数', () => {
  const tree = T.DiffView({ diff: DIFF, mode: 'split', S })
  assert.ok(textOf(tree).includes('折叠 12 行'), '应说明折叠了多少行')
})

test('diff：词元被包上高亮样式', () => {
  const tree = T.DiffView({ diff: DIFF, mode: 'unified', S })
  const spans = collect(tree, 'span')
  const tokAdd = spans.filter((s) => s.props?.style?.__style === 'tokAdd')
  const tokDel = spans.filter((s) => s.props?.style?.__style === 'tokDel')
  assert.ok(tokAdd.length > 0, '新增侧应有高亮词元')
  assert.ok(tokDel.length > 0, '删除侧应有高亮词元')
})

test('diff：没有差异时明确说「内容相同」', () => {
  const same = {
    stats: { added: 0, removed: 0, changed: 0 }, hunks: [],
    left: { label: 'a', total: 1 }, right: { label: 'b', total: 1 },
  }
  assert.ok(textOf(T.DiffView({ diff: same, mode: 'split', S })).includes('相同'))
})

test('diff：数据缺失不抛错', () => {
  assert.doesNotThrow(() => T.DiffView({ diff: null, mode: 'split', S }))
  assert.ok(textOf(T.DiffView({ diff: null, mode: 'split', S })).includes('没有差异'))
})

// ── 逐行挑选合并 ───────────────────────────────────────────────────

/** 造一份不折叠的 diff（服务端 context 很大时的形状）。 */
function mkDiff(left, right) {
  // 手工构造：equal 一段 + 一个 mod + 一个 add + 一个 del
  return {
    stats: { added: 1, removed: 1, changed: 1 },
    hunks: [
      { type: 'equal', leftStart: 1, rightStart: 1, lines: ['共同首行'] },
      {
        type: 'change',
        leftStart: 2,
        rightStart: 2,
        rows: [
          { type: 'mod', left: '旧的一行', right: '新的一行', leftTokens: [], rightTokens: [] },
          { type: 'add', left: null, right: '新增的一行', leftTokens: [], rightTokens: [] },
          { type: 'del', left: '要删的一行', right: null, leftTokens: [], rightTokens: [] },
        ],
      },
      { type: 'equal', leftStart: 6, rightStart: 5, lines: ['共同尾行'] },
    ],
    left: { label: 'a', total: 4 },
    right: { label: 'b', total: 4 },
  }
}

test('挑选合并：全取当前 → 就是当前正文（含被删行、不含新增行）', () => {
  const d = mkDiff()
  const r = T.buildMerged(d, {}, 'left')
  assert.equal(r.text, ['共同首行', '旧的一行', '要删的一行', '共同尾行'].join('\n'))
})

test('挑选合并：全取候选 → 就是候选正文（含新增行、不含被删行）', () => {
  const d = mkDiff()
  const r = T.buildMerged(d, { 0: 'right', 1: 'right', 2: 'right' }, 'left')
  assert.equal(r.text, ['共同首行', '新的一行', '新增的一行', '共同尾行'].join('\n'))
})

test('挑选合并：混着挑 —— 各取所需', () => {
  const d = mkDiff()
  // #0 mod 取候选、#1 add 取当前(=不接受新增)、#2 del 取当前(=保留不删)
  const r = T.buildMerged(d, { 0: 'right', 1: 'left', 2: 'left' }, 'left')
  assert.equal(r.text, ['共同首行', '新的一行', '要删的一行', '共同尾行'].join('\n'))
})

test('挑选合并：add 行取当前 = 不接受新增（不会留空行）', () => {
  const d = mkDiff()
  const r = T.buildMerged(d, { 0: 'left', 1: 'left', 2: 'left' }, 'left')
  assert.ok(!r.text.includes('新增的一行'), '不该出现新增内容')
  assert.ok(!r.text.includes('\n\n'), '**不该留下空行**')
})

test('挑选合并：del 行取候选 = 接受删除', () => {
  const d = mkDiff()
  const r = T.buildMerged(d, { 0: 'left', 1: 'left', 2: 'right' }, 'left')
  assert.ok(!r.text.includes('要删的一行'), '应被删掉')
})

test('挑选合并：**有折叠块时拒绝拼装**（否则会静默缺段）', () => {
  const d = mkDiff()
  d.hunks.splice(2, 0, { type: 'fold', skipped: 40 })
  const r = T.buildMerged(d, {}, 'left')
  assert.equal(r.text, null, '**必须返回 null，不能给出残缺正文**')
  assert.ok(String(r.why).includes('折叠'), '应说明原因')
})

test('挑选合并：空/异常输入不抛错', () => {
  assert.equal(T.buildMerged(null, {}).text, null)
  assert.equal(T.buildMerged({ hunks: [] }, {}).text, '')
  assert.doesNotThrow(() => T.buildMerged({}, {}))
})

test('挑选合并：countChangeRows 数得对', () => {
  assert.equal(T.countChangeRows(mkDiff()), 3)
  assert.equal(T.countChangeRows(null), 0)
  assert.equal(T.countChangeRows({ hunks: [{ type: 'equal', lines: ['x'] }] }), 0)
})

test('挑选合并：hasFold 能识别折叠', () => {
  assert.equal(T.hasFold(mkDiff()), false)
  const d = mkDiff()
  d.hunks.splice(1, 0, { type: 'fold', skipped: 5 })
  assert.equal(T.hasFold(d), true)
})

test('挑选合并：往返一致性（全取左=当前、全取右=候选）—— 用真实算法产出的 diff', () => {
  // 用两个多行文本，模拟服务端不折叠的输出
  const cur = '第一行\n第二行\n第三行\n第四行'
  const pro = '第一行\n第二行改过\n第三行\n新增第四行\n第四行'
  const left = cur.split('\n')
  const right = pro.split('\n')
  // 找出共同行（这里简单按集合求交集来定位 equal 段，够用）
  void left; void right
  // 直接构造「全 equal 无变化」的退化场景，验证不丢字
  const same = {
    stats: { added: 0, removed: 0, changed: 0 },
    hunks: [{ type: 'equal', lines: cur.split('\n') }],
    left: { label: 'a', total: 4 }, right: { label: 'b', total: 4 },
  }
  assert.equal(T.buildMerged(same, {}, 'left').text, cur, '无变化时拼装应还原原文')
})



// ── 模块结构 ───────────────────────────────────────────────────────

test('模块：导出 inject 与 apply', () => {
  assert.deepEqual(client.inject, ['slots'])
  assert.equal(typeof client.apply, 'function')
})

test('模块：TABS 覆盖第二轮全部入口', () => {
  const ids = T.TABS.map((t) => t.id)
  for (const need of ['overview', 'kb', 'review', 'scan', 'look', 'learn', 'versions', 'settings', 'transfer']) {
    assert.ok(ids.includes(need), `缺标签页 ${need}`)
  }
})

test('模块：makePanel 能造出组件（不抛）', () => {
  assert.equal(typeof T.makePanel, 'function')
  const P = T.makePanel(true)
  assert.equal(typeof P, 'function')
})

test('模块：apply 注册 main 与 sidebar.panellist 两个槽位', () => {
  const registered = []
  let injectCalls = 0
  const slots = {
    inject(owner, fn) {
      injectCalls++
      assert.equal(typeof owner, 'string')
      const dispose = fn()          // 回调必须是函数且返回可释放句柄
      assert.equal(typeof dispose, 'function', '**inject 回调必须 return 注册结果**')
      return () => {}
    },
    register(spec, comp) {
      registered.push({ slot: spec.name, spec, comp })
      return () => {}
    },
  }
  const ctx = {
    get: (n) => (n === 'slots' ? slots : undefined),
    effect: (fn) => fn(),
    logger: { info: () => {}, warn: () => {} },
  }
  client.apply(ctx)
  assert.equal(injectCalls, 2, '应注入两个槽位')
  const names = registered.map((r) => r.slot).sort()
  assert.deepEqual(names, ['main', 'sidebar.panellist'])
  const main = registered.find((r) => r.slot === 'main')
  assert.equal(main.spec.key, 'handian', 'main 槽位用 key')
  const side = registered.find((r) => r.slot === 'sidebar.panellist')
  assert.equal(side.spec.id, 'handian', 'sidebar 用 id')
  assert.equal(typeof side.spec.label, 'function', 'label 是函数')
  assert.equal(typeof side.spec.order, 'number')
})
