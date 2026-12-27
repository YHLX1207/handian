        function loadTabStats(): void { void guard(async () => setStatsData(await api('/handian/api/stats'))) }
        function renderTabStats(): any {
          if (!statsData) return renderFallback()
          let content: any = null
          content = h('div', { key: 'st', style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            h('div', null, `知识 ${statsData.docs} 篇　正文 ${(statsData.bodyBytes / 1024).toFixed(0)} KB`),
            h('div', { style: S.meta }, '按类型：' + Object.entries(statsData.byKind || {})
              .map(([k, v]) => `${KIND_LABEL[k] || k} ${v}`).join('　')),
            h('div', { style: S.meta }, '库：' + statsData.kbRoot),
            h('div', { style: S.meta }, '索引：' + statsData.dbPath),
          )
          return content
        }
