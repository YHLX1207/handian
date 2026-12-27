/**
 * 标签页 · 校对（模组升级的人工校对辅助工具）。
 *
 * 独立成页：日常校对时不用先切到「模组」再找子页签。
 *   · 旧版本（参考，只读）/ 新版本（待校对）
 *   · 逐条：旧英文 → 新英文、旧译文、新译文输入框、待重译/保留旧译
 *   · 行内三源对照；新增 key 可填译；删除 key 列出旧英文与旧译
 *   · 复制待校对清单 / 下载 JSON / 写到 待审查/新译（后端生成完整副本，不覆盖旧文件）
 */
        function loadTabProofread(): void {
          // 不自动跑对比；刷新「待审查文件」列表与可对比文件对
          void loadStageFiles()
          void loadProofPairs()
        }
        function renderTabProofread(): any {
          let content: any = null
          const res = modDiffRes
          const draft = modDiffDraft || {}
          const changedAll: any[] = res?.changed || []
          const added: any[] = res?.added || []
          const removed: any[] = res?.removed || []
          // 后端给出的校对建议：key → 建议对象
          const advItems: any[] = res?.advice?.items || []
          const advByKey: Record<string, any> = Object.fromEntries(advItems.map((a: any) => [a.key, a]))
          const advStats = res?.advice?.stats || null
          const filter = proofFilter || 'all'
          const changed: any[] = changedAll.filter((c: any) => {
            if (filter === 'all') return true
            const a = advByKey[c.key]
            if (!a) return false
            if (filter === 'reuse') return a.kind !== 'rewrite'
            return a.confidence === filter
          })
          const changedRows = changed.map((c: any, i: number) => {
            const id = c.key
            const d = draft[id] || {}
            const pick = modDiffPick[id] || 'todo'
            const pickBtn = (p: string, label: string): any => h('button', {
              key: p, className: 'hd-btn', type: 'button',
              style: pick === p ? S.btnOn : S.btn,
              onClick: () => setModDiffPick({ ...modDiffPick, [id]: p }),
            }, label)
            return h('div', { key: 'c' + i, style: { ...S.card, marginBottom: '0' } },
              h('div', { style: S.bar },
                h('span', { style: S.pillMod }, c.domain || '?'),
                h('code', { style: S.mdCode }, id),
                pickBtn('todo', '待重译'),
                pickBtn('keep', '保留旧译'),
              ),
              h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } },
                h('div', null,
                  h('div', { style: S.meta }, '旧英文'),
                  h('div', { style: { ...S.meta, color: T.err, whiteSpace: 'pre-wrap' } }, c.oldEn || ''),
                ),
                h('div', null,
                  h('div', { style: S.meta }, '新英文'),
                  h('div', { style: { color: T.ok, whiteSpace: 'pre-wrap' } }, c.newEn || ''),
                ),
              ),
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '旧译文：'),
                h('span', null, c.oldZh || '（空）'),
              ),
              (() => {
                const a = advByKey[id]
                if (!a) return null
                const kindLabel: Record<string, string> = {
                  'case-punct': '仅大小写/标点变化', extend: '扩写（旧译可复用）', trim: '截短（旧译可参考）',
                  minor: '少量改动（旧译可参照）', rewrite: '重写（旧译大概率不适用）',
                }
                const confLabel: Record<string, string> = { high: '高置信', medium: '中置信', low: '无精确依据' }
                return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', padding: '6px 8px', borderRadius: '8px', background: 'color-mix(in srgb, ' + T.accent + ' 6%, transparent)', border: '1px solid color-mix(in srgb, ' + T.accent + ' 20%, transparent)' } },
                  h('div', { style: S.bar },
                    h('span', { style: a.confidence === 'high' ? S.pillAdd : (a.confidence === 'medium' ? S.pillMod : S.pillDel) }, confLabel[a.confidence] || a.confidence),
                    h('span', { style: S.pill }, kindLabel[a.kind] || a.kind),
                    h('span', { style: S.meta }, a.why || ''),
                  ),
                  a.sources && a.sources.length
                    ? h('div', { style: S.bar },
                        h('span', { style: S.meta }, '依据：'),
                        ...a.sources.slice(0, 5).map((s: any, j: number) => h('span', { key: 's' + j, style: S.pill },
                          `${({ vanilla: '原版', term: '术语', ours: '历史', ref: '参考', similar: '相似' } as any)[s.kind] || s.kind}「${s.zh}」` + (s.count ? `×${s.count}` : '') + (s.kind === 'similar' ? `（${s.detail || ''}）` : ''))),
                      )
                    : null,
                  a.suggested
                    ? h('div', { style: S.bar },
                        h('span', { style: S.meta }, '建议译文：'),
                        h('strong', null, a.suggested),
                        a.kind === 'extend' && a.addedEn
                          ? h('span', { style: S.meta }, `（旧译可复用，新增「${a.addedEn}」需补译）`)
                          : null,
                        h('button', {
                          className: 'hd-btn', style: S.btnOn, type: 'button',
                          onClick: () => {
                            setModDiffDraft({ ...modDiffDraft, [id]: { ...d, newZh: a.suggested } })
                            pushToast('已采用建议译文，可继续修改')
                          },
                        }, '采用建议'),
                      )
                    : h('div', { style: S.meta }, '无精确依据：可点「查三源」看相关词，或按规范人工翻译。'),
                )
              })(),
              h('div', { style: S.bar },
                h('input', {
                  className: 'hd-field', style: S.input,
                  'aria-label': '新译文（key ' + id + '）',
                  placeholder: '新译文（留空 = 不写；可先点「查」看三源依据）',
                  value: d.newZh ?? '',
                  onChange: (e: any) => setModDiffDraft({ ...modDiffDraft, [id]: { ...d, newZh: e.target.value } }),
                }),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void lookForDiff(id, c.newEn),
                }, '查三源'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => { setLookText(c.newEn || ''); setLookRes(null); setTab('look') },
                }, '到对照页'),
              ),
              modDiffLook && modDiffLook.id === id
                ? h('div', { className: 'hd-scroll', style: { ...S.body, maxHeight: '220px' } },
                    renderMarkdown(String(modDiffLook.res?.text || modDiffLook.res?.verdict || ''), S, 'look'))
                : null,
            )
          })
          const addedRows = added.map((a: any, i: number) => {
            const id = a.key
            const d = draft[id] || {}
            return h('div', { key: 'a' + i, style: S.card },
              h('div', { style: S.bar },
                h('span', { style: S.pillAdd }, '新增'),
                h('span', { style: S.pill }, a.domain || '?'),
                h('code', { style: S.mdCode }, id),
              ),
              h('div', { style: S.meta }, a.en || ''),
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '当前译文：' + (a.zh || '（空）')),
                h('input', {
                  className: 'hd-field', style: S.input,
                  'aria-label': '新译文（新增 key ' + id + '）',
                  placeholder: '新译文（留空 = 不写）',
                  value: d.newZh ?? '',
                  onChange: (e: any) => setModDiffDraft({ ...modDiffDraft, [id]: { ...d, newZh: e.target.value } }),
                }),
              ),
            )
          })
          const removedRows = removed.map((r: any, i: number) =>
            h('div', { key: 'r' + i, style: S.meta },
              `删除 [${r.domain || '?'}/${r.key}] ${String(r.en || '').slice(0, 60)}（旧译 ${String(r.zh || '').slice(0, 30)}）`))

          const oldLanes = ['已上传', '待上传', '待审查/新译', '待审查/回流']
          const newLanes = ['待处理/新译', '待处理/回流']
          const oldOptions = proofFiles.filter((f) => oldLanes.includes(f.lane))
            .flatMap((f) => f.names.map((n) => ({ lane: f.lane, name: n })))
          const newOptions = proofFiles.filter((f) => newLanes.includes(f.lane))
            .flatMap((f) => f.names.map((n) => ({ lane: f.lane, name: n })))
          content = h('div', { key: 'md', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.card },
              h('div', { style: S.bar },
                h('strong', null, '现有文件（自动抓取）'),
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadProofPairs() }, '刷新'),
                h('span', { style: S.meta },
                  proofFiles.length
                    ? proofFiles.map((f) => `${f.lane} ${f.names.length}`).join('　')
                    : '正在读取各阶段目录…'),
              ),
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '旧版本'),
                h('select', {
                  className: 'hd-field', style: { ...S.input, flex: '1 1 320px' },
                  'aria-label': '旧版本文件', value: modDiffOld,
                  onChange: (e: any) => setModDiffOld(e.target.value),
                },
                  h('option', { value: '' }, '（选择旧版本）'),
                  ...oldOptions.map((o) => h('option', { key: o.lane + '/' + o.name, value: o.lane + '/' + o.name }, o.lane + ' / ' + o.name)),
                ),
                h('span', { style: S.meta }, '新版本'),
                h('select', {
                  className: 'hd-field', style: { ...S.input, flex: '1 1 320px' },
                  'aria-label': '新版本文件', value: modDiffNew,
                  onChange: (e: any) => setModDiffNew(e.target.value),
                },
                  h('option', { value: '' }, '（选择新版本）'),
                  ...newOptions.map((o) => h('option', { key: o.lane + '/' + o.name, value: o.lane + '/' + o.name }, o.lane + ' / ' + o.name)),
                ),
                h('button', { className: 'hd-btn', style: S.btnOn, type: 'button', onClick: () => void runModDiff() }, '对比'),
              ),
              h('div', { style: S.meta }, '进入校对页会自动读取各阶段文件，并优先填入「待处理/新译」里最新的文件；旧版本自动找同名文件。'),
            ),
            h('div', { style: S.card },
              h('div', { style: S.meta },
                '人工校对辅助：先算清「哪些 key 的英文变了 / 新增 / 删除」（纯事实），再逐条判断旧译是否仍适用。' +
                '不调模型、不自动改旧译文；写出结果只写 待审查 或下载。'),
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-moddiff-old', name: 'moddiffOld', 'aria-label': '旧版本 JSON（参考，只读）',
                  className: 'hd-field', style: S.input, placeholder: '旧版本（参考）：如 已上传/3830500541.json',
                  value: modDiffOld, onChange: (e: any) => setModDiffOld(e.target.value),
                }),
                h('input', {
                  id: 'hd-moddiff-new', name: 'moddiffNew', 'aria-label': '新版本 JSON（待校对）',
                  className: 'hd-field', style: S.input, placeholder: '新版本（待校对）：如 待处理/新译/3830500541.json',
                  value: modDiffNew, onChange: (e: any) => setModDiffNew(e.target.value),
                }),
                h('button', {
                  className: 'hd-btn', style: S.btnOn, type: 'button',
                  onClick: () => void runModDiff(),
                }, '对比'),
              ),
            ),
            res
              ? (res.ok
                  ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                      h('div', { style: S.card },
                        h('div', { style: S.bar },
                          h('span', { style: S.pillMod }, `英文变了 ${changedAll.length}`),
                          h('span', { style: S.pillAdd }, `新增 ${added.length}`),
                          h('span', { style: S.pillDel }, `删除 ${removed.length}`),
                          h('span', { style: S.meta }, `未变 ${res.unchanged ?? 0}`),
                        ),
                        h('div', { style: S.bar },
                          h('button', {
                            className: 'hd-btn', style: S.btn, type: 'button',
                            onClick: () => setModDiffPick(Object.fromEntries(changedAll.map((c: any) => [c.key, 'todo']))),
                          }, '全部标「待重译」'),
                          h('button', {
                            className: 'hd-btn', style: S.btn, type: 'button',
                            onClick: () => setModDiffPick(Object.fromEntries(changedAll.map((c: any) => [c.key, 'keep']))),
                          }, '全部标「保留旧译」'),
                          h('button', {
                            className: 'hd-btn', style: S.btn, type: 'button',
                            onClick: () => copyChecklist(changedAll, added, removed, draft, modDiffPick),
                          }, '复制待校对清单'),
                          h('button', {
                            className: 'hd-btn', style: S.btn, type: 'button',
                            onClick: () => setModDiffDraft({}),
                          }, '清空改动'),
                          h('button', {
                            className: 'hd-btn', style: S.btnOn, type: 'button',
                            onClick: () => {
                              const next: Record<string, { newZh?: string }> = { ...modDiffDraft }
                              let n = 0
                              for (const a of advItems) {
                                if (a.confidence === 'high' && a.suggested) { next[a.key] = { ...(next[a.key] || {}), newZh: a.suggested }; n++ }
                              }
                              setModDiffDraft(next)
                              pushToast(n ? `已采用 ${n} 条高置信建议（可继续修改）` : '没有高置信建议可自动采用')
                            },
                          }, '采用全部高置信建议'),
                        ),
                        advStats
                          ? h('div', { style: S.bar },
                              h('span', { style: S.meta }, `建议：${advStats.total} 条　高置信 ${advStats.high}　中置信 ${advStats.medium}　无依据 ${advStats.low}　可复用旧译 ${advStats.reuse}`),
                              ...(['all', 'high', 'medium', 'low', 'reuse'] as string[]).map((f) => h('button', {
                                key: f, className: 'hd-btn', type: 'button',
                                style: filter === f ? S.btnOn : S.btn,
                                onClick: () => setProofFilter(f),
                              }, ({ all: `全部 ${advStats.total}`, high: `高置信 ${advStats.high}`, medium: `中置信 ${advStats.medium}`, low: `无依据 ${advStats.low}`, reuse: `可复用旧译 ${advStats.reuse}` } as any)[f])),
                            )
                          : null,
                      ),
                      changed.length
                        ? h('div', null,
                            h('strong', null, `英文变了（${changedAll.length}${changed.length !== changedAll.length ? '，显示 ' + changed.length : ''}）—— 旧译可能不再适用`),
                            ...changedRows)
                        : h('div', { style: S.empty }, '没有「英文变了」的 key。'),
                      added.length
                        ? h('div', null, h('strong', null, `新增 key（${added.length}）—— 待翻译`), ...addedRows)
                        : null,
                      removed.length
                        ? h('div', { style: S.card }, h('strong', null, `删除 key（${removed.length}）`), ...removedRows)
                        : null,
                      (() => {
                        const dirty = Object.entries(draft).filter(([, v]: any) => String(v?.newZh || '').trim())
                        return h('div', { style: S.card },
                          h('strong', null, '写出校对结果'),
                          h('div', { style: S.meta },
                            `已填写 ${dirty.length} 条新译文；只写出这些 key（新版本里的其余 key 原样保留）。`),
                          h('div', { style: S.bar },
                            h('button', {
                              className: 'hd-btn', style: S.btn, type: 'button',
                              onClick: () => downloadModDiffResult(dirty),
                            }, '下载 JSON'),
                            h('button', {
                              className: 'hd-btn', style: S.btn, type: 'button',
                              onClick: () => {
                                if (!dirty.length) { pushToast('还没有填写任何新译文', 'error'); return }
                                ask(`把 ${dirty.length} 条改动写成 JSON 到 待审查/新译？\n\n不改旧文件；写的是新版本的完整副本。`,
                                  () => void saveModDiffResult(dirty, '待审查/新译'))
                              },
                            }, '存到 待审查/新译'),
                            h('button', {
                              className: 'hd-btn', style: S.btnOn, type: 'button',
                              onClick: () => {
                                if (!dirty.length) { pushToast('还没有填写任何新译文', 'error'); return }
                                ask(`校对通过，写入 待上传？\n\n会先跑 check.py：0 error 才进 待上传；不过就留在原地、不写盘。`,
                                  () => void saveModDiffResult(dirty, '待上传'))
                              },
                            }, '校对通过 → 待上传'),
                          ),
                        )
                      })(),
                    )
                  : h('div', { style: S.err }, String(res.error || '对比失败')))
              : h('div', { style: S.empty }, '填旧版本（参考）与新版本（待校对），点「对比」。'),

            proofPairs.length
              ? h('div', { style: { ...S.card, marginTop: '12px' } },
                  h('div', { style: S.bar },
                    h('strong', null, '可对比的文件对（自动发现）'),
                    h('span', { style: S.meta }, '同名文件同时出现在旧版本与新版本目录'),
                    h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => void loadProofPairs(),
                    }, '刷新'),
                  ),
                  proofPairs.slice(0, 12).map((p: any) => h('div', { key: p.old + '|' + p.new, style: S.row },
                    h('div', { style: S.bar },
                      h('span', { style: S.pill }, p.status),
                      h('strong', null, p.name),
                      h('span', { style: S.meta }, p.old + ' → ' + p.new),
                      h('button', {
                        className: 'hd-btn', style: S.btnOn, type: 'button',
                        onClick: () => {
                          setModDiffOld(p.old); setModDiffNew(p.new); setModDiffRes(null)
                          pushToast('已填入旧/新版本，点「对比」开始校对')
                        },
                      }, '填入'),
                    ),
                  )),
                )
              : null,

            h('div', { style: { ...S.card, marginTop: '12px' } },
              h('div', { style: S.bar },
                h('strong', null, '待审查文件 → 待上传'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void loadStageFiles(),
                }, '刷新'),
                h('span', { style: S.meta }, '校对通过后直接移动；check.py 0 error 才放行'),
              ),
              stageFiles.length
                ? h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '300px' } },
                    stageFiles.map((f) => h('div', { key: f.lane + f.name, style: S.row },
                      h('div', { style: S.bar },
                        h('span', { style: S.pill }, f.lane),
                        h('strong', null, f.name),
                        h('span', { style: S.meta }, (f.size / 1024).toFixed(0) + ' KB'),
                        h('button', {
                          className: 'hd-btn', style: S.btnOn, type: 'button',
                          onClick: () => ask(`「${f.name}」校对通过，移入 待上传？\n\n会先跑 check.py：0 error 才移动。`,
                            () => void promoteStageFile(f.lane, f.name)),
                        }, '通过 → 待上传'),
                      ),
                    )))
                : h('div', { style: S.empty }, '待审查（新译/回流）里没有 JSON 文件。'),
            ),
          )
          return content
        }
