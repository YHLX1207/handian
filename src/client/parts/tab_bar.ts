/**
 * 标签栏（可访问）：role=tablist / tab，支持左右方向键、Home、End。
 *
 * 只负责渲染与键盘导航；当前页签与切换动作由 Panel 传入。
 */
    function TabBar(props: {
      tabs: Array<{ id: string; label: string }>
      active: string
      onSelect: (id: string) => void
      S: Record<string, any>
    }): any {
      const { tabs, active, onSelect, S } = props
      const idx = tabs.findIndex((t) => t.id === active)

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
          const el = e.currentTarget?.querySelector?.('#hd-tab-' + id)
          el?.focus?.()
        } catch { /* 测试环境没有 DOM */ }
      }

      return h('div', {
        className: 'hd-tabbar', style: S.tabBar, key: 'tabs',
        role: 'tablist', 'aria-label': '汉典面板标签页', onKeyDown,
      },
        tabs.map((t) => h('button', {
          key: t.id, type: 'button', role: 'tab',
          id: 'hd-tab-' + t.id, 'aria-selected': t.id === active,
          'aria-controls': 'hd-tabpanel',
          tabIndex: t.id === active ? 0 : -1,
          style: t.id === active ? S.tabOn : S.tab,
          onClick: () => onSelect(t.id),
        }, t.label)),
      )
    }

