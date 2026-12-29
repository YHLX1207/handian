/**
 * 面板 UI 打磨回归（2026-12-29）：
 *
 *   · 所有按钮都有 `hd-btn` 类（hover / focus-visible / 按压反馈都在这个类上）
 *   · Markdown 渲染器支持表格（知识正文实测 200+ 行表格）
 *   · 字面 `**` 不再出现在界面文案里（纯文本节点不渲染 Markdown）
 *   · `hd-kinds` datalist 真实存在；`hd-toast-in` keyframes 真实存在
 *   · 根节点带 `hd-page` 类（accent-color 规则不再是死代码）
 *   · 确认条 sticky；搜索有防抖 + 竞态丢弃
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientSource, REPO_ROOT } from './_helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CLIENT = path.join(REPO_ROOT, 'lib', 'client', 'client.js')
const SRC = clientSource()

// ── 最小 React 替身 ────────────────────────────────────────────────
function makeFakeReact() {
  const h = (type, props, ...children) => {
    const node = {
      type,
      props: props ?? {},
      children: children.flat(Infinity).filter((c) => c !== null && c !== undefined),
    }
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

async function loadClient() {
  const fake = makeFakeReact()
  let captured = null
  globalThis.window = { __ModuleLoader__: { load(spec) { captured = spec } } }
  await import('file:///' + CLIENT.replace(/\\/g, '/') + '?t=' + Date.now() + Math.random())
  assert.ok(captured, 'client.js 应调用 __ModuleLoader__.load')
  return captured.factory((name) => {
    if (name === 'react') return fake
    throw new Error('不认识模块：' + name)
  })
}

const client = await loadClient()
const T = client.__test

function collect(node, type, acc = []) {
  if (!node || typeof node !== 'object') return acc
  if (node.type === type) acc.push(node)
  for (const c of node.children ?? []) collect(c, type, acc)
  return acc
}

function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (typeof node === 'object') return (node.children ?? []).map(textOf).join('')
  return ''
}

const S = new Proxy({}, { get: (_t, k) => ({ __style: String(k) }) })

// ── 按钮类 ─────────────────────────────────────────────────────────

test('所有 h(\'button\') 都带 className: hd-btn（否则没有 hover / focus / 按压反馈）', () => {
  const lines = SRC.split('\n')
  const missing = []
  for (let i = 0; i < lines.length; i++) {
    if (!/h\('button'/.test(lines[i])) continue
    const seg = lines.slice(i, Math.min(i + 12, lines.length)).join('\n')
    // 页签按钮走自己的 hd-tabbtn 类（有专门的 hover/focus 规则），也算合规
    if (!/className:\s*'(?:[^']*hd-btn|[^']*hd-tabbtn)/.test(seg)) {
      missing.push('L' + (i + 1) + ': ' + lines[i].trim().slice(0, 70))
    }
  }
  assert.equal(missing.length, 0, '这些按钮缺 hd-btn 类：\n' + missing.join('\n'))
})

test('大纲按钮/子页签按钮（look / tools / settings / 知识候选队列状态 / 行挑选）都带 hd-btn', () => {
  const parts = path.join(REPO_ROOT, 'src', 'client', 'parts')
  for (const f of ['tab_look.ts', 'tab_tools.ts', 'tab_settings.ts', 'tab_knowledge_review.ts']) {
    const t = fs.readFileSync(path.join(parts, f), 'utf8')
    assert.ok(t.includes("hd-btn"), `${f} 应至少有一处 hd-btn`)
  }
  // 状态筛选按钮（key: s）发生在 map 里，needs 显式单独断言
  const kr = fs.readFileSync(path.join(parts, 'tab_knowledge_review.ts'), 'utf8')
  assert.match(kr, /key: s, className: 'hd-btn', type: 'button'/, '状态筛选按钮应有 hd-btn')
})

// ── Markdown 表格 ──────────────────────────────────────────────────

test('Markdown：把 | a | b | 表格渲染成 table/thead/tbody，不再吐原始竖线文本', () => {
  const md = '| 英文 | 中文 |\n|---|---|\n| Combat | 战斗 |\n| Axe | 斧头 |'
  const tree = T.renderMarkdown(md, S, 'k')
  assert.ok(collect(tree, 'table')[0], '应产出 table')
  assert.ok(collect(tree, 'thead')[0], '应产出 thead')
  assert.ok(collect(tree, 'tbody')[0], '应产出 tbody')
  const ths = collect(tree, 'th')
  assert.equal(ths.length, 2, '表头两格')
  assert.equal(textOf(ths[0]), '英文')
  const rows = collect(tree, 'tbody')[0].children
  assert.equal(rows.length, 2, '两行数据')
  assert.equal(textOf(rows[0]), 'Combat战斗')
  assert.ok(!textOf(tree).includes('|---'), '分隔行不该作为文字出现')
})

test('Markdown：表格单元格里的行内格式（粗体/行内码）照常渲染', () => {
  const md = '| 词 | 数 |\n|---|---|\n| `Normal` | **7** |'
  const tree = T.renderMarkdown(md, S, 'k')
  assert.ok(collect(tree, 'code')[0], '单元格内应为 code')
  assert.ok(collect(tree, 'strong')[0], '单元格内应为 strong')
})

test('Markdown：孤立的竖线行（没有分隔行）仍按普通段落，不被误认成表格', () => {
  const md = '| 不是表格 |\n普通文字'
  const tree = T.renderMarkdown(md, S, 'k')
  assert.equal(collect(tree, 'table').length, 0, '没有分隔行时不该产出 table')
  const p = collect(tree, 'p')[0]
  assert.ok(p && textOf(p).includes('不是表格'), '应作为段落渲染')
})

test('Markdown：表格后面的内容不被吞掉', () => {
  const md = '| a | b |\n|---|---|\n| 1 | 2 |\n\n- 表格后的列表'
  const tree = T.renderMarkdown(md, S, 'k')
  assert.ok(collect(tree, 'ul')[0], '表格后的列表应保留')
  assert.ok(textOf(tree).includes('表格后的列表'))
})

// ── 字面 ** 清理 ───────────────────────────────────────────────────

test('面板界面文案不再含字面 **（纯文本节点不渲染 Markdown）', () => {
  const partsDir = path.join(REPO_ROOT, 'src', 'client', 'parts')
  const hits = []
  for (const f of fs.readdirSync(partsDir).filter((x) => x.endsWith('.ts'))) {
    // Markdown 解析器里 `'**'` 是语法 token，不是界面文案
    if (f === '04_markdown.ts') continue
    const src = fs.readFileSync(path.join(partsDir, f), 'utf8')
    // 去掉块注释与行注释（保留行号：替换成等长空白）
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
      .replace(/(^|[^:])\/\/.*$/gm, (m, pre) => pre + ' '.repeat(m.length - pre.length))
    // 找字符串字面量（' " `）里含字面 ** 的（正则里的 \*\* 带反斜杠，不会命中）
    const lines = code.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]
      if (!/['"`][^'"`]*\*\*[^'"`]*['"`]/.test(l)) continue
      hits.push(`${f}:${i + 1}: ${src.split('\n')[i].trim().slice(0, 90)}`)
    }
  }
  assert.equal(hits.length, 0, '这些界面文案里还有字面 **：\n' + hits.join('\n'))
})

// ── 小修补 ─────────────────────────────────────────────────────────

test('datalist：新建知识的 list="hd-kinds" 有对应的 datalist 元素', () => {
  assert.match(SRC, /h\('datalist',\s*\{\s*id:\s*'hd-kinds'\s*\}/, '应有 id=hd-kinds 的 datalist')
  assert.match(SRC, /list:\s*'hd-kinds'/, '输入框应引用 hd-kinds')
})

test('toast：hd-toast-in 动画的 keyframes 真实存在', () => {
  assert.match(SRC, /@keyframes\s+hd-toast-in\s*\{/, '应有 hd-toast-in keyframes')
  assert.match(SRC, /hd-toast-in\s+160ms/, 'toast 应引用 hd-toast-in')
})

test('根节点带 hd-page 类（checkbox accent-color 规则不再悬空）', () => {
  assert.match(SRC, /className:\s*'hd-page',\s*style:\s*S\.page/, '整页根应有 hd-page')
  assert.match(SRC, /className:\s*'hd-page',\s*style:\s*S\.wrap/, '紧凑根应有 hd-page')
})

test('确认条 sticky 固定在滚动视口顶部', () => {
  assert.match(SRC, /confirmBar:\s*\{[\s\S]{0,600}?position:\s*'sticky'/, 'confirmBar 应 position sticky')
})

test('搜索防抖：scheduleSearch + 计时器 250ms + 序号丢弃过期响应', () => {
  assert.match(SRC, /const scheduleSearch = useCallback/, '应有 scheduleSearch')
  assert.match(SRC, /setTimeout\(\(\) => \{[\s\S]{0,160}?doSearch\(value\)[\s\S]{0,80}?\},\s*250\)/, '应 250ms 防抖')
  assert.match(SRC, /const seq = \+\+searchCtrl\.seq/, '应递增序号')
  assert.match(SRC, /if \(seq !== searchCtrl\.seq\) return/, '过期响应应丢弃')
  assert.match(SRC, /onChange: \(e: any\) => \{[\s\S]{0,120}?scheduleSearch\(e\.target\.value\)/, '输入框 onChange 应走防抖')
})

test('概览：有「去体检 / 去审查」入口；模组界面域有摘要与跳转', () => {
  const parts = path.join(REPO_ROOT, 'src', 'client', 'parts')
  const ov = fs.readFileSync(path.join(parts, 'tab_overview.ts'), 'utf8')
  assert.match(ov, /去体检/); assert.match(ov, /去审查/)
  const mod = fs.readFileSync(path.join(parts, 'tab_mod.ts'), 'utf8')
  assert.match(mod, /看完整界面域分析/)
  assert.match(mod, /同英文不同译/)
})
