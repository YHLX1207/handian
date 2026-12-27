/**
 * UI 优化（2026-10-28）的回归测试。
 *
 * 五项都是「按 UX 规范审查面板后」发现的真实差距：
 *   ④ 长列表分页 —— 回流候选 148 条只显示 40，**静默丢弃 108 条**
 *   ③ 加载态分离 —— 「加载中」与「确实没有」用同一个样式，且空分类永远转不出来
 *   ⑤ diff 符号对比度 —— 0.45 太淡，等于色盲替代方案没起作用
 *   ② 可点击行语义化 —— div+onClick，Tab 跳不到、屏幕阅读器不报可点击
 *   ① 表单标签关联 —— 可见标签有，但 `aria-label`/`id`/`htmlFor` 全为 0，
 *      屏幕阅读器把 19 个设置控件念成同一个「编辑框」
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { clientSource } from './_helpers.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const SRC = clientSource()

// ── ④ 长列表分页 ───────────────────────────────────────────────────

test('④ 分页：三个长列表都走 usePaged（不再静默 slice）', () => {
  for (const [name, pat] of [
    ['回流候选', /slice\(0,\s*pageLearn\.shown\)/],
    ['跨库命中', /slice\(0,\s*pageKbHits\.shown\)/],
    ['备份列表', /slice\(0,\s*pageBackups\.shown\)/],
  ]) {
    assert.match(SRC, pat, `${name} 应改用 pageX.shown`)
  }
})

test('④ 分页：旧的静默截断已清除（40 / 30 / 20 的硬编码不再出现在那三处）', () => {
  assert.doesNotMatch(SRC, /learn\.candidates \|\| \[\]\)\.slice\(0,\s*40\)/, '回流候选应已分页')
  assert.doesNotMatch(SRC, /kbHits\.slice\(0,\s*30\)/, '跨库命中应已分页')
  assert.doesNotMatch(SRC, /backups\.slice\(0,\s*20\)/, '备份列表应已分页')
})

test('④ 分页：四处 pagerBar 都渲染（有「加载更多 / 全部展开」）', () => {
  // 2026-10-31：从 3 处增至 4 处 —— **审核队列也要分页**。
  // 服务端 `GET /api/review` 单次有上限，而页签计数是全量
  // （实测 approved 176 条、接口只回 50），不分页等于静默丢弃 126 条。
  const n = (SRC.match(/pagerBar\(S, page\w+\)/g) || []).length
  assert.equal(n, 4, `应有四处 pagerBar（回流 / 跨库 / 备份 / 审核），实际 ${n}`)
})

test('④ 分页：usePaged 在 total 变化时**收回初始上限**', () => {
  // 不收回的话：展开全部 → 切走 → 回来仍是一屏到底，分页失去意义
  assert.match(SRC, /useEffect\(\(\)\s*=>\s*\{\s*setLimit\(step\)\s*\}/,
    'total 变化时应重置 limit')
})

test('④ 分页：hook 在组件顶层无条件调用（不能放进分支里）', () => {
  const idx = SRC.indexOf('const pageLearn = usePaged(')
  assert.ok(idx > 0, '应有 pageLearn')
  // 三个 hook 应挨在一起，且在 return/分支之外
  const seg = SRC.slice(idx, idx + 400)
  assert.match(seg, /const pageKbHits = usePaged\(/)
  assert.match(seg, /const pageBackups = usePaged\(/)
})

// ── ③ 加载态分离 ───────────────────────────────────────────────────

test('③ 加载态：不再用 S.empty 当「加载中」', () => {
  assert.doesNotMatch(SRC, /style:\s*S\.empty\s*\},\s*'加载中/, '不该再有 S.empty + 加载中')
  assert.doesNotMatch(SRC, /S\.empty\s*\}\s*,\s*'加载中…'\s*\)/, '不该再有裸「加载中…」')
})

test('③ 加载态：有独立的骨架样式与 Skeleton 组件', () => {
  assert.match(SRC, /skeletonWrap:\s*\{/, '应有骨架容器样式')
  assert.match(SRC, /skeletonRow:\s*\{/, '应有骨架条样式')
  assert.match(SRC, /function Skeleton\(/, '应有 Skeleton 组件')
  assert.match(SRC, /@keyframes hd-skeleton-pulse/, '应有脉动动画')
  assert.match(SRC, /prefers-reduced-motion[\s\S]{0,200}hd-skeleton\s*\{\s*animation:\s*none/,
    '应在减少动态下关掉动画')
})

test('③ 加载态：Skeleton 带 aria-busy 与屏幕阅读器文本', () => {
  assert.match(SRC, /'aria-busy':\s*'true'/)
  assert.match(SRC, /srOnly:\s*\{/, '应有视觉隐藏样式')
})

test('③ **空分类 bug**：kbGroups 已加载但分类为空时，显示空态而非「加载中」', () => {
  // 早先：shown 为空一律显示「加载中…」→ 选中空分类永远转不出来
  assert.match(SRC, /kbGroups\.length[\s\S]{0,300}这个分类还没有内容/,
    '空分类应显示空态')
})

test('③ **空知识库 bug**：kbLoaded 区分「加载中」与「真的没有」', () => {
  assert.match(SRC, /const \[kbLoaded, setKbLoaded\] = useState\(false\)/)
  assert.match(SRC, /setKbLoaded\(true\)/, 'loadKbs 成功后应置位')
  assert.match(SRC, /kbLoaded[\s\S]{0,160}还没有注册别的库/, '空时应显示空态')
})

// ── ⑤ diff 符号对比度 ──────────────────────────────────────────────

test('⑤ diff 符号：透明度提高（0.45 太淡，等于色盲替代方案没起作用）', () => {
  const m = /diffSign:\s*\{[\s\S]{0,200}?opacity:\s*([\d.]+)/.exec(SRC)
  assert.ok(m, '应能找到 diffSign 的 opacity')
  const v = Number(m[1])
  assert.ok(v >= 0.7, `opacity 应 ≥ 0.7（实际 ${v}）—— 符号是色盲用户唯一的不依赖颜色的判据`)
})

test('⑤ diff 符号：加粗并禁止选中（+/- 不该被拖选走）', () => {
  assert.match(SRC, /diffSign:[\s\S]{0,220}fontWeight:\s*600/)
  assert.match(SRC, /diffSign:[\s\S]{0,260}userSelect:\s*'none'/)
})

// ── ② 可点击行语义化 ───────────────────────────────────────────────

test('② 可点击行：clickRow 提供 role/tabIndex/键盘处理', () => {
  assert.match(SRC, /function clickRow\(/)
  const seg = SRC.slice(SRC.indexOf('function clickRow('))
  assert.match(seg.slice(0, 1800), /role:\s*'button'/, '应有 role=button')
  assert.match(seg.slice(0, 1800), /tabIndex:\s*0/, '应可 Tab 聚焦')
  assert.match(seg.slice(0, 1800), /onKeyDown:/, '应有键盘处理')
  assert.match(seg.slice(0, 1800), /'Enter'/, 'Enter 应触发')
})

test('② 可点击行：**拖选文字时不触发**（否则想复制一行就跳走了）', () => {
  // 实际写法：取当前选区 → 非空就直接 return，不调 onActivate
  const seg = SRC.slice(SRC.indexOf('function clickRow('), SRC.indexOf('function clickRow(') + 1200)
  assert.match(seg, /getSelection/, '应读当前选区')
  assert.match(seg, /sel\.trim\(\)\s*!==\s*''\)\s*return/,
    '选区非空时应提前返回，不触发打开')
  // 且 return 必须在 onActivate() 之前
  const iRet = seg.search(/sel[\s\S]{0,40}return/)
  const iCall = seg.indexOf('onActivate()')
  assert.ok(iRet > 0 && iCall > 0 && iRet < iCall,
    '判断必须写在 onActivate() 之前，否则拦不住')
})

test('② 可点击行：两处（搜索命中 / 分类浏览）都改用了 clickRow', () => {
  const n = (SRC.match(/=> clickRow\(/g) || []).length
  assert.equal(n, 2, `应有两处 clickRow，实际 ${n}`)
  // 旧的 div+onClick 的 openDoc 行应已消失
  const oldStyle = (SRC.match(/className:\s*'hd-row',\s*style:\s*S\.row,\s*\n\s*onClick:\s*\(\)\s*=>\s*void openDoc/g) || []).length
  assert.equal(oldStyle, 0, '不该再有 div+onClick 的 openDoc 行')
})

test('② 可点击行：有键盘焦点环样式且用 inset 偏移', () => {
  assert.match(SRC, /\.hd-clickable:focus-visible\s*\{/)
  assert.match(SRC, /\.hd-clickable:focus-visible[\s\S]{0,200}outline-offset:\s*-2px/,
    'inset 偏移避免描边压到相邻行')
})

test('② 可点击行：带 aria-label（屏幕阅读器要报「打开 xxx」）', () => {
  const seg = SRC.slice(SRC.indexOf('function clickRow('))
  assert.match(seg.slice(0, 1800), /'aria-label':\s*label/)
})

// ── ① 表单标签关联 ────────────────────────────────────────────────

test('① 标签：**每个** input / textarea 都有 aria-label', () => {
  // 规则化断言：扫源码里所有 h('input') / h('textarea')，逐个查其后 9 行内有无 aria-label。
  // 这样以后**新加**输入框而忘了标签，测试会直接报出来。
  const lines = SRC.split('\n')
  const missing = []
  for (let i = 0; i < lines.length; i++) {
    if (!/h\('(input|textarea)'/.test(lines[i])) continue
    const seg = lines.slice(i, Math.min(i + 9, lines.length)).join('\n')
    if (!/aria-label/.test(seg)) missing.push('L' + (i + 1) + ': ' + lines[i].trim().slice(0, 60))
  }
  assert.equal(missing.length, 0,
    '这些输入框缺 aria-label（屏幕阅读器念不出用途）：\n' + missing.join('\n'))
})

test('① 标签：设置项用 <label htmlFor> 与控件 id 关联', () => {
  const a = SRC.indexOf('const setRow =')
  const b = SRC.indexOf('const st = storage')
  assert.ok(a > 0 && b > a, '应能找到 setRow 区间')
  const seg = SRC.slice(a, b)
  assert.match(seg, /htmlFor:\s*inpId/, '设置项应有 label htmlFor')
  assert.match(seg, /id:\s*inpId/, '控件应有对应 id')
  // 属性名带引号（'aria-describedby'）与不带引号都要能匹配
  assert.match(seg, /'?aria-describedby'?:\s*descId/, '说明文字应被 aria-describedby 引用')
})

test('① 标签：设置项 id 经过净化（键名可能含 . 等非法字符）', () => {
  // 如 `llm.enabled` → `hd-set-llm_enabled`
  assert.match(SRC, /replace\(\/\[\^a-zA-Z0-9_-\]\/g,\s*'_'\)/,
    '键名要净化成合法 id')
})

test('① 标签：设置项可访问名字含键名与说明（不是只读「开/关」）', () => {
  const a = SRC.indexOf('const ariaName =')
  assert.ok(a > 0, '应拼出可访问名字')
  const seg = SRC.slice(a, a + 120)
  assert.match(seg, /it\.key/, '应含键名')
  assert.match(seg, /it\.desc/, '应含说明')
})

test('① 标签：aria-label 覆盖到位（input ≥13 / textarea ≥5）', () => {
  const lines = SRC.split('\n')
  let inp = 0, ta = 0
  for (const l of lines) {
    if (/h\('input'/.test(l)) inp++
    if (/h\('textarea'/.test(l)) ta++
  }
  assert.ok(inp >= 13, 'input 数量应 ≥13（实际 ' + inp + '）')
  assert.ok(ta >= 5, 'textarea 数量应 ≥5（实际 ' + ta + '）')
})
