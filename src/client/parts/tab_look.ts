        function renderTabLook(): any {
          let content: any = null
          content = h('div', { key: 'lk', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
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
