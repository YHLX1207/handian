/**
 * 标签页 · 诊断（构建信息 / 运行时 / 存储 / 客户端上报）。
 *
 * 纯只读：把「进程里跑的是哪一版」「库在哪」「客户端有没有报错」摆在一页。
 */
        function loadTabDiag(): void {
          void guard(async () => setDiag(await api('/handian/api/diagnose', { section: 'all' })))
          void guard(async () => setBuildInfo(await api('/handian/api/build')))
          void guard(async () => {
            const d = await api('/handian/api/client-report')
            setClientReport(d || null)
          })
        }
        function renderTabDiag(): any {
          let content: any = null
          const d: any = diag || {}
          const rt = d.runtime || {}
          const st = d.storage || {}
          const sq = d.sqlite || {}
          const tbl = Object.entries(sq.tables || {})
          content = h('div', { key: 'dg', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.bar },
              h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void loadTabDiag() }, '刷新'),
              buildInfo
                ? h('span', { style: S.pill }, `构建 ${String(buildInfo.builtAt || '').slice(0, 19)}`)
                : null,
              buildInfo
                ? h('span', { style: S.meta }, `Node ${buildInfo.node || ''} · pid ${buildInfo.pid || ''} · 运行 ${buildInfo.uptimeSec ?? 0}s`)
                : null,
            ),
            h('div', { style: S.statGrid },
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${sq.schemaVersion ?? '?'}`),
                h('div', { style: S.kpiLabel }, 'schema 版本'),
              ),
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${(Number(sq.dbBytes ?? 0) / 1024).toFixed(0)} KB`),
                h('div', { style: S.kpiLabel }, 'SQLite 大小'),
              ),
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${tbl.length}`),
                h('div', { style: S.kpiLabel }, '表数量'),
              ),
              h('div', { style: S.kpi },
                h('div', { style: S.kpiNum }, `${(clientReport?.entries || []).length}`),
                h('div', { style: S.kpiLabel }, '客户端上报条数'),
              ),
            ),
            h('div', { style: S.card },
              h('strong', null, '运行时'),
              h('div', { style: S.meta }, `node ${rt.node || ''} · ${rt.platform || ''}/${rt.arch || ''} · frozen ${String(rt.frozen)}`),
              h('div', { style: S.meta }, 'cwd：' + String(rt.cwd || '')),
              h('div', { style: S.meta }, 'DSH home：' + String(rt.dshHome || '')),
            ),
            h('div', { style: S.card },
              h('strong', null, '存储位置'),
              h('div', { style: S.meta }, 'kbRoot：' + String(st.kbRoot || '') + '（来源 ' + String(st.source || '') + '）'),
              h('div', { style: S.meta }, 'projectRoot：' + String(st.projectRoot || '') + '（来源 ' + String(st.projectRootSource || '') + '）'),
              h('div', { style: S.meta }, 'dbPath：' + String(st.dbPath || '')),
              (st.kbDirs || []).length
                ? h('div', { style: S.bar },
                    ...(st.kbDirs || []).map((x: any) => h('span', {
                      key: x.dir, style: x.exists ? S.pillAdd : S.pillDel,
                    }, x.dir + (x.exists ? ' ✓' : ' ✗'))),
                  )
                : null,
              (st.projectDirs || []).length
                ? h('div', { style: S.bar },
                    ...(st.projectDirs || []).map((x: any) => h('span', {
                      key: 'p-' + x.dir, style: x.exists ? S.pillAdd : S.pillDel,
                    }, x.dir + (x.exists ? ' ✓' : ' ✗'))),
                  )
                : null,
            ),
            h('div', { style: S.card },
              h('strong', null, 'SQLite 表行数'),
              h('div', { style: S.bar },
                tbl.map(([name, n]) => h('span', { key: name, style: S.pill }, `${name} ${n}`)),
              ),
            ),
            h('div', { style: S.card },
              h('strong', null, '客户端上报（最近 60 条）'),
              clientReport
                ? h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '220px' } },
                    (clientReport.entries || []).slice(-60).reverse().map((e: any, i: number) =>
                      h('div', { key: 'cr' + i, style: S.meta },
                        `${String(e.at || '').slice(11, 19)}  ${e.stage || ''}` +
                        (e.ok === '0' ? '  ✗ ' + String(e.error || '') : '') +
                        (e.id ? '  id=' + e.id : '') + (e.slot ? '  slot=' + e.slot : '')),
                    ))
                : h('div', { style: S.meta }, '还没有客户端上报（面板加载后会写入）。'),
            ),
          )
          return content
        }
