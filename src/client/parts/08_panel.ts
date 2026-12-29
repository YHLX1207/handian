    function makePanel(initialOpen: boolean) {
      return function Panel() {
        const [open, setOpen] = useState(initialOpen)
        const [tab, setTab] = useState('kb')
        const [err, setErr] = useState('')
        const [msg, setMsg] = useState('')
        const [busy, setBusy] = useState(false)

        // 知识
        const [query, setQuery] = useState('')
        const [hits, setHits] = useState<Hit[]>([])
        /**
         * 知识搜索的防抖/竞态控制（2026-12-29 加）。
         *
         * 早先 `onChange` 每敲一个键就发一次 `/api/search`：中文输入法拼字时
         * 每个候选字都会触发；而且**没有顺序保护** —— 快速输入时先发的请求
         * 若后返回，会把新结果覆盖成旧的。这里用 `useState` 持一个可变对象
         * （`useRef` 在测试的迷你 React 里没有），`timer` 做 250ms 防抖，
         * `seq` 用来丢弃过期响应。
         */
        const [searchCtrl] = useState<{ timer: ReturnType<typeof setTimeout> | 0; seq: number }>({ timer: 0, seq: 0 })
        /** 分类浏览：一次拿全的分组数据（含空分类） */
        const [kbGroups, setKbGroups] = useState<any[]>([])
        /** 当前选中的分类（'all' = 全部）。分类是一排胶囊，点一下切换。 */
        const [kbKindFilter, setKbKindFilter] = useState('all')
        /** 知识列表排序：updated（最近更新）/ title（标题）。 */
        const [kbSort, setKbSort] = useState('updated')
        /** 只显示未批准（草稿等）的条目。 */
        const [kbDraftOnly, setKbDraftOnly] = useState(false)
        const [doc, setDoc] = useState<DocView | null>(null)

        // 审查
        const [review, setReview] = useState<any>(null)
        const [reviewStatus, setReviewStatus] = useState('pending')
        /** 审查筛选：动作类型 / 关键词（在已取回的候选上过滤）。 */
        const [reviewKind, setReviewKind] = useState('all')
        const [reviewQuery, setReviewQuery] = useState('')
        /** 已勾选的候选 id（批量批准/拒绝用）。 */
        const [reviewChecked, setReviewChecked] = useState<string[]>([])
        /** 设置页：搜索词 + 分组折叠。 */
        const [settingsQuery, setSettingsQuery] = useState('')
        const [settingsCollapsed, setSettingsCollapsed] = useState<string[]>([])
        /** 自动流水线页 */
        const [autoFile, setAutoFile] = useState('')
        const [autoResult, setAutoResult] = useState<any>(null)
        /** 模组页：子页签 / 档案覆盖 / 升级对比 */
        const [modTab, setModTab] = useState('profile')
        const [modProfile, setModProfile] = useState<any>(null)
        const [modDiffOld, setModDiffOld] = useState('')
        const [modDiffNew, setModDiffNew] = useState('')
        const [modDiffRes, setModDiffRes] = useState<any>(null)
        /** 升级复核：逐 key 的校对标记（todo/keep）与改过的新译文 */
        const [modDiffPick, setModDiffPick] = useState<Record<string, string>>({})
        const [modDiffDraft, setModDiffDraft] = useState<Record<string, { newZh?: string }>>({})
        /** 行内三源对照：{ id, res } */
        const [modDiffLook, setModDiffLook] = useState<any>(null)
        /** 校对建议筛选：all / high / medium / low；只看某类变更。 */
        const [proofFilter, setProofFilter] = useState('all')
        /** 审查页的子视图：translation（译文审查，默认）/ knowledge（知识候选队列）。 */
        const [auditTab, setAuditTab] = useState('translation')
        /** 对照页子视图：look（三源对照）/ learn（术语回流）。 */
        const [lookTab, setLookTab] = useState('look')
        /** 设置页子视图：settings（设置与存储）/ transfer（导入导出）。 */
        const [settingsTab, setSettingsTab] = useState('settings')
        /** 工具页子视图：auto（自动流水线）/ mod（模组档案）/ diag（诊断）。 */
        const [toolsTab, setToolsTab] = useState('auto')
        /** 待审查文件清单（/api/audit/list） */
        const [auditList, setAuditList] = useState<any>(null)
        /** 当前审查的文件：{ file, info, entries, check } */
        const [auditFile, setAuditFile] = useState<string | null>(null)
        const [auditInfo, setAuditInfo] = useState<any>(null)
        /** 本次审查的修改：key → 新译文 */
        const [auditEdits, setAuditEdits] = useState<Record<string, string>>({})
        /** 条目筛选 chip */
        const [auditFilter, setAuditFilter] = useState('all')
        /** 审查条目的分页上限（原先是硬截断 400 条）。 */
        const [auditLimit, setAuditLimit] = useState(200)
        /** 待审查（新译/回流）文件列表：校对通过 → 待上传 */
        const [stageFiles, setStageFiles] = useState<Array<{ lane: string; name: string; size: number; at: string }>>([])
        /** 可对比的同名文件对（旧版本 vs 新版本），自动发现。 */
        const [proofPairs, setProofPairs] = useState<Array<{ name: string; old: string; new: string; status: string }>>([])
        /** 各阶段现有 JSON 文件：{ lane, names }，用于自动抓取与下拉选择。 */
        const [proofFiles, setProofFiles] = useState<Array<{ lane: string; names: string[] }>>([])
        /** 诊断页 */
        const [diag, setDiag] = useState<any>(null)
        const [buildInfo, setBuildInfo] = useState<any>(null)
        const [clientReport, setClientReport] = useState<any>(null)
        const [diffId, setDiffId] = useState('')
        const [diffData, setDiffData] = useState<any>(null)
        const [diffMode, setDiffMode] = useState<'split' | 'unified'>('split')
        const [mergeBody, setMergeBody] = useState('')
        /** 逐行挑选：change 行的序号 → 取左还是取右。 */
        const [mergePicks, setMergePicks] = useState<Record<number, 'left' | 'right'>>({})

        // 体检 / 对照 / 回流
        const [scan, setScan] = useState<any>(null)
        /** 体检页的子页签：'main' 体检 / 'incr' 增量 / 'rules' 规则对照 / 'domain' 界面域。 */
        const [scanExtraTab, setScanExtraTab] = useState('main')
        const [incr, setIncr] = useState<any>(null)
        const [rulesData, setRulesData] = useState<any>(null)
        const [modscanData, setModscanData] = useState<any>(null)
        const [lookText, setLookText] = useState('')
        const [lookRes, setLookRes] = useState<any>(null)
        const [learn, setLearn] = useState<any>(null)
        /** 回流页：被勾选要单独入库的候选（存 en）。空数组 = 没勾选 → 全量。 */
        const [learnPick, setLearnPick] = useState<string[]>([])

        // 版本
        const [verSlug, setVerSlug] = useState('')
        const [verList, setVerList] = useState<VersionRow[]>([])
        const [verA, setVerA] = useState('')
        const [verB, setVerB] = useState('@now')
        const [verDiff, setVerDiff] = useState<StructuredDiff | null>(null)

        // 设置（含存储）
        const [settings, setSettings] = useState<SettingItem[]>([])
        const [storage, setStorage] = useState<any>(null)
        const [storageTarget, setStorageTarget] = useState('')
        const [storagePre, setStoragePre] = useState<any>(null)

        // 多知识库
        const [kbs, setKbs] = useState<KbEntry[]>([])
        const [kbStats, setKbStats] = useState<any>(null)
        const [kbForm, setKbForm] = useState({ id: '', root: '', name: '', scope: 'project' })
        const [kbQuery, setKbQuery] = useState('')
        const [kbHits, setKbHits] = useState<any[]>([])
        /**
         * 多知识库列表**是否已加载过**。
         *
         * 为什么不能只看 `kbs.length`：为 0 时可能是「还在加载」也可能是
         * 「真的一个都没注册」。早先一律显示「加载中…」，空库就永远转不出来。
         */
        const [kbLoaded, setKbLoaded] = useState(false)

        // 变更检测
        const [changes, setChanges] = useState<ChangesResult | null>(null)

        // 备份与恢复
        const [backups, setBackups] = useState<any[]>([])
        const [backupPreview, setBackupPreview] = useState<any>(null)

        // ── 长列表分页 ──────────────────────────────────────────────
        // 这几处原来是 `.slice(0, N)` **静默丢弃**剩余条目，用户看不到也没提示。
        // 现在改成显式分页（显示前 N 条 + 加载更多 + 全部展开）。
        // ⚠️ hook 必须**无条件**调用，所以放在这里、不能挪进下面的分支里。
        //
        // ⚠️ 2026-10-31 修：回流页的分页总量原来用 `candidates.length`，
        // 而服务端把它截到 100 → 分页条「显示 40 / 100」，页头却写 148 个，
        // 剩下 48 条既看不到也没提示。现在用服务端回的 `returned`。
        const pageLearn = usePaged(learn?.returned ?? (learn?.candidates || []).length, 40)
        const pageKbHits = usePaged(kbHits.length, 30)
        const pageBackups = usePaged(backups.length, 20)
        /**
         * 审查队列也要分页（2026-10-31 加）。
         *
         * 服务端 `GET /api/review` 默认 `limit=50`，而页签上的计数是**全量**
         * （实测 approved 176 条、接口只回 50）。早先面板把这 50 条全量渲染、
         * 没有分页条、也没有「还有 N 条」提示 —— 第 51 条起既看不到，
         * 「全部批准」也只作用于这 50 条。
         */
        const pageReview = usePaged((review?.proposals || []).length, 20)

        // 反馈（当前打开那篇的「当前态度」）
        const [fbSentiment, setFbSentiment] = useState<boolean | null>(null)

        // 知识编辑（**提交为候选，不直接写库**）
        const [editMode, setEditMode] = useState(false)
        const [editBody, setEditBody] = useState('')
        const [editTitle, setEditTitle] = useState('')
        const [editDiff, setEditDiff] = useState<StructuredDiff | null>(null)

        // 导入导出
        const [importText, setImportText] = useState('')
        const [importRes, setImportRes] = useState<any>(null)
        const [exportRes, setExportRes] = useState<any>(null)
        const [exportSlug, setExportSlug] = useState('')

        // 统计
        const [statsData, setStatsData] = useState<any>(null)

        // 确认条：破坏性操作先问一句
        const [confirmAsk, setConfirmAsk] = useState<{ text: string; run: () => void } | null>(null)

        /**
         * 「重试」用的自增键。
         *
         * 切页 effect 的依赖是 `[open, tab]`，出错后点「重试」若只 `setTab(tab)`，
         * tab 没变 → effect 不重跑 → 按钮像没反应。加一个自增键让它可以重新触发。
         */
        const [reloadKey, setReloadKey] = useState(0)

        /**
         * 统一的取数/动作包装。
         *
         * ⚠️ 失败时**必须留下可读的错误**（2026-10-31 修）。
         *
         * 早先 catch 里是 `setErr('')` + 只弹 8 秒 toast —— 后果有两个：
         *   ① `errLine`（`err ? … : null`）**恒为 null**，那条内联错误带是死代码；
         *   ② 各个页签的渲染分支把「有数据」写进了 if 条件（`tab==='scan' && scan`…），
         *      请求一失败 state 仍是 null → 落到最后的兜底分支 → **骨架屏永久转圈**，
         *      8 秒后 toast 消失，界面上再也看不出发生了什么。
         *      实测触发：`POST /api/storage {action:'freeze'}` 之后任何 `rt()` 都抛。
         *
         * 现在：toast 照弹（即时反馈），**同时**把消息留在 `err` 里 ——
         * 既让内联错误带真正工作，也让兜底分支能区分「加载中」与「加载失败」。
         */
        const guard = useCallback(async (fn: () => Promise<void>) => {
          setBusy(true); setErr(''); setMsg('')
          try { await fn() } catch (e) {
            const msg = String((e as Error)?.message ?? e)
            setErr(msg)
            pushToast(msg, 'error')
          } finally { setBusy(false) }
        }, [])

        // ── 取数动作 ──────────────────────────────────────────────

        /** 拉分类分组的全部知识（一次请求）。 */
        const loadGroups = useCallback(() => guard(async () => {
          const d = await api('/handian/api/list', { group: '1' })
          setKbGroups(d.groups || [])
        }), [guard])

        const doSearch = useCallback((q: string) => guard(async () => {
          const seq = ++searchCtrl.seq
          const d = await api('/handian/api/search', { q, limit: '40' })
          // 过期响应（后面又发了更新的查询）直接丢弃，不覆盖新结果
          if (seq !== searchCtrl.seq) return
          setHits(d.results || [])
          setDoc(null)
        }), [guard, searchCtrl])

        /** 输入防抖：停 250ms 再查；清空时立即清结果并回到分类浏览。 */
        const scheduleSearch = useCallback((value: string) => {
          if (searchCtrl.timer) { clearTimeout(searchCtrl.timer); searchCtrl.timer = 0 }
          if (!value.trim()) {
            searchCtrl.seq++           // 让在途请求作废
            setHits([])
            void loadGroups()
            return
          }
          searchCtrl.timer = setTimeout(() => {
            searchCtrl.timer = 0
            void doSearch(value)
          }, 250)
        }, [searchCtrl, doSearch, loadGroups])

        const openDoc = useCallback((slug: string) => guard(async () => {
          const d = await api('/handian/api/doc', { slug })
          setDoc(d.document || null)
          setVerSlug(slug)          // 顺手把版本页的目标也设上
          setEditMode(false)
          // 读这篇的「当前态度」（最新一条反馈）
          setFbSentiment(null)
          try {
            const fb = await api('/handian/api/feedback', { slug })
            const rows = fb.forDoc || []
            if (rows.length) setFbSentiment(Boolean(rows[0].helpful))
          } catch { /* 反馈读不到不影响看知识 */ }
        }), [guard])

        const loadReview = useCallback((status: string) => guard(async () => {
          /**
           * `limit` 提到 500（服务端上限之内）并把 `limit` 原样带回，
           * 供分页条判断「是全部拿到了，还是服务端也截了」。
           *
           * 早先固定 50 且没有分页条：页签写「已批 176」，列表只有 50 条，
           * 第 51 条起既看不到也没有提示（2026-10-31 修）。
           */
          const d = await api('/handian/api/review', { status, limit: '500' })
          setReview({ ...d, limit: 500 })
          setReviewStatus(status)
        }), [guard])

        const loadDiff = useCallback((id: string) => guard(async () => {
          // `context` 取大值 = **不折叠**。逐行挑选合并要靠它：
          // 折叠掉的未变行不在 hunks 里，拼不回完整正文。
          const d = await api('/handian/api/review/diff', { id, context: '100000' })
          setDiffData(d)
          setDiffId(id)
          setMergeBody(String(d?.proposed?.body ?? ''))
          setMergePicks({})
        }), [guard])

        /**
         * 单条审批动作。
         *
         * ⚠️ `action` 必须包含 `unreject`（2026-10-31 修）：早先签名只有
         * `'approve' | 'reject'`，而「撤销拒绝」按钮调的是
         * `doReview(p.id, 'unreject')` —— 落进 else 分支，**候选确实退回了待审，
         * toast 却写「已拒绝」**，提示与操作相反。
         */
        const doReview = useCallback((id: string, action: 'approve' | 'reject' | 'unreject', note?: string) =>
          guard(async () => {
            const d = await post('/handian/api/review', {
              action, id, ...(note ? { note } : {}),
            })
            pushToast(
              action === 'approve' ? '已批准'
                : action === 'reject' ? '已拒绝'
                  : '已退回待审',
            )
            if (d.counts) setReview((prev: any) => ({ ...prev, counts: d.counts }))
            setDiffId(''); setDiffData(null)
            await loadReview(reviewStatus)
          }), [guard, loadReview, reviewStatus])

        const doBulk = useCallback((ids: string[], action: 'approve' | 'reject') =>
          guard(async () => {
            const d = await post('/handian/api/review', { action, ids })
            pushToast(`批量${action === 'approve' ? '批准' : '拒绝'}：成功 ${d.ok ?? 0}/${d.total ?? ids.length}`)
            if (d.counts) setReview((prev: any) => ({ ...prev, counts: d.counts }))
            await loadReview(reviewStatus)
          }), [guard, loadReview, reviewStatus])

        /** 冲突处理（三种模式）。 */
        const doResolve = useCallback((mode: 'keep_current' | 'use_proposed' | 'merge') =>
          guard(async () => {
            if (mode === 'merge' && !mergeBody.trim()) throw new Error('合并正文不能为空')
            const d = await post('/handian/api/review/merge', {
              id: diffId,
              mode,
              ...(mode === 'merge' ? { body: mergeBody } : {}),
              note: '面板冲突处理',
            })
            pushToast(
              mode === 'keep_current' ? '已确认保留当前（候选结为拒绝）'
                : mode === 'use_proposed' ? '已整体采用候选'
                  : '已合并：' + d.slug)
            setDiffId(''); setDiffData(null)
            await loadReview(reviewStatus)
          }), [guard, diffId, mergeBody, loadReview, reviewStatus])

        const loadVersions = useCallback((slug: string) => guard(async () => {
          if (!slug.trim()) return
          const d = await api('/handian/api/versions', { slug: slug.trim() })
          setVerList(d.versions || [])
          setVerSlug(slug.trim())
          setVerDiff(null)
        }), [guard])

        const diffVersions = useCallback((a: string, b: string) => guard(async () => {
          const d = await api('/handian/api/versions', { slug: verSlug, a, b })
          setVerDiff(d.diff || null)
          setVerA(a); setVerB(b)
        }), [guard, verSlug])

        const doRestore = useCallback((stamp: string) => guard(async () => {
          const d = await post('/handian/api/versions', { slug: verSlug, stamp })
          pushToast('已回退到 ' + stamp + '（记录为新版本）')
          setVerList(d.versions || [])
          setVerDiff(null)
        }), [guard, verSlug])

        const loadSettings = useCallback(() => guard(async () => {
          const d = await api('/handian/api/settings')
          setSettings(d.items || [])
        }), [guard])

        const saveSetting = useCallback((key: string, value: unknown) => guard(async () => {
          const d = await post('/handian/api/settings', { values: { [key]: value } })
          pushToast('已保存 ' + key + ' = ' + String((d.written || {})[key] ?? value))
          const s = await api('/handian/api/settings')
          setSettings(s.items || [])
        }), [guard])

        const resetSetting = useCallback((key: string) => guard(async () => {
          await post('/handian/api/settings', { action: 'reset', keys: [key] })
          const s = await api('/handian/api/settings')
          setSettings(s.items || [])
          pushToast('已重置 ' + key)
        }), [guard])

        const loadStorage = useCallback(() => guard(async () => {
          setStorage(await api('/handian/api/storage'))
        }), [guard])

        const preflightStorage = useCallback(() => guard(async () => {
          if (!storageTarget.trim()) throw new Error('先填目标目录（绝对路径）')
          const d = await api('/handian/api/storage', { target: storageTarget.trim() })
          setStoragePre(d.preflight || null)
        }), [guard, storageTarget])

        const doMigrate = useCallback(() => guard(async () => {
          const d = await post('/handian/api/storage', {
            action: 'migrate', target: storageTarget.trim(), apply: true,
          })
          pushToast(d.moved ? '已迁移到 ' + d.to + '（重启后生效）' : ('未迁移：' + (d.reason || '')))
          setStoragePre(null)
          await loadStorage()
        }), [guard, storageTarget, loadStorage])

        const doImport = useCallback((dryRun: boolean) => guard(async () => {
          if (!importText.trim()) throw new Error('先粘贴要导入的内容')
          const d = await post('/handian/api/import', { text: importText, dryRun })
          setImportRes(d)
          if (!dryRun) pushToast('导入完成：新建 ' + (d.created || []).length + ' 篇')
        }), [guard, importText])

        const doExport = useCallback((format: 'markdown' | 'json') => guard(async () => {
          const d = await api('/handian/api/export', { format })
          setExportRes({ format, count: d.count, text: d.data ? JSON.stringify(d.data, null, 2) : d.text })
        }), [guard])

        /** 单篇导出（Markdown，带 frontmatter）。 */
        const doExportOne = useCallback((slug: string) => guard(async () => {
          const d = await api('/handian/api/export', { slug })
          setExportRes({ format: 'markdown', count: 1, slug, text: d.text })
          pushToast('已导出「' + slug + '」')
        }), [guard])

        /** 按磁盘上的 `.md` 重建索引（当新知识导入，走审查、落草稿）。 */
        const doImportFiles = useCallback((dryRun: boolean) => guard(async () => {
          const d = await post('/handian/api/import', { mode: 'files', dryRun })
          setImportRes(d)
          if (!dryRun) pushToast('按磁盘导入完成：新建 ' + (d.created || []).length + ' 篇')
        }), [guard])

        const loadChanges = useCallback(() => guard(async () => {
          setChanges(await api('/handian/api/changes'))
        }), [guard])

        const snapshotChanges = useCallback(() => guard(async () => {
          await post('/handian/api/changes', { action: 'snapshot' })
          setChanges(await api('/handian/api/changes'))
          pushToast('已记录新基线')
        }), [guard])

        const resetChanges = useCallback(() => guard(async () => {
          await post('/handian/api/changes', { action: 'reset' })
          setChanges(await api('/handian/api/changes'))
          pushToast('检查点已清空（下次全算新增）')
        }), [guard])

        const loadKbs = useCallback(() => guard(async () => {
          const d = await api('/handian/api/kbs')
          setKbs(d.kbs || [])
          setKbStats(d.stats || null)
          setKbLoaded(true)
        }), [guard])

        const addKb = useCallback(() => guard(async () => {
          if (!kbForm.id.trim() || !kbForm.root.trim()) {
            throw new Error('库 id 与绝对路径都要填')
          }
          await post('/handian/api/kbs', {
            action: 'add',
            id: kbForm.id.trim(),
            root: kbForm.root.trim(),
            name: kbForm.name.trim() || kbForm.id.trim(),
            scope: kbForm.scope,
          })
          setKbForm({ id: '', root: '', name: '', scope: 'project' })
          await loadKbs()
          pushToast('已注册（只登记，没复制任何文件）')
        }), [guard, kbForm, loadKbs])

        const removeKb = useCallback((id: string) => guard(async () => {
          await post('/handian/api/kbs', { action: 'remove', id })
          await loadKbs()
          pushToast('已注销 ' + id + '（文件一个都没删）')
        }), [guard, loadKbs])

        const useKb = useCallback((id: string) => guard(async () => {
          await post('/handian/api/kbs', { action: 'use', id })
          await loadKbs()
          pushToast('默认库改为 ' + id)
        }), [guard, loadKbs])

        const searchKbs = useCallback(() => guard(async () => {
          const d = await api('/handian/api/kbs', { q: kbQuery })
          setKbHits(d.results || [])
        }), [guard, kbQuery])

        /**
         * 进入编辑态。
         *
         * **不直接写库** —— 编辑的内容会走 `/api/review` 提交为候选，
         * 由人在审查队列里批准。这守着 S1 与「唯一写入口」的规矩。
         */
        const startEdit = useCallback(() => {
          if (!doc) return
          setEditTitle(doc.title || '')
          setEditBody(doc.body || '')
          setEditDiff(null)
          setEditMode(true)
        }, [doc])

        const submitEdit = useCallback(() => guard(async () => {
          if (!doc?.slug) throw new Error('没有打开的知识')
          if (!editBody.trim()) throw new Error('正文不能为空')
          await post('/handian/api/review', {
            action: 'propose',
            slug: doc.slug,
            payload: { title: editTitle.trim() || doc.title, body: editBody },
            note: '面板编辑',
          })
          setEditMode(false)
          pushToast('已提交为候选，去「审查」里批准')
          await loadReview('pending')
        }), [guard, doc, editBody, editTitle, loadReview])

        /**
         * **新建知识**（面板早先只能改已有文档，没法新建一篇）。
         *
         * 走 `create: true` 分支 → 建一条 `create` 候选，批准后才落库（S1）。
         * **必须给来源**（P6）：没有来源的知识不进库，所以界面上把来源做成必填。
         */
        const [newMode, setNewMode] = useState(false)
        const [newTitle, setNewTitle] = useState('')
        const [newBody, setNewBody] = useState('')
        const [newKind, setNewKind] = useState('issue')
        const [newSource, setNewSource] = useState('')

        const submitNew = useCallback(() => guard(async () => {
          if (!newTitle.trim()) throw new Error('标题不能为空')
          if (!newBody.trim()) throw new Error('正文不能为空')
          if (!newSource.trim()) throw new Error('来源不能为空（P6：没有来源的知识不进库）')
          await post('/handian/api/review', {
            action: 'propose',
            create: true,
            payload: {
              title: newTitle.trim(),
              body: newBody,
              kind: newKind,
              sources: [{ kind: 'session', ref: newSource.trim() }],
            },
            note: '面板新建',
          })
          setNewMode(false)
          setNewTitle(''); setNewBody(''); setNewSource('')
          pushToast('已提交为候选，去「审查」里批准')
          await loadReview('pending')
        }), [guard, newTitle, newBody, newKind, newSource, loadReview])

        /** 记一条反馈（**只追加**：改主意就再记一条，不覆盖历史）。 */
        const sendFeedback = useCallback((helpful: boolean) => guard(async () => {
          if (!doc?.slug) throw new Error('没有打开的知识')
          await post('/handian/api/feedback', {
            slug: doc.slug, helpful, note: helpful ? '' : '标为没用',
          })
          setFbSentiment(helpful)
          pushToast(helpful ? '已记为有用' : '已记为没用（可再记一条改回来）')
        }), [guard, doc])

        /**
         * 术语回流「入库」：把候选追加进 `terms_manual.csv`。
         *
         * 补的是断链：早先挖出候选后**没有入库路径**，只能手工复制粘贴 CSV。
         * 服务端会跳过已存在的 en，且**保留原文件的 BOM 与 CRLF**（只追加行）。
         *
         * 写完提醒重建：`terms.csv` 是 `build.py` 的生成物，不重建则 R11 校验
         * 用的是旧术语表。
         */
        const applyLearn = useCallback((pick?: string[]) => guard(async () => {
          // 带 pick 时只入库勾选的；不带则全量（旧行为）
          const d = await post('/handian/api/learn', pick && pick.length ? { pick } : {})
          if (d.ok) {
            // 服务端现在会**自动重建 terms.csv**（2026-10-29 B 方案），成功/失败都要说清
            const rb = d.rebuild || {}
            const base = `已写入 ${d.added ?? 0} 条（跳过已存在 ${d.skipped ?? 0} 条）`
            pushToast(
              rb.ok
                ? `${base}　terms.csv 已自动重建，候选已移除`
                : `${base}　⚠ 自动重建失败：${rb.error ?? '未知'}　请手动跑 python build.py`,
              rb.ok ? 'success' : 'error',
            )
            setLearnPick([])
          } else {
            pushToast(`入库失败：${d.error}`, 'error')
          }
          await new Promise((r) => setTimeout(r, 300))
          setLearn(await api('/handian/api/learn'))
        }), [guard])

        const downloadExport = useCallback(() => {

          if (!exportRes?.text) return
          try {
            const isJson = exportRes.format === 'json'
            const blob = new Blob([exportRes.text], {
              type: isJson ? 'application/json' : 'text/markdown',
            })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = isJson ? '汉典导出.json' : '汉典导出.md'
            /**
             * 不挂进 DOM：宿主是 Chromium 内核，**分离节点上的 `click()` 也能触发下载**。
             * 而且插件规范明令「不往 document.body 追加节点」（`panel.test.mjs` 有测试守着），
             * 这里保持不追加。
             *
             * ⚠️ `revokeObjectURL` 必须**延后**（2026-10-31 修）：早先是 `click()` 之后
             * 立刻 revoke，浏览器可能还没把 blob 取走就被撤销 —— 下载被取消。
             */
            a.click()
            setTimeout(() => URL.revokeObjectURL(url), 2000)
          } catch (e) {
            // ⚠️ 早先写的是 `(e as Error, 'error').message` —— 逗号运算符，
            // 表达式的值恒为 `'error'`，于是永远提示「下载失败：undefined」。
            pushToast('下载失败：' + String((e as Error)?.message ?? e))
          }
        }, [exportRes])

        // ── 备份与恢复 ──────────────────────────────────────────
        const loadBackups = useCallback(() => guard(async () => {
          const d = await api('/handian/api/backups')
          setBackups(d.backups || [])
        }), [guard])

        /**
         * 体检页的三个补充入口（路由**早就有了**，只是面板没接）：
         *   · **增量**：只报新出现的问题（默认预演，不建候选）
         *   · **规则对照**：21 条规则 ↔ 规范 ↔ 豁免（纯读，不靠模型）
         *   · **界面域**：原始 JSON 的域分布 / 跨域撞词 / 同英文不同译
         */
        const loadIncr = useCallback((dryRun = true) => guard(async () => {
          setIncr(await post('/handian/api/incremental', { dryRun }))
          if (!dryRun) await loadReview('pending')
        }), [guard])

        /** 自动流水线：预演（dryRun=true，默认）或真跑（写入 待审查）。 */
        const runAutoMode = useCallback((dryRun: boolean) => guard(async () => {
          if (!autoFile.trim()) throw new Error('先填要跑的文件')
          const d = await post('/handian/api/auto', { file: autoFile.trim(), dryRun })
          setAutoResult(d)
          if (!d.ok) pushToast('流水线未通过：' + String(d.error || ''), 'error')
          else pushToast(dryRun ? '预演完成（未写盘）' : ('已写入 ' + String(d.output || '')))
        }), [guard, autoFile])

        /**
         * 审查对比：old（基准：待处理原文 / 已上传上一版）→ new（待审查：待审查文件）。
         * 一次调用同时得到：英文变更（升级）、译法建议（advice）、译文差异（texts）。
         */
        const runModDiff = useCallback(() => guard(async () => {
          if (!modDiffNew.trim()) throw new Error('先选待审查的文件')
          const oldPath = modDiffOld.trim()
          const newPath = modDiffNew.trim()
          const d: any = oldPath
            ? await api('/handian/api/moddiff', { old: oldPath, new: newPath })
            : { ok: false, error: '请选择基准（待处理 或 已上传）' }
          if (!d.ok) throw new Error(String(d.error || '对比失败'))
          setModDiffRes(d)
          setModDiffPick({})
          setModDiffDraft({})
          setModDiffLook(null)
        }), [guard, modDiffOld, modDiffNew])

        /** 行内三源对照（查原版 / 术语 / 旧译）。 */
        const lookForDiff = useCallback((id: string, text: string, exclude?: string) => guard(async () => {
          if (!text.trim()) { pushToast('这条没有新英文可查', 'error'); return }
          const res = await api('/handian/api/look', exclude ? { text, exclude } : { text })
          setModDiffLook({ id, res })
        }), [guard])

        /** 复制待校对清单（纯文本：key + 新英文 + 旧译文 + 标记）。 */
        const copyChecklist = useCallback((changed: any[], added: any[], removed: any[], draft: Record<string, { newZh?: string }>, pick: Record<string, string>) => {
          try {
            const lines: string[] = ['# 升级复核待校对清单', '']
            lines.push('## 英文变了（旧译可能不再适用）')
            changed.forEach((c: any) => {
              const mark = (pick[c.key] || 'todo') === 'keep' ? '[保留旧译]' : '[待重译]'
              lines.push(`- ${mark} ${c.key} (${c.domain || ''})`)
              lines.push(`  旧英文: ${c.oldEn || ''}`)
              lines.push(`  新英文: ${c.newEn || ''}`)
              lines.push(`  旧译文: ${c.oldZh || ''}`)
              if (draft[c.key]?.newZh) lines.push(`  新译文(已填): ${draft[c.key].newZh}`)
            })
            if (added.length) {
              lines.push('', '## 新增 key（待翻译）')
              added.forEach((a: any) => {
                lines.push(`- ${a.key} (${a.domain || ''})  ${a.en || ''}  [当前: ${a.zh || '空'}]`)
                if (draft[a.key]?.newZh) lines.push(`  新译文(已填): ${draft[a.key].newZh}`)
              })
            }
            if (removed.length) {
              lines.push('', '## 删除 key（旧版本里有、新版本没有）')
              removed.forEach((r: any) => lines.push(`- ${r.key} (${r.domain || ''})  ${r.en || ''}  [旧译: ${r.zh || ''}]`))
            }
            const text = lines.join('\n') + '\n'
            void navigator.clipboard?.writeText?.(text)
            pushToast('已复制待校对清单（' + changed.length + ' 条英文变了 / ' + added.length + ' 条新增）')
          } catch (e) {
            pushToast('复制失败：' + String((e as Error)?.message ?? e), 'error')
          }
        }, [])

        /** 下载校对结果 JSON（只含改过的译文）。 */
        const downloadModDiffResult = useCallback((dirty: Array<[string, { newZh?: string }]>) => {
          try {
            const edits: Record<string, string> = {}
            for (const [k, v] of dirty) edits[k] = String(v.newZh || '')
            const blob = new Blob([JSON.stringify({ old: modDiffOld.trim(), new: modDiffNew.trim(), edits }, null, 2)], { type: 'application/json' })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = '升级校对-' + String(modDiffNew.split('/').pop() || 'result.json').replace(/\.json$/i, '') + '.json'
            a.click()
            setTimeout(() => URL.revokeObjectURL(url), 2000)
            pushToast('已生成校对结果（' + dirty.length + ' 条改动）')
          } catch (e) {
            pushToast('下载失败：' + String((e as Error)?.message ?? e), 'error')
          }
        }, [modDiffOld, modDiffNew])

        /** 写出审查结果：新版本副本 + 改过的译文 → 待审查/新译 或 待上传（待审查里的原件被消费掉）。 */
        const saveModDiffResult = useCallback((dirty: Array<[string, { newZh?: string }]>, target: '待审查/新译' | '待上传' = '待审查/新译') => guard(async () => {
          const edits: Record<string, string> = {}
          for (const [k, v] of dirty) edits[k] = String(v.newZh || '')
          const d = await post('/handian/api/moddiff', {
            old: modDiffOld.trim(), new: modDiffNew.trim(), edits, target,
            // 待上传时：若 new 来自待审查，成功后删掉待审查里的原件（避免重复）
            consume: target === '待上传' && /^待审查\//.test(modDiffNew.trim()),
          })
          if (!d.ok) throw new Error(String(d.error || '写出失败') + (d.gate?.detail ? '：' + d.gate.detail : ''))
          if (d.promoted) pushToast('已通过 check.py，进入 待上传：' + String(d.output || ''))
          else if (d.already) pushToast('待上传已有相同文件（已去重）')
          else pushToast('已写出：' + String(d.output || '') + '（' + String(d.applied || 0) + ' 条改动）')
          void loadStageFiles()
        }), [guard, modDiffOld, modDiffNew])

        /** 自动发现「待审查文件 + 参照基准」+ 各阶段现有文件（供下拉与自动填入）。 */
        const loadProofPairs = useCallback(() => guard(async () => {
          const d = await api('/handian/api/moddiff/pairs')
          const pairs: Array<{ name: string; old: string; new: string; baseline: string }> = d.pairs || []
          setProofPairs(pairs)
          const lanes = ['待处理/新译', '待处理/回流', '待审查/新译', '待审查/回流', '待上传', '已上传']
          const results = await Promise.all(lanes.map((lane) => api('/handian/api/stage/list', { stage: lane })))
          const files = lanes.map((lane, i) => ({
            lane,
            names: (results[i]?.files || []).map((f: any) => f.name),
          }))
          setProofFiles(files)
          // 自动填入：以「待审查」里的待审查文件为 new，参照基准（待处理/已上传）为 old
          const first = pairs[0]
          const fallbackNew = files.find((x) => x.lane === '待审查/新译')?.names[0]
            ? '待审查/新译/' + files.find((x) => x.lane === '待审查/新译')!.names[0]
            : ''
          setModDiffNew((cur) => cur || (first ? first.new : fallbackNew))
          setModDiffOld((cur) => cur || (first ? first.old : ''))
          // 自动跑第一组（只要还显示着旧的对比结果就重跑，切页回来也能看到最新）
          if (first && first.old && first.new) {
            void guard(async () => {
              const d = await api('/handian/api/moddiff', { old: first.old, new: first.new })
              if (d?.ok) {
                setModDiffRes(d)
                setModDiffPick({})
                setModDiffDraft({})
              }
            })()
          }
        }), [guard])

        /** 待审查文件清单（带 check.py 摘要）。 */
        const loadAuditList = useCallback(() => guard(async () => {
          const d = await api('/handian/api/audit/list')
          setAuditList(d.files || [])
        }), [guard])

        /** 打开一个待审查文件（读取条目 + 复检）。 */
        const openAuditFile = useCallback((file: string, keepEdits = false) => guard(async () => {
          const d = await api('/handian/api/audit', { file })
          if (!d.ok) throw new Error(String(d.error || '读取失败'))
          setAuditFile(file)
          setAuditInfo(d)
          if (!keepEdits) { setAuditEdits({}); setAuditFilter('all') }
        }), [guard])

        /** 保存修改（写回待审查文件）并复检。 */
        const saveAuditCurrent = useCallback(() => guard(async () => {
          const d = await post('/handian/api/audit', { action: 'save', file: auditFile, edits: auditEdits })
          if (!d.ok) throw new Error(String(d.error || '保存失败'))
          pushToast('已保存 ' + String(d.applied ?? 0) + ' 条修改，check.py：' + String(d.check?.detail || ''))
          setAuditEdits({})
          const fresh = await api('/handian/api/audit', { file: auditFile })
          if (fresh?.ok) setAuditInfo(fresh)
          await loadAuditList()
        }), [guard, auditFile, auditEdits, loadAuditList])

        /** 审查通过：保存 → check.py 门禁 → 移入待上传。 */
        const passAuditCurrent = useCallback(() => guard(async () => {
          const d = await post('/handian/api/audit', { action: 'pass', file: auditFile, edits: auditEdits })
          if (!d.ok) {
            const ck = d.check?.detail ? '：' + d.check.detail : ''
            throw new Error(String(d.error || '未通过') + ck)
          }
          pushToast(d.already ? '待上传已有相同文件（已去重）' : '审查通过 → ' + String(d.to || '待上传'))
          setAuditEdits({}); setAuditFile(null); setAuditInfo(null)
          await loadAuditList()
          void loadStageFiles()
        }), [guard, auditFile, auditEdits, loadAuditList])

        /** 待审查文件列表（新译 + 回流）。 */
        const loadStageFiles = useCallback(() => guard(async () => {
          const a = await api('/handian/api/stage/list', { stage: '待审查/新译' })
          const b = await api('/handian/api/stage/list', { stage: '待审查/回流' })
          setStageFiles([
            ...(a.files || []).map((f: any) => ({ lane: '新译', ...f })),
            ...(b.files || []).map((f: any) => ({ lane: '回流', ...f })),
          ])
        }), [guard])

        /** 校对通过 → 待上传（check.py 门禁后移动）。 */
        const promoteStageFile = useCallback((lane: string, name: string) => guard(async () => {
          const file = (lane === '回流' ? '待审查/回流/' : '待审查/新译/') + name
          const d = await post('/handian/api/stage/promote', { file })
          if (!d.ok) throw new Error(String(d.error || '转待上传失败') + (d.gate?.detail ? '：' + d.gate.detail : ''))
          pushToast(d.already ? '待上传已有相同文件（已去重）' : ('已通过 check.py → 待上传：' + String(d.to || '')))
          void loadStageFiles()
        }), [guard, loadStageFiles])

        /** 清空增量指纹：下次体检把所有问题当新的报一遍。 */
        const resetIncr = useCallback(() => guard(async () => {
          const d = await post('/handian/api/incremental', { reset: true })
          setIncr({ ...(incr || {}), status: d.status || {}, note: d.note || '增量指纹已清空', dryRun: true })
          pushToast('增量指纹已清空')
        }), [guard, incr])

        const loadRules = useCallback(() => guard(async () => {
          setRulesData(await api('/handian/api/rules'))
        }), [guard])

        const loadModscan = useCallback(() => guard(async () => {
          setModscanData(await api('/handian/api/modscan'))
        }), [guard])

        const createBackupNow = useCallback(() => guard(async () => {
          const d = await post('/handian/api/backups', { action: 'create', note: '面板手动备份' })
          setBackups(d.backups || [])
          pushToast('已备份（' + String(d.created?.files ?? 0) + ' 个文件）')
        }), [guard])

        /** 只保留最新 N 份备份（默认 5）。 */
        const pruneBackupsNow = useCallback((keep = 5) => guard(async () => {
          const d = await post('/handian/api/backups', { action: 'prune', keep })
          setBackups(d.backups || [])
          pushToast('已清理旧备份，保留 ' + keep + ' 份')
        }), [guard])

        const previewBackupByName = useCallback((name: string) => guard(async () => {
          const d = await api('/handian/api/backups', { name })
          setBackupPreview(d.preview || null)
        }), [guard])

        /**
         * 恢复备份。
         *
         * ⚠️ 恢复会**替换数据库文件**，宿主侧已经把运行时重建了；
         * 面板这边要重新取一遍数据，否则会看到旧内容。
         */
        const restoreBackupByName = useCallback((name: string) => guard(async () => {
          const d = await post('/handian/api/backups', { action: 'restore', name })
          setBackupPreview(null)
          setBackups(d.backups || [])
          pushToast('已恢复「' + name + '」（恢复前已自动再备份一份）')
          // 数据全变了，重取当前页
          setDoc(null); setHits([]); setStatsData(null)
          void loadSettings(); void loadStorage(); void loadKbs()
        }), [guard, loadSettings, loadStorage, loadKbs])


        // ── 切页时按需加载 ─────────────────────────────────────────

        useEffect(() => {
          if (!open) return
          report('tab', { id: tab })
          // 取数动作由各标签页自己的 `load` 提供（见 tab_*.ts 与下面的 TABS 注册表）。
          TABS.find((t) => t.id === tab)?.load?.()
          // `reloadKey` 只用来让「重试」能重新触发这一轮取数（tab 没变时 setTab 不会重跑）
          // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [open, tab, reloadKey])

        // ── 样式 ───────────────────────────────────────────────────
        // 样式表提到工厂外（见 makeStyles）：它不依赖任何 state，
        // 每次渲染重建六十多个对象纯属白费。这里只按 initialOpen 取一份。
        const S = stylesFor(initialOpen)

        /** 需要二次确认的动作。 */
        const ask = (text: string, run: () => void): void => setConfirmAsk({ text, run })

        // ── 各区块 ─────────────────────────────────────────────────

        /**
         * 页头：左边**标题 + 一行副标题**，右边状态与操作。
         *
         * 页头样式：标题 20px/500、副标题 13px 弱色。
         * 之前是一个 `strong` 加几个按钮挤成一行 —— 既没层级也没留白。
         */
        const head = h('div', { key: 'head' },
          h('div', {
            style: {
              display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
              gap: '16px', flexWrap: 'wrap',
            },
          },
            h('div', { key: 'ti' },
              h('h1', {
                key: 't',
                style: initialOpen
                  ? S.title
                  : { margin: 0, font: T.f14, fontWeight: 600, lineHeight: '20px' },
              }, '汉典'),
              initialOpen
                ? h('div', { key: 's', style: S.subtitle },
                    '项目知识库 · 检索 / 审查 / 体检 / 版本 / 设置')
                : null,
            ),
            h('div', { key: 'ac', style: S.headingActions },
              busy ? h('span', { key: 'w', style: S.meta }, '处理中…') : null,
              msg ? h('span', { key: 'm', style: S.meta }, msg) : null,
              initialOpen
                ? null
                : h('button', {
                    key: 'b', className: 'hd-btn', style: S.btn, type: 'button',
                    onClick: () => setOpen(!open),
                  }, open ? '收起' : '展开'),
            ),
          ),
        )

        /**
         * 标签页注册表：**元数据、取数、渲染各一份**，新增页签只改这里一行
         * （外加 `tab_*.ts` 里的两个函数）。
         */
        const TABS: TabDef[] = [
          { ...TAB_META.overview, load: loadTabOverview, render: renderTabOverview },
          { ...TAB_META.kb, load: loadTabKb, render: renderTabKb },
          { ...TAB_META.review, load: loadTabReview, render: renderTabReview },
          { ...TAB_META.scan, load: loadTabScan, render: renderTabScan },
          { ...TAB_META.look, load: loadTabLook, render: renderTabLook },
          { ...TAB_META.versions, load: loadTabVersions, render: renderTabVersions },
          { ...TAB_META.settings, load: loadTabSettings, render: renderTabSettings },
          { ...TAB_META.tools, load: loadTabTools, render: renderTabTools },
        ]
        const tabs = open
          ? h(TabBar, {
              key: 'tabs', tabs: TABS, active: tab, compact: !initialOpen, S,
              onSelect: (id: string) => { setTab(id); pushToast('') },
            })
          : null

        const errLine = err ? h('div', { key: 'err', style: S.err }, err) : null

        const confirmLine = confirmAsk
          ? h('div', { key: 'cf', style: S.confirmBar },
              h('span', null, confirmAsk.text),
              h('button', {
                className: 'hd-btn',
                style: S.btnDanger, type: 'button',
                onClick: () => { const r = confirmAsk.run; setConfirmAsk(null); r() },
              }, '确定'),
              h('button', {
                className: 'hd-btn',
                style: S.btn, type: 'button',
                onClick: () => setConfirmAsk(null),
              }, '取消'),
            )
          : null

        // 各标签页渲染函数定义在 parts/tab_*.ts，按下面标记内联。
        // 抽成函数 + 注册表：新增页签 = 一个函数 + `TAB_VIEWS` 一行。

        // ① 知识
        // @@PART:tab_kb


        // ③ 体检（含三个补充子页签：增量 / 规则对照 / 界面域）
        // @@PART:tab_scan

        // ④ 对照
        // @@PART:tab_look

        // ⑤ 回流
        // @@PART:tab_learn

        // ⑥ 版本
        // @@PART:tab_versions

        // ⑦ 设置（+ 存储迁移）
        // @@PART:tab_settings

        // ⑧ 导入导出
        // @@PART:tab_transfer

        // @@PART:tab_overview
        // @@PART:tab_auto
        // @@PART:tab_mod
        // @@PART:tab_knowledge_review
        // @@PART:tab_review
        // @@PART:tab_tools
        // @@PART:tab_diag

        function renderFallback(): any {
          /**
           * 兜底分支：**区分「加载中」与「加载失败」**（2026-10-31 修）。
           *
           * 各页签的渲染条件都写着「有数据」（`tab==='scan' && scan`…），
           * 请求失败时 state 是 null → 一路落到这里。早先这里只有骨架屏，
           * 于是失败表现为**永久转圈**；现在先看 `err`：有错就显示错误 + 重试。
           */
          return err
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


        const content: any = open
          ? (TABS.find((t) => t.id === tab)?.render() ?? null)
          : null

        /** 每页统一的标题 + 一句说明（内容区层级，不再靠页面顶部那一行）。 */
        const tabMeta = TAB_META[tab]
        const contentHead = open && tabMeta
          ? h('div', { key: 'chead', style: S.contentHead },
              h('h2', { style: S.contentTitle }, tabMeta.label),
              h('span', { style: S.contentDesc }, tabMeta.desc),
            )
          : null

        // ── 输出 ───────────────────────────────────────────────────
        // 整页模式用**三段式骨架**：页头固定 → 内容区 960px 居中滚动。
        // 之前所有东西塞在一个带边框的盒子里，长内容只能在盒子里滚，观感像弹窗而非页面。
        const css = h('style', { key: 'hd-css' }, PANEL_CSS)
        const inner = [
          errLine,
          confirmLine,
          contentHead,
          // display: contents：语义上是 tabpanel，布局上不额外多一层盒子
          h('div', {
            key: 'hd-tabpanel', id: 'hd-tabpanel', role: 'tabpanel',
            'aria-labelledby': 'hd-tab-' + tab, style: { display: 'contents' },
          }, content),
        ]
        // toast 挂在**根节点**（不在滚动容器里）：它是 `position: fixed`，
        // 放进 `pageScroll` 会随内容滚走。
        const toast = h(ToastHost, { key: 'hd-toast' })

        if (initialOpen) {
          return h('div', { className: 'hd-page', style: S.page }, [
            css,
            h('div', { style: S.pageHead }, [head, tabs]),
            h('div', { className: 'hd-scroll', style: S.pageScroll },
              h('div', { style: S.pageContent }, inner)),
            toast,
          ])
        }

        // 紧凑模式：保持原来那个小盒子（这个槽位空间很小）
        return h('div', { className: 'hd-page', style: S.wrap }, [css, head, tabs, ...inner, toast])
      }
    }

    /**
     * 主内容区的整页（默认展开）。
     */
    const Section = makePanel(true)

    return {
      inject: ['slots'],
      /**
       * **测试缝**：把纯函数暴露出去，让 `tests/client.test.mjs` 能直接测
       * Markdown 渲染与 diff 渲染，而不必在测试里模拟 React 的整套 hook。
       *
       * 模块加载器只认 `inject` / `apply`，多出来的键会被忽略，
       * 所以这不会影响运行时行为。
       */
      __test: {
        renderMarkdown, renderInline, safeHref, DiffView, makePanel, TabBar, TABS: TAB_LIST,
        buildMerged, countChangeRows, hasFold,
        toastState, pushToast, removeToast, ToastHost,
      },
      /**
       * 注册 UI。
       *
       * 注册形态：
       *   主面板 → `main` 槽位（`key` + `inject: () => ({})`）
       *   侧栏入口 → `sidebar.panellist`（`id` + `order` + `label`）
       *   外层都用 `ctx.effect` 包住，让注册归插件生命周期管。
       *
       * 三条硬要求（踩过坑，别改）：
       *   1. `slots.inject` 的回调**必须 return** 注册结果，否则注册不被跟踪
       *   2. `slots` 用 `ctx.get('slots')` 取并容错，别假定 `ctx.slots` 一定在
       *   3. 每一步都 `report()` 上报，出问题时我能读到浏览器里的真实情况
       */
      apply(ctx: any) {
        report('apply-start')
        const slots = (() => {
          try { return typeof ctx.get === 'function' ? ctx.get('slots') : ctx.slots }
          catch { return ctx.slots }
        })()
        report('slots', { ok: slots ? '1' : '0' })
        if (!slots) {
          ctx.logger?.warn?.('[handian] 拿不到 slots 服务，面板无法挂载')
          return
        }

        const effect: (fn: () => unknown, label?: string) => unknown =
          typeof ctx.effect === 'function'
            ? (fn, label) => ctx.effect(fn, label)
            : (fn) => { try { return fn() } catch { return undefined } }

        /** 注册一个槽位；任何异常都上报，绝不静默。 */
        const reg = (slot: string, opts: Record<string, unknown>, comp: any): void => {
          effect(() => {
            try {
              return slots.inject(slot, () => {
                try {
                  const d = slots.register({ name: slot, ...opts }, comp)
                  report('register', { slot, ok: '1' })
                  return d
                } catch (e) {
                  report('register', { slot, ok: '0', error: String(e).slice(0, 180) })
                  return () => {}
                }
              })
            } catch (e) {
              report('inject-fail', { slot, error: String(e).slice(0, 180) })
              return undefined
            }
          }, `handian: ${slot}`)
        }

        // ① 主面板：侧栏入口点开后显示在主内容区
        reg('main', { key: 'handian', inject: () => ({}) }, Section)
        // ② 侧栏入口：让用户找得到它
        reg('sidebar.panellist', { id: 'handian', order: 20, label: () => '汉典' }, HandianIcon)

        report('apply-done')
        ctx.logger?.info?.('[handian] 面板已挂载：侧栏「汉典」→ 主区（见 /handian/api/client-report）')
      },
    }
  },
})
