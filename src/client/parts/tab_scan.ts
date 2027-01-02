        function loadTabScan(): void {
          void guard(async () => setScan(await api('/handian/api/scan')))
          // 从别处跳进「界面域 / 规则对照 / 增量」子页签时，主数据不该只有 scan；
          // 否则会看到空骨架或旧数据（模组页「去体检看界面域」就是这条路径）。
          if (scanExtraTab === 'domain' && !modscanData) void loadModscan()
          else if (scanExtraTab === 'rules' && !rulesData) void loadRules()
        }
        function renderTabScan(): any {
          if (!scan) return renderFallback()
          let content: any = null
          /**
           * 子页签按钮：**路由早就有了，只是面板一直没接**。
           * 三个都是「体检/质量」的自然延伸，放同页比开新大页签更合理。
           *
           * ⚠️ 写成**块体**而不是单表达式箭头：`(a): T => <表达式>` 这种
           * 「箭头 + 返回类型 + 单表达式」在 `stripTypeScriptTypes` 下会让
           * 后面的解析错乱（实测报 `Expression expected`）。块体最稳。
           */
          const subTab = (id: string, label: string, onClick: () => void): any => {
            return h('button', {
              key: id, className: 'hd-btn', type: 'button',
              'aria-pressed': scanExtraTab === id,
              style: scanExtraTab === id ? S.tabOn : S.tab,
              onClick: () => { setScanExtraTab(id); onClick() },
            }, label)
          }

          const subBar = h('div', { style: S.bar },
            subTab('main', '体检', () => { }),
            subTab('incr', '增量', () => void loadIncr(true)),
            subTab('rules', '规则对照', () => void loadRules()),
            subTab('domain', '界面域', () => void loadModscan()),
          )

          if (scanExtraTab === 'incr') {
            const r = incr || {}
            content = h('div', { key: 'incr', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void loadIncr(true),
                }, '预演（不建候选）'),
                h('button', {
                  className: 'hd-btn', style: S.btnOn, type: 'button',
                  onClick: () => ask('真跑增量体检？\n\n只把新出现的问题写进审查队列（老问题不重复塞）。',
                    () => void loadIncr(false)),
                }, '真跑'),
                r.dryRun !== undefined
                  ? h('span', { style: S.meta }, r.dryRun ? '上次：预演' : '上次：真跑')
                  : null,
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => ask('清空增量指纹？\n\n下次体检会把所有问题当新的报一遍（候选队列可能变长）。', () => void resetIncr()),
                }, '重置指纹'),
              ),
              incr
                ? h('div', null,
                    h('div', { style: S.meta },
                      `新问题 ${(r.new ?? r.newFindings ?? 0)} 个　已知 ${r.known ?? 0}　` +
                      `已消失 ${(r.vanished || []).length}　本次建候选 ${(r.created || []).length}`),
                    r.note ? h('div', { style: S.meta }, String(r.note)) : null,
                    h('div', { style: S.meta }, '状态：' + JSON.stringify(r.status ?? {})),
                  )
                : Skeleton(S, 2, '正在跑增量体检'),
            )
          } else if (scanExtraTab === 'rules') {
            // 规则对照排序：默认 / 按 id / 按级别（error → warn → info）
            const lvRank = (x: any): number => (x.level === 'error' ? 0 : x.level === 'warn' ? 1 : 2)
            const ruleRows = [...(rulesData?.rows || [])].sort((a: any, b: any) => {
              if (rulesSort === 'id') return String(a.id || '').localeCompare(String(b.id || ''), 'en')
              if (rulesSort === 'level') {
                const c = lvRank(a) - lvRank(b)
                return c !== 0 ? c : String(a.id || '').localeCompare(String(b.id || ''), 'en')
              }
              return 0
            })
            const rsortBtn = (id: string, label: string): any => h('button', {
              key: 'rs-' + id, className: 'hd-btn', type: 'button',
              'aria-pressed': rulesSort === id,
              style: rulesSort === id ? S.btnOn : S.btn,
              onClick: () => setRulesSort(id),
            }, label)
            content = h('div', { key: 'rules', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              rulesData
                ? h('div', { style: S.bar },
                    h('span', { style: S.meta }, '排序'),
                    rsortBtn('default', '默认'),
                    rsortBtn('id', '按编号'),
                    rsortBtn('level', '按级别'),
                  )
                : null,
              rulesData
                ? h('div', { className: 'hd-scroll', style: S.list },
                    ruleRows.map((x: any) => h('div', { key: x.id, style: S.card },
                      h('div', { style: S.bar },
                        h('span', {
                          style: x.level === 'error' ? S.pillDel : (x.level === 'warn' ? S.pillMod : S.pill),
                        }, String(x.id)),
                        h('strong', null, String(x.name ?? '')),
                        h('span', { style: S.meta }, String(x.level ?? '')),
                      ),
                      h('div', { style: S.meta }, String(x.check ?? '')),
                      h('div', { style: S.meta }, '规范：' + String(x.doc ?? '')),
                    )))
                : Skeleton(S, 4, '正在加载规则对照'),
            )
          } else if (scanExtraTab === 'domain') {
            /**
             * 「界面域」子页签。
             *
             * ⚠️ 2026-10-31 修：这里原来读 `modscanData.translated / .untranslated /
             * .domains` —— 而 `/handian/api/modscan` 返回的是
             * `totals.{translated,missing}` 与 `byFile[].domains`（见 route.ts）。
             * 顶层没有那三个键，于是**永远显示「已译 0 / 未译 0」、域分布卡片永远空**，
             * 而服务端算好的 `sameEnDiffZh`（同英文不同译文）面板压根没接。
             *
             * 现在：总数读 `totals`，域分布从 `byFile[].domains` 汇总，
             * 并补上「同英文不同译文」这一栏 —— 那才是判断语境分化的直接证据。
             */
            const t = modscanData?.totals || {}
            const domCount = new Map<string, number>()
            for (const b of (modscanData?.byFile || [])) {
              for (const d of (b.domains || [])) domCount.set(d, (domCount.get(d) ?? 0) + 1)
            }
            const domList = [...domCount.entries()].sort((a, b) => b[1] - a[1])
            const variants = modscanData?.sameEnDiffZh || []
            content = h('div', { key: 'dom', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              modscanData
                ? h('div', { style: S.bar },
                    h('span', { style: S.meta }, '排序'),
                    ...([
                      ['count', '按次数'],
                      ['en', '按英文'],
                    ] as Array<[string, string]>).map(([id, label]) => h('button', {
                      key: 'ds-' + id, className: 'hd-btn', type: 'button',
                      'aria-pressed': domSort === id,
                      style: domSort === id ? S.btnOn : S.btn,
                      onClick: () => setDomSort(id),
                    }, label)),
                  )
                : null,
              modscanData
                ? h('div', { className: 'hd-scroll', style: S.list },
                    h('div', { style: S.card },
                      h('div', { style: S.meta },
                        `${modscanData.files ?? 0} 文件 / ${t.mods ?? 0} 模组 / ${t.entries ?? 0} 条　` +
                        `已译 ${t.translated ?? 0}　未译 ${t.missing ?? 0}　域 ${t.domains ?? 0} 种`),
                      ...(domSort === 'en' ? [...domList].sort((a, b) => String(a[0]).localeCompare(String(b[0]))) : domList).slice(0, 40).map(([d, n]) =>
                        h('div', { key: d, style: S.meta }, `${d}：出现在 ${n} 个文件`)),
                    ),
                    variants.length
                      ? h('div', { style: S.card },
                          h('div', { style: S.meta },
                            `同英文不同译文 ${variants.length} 组（语境分化的实证，可直接喂术语域模型）`),
                          ...(domSort === 'en' ? [...variants].sort((a: any, b: any) => String(a.en || '').localeCompare(String(b.en || ''))) : [...variants].sort((a: any, b: any) => (Number(b.variants?.length || 0) - Number(a.variants?.length || 0)))).slice(0, 20).map((x: any, i: number) =>
                            h('div', { key: 'v' + i, style: S.meta },
                              `${x.en}　→　` +
                              (x.variants || []).map((v: any) => `「${v.zh}」×${v.count}`).join('  |  '))))
                      : null,
                    (modscanData.crossDomain || []).length
                      ? h('div', { style: S.card },
                          h('div', { style: S.meta },
                            `跨域撞词 ${(modscanData.crossDomain || []).length} 个（翻译前必须查语料）`),
                          ...(domSort === 'en' ? [...(modscanData.crossDomain || [])].sort((a: any, b: any) => String(a.en || '').localeCompare(String(b.en || ''))) : (modscanData.crossDomain || [])).slice(0, 30).map((x: any, i: number) =>
                            h('div', { key: i, style: S.meta }, `${x.en}　→ ${(x.domains || []).join(' / ')}`))
                        )
                      : null,
                  )
                : Skeleton(S, 4, '正在分析界面域'),
            )
          } else {
            // 体检发现排序：默认 / 按 severity / 按数量
            const sevRank = (f: Finding): number => (f.severity === 'error' ? 0 : f.severity === 'warn' ? 1 : 2)
            const findings = [...(scan.findings || [])].sort((a: Finding, b: Finding) => {
              if (scanSort === 'severity') {
                const c = sevRank(a) - sevRank(b)
                return c !== 0 ? c : Number(b.count || 0) - Number(a.count || 0)
              }
              if (scanSort === 'count') return Number(b.count || 0) - Number(a.count || 0)
              return 0
            })
            const fsortBtn = (id: string, label: string): any => h('button', {
              key: 'fs-' + id, className: 'hd-btn', type: 'button',
              'aria-pressed': scanSort === id,
              style: scanSort === id ? S.btnOn : S.btn,
              onClick: () => setScanSort(id),
            }, label)
            content = h('div', { key: 'sc', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              subBar,
              h('div', { style: S.meta }, `${scan.entries} 条目 / ${scan.files} 文件 / ${scan.elapsedMs} ms`),
              (scan.findings || []).length > 1
                ? h('div', { style: S.bar },
                    h('span', { style: S.meta }, '排序'),
                    fsortBtn('default', '默认'),
                    fsortBtn('severity', '按严重度'),
                    fsortBtn('count', '按数量'),
                  )
                : null,
              ...findings.map((f: Finding) => h('div', { key: f.check + f.title },
                // 标题里已含「N 组 / 涉及 M 条目」；`f.count` 与服务端 `detail` 也带上，
                // 否则命中 40 处只列 6 条、也不说总数（2026-10-31 修）
                h('div', { style: { marginTop: '4px' } }, h('strong', null, f.title)),
                f.detail ? h('div', { style: S.meta }, String(f.detail)) : null,
                h('div', { className: 'hd-scroll', style: S.list },
                  f.items.slice(0, 6).map((it: any, i: number) => h('div', { key: i, style: S.meta },
                    it.en
                      ? `${it.en}　` + (it.variants || []).map((v: any) => `「${v.zh}」×${v.count}`).join('  |  ')
                      : `${it.file || ''}　${it.n || ''} 条`))),
                f.items.length > 6
                  ? h('div', { style: S.meta }, `… 另有 ${f.items.length - 6} 条（本次只列前 6 条）`)
                  : null,
              )),
            )
          }
          return content
        }
