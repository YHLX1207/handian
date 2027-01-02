        function loadTabTools(): void {
          if (toolsTab === 'mod') loadTabMod()
          else if (toolsTab === 'diag') loadTabDiag()
        }
        function renderTabTools(): any {
          const subTab = (id: string, label: string, onClick: () => void): any => h('button', {
            key: id, className: 'hd-btn', type: 'button',
            'aria-pressed': toolsTab === id,
            style: toolsTab === id ? S.btnOn : S.btn,
            onClick: () => { setToolsTab(id); onClick() },
          }, label)
          const subBar = h('div', { style: S.bar },
            subTab('auto', '自动流水线', () => { }),
            subTab('mod', '模组档案', () => loadTabMod()),
            subTab('diag', '诊断', () => loadTabDiag()),
          )
          let body: any = null
          if (toolsTab === 'mod') body = renderTabMod()
          else if (toolsTab === 'diag') body = renderTabDiag()
          else body = renderTabAuto()
          return h('div', { key: 'tools-wrap', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            subBar, body)
        }
