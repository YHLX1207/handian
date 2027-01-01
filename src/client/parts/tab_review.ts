/**
 * 标签页 · 审查（译文审查，基于真实工作流）。
 *
 * 实际工作流：待审查/新译（待审查的译文）→ 审 → 待上传。
 * 本页按这个流程设计：
 *   · 顶部：待审查文件列表（自动加载，带 check.py 结果 / 条目数 / 已译），点一个进入审查
 *   · 审查一个文件时：
 *       - 顶部摘要：条目 / 已译 / 空译 / check.py 结果（error / warn）/ 是否有已上传同名
 *       - 筛选 chips：全部 / 有问题（error+warn+空译）/ 仅 warn / 仅空译 / 型号保留 / 无中文 / 与已上传不同
 *       - 逐条列表：key + 领域 + 英文 + 当前译文 + 标记 + 规则命中说明；
 *         可以直接改译文（只改有变化的）
 *       - 底部：保存修改（写回待审查文件并复检）、复检、审查通过 → 待上传（保存 → check.py → 移动）
 *   · 子视图：译文审查（默认）/ 知识候选队列（tab_review.ts）/ 术语对照
 */
        function loadTabReview(): void {
          // 保留当前打开的文件（切走再切回不丢）；只刷新待审查清单
          void loadAuditList()
        }
        function renderTabReview(): any {
          let content: any = null
          const sub = (id: string, label: string): any => h('button', {
            key: id, className: 'hd-btn', type: 'button',
            style: auditTab === id ? S.btnOn : S.btn,
            onClick: () => { setAuditTab(id); if (id === 'knowledge') loadKnowledgeReview() },
          }, label)
          const subBar = h('div', { style: S.bar },
            sub('translation', '译文审查'),
            sub('knowledge', '知识候选队列'),
          )
          if (auditTab === 'knowledge') {
            return h('div', { key: 'rvwrap', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar, renderKnowledgeReview())
          }

          const FLAG_LABELS: Record<string, string> = {
            error: 'check error', warn: 'check warn', empty: '空译', sameEn: '与英文相同', noCJK: '无中文',
            diffUploaded: '与已上传不同', diffBase: '与基准不同',
          }

          // ── 列表态：待审查文件 ──
          if (!auditFile) {
            const files = auditList || []
            const bad = files.filter((f) => f.check && f.check.summary.error > 0).length
            const warn = files.filter((f) => f.check && f.check.summary.warn > 0).length
            const fq = String(auditFileQuery || '').trim().toLowerCase()
            const filteredFiles = fq
              ? files.filter((f: any) =>
                  String(f.name || '').toLowerCase().includes(fq) ||
                  String(f.lane || '').toLowerCase().includes(fq))
              : files
            // 排序：时间（更新时间）/ 名称 / 条目数；方向可切换。
            const dir = auditSortDir === 'asc' ? 1 : -1
            const sortedFiles = [...filteredFiles].sort((a: any, b: any) => {
              if (auditSort === 'name') {
                return dir * String(a.name || '').localeCompare(String(b.name || ''), 'zh')
              }
              if (auditSort === 'entries') {
                return dir * (Number(a.entries || 0) - Number(b.entries || 0))
              }
              if (auditSort === 'problem') {
                const ea = Number(a.check?.summary?.error || 0)
                const eb = Number(b.check?.summary?.error || 0)
                if (ea !== eb) return dir * (ea - eb)
                const wa = Number(a.check?.summary?.warn || 0)
                const wb = Number(b.check?.summary?.warn || 0)
                if (wa !== wb) return dir * (wa - wb)
              }
              const ta = Date.parse(String(a.at || ''))
              const tb = Date.parse(String(b.at || ''))
              if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) return dir * (ta - tb)
              return dir * String(a.at || '').localeCompare(String(b.at || ''))
            })
            const sortBtn = (id: string, label: string): any => h('button', {
              key: 'sort-' + id, className: 'hd-btn', type: 'button',
              'aria-pressed': auditSort === id,
              style: auditSort === id ? S.btnOn : S.btn,
              // 切换排序维度时给一个直觉默认方向：时间→新在前，名称→A→Z，条目→多在前
              onClick: () => { setAuditSort(id); setAuditSortDir(id === 'name' ? 'asc' : 'desc') },
            }, label)
            const dirTitle = auditSortDir === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序'
            /** 待审查文件行：紧凑行内布局（标题/统计/规则命中挤一行，不够再折行）。 */
            const fileCard = {
              ...S.card,
              padding: '6px 9px', marginBottom: '2px',
              borderRadius: '6px', gap: '2px',
            }
            return h('div', { key: 'rvwrap', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              h('div', { style: S.card },
                h('div', { style: S.bar },
                  h('strong', null, '待审查文件'),
                  h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadAuditList() }, '刷新'),
                  h('input', {
                    className: 'hd-field',
                    style: { ...S.input, flex: '1 1 200px', minWidth: '140px', height: '28px', padding: '0 9px' },
                    placeholder: '筛文件：名称 / 通道…',
                    'aria-label': '筛文件',
                    value: auditFileQuery,
                    onChange: (ev: any) => setAuditFileQuery(ev.target.value),
                  }),
                  auditFileQuery ? h('button', {
                    className: 'hd-btn', style: S.btn, type: 'button',
                    onClick: () => setAuditFileQuery(''),
                  }, '清空') : null,
                  h('span', { style: S.meta },
                    auditList
                      ? `共 ${files.length} 个文件${fq ? `（筛出 ${filteredFiles.length}）` : ''}　${bad} 个有 error　${warn} 个有 warn`
                      : '正在读取待审查文件…'),
                ),
                h('div', { style: S.bar },
                  h('span', { style: S.meta }, '排序'),
                  sortBtn('time', '按时间'),
                  sortBtn('name', '按名称'),
                  sortBtn('entries', '按条目'),
                  sortBtn('problem', '按问题'),
                  h('button', {
                    className: 'hd-btn', type: 'button', title: dirTitle,
                    style: S.btn,
                    onClick: () => setAuditSortDir(auditSortDir === 'asc' ? 'desc' : 'asc'),
                  }, auditSortDir === 'asc' ? '↑ 升序' : '↓ 降序'),
                ),
                h('div', { style: S.meta }, '审查通过后自动进入 待上传（check.py 0 error 才放行）。'),
                auditList
                  ? (files.length
                    ? h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '420px' } },
                        sortedFiles.length
                          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                              ...sortedFiles.map((f: any) => h('div', { key: f.file, className: 'hd-row hd-clickable', style: fileCard, role: 'button', tabIndex: 0,
                                onClick: () => void openAuditFile(f.file),
                                onKeyDown: (e: any) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void openAuditFile(f.file) } } },
                                h('div', { style: S.bar },
                                  h('span', { style: S.pillMod }, f.lane),
                                  h('strong', null, f.name),
                                  h('span', { style: S.meta },
                                    `${f.entries} 条　已译 ${f.filled}　空译 ${f.empty}　${(f.size / 1024).toFixed(0)} KB`),
                                  h('span', { style: S.meta }, `更新 ${String(f.at).slice(0, 19).replace('T', ' ')}`),
                                  f.check
                                    ? h('span', { style: f.check.summary.error > 0 ? S.pillDel : (f.check.summary.warn > 0 ? S.pillMod : S.pillAdd) },
                                        f.check.summary.error > 0 ? `check error ${f.check.summary.error}` : (f.check.summary.warn > 0 ? `check warn ${f.check.summary.warn}` : 'check 通过'))
                                    : h('span', { style: S.pill }, '未检查'),
                                  f.hasUploaded ? h('span', { style: S.pill }, '已上传有同名') : null,
                                ),
                                f.check?.results?.length
                                  ? h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap' } },
                                      ...f.check.results.map((r: any) => h('span', { key: r.id, style: S.pillMod }, `${r.id} ${r.level || ''}`)))
                                  : null,
                              )))
                          : h('div', { style: S.empty }, '没有匹配的文件（清空筛选可恢复）。'))
                    : h('div', { style: S.empty }, '待审查（新译 / 回流）里没有 JSON 文件。'))
                  : Skeleton(S, 3, '正在读取待审查文件'),
              ),
            )
          }

          // ── 审查态：单文件 ──
          // /api/audit 返回 { ok, file:{name,lane,entries,filled,empty,hasUploaded,...}, entries:[...], check }
          const meta = auditInfo?.file || {}
          const entries: any[] = Array.isArray(auditInfo?.entries) ? auditInfo.entries : []
          const check = auditInfo?.check || null
          const counts = check?.summary || { error: 0, warn: 0, info: 0 }
          const edits = auditEdits || {}
          const flag = auditFilter || 'all'
          const matchFlag = (e: any): boolean => {
            if (flag === 'all') return true
            if (flag === 'issue') return e.flags.includes('error') || e.flags.includes('warn') || e.flags.includes('empty')
            if (flag === 'warn') return e.flags.includes('warn')
            if (flag === 'empty') return e.flags.includes('empty')
            if (flag === 'sameEn') return e.flags.includes('sameEn')
            if (flag === 'noCJK') return e.flags.includes('noCJK')
            if (flag === 'diffUploaded') return e.flags.includes('diffUploaded')
            if (flag === 'diffBase') return e.flags.includes('diffBase')
            return true
          }
          // 按 check 规则筛：只留被该规则命中的条目
          const ruleKeys = (() => {
            if (!auditRule) return null
            const set = new Set<string>()
            for (const r of check?.results || []) {
              if (r.id !== auditRule) continue
              for (const h of r.hits || []) if (h?.key) set.add(String(h.key))
            }
            return set
          })()
          const matchRule = (e: any): boolean => !ruleKeys || ruleKeys.has(String(e.key))
          const q = String(auditQuery || '').trim().toLowerCase()
          const matchQuery = (e: any): boolean => {
            if (!q) return true
            const cur = edits[e.key] !== undefined ? edits[e.key] : e.zh
            return [e.key, e.en, cur].some((v: any) => String(v || '').toLowerCase().includes(q))
          }
          let shown = entries.filter((e: any) => matchFlag(e) && matchQuery(e) && matchRule(e))
          // 审查条目排序：原顺序 / key / 英文 / 问题优先；方向可切换。
          if (auditEntrySort !== 'default') {
            const rank = (e: any): number =>
              (e.flags?.includes('error') ? 0 : e.flags?.includes('warn') ? 1 : e.flags?.includes('empty') ? 2 : 3)
            const d = auditEntryDir === 'asc' ? 1 : -1
            shown = [...shown].sort((a: any, b: any) => {
              if (auditEntrySort === 'issue') return d * (rank(a) - rank(b))
              if (auditEntrySort === 'en') return d * String(a.en || '').localeCompare(String(b.en || ''), 'zh')
              return d * String(a.key || '').localeCompare(String(b.key || ''), 'zh')
            })
          }
          const dirtyCount = Object.keys(edits).length
          const fcount = (fn: (e: any) => boolean): number => entries.filter(fn).length

          const entryCard = {
            ...S.card,
            padding: '6px 9px', marginBottom: '0', gap: '3px',
          }
          const rowView = (e: any, i: number): any => {
            const id = e.key
            const cur = edits[id] !== undefined ? edits[id] : e.zh
            return h('div', { key: 'e' + i, style: { ...entryCard, ...(edits[id] !== undefined ? S.auditRowDirty : null) } },
              h('div', { style: S.bar },
                h('span', { style: S.pill }, e.domain || '?'),
                h('code', { style: S.mdCode }, id),
                ...e.flags.map((f: string) => h('span', {
                  key: f,
                  style: f === 'error' ? S.pillDel : (f === 'warn' || f === 'sameEn' ? S.pillMod : S.pill),
                }, FLAG_LABELS[f] || f)),
              ),
              h('div', { style: { ...S.meta, whiteSpace: 'pre-wrap' } }, e.en || ''),
              (e.flags.includes('diffBase') && (e.baseZh !== undefined || e.baseEn !== undefined))
                ? h('div', { style: { ...S.meta, whiteSpace: 'pre-wrap' } },
                    `基准：${e.baseEn !== undefined ? e.baseEn : '（无此 key）'} → ${e.baseZh !== undefined && e.baseZh !== '' ? e.baseZh : '（空）'}`)
                : null,
              h('div', { style: S.bar },
                h('input', {
                  className: 'hd-field', style: { ...S.input, flex: '1 1 360px', height: '28px', padding: '0 9px' },
                  'aria-label': '译文（key ' + id + '）',
                  value: cur,
                  onChange: (ev: any) => setAuditEdits({ ...auditEdits, [id]: ev.target.value }),
                }),
                edits[id] !== undefined
                  ? h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => { const n = { ...auditEdits }; delete n[id]; setAuditEdits(n) } }, '还原')
                  : null,
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void lookForDiff(id, e.en, auditFile || auditInfo?.file?.file || undefined),
                }, '查三源'),
              ),
              e.issues && e.issues.length
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                    ...e.issues.map((it: any, j: number) => h('div', { key: 'i' + j, style: S.meta },
                      `[${it.rule}${it.level ? ' ' + it.level : ''}] ${it.msg || ''}`)))
                : null,
              modDiffLook && modDiffLook.id === id
                ? h('div', { className: 'hd-scroll', style: { ...S.body, maxHeight: '200px' } },
                    renderMarkdown(String(modDiffLook.res?.text || modDiffLook.res?.verdict || ''), S, 'look'))
                : null,
            )
          }

          const auditShown = Math.min(shown.length, Math.max(auditLimit || 200, 200))
          const auditPager = shown.length > auditShown
            ? h('div', { style: S.bar },
                h('span', { style: S.meta }, `显示 ${auditShown} / ${shown.length} 条`),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => setAuditLimit((n: number) => n + 200),
                }, '加载更多'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => setAuditLimit(shown.length),
                }, '全部展开'))
            : null
          const chip = (id: string, label: string, n: number, on: boolean): any => h('button', {
            key: id, className: 'hd-btn', type: 'button', 'aria-pressed': on,
            style: on ? S.btnOn : S.btn,
            onClick: () => { setAuditFilter(id); setAuditLimit(200) },
          }, `${label} ${n}`)
          const panelCard = { ...S.card, padding: '8px 10px', marginBottom: '0', gap: '5px' }

          /** 有未保存修改时的离开保护。 */
          const confirmLeave = (action: () => void): void => {
            if (dirtyCount > 0) {
              ask(`有 ${dirtyCount} 条未保存的修改，离开会丢失。`, action)
            } else {
              action()
            }
          }
          // 吸顶操作条：文件身份 + 保存 / 通过 / 返回常驻（1322 条时不用滚回顶部）
          const stickyBar = h('div', { style: { ...panelCard, ...S.auditSticky } },
            h('div', { style: S.bar },
              h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () =>
                confirmLeave(() => { setAuditEdits({}); setAuditFile(null); setAuditInfo(null); void loadAuditList() }) }, '← 返回列表'),
              h('strong', null, meta.name || auditFile),
              h('span', { style: S.pill }, meta.lane || ''),
              h('span', { style: S.pillAdd }, `条目 ${meta.entries ?? entries.length}`),
              meta.empty ? h('span', { style: S.pillMod }, `空译 ${meta.empty}`) : null,
              check
                ? h('span', { style: counts.error > 0 ? S.pillDel : (counts.warn > 0 ? S.pillMod : S.pillAdd) },
                    counts.error > 0 ? `check error ${counts.error}` : (counts.warn > 0 ? `check warn ${counts.warn}` : 'check 通过'))
                : h('span', { style: S.pill }, '未检查'),
              meta.hasUploaded ? h('span', { style: S.pill }, '已上传有同名') : null,
              meta.baseline ? h('span', { style: S.pill }, '对比基准：' + meta.baseline) : null,
              dirtyCount ? h('span', { style: S.pillMod }, `已改 ${dirtyCount} 条`) : null,
            ),
            h('div', { style: S.bar },
              h('button', {
                className: 'hd-btn', style: S.btn, type: 'button',
                onClick: () => confirmLeave(() => {
                  setAuditEdits({})
                  // keepEdits=true：保留当前筛选/搜索/排序，只重取数据
                  void openAuditFile(auditFile!, true)
                }),
              }, '重新读取'),
              h('button', {
                className: 'hd-btn', style: dirtyCount ? S.btnOn : S.btn, type: 'button',
                disabled: !dirtyCount,
                onClick: () => void saveAuditCurrent(),
              }, `保存修改${dirtyCount ? '（' + dirtyCount + '）' : ''}`),
              h('button', {
                className: 'hd-btn', style: S.btnOn, type: 'button',
                onClick: () => {
                  const n = dirtyCount
                  ask(`审查通过「${meta.name || auditFile}」？\n\n${n ? `会先保存 ${n} 条修改，` : ''}再跑 check.py：0 error 才移入 待上传；不过就留在待审查、不写盘。`,
                    () => void passAuditCurrent())
                },
              }, '审查通过 → 待上传'),
            ),
          )

          content = h('div', { key: 'rvwrap', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            subBar,
            stickyBar,
            h('div', { style: panelCard },
              h('div', { style: S.bar },
                chip('all', '全部', entries.length, flag === 'all'),
                chip('issue', '有问题', fcount((e: any) => e.flags.includes('error') || e.flags.includes('warn') || e.flags.includes('empty')), flag === 'issue'),
                chip('warn', 'warn', fcount((e: any) => e.flags.includes('warn')), flag === 'warn'),
                chip('empty', '空译', fcount((e: any) => e.flags.includes('empty')), flag === 'empty'),
                chip('sameEn', '与英文相同', fcount((e: any) => e.flags.includes('sameEn')), flag === 'sameEn'),
                chip('noCJK', '无中文', fcount((e: any) => e.flags.includes('noCJK')), flag === 'noCJK'),
                chip('diffUploaded', '与已上传不同', fcount((e: any) => e.flags.includes('diffUploaded')), flag === 'diffUploaded'),
                chip('diffBase', '仅对比差异项', fcount((e: any) => e.flags.includes('diffBase')), flag === 'diffBase'),
              ),
              h('div', { style: S.bar },
                h('input', {
                  className: 'hd-field',
                  style: { ...S.input, flex: '1 1 220px', minWidth: '160px', height: '28px', padding: '0 9px' },
                  placeholder: '筛条目：key / 英文 / 译文…',
                  'aria-label': '筛条目',
                  value: auditQuery,
                  onChange: (ev: any) => { setAuditQuery(ev.target.value); setAuditLimit(200) },
                }),
                auditQuery ? h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => { setAuditQuery(''); setAuditLimit(200) },
                }, '清空') : null,
                h('span', { style: S.meta }, '条目排序'),
                (() => {
                  const sb = (id: string, label: string): any => h('button', {
                    key: 'es-' + id, className: 'hd-btn', type: 'button', 'aria-pressed': auditEntrySort === id,
                    style: auditEntrySort === id ? S.btnOn : S.btn,
                    onClick: () => { setAuditEntrySort(id); setAuditEntryDir('asc') },
                  }, label)
                  return [
                    sb('issue', '问题优先'),
                    sb('default', '原顺序'),
                    sb('key', '按 key'),
                    sb('en', '按英文'),
                  ]
                })(),
                h('button', {
                  className: 'hd-btn', type: 'button',
                  style: S.btn,
                  title: auditEntryDir === 'asc' ? '当前升序，点击改为降序' : '当前降序，点击改为升序',
                  onClick: () => setAuditEntryDir(auditEntryDir === 'asc' ? 'desc' : 'asc'),
                }, auditEntryDir === 'asc' ? '↑ 升序' : '↓ 降序'),
              ),
              check && check.results && check.results.length
                ? h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', alignItems: 'center' } },
                    h('span', { style: S.meta }, 'check 规则'),
                    ...check.results.map((r: any) => h('button', {
                      key: r.id,
                      className: 'hd-btn', type: 'button',
                      'aria-pressed': auditRule === r.id,
                      title: `${r.name || ''}　命中 ${(r.hits || []).length} 条（点击按此规则筛）`,
                      style: auditRule === r.id ? S.btnOn : S.btn,
                      onClick: () => {
                        setAuditRule(auditRule === r.id ? '' : r.id)
                        setAuditLimit(200)
                      },
                    }, `${r.id} · ${(r.hits || []).length}`)))
                : null,
              auditRule
                ? h('div', { style: S.bar },
                    h('span', { style: S.meta }, `当前按规则 ${auditRule} 筛（${shown.length} 条）`),
                    h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => { setAuditRule(''); setAuditLimit(200) },
                    }, '取消规则筛选'))
                : null,
            ),
            shown.length
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                  ...shown.slice(0, auditShown).map(rowView),
                  auditPager)
              : h('div', { style: S.empty },
                  '当前筛选下没有条目。',
                  (flag !== 'all' || q || auditRule)
                    ? h('div', { style: { display: 'flex', justifyContent: 'center', marginTop: '8px' } },
                        h('button', {
                          className: 'hd-btn', style: S.btn, type: 'button',
                          onClick: () => {
                            setAuditFilter('all'); setAuditQuery(''); setAuditRule(''); setAuditLimit(200)
                          },
                        }, '清空筛选'))
                    : null),
            h('div', { style: S.meta },
              `共 ${entries.length} 条　显示 ${shown.length} 条` + (dirtyCount ? `　已改 ${dirtyCount} 条（保存后写回文件并复检）` : '')),
          )
          return content
        }
