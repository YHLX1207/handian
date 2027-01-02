        function loadTabLook(): void {
          // 三源对照无需预取；切到「术语回流」子页时由子页签按钮触发 loadTabLearn()
        }
        function renderTabLook(): any {
          let content: any = null
          const subTab = (id: string, label: string, onClick: () => void): any => {
            return h('button', {
              key: id, className: 'hd-btn', type: 'button',
              'aria-pressed': lookTab === id,
              style: lookTab === id ? S.btnOn : S.btn,
              onClick: () => { setLookTab(id); onClick() },
            }, label)
          }
          const subBar = h('div', { style: S.bar },
            subTab('look', '三源对照', () => { }),
            subTab('learn', '术语回流', () => void loadTabLearn()),
          )
          if (lookTab === 'learn') {
            return h('div', { key: 'lk-wrap', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              learn ? renderTabLearn() : Skeleton(S, 4, '正在加载术语回流'))
          }
          content = h('div', { key: 'lk', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            subBar,
            h('div', { style: S.bar },
              h('input', {
                className: 'hd-field',
                'aria-label': '要查的英文（查原版语料 / 术语库 / 我们的译法）',
                id: 'hd-look', name: 'look',
                style: S.input, placeholder: '输入英文，查三方依据',
                value: lookText,
                onChange: (e: any) => setLookText(e.target.value),
                onKeyDown: (e: any) => {
                  if (e.key === 'Enter' && lookText.trim()) {
                    void guard(async () => setLookRes(await api('/handian/api/look', { text: lookText })))
                  }
                },
              }),
              h('button', {
                className: 'hd-btn',
                style: S.btn, type: 'button',
                onClick: () => guard(async () => {
                  if (!lookText.trim()) return
                  setLookRes(await api('/handian/api/look', { text: lookText }))
                }),
              }, '查'),
            ),
            lookRes
              ? h('div', { className: 'hd-scroll', style: S.body }, renderMarkdown(String(lookRes.text || lookRes.verdict || ''), S, 'look'))
              : h('div', { style: S.meta }, '查一个英文词：原版语料怎么译 / 术语库怎么规定 / 我们以前怎么译。'),
          )
          return content
        }
