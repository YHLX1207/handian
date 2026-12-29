/**
 * 标签栏（可访问 + 图标 + 分组）。
 *
 * 设计：
 *   · **下划线式页签**（不是药丸）：更像控制台/文档站，10 个页签也不显拥挤
 *   · 每个页签一个 16px 线性图标 + 文本；未知 id 只显示文本
 *   · 「知识…回流」与「版本…统计」之间加一条细分隔线，区分日常与维护
 *   · 紧凑槽位下加左右渐隐遮罩，提示可横向滚动；当前页自动滚到可见区
 *   · 语义保留：role=tablist/tab、aria-selected、aria-controls、roving tabIndex，
 *     支持 ← / → / Home / End
 */
    /** 页签图标（24×24 线性路径，stroke 走 currentColor）。 */
    const TAB_ICONS: Record<string, string[]> = {
      kb: [
        'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v18H6.5A2.5 2.5 0 0 1 4 18.5z',
        'M8 7h8', 'M8 11h8', 'M8 15h5',
      ],
      review: [
        'M9 11l3 3L22 4',
        'M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11',
      ],
      scan: ['M3 12h4l2-7 4 14 2-7h6'],
      look: ['M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z', 'M21 21l-5-5'],
      learn: ['M3 12a9 9 0 1 0 3-6.7', 'M3 4v5h5'],
      versions: ['M3 3v5h5', 'M3 8a9 9 0 1 0 3-5'],
      changes: [
        'M6 3v12', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
        'M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 9v6a3 3 0 0 1-3 3h-3',
      ],
      settings: [
        'M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3',
        'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6',
      ],
      transfer: ['M12 3v12', 'M7 10l5 5 5-5', 'M5 21h14'],
      stats: ['M3 3v18h18', 'M7 15v3', 'M12 9v9', 'M17 5v13'],
      overview: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M3 14h7v7H3z', 'M14 14h7v7h-7z'],
      proofread: ['M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'],
      auto: ['M13 2L3 14h7l-1 8 10-12h-7z'],
      mod: ['M12 2l9 5v10l-9 5-9-5V7z', 'M12 22V12', 'M21 7l-9 5-9-5'],
      diag: ['M22 12h-4l-3 9L9 3l-3 9H2'],
      tools: [
        'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4z',
        'M17 3l4 4',
      ],
    }

    function TabBar(props: {
      tabs: Array<{ id: string; label: string }>
      active: string
      onSelect: (id: string) => void
      compact?: boolean
      S: Record<string, any>
    }): any {
      const { tabs, active, onSelect, S } = props
      const idx = tabs.findIndex((t) => t.id === active)

      // 切换后把当前页签滚进可视区（窄槽位尤其需要）
      useEffect(() => {
        try {
          document.getElementById('hd-tab-' + active)?.scrollIntoView({
            block: 'nearest', inline: 'center',
          })
        } catch { /* 测试环境没有 DOM */ }
      }, [active])

      const onKeyDown = (e: any): void => {
        let next = -1
        if (e.key === 'ArrowRight') next = (idx + 1) % tabs.length
        else if (e.key === 'ArrowLeft') next = (idx - 1 + tabs.length) % tabs.length
        else if (e.key === 'Home') next = 0
        else if (e.key === 'End') next = tabs.length - 1
        if (next < 0) return
        e.preventDefault()
        const id = tabs[next].id
        onSelect(id)
        try {
          e.currentTarget?.querySelector?.('#hd-tab-' + id)?.focus?.()
        } catch { /* 测试环境没有 DOM */ }
      }

      const items: any[] = []
      tabs.forEach((t) => {
        const paths = TAB_ICONS[t.id] || []
        const on = t.id === active
        items.push(h('button', {
          key: t.id, type: 'button', role: 'tab',
          className: 'hd-tabbtn',
          id: 'hd-tab-' + t.id, 'aria-selected': on,
          'aria-controls': 'hd-tabpanel',
          'aria-label': t.label,
          title: t.label,
          tabIndex: on ? 0 : -1,
          style: on ? S.tabOn : S.tab,
          onClick: () => onSelect(t.id),
        },
          paths.length
            ? h('svg', {
                key: 'i', className: 'hd-tabico', width: 16, height: 16,
                viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
                strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
                'aria-hidden': true, style: S.tabIcon,
              }, paths.map((d, i) => h('path', { key: 'p' + i, d })))
            : null,
          h('span', { key: 'l' }, t.label),
        ))
        // 日常页签 / 维护页签之间加分隔
        if (t.id === 'look') {
          items.push(h('span', {
            key: 'hd-tab-sep', 'aria-hidden': true, style: S.tabSep,
          }))
        }
      })

      return h('div', {
        className: 'hd-tabbar' + (props.compact ? ' hd-tabbar-compact' : ''),
        style: S.tabBar, key: 'tabs',
        role: 'tablist', 'aria-label': '汉典面板标签页', onKeyDown,
      }, items)
    }
