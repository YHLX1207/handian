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
