/**
 * 标签页 · 模组（档案覆盖 / 界面域）。
 *
 * 升级复核已独立成「校对」页（`tab_proofread.ts`），本页只留在办模组的档案与界面域。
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
            sub('domain', '界面域', () => { void guard(async () => setModscanData(await api('/handian/api/modscan'))) }),
          )

          if (modTab === 'domain') {
            const t = modscanData?.totals || {}
            const domCount = new Map<string, number>()
            for (const b of (modscanData?.byFile || [])) {
              for (const d of (b.domains || [])) domCount.set(d, (domCount.get(d) ?? 0) + 1)
            }
            const domTop = [...domCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)
            const variants = modscanData?.sameEnDiffZh || []
            content = h('div', { key: 'mdom', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              modscanData
                ? h('div', { style: S.card },
                    h('div', { style: S.bar },
                      h('span', { style: S.pill }, `已译 ${t.translated ?? 0}`),
                      h('span', { style: S.pillMod }, `未译 ${t.missing ?? 0}`),
                      h('span', { style: S.meta }, `文件 ${(modscanData.byFile || []).length} 个`),
                      h('span', { style: S.meta }, `同英文不同译 ${variants.length} 组`),
                      h('button', {
                        className: 'hd-btn', style: S.btn, type: 'button',
                        onClick: () => { setTab('scan'); setScanExtraTab('domain') },
                      }, '看完整界面域分析'),
                    ),
                    domTop.length
                      ? h('div', { style: S.bar },
                          ...domTop.map(([d, n]) =>
                            h('span', { key: d, style: S.pill }, `${d} ${n}`)),
                        )
                      : h('div', { style: S.meta }, '暂无界面域分布数据。'),
                    h('div', { style: S.meta }, '完整列表（跨域撞词 / 同英文不同译）在「体检 → 界面域」。'),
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
