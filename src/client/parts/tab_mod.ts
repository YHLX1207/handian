/**
 * 标签页 · 模组（档案覆盖 / 升级复核 / 界面域）。
 *
 * 升级复核是**人工校对辅助工具**：
 *   · 旧版本（参考，只读）/ 新版本（待校对，可在下方直接改译文）
 *   · 列出「英文变了」的 key（旧英文 → 新英文、旧译文、是否仍需修改）与新增 / 删除 key
 *   · 每行可一键「查原版/术语」（三源对照，直接在行内展开）或「复制到对照」
 *   · 可勾选「保留旧译 / 待重译」标记，按标记复制待校对清单（key + 新英文 + 旧译文）
 *   · 「写出校对结果」把改动（只含改过的译文）保存成 JSON 到 待审查 或 下载；
 *     不直接写 已上传，也不自动改旧译文 —— 写不写、写哪由人决定
 */
        function loadTabMod(): void {
          void guard(async () => setModProfile(await api('/handian/api/modprofile')))
        }
        function renderTabMod(): any {
          let content: any = null
          const sub = (id: string, label: string, onClick: () => void): any =>
            h('button', {
              key: id, className: 'hd-btn', type: 'button',
              style: modTab === id ? S.btnOn : S.btn,
              onClick: () => { setModTab(id); onClick() },
            }, label)
          const subBar = h('div', { style: S.bar },
            sub('profile', '档案覆盖', () => { if (!modProfile) void guard(async () => setModProfile(await api('/handian/api/modprofile'))) }),
            sub('diff', '升级复核', () => { }),
            sub('domain', '界面域', () => { void guard(async () => setModscanData(await api('/handian/api/modscan'))) }),
          )

          if (modTab === 'diff') {
            const res = modDiffRes
            const draft = modDiffDraft || {}
            const changed: any[] = res?.changed || []
            const added: any[] = res?.added || []
            const removed: any[] = res?.removed || []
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

            content = h('div', { key: 'md', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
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
                            h('span', { style: S.pillMod }, `英文变了 ${changed.length}`),
                            h('span', { style: S.pillAdd }, `新增 ${added.length}`),
                            h('span', { style: S.pillDel }, `删除 ${removed.length}`),
                            h('span', { style: S.meta }, `未变 ${res.unchanged ?? 0}`),
                          ),
                          h('div', { style: S.bar },
                            h('button', {
                              className: 'hd-btn', style: S.btn, type: 'button',
                              onClick: () => setModDiffPick(Object.fromEntries(changed.map((c: any) => [c.key, 'todo']))),
                            }, '全部标「待重译」'),
                            h('button', {
                              className: 'hd-btn', style: S.btn, type: 'button',
                              onClick: () => setModDiffPick(Object.fromEntries(changed.map((c: any) => [c.key, 'keep']))),
                            }, '全部标「保留旧译」'),
                            h('button', {
                              className: 'hd-btn', style: S.btn, type: 'button',
                              onClick: () => copyChecklist(changed, added, removed, draft, modDiffPick),
                            }, '复制待校对清单'),
                            h('button', {
                              className: 'hd-btn', style: S.btn, type: 'button',
                              onClick: () => setModDiffDraft({}),
                            }, '清空改动'),
                          ),
                        ),
                        changed.length
                          ? h('div', null,
                              h('strong', null, `英文变了（${changed.length}）—— 旧译可能不再适用`),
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
                                className: 'hd-btn', style: S.btnOn, type: 'button',
                                onClick: () => {
                                  if (!dirty.length) { pushToast('还没有填写任何新译文', 'error'); return }
                                  ask(`把 ${dirty.length} 条改动写成 JSON 到 待审查/新译？\n\n不改旧文件；写的是新版本的完整副本。`,
                                    () => void saveModDiffResult(dirty))
                                },
                              }, '写到 待审查/新译'),
                            ),
                          )
                        })(),
                      )
                    : h('div', { style: S.err }, String(res.error || '对比失败')))
                : h('div', { style: S.empty }, '填旧版本（参考）与新版本（待校对），点「对比」。'),
            )
          } else if (modTab === 'domain') {
            const t = modscanData?.totals || {}
            content = h('div', { key: 'mdom', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              modscanData
                ? h('div', { style: S.card },
                    h('div', { style: S.bar },
                      h('span', { style: S.pill }, `已译 ${t.translated ?? 0}`),
                      h('span', { style: S.pillMod }, `未译 ${t.missing ?? 0}`),
                      h('span', { style: S.meta }, `文件 ${(modscanData.byFile || []).length} 个`),
                    ),
                    h('div', { style: S.meta }, '界面域分布与同英文不同译文见「体检 → 界面域」。'),
                  )
                : Skeleton(S, 2, '正在分析界面域'),
            )
          } else {
            const items: any[] = modProfile?.items || []
            content = h('div', { key: 'mp', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              modProfile
                ? h('div', { style: S.card },
                    h('div', { style: S.bar },
                      h('span', { style: S.pillAdd }, `已维护 ${modProfile.maintained ?? 0}`),
                      h('span', { style: S.pillDel }, `缺 ${modProfile.missing ?? 0}`),
                      h('span', { style: S.pillMod }, `草稿 ${modProfile.draft ?? 0}`),
                      h('span', { style: S.meta }, `共 ${modProfile.total ?? 0} 个在办模组`),
                      h('button', {
                        className: 'hd-btn', style: S.btn, type: 'button',
                        onClick: () => void guard(async () => setModProfile(await api('/handian/api/modprofile'))),
                      }, '刷新'),
                    ),
                    h('div', { style: S.meta }, '覆盖率 = 顶层有 approved 档案 / 在办模组；草稿不算可用。'),
                  )
                : Skeleton(S, 2, '正在检查档案覆盖'),
              modProfile
                ? h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '360px' } },
                    items.map((it: any) => h('div', { key: it.id, style: S.card },
                      h('div', { style: S.bar },
                        h('span', {
                          style: it.profile === 'ok' ? S.pillAdd : (it.profile === 'draft' ? S.pillMod : S.pillDel),
                        }, it.profile === 'ok' ? '可用' : (it.profile === 'draft' ? '草稿' : '缺档案')),
                        h('strong', null, String(it.id)),
                        h('span', { style: S.meta }, `${(it.mods || []).join(' / ')} · ${it.entries ?? 0} 条`),
                      ),
                      it.profileFile ? h('div', { style: S.meta }, String(it.profileFile)) : null,
                    )))
                  : null,
            )
          }
          return content
        }
