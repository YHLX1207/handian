        function renderTabTransfer(): any {
          let content: any = null
          content = h('div', { key: 'tf', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.card },
              h('strong', null, '导入'),
              h('div', { style: S.meta },
                'Markdown 或 JSON。**默认落草稿**；同名跳过；同正文异 slug 也判重。先预演再导入。'),
              h('textarea', {
                className: 'hd-field',
                style: S.textarea, value: importText,
                'aria-label': '粘贴要导入的 Markdown 或 JSON',
                id: 'hd-import-text', name: 'importText',
                placeholder: '粘贴 Markdown（支持 <!-- hd:doc --> 与普通 frontmatter）或 JSON',
                onChange: (e: any) => setImportText(e.target.value),
              }),
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void doImport(true) }, '预演'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btnOn, type: 'button',
                  onClick: () => ask('真的导入？导入的条目会进审查队列（草稿状态）。',
                    () => void doImport(false)),
                }, '导入'),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => { setImportText(''); setImportRes(null) },
                }, '清空'),
              ),
              importRes
                ? h('div', { style: S.card },
                    h('div', { style: S.meta },
                      (importRes.dryRun ? '（预演，未写入）　' : '') +
                      `会新建 ${(importRes.created || []).length}　跳过 ${(importRes.skipped || []).length}　错误 ${(importRes.errors || []).length}`),
                    importRes.refused ? h('div', { style: S.err }, String(importRes.refused)) : null,
                    ...(importRes.created || []).slice(0, 20).map((s: string, i: number) =>
                      h('div', { key: 'c' + i, style: S.meta }, '+ ' + s)),
                    ...(importRes.skipped || []).slice(0, 20).map((s: any, i: number) =>
                      h('div', { key: 's' + i, style: S.meta }, '· ' + s.slug + '：' + s.why)),
                    ...(importRes.errors || []).slice(0, 10).map((e2: any, i: number) =>
                      h('div', { key: 'e' + i, style: S.err },
                        '! ' + (e2.title ? e2.title + '：' : '') + e2.why)),
                  )
                : null,
            ),
            h('div', { style: S.card },
              h('strong', null, '按磁盘 .md 重建索引'),
              h('div', { style: S.meta },
                '把磁盘上的知识文件**当新知识导入**（走审查、落草稿）。与粘贴导入不同：' +
                '它读 `50_知识` / `10_规范` 等目录的 `.md`，适合手工改坏后按文件重建。先预演再导入。'),
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => void doImportFiles(true),
                }, '预演（磁盘）'),
                h('button', {
                  className: 'hd-btn', style: S.btnOn, type: 'button',
                  onClick: () => ask('按磁盘上的 .md 重建索引？\n\n导入的条目会进审查队列（草稿状态），同名跳过。',
                    () => void doImportFiles(false)),
                }, '按磁盘导入'),
                importRes?.mode === 'files'
                  ? h('span', { style: S.meta }, (importRes.dryRun ? '（预演）' : '（已写入）') + ' ' + String(importRes.note || ''))
                  : null,
              ),
            ),
            h('div', { style: S.card },
              h('strong', null, '导出'),
              h('div', { style: S.meta }, '整库导出为 Markdown（带 frontmatter，可进 Git）或 JSON。'),
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void doExport('markdown') }, 'Markdown'),
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void doExport('json') }, 'JSON'),
                exportRes ? h('button', { className: 'hd-btn', style: S.btnOn, type: 'button', onClick: downloadExport }, '下载') : null,
                exportRes
                  ? h('span', { style: S.meta },
                      `${exportRes.count ?? ''} 篇　${(exportRes.text.length / 1024).toFixed(1)} KB`)
                  : null,
              ),
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-export-slug', name: 'exportSlug',
                  'aria-label': '要单独导出的知识 slug',
                  className: 'hd-field',
                  style: { ...S.input, flex: '0 1 260px' },
                  placeholder: '单篇 slug（如 弹药容器三层终裁…）',
                  value: exportSlug,
                  onChange: (e: any) => setExportSlug(e.target.value),
                }),
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => {
                    const s = exportSlug.trim()
                    if (!s) { pushToast('先填要导出的 slug', 'error'); return }
                    void doExportOne(s)
                  },
                }, '导出这篇'),
              ),
              exportRes
                ? h('textarea', {
                    id: 'hd-export-out', name: 'exportOut',
                    'aria-label': '导出的内容（只读，可全选复制）',
                    className: 'hd-field',
                    style: { ...S.textarea, minHeight: '140px' }, readOnly: true,
                    value: exportRes.text.slice(0, 200000),
                  })
                : null,
            ),
          )
          return content
        }
