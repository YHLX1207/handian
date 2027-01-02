        function loadTabVersions(): void {
          // 版本页里带「变更」区块：打开即取一次变更记录
          void loadChanges()
        }
        function renderTabVersions(): any {
          let content: any = null
          // 版本历史排序：最新在前（默认）/ 最早在前
          const vdir = verSortDir === 'asc' ? 1 : -1
          const sortedVersions = [...verList].sort((a, b) =>
            vdir * String(a.stamp || '').localeCompare(String(b.stamp || '')))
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
              verList.length > 1
                ? h('button', {
                    className: 'hd-btn', style: S.btn, type: 'button',
                    title: verSortDir === 'desc' ? '当前最新在前，点击改为最早在前' : '当前最早在前，点击改为最新在前',
                    onClick: () => setVerSortDir(verSortDir === 'desc' ? 'asc' : 'desc'),
                  }, verSortDir === 'desc' ? '↓ 最新在前' : '↑ 最早在前')
                : null,
            ),
            verList.length
              ? h('div', { className: 'hd-scroll', style: S.list },
                  sortedVersions.map((v) => h('div', { key: v.stamp, className: 'hd-row', style: S.row },
                    h('div', { style: S.bar },
                      h('strong', null, String(v.stamp).slice(0, 19)),
                      h('span', { style: S.meta }, v.note || ''),
                      h('button', {
                        className: 'hd-btn',
                        'aria-pressed': verA === v.stamp,
                        style: verA === v.stamp ? S.btnOn : S.btn, type: 'button',
                        onClick: () => vsel(v.stamp),
                      }, '对比'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnDanger, type: 'button',
                        disabled: busy, onClick: () => ask(`回退到 ${v.stamp}？当前内容会先存一个恢复点。`,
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
                      'aria-pressed': diffMode === 'split',
                      style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('split'),
                    }, '并排'),
                    h('button', {
                      className: 'hd-btn',
                      'aria-pressed': diffMode === 'unified',
                      style: diffMode === 'unified' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('unified'),
                    }, '统一'),
                    h('span', { style: S.meta }, `${verA} → ${verB}`),
                  ),
                  DiffView({ diff: verDiff, mode: diffMode, S }))
              : null,
            h('div', { style: { marginTop: '10px', borderTop: '1px solid ' + T.divider, paddingTop: '10px' } },
              h('strong', null, '变更（内容哈希）'),
              h('div', { style: S.meta },
                '判据是内容哈希（不是修改时间）—— 触碰文件、复制粘贴、Git 检出都会改时间但不改内容。'),
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadChanges() }, '刷新'),
                h('button', {
                  className: 'hd-btn', style: S.btnOn, type: 'button',
                  onClick: () => ask('把当前状态记为基线？之后的改动都相对它算。', () => void snapshotChanges()),
                }, '记录基线'),
                h('button', {
                  className: 'hd-btn', style: S.btnDanger, type: 'button',
                  onClick: () => ask('清空检查点？下次会把所有文件当新增。', () => void resetChanges()),
                }, '重置'),
              ),
              changes
                ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                    h('div', { style: S.meta },
                      `判据 ${changes.mode === 'git' ? 'git（加成）' : '内容哈希'}　` +
                      `共 ${changes.total} 个文件　变 ${changes.dirty} 个` +
                      (changes.since ? `　基线 ${String(changes.since).slice(0, 19)}` : '　（还没有基线）')),
                    changes.dirty === 0
                      ? h('div', { style: S.ok }, '自上次基线以来没有任何改动')
                      : null,
                    ...['added', 'changed', 'removed'].map((k) => {
                      const arr: string[] = (changes as any)[k] || []
                      if (!arr.length) return null
                      const color = k === 'added' ? T.ok : (k === 'changed' ? T.warn : T.err)
                      return h('div', { key: k, style: S.card },
                        h('div', { style: { ...S.meta, marginBottom: '3px' } }, `${({ added: '新增', changed: '改动', removed: '删除' } as any)[k]} ${arr.length} 个`),
                        ...arr.slice(0, 40).map((f, i) => h('div', { key: k + i, style: { ...S.meta, color } }, f)),
                        arr.length > 40 ? h('div', { style: S.meta }, `… 另有 ${arr.length - 40} 个`) : null,
                      )
                    }),
                  )
                : Skeleton(S, 3, '正在加载变更记录'),
            ),
          )
          return content
        }
