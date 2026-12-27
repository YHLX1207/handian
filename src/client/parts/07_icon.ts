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
