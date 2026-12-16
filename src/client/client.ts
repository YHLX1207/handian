/**
 * 汉典 · 客户端半边（内嵌面板）。
 *
 * 形态遵循 DSH 官方模板 `templates/decoration/client.js`：
 *   - 注册 lazy factory，id 等于包名
 *   - React 从浏览器模块表 `require('react')`，不重复安装
 *   - 通过 `ctx.slots.inject(ownerKey, () => ctx.slots.register(...))` 挂进 slot
 *   - **不 serve HTML、不 iframe**（官方明令：iframe 拿不到主题 token / locale）
 *
 * 数据来源：宿主注册的 `/handian/api/*`（见 host/route.ts）。
 * 取不到时明确显示原因，不假装有数据。
 *
 * ── 第二轮拓展（2026-10-27）：从「只读阅读器」变成「可操作界面」 ──
 *   ① Markdown 渲染（零依赖，**不用 dangerouslySetInnerHTML**）
 *   ② 审核操作：批准 / 拒绝 / 批量 / 自动批准判定
 *   ③ 结构化 diff 视图（行级 + 词元高亮 + 并排/统一切换）
 *   ④ 版本历史：列表 / 对比 / 回退（回退也是追加）
 *   ⑤ 存储迁移：预检 → 确认 → 迁移
 *   ⑥ 设置：19 项按类型渲染，改完即时生效
 *   ⑦ 导入导出：预演 → 导入；导出可下载
 *   ⑧ 冲突合并：并排看两边 + 填合并正文（空值拒绝）
 *
 * 为什么全写在一个文件：`__ModuleLoader__` 只加载**一个入口**，
 * `factory(require)` 里的 `require` 是宿主模块表（react 等），
 * 不是我的相对路径 —— 拆文件引不进来。
 */

interface Hit {
  slug: string
  title: string
  kind: string
  status: string
  confidence?: string
  snippet?: string
  updatedAt?: string
}

interface DocView {
  slug?: string
  title: string
  body: string
  kind: string
  status: string
  sources?: Array<{ kind: string; ref: string; locator?: string }>
}

interface Proposal {
  id: string
  action: string
  targetSlug: string
  status: string
  origin: string
  reason: string
  baseVersion?: string
  payload: Record<string, unknown>
}

interface Finding {
  check: string
  severity: string
  title: string
  count: number
  items: Array<Record<string, unknown>>
}

interface Candidate {
  en: string
  zh: string
  count: number
  strong: boolean
}

/** diffview 输出的词元片段。 */
interface Seg {
  text: string
  changed: boolean
}

interface DiffRow {
  type: 'add' | 'del' | 'mod'
  left: string | null
  right: string | null
  leftTokens: Seg[]
  rightTokens: Seg[]
}

interface DiffHunk {
  type: 'equal' | 'change' | 'fold'
  leftStart?: number
  rightStart?: number
  lines?: string[]
  rows?: DiffRow[]
  skipped?: number
}

interface StructuredDiff {
  stats: { added: number; removed: number; changed: number }
  hunks: DiffHunk[]
  left: { label: string; total: number }
  right: { label: string; total: number }
}

interface VersionRow {
  stamp: string
  at: string
  note: string
}

/** `/api/changes` 的返回。判据是**内容哈希**，不是修改时间。 */
interface ChangesResult {
  mode: 'git' | 'hash'
  added: string[]
  changed: string[]
  removed: string[]
  total: number
  dirty: number
  since: string
  stats?: { at: string; files: number; mode: string; gitAvailable: boolean; statePath: string }
}

/** `/api/kbs` 里的一个库。 */
interface KbEntry {
  id: string
  name: string
  root: string
  scope: 'user' | 'project'
  exists: boolean
  docs: number
  isDefault: boolean
  isCurrent: boolean
}

interface SettingItem {
  key: string
  value: string
  effective: string
  def: string
  type: 'bool' | 'int' | 'str' | 'list'
  desc: string
  min?: number
  max?: number
  changed: boolean
}

