    // ── 全局反馈层：toast 浮层 ──────────────────────────────────────
    //
    // 交互约定：**右下角浮起、自动消失、可手动关闭**。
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
          className: 'hd-toast',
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
            type: 'button', className: 'hd-btn', style: S_TOAST.close,
            title: '关闭提示', 'aria-label': '关闭提示',
            onClick: () => removeToast(item.id),
          }, '✕'),
        )),
      )
    }
