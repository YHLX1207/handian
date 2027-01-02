        function loadKnowledgeReview(): void { void loadReview(reviewStatus) }

        function renderKnowledgeReview(): any {

          if (!review) return renderFallback()

          let content: any = null

          const c = review.counts || {}

          const statusBtns = ['pending', 'conflict', 'approved', 'rejected'].map((s) =>

            h('button', {

              key: s, className: 'hd-btn', type: 'button',

              'aria-pressed': reviewStatus === s,

              style: reviewStatus === s ? S.btnOn : S.btn,

              onClick: () => { setDiffId(''); setDiffData(null); void loadReview(s) },

            }, ({ pending: '待审', conflict: '冲突', approved: '已批', rejected: '已拒' } as any)[s] +

               ' ' + (c[s] ?? 0)))



          const proposalsAll: Proposal[] = review.proposals || []

          // 筛选：动作类型 + 关键词（目标 slug / 标题 / 来源 / 理由）

          const q = reviewQuery.trim().toLowerCase()

          let proposals: Proposal[] = proposalsAll.filter((p) => {

            if (reviewKind !== 'all' && p.action !== reviewKind) return false

            if (!q) return true

            const hay = [p.targetSlug, p.payload?.title, p.origin, p.reason].join(' ').toLowerCase()

            return hay.includes(q)

          })

          // 排序：创建时间（新→旧）/ 标题 / 动作 / 目标 slug；可切换升降序
          const rdir = reviewSortDir === 'asc' ? 1 : -1
          const pTitle = (p: Proposal): string => String(p.payload?.title || p.targetSlug || '(无标题)')
          const pCreated = (p: Proposal): string => String((p as any).createdAt || '')
          proposals = [...proposals].sort((a: Proposal, b: Proposal) => {
            if (reviewSort === 'title') return rdir * pTitle(a).localeCompare(pTitle(b), 'zh')
            if (reviewSort === 'action') {
              const c = rdir * String(a.action || '').localeCompare(String(b.action || ''))
              return c !== 0 ? c : rdir * pTitle(a).localeCompare(pTitle(b), 'zh')
            }
            if (reviewSort === 'target') return rdir * String(a.targetSlug || '').localeCompare(String(b.targetSlug || ''), 'zh')
            const c = rdir * pCreated(a).localeCompare(pCreated(b))
            return c !== 0 ? c : rdir * pTitle(a).localeCompare(pTitle(b), 'zh')
          })
          const pendingIds = proposals.filter((p) => p.status === 'pending').map((p) => p.id)

          const checked = reviewChecked.filter((id) => pendingIds.includes(id))

          const allChecked = pendingIds.length > 0 && checked.length === pendingIds.length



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

                  'aria-pressed': diffMode === 'split',

                  style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',

                  onClick: () => setDiffMode('split'),

                }, '并排'),

                h('button', {

                  className: 'hd-btn',

                  'aria-pressed': diffMode === 'unified',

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

                                className: 'hd-btn',

                                'aria-pressed': pick === side,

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

                      '也可直接手改下面的正文。不能留空。'),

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

                          '确认保留当前内容？候选会被结为「拒绝」，但日志会记下这是处理过的决定。',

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
                        disabled: busy,
                      }, '批准'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnDanger, type: 'button',
                        disabled: busy,
                        onClick: () => ask('拒绝这条候选？', () => void doReview(diffId, 'reject')),
                      }, '拒绝'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnOn, type: 'button',
                        title: '批准后自动打开队列里的下一条候选，适合连续审查',
                        disabled: busy,
                        onClick: () => ask('批准这条并打开下一条候选？', () => void doReview(diffId, 'approve', undefined, true)),
                      }, '批准并看下一条'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        title: '拒绝后自动打开队列里的下一条候选',
                        disabled: busy,
                        onClick: () => ask('拒绝这条并打开下一条候选？', () => void doReview(diffId, 'reject', undefined, true)),
                      }, '拒绝并看下一条'),

                  ),

            )

          } else {

            content = h('div', { key: 'rv', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },

              h('div', { style: S.bar }, statusBtns),

              h('div', { style: S.bar },

                h('input', {

                  id: 'hd-review-q', name: 'reviewQuery',

                  'aria-label': '筛选候选（标题 / 目标 / 来源 / 理由）',

                  className: 'hd-field',

                  style: { ...S.input, flex: '0 1 240px' },

                  placeholder: '筛选候选（标题 / 目标 / 来源 / 理由）',

                  value: reviewQuery,

                  onChange: (e: any) => setReviewQuery(e.target.value),

                }),

                h('select', {

                  id: 'hd-review-kind', name: 'reviewKind',

                  'aria-label': '按动作类型筛选',

                  className: 'hd-field', style: S.input,

                  value: reviewKind,

                  onChange: (e: any) => setReviewKind(e.target.value),

                },

                  h('option', { value: 'all' }, '全部动作'),

                  h('option', { value: 'create' }, 'create'),

                  h('option', { value: 'update' }, 'update'),

                  h('option', { value: 'delete' }, 'delete'),

                ),

                h('span', { style: S.meta }, `显示 ${proposals.length} / ${proposalsAll.length} 条`),

              ),

              h('div', { style: S.bar },

                h('span', { style: S.meta }, '排序'),

                ...([
                  ['created', '最近创建'],
                  ['title', '标题'],
                  ['target', '目标'],
                  ['action', '动作'],
                ] as Array<[string, string]>).map(([id, label]) => h('button', {

                  key: 'rs-' + id, className: 'hd-btn', type: 'button',

                  'aria-pressed': reviewSort === id,

                  style: reviewSort === id ? S.btnOn : S.btn,

                  onClick: () => {

                    setReviewSort(id)

                    setReviewSortDir(id === 'created' ? 'desc' : 'asc')

                  },

                }, label)),

                h('button', {

                  className: 'hd-btn', type: 'button',

                  style: S.btn,

                  title: reviewSortDir === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序',

                  onClick: () => setReviewSortDir(reviewSortDir === 'asc' ? 'desc' : 'asc'),

                }, reviewSortDir === 'asc' ? '↑ 升序' : '↓ 降序'),

              ),

              pendingIds.length > 1

                ? h('div', { style: S.bar },

                    h('button', {

                      className: 'hd-btn', style: S.btn, type: 'button',

                      onClick: () => setReviewChecked(allChecked ? [] : pendingIds),

                    }, allChecked ? '取消全选' : `全选 (${pendingIds.length})`),

                    h('button', {

                      className: 'hd-btn', style: S.btnOn, type: 'button', disabled: busy || !(checked.length || pendingIds.length), onClick: () => { const ids = checked.length ? checked : pendingIds

                        ask(`批量批准这 ${ids.length} 条？`, () => void doBulk(ids, 'approve'))

                      },

                    }, `批准 (${checked.length || pendingIds.length})`),

                    h('button', {

                      className: 'hd-btn', style: S.btnDanger, type: 'button', disabled: busy || !(checked.length || pendingIds.length), onClick: () => { const ids = checked.length ? checked : pendingIds

                        ask(`批量拒绝这 ${ids.length} 条？`, () => void doBulk(ids, 'reject'))

                      },

                    }, `拒绝 (${checked.length || pendingIds.length})`),

                  )

                : null,

              h('div', { className: 'hd-scroll', style: S.list },

                proposals.length

                  ? proposals.slice(0, pageReview.shown).map((p) => h('div', { key: p.id, className: 'hd-row', style: S.row },

                      h('div', {

                        style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },

                      },

                        p.status === 'pending'

                          ? h('input', {

                              type: 'checkbox', 'aria-label': '选择候选 ' + p.id,

                              checked: checked.includes(p.id),

                              onChange: (e: any) => setReviewChecked(

                                e.target.checked

                                  ? [...reviewChecked, p.id]

                                  : reviewChecked.filter((x: string) => x !== p.id),

                              ),

                            })

                          : null,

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

                              disabled: busy, onClick: () => ask('批准这条候选？', () => void doReview(p.id, 'approve')),

                            }, '批准')

                          : null,

                        p.status === 'pending'

                          ? h('button', {

                              className: 'hd-btn',

                              style: S.btnDanger, type: 'button',

                              disabled: busy, onClick: () => ask('拒绝这条候选？', () => void doReview(p.id, 'reject')),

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

                              disabled: busy,

                              title: '退回待审，重新进入审查队列',

                              onClick: () => ask(

                                '把这条退回待审？\n\n' +

                                '它会重新出现在「待审」队列里，可以再决定批准还是拒绝。\n' +

                                '原来的「已拒」记录会保留在审查日志里（只追加，不抹掉历史）。',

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

          return content

        }
