        function loadTabChanges(): void { loadChanges() }
        function renderTabChanges(): any {
          let content: any = null
          const ch = changes
          const list = (arr: string[] | undefined, label: string, style: any): any =>
            (arr && arr.length)
              ? h('div', { style: S.card },
                  h('div', { style: { ...S.meta, marginBottom: '3px' } }, `${label} ${arr.length} 个`),
                  ...arr.slice(0, 40).map((f, i) =>
                    h('div', { key: label + i, style: { ...S.meta, ...style } }, f)),
                  arr.length > 40
                    ? h('div', { style: S.meta }, `… 另有 ${arr.length - 40} 个`)
                    : null,
                )
              : null

          content = h('div', { key: 'ch', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.bar },
              h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadChanges() }, '刷新'),
              h('button', {
                className: 'hd-btn',
                style: S.btnOn, type: 'button',
                onClick: () => ask('把当前状态记为基线？之后的改动都相对它算。',
                  () => void snapshotChanges()),
              }, '记录基线'),
              h('button', {
                className: 'hd-btn',
                style: S.btnDanger, type: 'button',
                onClick: () => ask('清空检查点？下次会把所有文件当新增。', () => void resetChanges()),
              }, '重置'),
            ),
            ch
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
                  h('div', { style: S.meta },
                    `判据 ${ch.mode === 'git' ? 'git（加成）' : '内容哈希'}　` +
                    `共 ${ch.total} 个文件　变 ${ch.dirty} 个` +
                    (ch.since ? `　基线 ${String(ch.since).slice(0, 19)}` : '　（还没有基线）')),
                  ch.git?.available
                    ? h('div', { style: S.meta },
                        'Git：' + String(ch.git.branch) + ' @ ' + String(ch.git.head) +
                        '　工作区改动 ' + (ch.git.dirty || []).length + ' 个' +
                        '（**仅作参考，判定仍以内容哈希为准**）')
                    : h('div', { style: S.meta }, '本工程不是 git 仓库，用内容哈希判断 —— 同样准确'),
                  ch.dirty === 0
                    ? h('div', { style: S.ok }, '自上次基线以来没有任何改动')
                    : null,
                  list(ch.added, '新增', { color: T.ok }),
                  list(ch.changed, '改动', { color: T.warn }),
                  list(ch.removed, '删除', { color: T.err }),
                )
              : Skeleton(S, 3, '正在加载变更记录'),
            h('div', { style: S.meta },
              '判据是**内容哈希**（不是修改时间）—— 触碰文件、复制粘贴、Git 检出都会改时间但不改内容。'),
          )
          return content
        }
