        function loadTabKb(): void { void loadGroups(); if (query.trim()) void doSearch(query) }
        function renderTabKb(): any {
          let content: any = null
          if (doc && editMode) {
            // ── 编辑态：改完**提交为候选**，不直接写库（守 S1） ──
            content = h('div', { key: 'ed', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => {
                    if (editDirty) ask('编辑内容有未保存的修改，确定放弃并退出编辑？', () => { setEditMode(false); setEditBody(''); setEditTitle('') })
                    else setEditMode(false)
                  } }, '← 取消'),
                h('strong', null, '编辑：' + (doc.title || doc.slug)),
                h('span', { style: S.pillMod }, '提交后会进审查队列'),
              ),
              h('input', {
                id: 'hd-edit-title', name: 'title',
                'aria-label': '文档标题',
                className: 'hd-field',
                style: S.input, value: editTitle,
                placeholder: '标题（留空则用原值）',
                onChange: (e: any) => setEditTitle(e.target.value),
              }),
              h('textarea', {
                id: 'hd-edit-body', name: 'body',
                'aria-label': '文档正文（Markdown）',
                className: 'hd-field',
                style: { ...S.textarea, minHeight: '260px' }, value: editBody,
                onChange: (e: any) => setEditBody(e.target.value),
              }),
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn',
                  style: S.btnOn, type: 'button',
                  disabled: busy,
                  onClick: () => ask('提交为候选？不会直接改库，要去「审查」里批准才生效。',
                    () => void submitEdit()),
                }, '提交为候选'),
                h('span', { style: S.meta },
                  `原 ${(doc.body || '').length} 字符 → 新 ${editBody.length} 字符`),
              ),
              h('div', { style: S.meta },
                '不改库：编辑内容会作为 update 候选进入审查队列，' +
                '提交时服务端会算结构化差异，你可以在「审查」里并排看再决定。'),
            )
          } else if (doc) {
            content = h('div', { key: 'doc', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => setDoc(null) }, '← 返回'),
                h('strong', null, doc.title),
                h('span', { style: S.meta }, (KIND_LABEL[doc.kind] || doc.kind) + ' · ' + doc.status),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button', onClick: startEdit,
                }, '编辑'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => { setTab('versions'); void loadVersions(String(doc.slug || '')) },
                }, '版本'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => void doExportOne(String(doc.slug || '')),
                }, '导出'),
              ),
              h('div', { className: 'hd-scroll', style: S.body }, renderMarkdown(doc.body || '', S, 'doc')),
              (doc.sources && doc.sources.length)
                ? h('div', { style: S.meta }, '来源：' + doc.sources.map((s) => s.ref).join('　'))
                : null,
            )
          } else {
            /**
             * 知识首页：**搜索 + 一排分类标签 + 列表**。
             *
             * 分类标签全部**横排在一处**成为一排胶囊，
             * 点一下就切；不是纵向折叠卡片 —— 折叠卡片要点开才知道里面有什么，
             * 而且占满整屏，看不出「总共有哪几类」。
             *
             * 数据一次拿全，切换分类**不再请求**。
             */
            const groups: any[] = kbGroups || []
            const active = kbKindFilter || 'all'
            const totalAll = groups.reduce((s: number, g: any) => s + Number(g.count || 0), 0)
            const nonEmpty = groups.filter((g: any) => Number(g.count) > 0)
            let shown: any[] = active === 'all'
              ? nonEmpty.flatMap((g: any) => g.documents.map((d: any) => ({ ...d, _label: g.label })))
              : (groups.find((g: any) => g.kind === active)?.documents ?? [])
            if (kbDraftOnly) shown = shown.filter((d: any) => d.status !== 'approved')
            // 排序：最近更新在前 / 按标题
            shown = [...shown].sort((a: any, b: any) => {
              if (kbSort === 'title') return String(a.title || '').localeCompare(String(b.title || ''), 'zh')
              return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
            })

            /** 一排分类胶囊：全部 + 每个非空分类（空分类不占位，避免一排 0）。 */
            const tabs = h('div', { className: 'hd-tabbar', style: { ...S.tabBar, marginTop: '0', paddingBottom: '0', borderBottom: 'none' } },
              h('button', {
                key: 'all', className: 'hd-btn', type: 'button',
                'aria-pressed': active === 'all',
                style: active === 'all' ? S.tabOn : S.tab,
                onClick: () => setKbKindFilter('all'),
              }, `全部 ${totalAll}`),
              nonEmpty.map((g: any) => h('button', {
                key: g.kind, className: 'hd-btn', type: 'button',
                'aria-pressed': active === g.kind,
                style: active === g.kind ? S.tabOn : S.tab,
                onClick: () => setKbKindFilter(g.kind),
              }, `${g.label} ${g.count}`)),
            )

            content = h('div', { key: 'kb', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-q', name: 'q',
                  'aria-label': '检索知识',
                  className: 'hd-field',
                  style: S.input,
                  placeholder: '搜知识（多词按 AND，中文 2 字词也查得到）',
                  value: query,
                  onChange: (e: any) => {
                    setQuery(e.target.value)
                    scheduleSearch(e.target.value)
                  },
                  // 回车立即查（不等防抖）；先清掉待发计时器，避免查到旧值
                  onKeyDown: (e: any) => {
                    if (e.key === 'Enter' && query.trim()) {
                      if (searchCtrl.timer) { clearTimeout(searchCtrl.timer); searchCtrl.timer = 0 }
                      void doSearch(query)
                    }
                  },
                }),
                query.trim()
                  ? h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => {
                        setQuery('')
                        if (searchCtrl.timer) { clearTimeout(searchCtrl.timer); searchCtrl.timer = 0 }
                        searchCtrl.seq++
                        setHits([])
                        void loadGroups()
                      },
                    }, '清除')
                  : null,
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => {
                    if (searchCtrl.timer) { clearTimeout(searchCtrl.timer); searchCtrl.timer = 0 }
                    void loadGroups()
                    if (query.trim()) void doSearch(query)
                  },
                }, '刷新'),
                // 新建知识（面板早先只能改已有文档，没法新建）
                h('button', {
                  className: 'hd-btn', style: newMode ? S.btnOn : S.btn, type: 'button',
                  'aria-pressed': newMode,
                  title: '新建一条知识（走审查，批准后才落库）',
                  onClick: () => {
                    // 已经填了内容再点取消：先确认，避免手滑丢草稿
                    if (newMode && newDirty) {
                      ask('新建知识表单里还有未提交的内容，确定取消吗？', () => {
                        setNewMode(false); setNewTitle(''); setNewBody(''); setNewSource('')
                      })
                      return
                    }
                    setNewMode(!newMode)
                  },
                }, newMode ? '取消新建' : '新建知识'),
              ),

              /*
               * 新建知识表单。
               *
               * 「来源」是**必填** —— P6：没有来源的知识不进库。
               * 界面上不藏这一条，否则用户填完点提交才被拒。
               */
              newMode
                ? h('div', { style: { ...S.card, display: 'flex', flexDirection: 'column', gap: '6px' } },
                    h('div', { style: S.meta }, '新建知识（提交后会进审查队列，批准才落库）'),
                    h('input', {
                      id: 'hd-new-title', name: 'newTitle',
                      'aria-label': '新知识标题',
                      className: 'hd-field', style: S.input,
                      placeholder: '标题（必填）',
                      value: newTitle,
                      onChange: (e: any) => setNewTitle(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('label', { htmlFor: 'hd-new-kind', style: S.meta }, '类型'),
                      h('input', {
                        id: 'hd-new-kind', name: 'newKind',
                        'aria-label': '知识类型',
                        className: 'hd-field',
                        style: { ...S.input, flex: '0 1 140px' },
                        list: 'hd-kinds',
                        value: newKind,
                        onChange: (e: any) => setNewKind(e.target.value),
                      }),
                      // 早先 `list: 'hd-kinds'` 指向一个**不存在的 datalist** —— 浏览器不给任何候选
                      h('datalist', { id: 'hd-kinds' },
                        ...Object.keys(KIND_LABEL).map((k) =>
                          h('option', { key: k, value: k }, KIND_LABEL[k]))),
                      h('span', { style: S.meta }, '如 issue / convention / decision / memory'),
                    ),
                    h('textarea', {
                      id: 'hd-new-body', name: 'newBody',
                      'aria-label': '新知识正文',
                      className: 'hd-field',
                      style: { ...S.textarea, minHeight: '140px' },
                      placeholder: '正文（必填，支持 Markdown）',
                      value: newBody,
                      onChange: (e: any) => setNewBody(e.target.value),
                    }),
                    h('input', {
                      id: 'hd-new-source', name: 'newSource',
                      'aria-label': '来源（必填，P6）',
                      className: 'hd-field', style: S.input,
                      placeholder: '来源（必填）如：待处理/新译/3807750510.json 第 12 行',
                      value: newSource,
                      onChange: (e: any) => setNewSource(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn', style: S.btnOn, type: 'button',
                        disabled: busy, onClick: () => void submitNew(),
                      }, '提交候选'),
                      h('span', { style: S.meta }, 'P6：没有来源的知识不进库'),
                    ),
                  )
                : null,

              // 搜索时才把分类栏换成「搜索结果」说明；平时分类常驻
              query.trim()
                ? h('div', { key: 'results', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                    h('div', { style: S.bar },
                      h('span', { style: S.meta }, '排序'),
                      ...([
                        ['weight', '相关度'],
                        ['updated', '最近更新'],
                        ['title', '标题'],
                      ] as Array<[string, string]>).map(([id, label]) => h('button', {
                        key: 'hs-' + id, className: 'hd-btn', type: 'button',
                        'aria-pressed': hitSort === id,
                        style: hitSort === id ? S.btnOn : S.btn,
                        // 传参：同一事件里 hitSort 闭包还是旧值，不传会按旧排序重查
                        onClick: () => { setHitSort(id); void doSearch(query, id) },
                      }, label)),
                    ),
                    h('div', { className: 'hd-scroll', style: S.docGrid },
                      searching
                        ? Skeleton(S, 3, '正在检索知识')
                        : hits.length
                        ? hits.map((x) => clickRow(
                            x.slug, S.docCard, '打开：' + String(x.title ?? x.slug),
                            () => void openDoc(x.slug), 'hd-doc-card',
                            h('div', { style: S.docTitle }, x.title ?? x.slug),
                            h('div', { style: S.bar },
                              h('span', { style: S.pill }, KIND_LABEL[x.kind] || x.kind),
                              x.snippet ? h('span', { style: S.meta }, x.snippet) : null,
                            ),
                          ))
                        : h('div', { style: S.empty }, '没有命中。换个更短的词试试（多词按 AND；也可用 hd_ask 工具）。'),
                    ),
                  )
                : h('div', { key: 'browse', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                    tabs,
                    h('div', { style: S.bar },
                      h('span', { style: S.meta }, '排序'),
                      h('button', {
                        className: 'hd-btn', type: 'button',
                        'aria-pressed': kbSort === 'updated',
                        style: kbSort === 'updated' ? S.btnOn : S.btn,
                        onClick: () => setKbSort('updated'),
                      }, '最近更新'),
                      h('button', {
                        className: 'hd-btn', type: 'button',
                        'aria-pressed': kbSort === 'title',
                        style: kbSort === 'title' ? S.btnOn : S.btn,
                        onClick: () => setKbSort('title'),
                      }, '标题'),
                      h('label', { style: { ...S.check, marginLeft: '8px' } },
                        h('input', {
                          type: 'checkbox', checked: kbDraftOnly,
                          'aria-label': '只看未批准',
                          onChange: (e: any) => setKbDraftOnly(e.target.checked),
                        }),
                        h('span', { style: S.meta }, '只看未批准'),
                      ),
                    ),
                    h('div', { className: 'hd-scroll', style: S.docGrid },
                      shown.length
                        ? shown.map((d: any) => clickRow(
                            d.slug, S.docCard, '打开：' + String(d.title ?? d.slug),
                            () => void openDoc(d.slug), 'hd-doc-card',
                            h('div', { style: S.docTitle }, d.title),
                            (d.snippet || d.summary)
                              ? h('div', { style: S.meta }, String(d.snippet || d.summary).slice(0, 90))
                              : null,
                            h('div', { style: S.bar },
                              h('span', { style: S.pill },
                                active === 'all' ? String(d._label) : (KIND_LABEL[d.kind] || d.kind)),
                              d.status !== 'approved'
                                ? h('span', { style: S.pillMod }, d.status === 'draft' ? '草稿' : d.status)
                                : null,
                              h('span', { style: S.meta }, String(d.updatedAt).slice(0, 10)),
                            ),
                          ))
                        : kbGroups.length
                          // 分类数据已拿到、但这个分类真的没内容 —— 那是**空态**不是加载态。
                          // 早先这里一律显示「加载中…」，选中空分类就永远转不出来。
                          ? h('div', { style: S.empty }, '这个分类还没有内容。')
                          : Skeleton(S, 4, '正在加载知识列表'),
                    ),
                    h('div', { style: S.meta },
                      `共 ${totalAll} 篇　${nonEmpty.length} 个分类` +
                      (active === 'all' ? '' : `　当前：${groups.find((g: any) => g.kind === active)?.label ?? active}`)),
                  ),
            )
          }
          return content
        }
