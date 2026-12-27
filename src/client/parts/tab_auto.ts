/**
 * 标签页 · 自动（`hd_auto` 确定性流水线）。
 *
 * 只做三件事：选文件 → 预演（默认不写盘）→ 看护照。
 * 写盘必须先预演通过、且只写 `待审查`；`已上传` 由后端直接拒收。
 */
        function loadTabAuto(): void {
          // 进入本页不自动跑（跑一次要读文件 + check.py）；由用户点「预演」
        }
        function renderTabAuto(): any {
          let content: any = null
          const p = autoResult?.passport || null
          content = h('div', { key: 'au', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.card },
              h('strong', null, '确定性流水线'),
              h('div', { style: S.meta },
                'TM 复用 → 机械格式修正 → 不变量门禁 → check.py 复检 → 体检护照。' +
                '不调模型、不生成语义译文；空缺与需判断的条目写进护照。'),
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-auto-file', name: 'autoFile',
                  'aria-label': '要跑流水线的文件（相对项目根或绝对路径）',
                  className: 'hd-field',
                  style: { ...S.input, flex: '1 1 320px' },
                  placeholder: '如 待处理/新译/3830500541.json',
                  value: autoFile,
                  onChange: (e: any) => setAutoFile(e.target.value),
                  onKeyDown: (e: any) => { if (e.key === 'Enter') void runAutoMode(true) },
                }),
                h('button', {
                  className: 'hd-btn', style: S.btnOn, type: 'button',
                  onClick: () => void runAutoMode(true),
                }, '预演'),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => {
                    if (!autoFile.trim()) { pushToast('先填要跑的文件', 'error'); return }
                    ask('真跑并写入 待审查？\n\n只写 待审查/新译 或 待审查/回流；check.py 不过整批不写。',
                      () => void runAutoMode(false))
                  },
                }, '真跑并写入待审查'),
                autoResult
                  ? h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => setAutoResult(null),
                    }, '清空结果')
                  : null,
              ),
              autoResult
                ? h('div', { style: S.bar },
                    autoResult.ok
                      ? h('span', { style: S.pillAdd }, autoResult.written ? '已写入' : '预演通过（未写盘）')
                      : h('span', { style: S.pillDel }, '未通过 / 失败'),
                    h('span', { style: S.meta }, autoResult.output ? ('输出：' + String(autoResult.output)) : ''),
                    autoResult.error ? h('span', { style: S.err }, String(autoResult.error)) : null,
                  )
                : null,
            ),
            autoResult
              ? h('div', { style: S.card },
                  h('strong', null, '体检护照'),
                  p
                    ? h('div', { style: S.statGrid },
                        h('div', { style: S.kpi },
                          h('div', { style: S.kpiNum }, `${p.entries ?? 0}`),
                          h('div', { style: S.kpiLabel }, '条目'),
                        ),
                        h('div', { style: S.kpi },
                          h('div', { style: S.kpiNum }, `${p.filled ?? 0}`),
                          h('div', { style: S.kpiLabel }, 'TM 复用填充'),
                        ),
                        h('div', { style: S.kpi },
                          h('div', { style: S.kpiNum }, `${p.fixed ?? 0}`),
                          h('div', { style: S.kpiLabel }, '机械修正'),
                        ),
                        h('div', { style: S.kpi },
                          h('div', { style: S.kpiNum }, `${p.empty ?? 0}`),
                          h('div', { style: S.kpiLabel }, '空译（待人工/agent）'),
                        ),
                      )
                    : null,
                  p
                    ? h('div', { style: S.bar },
                        h('span', { style: S.pill }, `check.py：${p.checkOk === null ? '未跑' : (p.checkOk ? '通过' : '未通过')}`),
                        p.blocked ? h('span', { style: S.pillDel }, `拦截 ${p.blocked}`) : null,
                        p.checkDetail ? h('span', { style: S.meta }, String(p.checkDetail)) : null,
                      )
                    : null,
                  autoResult.text
                    ? h('textarea', {
                        id: 'hd-auto-text', name: 'autoText', readOnly: true,
                        'aria-label': '流水线护照全文（只读）',
                        className: 'hd-field',
                        style: { ...S.textarea, minHeight: '180px' },
                        value: String(autoResult.text).slice(0, 200000),
                      })
                    : null,
                )
              : h('div', { style: S.empty }, '填一个文件，点「预演」看护照（不写盘）。'),
          )
          return content
        }
