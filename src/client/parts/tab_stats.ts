        function loadTabStats(): void { void guard(async () => setStatsData(await api('/handian/api/stats'))) }
        function renderTabStats(): any {
          if (!statsData) return renderFallback()
          let content: any = null
          const byKind = Object.entries(statsData.byKind || {})
          content = h('div', { key: 'st', style: { display: 'flex', flexDirection: 'column', gap: '10px' } },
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
              h('div', { style: S.meta }, '类型分布'),
              h('div', { style: S.bar },
                byKind.map(([k, v]) => h('span', { key: k, style: S.pill },
                  `${KIND_LABEL[k] || k} ${v}`)),
              ),
            ),
            h('div', { style: S.card },
              h('div', { style: S.meta }, '库：' + statsData.kbRoot),
              h('div', { style: S.meta }, '索引：' + statsData.dbPath),
            ),
          )
          return content
        }