window.__ModuleLoader__.load({
  id: 'handian',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useCallback, useEffect, useMemo } = React

    const KIND_LABEL: Record<string, string> = {
      convention: '约定', decision: '决策', issue: '问题', profile: '模组档案',
      memory: '记忆', todo: '待办', preference: '偏好', wiki: 'Wiki',
    }

    /**
     * 「显示前 N 条 + 加载更多」。
     *
     * 为什么需要：列表动辄上百条 —— **回流候选实测 148 个**，而代码原来是
     * `.slice(0, 40)` **静默丢弃** 108 个（73%）：用户看不到，也没有任何提示，
     * 会以为只有 40 条。分页把这部分变成**可见、可控**。
     *
     * 数据重新加载（`total` 变）时把上限收回初始值 ——
     * 否则「展开全部」之后切走再回来会一屏到底，分页就失去意义了。
     */
    function usePaged(total: number, step = 40) {
      const [limit, setLimit] = useState(step)
      useEffect(() => { setLimit(step) }, [total, step])
      const shown = Math.min(total, Math.max(limit, step))
      return {
        shown,
        total,
        hasMore: total > shown,
        more: useCallback(() => setLimit((n: number) => n + step), [step]),
        all: useCallback(() => setLimit(total), [total]),
      }
    }

    /**
     * 骨架屏（加载态）。
     *
     * 三条灰条 + 脉动，明确表示「内容正在来」——与 `S.empty`（虚线框 + 灰字，
     * 语义是「确实没有」）在**视觉上就能分开**。
     *
     * `aria-busy` + 视觉隐藏的「加载中」文本，让屏幕阅读器也知道在加载。
     */
    function Skeleton(S: Record<string, any>, rows = 3, label = '加载中'): any {
      return h('div', { style: S.skeletonWrap, 'aria-busy': 'true' },
        h('span', { style: S.srOnly }, label),
        Array.from({ length: rows }, (_, i) =>
          h('div', {
            key: i,
            className: 'hd-skeleton',
            style: { ...S.skeletonRow, width: [100, 76, 88, 64][i % 4] + '%' },
          })))
    }

    /**
     * 可点击的整行（语义化成 `role="button"`）。
     *
     * 为什么**不**用原生 `<button>`：行内有 `div`（`S.bar` 做布局），而
     * `<button>` 的内容模型只允许 phrasing content —— `div` 嵌进去是非法 HTML，
     * 部分辅助技术会解析错乱。所以保留 `div`，补 `role` + `tabIndex` + 键盘处理。
     *
     * 早先只有 `onClick`，后果：
     *   · 鼠标能点，但 **Tab 跳不到**、**Enter / Space 没反应**
     *   · 屏幕阅读器只报「文本」，不报「可点击」
     *   · 想**拖选文字复制**时，一松手就触发打开（跳走了）
     *
     * 三条一起修：`role` + `tabIndex` + `onKeyDown`，再加一个「有选中文本就不触发」的判断。
     */
    function clickRow(
      key: string,
      style: Record<string, any>,
      label: string,
      onActivate: () => void,
      ...children: any[]
    ): any {
      const activate = (): void => {
        // 拖选文字时不要打开 —— 否则想复制一行内容就跳走了
        try {
          const sel = (globalThis as any)?.getSelection?.()?.toString?.() ?? ''
          if (typeof sel === 'string' && sel.trim() !== '') return
        } catch { /* 取不到选区就照常触发 */ }
        onActivate()
      }
      return h('div', {
        key,
        className: 'hd-row hd-clickable',
        role: 'button',
        tabIndex: 0,
        'aria-label': label,
        style,
        onClick: activate,
        onKeyDown: (e: any) => {
          if (e?.key === 'Enter' || e?.key === ' ' || e?.key === 'Spacebar') {
            e.preventDefault()
            activate()
          }
        },
      }, ...children)
    }

    /**
     * 分页条：`显示 40 / 148 条　[加载更多] [全部展开]`。
     * 没有更多时返回 `null`（不占位置、不留空行）。
     */
    function pagerBar(S: Record<string, any>, p: ReturnType<typeof usePaged>): any {
      if (!p.hasMore) return null
      return h('div', { style: S.bar },
        h('span', { style: S.meta }, `显示 ${p.shown} / ${p.total} 条`),
        h('button', {
          className: 'hd-btn', style: S.btn, type: 'button', onClick: p.more,
        }, '加载更多'),
        h('button', {
          className: 'hd-btn', style: S.btn, type: 'button', onClick: p.all,
        }, '全部展开'))
    }

    const TABS = [
      { id: 'kb', label: '知识' },
      { id: 'review', label: '审核' },
      { id: 'scan', label: '体检' },
      { id: 'look', label: '对照' },
      { id: 'learn', label: '回流' },
      { id: 'versions', label: '版本' },
      { id: 'changes', label: '变更' },
      { id: 'settings', label: '设置' },
      { id: 'transfer', label: '导入导出' },
      { id: 'stats', label: '统计' },
    ]

    /**
     * DSH 主题令牌。
     *
     * ⚠️ **只用真实存在的名字**。早先我按猜的写
     * （`text-primary` / `border-subtle` / `bg-elevated` / `text-accent`
     * / `text-danger` / `text-success` 这一套），**7 个里 6 个不存在** ——
     * 全部退到硬编码的深色兜底，于是亮色主题下必然是错的颜色。
     *
     * 下面的名字都是从 `app.asar` 里**枚举出来的 120 个别名令牌**中挑的，
     * 并且有测试逐个核对（`tests/theme.test.mjs`）—— 加新令牌前先跑它。
     */
    const T = {
      text: 'var(--dsw-alias-label-primary)',
      textDim: 'var(--dsw-alias-label-tertiary)',
      textWeak: 'var(--dsw-alias-label-caption)',
      err: 'var(--dsw-alias-label-error)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      bg: 'var(--dsw-alias-bg-base)',
      card: 'var(--dsw-alias-bg-layer-1)',
      raise: 'var(--dsw-alias-bg-layer-2)',
      line: 'var(--dsw-alias-border-l2)',
      lineSoft: 'var(--dsw-alias-border-l1)',
      divider: 'var(--dsw-alias-separator-primary)',
      accent: 'var(--dsw-alias-brand-primary)',
      link: 'var(--dsw-alias-link)',
      btnBg: 'var(--dsw-alias-button-elevated-fill)',
      btnOnBg: 'var(--dsw-alias-button-ghost-active-fill)',
      hover: 'var(--dsw-alias-interactive-bg-hover)',
      diffAdd: 'var(--dsw-alias-code-diff-added)',
      diffDel: 'var(--dsw-alias-code-diff-deleted)',
      diffAddBg: 'var(--dsw-alias-file-diff-added-bg)',
      diffDelBg: 'var(--dsw-alias-file-diff-deleted-bg)',
      inlineCode: 'var(--dsw-alias-markdown-inline-code)',
      codeBlock: 'var(--dsw-alias-markdown-code-block)',
      focus: 'var(--dsw-focus-ring-color)',
      mono: 'var(--dsw-font-mono)',
      // ── 语义排版令牌（DSH 自带，简写：字族+字号+字重+行高一次给全）──
      f11: 'var(--dsw-font-xxxs-11)',
      f11b: 'var(--dsw-font-xxxs-strong-11)',
      f12: 'var(--dsw-font-xxs-12)',
      f12b: 'var(--dsw-font-xxs-strong-12)',
      f13: 'var(--dsw-font-xs-13)',
      f13b: 'var(--dsw-font-xs-strong-13)',
      f14: 'var(--dsw-font-s-14)',
      f14b: 'var(--dsw-font-s-strong-14)',
      f20: 'var(--dsw-font-l-20)',
      // ── Markdown 专用排版（DSH 已经定义好了，不必自己算）──
      mdH1: 'var(--dsw-font-markdown-h1)',
      mdH2: 'var(--dsw-font-markdown-h2)',
      mdH3: 'var(--dsw-font-markdown-h3)',
      mdH4: 'var(--dsw-font-markdown-h4)',
      mdBase: 'var(--dsw-font-markdown-base)',
      mdCode: 'var(--dsw-font-markdown-code)',
      mdCodeBlock: 'var(--dsw-font-markdown-code-block)',
      // ── 圆角令牌 ──
      rMd: 'var(--dsw-radius-md)',
      rLg: 'var(--dsw-radius-lg)',
      rXl: 'var(--dsw-radius-xl)',
      rPanel: 'var(--dsw-radius-panel)',
    }

    /**
     * 面板自带的样式表。
     *
     * 为什么需要它：**内联 style 做不了 `:hover` / `:focus` / `::-webkit-scrollbar`**。
     * 没有这几样，按钮点了没反馈、输入框看不出焦点、长列表滚动条是系统粗条 ——
     * 看起来就不像个真界面。
     *
     * 缓动与按压反馈照设计库的 **Modern Dark** 方案：
     *   · `cubic-bezier(0.16, 1, 0.3, 1)`（Expo.out）—— 起步快、收尾稳
     *   · 按压用 `scale(0.97)` 而不是位移：scale **不改变布局边界**，相邻元素不抖
     *   · 边框与滚动条一律用 `color-mix` 叠 alpha，**不写实色灰**（深浅主题各有一边会错）
     *
     * 安全性：这是**常量字符串**，不掺任何数据；用
     * `h('style', null, CSS)` 作为文本子节点插入（React 会把字符串当文本内容），
     * **不用 `dangerouslySetInnerHTML`**。选择器全带 `hd-` 前缀，不外溢到 DSH 自己的界面。
     */
    const PANEL_CSS = `
.hd-btn {
  transition: background 140ms cubic-bezier(0.16, 1, 0.3, 1),
              border-color 140ms cubic-bezier(0.16, 1, 0.3, 1),
              transform 90ms cubic-bezier(0.16, 1, 0.3, 1),
              opacity 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.hd-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.hd-btn:not(:disabled):active { transform: scale(0.97); }
.hd-btn:disabled { opacity: 0.45; cursor: not-allowed; }
.hd-btn:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: 2px;
}
.hd-row { transition: background 120ms cubic-bezier(0.16, 1, 0.3, 1); }
.hd-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
/* 可点击整行的键盘焦点环。用 inset 偏移，避免描边压到相邻行。 */
.hd-clickable:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: -2px;
}
.hd-clickable { cursor: pointer; }
.hd-field {
  transition: border-color 140ms cubic-bezier(0.16, 1, 0.3, 1),
              box-shadow 140ms cubic-bezier(0.16, 1, 0.3, 1);
}
.hd-field:focus {
  border-color: var(--dsw-alias-brand-primary);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--dsw-alias-brand-primary) 18%, transparent);
}
.hd-page input[type=checkbox], .hd-page input[type=radio] {
  accent-color: var(--dsw-alias-brand-primary);
}
.hd-tabbar { overflow-x: auto; overflow-y: hidden; scrollbar-width: none; }
.hd-tabbar::-webkit-scrollbar { display: none; }
.hd-tabbar > button { white-space: nowrap; flex: 0 0 auto; }
.hd-scroll { scrollbar-gutter: stable; scrollbar-width: thin; }
.hd-scroll::-webkit-scrollbar { width: 9px; height: 9px; }
.hd-scroll::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 18%, transparent);
  border-radius: 9px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
.hd-scroll::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary) 32%, transparent);
  background-clip: padding-box;
}
.hd-scroll::-webkit-scrollbar-track { background: transparent; }
@keyframes hd-skeleton-pulse {
  0%, 100% { opacity: 0.75; }
  50%      { opacity: 0.35; }
}
.hd-skeleton { animation: hd-skeleton-pulse 1.5s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .hd-btn, .hd-row, .hd-field { transition: none !important; }
  .hd-btn:not(:disabled):active { transform: none; }
  .hd-skeleton { animation: none; opacity: 0.5; }
}
`

    /** 样式表按「紧凑 / 整页」各算一份，工厂加载时一次算好。 */
    const stylesFor = (() => {
      const cache: Record<string, Record<string, any>> = {}
      return (full: boolean): Record<string, any> => {
        const key = full ? 'full' : 'compact'
        if (cache[key]) return cache[key]!
        cache[key] = buildStyles(full)
        return cache[key]!
      }
    })()

    /**
     * 样式表。
     *
     * 参照 **KnowHub** 的设计语言（同一个宿主、同一套主题令牌、实测可用）：
     *   · 基准字 **14px / 行高 1.6** —— 不是 12px，那样整页像密集表格
     *   · **药丸形控件**（14px 圆角 / 28px 高），不是 6px 圆角的小方块
     *   · **整页骨架**：标题 + 页签固定在上，内容区 960px 居中滚动
     *   · 卡片 12px 圆角、14/16 内边距、`border-l3` 描边
     *   · 淡色底用 `color-mix` 叠在语义色上，不写死 rgba
     *   · 间距走 4 / 8 / 16 / 24 / 32 / 48 节奏
     *
     * 颜色一律取 DSH 令牌（见上面的 `T`）。**不写死 hex** ——
     * 写死就分不出深浅主题，这正是之前「看着难看」的一半原因。
     */
    function buildStyles(full: boolean): Record<string, any> {
      /**
       * 细边框。
       *
       * 设计库明确要求 **"No solid grey borders (rgba only)"** ——
       * 实色描边在深浅主题下总有一边不对。这里用 label-primary 的 9%：
       * 深色主题下是「淡白线」、浅色主题下是「淡黑线」，两边都正好。
       * 等价于 rgba(255,255,255,.09) / rgba(0,0,0,.09)，但跟着主题走。
       */
      const hairline = '1px solid color-mix(in srgb, ' + T.text + ' 9%, transparent)'
      /** 稍强一点的边框（卡片、需要看得出边界的地方）。 */
      const hairlineStrong = '1px solid color-mix(in srgb, ' + T.text + ' 14%, transparent)'

      /** 药丸形控件的基础形状（按钮与页签共用）。 */
      const pill = {
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        height: '28px', padding: '0 12px', borderRadius: '14px',
        font: T.f13, lineHeight: '20px', whiteSpace: 'nowrap' as const,
      }
      /** 徽标形状。 */
      const badge = {
        display: 'inline-block', padding: '1px 8px', borderRadius: '999px',
        font: T.f11, lineHeight: '16px', whiteSpace: 'nowrap' as const,
      }
      const monoBlock = {
        fontFamily: T.mono, font: T.f12, lineHeight: 1.65,
        whiteSpace: 'pre-wrap' as const,
      }
      return {
        // ── 整页骨架（KnowHub 的 page / pageScroll / pageContent 三段式）──
        page: {
          width: '100%', minWidth: 0, height: '100%', minHeight: 0,
          display: 'flex', flexDirection: 'column', overflow: 'hidden',
          color: T.text, background: T.bg, font: T.f14, lineHeight: 1.6,
        },
        pageHead: {
          flex: '0 0 auto', maxWidth: '960px', width: '100%', margin: '0 auto',
          padding: '22px clamp(20px, 4vw, 44px) 0', boxSizing: 'border-box' as const,
        },
        pageScroll: { flex: 1, minHeight: 0, overflow: 'auto' },
        pageContent: {
          maxWidth: '960px', margin: '0 auto',
          padding: '0 clamp(20px, 4vw, 44px) 40px', boxSizing: 'border-box' as const,
        },
        title: { margin: 0, font: T.f20, fontWeight: 600, lineHeight: '28px' },
        subtitle: { marginTop: '4px', font: T.f13, lineHeight: '20px', color: T.textDim },
        headingActions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' as const },

        // ── 容器 ──
        wrap: full
          ? { display: 'flex', flexDirection: 'column', font: T.f14, color: T.text }
          : {
              display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px',
              borderRadius: T.rLg, font: T.f12, color: T.text,
              background: T.card, border: hairline,
            },
        bar: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' as const },

        // ── 页签：药丸，透明底，选中用 interactive-bg-hover ──
        tabBar: {
          display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'nowrap' as const,
          marginTop: '16px', paddingBottom: '8px', borderBottom: '1px solid ' + T.divider,
        },
        tab: {
          ...pill, height: '30px', padding: '0 13px', border: '1px solid transparent',
          background: 'transparent', color: T.textDim, cursor: 'pointer', fontWeight: 400,
        },
        tabOn: {
          ...pill, height: '30px', padding: '0 13px', border: '1px solid transparent',
          background: T.hover, color: T.text, cursor: 'pointer', fontWeight: 600,
        },

        // ── 控件 ──
        input: {
          flex: 1, minWidth: '180px', height: '32px', padding: '0 11px',
          borderRadius: T.rMd, font: T.f13, lineHeight: '20px', outline: 'none',
          background: T.bg, color: T.text, border: hairline,
          boxSizing: 'border-box' as const,
        },
        textarea: {
          width: '100%', minHeight: '96px', padding: '9px 11px', borderRadius: T.rMd,
          font: T.f13, lineHeight: 1.65, resize: 'vertical' as const,
          background: T.bg, color: T.text, border: hairline,
          boxSizing: 'border-box' as const,
        },
        btn: {
          ...pill, border: hairline, background: 'transparent',
          color: T.text, cursor: 'pointer', fontWeight: 400,
        },
        btnOn: {
          ...pill, border: '1px solid ' + T.accent,
          background: 'color-mix(in srgb, ' + T.accent + ' 14%, transparent)',
          color: T.text, cursor: 'pointer', fontWeight: 600,
        },
        btnDanger: {
          ...pill, border: '1px solid color-mix(in srgb, ' + T.err + ' 45%, transparent)',
          background: 'transparent', color: T.err, cursor: 'pointer', fontWeight: 400,
        },

        // ── 列表与卡片 ──
        list: {
          display: 'flex', flexDirection: 'column' as const, gap: '2px',
          overflow: 'auto', maxHeight: full ? 'none' : '300px',
          marginTop: '4px',
        },
        row: {
          padding: '9px 12px', borderRadius: T.rLg, cursor: 'pointer',
          border: '1px solid transparent',
        },
        card: {
          padding: '14px 16px', borderRadius: T.rLg, marginBottom: '10px',
          background: T.card, border: hairline,
          display: 'flex', flexDirection: 'column' as const, gap: '8px',
        },

        // ── 文字 ──
        meta: { color: T.textDim, font: T.f12, lineHeight: '19px' },
        err: {
          padding: '10px 12px', borderRadius: T.rLg, font: T.f12, lineHeight: '19px',
          background: 'color-mix(in srgb, ' + T.err + ' 10%, transparent)',
          border: '1px solid color-mix(in srgb, ' + T.err + ' 35%, transparent)',
          color: T.err, whiteSpace: 'pre-wrap' as const, marginBottom: '10px',
        },
        ok: {
          padding: '10px 12px', borderRadius: T.rLg, font: T.f12, lineHeight: '19px',
          background: 'color-mix(in srgb, ' + T.ok + ' 10%, transparent)',
          border: '1px solid color-mix(in srgb, ' + T.ok + ' 32%, transparent)',
          color: T.ok, whiteSpace: 'pre-wrap' as const, marginBottom: '10px',
        },

        // ── 徽标 ──
        pill: { ...badge, color: T.textDim, border: '1px solid ' + T.line },
        pillAdd: {
          ...badge, color: T.ok,
          border: '1px solid color-mix(in srgb, ' + T.ok + ' 45%, transparent)',
        },
        pillDel: {
          ...badge, color: T.err,
          border: '1px solid color-mix(in srgb, ' + T.err + ' 45%, transparent)',
        },
        pillMod: {
          ...badge, color: T.warn,
          border: '1px solid color-mix(in srgb, ' + T.warn + ' 45%, transparent)',
        },

        // ── 正文阅读区 ──
        body: {
          ...monoBlock, font: T.f13,
          overflow: 'auto', maxHeight: full ? 'none' : '280px',
          padding: '16px 18px', borderRadius: T.rLg,
          background: T.card, border: hairline,
        },

        // ── Markdown ──
        mdWrap: { display: 'flex', flexDirection: 'column' as const, gap: '4px' },
        mdH: {
          1: { font: T.mdH1, margin: '18px 0 6px' },
          2: { font: T.mdH2, margin: '16px 0 6px' },
          3: { font: T.mdH3, margin: '14px 0 5px' },
          4: { font: T.mdH4, margin: '12px 0 4px' },
          5: { font: T.f13b, margin: '10px 0 4px' },
          6: { font: T.f13b, margin: '10px 0 4px', color: T.textDim },
        },
        mdP: { font: T.mdBase, margin: '0 0 8px', whiteSpace: 'pre-wrap' as const },
        mdList: { font: T.mdBase, margin: '0 0 8px', paddingLeft: '22px' },
        mdPre: {
          margin: '8px 0', padding: '12px 14px', borderRadius: T.rLg, overflow: 'auto',
          background: T.codeBlock, border: hairline,
        },
        mdPreCode: { font: T.mdCodeBlock, whiteSpace: 'pre' as const },
        mdCode: {
          font: T.mdCode, padding: '1.5px 6px', borderRadius: T.rMd,
          background: T.inlineCode,
        },
        mdQuote: {
          margin: '8px 0', paddingLeft: '13px', color: T.textDim,
          borderLeft: '3px solid ' + T.line,
        },
        mdLink: { color: T.link, textDecoration: 'underline', textUnderlineOffset: '2px' },
        mdHr: { border: 'none', margin: '16px 0', borderTop: '1px solid ' + T.divider },

        // ── diff ──
        diffBox: {
          overflow: 'auto', maxHeight: full ? '58vh' : '320px', borderRadius: T.rLg,
          background: T.bg, border: hairline,
          fontFamily: T.mono, font: T.f12, lineHeight: 1.65,
        },
        diffLine: { padding: '1px 12px', whiteSpace: 'pre-wrap' as const },
        diffAdd: {
          padding: '1px 12px', whiteSpace: 'pre-wrap' as const,
          background: 'color-mix(in srgb, ' + T.diffAdd + ' 14%, transparent)',
          color: T.diffAdd,
        },
        diffDel: {
          padding: '1px 12px', whiteSpace: 'pre-wrap' as const,
          background: 'color-mix(in srgb, ' + T.diffDel + ' 14%, transparent)',
          color: T.diffDel,
        },
        diffMod: {
          padding: '1px 12px', whiteSpace: 'pre-wrap' as const,
          background: 'color-mix(in srgb, ' + T.diffAdd + ' 9%, transparent)',
        },
        diffEmpty: { padding: '1px 12px', background: T.raise, opacity: 0.45 },
        diffFold: {
          padding: '3px 12px', color: T.textWeak, fontStyle: 'italic',
          background: T.raise, borderTop: '1px solid ' + T.divider,
          borderBottom: '1px solid ' + T.divider,
        },
        diffSplitRow: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1px' },
        /**
         * diff 的 +/- 符号。
         *
         * 为什么不能太淡：diff 用**红绿配色**，色盲用户（约 8% 男性）分不出。
         * 符号是**不依赖颜色的唯一判据** —— 早先 opacity 0.45 太淡，
         * 等于这个替代方案没起作用。0.78 + 加粗，深浅主题下都读得清。
         */
        diffSign: {
          opacity: 0.78, marginRight: '6px',
          fontWeight: 600 as const, userSelect: 'none' as const,
        },
        tokAdd: {
          background: 'color-mix(in srgb, ' + T.diffAdd + ' 34%, transparent)',
          borderRadius: '3px',
        },
        tokDel: {
          background: 'color-mix(in srgb, ' + T.diffDel + ' 34%, transparent)',
          borderRadius: '3px',
        },

        // ── 确认条 ──
        confirmBar: {
          display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' as const,
          padding: '10px 12px', borderRadius: T.rLg, marginBottom: '10px',
          background: 'color-mix(in srgb, ' + T.warn + ' 10%, transparent)',
          border: '1px solid color-mix(in srgb, ' + T.warn + ' 38%, transparent)',
        },
        /**
         * **空态**：虚线框 + 居中灰字，语义是「确实没有」。
         *
         * ⚠️ 不要拿它当加载态用（早先 4 处这么干过）——
         * 那样用户分不清「还在加载」与「查了没有」，
         * 而且它占空态分支，已经有数据时首屏也会闪一下空态文案。
         */
        empty: {
          padding: '36px 16px', borderRadius: T.rLg, textAlign: 'center' as const,
          color: T.textDim, font: T.f13, lineHeight: '22px',
          border: '1px dashed ' + T.line, marginTop: '8px',
        },
        /** **加载态**：骨架灰条（配合 `.hd-skeleton` 的脉动）。 */
        skeletonWrap: {
          display: 'flex', flexDirection: 'column', gap: '8px',
          marginTop: '8px', padding: '4px 0',
        },
        skeletonRow: {
          height: '14px', borderRadius: '7px',
          background: 'color-mix(in srgb, ' + T.text + ' 10%, transparent)',
        },
        /** 只给屏幕阅读器看的文本（视觉隐藏）。 */
        srOnly: {
          position: 'absolute' as const, width: '1px', height: '1px',
          padding: 0, margin: '-1px', overflow: 'hidden',
          clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' as const, border: 0,
        },
        check: { display: 'flex', alignItems: 'center', gap: '7px', cursor: 'pointer' },
      }
    }

    // ── 取数 ────────────────────────────────────────────────────────

    /** GET。失败时把原因带回去，不静默。 */
    async function api(path: string, params?: Record<string, string>): Promise<any> {
      const qs = new URLSearchParams(params || {}).toString()
      const url = path + (qs ? '?' + qs : '')
      const res = await fetch(url, { credentials: 'same-origin' })
      if (!res.ok) {
        throw new Error(
          res.status === 404
            ? '宿主未注册 /handian/api 路由（桌面版可能没有 webServer 服务）'
            : 'HTTP ' + res.status,
        )
      }
      const data = await res.json()
      if (data && data.ok === false) throw new Error(data.error || '接口返回失败')
      return data && typeof data === 'object' && 'value' in data ? data.value : data
    }

    /**
     * POST。
     *
     * ⚠️ 宿主的分发器早先**只传 query、从不读 body**，所有 POST 收到的都是空对象
     * （导入报「没有可导入的内容」、设置写入静默失效）。GET 全正常，
     * 只有 POST 悄悄不生效 —— 已在 host/index.ts 修好。这里照常发 JSON。
     */
    async function post(path: string, body?: Record<string, unknown>): Promise<any> {
      const res = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const data = await res.json()
      if (data && data.ok === false) throw new Error(data.error || '接口返回失败')
      return data
    }

    /**
     * 自诊断上报。
     *
     * 为什么要它：客户端跑在浏览器里，我在命令行看不到控制台，
     * 「面板为什么没出来」只能靠反复让用户试——那是错的做法。
     * 每走一步就往宿主报一次，宿主记进 `.hd/client-report.jsonl`；
     * 我读那个文件就知道浏览器里跑到哪、哪一步失败、错误是什么。
     */
    function report(stage: string, extra?: Record<string, string>): void {
      try {
        const qs = new URLSearchParams({ stage, ...(extra || {}) }).toString()
        void fetch('/handian/api/client-report?' + qs, { credentials: 'same-origin' })
          .catch(() => {})
      } catch { /* 上报失败绝不能影响面板本身 */ }
    }

    // ── Markdown 渲染（零依赖、不执行 HTML）─────────────────────────

    /**
     * 只放行安全链接。
     *
     * 知识正文可能来自导入的第三方文件，里面完全可能有
     * `javascript:` 或 `data:` 开头的「链接」。**只认 http/https/mailto 与站内相对路径**。
     */
    function safeHref(raw: string): string {
      const s = String(raw || '').trim()
      if (!s) return ''
      if (/^\/(?!\/)/.test(s)) return s          // 站内绝对路径
      if (s.startsWith('#')) return s            // 锚点
      if (/^https?:\/\//i.test(s)) return s
      if (/^mailto:/i.test(s)) return s
      return ''                                   // 其余一律不给 href
    }

    /**
     * 行内：`code` / **粗体** / *斜体* / [文字](链接)。
     *
     * ⚠️ 链接的 URL 部分要能吃**一对嵌套括号**：
     * 维基式地址 `https://x/Foo_(bar)` 很常见，用 `[^)]+` 会在第一个 `)` 处截断，
     * 既把链接弄坏、又把残留的 `)` 当正文。用 `(?:[^()]|\([^()]*\))*` 解决。
     */
    function renderInline(text: string, kb: string, S: Record<string, any>): any[] {
      const out: any[] = []
      const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*]+\*)|(\[[^\]]+\]\((?:[^()]|\([^()]*\))*\))/g
      let last = 0
      let m: RegExpExecArray | null
      let n = 0
      while ((m = re.exec(text)) !== null) {
        if (m.index > last) out.push(text.slice(last, m.index))
        const tok = m[0]
        const key = kb + '-' + (n++)
        if (tok.startsWith('`')) {
          out.push(h('code', { key, style: S.mdCode }, tok.slice(1, -1)))
        } else if (tok.startsWith('**')) {
          out.push(h('strong', { key }, renderInline(tok.slice(2, -2), key, S)))
        } else if (tok.startsWith('*')) {
          out.push(h('em', { key }, renderInline(tok.slice(1, -1), key, S)))
        } else {
          const lm = /^\[([^\]]+)\]\(((?:[^()]|\([^()]*\))*)\)$/.exec(tok)
          const href = lm ? safeHref(lm[2]!) : ''
          if (lm && href) {
            out.push(h('a', {
              key, href, target: '_blank', rel: 'noreferrer noopener', style: S.mdLink,
            }, lm[1]))
          } else {
            // 不安全或不合法的链接：只显示文字，不给可点的 href
            out.push(lm ? lm[1] : tok)
          }
        }
        last = m.index + tok.length
      }
      if (last < text.length) out.push(text.slice(last))
      return out
    }

    /**
     * 块级 Markdown → React 元素。
     *
     * **绝不用 `dangerouslySetInnerHTML`**：知识正文里可能有导入进来的任意内容，
     * 拼 HTML 等于把执行权交给它。这里逐行解析、只产出 React 元素，
     * 结构不认识的行按纯文本输出（宁可少渲染，不可执行）。
     */
    function renderMarkdown(text: string, S: Record<string, any>, kb = 'md'): any {
      const src = String(text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      const lines = src.split('\n')
      const blocks: any[] = []
      let i = 0
      let n = 0
      const isList = (l: string): boolean => /^\s*([-*+]|\d+\.)\s+/.test(l)
      const isHeading = (l: string): boolean => /^#{1,6}\s+/.test(l)
      const isQuote = (l: string): boolean => /^>\s?/.test(l)
      const isHr = (l: string): boolean => /^(-{3,}|\*{3,}|_{3,})$/.test(l.trim())

      while (i < lines.length) {
        const line = lines[i]!
        const key = kb + '-' + (n++)

        // 代码块
        if (/^\s*```/.test(line)) {
          const lang = line.replace(/^\s*```/, '').trim()
          const buf: string[] = []
          i++
          while (i < lines.length && !/^\s*```/.test(lines[i]!)) { buf.push(lines[i]!); i++ }
          i++   // 吃掉结束围栏
          blocks.push(h('pre', { key, className: 'hd-scroll', style: S.mdPre },
            h('code', { style: S.mdPreCode }, buf.join('\n'))))
          void lang
          continue
        }
        if (!line.trim()) { i++; continue }
        if (isHr(line)) { blocks.push(h('hr', { key, style: S.mdHr })); i++; continue }

        if (isHeading(line)) {
          const mm = /^(#{1,6})\s+(.*)$/.exec(line)!
          const lv = mm[1]!.length
          blocks.push(h('div', { key, style: S.mdH[lv] ?? S.mdH[6] },
            renderInline(mm[2]!, key, S)))
          i++
          continue
        }

        if (isQuote(line)) {
          const buf: string[] = []
          while (i < lines.length && isQuote(lines[i]!)) {
            buf.push(lines[i]!.replace(/^>\s?/, '')); i++
          }
          blocks.push(h('blockquote', { key, style: S.mdQuote },
            renderMarkdown(buf.join('\n'), S, key)))
          continue
        }

        if (isList(line)) {
          const items: string[] = []
          const ordered = /^\s*\d+\.\s+/.test(line)
          while (i < lines.length && isList(lines[i]!)) {
            items.push(lines[i]!.replace(/^\s*([-*+]|\d+\.)\s+/, '')); i++
          }
          const tag = ordered ? 'ol' : 'ul'
          blocks.push(h(tag, { key, style: S.mdList },
            items.map((t, j) => h('li', { key: key + '-' + j }, renderInline(t, key + '-' + j, S)))))
          continue
        }

        // 普通段落：合并连续非结构行
        const buf: string[] = []
        while (i < lines.length) {
          const l = lines[i]!
          if (!l.trim() || /^\s*```/.test(l) || isHeading(l) || isQuote(l) || isList(l) || isHr(l)) break
          buf.push(l); i++
        }
        if (buf.length) {
          blocks.push(h('p', { key, style: S.mdP },
            renderInline(buf.join('\n'), key, S)))
        } else {
          i++   // 防死循环：任何没吃掉的行都强制前进
        }
      }
      return h('div', { style: S.mdWrap }, blocks)
    }

    // ── diff 视图 ───────────────────────────────────────────────────

    /** 词元片段 → 带高亮的 span。 */
    function renderSegs(segs: Seg[], side: 'left' | 'right', S: Record<string, any>, kb: string): any {
      if (!segs || !segs.length) return null
      return h('span', null, segs.map((s, i) => (
        s.changed
          ? h('span', { key: kb + i, style: side === 'left' ? S.tokDel : S.tokAdd }, s.text)
          : h('span', { key: kb + i }, s.text)
      )))
    }

    /**
     * 结构化差异。
     *
     * 两种模式：
     *   - `split`（并排）：左原右新，逐行对齐，变化处词元高亮
     *   - `unified`（统一）：`-`/`+` 前缀，窄屏更好读
     */
    function DiffView(props: {
      diff: StructuredDiff
      mode: 'split' | 'unified'
      S: Record<string, any>
    }): any {
      const { diff, mode, S } = props
      if (!diff || !Array.isArray(diff.hunks)) {
        return h('div', { style: S.meta }, '没有差异数据')
      }
      const st = diff.stats || { added: 0, removed: 0, changed: 0 }
      const head = h('div', { style: S.bar, key: 'dh' },
        h('span', { style: S.pillAdd }, '+' + st.added),
        h('span', { style: S.pillDel }, '-' + st.removed),
        h('span', { style: S.pillMod }, '~' + st.changed),
        h('span', { style: S.meta },
          `${diff.left?.label ?? '原'} (${diff.left?.total ?? 0} 行) → ` +
          `${diff.right?.label ?? '新'} (${diff.right?.total ?? 0} 行)`),
      )

      const body: any[] = []
      let k = 0
      for (const hunk of diff.hunks) {
        if (hunk.type === 'fold') {
          body.push(h('div', { key: 'f' + k++, style: S.diffFold },
            `⋯ 折叠 ${hunk.skipped ?? 0} 行未变 ⋯`))
          continue
        }
        if (hunk.type === 'equal') {
          for (const l of hunk.lines ?? []) {
            body.push(h('div', { key: 'e' + k++, style: S.diffLine }, l || '\u00a0'))
          }
          continue
        }
        for (const r of hunk.rows ?? []) {
          if (mode === 'unified') {
            if (r.type === 'del' || r.type === 'mod') {
              body.push(h('div', { key: 'u' + k++, style: S.diffDel },
                h('span', { style: S.diffSign }, '-'),
                r.leftTokens?.length ? renderSegs(r.leftTokens, 'left', S, 'ud' + k) : (r.left ?? '')))
            }
            if (r.type === 'add' || r.type === 'mod') {
              body.push(h('div', { key: 'u' + k++, style: S.diffAdd },
                h('span', { style: S.diffSign }, '+'),
                r.rightTokens?.length ? renderSegs(r.rightTokens, 'right', S, 'ua' + k) : (r.right ?? '')))
            }
          } else {
            // 并排：一行里左右各一半
            body.push(h('div', { key: 's' + k++, style: S.diffSplitRow },
              h('div', {
                style: r.type === 'add' ? S.diffEmpty : (r.type === 'del' ? S.diffDel : S.diffMod),
              },
                r.left === null ? '' : (r.leftTokens?.length
                  ? renderSegs(r.leftTokens, 'left', S, 'sl' + k)
                  : r.left)),
              h('div', {
                style: r.type === 'del' ? S.diffEmpty : (r.type === 'add' ? S.diffAdd : S.diffMod),
              },
                r.right === null ? '' : (r.rightTokens?.length
                  ? renderSegs(r.rightTokens, 'right', S, 'sr' + k)
                  : r.right)),
            ))
          }
        }
      }
      if (!body.length) {
        body.push(h('div', { key: 'none', style: S.meta }, '两个版本内容相同'))
      }
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
        head, h('div', { className: 'hd-scroll', style: S.diffBox }, body))
    }

    /**
     * 按「每行取哪边」拼出合并后的正文。
     *
     * ⚠️ 前提：diff **必须不折叠**（`context` 传很大的值）。
     * 折叠块里的未变行不在 `hunks` 里，硬拼会**静默缺一大段** ——
     * 看起来成功、实际内容少了，这比报错危险得多。
     * 所以这里遇到 `fold` 直接返回 null 并说明原因，让调用方拦住。
     *
     * 取边的语义（容易搞反，写清）：
     *   - `add` 行：left 为 null。取 left = **不接受这条新增**
     *   - `del` 行：right 为 null。取 right = **接受这条删除**
     *   - `mod` 行：两边都有。取哪边就得哪边的内容
     */
    function buildMerged(
      diff: StructuredDiff,
      picks: Record<number, 'left' | 'right'>,
      fallback: 'left' | 'right' = 'left',
    ): { text: string | null; why?: string; picked: number } {
      if (!diff || !Array.isArray(diff.hunks)) {
        return { text: null, why: '没有差异数据', picked: 0 }
      }
      const out: string[] = []
      let idx = 0
      for (const hunk of diff.hunks) {
        if (hunk.type === 'fold') {
          return {
            text: null,
            why: `差异被折叠了 ${hunk.skipped ?? 0} 行未变内容，拼不回完整正文；` +
              '要逐行挑选请用不折叠视图',
            picked: idx,
          }
        }
        if (hunk.type === 'equal') {
          for (const l of hunk.lines ?? []) out.push(l)
          continue
        }
        for (const r of hunk.rows ?? []) {
          const pick = picks[idx] ?? fallback
          idx++
          if (pick === 'right') {
            if (r.right !== null) out.push(r.right)
          } else {
            if (r.left !== null) out.push(r.left)
          }
        }
      }
      return { text: out.join('\n'), picked: idx }
    }

    /** 数一数 diff 里有多少个「可挑选的行」。 */
    function countChangeRows(diff: StructuredDiff | null): number {
      if (!diff || !Array.isArray(diff.hunks)) return 0
      let n = 0
      for (const hunk of diff.hunks) {
        if (hunk.type === 'change') n += (hunk.rows ?? []).length
      }
      return n
    }

    /** 深度收集所有元素（diff 挑选里复用）。 */
    function hasFold(diff: StructuredDiff | null): boolean {
      if (!diff || !Array.isArray(diff.hunks)) return false
      return diff.hunks.some((hunk) => hunk.type === 'fold')
    }

    // ── 全局反馈层：toast 浮层 ──────────────────────────────────────
    //
    // 照 KnowHub 的做法（参数也照抄）：**右下角浮起、自动消失、可手动关闭**。
    // 它替代的是「常驻灰条」—— 本面板原来就是那样：操作结果挤在标题行，
    // 会被下一条消息覆盖，而且**要切回首页才看得到**。
    //
    // store 放在 factory 层（模块级），所以多个面板实例共享一组 toast，
    // 不会各弹各的。

    type ToastKind = 'success' | 'error' | 'info'
    interface ToastItem { id: number; text: string; kind: ToastKind }

    const toastState: {
      items: ToastItem[]
      listeners: Set<() => void>
      seq: number
    } = { items: [], listeners: new Set(), seq: 0 }

    const TOAST_LIMIT = 4
    /** 自动消失时间：错误留久一点，让人看清。 */
    const TOAST_TIMEOUT: Record<ToastKind, number> = {
      success: 4000, info: 5000, error: 8000,
    }
    const TOAST_ICON: Record<ToastKind, string> = { success: '✓', error: '!', info: 'i' }

    /** toast 样式（放 factory 层：`position: fixed` 不该随 full/compact 变）。 */
    const S_TOAST: Record<string, any> = {
      host: {
        position: 'fixed', right: '20px', bottom: '20px', zIndex: 80,
        display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px',
        maxWidth: 'min(420px, calc(100vw - 40px))',
        // 容器不吃事件（**不挡底下的内容**），单条自己吃
        pointerEvents: 'none',
      },
      item: {
        pointerEvents: 'auto', display: 'flex', alignItems: 'flex-start', gap: '8px',
        padding: '9px 12px', borderRadius: '10px', border: '1px solid ' + T.line,
        background: T.card, color: T.text, fontSize: '13px', lineHeight: '20px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
        animation: 'hd-toast-in 160ms ease-out',
      },
      error: { borderColor: 'color-mix(in srgb, ' + T.err + ' 45%, transparent)' },
      success: { borderColor: 'color-mix(in srgb, ' + T.accent + ' 42%, transparent)' },
      icon: {
        flexShrink: 0, width: '18px', textAlign: 'center',
        fontSize: '12px', fontWeight: 600, lineHeight: '20px',
      },
      text: { flex: 1, minWidth: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
      close: {
        flexShrink: 0, width: '20px', height: '20px', padding: 0,
        borderRadius: '6px', border: 0, background: 'transparent',
        color: T.textWeak, cursor: 'pointer', fontSize: '11px', lineHeight: '20px',
      },
    }

    function emitToasts(): void {
      for (const l of [...toastState.listeners]) {
        try { l() } catch { /* 订阅方异常不影响其它 */ }
      }
    }

    function removeToast(id: number): void {
      if (!toastState.items.some((x) => x.id === id)) return
      toastState.items = toastState.items.filter((x) => x.id !== id)
      emitToasts()
    }

    /**
     * 推一条提示。**同文案不堆叠** —— 先移除旧的那条再重新计时，
     * 否则连点几次会叠出一串一模一样的。
     * 空文案直接忽略（这样 `toast('')` 等于「不显示」，调用方不必判空）。
     */
    function pushToast(text: string, kind: ToastKind = 'success'): number {
      const content = String(text ?? '').trim()
      if (!content) return 0
      toastState.seq += 1
      const item: ToastItem = { id: toastState.seq, text: content, kind }
      const rest = toastState.items.filter((x) => x.text !== content)
      toastState.items = rest.concat([item]).slice(-TOAST_LIMIT)
      emitToasts()
      if (typeof setTimeout === 'function') {
        setTimeout(() => removeToast(item.id), TOAST_TIMEOUT[kind] ?? 4000)
      }
      return item.id
    }

    /** 浮层组件（挂在面板根节点，`position: fixed` 不受内容区滚动影响）。 */
    function ToastHost(): any {
      const [items, setItems] = useState<ToastItem[]>(toastState.items)
      useEffect(() => {
        const listener = (): void => setItems(toastState.items.slice())
        toastState.listeners.add(listener)
        listener()
        return () => { toastState.listeners.delete(listener) }
      }, [])
      if (!items.length) return null
      return h('div', { style: S_TOAST.host },
        items.map((item) => h('div', {
          key: item.id,
          // 无障碍：错误用 alert/assertive（立刻播报），其余 status/polite
          role: item.kind === 'error' ? 'alert' : 'status',
          'aria-live': item.kind === 'error' ? 'assertive' : 'polite',
          style: {
            ...S_TOAST.item,
            ...(item.kind === 'error' ? S_TOAST.error
              : item.kind === 'success' ? S_TOAST.success : {}),
          },
        },
          h('span', {
            style: {
              ...S_TOAST.icon,
              color: item.kind === 'error' ? T.err : T.textDim,
            },
          }, TOAST_ICON[item.kind]),
          h('span', { style: S_TOAST.text }, item.text),
          h('button', {
            type: 'button', style: S_TOAST.close,
            title: '关闭提示', 'aria-label': '关闭提示',
            onClick: () => removeToast(item.id),
          }, '✕'),
        )),
      )
    }

    /** 侧栏入口图标（收 props.size）。 */
    function HandianIcon(props: any): any {
      const size = typeof props?.size === 'number' && props.size > 0 ? props.size : 20
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.6,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
      },
        h('path', { key: 'a', d: 'M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4Z' }),
        h('path', { key: 'b', d: 'M9 8h6' }),
        h('path', { key: 'c', d: 'M9 12h6' }),
        h('path', { key: 'd', d: 'M9 16h3' }),
      )
    }

    /**
     * 同一个面板，两种挂法：
     *   - `makePanel(false)` → 紧凑槽位，默认收起
     *   - `makePanel(true)`  → 主内容区整页，默认展开
     */
    function makePanel(initialOpen: boolean) {
      return function Panel() {
        const [open, setOpen] = useState(initialOpen)
        const [tab, setTab] = useState('kb')
        const [err, setErr] = useState('')
        const [msg, setMsg] = useState('')
        const [busy, setBusy] = useState(false)

        // 知识
        const [query, setQuery] = useState('')
        const [hits, setHits] = useState<Hit[]>([])
        /** 分类浏览：一次拿全的分组数据（含空分类） */
        const [kbGroups, setKbGroups] = useState<any[]>([])
        /** 当前选中的分类（'all' = 全部）。分类是一排胶囊，点一下切换。 */
        const [kbKindFilter, setKbKindFilter] = useState('all')
        const [doc, setDoc] = useState<DocView | null>(null)

        // 审核
        const [review, setReview] = useState<any>(null)
        const [reviewStatus, setReviewStatus] = useState('pending')
        const [diffId, setDiffId] = useState('')
        const [diffData, setDiffData] = useState<any>(null)
        const [diffMode, setDiffMode] = useState<'split' | 'unified'>('split')
        const [mergeBody, setMergeBody] = useState('')
        /** 逐行挑选：change 行的序号 → 取左还是取右。 */
        const [mergePicks, setMergePicks] = useState<Record<number, 'left' | 'right'>>({})

        // 体检 / 对照 / 回流
        const [scan, setScan] = useState<any>(null)
        /** 体检页的子页签：'main' 体检 / 'incr' 增量 / 'rules' 规则对照 / 'domain' 界面域。 */
        const [scanExtraTab, setScanExtraTab] = useState('main')
        const [incr, setIncr] = useState<any>(null)
        const [rulesData, setRulesData] = useState<any>(null)
        const [modscanData, setModscanData] = useState<any>(null)
        const [lookText, setLookText] = useState('')
        const [lookRes, setLookRes] = useState<any>(null)
        const [learn, setLearn] = useState<any>(null)
        /** 回流页：被勾选要单独入库的候选（存 en）。空数组 = 没勾选 → 全量。 */
        const [learnPick, setLearnPick] = useState<string[]>([])

        // 版本
        const [verSlug, setVerSlug] = useState('')
        const [verList, setVerList] = useState<VersionRow[]>([])
        const [verA, setVerA] = useState('')
        const [verB, setVerB] = useState('@now')
        const [verDiff, setVerDiff] = useState<StructuredDiff | null>(null)

        // 设置（含存储）
        const [settings, setSettings] = useState<SettingItem[]>([])
        const [storage, setStorage] = useState<any>(null)
        const [storageTarget, setStorageTarget] = useState('')
        const [storagePre, setStoragePre] = useState<any>(null)

        // 多知识库
        const [kbs, setKbs] = useState<KbEntry[]>([])
        const [kbStats, setKbStats] = useState<any>(null)
        const [kbForm, setKbForm] = useState({ id: '', root: '', name: '', scope: 'project' })
        const [kbQuery, setKbQuery] = useState('')
        const [kbHits, setKbHits] = useState<any[]>([])
        /**
         * 多知识库列表**是否已加载过**。
         *
         * 为什么不能只看 `kbs.length`：为 0 时可能是「还在加载」也可能是
         * 「真的一个都没注册」。早先一律显示「加载中…」，空库就永远转不出来。
         */
        const [kbLoaded, setKbLoaded] = useState(false)

        // 变更检测
        const [changes, setChanges] = useState<ChangesResult | null>(null)

        // 备份与恢复
        const [backups, setBackups] = useState<any[]>([])
        const [backupPreview, setBackupPreview] = useState<any>(null)

        // ── 长列表分页 ──────────────────────────────────────────────
        // 这几处原来是 `.slice(0, N)` **静默丢弃**剩余条目，用户看不到也没提示。
        // 现在改成显式分页（显示前 N 条 + 加载更多 + 全部展开）。
        // ⚠️ hook 必须**无条件**调用，所以放在这里、不能挪进下面的分支里。
        //
        // ⚠️ 2026-10-31 修：回流页的分页总量原来用 `candidates.length`，
        // 而服务端把它截到 100 → 分页条「显示 40 / 100」，页头却写 148 个，
        // 剩下 48 条既看不到也没提示。现在用服务端回的 `returned`。
        const pageLearn = usePaged(learn?.returned ?? (learn?.candidates || []).length, 40)
        const pageKbHits = usePaged(kbHits.length, 30)
        const pageBackups = usePaged(backups.length, 20)
        /**
         * 审核队列也要分页（2026-10-31 加）。
         *
         * 服务端 `GET /api/review` 默认 `limit=50`，而页签上的计数是**全量**
         * （实测 approved 176 条、接口只回 50）。早先面板把这 50 条全量渲染、
         * 没有分页条、也没有「还有 N 条」提示 —— 第 51 条起既看不到，
         * 「全部批准」也只作用于这 50 条。
         */
        const pageReview = usePaged((review?.proposals || []).length, 20)

        // 任务与提炼（并入统计 / 导入导出页）
        const [tasks, setTasks] = useState<any[]>([])
        /** 任务按状态计数（面板要显示「running 2　failed 1」） */
        const [taskStats, setTaskStats] = useState<Record<string, number> | null>(null)
        // LLM 用量记账
        const [llm, setLlm] = useState<any>(null)
        const [distill, setDistill] = useState<any>(null)
        const [distillText, setDistillText] = useState('')
        const [distillRes, setDistillRes] = useState<any>(null)

        // 反馈（当前打开那篇的「当前态度」）
        const [fbSentiment, setFbSentiment] = useState<boolean | null>(null)

        // 知识编辑（**提交为候选，不直接写库**）
        const [editMode, setEditMode] = useState(false)
        const [editBody, setEditBody] = useState('')
        const [editTitle, setEditTitle] = useState('')
        const [editDiff, setEditDiff] = useState<StructuredDiff | null>(null)

        // 导入导出
        const [importText, setImportText] = useState('')
        const [importRes, setImportRes] = useState<any>(null)
        const [exportRes, setExportRes] = useState<any>(null)

        // 统计
        const [statsData, setStatsData] = useState<any>(null)

        // 确认条：破坏性操作先问一句
        const [confirmAsk, setConfirmAsk] = useState<{ text: string; run: () => void } | null>(null)

        /**
         * 「重试」用的自增键。
         *
         * 切页 effect 的依赖是 `[open, tab]`，出错后点「重试」若只 `setTab(tab)`，
         * tab 没变 → effect 不重跑 → 按钮像没反应。加一个自增键让它可以重新触发。
         */
        const [reloadKey, setReloadKey] = useState(0)

        /**
         * 统一的取数/动作包装。
         *
         * ⚠️ 失败时**必须留下可读的错误**（2026-10-31 修）。
         *
         * 早先 catch 里是 `setErr('')` + 只弹 8 秒 toast —— 后果有两个：
         *   ① `errLine`（`err ? … : null`）**恒为 null**，那条内联错误带是死代码；
         *   ② 各个页签的渲染分支把「有数据」写进了 if 条件（`tab==='scan' && scan`…），
         *      请求一失败 state 仍是 null → 落到最后的兜底分支 → **骨架屏永久转圈**，
         *      8 秒后 toast 消失，界面上再也看不出发生了什么。
         *      实测触发：`POST /api/storage {action:'freeze'}` 之后任何 `rt()` 都抛。
         *
         * 现在：toast 照弹（即时反馈），**同时**把消息留在 `err` 里 ——
         * 既让内联错误带真正工作，也让兜底分支能区分「加载中」与「加载失败」。
         */
        const guard = useCallback(async (fn: () => Promise<void>) => {
          setBusy(true); setErr(''); setMsg('')
          try { await fn() } catch (e) {
            const msg = String((e as Error)?.message ?? e)
            setErr(msg)
            pushToast(msg, 'error')
          } finally { setBusy(false) }
        }, [])

        // ── 取数动作 ──────────────────────────────────────────────

        const doSearch = useCallback((q: string) => guard(async () => {
          const d = await api('/handian/api/search', { q, limit: '40' })
          setHits(d.results || [])
          setDoc(null)
        }), [guard])

        /** 拉分类分组的全部知识（一次请求）。 */
        const loadGroups = useCallback(() => guard(async () => {
          const d = await api('/handian/api/list', { group: '1' })
          setKbGroups(d.groups || [])
        }), [guard])

        const openDoc = useCallback((slug: string) => guard(async () => {
          const d = await api('/handian/api/doc', { slug })
          setDoc(d.document || null)
          setVerSlug(slug)          // 顺手把版本页的目标也设上
          setEditMode(false)
          // 读这篇的「当前态度」（最新一条反馈）
          setFbSentiment(null)
          try {
            const fb = await api('/handian/api/feedback', { slug })
            const rows = fb.forDoc || []
            if (rows.length) setFbSentiment(Boolean(rows[0].helpful))
          } catch { /* 反馈读不到不影响看知识 */ }
        }), [guard])

        const loadReview = useCallback((status: string) => guard(async () => {
          /**
           * `limit` 提到 500（服务端上限之内）并把 `limit` 原样带回，
           * 供分页条判断「是全部拿到了，还是服务端也截了」。
           *
           * 早先固定 50 且没有分页条：页签写「已批 176」，列表只有 50 条，
           * 第 51 条起既看不到也没有提示（2026-10-31 修）。
           */
          const d = await api('/handian/api/review', { status, limit: '500' })
          setReview({ ...d, limit: 500 })
          setReviewStatus(status)
        }), [guard])

        const loadDiff = useCallback((id: string) => guard(async () => {
          // `context` 取大值 = **不折叠**。逐行挑选合并要靠它：
          // 折叠掉的未变行不在 hunks 里，拼不回完整正文。
          const d = await api('/handian/api/review/diff', { id, context: '100000' })
          setDiffData(d)
          setDiffId(id)
          setMergeBody(String(d?.proposed?.body ?? ''))
          setMergePicks({})
        }), [guard])

        /**
         * 单条审批动作。
         *
         * ⚠️ `action` 必须包含 `unreject`（2026-10-31 修）：早先签名只有
         * `'approve' | 'reject'`，而「撤销拒绝」按钮调的是
         * `doReview(p.id, 'unreject')` —— 落进 else 分支，**候选确实退回了待审，
         * toast 却写「已拒绝」**，提示与操作相反。
         */
        const doReview = useCallback((id: string, action: 'approve' | 'reject' | 'unreject', note?: string) =>
          guard(async () => {
            const d = await post('/handian/api/review', {
              action, id, ...(note ? { note } : {}),
            })
            pushToast(
              action === 'approve' ? '已批准'
                : action === 'reject' ? '已拒绝'
                  : '已退回待审',
            )
            if (d.counts) setReview((prev: any) => ({ ...prev, counts: d.counts }))
            setDiffId(''); setDiffData(null)
            await loadReview(reviewStatus)
          }), [guard, loadReview, reviewStatus])

        const doBulk = useCallback((ids: string[], action: 'approve' | 'reject') =>
          guard(async () => {
            const d = await post('/handian/api/review', { action, ids })
            pushToast(`批量${action === 'approve' ? '批准' : '拒绝'}：成功 ${d.ok ?? 0}/${d.total ?? ids.length}`)
            if (d.counts) setReview((prev: any) => ({ ...prev, counts: d.counts }))
            await loadReview(reviewStatus)
          }), [guard, loadReview, reviewStatus])

        /** 冲突处理（三种模式）。 */
        const doResolve = useCallback((mode: 'keep_current' | 'use_proposed' | 'merge') =>
          guard(async () => {
            if (mode === 'merge' && !mergeBody.trim()) throw new Error('合并正文不能为空')
            const d = await post('/handian/api/review/merge', {
              id: diffId,
              mode,
              ...(mode === 'merge' ? { body: mergeBody } : {}),
              note: '面板冲突处理',
            })
            pushToast(
              mode === 'keep_current' ? '已确认保留当前（候选结为拒绝）'
                : mode === 'use_proposed' ? '已整体采用候选'
                  : '已合并：' + d.slug)
            setDiffId(''); setDiffData(null)
            await loadReview(reviewStatus)
          }), [guard, diffId, mergeBody, loadReview, reviewStatus])

        const loadVersions = useCallback((slug: string) => guard(async () => {
          if (!slug.trim()) return
          const d = await api('/handian/api/versions', { slug: slug.trim() })
          setVerList(d.versions || [])
          setVerSlug(slug.trim())
          setVerDiff(null)
        }), [guard])

        const diffVersions = useCallback((a: string, b: string) => guard(async () => {
          const d = await api('/handian/api/versions', { slug: verSlug, a, b })
          setVerDiff(d.diff || null)
          setVerA(a); setVerB(b)
        }), [guard, verSlug])

        const doRestore = useCallback((stamp: string) => guard(async () => {
          const d = await post('/handian/api/versions', { slug: verSlug, stamp })
          pushToast('已回退到 ' + stamp + '（记录为新版本）')
          setVerList(d.versions || [])
          setVerDiff(null)
        }), [guard, verSlug])

        const loadSettings = useCallback(() => guard(async () => {
          const d = await api('/handian/api/settings')
          setSettings(d.items || [])
        }), [guard])

        const saveSetting = useCallback((key: string, value: unknown) => guard(async () => {
          const d = await post('/handian/api/settings', { values: { [key]: value } })
          pushToast('已保存 ' + key + ' = ' + String((d.written || {})[key] ?? value))
          const s = await api('/handian/api/settings')
          setSettings(s.items || [])
        }), [guard])

        const resetSetting = useCallback((key: string) => guard(async () => {
          await post('/handian/api/settings', { action: 'reset', keys: [key] })
          const s = await api('/handian/api/settings')
          setSettings(s.items || [])
          pushToast('已重置 ' + key)
        }), [guard])

        const loadStorage = useCallback(() => guard(async () => {
          setStorage(await api('/handian/api/storage'))
        }), [guard])

        const preflightStorage = useCallback(() => guard(async () => {
          if (!storageTarget.trim()) throw new Error('先填目标目录（绝对路径）')
          const d = await api('/handian/api/storage', { target: storageTarget.trim() })
          setStoragePre(d.preflight || null)
        }), [guard, storageTarget])

        const doMigrate = useCallback(() => guard(async () => {
          const d = await post('/handian/api/storage', {
            action: 'migrate', target: storageTarget.trim(), apply: true,
          })
          pushToast(d.moved ? '已迁移到 ' + d.to + '（重启后生效）' : ('未迁移：' + (d.reason || '')))
          setStoragePre(null)
          await loadStorage()
        }), [guard, storageTarget, loadStorage])

        const doImport = useCallback((dryRun: boolean) => guard(async () => {
          if (!importText.trim()) throw new Error('先粘贴要导入的内容')
          const d = await post('/handian/api/import', { text: importText, dryRun })
          setImportRes(d)
          if (!dryRun) pushToast('导入完成：新建 ' + (d.created || []).length + ' 篇')
        }), [guard, importText])

        const doExport = useCallback((format: 'markdown' | 'json') => guard(async () => {
          const d = await api('/handian/api/export', { format })
          setExportRes({ format, count: d.count, text: d.data ? JSON.stringify(d.data, null, 2) : d.text })
        }), [guard])

        const loadChanges = useCallback(() => guard(async () => {
          setChanges(await api('/handian/api/changes'))
        }), [guard])

        const snapshotChanges = useCallback(() => guard(async () => {
          await post('/handian/api/changes', { action: 'snapshot' })
          setChanges(await api('/handian/api/changes'))
          pushToast('已记录新基线')
        }), [guard])

        const resetChanges = useCallback(() => guard(async () => {
          await post('/handian/api/changes', { action: 'reset' })
          setChanges(await api('/handian/api/changes'))
          pushToast('检查点已清空（下次全算新增）')
        }), [guard])

        const loadKbs = useCallback(() => guard(async () => {
          const d = await api('/handian/api/kbs')
          setKbs(d.kbs || [])
          setKbStats(d.stats || null)
          setKbLoaded(true)
        }), [guard])

        const addKb = useCallback(() => guard(async () => {
          if (!kbForm.id.trim() || !kbForm.root.trim()) {
            throw new Error('库 id 与绝对路径都要填')
          }
          await post('/handian/api/kbs', {
            action: 'add',
            id: kbForm.id.trim(),
            root: kbForm.root.trim(),
            name: kbForm.name.trim() || kbForm.id.trim(),
            scope: kbForm.scope,
          })
          setKbForm({ id: '', root: '', name: '', scope: 'project' })
          await loadKbs()
          pushToast('已注册（只登记，没复制任何文件）')
        }), [guard, kbForm, loadKbs])

        const removeKb = useCallback((id: string) => guard(async () => {
          await post('/handian/api/kbs', { action: 'remove', id })
          await loadKbs()
          pushToast('已注销 ' + id + '（文件一个都没删）')
        }), [guard, loadKbs])

        const useKb = useCallback((id: string) => guard(async () => {
          await post('/handian/api/kbs', { action: 'use', id })
          await loadKbs()
          pushToast('默认库改为 ' + id)
        }), [guard, loadKbs])

        const searchKbs = useCallback(() => guard(async () => {
          const d = await api('/handian/api/kbs', { q: kbQuery })
          setKbHits(d.results || [])
        }), [guard, kbQuery])

        /**
         * 进入编辑态。
         *
         * **不直接写库** —— 编辑的内容会走 `/api/review` 提交为候选，
         * 由人在审核队列里批准。这守着 S1 与「唯一写入口」的规矩。
         */
        const startEdit = useCallback(() => {
          if (!doc) return
          setEditTitle(doc.title || '')
          setEditBody(doc.body || '')
          setEditDiff(null)
          setEditMode(true)
        }, [doc])

        const submitEdit = useCallback(() => guard(async () => {
          if (!doc?.slug) throw new Error('没有打开的知识')
          if (!editBody.trim()) throw new Error('正文不能为空')
          await post('/handian/api/review', {
            action: 'propose',
            slug: doc.slug,
            payload: { title: editTitle.trim() || doc.title, body: editBody },
            note: '面板编辑',
          })
          setEditMode(false)
          pushToast('已提交为候选，去「审核」里批准')
          await loadReview('pending')
        }), [guard, doc, editBody, editTitle, loadReview])

        /**
         * **新建知识**（面板早先只能改已有文档，没法新建一篇）。
         *
         * 走 `create: true` 分支 → 建一条 `create` 候选，批准后才落库（S1）。
         * **必须给来源**（P6）：没有来源的知识不进库，所以界面上把来源做成必填。
         */
        const [newMode, setNewMode] = useState(false)
        const [newTitle, setNewTitle] = useState('')
        const [newBody, setNewBody] = useState('')
        const [newKind, setNewKind] = useState('issue')
        const [newSource, setNewSource] = useState('')

        const submitNew = useCallback(() => guard(async () => {
          if (!newTitle.trim()) throw new Error('标题不能为空')
          if (!newBody.trim()) throw new Error('正文不能为空')
          if (!newSource.trim()) throw new Error('来源不能为空（P6：没有来源的知识不进库）')
          await post('/handian/api/review', {
            action: 'propose',
            create: true,
            payload: {
              title: newTitle.trim(),
              body: newBody,
              kind: newKind,
              sources: [{ kind: 'session', ref: newSource.trim() }],
            },
            note: '面板新建',
          })
          setNewMode(false)
          setNewTitle(''); setNewBody(''); setNewSource('')
          pushToast('已提交为候选，去「审核」里批准')
          await loadReview('pending')
        }), [guard, newTitle, newBody, newKind, newSource, loadReview])

        /** 记一条反馈（**只追加**：改主意就再记一条，不覆盖历史）。 */
        const sendFeedback = useCallback((helpful: boolean) => guard(async () => {
          if (!doc?.slug) throw new Error('没有打开的知识')
          await post('/handian/api/feedback', {
            slug: doc.slug, helpful, note: helpful ? '' : '标为没用',
          })
          setFbSentiment(helpful)
          pushToast(helpful ? '已记为有用' : '已记为没用（可再记一条改回来）')
        }), [guard, doc])

        const loadLlm = useCallback(() => guard(async () => {
          setLlm(await api('/handian/api/llm'))
        }), [guard])

        const loadTasks = useCallback(() => guard(async () => {
          const d = await api('/handian/api/tasks')
          setTasks(d.tasks || [])
          setTaskStats(d.stats || null)
        }), [guard])

        /**
         * 任务控制：取消 / 重试。
         *
         * 取消是**协作式**的 —— 只置标记，执行体自己查 `isCancelled()` 后停下。
         * 所以提示要说「已置取消标记」而不是「已停止」，否则用户会以为立刻停了，
         * 而实际可能还要跑完当前那一次模型调用。
         */
        const taskAction = useCallback(async (action: 'cancel' | 'retry', id: string) => {
          await guard(async () => {
            const d = await post('/handian/api/tasks', { action, id })
            if (action === 'cancel') {
              pushToast(d.cancelled ? '已置取消标记，执行体会尽快停下' : '该任务已完成，无需取消',
                d.cancelled ? 'info' : 'success')
            } else {
              pushToast(d.ok ? `已另起新任务（第 ${d.attempt ?? '?'} 次尝试）` : `重试失败：${d.error}`,
                d.ok ? 'success' : 'error')
            }
            await new Promise((r) => setTimeout(r, 300))
            const fresh = await api('/handian/api/tasks')
            setTasks(fresh.tasks || [])
            setTaskStats(fresh.stats || null)
          })
        }, [guard])

        /**
         * 术语回流「入库」：把候选追加进 `terms_manual.csv`。
         *
         * 补的是断链：早先挖出候选后**没有入库路径**，只能手工复制粘贴 CSV。
         * 服务端会跳过已存在的 en，且**保留原文件的 BOM 与 CRLF**（只追加行）。
         *
         * 写完提醒重建：`terms.csv` 是 `build.py` 的生成物，不重建则 R11 校验
         * 用的是旧术语表。
         */
        const applyLearn = useCallback((pick?: string[]) => guard(async () => {
          // 带 pick 时只入库勾选的；不带则全量（旧行为）
          const d = await post('/handian/api/learn', pick && pick.length ? { pick } : {})
          if (d.ok) {
            // 服务端现在会**自动重建 terms.csv**（2026-10-29 B 方案），成功/失败都要说清
            const rb = d.rebuild || {}
            const base = `已写入 ${d.added ?? 0} 条（跳过已存在 ${d.skipped ?? 0} 条）`
            pushToast(
              rb.ok
                ? `${base}　terms.csv 已自动重建，候选已移除`
                : `${base}　⚠ 自动重建失败：${rb.error ?? '未知'}　请手动跑 python build.py`,
              rb.ok ? 'success' : 'error',
            )
            setLearnPick([])
          } else {
            pushToast(`入库失败：${d.error}`, 'error')
          }
          await new Promise((r) => setTimeout(r, 300))
          setLearn(await api('/handian/api/learn'))
        }), [guard])

        const loadDistill = useCallback(() => guard(async () => {
          setDistill(await api('/handian/api/distill'))
        }), [guard])

        /**
         * 提炼：默认只**预演**（看提示），不调模型。
         *
         * 为什么不直接跑：调用模型要花额度，且默认是关的（`distillEnabled`）。
         * 先让人看清提示与开关状态，再决定要不要真跑。
         */
        const doDistill = useCallback((dryRun: boolean) => guard(async () => {
          if (!distillText.trim()) throw new Error('先粘贴要提炼的文本')
          const d = await post('/handian/api/distill', { text: distillText, dryRun })
          setDistillRes(d)
          pushToast(dryRun ? '已开始预演（结果不落库）' : '提炼已开始，结果看下面的运行记录')
          await loadDistill()
        }), [guard, distillText, loadDistill])

        const downloadExport = useCallback(() => {

          if (!exportRes?.text) return
          try {
            const isJson = exportRes.format === 'json'
            const blob = new Blob([exportRes.text], {
              type: isJson ? 'application/json' : 'text/markdown',
            })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = isJson ? '汉典导出.json' : '汉典导出.md'
            /**
             * 不挂进 DOM：宿主是 Chromium 内核，**分离节点上的 `click()` 也能触发下载**。
             * 而且插件规范明令「不往 document.body 追加节点」（`panel.test.mjs` 有测试守着），
             * 这里保持不追加。
             *
             * ⚠️ `revokeObjectURL` 必须**延后**（2026-10-31 修）：早先是 `click()` 之后
             * 立刻 revoke，浏览器可能还没把 blob 取走就被撤销 —— 下载被取消。
             */
            a.click()
            setTimeout(() => URL.revokeObjectURL(url), 2000)
          } catch (e) {
            // ⚠️ 早先写的是 `(e as Error, 'error').message` —— 逗号运算符，
            // 表达式的值恒为 `'error'`，于是永远提示「下载失败：undefined」。
            pushToast('下载失败：' + String((e as Error)?.message ?? e))
          }
        }, [exportRes])

        // ── 备份与恢复 ──────────────────────────────────────────
        const loadBackups = useCallback(() => guard(async () => {
          const d = await api('/handian/api/backups')
          setBackups(d.backups || [])
        }), [guard])

        /**
         * 体检页的三个补充入口（路由**早就有了**，只是面板没接）：
         *   · **增量**：只报新出现的问题（默认预演，不建候选）
         *   · **规则对照**：18 条规则 ↔ 规范 ↔ 豁免（纯读，不靠模型）
         *   · **界面域**：原始 JSON 的域分布 / 跨域撞词 / 同英文不同译
         */
        const loadIncr = useCallback((dryRun = true) => guard(async () => {
          setIncr(await post('/handian/api/incremental', { dryRun }))
          if (!dryRun) await loadReview('pending')
        }), [guard])

        const loadRules = useCallback(() => guard(async () => {
          setRulesData(await api('/handian/api/rules'))
        }), [guard])

        const loadModscan = useCallback(() => guard(async () => {
          setModscanData(await api('/handian/api/modscan'))
        }), [guard])

        const createBackupNow = useCallback(() => guard(async () => {
          const d = await post('/handian/api/backups', { action: 'create', note: '面板手动备份' })
          setBackups(d.backups || [])
          pushToast('已备份（' + String(d.created?.files ?? 0) + ' 个文件）')
        }), [guard])

        const previewBackupByName = useCallback((name: string) => guard(async () => {
          const d = await api('/handian/api/backups', { name })
          setBackupPreview(d.preview || null)
        }), [guard])

        /**
         * 恢复备份。
         *
         * ⚠️ 恢复会**替换数据库文件**，宿主侧已经把运行时重建了；
         * 面板这边要重新取一遍数据，否则会看到旧内容。
         */
        const restoreBackupByName = useCallback((name: string) => guard(async () => {
          const d = await post('/handian/api/backups', { action: 'restore', name })
          setBackupPreview(null)
          setBackups(d.backups || [])
          pushToast('已恢复「' + name + '」（恢复前已自动再备份一份）')
          // 数据全变了，重取当前页
          setDoc(null); setHits([]); setStatsData(null)
          void loadSettings(); void loadStorage(); void loadKbs()
        }), [guard, loadSettings, loadStorage, loadKbs])


        // ── 切页时按需加载 ─────────────────────────────────────────

        useEffect(() => {
          if (!open) return
          report('tab', { id: tab })
          if (tab === 'kb') { void loadGroups(); if (query.trim()) void doSearch(query) }
          else if (tab === 'review') void loadReview(reviewStatus)
          else if (tab === 'scan') void guard(async () => setScan(await api('/handian/api/scan')))
          else if (tab === 'learn') void guard(async () => setLearn(await api('/handian/api/learn', { minCount: '3' })))
          else if (tab === 'settings') { void loadSettings(); void loadStorage(); void loadKbs(); void loadBackups() }
          else if (tab === 'changes') void loadChanges()
          else if (tab === 'stats') { void guard(async () => setStatsData(await api('/handian/api/stats'))); void loadTasks(); void loadLlm() }
          else if (tab === 'transfer') void loadDistill()
          // `reloadKey` 只用来让「重试」能重新触发这一轮取数（tab 没变时 setTab 不会重跑）
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [open, tab, reloadKey])

        // ── 样式 ───────────────────────────────────────────────────
        // 样式表提到工厂外（见 makeStyles）：它不依赖任何 state，
        // 每次渲染重建六十多个对象纯属白费。这里只按 initialOpen 取一份。
        const S = stylesFor(initialOpen)

        /** 需要二次确认的动作。 */
        const ask = (text: string, run: () => void): void => setConfirmAsk({ text, run })

        // ── 各区块 ─────────────────────────────────────────────────

        /**
         * 页头：左边**标题 + 一行副标题**，右边状态与操作。
         *
         * 参照 KnowHub 的 `pageHeading`：标题 20px/500、副标题 13px 弱色。
         * 之前是一个 `strong` 加几个按钮挤成一行 —— 既没层级也没留白。
         */
        const head = h('div', { key: 'head' },
          h('div', {
            style: {
              display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
              gap: '16px', flexWrap: 'wrap',
            },
          },
            h('div', { key: 'ti' },
              h('h1', {
                key: 't',
                style: initialOpen
                  ? S.title
                  : { margin: 0, font: T.f14, fontWeight: 600, lineHeight: '20px' },
              }, '汉典'),
              initialOpen
                ? h('div', { key: 's', style: S.subtitle },
                    '项目知识库 · 检索 / 审核 / 体检 / 版本 / 设置')
                : null,
            ),
            h('div', { key: 'ac', style: S.headingActions },
              busy ? h('span', { key: 'w', style: S.meta }, '处理中…') : null,
              msg ? h('span', { key: 'm', style: S.meta }, msg) : null,
              initialOpen
                ? null
                : h('button', {
                    key: 'b', className: 'hd-btn', style: S.btn, type: 'button',
                    onClick: () => setOpen(!open),
                  }, open ? '收起' : '展开'),
            ),
          ),
        )

        const tabs = open
          ? h('div', { className: 'hd-tabbar', style: S.tabBar, key: 'tabs' },
              TABS.map((t) => h('button', {
                key: t.id, type: 'button',
                style: tab === t.id ? S.tabOn : S.tab,
                onClick: () => { setTab(t.id); pushToast('') },
              }, t.label)))
          : null

        const errLine = err ? h('div', { key: 'err', style: S.err }, err) : null

        const confirmLine = confirmAsk
          ? h('div', { key: 'cf', style: S.confirmBar },
              h('span', null, confirmAsk.text),
              h('button', {
                className: 'hd-btn',
                style: S.btnDanger, type: 'button',
                onClick: () => { const r = confirmAsk.run; setConfirmAsk(null); r() },
              }, '确定'),
              h('button', {
                className: 'hd-btn',
                style: S.btn, type: 'button',
                onClick: () => setConfirmAsk(null),
              }, '取消'),
            )
          : null

        let content: any = null

        // ① 知识
        if (open && tab === 'kb') {
          if (doc && editMode) {
            // ── 编辑态：改完**提交为候选**，不直接写库（守 S1） ──
            content = h('div', { key: 'ed', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => setEditMode(false) }, '← 取消'),
                h('strong', null, '编辑：' + (doc.title || doc.slug)),
                h('span', { style: S.pillMod }, '提交后会进审核队列'),
              ),
              h('input', {
                id: 'hd-edit-title', name: 'title',
                'aria-label': '文档标题',
                className: 'hd-field',
                style: S.input, value: editTitle,
                placeholder: '标题（留空则用原值）',
                onChange: (e: any) => setEditTitle(e.target.value),
              }),
              h('textarea', {
                id: 'hd-edit-body', name: 'body',
                'aria-label': '文档正文（Markdown）',
                className: 'hd-field',
                style: { ...S.textarea, minHeight: '260px' }, value: editBody,
                onChange: (e: any) => setEditBody(e.target.value),
              }),
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn',
                  style: S.btnOn, type: 'button',
                  onClick: () => ask('提交为候选？不会直接改库，要去「审核」里批准才生效。',
                    () => void submitEdit()),
                }, '提交为候选'),
                h('span', { style: S.meta },
                  `原 ${(doc.body || '').length} 字符 → 新 ${editBody.length} 字符`),
              ),
              h('div', { style: S.meta },
                '**不改库**：编辑内容会作为 update 候选进入审核队列，' +
                '提交时服务端会算结构化差异，你可以在「审核」里并排看再决定。'),
            )
          } else if (doc) {
            content = h('div', { key: 'doc', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => setDoc(null) }, '← 返回'),
                h('strong', null, doc.title),
                h('span', { style: S.meta }, (KIND_LABEL[doc.kind] || doc.kind) + ' · ' + doc.status),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button', onClick: startEdit,
                }, '编辑'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => { setTab('versions'); void loadVersions(String(doc.slug || '')) },
                }, '版本'),
              ),
              h('div', { className: 'hd-scroll', style: S.body }, renderMarkdown(doc.body || '', S, 'doc')),
              (doc.sources && doc.sources.length)
                ? h('div', { style: S.meta }, '来源：' + doc.sources.map((s) => s.ref).join('　'))
                : null,
              // 反馈：只追加，用来事后发现「哪些知识写了没人用」
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '这篇有用吗？'),
                h('button', {
                  className: 'hd-btn',
                  style: fbSentiment === true ? S.btnOn : S.btn, type: 'button',
                  onClick: () => void sendFeedback(true),
                }, '有用'),
                h('button', {
                  className: 'hd-btn',
                  style: fbSentiment === false ? S.btnOn : S.btn, type: 'button',
                  onClick: () => void sendFeedback(false),
                }, '没用'),
                fbSentiment !== null
                  ? h('span', { style: S.meta }, '当前态度：' + (fbSentiment ? '有用' : '没用'))
                  : null,
              ),
            )
          } else {
            /**
             * 知识首页：**搜索 + 一排分类标签 + 列表**。
             *
             * 参照 KnowHub 的 `filterTabs`：分类全部**横排在一处**成为一排胶囊，
             * 点一下就切；不是纵向折叠卡片 —— 折叠卡片要点开才知道里面有什么，
             * 而且占满整屏，看不出「总共有哪几类」。
             *
             * 数据一次拿全（49 篇），切换分类**不再请求**。
             */
            const groups: any[] = kbGroups || []
            const active = kbKindFilter || 'all'
            const totalAll = groups.reduce((s: number, g: any) => s + Number(g.count || 0), 0)
            const nonEmpty = groups.filter((g: any) => Number(g.count) > 0)
            const shown: any[] = active === 'all'
              ? nonEmpty.flatMap((g: any) => g.documents.map((d: any) => ({ ...d, _label: g.label })))
              : (groups.find((g: any) => g.kind === active)?.documents ?? [])

            /** 一排分类胶囊：全部 + 每个非空分类（空分类不占位，避免一排 0）。 */
            const tabs = h('div', { className: 'hd-tabbar', style: { ...S.tabBar, marginTop: '0', paddingBottom: '0', borderBottom: 'none' } },
              h('button', {
                key: 'all', className: 'hd-btn', type: 'button',
                style: active === 'all' ? S.tabOn : S.tab,
                onClick: () => setKbKindFilter('all'),
              }, `全部 ${totalAll}`),
              nonEmpty.map((g: any) => h('button', {
                key: g.kind, className: 'hd-btn', type: 'button',
                style: active === g.kind ? S.tabOn : S.tab,
                onClick: () => setKbKindFilter(g.kind),
              }, `${g.label} ${g.count}`)),
            )

            content = h('div', { key: 'kb', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-q', name: 'q',
                  'aria-label': '检索知识',
                  className: 'hd-field',
                  style: S.input,
                  placeholder: '搜知识（多词按 AND，中文 2 字词也查得到）',
                  value: query,
                  onChange: (e: any) => {
                    setQuery(e.target.value)
                    if (e.target.value.trim()) void doSearch(e.target.value)
                    else { setHits([]); void loadGroups() }
                  },
                }),
                query.trim()
                  ? h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => { setQuery(''); setHits([]); void loadGroups() },
                    }, '清除')
                  : null,
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => { void loadGroups(); void doSearch(query) },
                }, '刷新'),
                // 新建知识（面板早先只能改已有文档，没法新建）
                h('button', {
                  className: 'hd-btn', style: newMode ? S.btnOn : S.btn, type: 'button',
                  title: '新建一条知识（走审核，批准后才落库）',
                  onClick: () => setNewMode(!newMode),
                }, newMode ? '取消新建' : '新建知识'),
              ),

              /*
               * 新建知识表单。
               *
               * 「来源」是**必填** —— P6：没有来源的知识不进库。
               * 界面上不藏这一条，否则用户填完点提交才被拒。
               */
              newMode
                ? h('div', { style: { ...S.card, display: 'flex', flexDirection: 'column', gap: '6px' } },
                    h('div', { style: S.meta }, '新建知识（提交后会进审核队列，批准才落库）'),
                    h('input', {
                      id: 'hd-new-title', name: 'newTitle',
                      'aria-label': '新知识标题',
                      className: 'hd-field', style: S.input,
                      placeholder: '标题（必填）',
                      value: newTitle,
                      onChange: (e: any) => setNewTitle(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('label', { htmlFor: 'hd-new-kind', style: S.meta }, '类型'),
                      h('input', {
                        id: 'hd-new-kind', name: 'newKind',
                        'aria-label': '知识类型',
                        className: 'hd-field',
                        style: { ...S.input, flex: '0 1 140px' },
                        list: 'hd-kinds',
                        value: newKind,
                        onChange: (e: any) => setNewKind(e.target.value),
                      }),
                      h('span', { style: S.meta }, '如 issue / convention / decision / memory'),
                    ),
                    h('textarea', {
                      id: 'hd-new-body', name: 'newBody',
                      'aria-label': '新知识正文',
                      className: 'hd-field',
                      style: { ...S.textarea, minHeight: '140px' },
                      placeholder: '正文（必填，支持 Markdown）',
                      value: newBody,
                      onChange: (e: any) => setNewBody(e.target.value),
                    }),
                    h('input', {
                      id: 'hd-new-source', name: 'newSource',
                      'aria-label': '来源（必填，P6）',
                      className: 'hd-field', style: S.input,
                      placeholder: '来源（必填）如：原始文件/3807750510.json 第 12 行',
                      value: newSource,
                      onChange: (e: any) => setNewSource(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn', style: S.btnOn, type: 'button',
                        onClick: () => void submitNew(),
                      }, '提交候选'),
                      h('span', { style: S.meta }, 'P6：没有来源的知识不进库'),
                    ),
                  )
                : null,

              // 搜索时才把分类栏换成「搜索结果」说明；平时分类常驻
              query.trim()
                ? h('div', { className: 'hd-scroll', style: S.list },
                    hits.length
                      ? hits.map((x) => clickRow(
                          x.slug, S.row, '打开：' + String(x.title ?? x.slug),
                          () => void openDoc(x.slug),
                          h('span', { style: S.pill }, KIND_LABEL[x.kind] || x.kind),
                          ' ',
                          h('strong', null, x.title),
                          x.snippet ? h('div', { style: S.meta }, x.snippet) : null,
                        ))
                      : h('div', { style: S.empty }, '没有命中。换个更短的词试试。'),
                  )
                : h('div', { key: 'browse', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                    tabs,
                    h('div', { className: 'hd-scroll', style: S.list },
                      shown.length
                        ? shown.map((d: any) => clickRow(
                            d.slug, S.row, '打开：' + String(d.title ?? d.slug),
                            () => void openDoc(d.slug),
                            h('div', { style: S.bar },
                              h('span', { style: S.pill },
                                active === 'all' ? String(d._label) : (KIND_LABEL[d.kind] || d.kind)),
                              h('span', null, d.title),
                              d.status !== 'approved'
                                ? h('span', { style: S.pillMod }, d.status === 'draft' ? '草稿' : d.status)
                                : null,
                              h('span', { style: S.meta }, String(d.updatedAt).slice(0, 10)),
                            ),
                          ))
                        : kbGroups.length
                          // 分类数据已拿到、但这个分类真的没内容 —— 那是**空态**不是加载态。
                          // 早先这里一律显示「加载中…」，选中空分类就永远转不出来。
                          ? h('div', { style: S.empty }, '这个分类还没有内容。')
                          : Skeleton(S, 4, '正在加载知识列表'),
                    ),
                    h('div', { style: S.meta },
                      `共 ${totalAll} 篇　${nonEmpty.length} 个分类` +
                      (active === 'all' ? '' : `　当前：${groups.find((g: any) => g.kind === active)?.label ?? active}`)),
                  ),
            )
          }
        }

        // ② 审核（含操作按钮 / diff / 冲突合并）
        else if (open && tab === 'review' && review) {
          const c = review.counts || {}
          const statusBtns = ['pending', 'conflict', 'approved', 'rejected'].map((s) =>
            h('button', {
              key: s, type: 'button',
              style: reviewStatus === s ? S.btnOn : S.btn,
              onClick: () => { setDiffId(''); setDiffData(null); void loadReview(s) },
            }, ({ pending: '待审', conflict: '冲突', approved: '已批', rejected: '已拒' } as any)[s] +
               ' ' + (c[s] ?? 0)))

          const proposals: Proposal[] = review.proposals || []
          const pendingIds = proposals.filter((p) => p.status === 'pending').map((p) => p.id)

          // 有 diff 在看 → 显示对比 + 操作
          if (diffData) {
            const isConflict = String(diffData?.proposal?.status ?? '') === 'conflict'
            content = h('div', { key: 'df', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => { setDiffId(''); setDiffData(null) },
                }, '← 返回'),
                h('strong', null, String(diffData?.proposed?.title || diffData?.current?.title || '候选对比')),
                h('button', {
                  className: 'hd-btn',
                  style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',
                  onClick: () => setDiffMode('split'),
                }, '并排'),
                h('button', {
                  className: 'hd-btn',
                  style: diffMode === 'unified' ? S.btnOn : S.btn, type: 'button',
                  onClick: () => setDiffMode('unified'),
                }, '统一'),
                isConflict
                  ? h('span', { style: S.pillDel }, '冲突：目标已被改动')
                  : null,
              ),
              DiffView({ diff: diffData.diff, mode: diffMode, S }),
              isConflict
                ? h('div', { style: S.card },
                    // ── 逐行挑选 ──────────────────────────────────
                    (() => {
                      const total = countChangeRows(diffData.diff)
                      if (!total) {
                        return h('div', { style: S.meta }, '两边内容完全相同，直接合并即可。')
                      }
                      if (hasFold(diffData.diff)) {
                        return h('div', { style: S.err },
                          '差异里有折叠块，拼不回完整正文 —— 请用「用当前/用候选」整体取一边。')
                      }
                      const rows: any[] = []
                      let idx = 0
                      for (const hunk of (diffData.diff?.hunks ?? [])) {
                        if (hunk.type === 'change') {
                          for (const r of (hunk.rows ?? [])) {
                            const i = idx++
                            const pick = mergePicks[i] ?? 'left'
                            const sideBtn = (side: 'left' | 'right', label: string): any =>
                              h('button', {
                                key: side,
                                style: pick === side ? S.btnOn : S.btn,
                                type: 'button',
                                onClick: () => setMergePicks({ ...mergePicks, [i]: side }),
                              }, label)
                            rows.push(h('div', { key: 'pk' + i, style: S.card },
                              h('div', { style: S.bar },
                                h('span', { style: S.meta }, `#${i + 1}`),
                                sideBtn('left', '取当前'),
                                sideBtn('right', '取候选'),
                              ),
                              h('div', {
                                style: pick === 'right' ? S.diffAdd : S.diffDel,
                              }, (pick === 'right' ? r.right : r.left) ?? '（无）'),
                            ))
                          }
                        }
                      }
                      const built = buildMerged(diffData.diff, mergePicks, 'left')
                      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
                        h('div', { style: S.bar },
                          h('strong', null, `逐行挑选（${total} 行可挑）`),
                          h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => {
                              const all: Record<number, 'left' | 'right'> = {}
                              for (let i = 0; i < total; i++) all[i] = 'left'
                              setMergePicks(all)
                            },
                          }, '全取当前'),
                          h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => {
                              const all: Record<number, 'left' | 'right'> = {}
                              for (let i = 0; i < total; i++) all[i] = 'right'
                              setMergePicks(all)
                            },
                          }, '全取候选'),
                          h('button', {
                            className: 'hd-btn',
                            style: S.btnOn, type: 'button',
                            onClick: () => {
                              if (built.text === null) { pushToast(built.why || '拼装失败', 'error'); return }
                              setMergeBody(built.text)
                              pushToast('已按选择生成合并正文，可在下面继续手改')
                            },
                          }, '按选择生成'),
                        ),
                        h('div', { style: S.meta },
                          `默认「取当前」；已生成内容有 ${built.text === null ? '—' : built.text.split('\n').length} 行`),
                        h('div', { style: { ...S.list, maxHeight: '260px' } }, rows),
                      )
                    })(),

                    h('div', { style: { ...S.meta, marginTop: '6px' } },
                      '也可直接手改下面的正文。**不能留空**。'),
                    h('textarea', {
                      id: 'hd-merge-body', name: 'mergeBody',
                      'aria-label': '合并后的正文（不能留空）',
                      className: 'hd-field',
                      style: { ...S.textarea, minHeight: '160px' }, value: mergeBody,
                      onChange: (e: any) => setMergeBody(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('span', { style: S.meta }, '三种处理方式：'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => ask(
                          '确认保留当前内容？候选会被结为「拒绝」，但日志会记下这是**处理过**的决定。',
                          () => void doResolve('keep_current')),
                      }, '保留当前'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => ask(
                          '整体采用候选？当前内容会被候选正文覆盖。',
                          () => void doResolve('use_proposed')),
                      }, '采用候选'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnOn, type: 'button',
                        onClick: () => {
                          if (!mergeBody.trim()) { pushToast('合并正文不能为空', 'error'); return }
                          void doResolve('merge')
                        },
                      }, '按上面的正文合并'),
                    ),
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => setMergeBody(String(diffData?.current?.body ?? '')),
                      }, '正文填当前'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => setMergeBody(String(diffData?.proposed?.body ?? '')),
                      }, '正文填候选'),
                    ),
                  )
                : h('div', { style: S.bar },
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnOn, type: 'button',
                      onClick: () => ask('批准这条候选？会写入知识库。', () => void doReview(diffId, 'approve')),
                    }, '批准'),
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnDanger, type: 'button',
                      onClick: () => ask('拒绝这条候选？', () => void doReview(diffId, 'reject')),
                    }, '拒绝'),
                  ),
            )
          } else {
            content = h('div', { key: 'rv', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              h('div', { style: S.bar }, statusBtns),
              pendingIds.length > 1
                ? h('div', { style: S.bar },
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnOn, type: 'button',
                      onClick: () => ask(`批量批准这 ${pendingIds.length} 条？`, () => void doBulk(pendingIds, 'approve')),
                    }, `全部批准 (${pendingIds.length})`),
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnDanger, type: 'button',
                      onClick: () => ask(`批量拒绝这 ${pendingIds.length} 条？`, () => void doBulk(pendingIds, 'reject')),
                    }, `全部拒绝 (${pendingIds.length})`),
                  )
                : null,
              h('div', { className: 'hd-scroll', style: S.list },
                proposals.length
                  ? proposals.slice(0, pageReview.shown).map((p) => h('div', { key: p.id, className: 'hd-row', style: S.row },
                      h('div', {
                        style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
                      },
                        h('span', { style: S.pill }, p.action),
                        h('strong', null, String(p.payload?.title || p.targetSlug || '(无标题)')),
                        p.status === 'conflict'
                          ? h('span', { style: S.pillDel }, '冲突')
                          : null,
                      ),
                      h('div', { style: S.meta }, p.origin + (p.reason ? ' · ' + p.reason : '')),
                      h('div', { style: S.bar },
                        h('button', {
                          className: 'hd-btn',
                          style: S.btn, type: 'button',
                          onClick: () => void loadDiff(p.id),
                        }, '看差异'),
                        p.status === 'pending'
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnOn, type: 'button',
                              onClick: () => ask('批准这条候选？', () => void doReview(p.id, 'approve')),
                            }, '批准')
                          : null,
                        p.status === 'pending'
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnDanger, type: 'button',
                              onClick: () => ask('拒绝这条候选？', () => void doReview(p.id, 'reject')),
                            }, '拒绝')
                          : null,
                        /**
                         * 撤销拒绝（误点「拒绝」后的救法）。
                         *
                         * 补的是**没有任何回退入口**：`approve()` 拒非 `pending`
                         * 状态，也没有别的 API 能回 pending —— 误拒后只能重提一个
                         * 新候选（留下两条并存）或直接改库。
                         */
                        (p.status === 'rejected' || p.status === 'conflict')
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btn, type: 'button',
                              title: '退回待审，重新进入审核队列',
                              onClick: () => ask(
                                '把这条退回待审？\n\n' +
                                '它会重新出现在「待审」队列里，可以再决定批准还是拒绝。\n' +
                                '原来的「已拒」记录会保留在审核日志里（只追加，不抹掉历史）。',
                                () => void doReview(p.id, 'unreject')),
                            }, '撤销拒绝')
                          : null,
                      ),
                    ))
                  : h('div', { style: S.empty }, '这一栏没有候选。体检与增量会往这里产出。'),
                // 分页条：服务端 limit=500，超过就靠它；同时把「页签计数 vs 实际拿到」的差说清楚
                proposals.length > 20 ? pagerBar(S, pageReview) : null,
                (c[reviewStatus] ?? 0) > proposals.length
                  ? h('div', { style: S.meta },
                      `⚠️ 本栏共 ${c[reviewStatus]} 条，本次只取到 ${proposals.length} 条` +
                      `（服务端单次上限 500）。剩余的请先处理已取到的，或按需缩小范围。`)
                  : null,
              ),
            )
          }
        }

        // ③ 体检（含三个补充子页签：增量 / 规则对照 / 界面域）
        else if (open && tab === 'scan' && scan) {
          /**
           * 子页签按钮：**路由早就有了，只是面板一直没接**。
           * 三个都是「体检/质量」的自然延伸，放同页比开新大页签更合理。
           *
           * ⚠️ 写成**块体**而不是单表达式箭头：`(a): T => <表达式>` 这种
           * 「箭头 + 返回类型 + 单表达式」在 `stripTypeScriptTypes` 下会让
           * 后面的解析错乱（实测报 `Expression expected`）。块体最稳。
           */
          const subTab = (id: string, label: string, onClick: () => void): any => {
            return h('button', {
              key: id, className: 'hd-btn', type: 'button',
              style: scanExtraTab === id ? S.tabOn : S.tab,
              onClick: () => { setScanExtraTab(id); onClick() },
            }, label)
          }

          const subBar = h('div', { style: S.bar },
            subTab('main', '体检', () => { }),
            subTab('incr', '增量', () => void loadIncr(true)),
            subTab('rules', '规则对照', () => void loadRules()),
            subTab('domain', '界面域', () => void loadModscan()),
          )

          if (scanExtraTab === 'incr') {
            const r = incr || {}
            content = h('div', { key: 'incr', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void loadIncr(true),
                }, '预演（不建候选）'),
                h('button', {
                  className: 'hd-btn', style: S.btnOn, type: 'button',
                  onClick: () => ask('真跑增量体检？\n\n只把**新出现**的问题写进审核队列（老问题不重复塞）。',
                    () => void loadIncr(false)),
                }, '真跑'),
                r.dryRun !== undefined
                  ? h('span', { style: S.meta }, r.dryRun ? '上次：预演' : '上次：真跑')
                  : null,
              ),
              incr
                ? h('div', null,
                    h('div', { style: S.meta },
                      `新问题 ${(r.new ?? r.newFindings ?? 0)} 个　已知 ${r.known ?? 0}　` +
                      `已消失 ${(r.vanished || []).length}　本次建候选 ${(r.created || []).length}`),
                    r.note ? h('div', { style: S.meta }, String(r.note)) : null,
                    h('div', { style: S.meta }, '状态：' + JSON.stringify(r.status ?? {})),
                  )
                : Skeleton(S, 2, '正在跑增量体检'),
            )
          } else if (scanExtraTab === 'rules') {
            content = h('div', { key: 'rules', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              rulesData
                ? h('div', { className: 'hd-scroll', style: S.list },
                    (rulesData.rows || []).map((x: any) => h('div', { key: x.id, style: S.card },
                      h('div', { style: S.bar },
                        h('span', {
                          style: x.level === 'error' ? S.pillDel : (x.level === 'warn' ? S.pillMod : S.pill),
                        }, String(x.id)),
                        h('strong', null, String(x.name ?? '')),
                        h('span', { style: S.meta }, String(x.level ?? '')),
                      ),
                      h('div', { style: S.meta }, String(x.check ?? '')),
                      h('div', { style: S.meta }, '规范：' + String(x.doc ?? '')),
                    )))
                : Skeleton(S, 4, '正在加载规则对照'),
            )
          } else if (scanExtraTab === 'domain') {
            /**
             * 「界面域」子页签。
             *
             * ⚠️ 2026-10-31 修：这里原来读 `modscanData.translated / .untranslated /
             * .domains` —— 而 `/handian/api/modscan` 返回的是
             * `totals.{translated,missing}` 与 `byFile[].domains`（见 route.ts）。
             * 顶层没有那三个键，于是**永远显示「已译 0 / 未译 0」、域分布卡片永远空**，
             * 而服务端算好的 `sameEnDiffZh`（同英文不同译文）面板压根没接。
             *
             * 现在：总数读 `totals`，域分布从 `byFile[].domains` 汇总，
             * 并补上「同英文不同译文」这一栏 —— 那才是判断语境分化的直接证据。
             */
            const t = modscanData?.totals || {}
            const domCount = new Map<string, number>()
            for (const b of (modscanData?.byFile || [])) {
              for (const d of (b.domains || [])) domCount.set(d, (domCount.get(d) ?? 0) + 1)
            }
            const domList = [...domCount.entries()].sort((a, b) => b[1] - a[1])
            const variants = modscanData?.sameEnDiffZh || []
            content = h('div', { key: 'dom', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              modscanData
                ? h('div', { className: 'hd-scroll', style: S.list },
                    h('div', { style: S.card },
                      h('div', { style: S.meta },
                        `${modscanData.files ?? 0} 文件 / ${t.mods ?? 0} 模组 / ${t.entries ?? 0} 条　` +
                        `已译 ${t.translated ?? 0}　未译 ${t.missing ?? 0}　域 ${t.domains ?? 0} 种`),
                      ...domList.slice(0, 40).map(([d, n]) =>
                        h('div', { key: d, style: S.meta }, `${d}：出现在 ${n} 个文件`)),
                    ),
                    variants.length
                      ? h('div', { style: S.card },
                          h('div', { style: S.meta },
                            `同英文不同译文 ${variants.length} 组（语境分化的实证，可直接喂术语域模型）`),
                          ...variants.slice(0, 20).map((x: any, i: number) =>
                            h('div', { key: 'v' + i, style: S.meta },
                              `${x.en}　→　` +
                              (x.variants || []).map((v: any) => `「${v.zh}」×${v.count}`).join('  |  '))))
                      : null,
                    (modscanData.crossDomain || []).length
                      ? h('div', { style: S.card },
                          h('div', { style: S.meta },
                            `跨域撞词 ${(modscanData.crossDomain || []).length} 个（翻译前必须查语料）`),
                          ...(modscanData.crossDomain || []).slice(0, 30).map((x: any, i: number) =>
                            h('div', { key: i, style: S.meta }, `${x.en}　→ ${(x.domains || []).join(' / ')}`))
                        )
                      : null,
                  )
                : Skeleton(S, 4, '正在分析界面域'),
            )
          } else {
            content = h('div', { key: 'sc', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              subBar,
              h('div', { style: S.meta }, `${scan.entries} 条目 / ${scan.files} 文件 / ${scan.elapsedMs} ms`),
              ...(scan.findings || []).map((f: Finding) => h('div', { key: f.check + f.title },
                // 标题里已含「N 组 / 涉及 M 条目」；`f.count` 与服务端 `detail` 也带上，
                // 否则命中 40 处只列 6 条、也不说总数（2026-10-31 修）
                h('div', { style: { marginTop: '4px' } }, h('strong', null, f.title)),
                f.detail ? h('div', { style: S.meta }, String(f.detail)) : null,
                h('div', { className: 'hd-scroll', style: S.list },
                  f.items.slice(0, 6).map((it: any, i: number) => h('div', { key: i, style: S.meta },
                    it.en
                      ? `${it.en}　` + (it.variants || []).map((v: any) => `「${v.zh}」×${v.count}`).join('  |  ')
                      : `${it.file || ''}　${it.n || ''} 条`))),
                f.items.length > 6
                  ? h('div', { style: S.meta }, `… 另有 ${f.items.length - 6} 条（本次只列前 6 条）`)
                  : null,
              )),
            )
          }
        }

        // ④ 对照
        else if (open && tab === 'look') {
          content = h('div', { key: 'lk', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.bar },
              h('input', {
                className: 'hd-field',
                'aria-label': '要查的英文（查原版语料 / 术语库 / 我们的译法）',
                id: 'hd-look', name: 'look',
                style: S.input, placeholder: '输入英文，查三方依据',
                value: lookText,
                onChange: (e: any) => setLookText(e.target.value),
                onKeyDown: (e: any) => {
                  if (e.key === 'Enter' && lookText.trim()) {
                    void guard(async () => setLookRes(await api('/handian/api/look', { text: lookText })))
                  }
                },
              }),
              h('button', {
                className: 'hd-btn',
                style: S.btn, type: 'button',
                onClick: () => guard(async () => {
                  if (!lookText.trim()) return
                  setLookRes(await api('/handian/api/look', { text: lookText }))
                }),
              }, '查'),
            ),
            lookRes
              ? h('div', { className: 'hd-scroll', style: S.body }, renderMarkdown(String(lookRes.text || lookRes.verdict || ''), S, 'look'))
              : h('div', { style: S.meta }, '查一个英文词：原版语料怎么译 / 术语库怎么规定 / 我们以前怎么译。'),
          )
        }

        // ⑤ 回流
        else if (open && tab === 'learn' && learn) {
          const w = learn.write || {}
          const wouldAdd = Number(w.wouldAdd ?? 0)
          const pickedN = learnPick.length
          content = h('div', { key: 'ln', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
            h('div', { style: S.bar },
              h('span', { style: S.meta }, `回流候选 ${learn.total} 个（高频、译法唯一、未入库）`),
              // 「入库」是补上的断链：早先挖出候选后只能手工复制粘贴 CSV
              learn.total > 0
                ? h('button', {
                    className: 'hd-btn',
                    style: (pickedN > 0 || wouldAdd > 0 ? S.btnOn : S.btn), type: 'button',
                    title: pickedN > 0
                      ? `只把这 ${pickedN} 条勾选的写进 terms_manual.csv`
                      : '把这批候选追加进 20_术语库/terms_manual.csv（已存在的会自动跳过）',
                    onClick: () => ask(
                      pickedN > 0
                        ? `把勾选的 ${pickedN} 条写进 terms_manual.csv？\n\n已存在的会自动跳过；写入保留原文件 BOM 与换行风格。`
                        : `把这批候选写进 terms_manual.csv？\n\n` +
                          `会新增 ${wouldAdd} 条，跳过已存在的 ${w.skipped ?? 0} 条。\n` +
                          `写入会**保留原文件的 BOM 状态与换行风格**，只追加行。\n\n` +
                          `写完记得跑：python build.py 重建 terms.csv，再跑三个目录回归。`,
                      () => void (pickedN > 0 ? applyLearn(learnPick) : applyLearn()),
                    ),
                  }, pickedN > 0
                    ? `入库选中 ${pickedN} 条`
                    : (wouldAdd > 0 ? `入库 ${wouldAdd} 条` : '全部已入库'))
                : null,
              pickedN > 0
                ? h('button', {
                    className: 'hd-btn', style: S.btn, type: 'button',
                    title: '取消全部勾选',
                    onClick: () => setLearnPick([]),
                  }, '清空勾选')
                : null,
            ),
            w.error
              ? h('div', { style: S.err }, `检查写入条件失败：${String(w.error)}`)
              : null,
            h('div', { className: 'hd-scroll', style: S.list },
              (learn.candidates || []).slice(0, pageLearn.shown).map((r: Candidate, i: number) => h('div', {
                key: i, className: 'hd-row', style: S.row,
              },
                // 勾选框：勾了就只入库选中的（2026-10-29 加）
                h('input', {
                  type: 'checkbox',
                  checked: learnPick.includes(r.en),
                  'aria-label': `选择 ${r.en}`,
                  onChange: () => setLearnPick((cur) =>
                    cur.includes(r.en) ? cur.filter((x) => x !== r.en) : [...cur, r.en]),
                }),
                h('span', { style: S.pill }, r.strong ? '强' : '弱'),
                ` ${r.count}×　${r.en} → ${r.zh}`,
              ))),
            // 分页条：原来是静默丢 108 条，现在明确告诉用户还有多少、可展开
            pagerBar(S, pageLearn),
          )
        }

        // ⑥ 版本
        else if (open && tab === 'versions') {
          const vsel = (stamp: string): void => {
            if (!verA || (verA && verB !== '@now')) {
              setVerA(stamp)
              void diffVersions(stamp, '@now')
            } else {
              void diffVersions(verA, stamp)
            }
          }
          content = h('div', { key: 'vr', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.bar },
              h('input', {
                className: 'hd-field',
                'aria-label': '知识 slug（在「知识」里打开一篇会自动填）',
                id: 'hd-ver-slug', name: 'slug',
                style: S.input, placeholder: '知识 slug（在「知识」里打开一篇会自动填）',
                value: verSlug,
                onChange: (e: any) => setVerSlug(e.target.value),
                onKeyDown: (e: any) => { if (e.key === 'Enter') void loadVersions(verSlug) },
              }),
              h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadVersions(verSlug) }, '查历史'),
            ),
            verList.length
              ? h('div', { className: 'hd-scroll', style: S.list },
                  verList.map((v) => h('div', { key: v.stamp, className: 'hd-row', style: S.row },
                    h('div', { style: S.bar },
                      h('strong', null, String(v.stamp).slice(0, 19)),
                      h('span', { style: S.meta }, v.note || ''),
                      h('button', {
                        className: 'hd-btn',
                        style: verA === v.stamp ? S.btnOn : S.btn, type: 'button',
                        onClick: () => vsel(v.stamp),
                      }, '对比'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnDanger, type: 'button',
                        onClick: () => ask(`回退到 ${v.stamp}？当前内容会先存一个恢复点。`,
                          () => void doRestore(v.stamp)),
                      }, '回退'),
                    ),
                  )))
              : h('div', { style: S.meta },
                  verSlug ? '这篇没有历史版本。' : '填 slug 或从「知识」里打开一篇。'),
            verDiff
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                  h('div', { style: S.bar },
                    h('button', {
                      className: 'hd-btn',
                      style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('split'),
                    }, '并排'),
                    h('button', {
                      className: 'hd-btn',
                      style: diffMode === 'unified' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('unified'),
                    }, '统一'),
                    h('span', { style: S.meta }, `${verA} → ${verB}`),
                  ),
                  DiffView({ diff: verDiff, mode: diffMode, S }))
              : null,
          )
        }

        // ⑥½ 变更检测
        else if (open && tab === 'changes') {
          const ch = changes
          const list = (arr: string[] | undefined, label: string, style: any): any =>
            (arr && arr.length)
              ? h('div', { style: S.card },
                  h('div', { style: { ...S.meta, marginBottom: '3px' } }, `${label} ${arr.length} 个`),
                  ...arr.slice(0, 40).map((f, i) =>
                    h('div', { key: label + i, style: { ...S.meta, ...style } }, f)),
                  arr.length > 40
                    ? h('div', { style: S.meta }, `… 另有 ${arr.length - 40} 个`)
                    : null,
                )
              : null

          content = h('div', { key: 'ch', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.bar },
              h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadChanges() }, '刷新'),
              h('button', {
                className: 'hd-btn',
                style: S.btnOn, type: 'button',
                onClick: () => ask('把当前状态记为基线？之后的改动都相对它算。',
                  () => void snapshotChanges()),
              }, '记录基线'),
              h('button', {
                className: 'hd-btn',
                style: S.btnDanger, type: 'button',
                onClick: () => ask('清空检查点？下次会把所有文件当新增。', () => void resetChanges()),
              }, '重置'),
            ),
            ch
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                  h('div', { style: S.meta },
                    `判据 ${ch.mode === 'git' ? 'git（加成）' : '内容哈希'}　` +
                    `共 ${ch.total} 个文件　变 ${ch.dirty} 个` +
                    (ch.since ? `　基线 ${String(ch.since).slice(0, 19)}` : '　（还没有基线）')),
                  ch.git?.available
                    ? h('div', { style: S.meta },
                        'Git：' + String(ch.git.branch) + ' @ ' + String(ch.git.head) +
                        '　工作区改动 ' + (ch.git.dirty || []).length + ' 个' +
                        '（**仅作参考，判定仍以内容哈希为准**）')
                    : h('div', { style: S.meta }, '本工程不是 git 仓库，用内容哈希判断 —— 同样准确'),
                  ch.dirty === 0
                    ? h('div', { style: S.ok }, '自上次基线以来没有任何改动')
                    : null,
                  list(ch.added, '新增', { color: T.ok }),
                  list(ch.changed, '改动', { color: T.warn }),
                  list(ch.removed, '删除', { color: T.err }),
                )
              : Skeleton(S, 3, '正在加载变更记录'),
            h('div', { style: S.meta },
              '判据是**内容哈希**（不是修改时间）—— 触碰文件、复制粘贴、Git 检出都会改时间但不改内容。'),
          )
        }

        // ⑦ 设置（+ 存储迁移）
        else if (open && tab === 'settings') {
          const setRow = (it: SettingItem): any => {
            /**
             * 把设置项与它的输入框**程序化关联**起来。
             *
             * 为什么需要：可见标签本来就有（左边 `code` 键名 + 右边中文说明），
             * 但**没有任何程序化关联** —— 实测 `aria-label` 0 处、`id` 0 处、
             * `htmlFor` 0 处。于是屏幕阅读器把 19 个控件都念成一样的「编辑框」，
             * 分不出是「自动批准阈值」还是「注入预算」。
             *
             * 做法：给控件 `id`，用 `<label htmlFor>` 指过去；
             * 说明文字用 `aria-describedby` 带上（读作「xxx，编辑框，当前……说明」）。
             *
             * 键名可能含 `.` 或其它字符（如 `llm.enabled`），要净化成合法 id。
             */
            const inpId = 'hd-set-' + String(it.key).replace(/[^a-zA-Z0-9_-]/g, '_')
            const descId = inpId + '-desc'
            // 屏幕阅读器读到的名字：键名 + 说明（比单读「开」「关」有用得多）
            const ariaName = `${it.key}：${it.desc || ''}`.trim()

            const label = h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
              // 用 <label htmlFor> 关联（点键名也能聚焦到控件）
              h('label', { htmlFor: inpId, style: { display: 'inline-flex', alignItems: 'center', cursor: 'pointer' } },
                h('code', { style: S.mdCode }, it.key)),
              it.changed ? h('span', { style: S.pillMod }, '已改') : null,
              h('span', { id: descId, style: S.meta }, it.desc),
            )
            const ctl = ((): any => {
              if (it.type === 'bool') {
                return h('label', { style: S.check },
                  h('input', {
                    id: inpId, name: it.key,
                    type: 'checkbox',
                    checked: String(it.value) === 'true',
                    // 外层 label 的文本只有「开/关」，会被读成那个 —— 明确给个名字
                    'aria-label': ariaName,
                    'aria-describedby': descId,
                    onChange: (e: any) => void saveSetting(it.key, e.target.checked),
                  }),
                  h('span', { style: S.meta }, String(it.value) === 'true' ? '开' : '关'))
              }
              if (it.type === 'int') {
                return h('div', { style: S.bar },
                  h('input', {
                    id: inpId, name: it.key,
                    type: 'number', style: { ...S.input, minWidth: '90px', flex: '0 0 90px' },
                    'aria-label': ariaName,
                    'aria-describedby': descId,
                    defaultValue: it.value,
                    min: it.min, max: it.max,
                    onBlur: (e: any) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v) && String(v) !== it.value) void saveSetting(it.key, v)
                    },
                  }),
                  h('span', { style: S.meta },
                    it.min !== undefined ? `范围 ${it.min}–${it.max}` : ''))
              }
              return h('input', {
                id: inpId, name: it.key,
                'aria-label': ariaName,
                'aria-describedby': descId,
                className: 'hd-field',
                style: S.input, defaultValue: it.value,
                placeholder: it.type === 'list' ? '逗号分隔' : '',
                onBlur: (e: any) => {
                  if (e.target.value !== it.value) void saveSetting(it.key, e.target.value)
                },
              })
            })()
            return h('div', { key: it.key, style: S.card },
              label, ctl,
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '默认 ' + it.def),
                it.changed
                  ? h('button', {
                      className: 'hd-btn',
                      style: S.btn, type: 'button',
                      onClick: () => void resetSetting(it.key),
                    }, '恢复默认')
                  : null,
              ),
            )
          }

          const st = storage
          content = h('div', { key: 'se', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.meta }, '设置（19 项，改完立即生效）'),
            ...settings.map(setRow),

            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '存储位置'),
              h('div', { style: S.meta },
                '派生态（索引/版本/备份/审核/任务）。知识正文永远在知识库根下，搬家不会动它。'),
            ),
            st
              ? h('div', { style: S.card },
                  h('div', null, '当前位置：' + String(st.storageRoot || '')),
                  h('div', { style: S.meta },
                    '来源 ' + String(st.source || '?') + ' · ' +
                    String(st.files ?? 0) + ' 文件 · ' +
                    (Number(st.bytes ?? 0) / 1024).toFixed(0) + ' KB'),
                  h('div', { style: S.meta },
                    st.counts ? ('知识 ' + st.counts.docs + ' / 候选 ' + st.counts.proposals +
                      ' / 指纹 ' + st.counts.findings) : ''),
                  // ── 逐项占用 ──────────────────────────────────────
                  // 总数字看不出「谁占得最多、能不能清」。实测 backups/ 一度占 63%，
                  // 而汇总只显示一个总数 —— 所以这里按项列出（大项在前）。
                  (st.breakdown && st.breakdown.length)
                    ? h('div', { style: { marginTop: '6px' } },
                        h('div', { style: S.meta }, '各项占用（大项在前）：'),
                        h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '190px' } },
                          st.breakdown.map((b: any) => h('div', {
                            key: b.name, className: 'hd-row', style: S.row,
                          },
                            h('span', {
                              style: b.optional ? S.pill : S.pillMod,
                            }, b.optional ? '可清' : '保留'),
                            ' ',
                            h('strong', null, String(b.name)),
                            h('span', { style: S.meta },
                              `　${b.files} 文件　${(Number(b.bytes) / 1024).toFixed(1)} KB` +
                              (b.note ? `　${b.note}` : '')),
                          )),
                        ),
                      )
                    : null,
                  h('div', { style: S.bar },
                    h('input', {
                      className: 'hd-field',
                      'aria-label': '存储迁移的目标目录（绝对路径，且必须是空目录）',
                      id: 'hd-storage-target', name: 'storageTarget',
                      style: S.input, placeholder: '目标目录（绝对路径，且必须是空目录）',
                      value: storageTarget,
                      onChange: (e: any) => setStorageTarget(e.target.value),
                    }),
                    h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void preflightStorage() }, '预检'),
                  ),
                  storagePre
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                        ...(storagePre.checks || []).map((ck: any, i: number) =>
                          h('div', { key: i, style: ck.ok ? S.meta : S.err },
                            (ck.ok ? '✓ ' : '✗ ') + ck.name + (ck.detail ? '　' + ck.detail : ''))),
                        storagePre.ok
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnDanger, type: 'button',
                              onClick: () => ask('迁移派生态到新目录？会先自动备份，校验通过才切指针。',
                                () => void doMigrate()),
                            }, `确认迁移（${storagePre.files} 文件 / ${(storagePre.bytes / 1024).toFixed(0)} KB）`)
                          : h('div', { style: S.err }, '预检未通过，不能迁移'),
                      )
                    : null,
                )
              : h('div', { style: S.meta }, '加载存储状态…'),

            // ── 多知识库 ──────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '多知识库'),
              h('div', { style: S.meta },
                '注册表在知识库根（hd-kbs.yml）。**只登记不复制** —— 每篇知识只有一份正文；' +
                '跨库检索是分别读、合并结果。'),
            ),
            kbs.length
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                  kbs.map((k) => h('div', {
                    key: k.id,
                    style: { ...S.card, opacity: k.exists ? 1 : 0.55 },
                  },
                    h('div', { style: S.bar },
                      h('strong', null, k.name || k.id),
                      h('span', { style: S.pill }, k.scope === 'user' ? '可跨项目' : '本项目'),
                      k.isDefault ? h('span', { style: S.pillMod }, '默认') : null,
                      k.isCurrent ? h('span', { style: S.pill }, '当前库') : null,
                      !k.exists ? h('span', { style: S.pillDel }, '路径不存在') : null,
                      h('span', { style: S.meta }, `${k.docs} 篇`),
                    ),
                    h('div', { style: S.meta }, k.root),
                    h('div', { style: S.bar },
                      k.isDefault
                        ? null
                        : h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => void useKb(k.id),
                          }, '设为默认'),
                      k.isCurrent
                        ? null
                        : h('button', {
                            className: 'hd-btn',
                            style: S.btnDanger, type: 'button',
                            onClick: () => ask(`注销「${k.id}」？只是不再登记，文件一个都不删。`,
                              () => void removeKb(k.id)),
                          }, '注销'),
                    ),
                  )),
                )
              : kbLoaded
                ? h('div', { style: S.empty }, '还没有注册别的库。')
                : Skeleton(S, 2, '正在加载知识库列表'),
            h('div', { style: S.card },
              h('div', { style: S.meta }, '注册另一个库'),
              h('div', { style: S.bar },
                h('input', {
                  className: 'hd-field',
                  'aria-label': '新知识库的 id（英文小写，用于注册表键）',
                  id: 'hd-kb-id', name: 'kbId',
                  style: { ...S.input, flex: '0 1 90px' }, placeholder: 'id',
                  value: kbForm.id,
                  onChange: (e: any) => setKbForm({ ...kbForm, id: e.target.value }),
                }),
                h('input', {
                  className: 'hd-field',
                  'aria-label': '新知识库的根目录（绝对路径）',
                  id: 'hd-kb-root', name: 'kbRoot',
                  style: S.input, placeholder: '/绝对/路径/到/另一个/知识库',
                  value: kbForm.root,
                  onChange: (e: any) => setKbForm({ ...kbForm, root: e.target.value }),
                }),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button', onClick: () => void addKb(),
                }, '注册'),
              ),
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-kb-name', name: 'kbName',
                  'aria-label': '新知识库的显示名（可选）',
                  className: 'hd-field',
                  style: { ...S.input, flex: '0 1 120px' }, placeholder: '显示名（可选）',
                  value: kbForm.name,
                  onChange: (e: any) => setKbForm({ ...kbForm, name: e.target.value }),
                }),
                h('label', { style: S.check },
                  h('input', {
                    id: 'hd-kb-scope', name: 'kbScope',
                    'aria-label': '可跨项目共享（注册为 user 作用域）',
                    type: 'checkbox',
                    checked: kbForm.scope === 'user',
                    onChange: (e: any) => setKbForm({
                      ...kbForm, scope: e.target.checked ? 'user' : 'project',
                    }),
                  }),
                  h('span', { style: S.meta }, '可跨项目共享'),
                ),
              ),
            ),
            (() => {
              if (!kbs.length) return null
              const others = kbs.filter((k) => !k.isCurrent && k.exists)
              if (!others.length) return null
              return h('div', { style: S.card },
                h('div', { style: S.meta }, '跨库检索（分别读、合并结果，结果带来源库）'),
                h('div', { style: S.bar },
                  h('input', {
                    className: 'hd-field',
                    'aria-label': '跨库检索的关键词（多词按 AND）',
                    id: 'hd-kb-query', name: 'kbQuery',
                    style: S.input, placeholder: '关键词（多词按 AND）',
                    value: kbQuery,
                    onChange: (e: any) => setKbQuery(e.target.value),
                    onKeyDown: (e: any) => { if (e.key === 'Enter') void searchKbs() },
                  }),
                  h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void searchKbs() }, '跨库搜'),
                ),
                kbHits.length
                  ? h('div', null,
                      h('div', { className: 'hd-scroll', style: S.list },
                        kbHits.slice(0, pageKbHits.shown).map((r: any, i: number) => h('div', {
                          key: i, className: 'hd-row', style: S.row,
                        },
                          h('span', { style: S.pill }, String(r.sourceKb ?? '?')),
                          ' ',
                          h('strong', null, String(r.title ?? '')),
                          h('div', { style: S.meta }, String(r.kind ?? '')),
                        ))),
                      pagerBar(S, pageKbHits))
                  : h('div', { style: S.meta }, '没有跨库结果。'),
              )
            })(),

            // ── 备份与恢复 ────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '备份与恢复'),
              h('div', { style: S.meta },
                '备份的是**派生态**（索引/审核/版本/任务）。恢复前会自动再备份一份当前状态，' +
                '恢复错了用那份再恢复即可。'),
            ),
            h('div', { style: S.bar },
              h('button', {
                className: 'hd-btn', style: S.btn, type: 'button',
                onClick: () => void loadBackups(),
              }, '刷新'),
              h('button', {
                className: 'hd-btn', style: S.btnOn, type: 'button',
                onClick: () => void createBackupNow(),
              }, '现在备份一份'),
            ),
            backups.length
              ? h('div', null,
                  h('div', { className: 'hd-scroll', style: S.list },
                    backups.slice(0, pageBackups.shown).map((b: any) => h('div', {
                      key: b.name, style: S.card,
                    },
                    h('div', { style: S.bar },
                      h('strong', null, String(b.name).replace('backup_', '')),
                      b.restorable
                        ? h('span', { style: S.pillAdd }, '可恢复')
                        : h('span', { style: S.pillDel }, '无数据库'),
                      h('span', { style: S.meta },
                        String(b.files) + ' 文件 / ' + (Number(b.bytes) / 1024).toFixed(0) + ' KB'),
                    ),
                    b.counts
                      ? h('div', { style: S.meta },
                          '知识 ' + b.counts.docs + ' / 候选 ' + b.counts.proposals +
                          ' / 指纹 ' + b.counts.findings)
                      : null,
                    b.note ? h('div', { style: S.meta }, String(b.note)) : null,
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn', style: S.btn, type: 'button',
                        onClick: () => void previewBackupByName(b.name),
                      }, '预览'),
                      b.restorable
                        ? h('button', {
                            className: 'hd-btn', style: S.btnDanger, type: 'button',
                            onClick: () => ask(
                              '恢复到「' + b.name + '」？\n\n会用这份备份覆盖当前索引/审核/版本；' +
                              '恢复前会先自动备份当前状态。',
                              () => void restoreBackupByName(b.name)),
                          }, '恢复')
                        : null,
                    ),
                  ))),
                  pagerBar(S, pageBackups))
              : h('div', { style: S.empty }, '还没有备份。点「现在备份一份」即可。'),
            backupPreview
              ? h('div', { style: S.card },
                  h('div', { style: S.bar },
                    h('strong', null, '预览：' + String(backupPreview.name)),
                    h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => setBackupPreview(null),
                    }, '关闭'),
                  ),
                  h('div', { style: S.meta },
                    String(backupPreview.files) + ' 文件 / ' +
                    (Number(backupPreview.bytes) / 1024).toFixed(0) + ' KB'),
                  backupPreview.counts
                    ? h('div', { style: S.meta },
                        '恢复后将是：知识 ' + backupPreview.counts.docs +
                        ' / 候选 ' + backupPreview.counts.proposals +
                        ' / 指纹 ' + backupPreview.counts.findings)
                    : h('div', { style: S.err }, String(backupPreview.warning || '没有可恢复的数据库')),
                )
              : null,
          )
        }

        // ⑧ 导入导出
        else if (open && tab === 'transfer') {
          content = h('div', { key: 'tf', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.card },
              h('strong', null, '导入'),
              h('div', { style: S.meta },
                'Markdown 或 JSON。**默认落草稿**；同名跳过；同正文异 slug 也判重。先预演再导入。'),
              h('textarea', {
                className: 'hd-field',
                style: S.textarea, value: importText,
                'aria-label': '粘贴要导入的 Markdown 或 JSON',
                id: 'hd-import-text', name: 'importText',
                placeholder: '粘贴 Markdown（支持 <!-- hd:doc --> 与普通 frontmatter）或 JSON',
                onChange: (e: any) => setImportText(e.target.value),
              }),
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void doImport(true) }, '预演'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btnOn, type: 'button',
                  onClick: () => ask('真的导入？导入的条目会进审核队列（草稿状态）。',
                    () => void doImport(false)),
                }, '导入'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => { setImportText(''); setImportRes(null) },
                }, '清空'),
              ),
              importRes
                ? h('div', { style: S.card },
                    h('div', { style: S.meta },
                      (importRes.dryRun ? '（预演，未写入）　' : '') +
                      `会新建 ${(importRes.created || []).length}　跳过 ${(importRes.skipped || []).length}　错误 ${(importRes.errors || []).length}`),
                    importRes.refused ? h('div', { style: S.err }, String(importRes.refused)) : null,
                    ...(importRes.created || []).slice(0, 20).map((s: string, i: number) =>
                      h('div', { key: 'c' + i, style: S.meta }, '+ ' + s)),
                    ...(importRes.skipped || []).slice(0, 20).map((s: any, i: number) =>
                      h('div', { key: 's' + i, style: S.meta }, '· ' + s.slug + '：' + s.why)),
                    ...(importRes.errors || []).slice(0, 10).map((e2: any, i: number) =>
                      h('div', { key: 'e' + i, style: S.err },
                        '! ' + (e2.title ? e2.title + '：' : '') + e2.why)),
                  )
                : null,
            ),
            h('div', { style: S.card },
              h('strong', null, '导出'),
              h('div', { style: S.meta }, '整库导出为 Markdown（带 frontmatter，可进 Git）或 JSON。'),
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void doExport('markdown') }, 'Markdown'),
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void doExport('json') }, 'JSON'),
                exportRes ? h('button', { className: 'hd-btn', style: S.btnOn, type: 'button', onClick: downloadExport }, '下载') : null,
                exportRes
                  ? h('span', { style: S.meta },
                      `${exportRes.count ?? ''} 篇　${(exportRes.text.length / 1024).toFixed(1)} KB`)
                  : null,
              ),
              exportRes
                ? h('textarea', {
                    id: 'hd-export-out', name: 'exportOut',
                    'aria-label': '导出的内容（只读，可全选复制）',
                    className: 'hd-field',
                    style: { ...S.textarea, minHeight: '140px' }, readOnly: true,
                    value: exportRes.text.slice(0, 200000),
                  })
                : null,
            ),
            // ── 提炼（默认只预演，不花额度）─────────────────────────
            h('div', { style: S.card },
              h('div', { style: S.bar },
                h('strong', null, '提炼'),
                distill
                  ? h('span', {
                      style: distill.stats?.enabled ? S.pillAdd : S.pill,
                    }, distill.stats?.enabled ? '已启用' : '默认关闭')
                  : null,
              ),
              h('div', { style: S.meta },
                '把会话/笔记里的结论提炼成**审核候选**（不直接入库）。' +
                (distill && !distill.stats?.enabled
                  ? '当前关闭 —— 预演不调模型；要真跑请先在「设置」里开 distillEnabled。'
                  : '')),
              h('textarea', {
                className: 'hd-field',
                style: S.textarea, value: distillText,
                'aria-label': '粘贴要提炼的会话记录或工作笔记',
                id: 'hd-distill-text', name: 'distillText',
                placeholder: '粘贴一段会话记录或工作笔记',
                onChange: (e: any) => setDistillText(e.target.value),
              }),
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button', onClick: () => void doDistill(true),
                }, '预演'),
                distill && distill.stats?.enabled
                  ? h('button', {
                      className: 'hd-btn',
                      style: S.btnOn, type: 'button',
                      onClick: () => ask('真的要调模型提炼吗？会用掉额度，产出只进候选。',
                        () => void doDistill(false)),
                    }, '提炼')
                  : null,
              ),
              distillRes?.started
                ? h('div', { style: S.meta }, '已提交：' + String(distillRes.note ?? ''))
                : null,
              distill?.stats
                ? h('div', { style: S.meta },
                    `模型 ${distill.stats.model}　` +
                    `密钥 ${distill.stats.hasKey ? '有' : '无'}　` +
                    `历史运行 ${distill.stats.runs} 次（成功 ${distill.stats.ok}）`)
                : null,
              (distill?.runs && distill.runs.length)
                ? h('div', { className: 'hd-scroll', style: S.list },
                    distill.runs.slice(0, 8).map((r: any, i: number) =>
                      h('div', { key: i, style: S.meta },
                        `${String(r.at).slice(11, 19)}　${r.ok ? '✓' : '✗'}　` +
                        `${r.source ?? ''}　${r.items != null ? r.items + ' 条' : ''}　${r.reason ?? ''}`)))
                : null,
            ),
          )
        }

        // ⑨ 统计（含任务）
        else if (open && tab === 'stats' && statsData) {
          content = h('div', { key: 'st', style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            h('div', null, `知识 ${statsData.docs} 篇　正文 ${(statsData.bodyBytes / 1024).toFixed(0)} KB`),
            h('div', { style: S.meta }, '按类型：' + Object.entries(statsData.byKind || {})
              .map(([k, v]) => `${KIND_LABEL[k] || k} ${v}`).join('　')),
            h('div', { style: S.meta }, '库：' + statsData.kbRoot),
            h('div', { style: S.meta }, '索引：' + statsData.dbPath),
            h('div', { style: { marginTop: '8px' } },
              h('div', { style: S.bar },
                h('strong', null, '任务'),
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadTasks() }, '刷新'),
                // 按状态计数 —— 一眼看出有几个在跑、几个失败
                taskStats && Object.keys(taskStats).length
                  ? h('span', { style: S.meta },
                      Object.entries(taskStats).map(([k, v]) => `${k} ${v}`).join('　'))
                  : null,
              ),
              tasks.length
                ? h('div', { className: 'hd-scroll', style: S.list },
                    tasks.map((t2: any) => {
                      const st = String(t2.status ?? '')
                      const running = st === 'running' || st === 'queued'
                      // ⚠️ `progress` 存的是 **0–100 的整数**（tasks.ts 的 logTask 已 clamp 到 100），
                      // 早先这里写成 `progress * 100` → 60 会显示成 **6000%**。
                      const pct = Math.max(0, Math.min(100, Number(t2.progress ?? 0)))
                      return h('div', { key: t2.id, className: 'hd-row', style: S.row },
                        h('div', { style: S.bar },
                          h('span', { style: running ? S.pillMod : (st === 'succeeded' ? S.pillAdd : S.pill) },
                            st === 'running' ? '进行中' : st === 'queued' ? '排队'
                              : st === 'succeeded' ? '完成' : st === 'failed' ? '失败'
                                : st === 'cancelled' ? '已取消' : '已中断'),
                          h('strong', null, String(t2.kind ?? '')),
                          h('span', { style: S.meta }, `${pct}%`),
                          t2.attempt > 1
                            ? h('span', { style: S.meta }, `第 ${t2.attempt} 次`)
                            : null,
                          // 进行中 → 可取消（只置标记，执行体自己停）
                          running
                            ? h('button', {
                                className: 'hd-btn', style: S.btn, type: 'button',
                                onClick: () => void taskAction('cancel', t2.id),
                              }, '取消')
                            : null,
                          // 非进行中且非成功 → 可重试（另起新任务、记谱系）
                          (!running && st !== 'succeeded')
                            ? h('button', {
                                className: 'hd-btn', style: S.btn, type: 'button',
                                onClick: () => void taskAction('retry', t2.id),
                              }, '重试')
                            : null,
                        ),
                        h('div', { style: S.meta }, String(t2.stage ?? '')),
                        t2.error ? h('div', { style: S.err }, String(t2.error)) : null,
                      )
                    }))
                : h('div', { style: S.empty },
                    '还没有任务。**长操作**会产生任务：提炼（hd_distill）、' +
                    '档案起草 / 升级复核（hd_moddraft）。体检只要几百毫秒，不会产生任务。'),
            ),
            // ── LLM 用量 ──────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('div', { style: S.bar },
                h('strong', null, 'LLM 用量'),
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadLlm() }, '刷新'),
                llm && Number(llm.stats?.total ?? 0) > 0
                  ? h('button', {
                      className: 'hd-btn', style: S.btnDanger, type: 'button',
                      onClick: () => ask('清空 LLM 记账？**只删统计，不影响任何知识**，但历史用量就没了。',
                        () => guard(async () => {
                          await post('/handian/api/llm', { action: 'reset', confirm: true })
                          await loadLlm()
                          pushToast('已清空 LLM 记账')
                        })),
                    }, '清空记账')
                  : null,
              ),
              (() => {
                const st = llm?.stats
                if (!st || Number(st.total) === 0) {
                  return h('div', { style: S.empty },
                    '还没有 LLM 调用记录。提炼与档案起草会产生记录（需先在设置里开 distillEnabled）。')
                }
                return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                  h('div', { style: S.meta },
                    `${st.total} 次（成功 ${st.ok} / 失败 ${st.failed}）　` +
                    `token 合计 ${st.totalTokens}（输入 ${st.promptTokens} / 输出 ${st.completionTokens}）　` +
                    `平均 ${st.avgMs} ms`),
                  Number(st.noUsage) > 0
                    ? h('div', { style: S.meta },
                        `⚠️ 其中 ${st.noUsage} 次上游未返回 token 数（已记 0，但调用本身有记录）`)
                    : null,
                  h('div', { style: S.meta },
                    '按来源：' + (st.bySource || []).map((x: any) =>
                      `${x.source} ${x.calls}次/${x.tokens}tok`).join('　')),
                  (st.byModel || []).length
                    ? h('div', { style: S.meta },
                        '按模型：' + (st.byModel || []).map((x: any) =>
                          `${x.model} ${x.calls}次/${x.tokens}tok`).join('　'))
                    : null,
                  (llm.calls || []).length
                    ? h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '200px', marginTop: '4px' } },
                        (llm.calls || []).slice(0, 12).map((c: any) => h('div', {
                          key: c.id, style: S.row,
                        },
                          h('span', { style: c.ok ? S.pillAdd : S.pillDel }, c.ok ? '成功' : '失败'),
                          ' ',
                          h('span', { style: S.meta },
                            `${String(c.at).slice(11, 19)}　${c.source}　${c.model}　` +
                            `${c.totalTokens}tok　${c.elapsedMs}ms` +
                            (c.finishReason ? `　${c.finishReason}` : '')),
                          c.error ? h('div', { style: S.meta }, '　' + String(c.error).slice(0, 80)) : null,
                        )))
                      : null,
                )
              })(),
            ),
          )
        }

        else if (open) {
          /**
           * 兜底分支：**区分「加载中」与「加载失败」**（2026-10-31 修）。
           *
           * 各页签的渲染条件都写着「有数据」（`tab==='scan' && scan`…），
           * 请求失败时 state 是 null → 一路落到这里。早先这里只有骨架屏，
           * 于是失败表现为**永久转圈**；现在先看 `err`：有错就显示错误 + 重试。
           */
          content = err
            ? h('div', { key: 'ld-err', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                h('div', { style: S.err }, `加载失败：${err}`),
                h('div', { style: S.meta }, '可能是宿主未注册路由、库被冻结，或接口返回失败。'),
                h('div', { style: S.bar },
                  h('button', {
                    className: 'hd-btn',
                    style: S.btn, type: 'button',
                    onClick: () => { setErr(''); setReloadKey((n: number) => n + 1) },
                  }, '重试'),
                ),
              )
            : h('div', { key: 'ld' }, Skeleton(S, 4, '正在加载'))
        }

        // ── 输出 ───────────────────────────────────────────────────
        // 整页模式用**三段式骨架**（照 KnowHub）：页头固定 → 内容区 960px 居中滚动。
        // 之前所有东西塞在一个带边框的盒子里，长内容只能在盒子里滚，观感像弹窗而非页面。
        const css = h('style', { key: 'hd-css' }, PANEL_CSS)
        const inner = [errLine, confirmLine, content]
        // toast 挂在**根节点**（不在滚动容器里）：它是 `position: fixed`，
        // 放进 `pageScroll` 会随内容滚走。
        const toast = h(ToastHost, { key: 'hd-toast' })

        if (initialOpen) {
          return h('div', { style: S.page }, [
            css,
            h('div', { style: S.pageHead }, [head, tabs]),
            h('div', { className: 'hd-scroll', style: S.pageScroll },
              h('div', { style: S.pageContent }, inner)),
            toast,
          ])
        }

        // 紧凑模式：保持原来那个小盒子（这个槽位空间很小）
        return h('div', { style: S.wrap }, [css, head, tabs, ...inner, toast])
      }
    }

    /**
     * 主内容区的整页（默认展开）。
     */
    const Section = makePanel(true)

    return {
      inject: ['slots'],
      /**
       * **测试缝**：把纯函数暴露出去，让 `tests/client.test.mjs` 能直接测
       * Markdown 渲染与 diff 渲染，而不必在测试里模拟 React 的整套 hook。
       *
       * 模块加载器只认 `inject` / `apply`，多出来的键会被忽略，
       * 所以这不会影响运行时行为。
       */
      __test: {
        renderMarkdown, renderInline, safeHref, DiffView, makePanel, TABS,
        buildMerged, countChangeRows, hasFold,
        toastState, pushToast, removeToast, ToastHost,
      },
      /**
       * 注册 UI。
       *
       * 形态照 **KnowHub**：
       *   主面板 → `main` 槽位（`key` + `inject: () => ({})`）
       *   侧栏入口 → `sidebar.panellist`（`id` + `order` + `label`）
       *   外层都用 `ctx.effect` 包住，让注册归插件生命周期管。
       *
       * 三条硬要求（踩过坑，别改）：
       *   1. `slots.inject` 的回调**必须 return** 注册结果，否则注册不被跟踪
       *   2. `slots` 用 `ctx.get('slots')` 取并容错，别假定 `ctx.slots` 一定在
       *   3. 每一步都 `report()` 上报，出问题时我能读到浏览器里的真实情况
       */
      apply(ctx: any) {
        report('apply-start')
        const slots = (() => {
          try { return typeof ctx.get === 'function' ? ctx.get('slots') : ctx.slots }
          catch { return ctx.slots }
        })()
        report('slots', { ok: slots ? '1' : '0' })
        if (!slots) {
          ctx.logger?.warn?.('[handian] 拿不到 slots 服务，面板无法挂载')
          return
        }

        const effect: (fn: () => unknown, label?: string) => unknown =
          typeof ctx.effect === 'function'
            ? (fn, label) => ctx.effect(fn, label)
            : (fn) => { try { return fn() } catch { return undefined } }

        /** 注册一个槽位；任何异常都上报，绝不静默。 */
        const reg = (slot: string, opts: Record<string, unknown>, comp: any): void => {
          effect(() => {
            try {
              return slots.inject(slot, () => {
                try {
                  const d = slots.register({ name: slot, ...opts }, comp)
                  report('register', { slot, ok: '1' })
                  return d
                } catch (e) {
                  report('register', { slot, ok: '0', error: String(e).slice(0, 180) })
                  return () => {}
                }
              })
            } catch (e) {
              report('inject-fail', { slot, error: String(e).slice(0, 180) })
              return undefined
            }
          }, `handian: ${slot}`)
        }

        // ① 主面板：侧栏入口点开后显示在主内容区
        reg('main', { key: 'handian', inject: () => ({}) }, Section)
        // ② 侧栏入口：让用户找得到它
        reg('sidebar.panellist', { id: 'handian', order: 20, label: () => '汉典' }, HandianIcon)

        report('apply-done')
        ctx.logger?.info?.('[handian] 面板已挂载：侧栏「汉典」→ 主区（见 /handian/api/client-report）')
      },
    }
  },
})
