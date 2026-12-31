/**
 * 标签页 · 模组（档案覆盖）。
 *
 * 界面域分析已统一到「体检 → 界面域」，本页只留在办模组的档案覆盖。
 */
        function loadTabMod(): void {
          void guard(async () => setModProfile(await api('/handian/api/modprofile')))
        }
        function renderTabMod(): any {
          let content: any = null
          const items: any[] = modProfile?.items || []
          content = h('div', { key: 'mp', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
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
                    h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => { setTab('scan'); setScanExtraTab('domain') },
                    }, '去体检看界面域'),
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
          return content
        }
