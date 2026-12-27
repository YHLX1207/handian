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
