        function loadTabSettings(): void { void loadSettings(); void loadStorage(); void loadKbs(); void loadBackups() }
        function renderSettingsCore(): any {
          let content: any = null
          const setRow = (it: SettingItem): any => {
            /**
             * 把设置项与它的输入框**程序化关联**起来。
             *
             * 为什么需要：可见标签本来就有（左边 `code` 键名 + 右边中文说明），
             * 但**没有任何程序化关联** —— 实测 `aria-label` 0 处、`id` 0 处、
             * `htmlFor` 0 处。于是屏幕阅读器把 19 个控件都念成一样的「编辑框」，
             * 分不出是「自动批准阈值」还是「注入预算」。
             *
             * 做法：给控件 `id`，用 `<label htmlFor>` 指过去；
             * 说明文字用 `aria-describedby` 带上（读作「xxx，编辑框，当前……说明」）。
             *
             * 键名可能含 `.` 等字符，要净化成合法 id。
             */
            const inpId = 'hd-set-' + String(it.key).replace(/[^a-zA-Z0-9_-]/g, '_')
            const descId = inpId + '-desc'
            // 屏幕阅读器读到的名字：键名 + 说明（比单读「开」「关」有用得多）
            const ariaName = `${it.key}：${it.desc || ''}`.trim()

            const label = h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
              // 用 <label htmlFor> 关联（点键名也能聚焦到控件）
              h('label', { htmlFor: inpId, style: { display: 'inline-flex', alignItems: 'center', cursor: 'pointer' } },
                h('code', { style: S.mdCode }, it.key)),
              it.changed ? h('span', { style: S.pillMod }, '已改') : null,
              h('span', { id: descId, style: S.meta }, it.desc),
            )
            const ctl = ((): any => {
              if (it.type === 'bool') {
                return h('label', { style: S.check },
                  h('input', {
                    id: inpId, name: it.key,
                    type: 'checkbox',
                    checked: String(it.value) === 'true',
                    // 外层 label 的文本只有「开/关」，会被读成那个 —— 明确给个名字
                    'aria-label': ariaName,
                    'aria-describedby': descId,
                    onChange: (e: any) => void saveSetting(it.key, e.target.checked),
                  }),
                  h('span', { style: S.meta }, String(it.value) === 'true' ? '开' : '关'))
              }
              if (it.type === 'int') {
                return h('div', { style: S.bar },
                  h('input', {
                    id: inpId, name: it.key,
                    type: 'number', style: { ...S.input, minWidth: '90px', flex: '0 0 90px' },
                    'aria-label': ariaName,
                    'aria-describedby': descId,
                    defaultValue: it.value,
                    min: it.min, max: it.max,
                    onBlur: (e: any) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v) && String(v) !== it.value) void saveSetting(it.key, v)
                    },
                  }),
                  h('span', { style: S.meta },
                    it.min !== undefined ? `范围 ${it.min}–${it.max}` : ''))
              }
              return h('input', {
                id: inpId, name: it.key,
                'aria-label': ariaName,
                'aria-describedby': descId,
                className: 'hd-field',
                style: S.input, defaultValue: it.value,
                placeholder: it.type === 'list' ? '逗号分隔' : '',
                onBlur: (e: any) => {
                  if (e.target.value !== it.value) void saveSetting(it.key, e.target.value)
                },
              })
            })()
            return h('div', { key: it.key, style: S.card },
              label, ctl,
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '默认 ' + it.def),
                it.changed
                  ? h('button', {
                      className: 'hd-btn',
                      style: S.btn, type: 'button',
                      onClick: () => void resetSetting(it.key),
                    }, '恢复默认')
                  : null,
              ),
            )
          }

          const st = storage
          // 按 key 前缀分组；每组可折叠
          const groupOf = (key: string): string => {
            if (key.startsWith('inject')) return '注入'
            if (key.startsWith('learn') || key.startsWith('incremental')) return '体检与回流'
            if (key.startsWith('import') || key.startsWith('backup')) return '导入导出与备份'
            return '其他'
          }
          const q = settingsQuery.trim().toLowerCase()
          const visible = settings.filter((it: any) =>
            !q || String(it.key).toLowerCase().includes(q) || String(it.desc || '').toLowerCase().includes(q))
          const groups: string[] = []
          for (const it of visible) { const g = groupOf(String(it.key)); if (!groups.includes(g)) groups.push(g) }
          const toggleGroup = (g: string): void => setSettingsCollapsed(
            settingsCollapsed.includes(g) ? settingsCollapsed.filter((x: string) => x !== g) : [...settingsCollapsed, g])
          const settingsBlock = h('div', null,
            h('div', { style: S.bar },
              h('input', {
                id: 'hd-settings-q', name: 'settingsQuery',
                'aria-label': '搜索设置项（键名或说明）',
                className: 'hd-field', style: S.input,
                placeholder: '搜索设置项（键名或说明）',
                value: settingsQuery,
                onChange: (e: any) => setSettingsQuery(e.target.value),
              }),
              q ? h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => setSettingsQuery('') }, '清除') : null,
              h('span', { style: S.meta }, `显示 ${visible.length} / ${settings.length} 项`),
            ),
            // settings 尚未拿到且没报错 → 骨架屏（区分「加载中」与「真的为空」）
            ...(!settings.length && !err
              ? [Skeleton(S, 3, '正在加载设置项')]
              : groups.map((g) => {
              const items = visible.filter((it: any) => groupOf(String(it.key)) === g)
              const collapsed = settingsCollapsed.includes(g) && !q
              return h('div', { key: 'g-' + g, style: { marginTop: '6px' } },
                h('button', {
                  className: 'hd-btn', type: 'button',
                  style: { ...S.bar, background: 'transparent', border: 'none', padding: '4px 0', cursor: 'pointer', color: T.text, width: '100%', justifyContent: 'flex-start' },
                  'aria-expanded': !collapsed,
                  'aria-label': (collapsed ? '展开分组 ' : '折叠分组 ') + g,
                  onClick: () => toggleGroup(g),
                }, (collapsed ? '▸ ' : '▾ ') + g + '（' + items.length + '）'),
                collapsed ? null : items.map(setRow),
              )
            })),
          )
          content = h('div', { key: 'se', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.meta }, '设置（改完立即生效）'),
            settingsBlock,

            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '存储位置'),
              h('div', { style: S.meta },
                '派生态（索引/版本/备份/审查/指纹）。知识正文永远在知识库根下，搬家不会动它。'),
            ),
            st
              ? h('div', { style: S.card },
                  h('div', null, '当前位置：' + String(st.storageRoot || '')),
                  h('div', { style: S.meta },
                    '来源 ' + String(st.source || '?') + ' · ' +
                    String(st.files ?? 0) + ' 文件 · ' +
                    (Number(st.bytes ?? 0) / 1024).toFixed(0) + ' KB'),
                  h('div', { style: S.meta },
                    st.counts ? ('知识 ' + st.counts.docs + ' / 候选 ' + st.counts.proposals +
                      ' / 指纹 ' + st.counts.findings) : ''),
                  // ── 逐项占用 ──────────────────────────────────────
                  // 总数字看不出「谁占得最多、能不能清」。实测 backups/ 一度占 63%，
                  // 而汇总只显示一个总数 —— 所以这里按项列出（大项在前）。
                  (st.breakdown && st.breakdown.length)
                    ? h('div', { style: { marginTop: '6px' } },
                        h('div', { style: S.meta }, '各项占用（大项在前）：'),
                        h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '190px' } },
                          st.breakdown.map((b: any) => h('div', {
                            key: b.name, className: 'hd-row', style: S.row,
                          },
                            h('span', {
                              style: b.optional ? S.pill : S.pillMod,
                            }, b.optional ? '可清' : '保留'),
                            ' ',
                            h('strong', null, String(b.name)),
                            h('span', { style: S.meta },
                              `　${b.files} 文件　${(Number(b.bytes) / 1024).toFixed(1)} KB` +
                              (b.note ? `　${b.note}` : '')),
                          )),
                        ),
                      )
                    : null,
                  h('div', { style: S.bar },
                    h('input', {
                      className: 'hd-field',
                      'aria-label': '存储迁移的目标目录（绝对路径，且必须是空目录）',
                      id: 'hd-storage-target', name: 'storageTarget',
                      style: S.input, placeholder: '目标目录（绝对路径，且必须是空目录）',
                      value: storageTarget,
                      onChange: (e: any) => setStorageTarget(e.target.value),
                    }),
                    h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void preflightStorage() }, '预检'),
                  ),
                  storagePre
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                        ...(storagePre.checks || []).map((ck: any, i: number) =>
                          h('div', { key: i, style: ck.ok ? S.meta : S.err },
                            (ck.ok ? '✓ ' : '✗ ') + ck.name + (ck.detail ? '　' + ck.detail : ''))),
                        storagePre.ok
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnDanger, type: 'button',
                              onClick: () => ask('迁移派生态到新目录？会先自动备份，校验通过才切指针。',
                                () => void doMigrate()),
                            }, `确认迁移（${storagePre.files} 文件 / ${(storagePre.bytes / 1024).toFixed(0)} KB）`)
                          : h('div', { style: S.err }, '预检未通过，不能迁移'),
                      )
                    : null,
                )
              : h('div', { style: S.meta }, '加载存储状态…'),

            // ── 多知识库 ──────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '多知识库'),
              h('div', { style: S.meta },
                '注册表在知识库根（hd-kbs.yml）。只登记不复制 —— 每篇知识只有一份正文；' +
                '跨库检索是分别读、合并结果。'),
            ),
            kbs.length
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                  kbs.map((k) => h('div', {
                    key: k.id,
                    style: { ...S.card, opacity: k.exists ? 1 : 0.55 },
                  },
                    h('div', { style: S.bar },
                      h('strong', null, k.name || k.id),
                      h('span', { style: S.pill }, k.scope === 'user' ? '可跨项目' : '本项目'),
                      k.isDefault ? h('span', { style: S.pillMod }, '默认') : null,
                      k.isCurrent ? h('span', { style: S.pill }, '当前库') : null,
                      !k.exists ? h('span', { style: S.pillDel }, '路径不存在') : null,
                      h('span', { style: S.meta }, `${k.docs} 篇`),
                    ),
                    h('div', { style: S.meta }, k.root),
                    h('div', { style: S.bar },
                      k.isDefault
                        ? null
                        : h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => void useKb(k.id),
                          }, '设为默认'),
                      k.isCurrent
                        ? null
                        : h('button', {
                            className: 'hd-btn',
                            style: S.btnDanger, type: 'button',
                            onClick: () => ask(`注销「${k.id}」？只是不再登记，文件一个都不删。`,
                              () => void removeKb(k.id)),
                          }, '注销'),
                    ),
                  )),
                )
              : kbLoaded
                ? h('div', { style: S.empty }, '还没有注册别的库。')
                : Skeleton(S, 2, '正在加载知识库列表'),
            h('div', { style: S.card },
              h('div', { style: S.meta }, '注册另一个库'),
              h('div', { style: S.bar },
                h('input', {
                  className: 'hd-field',
                  'aria-label': '新知识库的 id（英文小写，用于注册表键）',
                  id: 'hd-kb-id', name: 'kbId',
                  style: { ...S.input, flex: '0 1 90px' }, placeholder: 'id',
                  value: kbForm.id,
                  onChange: (e: any) => setKbForm({ ...kbForm, id: e.target.value }),
                }),
                h('input', {
                  className: 'hd-field',
                  'aria-label': '新知识库的根目录（绝对路径）',
                  id: 'hd-kb-root', name: 'kbRoot',
                  style: S.input, placeholder: '/绝对/路径/到/另一个/知识库',
                  value: kbForm.root,
                  onChange: (e: any) => setKbForm({ ...kbForm, root: e.target.value }),
                }),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button', onClick: () => void addKb(),
                }, '注册'),
              ),
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-kb-name', name: 'kbName',
                  'aria-label': '新知识库的显示名（可选）',
                  className: 'hd-field',
                  style: { ...S.input, flex: '0 1 120px' }, placeholder: '显示名（可选）',
                  value: kbForm.name,
                  onChange: (e: any) => setKbForm({ ...kbForm, name: e.target.value }),
                }),
                h('label', { style: S.check },
                  h('input', {
                    id: 'hd-kb-scope', name: 'kbScope',
                    'aria-label': '可跨项目共享（注册为 user 作用域）',
                    type: 'checkbox',
                    checked: kbForm.scope === 'user',
                    onChange: (e: any) => setKbForm({
                      ...kbForm, scope: e.target.checked ? 'user' : 'project',
                    }),
                  }),
                  h('span', { style: S.meta }, '可跨项目共享'),
                ),
              ),
            ),
            (() => {
              if (!kbs.length) return null
              const others = kbs.filter((k) => !k.isCurrent && k.exists)
              if (!others.length) return null
              return h('div', { style: S.card },
                h('div', { style: S.meta }, '跨库检索（分别读、合并结果，结果带来源库）'),
                h('div', { style: S.bar },
                  h('input', {
                    className: 'hd-field',
                    'aria-label': '跨库检索的关键词（多词按 AND）',
                    id: 'hd-kb-query', name: 'kbQuery',
                    style: S.input, placeholder: '关键词（多词按 AND）',
                    value: kbQuery,
                    onChange: (e: any) => setKbQuery(e.target.value),
                    onKeyDown: (e: any) => { if (e.key === 'Enter') void searchKbs() },
                  }),
                  h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void searchKbs() }, '跨库搜'),
                ),
                kbHits.length
                  ? h('div', null,
                      h('div', { className: 'hd-scroll', style: S.list },
                        kbHits.slice(0, pageKbHits.shown).map((r: any, i: number) => h('div', {
                          key: i, className: 'hd-row', style: S.row,
                        },
                          h('span', { style: S.pill }, String(r.sourceKb ?? '?')),
                          ' ',
                          h('strong', null, String(r.title ?? '')),
                          h('div', { style: S.meta }, String(r.kind ?? '')),
                        ))),
                      pagerBar(S, pageKbHits))
                  : h('div', { style: S.meta }, '没有跨库结果。'),
              )
            })(),

            // ── 备份与恢复 ────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '备份与恢复'),
              h('div', { style: S.meta },
                '备份的是派生态（索引/审查/版本/指纹）。恢复前会自动再备份一份当前状态，' +
                '恢复错了用那份再恢复即可。'),
            ),
            h('div', { style: S.bar },
              h('button', {
                className: 'hd-btn', style: S.btn, type: 'button',
                onClick: () => void loadBackups(),
              }, '刷新'),
              h('button', {
                className: 'hd-btn', style: S.btnOn, type: 'button',
                onClick: () => void createBackupNow(),
              }, '现在备份一份'),
              h('button', {
                className: 'hd-btn', style: S.btn, type: 'button',
                onClick: () => ask('只保留最新 5 份备份？\n\n更早的会被删除，无法恢复。', () => void pruneBackupsNow(5)),
              }, '清理旧备份（保留 5 份）'),
            ),
            backups.length
              ? h('div', null,
                  h('div', { className: 'hd-scroll', style: S.list },
                    backups.slice(0, pageBackups.shown).map((b: any) => h('div', {
                      key: b.name, style: S.card,
                    },
                    h('div', { style: S.bar },
                      h('strong', null, String(b.name).replace('backup_', '')),
                      b.restorable
                        ? h('span', { style: S.pillAdd }, '可恢复')
                        : h('span', { style: S.pillDel }, '无数据库'),
                      h('span', { style: S.meta },
                        String(b.files) + ' 文件 / ' + (Number(b.bytes) / 1024).toFixed(0) + ' KB'),
                    ),
                    b.counts
                      ? h('div', { style: S.meta },
                          '知识 ' + b.counts.docs + ' / 候选 ' + b.counts.proposals +
                          ' / 指纹 ' + b.counts.findings)
                      : null,
                    b.note ? h('div', { style: S.meta }, String(b.note)) : null,
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn', style: S.btn, type: 'button',
                        onClick: () => void previewBackupByName(b.name),
                      }, '预览'),
                      b.restorable
                        ? h('button', {
                            className: 'hd-btn', style: S.btnDanger, type: 'button',
                            onClick: () => ask(
                              '恢复到「' + b.name + '」？\n\n会用这份备份覆盖当前索引/审查/版本；' +
                              '恢复前会先自动备份当前状态。',
                              () => void restoreBackupByName(b.name)),
                          }, '恢复')
                        : null,
                    ),
                  ))),
                  pagerBar(S, pageBackups))
              : h('div', { style: S.empty }, '还没有备份。点「现在备份一份」即可。'),
            backupPreview
              ? h('div', { style: S.card },
                  h('div', { style: S.bar },
                    h('strong', null, '预览：' + String(backupPreview.name)),
                    h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => setBackupPreview(null),
                    }, '关闭'),
                  ),
                  h('div', { style: S.meta },
                    String(backupPreview.files) + ' 文件 / ' +
                    (Number(backupPreview.bytes) / 1024).toFixed(0) + ' KB'),
                  backupPreview.counts
                    ? h('div', { style: S.meta },
                        '恢复后将是：知识 ' + backupPreview.counts.docs +
                        ' / 候选 ' + backupPreview.counts.proposals +
                        ' / 指纹 ' + backupPreview.counts.findings)
                    : h('div', { style: S.err }, String(backupPreview.warning || '没有可恢复的数据库')),
                )
              : null,
          )
          return content
        }


        function renderTabSettings(): any {
          const subTab = (id: string, label: string): any => h('button', {
            key: id, className: 'hd-btn', type: 'button',
            style: settingsTab === id ? S.btnOn : S.btn,
            onClick: () => setSettingsTab(id),
          }, label)
          const subBar = h('div', { style: S.bar },
            subTab('settings', '设置与存储'),
            subTab('transfer', '导入导出'),
          )
          return h('div', { key: 'se-wrap', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            subBar,
            settingsTab === 'transfer' ? renderTabTransfer() : renderSettingsCore(),
          )
        }
