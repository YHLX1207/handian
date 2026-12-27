        else if (open && tab === 'stats' && statsData) {
          content = h('div', { key: 'st', style: { display: 'flex', flexDirection: 'column', gap: '4px' } },
            h('div', null, `知识 ${statsData.docs} 篇　正文 ${(statsData.bodyBytes / 1024).toFixed(0)} KB`),
            h('div', { style: S.meta }, '按类型：' + Object.entries(statsData.byKind || {})
              .map(([k, v]) => `${KIND_LABEL[k] || k} ${v}`).join('　')),
            h('div', { style: S.meta }, '库：' + statsData.kbRoot),
            h('div', { style: S.meta }, '索引：' + statsData.dbPath),
          )
        }

        else if (open) {
          /**
           * 兜底分支：**区分「加载中」与「加载失败」**（2026-10-31 修）。
           *
           * 各页签的渲染条件都写着「有数据」（`tab==='scan' && scan`…），
           * 请求失败时 state 是 null → 一路落到这里。早先这里只有骨架屏，
           * 于是失败表现为**永久转圈**；现在先看 `err`：有错就显示错误 + 重试。
           */
          content = err
            ? h('div', { key: 'ld-err', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                h('div', { style: S.err }, `加载失败：${err}`),
                h('div', { style: S.meta }, '可能是宿主未注册路由、库被冻结，或接口返回失败。'),
                h('div', { style: S.bar },
                  h('button', {
                    className: 'hd-btn',
                    style: S.btn, type: 'button',
                    onClick: () => { setErr(''); setReloadKey((n: number) => n + 1) },
                  }, '重试'),
                ),
              )
            : h('div', { key: 'ld' }, Skeleton(S, 4, '正在加载'))
        }
