        function renderTabVersions(): any {
          let content: any = null
          const vsel = (stamp: string): void => {
            if (!verA || (verA && verB !== '@now')) {
              setVerA(stamp)
              void diffVersions(stamp, '@now')
            } else {
              void diffVersions(verA, stamp)
            }
          }
          content = h('div', { key: 'vr', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.bar },
              h('input', {
                className: 'hd-field',
                'aria-label': '知识 slug（在「知识」里打开一篇会自动填）',
                id: 'hd-ver-slug', name: 'slug',
                style: S.input, placeholder: '知识 slug（在「知识」里打开一篇会自动填）',
                value: verSlug,
                onChange: (e: any) => setVerSlug(e.target.value),
                onKeyDown: (e: any) => { if (e.key === 'Enter') void loadVersions(verSlug) },
              }),
              h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadVersions(verSlug) }, '查历史'),
            ),
            verList.length
              ? h('div', { className: 'hd-scroll', style: S.list },
                  verList.map((v) => h('div', { key: v.stamp, className: 'hd-row', style: S.row },
                    h('div', { style: S.bar },
                      h('strong', null, String(v.stamp).slice(0, 19)),
                      h('span', { style: S.meta }, v.note || ''),
                      h('button', {
                        className: 'hd-btn',
                        style: verA === v.stamp ? S.btnOn : S.btn, type: 'button',
                        onClick: () => vsel(v.stamp),
                      }, '对比'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnDanger, type: 'button',
                        onClick: () => ask(`回退到 ${v.stamp}？当前内容会先存一个恢复点。`,
                          () => void doRestore(v.stamp)),
                      }, '回退'),
                    ),
                  )))
              : h('div', { style: S.meta },
                  verSlug ? '这篇没有历史版本。' : '填 slug 或从「知识」里打开一篇。'),
            verDiff
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                  h('div', { style: S.bar },
                    h('button', {
                      className: 'hd-btn',
                      style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('split'),
                    }, '并排'),
                    h('button', {
                      className: 'hd-btn',
                      style: diffMode === 'unified' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('unified'),
                    }, '统一'),
                    h('span', { style: S.meta }, `${verA} → ${verB}`),
                  ),
                  DiffView({ diff: verDiff, mode: diffMode, S }))
              : null,
          )
          return content
        }
