/**
 * 标签页 · 模组（档案覆盖 / 升级对比 / 界面域）。
 *
 * 三个子页签：
 *   · 档案覆盖（`GET /api/modprofile`）—— 哪些在办模组有可用档案
 *   · 升级对比（`GET /api/moddiff?old=&new=`）—— 英文变了 / 新增 / 删除
 *   · 界面域（`GET /api/modscan`）—— 域分布 / 跨域撞词 / 同英文不同译文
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
            sub('diff', '升级对比', () => { }),
            sub('domain', '界面域', () => { void guard(async () => setModscanData(await api('/handian/api/modscan'))) }),
          )

          if (modTab === 'diff') {
            content = h('div', { key: 'md', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              h('div', { style: S.card },
                h('div', { style: S.meta },
                  '纯事实对比：同名 key 的英文原文变了 / 新增 / 删除；旧译文是否仍适用由 agent 或人判断。'),
                h('div', { style: S.bar },
                  h('input', {
                    id: 'hd-moddiff-old', name: 'moddiffOld', 'aria-label': '旧版本 JSON（相对阶段目录或绝对路径）',
                    className: 'hd-field', style: S.input, placeholder: '旧版本：如 待审查/新译/3830500541.json',
                    value: modDiffOld, onChange: (e: any) => setModDiffOld(e.target.value),
                  }),
                  h('input', {
                    id: 'hd-moddiff-new', name: 'moddiffNew', 'aria-label': '新版本 JSON（相对阶段目录或绝对路径）',
                    className: 'hd-field', style: S.input, placeholder: '新版本：如 待处理/新译/3830500541.json',
                    value: modDiffNew, onChange: (e: any) => setModDiffNew(e.target.value),
                  }),
                  h('button', {
                    className: 'hd-btn', style: S.btnOn, type: 'button',
                    onClick: () => void runModDiff(),
                  }, '对比'),
                ),
              ),
              modDiffRes
                ? (modDiffRes.ok
                    ? h('div', { style: S.card },
                        h('div', { style: S.bar },
                          h('span', { style: S.pillAdd }, `英文变了 ${(modDiffRes.changed || []).length}`),
                          h('span', { style: S.pill }, `新增 ${(modDiffRes.added || []).length}`),
                          h('span', { style: S.pillDel }, `删除 ${(modDiffRes.removed || []).length}`),
                        ),
                        ...(modDiffRes.changed || []).slice(0, 40).map((x: any, i: number) =>
                          h('div', { key: 'c' + i, style: S.meta },
                            `[${x.group || ''}/${x.key || ''}] ${String(x.old || '').slice(0, 60)} → ${String(x.new || '').slice(0, 60)}`)),
                        ...(modDiffRes.added || []).slice(0, 20).map((x: any, i: number) =>
                          h('div', { key: 'a' + i, style: S.meta }, `+ [${x.group || ''}/${x.key || ''}] ${String(x.en || x.new || '').slice(0, 70)}`)),
                      )
                    : h('div', { style: S.err }, String(modDiffRes.error || '对比失败')))
                : h('div', { style: S.empty }, '填旧 / 新两个 JSON，点「对比」。'),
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
