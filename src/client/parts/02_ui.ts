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
      ...rest: any[]
    ): any {
      // 可选：第一个 rest 参数是字符串时视为额外 class（如 `hd-doc-card`）
      let extraClass = ''
      if (typeof rest[0] === 'string' && /^hd-[a-z-]+$/.test(rest[0])) {
        extraClass = rest.shift()
      }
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
        className: 'hd-row hd-clickable' + (extraClass ? ' ' + extraClass : ''),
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
      }, ...rest)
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

    interface TabMeta { id: string; label: string; desc: string }
    interface TabDef extends TabMeta { load?: () => void; render: () => any }

    /** 标签页元数据：**唯一来源**（顺序 = 标签栏顺序）。 */
    const TAB_LIST: TabMeta[] = [
      { id: 'overview', label: '概览', desc: '知识量、类型分布、体检摘要与数据位置' },
      { id: 'kb', label: '知识', desc: '检索、浏览、编辑知识；改动先提交候选，批准后才落库' },
      { id: 'review', label: '审查', desc: '译文审查与知识候选队列：批准/拒绝、结构化 diff、冲突合并' },
      { id: 'scan', label: '体检', desc: '全库体检、增量问题、规则对照、界面域分析' },
      { id: 'look', label: '对照', desc: '原版语料 / 术语库 / 我们的译法三源对照；含术语回流' },
      { id: 'versions', label: '版本与变更', desc: '版本历史 / 回退；按内容哈希看哪些文件真的变了' },
      { id: 'settings', label: '设置', desc: '注入、体检、存储迁移与导入导出' },
      { id: 'tools', label: '工具', desc: '自动流水线、模组档案、诊断' },
    ]
    const TAB_META: Record<string, TabMeta> = Object.fromEntries(
      TAB_LIST.map((t) => [t.id, t]),
    )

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
.hd-doc-card { transition: border-color 120ms ease, background 120ms ease; }
.hd-doc-card:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 32%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 5%, var(--dsw-alias-bg-layer-1));
}
.hd-doc-card:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: -2px;
}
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
/* 紧凑槽位：左右渐隐，提示还能横向滚 */
.hd-tabbar-compact {
  mask-image: linear-gradient(90deg, transparent 0, #000 10px, #000 calc(100% - 10px), transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 10px, #000 calc(100% - 10px), transparent 100%);
}
/* 页签交互：悬停、键盘焦点（选中态由内联样式给） */
.hd-tabbtn { transition: color 120ms ease, background 120ms ease, border-color 120ms ease; }
.hd-tabbtn:hover:not([aria-selected="true"]) {
  background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary);
}
.hd-tabbtn:focus-visible {
  outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
  outline-offset: -2px;
}
@media (prefers-reduced-motion: reduce) {
  .hd-tabbar { scroll-behavior: auto; }
  .hd-tabbtn { transition: none; }
}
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
@keyframes hd-toast-in {
  from { opacity: 0; transform: translateY(6px); }
  to   { opacity: 1; transform: none; }
}
@media (prefers-reduced-motion: reduce) {
  .hd-toast { animation: none !important; }
}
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
     * 设计语言：使用 DSH 宿主主题令牌，统一字号、间距与控件形态：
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
        // ── 整页骨架：page / pageScroll / pageContent 三段式 ──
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

        // ── 页签：下划线式 + 图标（控制台/文档站风格）──
        tabBar: {
          display: 'flex', alignItems: 'stretch', gap: '2px', flexWrap: 'nowrap' as const,
          marginTop: '18px', borderBottom: '1px solid ' + T.divider,
          overflowX: 'auto', overflowY: 'hidden',
          scrollbarWidth: 'none' as const, scrollBehavior: 'smooth' as const,
        },
        tab: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '7px',
          height: '38px', padding: '0 12px', flex: '0 0 auto',
          border: 'none', borderBottom: '2px solid transparent',
          borderRadius: '8px 8px 0 0', background: 'transparent',
          color: T.textDim, cursor: 'pointer', font: T.f13, fontWeight: 500,
          whiteSpace: 'nowrap' as const,
          transition: 'color 120ms ease, background 120ms ease, border-color 120ms ease',
        },
        tabOn: {
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '7px',
          height: '38px', padding: '0 12px', flex: '0 0 auto',
          border: 'none', borderBottom: '2px solid ' + T.accent,
          borderRadius: '8px 8px 0 0',
          background: 'color-mix(in srgb, ' + T.accent + ' 8%, transparent)',
          color: T.text, cursor: 'pointer', font: T.f13, fontWeight: 600,
          whiteSpace: 'nowrap' as const,
          transition: 'color 120ms ease, background 120ms ease, border-color 120ms ease',
        },
        tabIcon: { width: '16px', height: '16px', flex: '0 0 auto', opacity: 0.9 },
        tabSep: {
          width: '1px', alignSelf: 'center', height: '18px', margin: '0 6px',
          background: T.divider, flex: '0 0 auto',
        },

        // ── 内容区：每页一个标题 + 说明；知识列表用卡片网格 ──
        contentHead: {
          display: 'flex', alignItems: 'baseline', gap: '10px', flexWrap: 'wrap' as const,
          margin: '2px 0 12px',
        },
        contentTitle: { margin: 0, font: T.f20, fontWeight: 600, lineHeight: '28px' },
        contentDesc: { color: T.textDim, font: T.f13, lineHeight: '20px' },
        docGrid: {
          display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
          gap: '8px', marginTop: '4px',
          overflow: 'auto', maxHeight: full ? 'none' : '320px',
        },
        docCard: {
          padding: '12px 14px', borderRadius: T.rLg, cursor: 'pointer',
          background: T.card, border: hairline,
          display: 'flex', flexDirection: 'column' as const, gap: '6px', minWidth: 0,
        },
        docTitle: {
          font: T.f14, fontWeight: 600, lineHeight: '21px',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const,
        },
        statGrid: {
          display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '8px',
        },
        kpi: {
          padding: '12px 14px', borderRadius: T.rLg, background: T.card,
          border: hairline, display: 'flex', flexDirection: 'column' as const, gap: '3px',
          minWidth: 0,
        },
        kpiNum: { font: T.f20, fontWeight: 600, lineHeight: '26px' },
        kpiLabel: { color: T.textDim, font: T.f12, lineHeight: '18px' },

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
        btnWarn: {
          ...pill, border: '1px solid color-mix(in srgb, ' + T.warn + ' 45%, transparent)',
          background: 'transparent', color: T.warn, cursor: 'pointer', fontWeight: 400,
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
        /** 审查页单文件视图的吸顶操作条：滚到 1322 条中间也能保存 / 通过 / 返回。 */
        auditSticky: {
          position: 'sticky' as const, top: '0', zIndex: 4,
          display: 'flex', flexDirection: 'column' as const, gap: '4px',
          padding: '6px 10px', borderRadius: T.rMd,
          background: T.card, border: hairline,
        },
        /** 已修改但未保存的条目标记（左侧强调色，不改布局）。 */
        auditRowDirty: {
          border: '1px solid color-mix(in srgb, ' + T.accent + ' 45%, transparent)',
          boxShadow: 'inset 3px 0 0 ' + T.accent,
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
        // ── Markdown 表格（知识正文里实测 200+ 行表格，早先只按段落原样吐出）──
        mdTableWrap: {
          margin: '8px 0', overflowX: 'auto' as const,
          borderRadius: T.rLg, border: hairline,
        },
        mdTable: { borderCollapse: 'collapse' as const, width: '100%', font: T.mdBase },
        mdTh: {
          padding: '7px 10px', font: T.f13b, whiteSpace: 'nowrap' as const,
          textAlign: 'left' as const, background: T.raise,
          borderBottom: '1px solid ' + T.divider,
        },
        mdTd: {
          padding: '6px 10px', textAlign: 'left' as const, verticalAlign: 'top' as const,
          borderBottom: hairline,
        },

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
          // 固定在滚动视口顶部：在列表底部点「删除/恢复/迁移」时也能看到确认条
          position: 'sticky' as const, top: '4px', zIndex: 5,
          backdropFilter: 'blur(6px)',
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
