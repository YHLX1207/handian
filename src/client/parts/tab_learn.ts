        function loadTabLearn(): void { void guard(async () => setLearn(await api('/handian/api/learn', { minCount: '3' }))) }
        function renderTabLearn(): any {
          if (!learn) return renderFallback()
          let content: any = null
          const w = learn.write || {}
          const wouldAdd = Number(w.wouldAdd ?? 0)
          const pickedN = learnPick.length
          content = h('div', { key: 'ln', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
            h('div', { style: S.bar },
              h('span', { style: S.meta }, `回流候选 ${learn.total} 个（高频、译法唯一、未入库）`),
              // 「入库」是补上的断链：早先挖出候选后只能手工复制粘贴 CSV
              learn.total > 0
                ? h('button', {
                    className: 'hd-btn',
                    style: (pickedN > 0 || wouldAdd > 0 ? S.btnOn : S.btn), type: 'button',
                    title: pickedN > 0
                      ? `只把这 ${pickedN} 条勾选的写进 terms_manual.csv`
                      : '把这批候选追加进 20_术语库/terms_manual.csv（已存在的会自动跳过）',
                    onClick: () => ask(
                      pickedN > 0
                        ? `把勾选的 ${pickedN} 条写进 terms_manual.csv？\n\n已存在的会自动跳过；写入保留原文件 BOM 与换行风格。`
                        : `把这批候选写进 terms_manual.csv？\n\n` +
                          `会新增 ${wouldAdd} 条，跳过已存在的 ${w.skipped ?? 0} 条。\n` +
                          `写入会**保留原文件的 BOM 状态与换行风格**，只追加行。\n\n` +
                          `写完记得跑：python build.py 重建 terms.csv，再跑三个目录回归。`,
                      () => void (pickedN > 0 ? applyLearn(learnPick) : applyLearn()),
                    ),
                  }, pickedN > 0
                    ? `入库选中 ${pickedN} 条`
                    : (wouldAdd > 0 ? `入库 ${wouldAdd} 条` : '全部已入库'))
                : null,
              pickedN > 0
                ? h('button', {
                    className: 'hd-btn', style: S.btn, type: 'button',
                    title: '取消全部勾选',
                    onClick: () => setLearnPick([]),
                  }, '清空勾选')
                : null,
            ),
            w.error
              ? h('div', { style: S.err }, `检查写入条件失败：${String(w.error)}`)
              : null,
            h('div', { className: 'hd-scroll', style: S.list },
              (learn.candidates || []).slice(0, pageLearn.shown).map((r: Candidate, i: number) => h('div', {
                key: i, className: 'hd-row', style: S.row,
              },
                // 勾选框：勾了就只入库选中的（2026-10-29 加）
                h('input', {
                  type: 'checkbox',
                  checked: learnPick.includes(r.en),
                  'aria-label': `选择 ${r.en}`,
                  onChange: () => setLearnPick((cur) =>
                    cur.includes(r.en) ? cur.filter((x) => x !== r.en) : [...cur, r.en]),
                }),
                h('span', { style: S.pill }, r.strong ? '强' : '弱'),
                ` ${r.count}×　${r.en} → ${r.zh}`,
              ))),
            // 分页条：原来是静默丢 108 条，现在明确告诉用户还有多少、可展开
            pagerBar(S, pageLearn),
          )
          return content
        }
