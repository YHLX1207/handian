    // ── 取数 ────────────────────────────────────────────────────────

    /** 把 HTTP 状态与后端返回的错误信息整理成人能看懂的一句话。 */
    function httpErrorMessage(status: number, data: any): string {
      const serverMsg = data && typeof data === 'object'
        ? String(data.error || data.message || '').trim()
        : ''
      if (serverMsg) return serverMsg
      if (status === 404) return '宿主未注册 /handian/api 路由（桌面版可能没有 webServer 服务）'
      if (status === 409) return '操作冲突：内容刚有变动，请刷新后再试'
      if (status >= 500) return `服务端处理失败（HTTP ${status}），请稍后重试或查看宿主日志`
      return `请求失败（HTTP ${status}）`
    }

    /** 发请求并统一处理：断网提示、非 JSON 响应、HTTP 错误里的业务原因。 */
    async function requestJson(path: string, init?: Record<string, unknown>): Promise<any> {
      let res: any
      try {
        res = await fetch(path, { credentials: 'same-origin', ...(init || {}) })
      } catch {
        throw new Error('连不上汉典后端服务：请确认宿主插件已正常加载（或网络中断）')
      }
      let data: any = null
      try { data = await res.json() } catch { /* 非 JSON 响应（如 502 HTML）则走状态码兜底 */ }
      if (!res.ok) throw new Error(httpErrorMessage(res.status, data))
      if (data && data.ok === false) {
        throw new Error(String(data.error || data.message || '操作未成功（接口返回失败）'))
      }
      return data
    }

    /** GET。失败时把原因带回去，不静默。 */
    async function api(path: string, params?: Record<string, string>): Promise<any> {
      const qs = new URLSearchParams(params || {}).toString()
      const url = path + (qs ? '?' + qs : '')
      const data = await requestJson(url)
      return data && typeof data === 'object' && 'value' in data ? data.value : data
    }

    /** POST：发 JSON body；错误统一经 requestJson 转成可读信息。 */
    async function post(path: string, body?: Record<string, unknown>): Promise<any> {
      return requestJson(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      })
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
