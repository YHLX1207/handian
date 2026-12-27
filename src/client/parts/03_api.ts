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
