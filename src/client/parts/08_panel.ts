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
        /** 分类浏览：一次拿全的分组数据（含空分类） */
        const [kbGroups, setKbGroups] = useState<any[]>([])
        /** 当前选中的分类（'all' = 全部）。分类是一排胶囊，点一下切换。 */
        const [kbKindFilter, setKbKindFilter] = useState('all')
        const [doc, setDoc] = useState<DocView | null>(null)

        // 审核
        const [review, setReview] = useState<any>(null)
        const [reviewStatus, setReviewStatus] = useState('pending')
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
         * 审核队列也要分页（2026-10-31 加）。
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

        const doSearch = useCallback((q: string) => guard(async () => {
          const d = await api('/handian/api/search', { q, limit: '40' })
          setHits(d.results || [])
          setDoc(null)
        }), [guard])

        /** 拉分类分组的全部知识（一次请求）。 */
        const loadGroups = useCallback(() => guard(async () => {
          const d = await api('/handian/api/list', { group: '1' })
          setKbGroups(d.groups || [])
        }), [guard])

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
         * 由人在审核队列里批准。这守着 S1 与「唯一写入口」的规矩。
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
          pushToast('已提交为候选，去「审核」里批准')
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
          pushToast('已提交为候选，去「审核」里批准')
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
         *   · **规则对照**：18 条规则 ↔ 规范 ↔ 豁免（纯读，不靠模型）
         *   · **界面域**：原始 JSON 的域分布 / 跨域撞词 / 同英文不同译
         */
        const loadIncr = useCallback((dryRun = true) => guard(async () => {
          setIncr(await post('/handian/api/incremental', { dryRun }))
          if (!dryRun) await loadReview('pending')
        }), [guard])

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
          if (tab === 'kb') { void loadGroups(); if (query.trim()) void doSearch(query) }
          else if (tab === 'review') void loadReview(reviewStatus)
          else if (tab === 'scan') void guard(async () => setScan(await api('/handian/api/scan')))
          else if (tab === 'learn') void guard(async () => setLearn(await api('/handian/api/learn', { minCount: '3' })))
          else if (tab === 'settings') { void loadSettings(); void loadStorage(); void loadKbs(); void loadBackups() }
          else if (tab === 'changes') void loadChanges()
          else if (tab === 'stats') void guard(async () => setStatsData(await api('/handian/api/stats')))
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
                    '项目知识库 · 检索 / 审核 / 体检 / 版本 / 设置')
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

        const tabs = open
          ? h('div', { className: 'hd-tabbar', style: S.tabBar, key: 'tabs' },
              TABS.map((t) => h('button', {
                key: t.id, type: 'button',
                style: tab === t.id ? S.tabOn : S.tab,
                onClick: () => { setTab(t.id); pushToast('') },
              }, t.label)))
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

        let content: any = null

        // ① 知识
        if (open && tab === 'kb') {
          if (doc && editMode) {
            // ── 编辑态：改完**提交为候选**，不直接写库（守 S1） ──
            content = h('div', { key: 'ed', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => setEditMode(false) }, '← 取消'),
                h('strong', null, '编辑：' + (doc.title || doc.slug)),
                h('span', { style: S.pillMod }, '提交后会进审核队列'),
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
                  onClick: () => ask('提交为候选？不会直接改库，要去「审核」里批准才生效。',
                    () => void submitEdit()),
                }, '提交为候选'),
                h('span', { style: S.meta },
                  `原 ${(doc.body || '').length} 字符 → 新 ${editBody.length} 字符`),
              ),
              h('div', { style: S.meta },
                '**不改库**：编辑内容会作为 update 候选进入审核队列，' +
                '提交时服务端会算结构化差异，你可以在「审核」里并排看再决定。'),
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
              ),
              h('div', { className: 'hd-scroll', style: S.body }, renderMarkdown(doc.body || '', S, 'doc')),
              (doc.sources && doc.sources.length)
                ? h('div', { style: S.meta }, '来源：' + doc.sources.map((s) => s.ref).join('　'))
                : null,
              // 反馈：只追加，用来事后发现「哪些知识写了没人用」
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '这篇有用吗？'),
                h('button', {
                  className: 'hd-btn',
                  style: fbSentiment === true ? S.btnOn : S.btn, type: 'button',
                  onClick: () => void sendFeedback(true),
                }, '有用'),
                h('button', {
                  className: 'hd-btn',
                  style: fbSentiment === false ? S.btnOn : S.btn, type: 'button',
                  onClick: () => void sendFeedback(false),
                }, '没用'),
                fbSentiment !== null
                  ? h('span', { style: S.meta }, '当前态度：' + (fbSentiment ? '有用' : '没用'))
                  : null,
              ),
            )
          } else {
            /**
             * 知识首页：**搜索 + 一排分类标签 + 列表**。
             *
             * 分类标签全部**横排在一处**成为一排胶囊，
             * 点一下就切；不是纵向折叠卡片 —— 折叠卡片要点开才知道里面有什么，
             * 而且占满整屏，看不出「总共有哪几类」。
             *
             * 数据一次拿全（49 篇），切换分类**不再请求**。
             */
            const groups: any[] = kbGroups || []
            const active = kbKindFilter || 'all'
            const totalAll = groups.reduce((s: number, g: any) => s + Number(g.count || 0), 0)
            const nonEmpty = groups.filter((g: any) => Number(g.count) > 0)
            const shown: any[] = active === 'all'
              ? nonEmpty.flatMap((g: any) => g.documents.map((d: any) => ({ ...d, _label: g.label })))
              : (groups.find((g: any) => g.kind === active)?.documents ?? [])

            /** 一排分类胶囊：全部 + 每个非空分类（空分类不占位，避免一排 0）。 */
            const tabs = h('div', { className: 'hd-tabbar', style: { ...S.tabBar, marginTop: '0', paddingBottom: '0', borderBottom: 'none' } },
              h('button', {
                key: 'all', className: 'hd-btn', type: 'button',
                style: active === 'all' ? S.tabOn : S.tab,
                onClick: () => setKbKindFilter('all'),
              }, `全部 ${totalAll}`),
              nonEmpty.map((g: any) => h('button', {
                key: g.kind, className: 'hd-btn', type: 'button',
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
                    if (e.target.value.trim()) void doSearch(e.target.value)
                    else { setHits([]); void loadGroups() }
                  },
                }),
                query.trim()
                  ? h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => { setQuery(''); setHits([]); void loadGroups() },
                    }, '清除')
                  : null,
                h('button', {
                  className: 'hd-btn', style: S.btn, type: 'button',
                  onClick: () => { void loadGroups(); void doSearch(query) },
                }, '刷新'),
                // 新建知识（面板早先只能改已有文档，没法新建）
                h('button', {
                  className: 'hd-btn', style: newMode ? S.btnOn : S.btn, type: 'button',
                  title: '新建一条知识（走审核，批准后才落库）',
                  onClick: () => setNewMode(!newMode),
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
                    h('div', { style: S.meta }, '新建知识（提交后会进审核队列，批准才落库）'),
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
                      placeholder: '来源（必填）如：待汉化/3807750510.json 第 12 行',
                      value: newSource,
                      onChange: (e: any) => setNewSource(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn', style: S.btnOn, type: 'button',
                        onClick: () => void submitNew(),
                      }, '提交候选'),
                      h('span', { style: S.meta }, 'P6：没有来源的知识不进库'),
                    ),
                  )
                : null,

              // 搜索时才把分类栏换成「搜索结果」说明；平时分类常驻
              query.trim()
                ? h('div', { className: 'hd-scroll', style: S.list },
                    hits.length
                      ? hits.map((x) => clickRow(
                          x.slug, S.row, '打开：' + String(x.title ?? x.slug),
                          () => void openDoc(x.slug),
                          h('span', { style: S.pill }, KIND_LABEL[x.kind] || x.kind),
                          ' ',
                          h('strong', null, x.title),
                          x.snippet ? h('div', { style: S.meta }, x.snippet) : null,
                        ))
                      : h('div', { style: S.empty }, '没有命中。换个更短的词试试。'),
                  )
                : h('div', { key: 'browse', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
                    tabs,
                    h('div', { className: 'hd-scroll', style: S.list },
                      shown.length
                        ? shown.map((d: any) => clickRow(
                            d.slug, S.row, '打开：' + String(d.title ?? d.slug),
                            () => void openDoc(d.slug),
                            h('div', { style: S.bar },
                              h('span', { style: S.pill },
                                active === 'all' ? String(d._label) : (KIND_LABEL[d.kind] || d.kind)),
                              h('span', null, d.title),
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
        }

        // ② 审核（含操作按钮 / diff / 冲突合并）
        else if (open && tab === 'review' && review) {
          const c = review.counts || {}
          const statusBtns = ['pending', 'conflict', 'approved', 'rejected'].map((s) =>
            h('button', {
              key: s, type: 'button',
              style: reviewStatus === s ? S.btnOn : S.btn,
              onClick: () => { setDiffId(''); setDiffData(null); void loadReview(s) },
            }, ({ pending: '待审', conflict: '冲突', approved: '已批', rejected: '已拒' } as any)[s] +
               ' ' + (c[s] ?? 0)))

          const proposals: Proposal[] = review.proposals || []
          const pendingIds = proposals.filter((p) => p.status === 'pending').map((p) => p.id)

          // 有 diff 在看 → 显示对比 + 操作
          if (diffData) {
            const isConflict = String(diffData?.proposal?.status ?? '') === 'conflict'
            content = h('div', { key: 'df', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              h('div', { style: S.bar },
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button',
                  onClick: () => { setDiffId(''); setDiffData(null) },
                }, '← 返回'),
                h('strong', null, String(diffData?.proposed?.title || diffData?.current?.title || '候选对比')),
                h('button', {
                  className: 'hd-btn',
                  style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',
                  onClick: () => setDiffMode('split'),
                }, '并排'),
                h('button', {
                  className: 'hd-btn',
                  style: diffMode === 'unified' ? S.btnOn : S.btn, type: 'button',
                  onClick: () => setDiffMode('unified'),
                }, '统一'),
                isConflict
                  ? h('span', { style: S.pillDel }, '冲突：目标已被改动')
                  : null,
              ),
              DiffView({ diff: diffData.diff, mode: diffMode, S }),
              isConflict
                ? h('div', { style: S.card },
                    // ── 逐行挑选 ──────────────────────────────────
                    (() => {
                      const total = countChangeRows(diffData.diff)
                      if (!total) {
                        return h('div', { style: S.meta }, '两边内容完全相同，直接合并即可。')
                      }
                      if (hasFold(diffData.diff)) {
                        return h('div', { style: S.err },
                          '差异里有折叠块，拼不回完整正文 —— 请用「用当前/用候选」整体取一边。')
                      }
                      const rows: any[] = []
                      let idx = 0
                      for (const hunk of (diffData.diff?.hunks ?? [])) {
                        if (hunk.type === 'change') {
                          for (const r of (hunk.rows ?? [])) {
                            const i = idx++
                            const pick = mergePicks[i] ?? 'left'
                            const sideBtn = (side: 'left' | 'right', label: string): any =>
                              h('button', {
                                key: side,
                                style: pick === side ? S.btnOn : S.btn,
                                type: 'button',
                                onClick: () => setMergePicks({ ...mergePicks, [i]: side }),
                              }, label)
                            rows.push(h('div', { key: 'pk' + i, style: S.card },
                              h('div', { style: S.bar },
                                h('span', { style: S.meta }, `#${i + 1}`),
                                sideBtn('left', '取当前'),
                                sideBtn('right', '取候选'),
                              ),
                              h('div', {
                                style: pick === 'right' ? S.diffAdd : S.diffDel,
                              }, (pick === 'right' ? r.right : r.left) ?? '（无）'),
                            ))
                          }
                        }
                      }
                      const built = buildMerged(diffData.diff, mergePicks, 'left')
                      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
                        h('div', { style: S.bar },
                          h('strong', null, `逐行挑选（${total} 行可挑）`),
                          h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => {
                              const all: Record<number, 'left' | 'right'> = {}
                              for (let i = 0; i < total; i++) all[i] = 'left'
                              setMergePicks(all)
                            },
                          }, '全取当前'),
                          h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => {
                              const all: Record<number, 'left' | 'right'> = {}
                              for (let i = 0; i < total; i++) all[i] = 'right'
                              setMergePicks(all)
                            },
                          }, '全取候选'),
                          h('button', {
                            className: 'hd-btn',
                            style: S.btnOn, type: 'button',
                            onClick: () => {
                              if (built.text === null) { pushToast(built.why || '拼装失败', 'error'); return }
                              setMergeBody(built.text)
                              pushToast('已按选择生成合并正文，可在下面继续手改')
                            },
                          }, '按选择生成'),
                        ),
                        h('div', { style: S.meta },
                          `默认「取当前」；已生成内容有 ${built.text === null ? '—' : built.text.split('\n').length} 行`),
                        h('div', { style: { ...S.list, maxHeight: '260px' } }, rows),
                      )
                    })(),

                    h('div', { style: { ...S.meta, marginTop: '6px' } },
                      '也可直接手改下面的正文。**不能留空**。'),
                    h('textarea', {
                      id: 'hd-merge-body', name: 'mergeBody',
                      'aria-label': '合并后的正文（不能留空）',
                      className: 'hd-field',
                      style: { ...S.textarea, minHeight: '160px' }, value: mergeBody,
                      onChange: (e: any) => setMergeBody(e.target.value),
                    }),
                    h('div', { style: S.bar },
                      h('span', { style: S.meta }, '三种处理方式：'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => ask(
                          '确认保留当前内容？候选会被结为「拒绝」，但日志会记下这是**处理过**的决定。',
                          () => void doResolve('keep_current')),
                      }, '保留当前'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => ask(
                          '整体采用候选？当前内容会被候选正文覆盖。',
                          () => void doResolve('use_proposed')),
                      }, '采用候选'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnOn, type: 'button',
                        onClick: () => {
                          if (!mergeBody.trim()) { pushToast('合并正文不能为空', 'error'); return }
                          void doResolve('merge')
                        },
                      }, '按上面的正文合并'),
                    ),
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => setMergeBody(String(diffData?.current?.body ?? '')),
                      }, '正文填当前'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btn, type: 'button',
                        onClick: () => setMergeBody(String(diffData?.proposed?.body ?? '')),
                      }, '正文填候选'),
                    ),
                  )
                : h('div', { style: S.bar },
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnOn, type: 'button',
                      onClick: () => ask('批准这条候选？会写入知识库。', () => void doReview(diffId, 'approve')),
                    }, '批准'),
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnDanger, type: 'button',
                      onClick: () => ask('拒绝这条候选？', () => void doReview(diffId, 'reject')),
                    }, '拒绝'),
                  ),
            )
          } else {
            content = h('div', { key: 'rv', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              h('div', { style: S.bar }, statusBtns),
              pendingIds.length > 1
                ? h('div', { style: S.bar },
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnOn, type: 'button',
                      onClick: () => ask(`批量批准这 ${pendingIds.length} 条？`, () => void doBulk(pendingIds, 'approve')),
                    }, `全部批准 (${pendingIds.length})`),
                    h('button', {
                      className: 'hd-btn',
                      style: S.btnDanger, type: 'button',
                      onClick: () => ask(`批量拒绝这 ${pendingIds.length} 条？`, () => void doBulk(pendingIds, 'reject')),
                    }, `全部拒绝 (${pendingIds.length})`),
                  )
                : null,
              h('div', { className: 'hd-scroll', style: S.list },
                proposals.length
                  ? proposals.slice(0, pageReview.shown).map((p) => h('div', { key: p.id, className: 'hd-row', style: S.row },
                      h('div', {
                        style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' },
                      },
                        h('span', { style: S.pill }, p.action),
                        h('strong', null, String(p.payload?.title || p.targetSlug || '(无标题)')),
                        p.status === 'conflict'
                          ? h('span', { style: S.pillDel }, '冲突')
                          : null,
                      ),
                      h('div', { style: S.meta }, p.origin + (p.reason ? ' · ' + p.reason : '')),
                      h('div', { style: S.bar },
                        h('button', {
                          className: 'hd-btn',
                          style: S.btn, type: 'button',
                          onClick: () => void loadDiff(p.id),
                        }, '看差异'),
                        p.status === 'pending'
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnOn, type: 'button',
                              onClick: () => ask('批准这条候选？', () => void doReview(p.id, 'approve')),
                            }, '批准')
                          : null,
                        p.status === 'pending'
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnDanger, type: 'button',
                              onClick: () => ask('拒绝这条候选？', () => void doReview(p.id, 'reject')),
                            }, '拒绝')
                          : null,
                        /**
                         * 撤销拒绝（误点「拒绝」后的救法）。
                         *
                         * 补的是**没有任何回退入口**：`approve()` 拒非 `pending`
                         * 状态，也没有别的 API 能回 pending —— 误拒后只能重提一个
                         * 新候选（留下两条并存）或直接改库。
                         */
                        (p.status === 'rejected' || p.status === 'conflict')
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btn, type: 'button',
                              title: '退回待审，重新进入审核队列',
                              onClick: () => ask(
                                '把这条退回待审？\n\n' +
                                '它会重新出现在「待审」队列里，可以再决定批准还是拒绝。\n' +
                                '原来的「已拒」记录会保留在审核日志里（只追加，不抹掉历史）。',
                                () => void doReview(p.id, 'unreject')),
                            }, '撤销拒绝')
                          : null,
                      ),
                    ))
                  : h('div', { style: S.empty }, '这一栏没有候选。体检与增量会往这里产出。'),
                // 分页条：服务端 limit=500，超过就靠它；同时把「页签计数 vs 实际拿到」的差说清楚
                proposals.length > 20 ? pagerBar(S, pageReview) : null,
                (c[reviewStatus] ?? 0) > proposals.length
                  ? h('div', { style: S.meta },
                      `⚠️ 本栏共 ${c[reviewStatus]} 条，本次只取到 ${proposals.length} 条` +
                      `（服务端单次上限 500）。剩余的请先处理已取到的，或按需缩小范围。`)
                  : null,
              ),
            )
          }
        }

        // ③ 体检（含三个补充子页签：增量 / 规则对照 / 界面域）
        else if (open && tab === 'scan' && scan) {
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
                  onClick: () => ask('真跑增量体检？\n\n只把**新出现**的问题写进审核队列（老问题不重复塞）。',
                    () => void loadIncr(false)),
                }, '真跑'),
                r.dryRun !== undefined
                  ? h('span', { style: S.meta }, r.dryRun ? '上次：预演' : '上次：真跑')
                  : null,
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
            content = h('div', { key: 'rules', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
              subBar,
              rulesData
                ? h('div', { className: 'hd-scroll', style: S.list },
                    (rulesData.rows || []).map((x: any) => h('div', { key: x.id, style: S.card },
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
                ? h('div', { className: 'hd-scroll', style: S.list },
                    h('div', { style: S.card },
                      h('div', { style: S.meta },
                        `${modscanData.files ?? 0} 文件 / ${t.mods ?? 0} 模组 / ${t.entries ?? 0} 条　` +
                        `已译 ${t.translated ?? 0}　未译 ${t.missing ?? 0}　域 ${t.domains ?? 0} 种`),
                      ...domList.slice(0, 40).map(([d, n]) =>
                        h('div', { key: d, style: S.meta }, `${d}：出现在 ${n} 个文件`)),
                    ),
                    variants.length
                      ? h('div', { style: S.card },
                          h('div', { style: S.meta },
                            `同英文不同译文 ${variants.length} 组（语境分化的实证，可直接喂术语域模型）`),
                          ...variants.slice(0, 20).map((x: any, i: number) =>
                            h('div', { key: 'v' + i, style: S.meta },
                              `${x.en}　→　` +
                              (x.variants || []).map((v: any) => `「${v.zh}」×${v.count}`).join('  |  '))))
                      : null,
                    (modscanData.crossDomain || []).length
                      ? h('div', { style: S.card },
                          h('div', { style: S.meta },
                            `跨域撞词 ${(modscanData.crossDomain || []).length} 个（翻译前必须查语料）`),
                          ...(modscanData.crossDomain || []).slice(0, 30).map((x: any, i: number) =>
                            h('div', { key: i, style: S.meta }, `${x.en}　→ ${(x.domains || []).join(' / ')}`))
                        )
                      : null,
                  )
                : Skeleton(S, 4, '正在分析界面域'),
            )
          } else {
            content = h('div', { key: 'sc', style: { display: 'flex', flexDirection: 'column', gap: '5px' } },
              subBar,
              h('div', { style: S.meta }, `${scan.entries} 条目 / ${scan.files} 文件 / ${scan.elapsedMs} ms`),
              ...(scan.findings || []).map((f: Finding) => h('div', { key: f.check + f.title },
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
        }

        // ④ 对照
        else if (open && tab === 'look') {
          content = h('div', { key: 'lk', style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
            h('div', { style: S.bar },
              h('input', {
                className: 'hd-field',
                'aria-label': '要查的英文（查原版语料 / 术语库 / 我们的译法）',
                id: 'hd-look', name: 'look',
                style: S.input, placeholder: '输入英文，查三方依据',
                value: lookText,
                onChange: (e: any) => setLookText(e.target.value),
                onKeyDown: (e: any) => {
                  if (e.key === 'Enter' && lookText.trim()) {
                    void guard(async () => setLookRes(await api('/handian/api/look', { text: lookText })))
                  }
                },
              }),
              h('button', {
                className: 'hd-btn',
                style: S.btn, type: 'button',
                onClick: () => guard(async () => {
                  if (!lookText.trim()) return
                  setLookRes(await api('/handian/api/look', { text: lookText }))
                }),
              }, '查'),
            ),
            lookRes
              ? h('div', { className: 'hd-scroll', style: S.body }, renderMarkdown(String(lookRes.text || lookRes.verdict || ''), S, 'look'))
              : h('div', { style: S.meta }, '查一个英文词：原版语料怎么译 / 术语库怎么规定 / 我们以前怎么译。'),
          )
        }

        // ⑤ 回流
        else if (open && tab === 'learn' && learn) {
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
        }

        // ⑥ 版本
        else if (open && tab === 'versions') {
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
            ),
            verList.length
              ? h('div', { className: 'hd-scroll', style: S.list },
                  verList.map((v) => h('div', { key: v.stamp, className: 'hd-row', style: S.row },
                    h('div', { style: S.bar },
                      h('strong', null, String(v.stamp).slice(0, 19)),
                      h('span', { style: S.meta }, v.note || ''),
                      h('button', {
                        className: 'hd-btn',
                        style: verA === v.stamp ? S.btnOn : S.btn, type: 'button',
                        onClick: () => vsel(v.stamp),
                      }, '对比'),
                      h('button', {
                        className: 'hd-btn',
                        style: S.btnDanger, type: 'button',
                        onClick: () => ask(`回退到 ${v.stamp}？当前内容会先存一个恢复点。`,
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
                      style: diffMode === 'split' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('split'),
                    }, '并排'),
                    h('button', {
                      className: 'hd-btn',
                      style: diffMode === 'unified' ? S.btnOn : S.btn, type: 'button',
                      onClick: () => setDiffMode('unified'),
                    }, '统一'),
                    h('span', { style: S.meta }, `${verA} → ${verB}`),
                  ),
                  DiffView({ diff: verDiff, mode: diffMode, S }))
              : null,
          )
        }

        // ⑥½ 变更检测
        else if (open && tab === 'changes') {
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
        }

        // ⑦ 设置（+ 存储迁移）
        else if (open && tab === 'settings') {
          const setRow = (it: SettingItem): any => {
            /**
             * 把设置项与它的输入框**程序化关联**起来。
             *
             * 为什么需要：可见标签本来就有（左边 `code` 键名 + 右边中文说明），
             * 但**没有任何程序化关联** —— 实测 `aria-label` 0 处、`id` 0 处、
             * `htmlFor` 0 处。于是屏幕阅读器把 19 个控件都念成一样的「编辑框」，
             * 分不出是「自动批准阈值」还是「注入预算」。
             *
             * 做法：给控件 `id`，用 `<label htmlFor>` 指过去；
             * 说明文字用 `aria-describedby` 带上（读作「xxx，编辑框，当前……说明」）。
             *
             * 键名可能含 `.` 等字符，要净化成合法 id。
             */
            const inpId = 'hd-set-' + String(it.key).replace(/[^a-zA-Z0-9_-]/g, '_')
            const descId = inpId + '-desc'
            // 屏幕阅读器读到的名字：键名 + 说明（比单读「开」「关」有用得多）
            const ariaName = `${it.key}：${it.desc || ''}`.trim()

            const label = h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
              // 用 <label htmlFor> 关联（点键名也能聚焦到控件）
              h('label', { htmlFor: inpId, style: { display: 'inline-flex', alignItems: 'center', cursor: 'pointer' } },
                h('code', { style: S.mdCode }, it.key)),
              it.changed ? h('span', { style: S.pillMod }, '已改') : null,
              h('span', { id: descId, style: S.meta }, it.desc),
            )
            const ctl = ((): any => {
              if (it.type === 'bool') {
                return h('label', { style: S.check },
                  h('input', {
                    id: inpId, name: it.key,
                    type: 'checkbox',
                    checked: String(it.value) === 'true',
                    // 外层 label 的文本只有「开/关」，会被读成那个 —— 明确给个名字
                    'aria-label': ariaName,
                    'aria-describedby': descId,
                    onChange: (e: any) => void saveSetting(it.key, e.target.checked),
                  }),
                  h('span', { style: S.meta }, String(it.value) === 'true' ? '开' : '关'))
              }
              if (it.type === 'int') {
                return h('div', { style: S.bar },
                  h('input', {
                    id: inpId, name: it.key,
                    type: 'number', style: { ...S.input, minWidth: '90px', flex: '0 0 90px' },
                    'aria-label': ariaName,
                    'aria-describedby': descId,
                    defaultValue: it.value,
                    min: it.min, max: it.max,
                    onBlur: (e: any) => {
                      const v = Number(e.target.value)
                      if (Number.isFinite(v) && String(v) !== it.value) void saveSetting(it.key, v)
                    },
                  }),
                  h('span', { style: S.meta },
                    it.min !== undefined ? `范围 ${it.min}–${it.max}` : ''))
              }
              return h('input', {
                id: inpId, name: it.key,
                'aria-label': ariaName,
                'aria-describedby': descId,
                className: 'hd-field',
                style: S.input, defaultValue: it.value,
                placeholder: it.type === 'list' ? '逗号分隔' : '',
                onBlur: (e: any) => {
                  if (e.target.value !== it.value) void saveSetting(it.key, e.target.value)
                },
              })
            })()
            return h('div', { key: it.key, style: S.card },
              label, ctl,
              h('div', { style: S.bar },
                h('span', { style: S.meta }, '默认 ' + it.def),
                it.changed
                  ? h('button', {
                      className: 'hd-btn',
                      style: S.btn, type: 'button',
                      onClick: () => void resetSetting(it.key),
                    }, '恢复默认')
                  : null,
              ),
            )
          }

          const st = storage
          content = h('div', { key: 'se', style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: S.meta }, '设置（改完立即生效）'),
            ...settings.map(setRow),

            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '存储位置'),
              h('div', { style: S.meta },
                '派生态（索引/版本/备份/审核/任务）。知识正文永远在知识库根下，搬家不会动它。'),
            ),
            st
              ? h('div', { style: S.card },
                  h('div', null, '当前位置：' + String(st.storageRoot || '')),
                  h('div', { style: S.meta },
                    '来源 ' + String(st.source || '?') + ' · ' +
                    String(st.files ?? 0) + ' 文件 · ' +
                    (Number(st.bytes ?? 0) / 1024).toFixed(0) + ' KB'),
                  h('div', { style: S.meta },
                    st.counts ? ('知识 ' + st.counts.docs + ' / 候选 ' + st.counts.proposals +
                      ' / 指纹 ' + st.counts.findings) : ''),
                  // ── 逐项占用 ──────────────────────────────────────
                  // 总数字看不出「谁占得最多、能不能清」。实测 backups/ 一度占 63%，
                  // 而汇总只显示一个总数 —— 所以这里按项列出（大项在前）。
                  (st.breakdown && st.breakdown.length)
                    ? h('div', { style: { marginTop: '6px' } },
                        h('div', { style: S.meta }, '各项占用（大项在前）：'),
                        h('div', { className: 'hd-scroll', style: { ...S.list, maxHeight: '190px' } },
                          st.breakdown.map((b: any) => h('div', {
                            key: b.name, className: 'hd-row', style: S.row,
                          },
                            h('span', {
                              style: b.optional ? S.pill : S.pillMod,
                            }, b.optional ? '可清' : '保留'),
                            ' ',
                            h('strong', null, String(b.name)),
                            h('span', { style: S.meta },
                              `　${b.files} 文件　${(Number(b.bytes) / 1024).toFixed(1)} KB` +
                              (b.note ? `　${b.note}` : '')),
                          )),
                        ),
                      )
                    : null,
                  h('div', { style: S.bar },
                    h('input', {
                      className: 'hd-field',
                      'aria-label': '存储迁移的目标目录（绝对路径，且必须是空目录）',
                      id: 'hd-storage-target', name: 'storageTarget',
                      style: S.input, placeholder: '目标目录（绝对路径，且必须是空目录）',
                      value: storageTarget,
                      onChange: (e: any) => setStorageTarget(e.target.value),
                    }),
                    h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void preflightStorage() }, '预检'),
                  ),
                  storagePre
                    ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px' } },
                        ...(storagePre.checks || []).map((ck: any, i: number) =>
                          h('div', { key: i, style: ck.ok ? S.meta : S.err },
                            (ck.ok ? '✓ ' : '✗ ') + ck.name + (ck.detail ? '　' + ck.detail : ''))),
                        storagePre.ok
                          ? h('button', {
                              className: 'hd-btn',
                              style: S.btnDanger, type: 'button',
                              onClick: () => ask('迁移派生态到新目录？会先自动备份，校验通过才切指针。',
                                () => void doMigrate()),
                            }, `确认迁移（${storagePre.files} 文件 / ${(storagePre.bytes / 1024).toFixed(0)} KB）`)
                          : h('div', { style: S.err }, '预检未通过，不能迁移'),
                      )
                    : null,
                )
              : h('div', { style: S.meta }, '加载存储状态…'),

            // ── 多知识库 ──────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '多知识库'),
              h('div', { style: S.meta },
                '注册表在知识库根（hd-kbs.yml）。**只登记不复制** —— 每篇知识只有一份正文；' +
                '跨库检索是分别读、合并结果。'),
            ),
            kbs.length
              ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '3px' } },
                  kbs.map((k) => h('div', {
                    key: k.id,
                    style: { ...S.card, opacity: k.exists ? 1 : 0.55 },
                  },
                    h('div', { style: S.bar },
                      h('strong', null, k.name || k.id),
                      h('span', { style: S.pill }, k.scope === 'user' ? '可跨项目' : '本项目'),
                      k.isDefault ? h('span', { style: S.pillMod }, '默认') : null,
                      k.isCurrent ? h('span', { style: S.pill }, '当前库') : null,
                      !k.exists ? h('span', { style: S.pillDel }, '路径不存在') : null,
                      h('span', { style: S.meta }, `${k.docs} 篇`),
                    ),
                    h('div', { style: S.meta }, k.root),
                    h('div', { style: S.bar },
                      k.isDefault
                        ? null
                        : h('button', {
                            className: 'hd-btn',
                            style: S.btn, type: 'button',
                            onClick: () => void useKb(k.id),
                          }, '设为默认'),
                      k.isCurrent
                        ? null
                        : h('button', {
                            className: 'hd-btn',
                            style: S.btnDanger, type: 'button',
                            onClick: () => ask(`注销「${k.id}」？只是不再登记，文件一个都不删。`,
                              () => void removeKb(k.id)),
                          }, '注销'),
                    ),
                  )),
                )
              : kbLoaded
                ? h('div', { style: S.empty }, '还没有注册别的库。')
                : Skeleton(S, 2, '正在加载知识库列表'),
            h('div', { style: S.card },
              h('div', { style: S.meta }, '注册另一个库'),
              h('div', { style: S.bar },
                h('input', {
                  className: 'hd-field',
                  'aria-label': '新知识库的 id（英文小写，用于注册表键）',
                  id: 'hd-kb-id', name: 'kbId',
                  style: { ...S.input, flex: '0 1 90px' }, placeholder: 'id',
                  value: kbForm.id,
                  onChange: (e: any) => setKbForm({ ...kbForm, id: e.target.value }),
                }),
                h('input', {
                  className: 'hd-field',
                  'aria-label': '新知识库的根目录（绝对路径）',
                  id: 'hd-kb-root', name: 'kbRoot',
                  style: S.input, placeholder: '/绝对/路径/到/另一个/知识库',
                  value: kbForm.root,
                  onChange: (e: any) => setKbForm({ ...kbForm, root: e.target.value }),
                }),
                h('button', {
                  className: 'hd-btn',
                  style: S.btn, type: 'button', onClick: () => void addKb(),
                }, '注册'),
              ),
              h('div', { style: S.bar },
                h('input', {
                  id: 'hd-kb-name', name: 'kbName',
                  'aria-label': '新知识库的显示名（可选）',
                  className: 'hd-field',
                  style: { ...S.input, flex: '0 1 120px' }, placeholder: '显示名（可选）',
                  value: kbForm.name,
                  onChange: (e: any) => setKbForm({ ...kbForm, name: e.target.value }),
                }),
                h('label', { style: S.check },
                  h('input', {
                    id: 'hd-kb-scope', name: 'kbScope',
                    'aria-label': '可跨项目共享（注册为 user 作用域）',
                    type: 'checkbox',
                    checked: kbForm.scope === 'user',
                    onChange: (e: any) => setKbForm({
                      ...kbForm, scope: e.target.checked ? 'user' : 'project',
                    }),
                  }),
                  h('span', { style: S.meta }, '可跨项目共享'),
                ),
              ),
            ),
            (() => {
              if (!kbs.length) return null
              const others = kbs.filter((k) => !k.isCurrent && k.exists)
              if (!others.length) return null
              return h('div', { style: S.card },
                h('div', { style: S.meta }, '跨库检索（分别读、合并结果，结果带来源库）'),
                h('div', { style: S.bar },
                  h('input', {
                    className: 'hd-field',
                    'aria-label': '跨库检索的关键词（多词按 AND）',
                    id: 'hd-kb-query', name: 'kbQuery',
                    style: S.input, placeholder: '关键词（多词按 AND）',
                    value: kbQuery,
                    onChange: (e: any) => setKbQuery(e.target.value),
                    onKeyDown: (e: any) => { if (e.key === 'Enter') void searchKbs() },
                  }),
                  h('button', { className: 'hd-btn', style: S.btn, type: 'button', onClick: () => void searchKbs() }, '跨库搜'),
                ),
                kbHits.length
                  ? h('div', null,
                      h('div', { className: 'hd-scroll', style: S.list },
                        kbHits.slice(0, pageKbHits.shown).map((r: any, i: number) => h('div', {
                          key: i, className: 'hd-row', style: S.row,
                        },
                          h('span', { style: S.pill }, String(r.sourceKb ?? '?')),
                          ' ',
                          h('strong', null, String(r.title ?? '')),
                          h('div', { style: S.meta }, String(r.kind ?? '')),
                        ))),
                      pagerBar(S, pageKbHits))
                  : h('div', { style: S.meta }, '没有跨库结果。'),
              )
            })(),

            // ── 备份与恢复 ────────────────────────────────────────
            h('div', { style: { marginTop: '8px' } },
              h('strong', null, '备份与恢复'),
              h('div', { style: S.meta },
                '备份的是**派生态**（索引/审核/版本/任务）。恢复前会自动再备份一份当前状态，' +
                '恢复错了用那份再恢复即可。'),
            ),
            h('div', { style: S.bar },
              h('button', {
                className: 'hd-btn', style: S.btn, type: 'button',
                onClick: () => void loadBackups(),
              }, '刷新'),
              h('button', {
                className: 'hd-btn', style: S.btnOn, type: 'button',
                onClick: () => void createBackupNow(),
              }, '现在备份一份'),
            ),
            backups.length
              ? h('div', null,
                  h('div', { className: 'hd-scroll', style: S.list },
                    backups.slice(0, pageBackups.shown).map((b: any) => h('div', {
                      key: b.name, style: S.card,
                    },
                    h('div', { style: S.bar },
                      h('strong', null, String(b.name).replace('backup_', '')),
                      b.restorable
                        ? h('span', { style: S.pillAdd }, '可恢复')
                        : h('span', { style: S.pillDel }, '无数据库'),
                      h('span', { style: S.meta },
                        String(b.files) + ' 文件 / ' + (Number(b.bytes) / 1024).toFixed(0) + ' KB'),
                    ),
                    b.counts
                      ? h('div', { style: S.meta },
                          '知识 ' + b.counts.docs + ' / 候选 ' + b.counts.proposals +
                          ' / 指纹 ' + b.counts.findings)
                      : null,
                    b.note ? h('div', { style: S.meta }, String(b.note)) : null,
                    h('div', { style: S.bar },
                      h('button', {
                        className: 'hd-btn', style: S.btn, type: 'button',
                        onClick: () => void previewBackupByName(b.name),
                      }, '预览'),
                      b.restorable
                        ? h('button', {
                            className: 'hd-btn', style: S.btnDanger, type: 'button',
                            onClick: () => ask(
                              '恢复到「' + b.name + '」？\n\n会用这份备份覆盖当前索引/审核/版本；' +
                              '恢复前会先自动备份当前状态。',
                              () => void restoreBackupByName(b.name)),
                          }, '恢复')
                        : null,
                    ),
                  ))),
                  pagerBar(S, pageBackups))
              : h('div', { style: S.empty }, '还没有备份。点「现在备份一份」即可。'),
            backupPreview
              ? h('div', { style: S.card },
                  h('div', { style: S.bar },
                    h('strong', null, '预览：' + String(backupPreview.name)),
                    h('button', {
                      className: 'hd-btn', style: S.btn, type: 'button',
                      onClick: () => setBackupPreview(null),
                    }, '关闭'),
                  ),
                  h('div', { style: S.meta },
                    String(backupPreview.files) + ' 文件 / ' +
                    (Number(backupPreview.bytes) / 1024).toFixed(0) + ' KB'),
                  backupPreview.counts
                    ? h('div', { style: S.meta },
                        '恢复后将是：知识 ' + backupPreview.counts.docs +
                        ' / 候选 ' + backupPreview.counts.proposals +
                        ' / 指纹 ' + backupPreview.counts.findings)
                    : h('div', { style: S.err }, String(backupPreview.warning || '没有可恢复的数据库')),
                )
              : null,
          )
        }

        // ⑧ 导入导出
        else if (open && tab === 'transfer') {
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
                  onClick: () => ask('真的导入？导入的条目会进审核队列（草稿状态）。',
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
        }

        // ⑨ 统计（含任务）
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

        // ── 输出 ───────────────────────────────────────────────────
        // 整页模式用**三段式骨架**：页头固定 → 内容区 960px 居中滚动。
        // 之前所有东西塞在一个带边框的盒子里，长内容只能在盒子里滚，观感像弹窗而非页面。
        const css = h('style', { key: 'hd-css' }, PANEL_CSS)
        const inner = [errLine, confirmLine, content]
        // toast 挂在**根节点**（不在滚动容器里）：它是 `position: fixed`，
        // 放进 `pageScroll` 会随内容滚走。
        const toast = h(ToastHost, { key: 'hd-toast' })

        if (initialOpen) {
          return h('div', { style: S.page }, [
            css,
            h('div', { style: S.pageHead }, [head, tabs]),
            h('div', { className: 'hd-scroll', style: S.pageScroll },
              h('div', { style: S.pageContent }, inner)),
            toast,
          ])
        }

        // 紧凑模式：保持原来那个小盒子（这个槽位空间很小）
        return h('div', { style: S.wrap }, [css, head, tabs, ...inner, toast])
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
        renderMarkdown, renderInline, safeHref, DiffView, makePanel, TABS,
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
