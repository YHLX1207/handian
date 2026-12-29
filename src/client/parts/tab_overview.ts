        function loadTabOverview(): void {
          void guard(async () => setStatsData(await api('/handian/api/stats')))
          void guard(async () => setScan(await api('/handian/api/scan')))
          void guard(async () => {
            const b = await api('/handian/api/backups')
            setBackups(b.backups || [])
          })
          void loadStorage()
        }
        function renderTabOverview(): any {
          if (!statsData) return renderFallback()
          const byKind = Object.entries(statsData.byKind || {})
          const findings: any[] = (scan && scan.findings) || []
          const r19 = findings.find((f: any) => f.check === 'r19')
          const errN = findings.filter((f: any) => f.severity === 'error').length
          const warnN = findings.filter((f: any) => f.severity === 'warn').length
          const cov = findings.find((f: any) => f.check === 'coverage')
          let content: any = null
          content = h('div', { key: 'ov', style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
            h('div', { style: S.statGrid },
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${statsData.docs} 篇`),
                h('div', { style: S.kpiLabel }, '知识条目'),
              ),
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${(statsData.bodyBytes / 1024).toFixed(0)} KB`),
                h('div', { style: S.kpiLabel }, '正文体积'),
              ),
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${byKind.length} 类`),
                h('div', { style: S.kpiLabel }, '知识类型'),
              ),
            ),
            h('div', { style: S.card },
              h('div', { style: S.bar },
                h('strong', null, '体检摘要'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void loadTabOverview(),
                }, '刷新'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => setTab('scan'),
                }, '去体检'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => setTab('review'),
                }, '去审查'),
              ),
              scan
                ? h('div', { style: S.bar },
                    h('span', { style: S.pillMod }, `发现 ${findings.length} 项`),
                    r19 ? h('span', { style: S.pill }, `R19 ${r19.count ?? r19.items?.length ?? 0} 条`) : null,
                    cov ? h('span', { style: S.pill }, `覆盖 ${cov.count ?? 0}`) : null,
                    h('span', { style: S.meta }, `error ${errN} / warn ${warnN}`),
                    h('span', { style: S.meta }, '体检时间 ' + String(scan.at || '').slice(0, 19)),
                  )
                : Skeleton(S, 2, '正在加载体检摘要'),
              h('div', { style: S.meta }, 'R19 = 跨文件一英多译（同模组内才报）；覆盖 = 术语/原版语料依据覆盖率'),
            ),
            h('div', { style: S.card },
              h('div', { style: S.meta }, '类型分布'),
              h('div', { style: S.bar },
                byKind.map(([k, v]) => h('span', { key: k, style: S.pill },
                  `${KIND_LABEL[k] || k} ${v}`)),
              ),
            ),
            h('div', { style: S.card },
              h('div', { style: S.meta }, '备份：' + (backups.length ? `${backups.length} 份（最新 ${String(backups[0].name || '').replace('backup_', '')}）` : '还没有备份')),
              h('div', { style: S.meta }, '库：' + statsData.kbRoot),
              h('div', { style: S.meta }, '索引：' + statsData.dbPath),
            ),
          )
          return content
        }
