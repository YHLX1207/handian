/**
 * HTTP 路由：给内嵌面板（client.js）取数据用。
 *
 * 为什么需要它
 * ------------
 * Client 插件跑在浏览器里，拿不到 Node 的 SQLite。它必须通过 HTTP 向宿主要数据。
 * KnowHub 也是这条路（`/knowhub/api/*`）。我们挂在 `/handian/api/*`。
 *
 * 桌面版可能没有 webServer 服务——那就**静默跳过**，不影响工具能力。
 * 面板会显示「宿主未注册路由」而不是假装有数据。
 */
import fs from 'node:fs'
import path from 'node:path'
import { isFrozen, resetRuntime, setFrozen,              } from './index.js'
import { allSlugs, getDoc, stats } from './store.js'
import { KIND_LABELS, KINDS } from './model.js'
import { search, snippet } from './search.js'
import { approve, autoApproveEligible, bulk, conflictView, counts, createProposal, getProposal, listProposals, logEntries, reject, resolveConflict, unreject } from './review.js'
import { renderText as renderDiff } from './diffview.js'
import { runScan } from './scan.js'
import { buildPrep, renderPrep } from './prep.js'
import { look, renderLook } from './look.js'
import { mine, appendToManual, rebuildTerms as learnRebuildTerms } from './learn.js'
import { incrementalStatus, runIncremental, resetIncremental } from './incremental.js'
import { listVersions, restore, structuredVersions } from './docvers.js'
// ⚠️ `stats` 必须改名：`store.ts` 也导出了 `stats` —— 同名会造成**重复绑定**，
// ESM 直接语法错，插件整个加载不起来（构建不做类型检查，所以要到运行时才炸）。
import { listTasks, beginTask, cancelTask, retryTask, stats as taskStats } from './tasks.js'
import {
  businessCounts,
  createBackup,
  listBackups,
  migrate,
  openIndependentDb,
  preflight,
  previewBackup,
  pruneBackups,
  restoreBackup,
  rollback,
  storageStatus,
  storageBreakdown,
} from './storage.js'
import { dshHome, resolvePaths } from './paths.js'
import {
  scanAll as modscanAll,
  scanFile as modscanFile,
  sourceDir as modscanSourceDir,
} from './modscan.js'
import {
  draftProfile as modDraftProfile,
  draftable as modDraftable,
  diffVersions as modDiffVersions,
  reviewUpgrade as modReviewUpgrade,
} from './moddraft.js'
import { renderRules, rulesTable } from './rules.js'

/**
 * `client-report.jsonl` 保留上限。
 *
 * 面板**每切一次标签页就写一行** —— 不设上限会无限涨
 * （实测 121 行 / 12.4 KB，只增不减）。超过就轮转，保留窗口远大于读取端（末 60 行）。
 *
 * ⚠️ 这个常量一度只在**使用处**出现、忘了定义 —— 构建不做类型检查所以过得去，
 * 运行时 `ReferenceError` 还被下面的 `catch` 静默吞掉，日志就再也不轮转了。
 */
const CLIENT_REPORT_MAX_LINES = 2000
import {
  listCalls as llmListCalls,
  renderUsage as llmRenderUsage,
  resetUsage as llmResetUsage,
  usageStats as llmUsageStats,
} from './llm.js'
import {
  describe as describeSettings,
  read as readSettings,
  reset as resetSettings,
  write as writeSettings,
} from './settings.js'
import { BUILD_MARKER } from './build-info.js'
import { exportAllJson, exportAllMd, exportDocMd, importDocs, importKnowledgeFiles } from './transfer.js'
import {
  peek as changePeek,
  reset as changeReset,
  snapshot as changeSnapshot,
  stats as changeStats,
} from './changes.js'
import {
  add as feedbackAdd,
  forDoc as feedbackFor,
  stats as feedbackStats,
} from './feedback.js'
import {
  add as kbsAdd,
  list as kbsList,
  remove as kbsRemove,
  searchMulti as kbsSearch,
  setDefault as kbsSetDefault,
  stats as kbsStats,
} from './kbs.js'
import {
  run as distillRun,
  runs as distillRuns,
  stats as distillStats,
} from './distill.js'

                            
                        
              
            
                                            
                                   
              
 

/** 全部 API。返回纯数据，由 webServer 负责序列化。 */
export function buildRoutes(rt               , ctx          )              {
  /**
   * 从设置里取 LLM 配置（路由侧用）。
   *
   * 与 `automode.llmFromSettings` 同一套键名；这里包一层是因为路由拿到的是
   * `readSettings(db)` 对象而不是 getter。**不重复实现判空逻辑**。
   */
  const llmFromSettingsRoute = (r         )                                                               => {
    try {
      const s = readSettings(r.db)
      const baseURL = String(s.distillBaseURL ?? '').trim()
      const model = String(s.distillModel ?? '').trim()
      const apiKeyEnv = String(s.distillApiKeyEnv ?? '').trim()
      if (!baseURL || !model) return null
      return { baseURL, model, apiKeyEnv }
    } catch {
      return null
    }
  }
  const q = (req                                    , k        )         =>
    String(req.query?.[k] ?? '')

  return [
    /**
     * 客户端自诊断（**我加这个是为了不再靠猜**）。
     *
     * 问题：客户端插件跑在浏览器里，它有没有激活、槽位注册成功没有，
     * 我在命令行完全看不到（浏览器控制台我读不到），只能反复让用户试。
     *
     * 做法：客户端每走到一步就往这里报一次，宿主记进文件。
     * 于是「面板为什么没出来」变成一条可读的记录：
     *   apply-start → register(settings.section, ok/err) → register(...) → 完成
     */
    {
      method: 'GET',
      path: '/handian/api/client-report',
      handler: (req) => {
        const r = rt()
        const stage = q(req, 'stage')
        const logFile = path.join(r.paths.derivedDir, 'client-report.jsonl')
        if (stage) {
          const row = {
            at: new Date().toISOString(),
            stage,
            // `id` 是客户端切换标签页时带上来的（`report('tab', {id: tab})`）。
            // 早先没记这个字段，结果只能看出「切过页」却不知道切到哪 —— 诊断时白丢信息。
            id: q(req, 'id'),
            slot: q(req, 'slot'),
            ok: q(req, 'ok'),
            error: q(req, 'error'),
            rev: q(req, 'rev'),
            ua: q(req, 'ua').slice(0, 120),
          }
          try {
            fs.mkdirSync(path.dirname(logFile), { recursive: true })
            fs.appendFileSync(logFile, JSON.stringify(row) + '\n', 'utf8')
            // 轮转：**每切一次标签页就写一行**，不设上限会无限涨
            // （实测 121 行 / 12.4 KB，且只增不减）。
            // 超过阈值就砍掉前面的，只留最后 PART_MAX 行。
            // 诊断只需要最近几十行 —— 保留窗口远大于读取端（末 60 行）。
            rotateJsonl(logFile, CLIENT_REPORT_MAX_LINES, 200)
          } catch { /* 记不上也不影响面板 */ }
        }
        let lines           = []
        try {
          if (fs.existsSync(logFile)) {
            lines = fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-60)
          }
        } catch { /* 读不到就是空 */ }
        return { ok: true, count: lines.length, entries: lines.map((l) => {
          try { return JSON.parse(l) } catch { return { raw: l } }
        }) }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/stats',
      handler: () => {
        const r = rt()
        return { ok: true, ...stats(r.db, r.paths), slugs: allSlugs(r.db).length }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/search',
      handler: (req) => {
        const r = rt()
        const query = q(req, 'q')
        const kind = q(req, 'kind')
        const status = q(req, 'status')
        const limit = Number(q(req, 'limit') || 30) || 30
        const hits = search(
          r.db, query,
          { ...(kind ? { kind } : {}), ...(status ? { status } : {}) },
          limit,
        )
        return {
          ok: true, query, total: hits.length,
          results: hits.map((h) => ({
            slug: h.doc.slug, title: h.doc.title, kind: h.doc.kind,
            status: h.doc.status, confidence: h.doc.confidence,
            updatedAt: h.doc.updatedAt, snippet: snippet(h.doc, query),
          })),
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/doc',
      handler: (req) => {
        const r = rt()
        const doc = getDoc(r.db, q(req, 'slug'))
        return doc ? { ok: true, document: doc } : { ok: false, error: '没有这篇知识' }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/list',
      /**
       * 列出知识。
       *
       * `group=1` 时**按 kind 分组返回**（每组带全部条目）—— 面板的「分类浏览」
       * 靠它一次拿全，不必为每个分类各发一次请求。
       * 不给 kind 时不走检索（`search('')` 会按权重排序而非按分类），
       * 这样列表顺序稳定、可读。
       */
      handler: (req) => {
        const r = rt()
        const kind = q(req, 'kind')
        const status = q(req, 'status')
        const group = q(req, 'group') === '1'
        const limit = Number(q(req, 'limit') || 300) || 300

        // 直接查表（不经过 search）—— 空查询走检索会按权重乱序
        const where           = []
        const params                         = []
        if (kind) { where.push('kind = ?'); params.push(kind) }
        if (status) { where.push('status = ?'); params.push(status) }
        const sql =
          `SELECT slug, title, kind, status, confidence, updated_at FROM docs` +
          (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
          ` ORDER BY kind, title LIMIT ?`
        let rows                                 = []
        try {
          rows = r.db.prepare(sql).all(...params, limit)                                  
        } catch {
          // 表结构异常时退回检索路径（至少不空手）
          rows = search(r.db, '', { ...(kind ? { kind } : {}), ...(status ? { status } : {}) }, limit)
            .map((h) => ({
              slug: h.doc.slug, title: h.doc.title, kind: h.doc.kind,
              status: h.doc.status, confidence: h.doc.confidence,
              updated_at: h.doc.updatedAt,
            }))
        }
        const documents = rows.map((x) => ({
          slug: String(x.slug),
          title: String(x.title),
          kind: String(x.kind),
          status: String(x.status),
          confidence: String(x.confidence ?? ''),
          updatedAt: String(x.updated_at ?? ''),
        }))

        if (!group) {
          return { ok: true, total: documents.length, documents }
        }
        // 按 kind 分组（**保持 KINDS 的固定顺序**，空分类也返回，便于显示「0 篇」）
        const byKind                                   = {}
        for (const k of KINDS) byKind[k] = []
        for (const d of documents) {
          if (!byKind[d.kind]) byKind[d.kind] = []
          byKind[d.kind] .push(d)
        }
        return {
          ok: true,
          total: documents.length,
          groups: KINDS.map((k) => ({
            kind: k,
            label: KIND_LABELS[k] ?? k,
            count: byKind[k] .length,
            documents: byKind[k] ,
          })),
          other: Object.entries(byKind)
            .filter(([k]) => !(KINDS                     ).includes(k))
            .map(([k, v]) => ({ kind: k, label: k, count: v.length, documents: v })),
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/review',
      handler: (req) => {
        const r = rt()
        const status = q(req, 'status') || 'pending'
        return {
          ok: true,
          counts: counts(r.db),
          proposals: listProposals(r.db, status, Number(q(req, 'limit') || 50) || 50),
          log: logEntries(r.db, 20),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/review',
      /**
       * 批准 / 拒绝（单条或批量）。**面板的操作入口**。
       *
       * 之前只有 GET（能看不能改），面板因此只是阅读器。
       * 这里按动作分派，并把「为什么失败」原样带回 ——
       * 冲突、基线已变、状态不对，都是正常业务结果，不该一律 500。
       */
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? '')
        const note = body?.note ? String(body.note) : undefined
        const ids = Array.isArray(body?.ids)
          ? (body.ids             ).map(String).filter(Boolean)
          : (body?.id ? [String(body.id)] : [])

        // 「需要 id」的检查放在各分支里做 —— `propose` 走的是 slug，不需要 id。
        // （早先放在最外层，导致面板编辑的提交被「需要 id 或 ids」挡掉。）
        try {
          if (act === 'propose') {
            /**
             * **面板的候选提交入口**。
             *
             * 面板改完正文不该直接写库 —— 那会绕过审核（S1）。
             *
             * 两种模式：
             *   · 默认（给了 `slug`）→ 转成 `update` 候选
             *   · **`create: true`** → 建一条**全新的** `create` 候选
             *     （面板早先只能改已有文档，**没法新建一篇知识** ——
             *      `hd_propose` 工具能做，但面板没有对应入口）
             */
            const raw = (body?.payload ?? {})                           
            if (typeof raw.body !== 'string' || !raw.body.trim()) {
              return { ok: false, error: 'propose 需要 payload.body（不能为空）' }
            }
            if (body?.create === true) {
              // 新建：P6 要求必须有来源，否则不进库
              const srcs = Array.isArray(raw.sources) ? (raw.sources             ) : []
              if (!srcs.length) {
                return {
                  ok: false,
                  error: '新建知识必须给 payload.sources（P6：没有来源的知识不进库）',
                  code: 'SOURCES_REQUIRED',
                }
              }
              if (!raw.title || !String(raw.title).trim()) {
                return { ok: false, error: '新建知识需要 payload.title' }
              }
              const np = createProposal(r.db, 'create', {
                title: String(raw.title),
                body: String(raw.body),
                ...(raw.kind ? { kind: String(raw.kind) } : {}),
                sources: srcs,
              }         , {
                origin: 'panel',
                reason: note ?? '面板新建',
                actor: 'web',
              })
              return { ok: true, proposal: np, created: true, counts: counts(r.db) }
            }
            const slug = String(body?.slug ?? body?.targetSlug ?? '')
            if (!slug) return { ok: false, error: 'propose 需要 slug（或加 create: true 新建）' }
            const p = createProposal(
              r.db, 'update',
              {
                ...(raw.title ? { title: String(raw.title) } : {}),
                body: String(raw.body),
                ...(raw.kind ? { kind: String(raw.kind) } : {}),
                /**
                 * status 必须透传：`approve()` 里是
                 * `if (payload.status) doc.status = payload.status`，
                 * 早先这里只带 title/body/kind → **经面板/API 提交的 update
                 * 永远改不了知识状态**，候选显示 approved 但文档还是 draft。
                 * 2026-10-28 补。
                 */
                ...(raw.status ? { status: String(raw.status) } : {}),
                /**
                 * `sources` 也必须透传（2026-10-30 修）。
                 *
                 * 与上面 status 同一类漏洞：入口只挑 title/body/kind/status 装进候选，
                 * `sources` 在这里就被丢掉了 —— 面板/API 提交 update 时，
                 * 证据链**根本没进过候选**，`approve()` 那边改多少行都没用。
                 *
                 * 实测：想给「BUG（已修复）」那条换 sources，连提三次，
                 * payload 里始终只有 title/body，磁盘一字未变。
                 * 只补 `approve()` 不够，入口这层才是第一道闸。
                 */
                ...(Array.isArray(raw.sources) ? { sources: raw.sources          } : {}),
              },
              {
                targetSlug: slug,
                origin: 'panel',
                reason: note ?? '面板编辑',
                actor: 'web',
              },
            )
            return { ok: true, proposal: p, counts: counts(r.db) }
          }

          if (!ids.length) return { ok: false, error: '需要 id 或 ids' }

          if (act === 'approve' || act === 'reject') {
            // 多条走 bulk（带上限，防手滑全选）
            if (ids.length > 1) {
              const out = bulk(r.db, r.paths, ids, act, { ...(note ? { note } : {}), actor: 'web' })
              return { ok: true, ...out, counts: counts(r.db) }
            }
            const id = ids[0] 
            if (act === 'approve') {
              const p = approve(r.db, r.paths, id, { ...(note ? { note } : {}), actor: 'web' })
              return { ok: true, proposal: p, counts: counts(r.db) }
            }
            const p = reject(r.db, id, note, 'web')
            return { ok: true, proposal: p, counts: counts(r.db) }
          }
          if (act === 'auto') {
            // 按当前设置判断是否够格（够格才批，不够格说明原因）
            const id = ids[0] 
            const [eligible, why] = autoApproveEligible(r.db, id)
            if (!eligible) return { ok: false, error: why, counts: counts(r.db) }
            const p = approve(r.db, r.paths, id, { note: '自动批准', actor: 'auto' })
            return { ok: true, proposal: p, auto: true, counts: counts(r.db) }
          }
          /**
           * 撤销拒绝：把 `rejected` / `conflict` 退回 `pending`。
           *
           * 补的是**误点「拒绝」后没有任何救法**（实测：`approve()` 拒绝非
           * `pending` 状态，也没有别的导出函数能回退）。支持批量，
           * 但**不走上限**（撤销是「少做了一次决定」，不是「多做一次」）。
           */
          if (act === 'unreject') {
            const out = { done: []            , failed: []                                       }
            for (const id of ids) {
              try {
                unreject(r.db, id, note ?? '', 'web')
                out.done.push(id)
              } catch (e) {
                out.failed.push({ id, why: (e         ).message })
              }
            }
            return { ok: true, ...out, counts: counts(r.db) }
          }
          return { ok: false, error: `未知动作：${act}（approve / reject / unreject / auto / propose）` }
        } catch (e) {
          return {
            ok: false,
            error: (e         ).message,
            code: (e                     ).code ?? 'REVIEW_FAILED',
            counts: counts(r.db),
          }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/review/one',
      handler: (req) => {
        const r = rt()
        const p = getProposal(r.db, q(req, 'id'))
        return p ? { ok: true, proposal: p } : { ok: false, error: '没有该候选' }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/review/diff',
      /**
       * 候选的结构化差异（**面板画绿增红删 + 词元高亮 + 并排**靠它）。
       *
       * 对冲突候选尤其重要：系统刻意不覆盖（S1），
       * 那「两个版本差在哪」必须能并排看到，否则人工合并无从谈起。
       */
      handler: (req) => {
        const r = rt()
        const id = q(req, 'id')
        if (!id) return { ok: false, error: '需要 id' }
        const mode = q(req, 'mode')
        // `context` 控制折叠：合并视图传很大的值 → 不折叠 → 能按 hunks 拼回全文
        const ctxRaw = Number(q(req, 'context'))
        const context = Number.isFinite(ctxRaw) && ctxRaw >= 0 ? Math.trunc(ctxRaw) : 3
        try {
          const v = conflictView(r.db, id, context)
          if (mode === 'text') {
            const d = v.diff                        
            return {
              ok: true,
              text: renderDiff(
                (v.current                    ).body,
                (v.proposed                    ).body,
                (v.current                      ).title ?? '当前',
                '候选',
              ),
              diff: d,
            }
          }
          return { ok: true, ...v }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'REVIEW_ERROR' }
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/review/merge',
      handler: (_req, body) => {
        const r = rt()
        const id = String(body?.id ?? '')
        if (!id) return { ok: false, error: '需要 id' }
        try {
          // mode: keep_current / use_proposed / merge（缺省但有 body 时按 merge）
          const mode = body?.mode ? String(body.mode) : undefined
          const out = resolveConflict(r.db, r.paths, id, {
            ...(mode ? { mode: mode                                              } : {}),
            ...(body?.body !== undefined ? { body: body.body } : {}),
            note: String(body?.note ?? '面板冲突处理'),
            actor: 'web',
            ...(body?.title ? { title: String(body.title) } : {}),
          })
          return { ok: true, ...out, counts: counts(r.db) }
        } catch (e) {
          return {
            ok: false,
            error: (e         ).message,
            code: (e                     ).code ?? 'REVIEW_CONFLICT',
          }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/versions',
      handler: (req) => {
        const r = rt()
        const slug = q(req, 'slug')
        const a = q(req, 'a')
        // 给了 a 就直接回结构化差异，省一次往返
        if (slug && a) {
          try {
            return {
              ok: true,
              versions: listVersions(r.db, slug, 50),
              diff: structuredVersions(r.db, slug, a, q(req, 'b') || '@now'),
            }
          } catch (e) {
            return { ok: false, error: (e         ).message }
          }
        }
        return { ok: true, versions: listVersions(r.db, slug, 50) }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/versions',
      /**
       * 回退到某个版本。
       *
       * **回退也是追加**：先存恢复点，再把旧内容作为新版本写入 ——
       * 历史一条都不删。面板据此可以「后悔再回退」。
       */
      handler: (_req, body) => {
        const r = rt()
        const slug = String(body?.slug ?? '')
        const stamp = String(body?.stamp ?? '')
        if (!slug || !stamp) return { ok: false, error: '需要 slug 与 stamp' }
        try {
          const out = restore(r.db, r.paths, slug, stamp)
          return {
            ok: true,
            ...out,
            versions: listVersions(r.db, slug, 50),
            note: '回退已记录为新版本（历史未删除）',
          }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'VERSION_RESTORE_FAILED' }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/scan',
      handler: () => {
        const r = rt()
        const s = runScan(r.paths)
        return {
          ok: true,
          at: s.at, elapsedMs: s.elapsedMs, entries: s.entries, files: s.files,
          findings: s.findings.map((f) => ({
            check: f.check, severity: f.severity, title: f.title,
            /**
             * `detail` 也要带上（2026-10-31 修）：它是「这条发现意味着什么、
             * 该怎么处理」的说明，早先被丢掉 → 面板只剩一个标题。
             */
            detail: f.detail,
            count: f.count, items: f.items.slice(0, 12),
            /** 该发现的总条目数（面板据此提示「另有 N 条未列出」） */
            total: f.items.length,
          })),
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/prep',
      handler: (req) => {
        const r = rt()
        try {
          const pack = buildPrep(r.paths, q(req, 'file'))
          return { ok: true, pack, text: renderPrep(pack) }
        } catch (e) {
          return { ok: false, error: (e         ).message }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/look',
      handler: (req) => {
        const r = rt()
        const res = look(r.paths, q(req, 'text'))
        return { ok: true, ...res, text: renderLook(res) }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/learn',
      handler: (req) => {
        const r = rt()
        const rows = mine(r.paths, { minCount: Number(q(req, 'minCount') || 3) || 3 })
        // 顺带告诉面板「这些候选里有多少还没入库、能不能一键写」，
        // 免得用户点「入库」才发现全被跳过。
        let write                                 = null
        try {
          write = appendToManual(r.paths, rows, { dryRun: true })                                      
        } catch (e) {
          write = { error: (e         ).message }
        }
        /**
         * `candidates` 有上限（100），但**必须把上限本身告诉面板**。
         *
         * ⚠️ 2026-10-31 修：早先只回 `total`（未截断的真实条数）与 `candidates`
         * （截到 100），面板拿 `candidates.length` 做分页总量 → 分页条显示
         * 「显示 40 / 100」，而页头写「回流候选 148 个」。那 48 条**既看不到
         * 也没有提示**（「全部展开」也到不了）。现在回 `returned` 与 `truncated`。
         */
        const LIMIT = 100
        return {
          ok: true,
          total: rows.length,
          candidates: rows.slice(0, LIMIT),
          returned: Math.min(rows.length, LIMIT),
          truncated: rows.length > LIMIT,
          write,
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/learn',
      /**
       * 把回流候选**真的写进** `20_术语库/terms_manual.csv`。
       *
       * 这是补上「挖出候选 → 入库」的断链：早先 `appendToManual()` 存在却
       * 0 处调用，用户只能手工复制粘贴 CSV。
       *
       * 安全：`appendToManual` 已跳过已存在的 en；写入时**保留原文件的
       * BOM 状态与 CRLF 行尾**（早前会凭空加 BOM + 把全文改成 LF）。
       */
      handler: (_req, body) => {
        const r = rt()
        let rows = mine(r.paths, { minCount: Number(body?.minCount ?? 3) || 3 })
        /**
         * 按条选择（2026-10-29 加）：`pick` 给出要入库的 en 列表；
         * 不给则维持旧行为（全量入库）。匹配忽略大小写与首尾空格。
         */
        const pick = Array.isArray(body?.pick)
          ? (body.pick             ).map((x) => String(x).trim().toLowerCase()).filter(Boolean)
          : []
        if (pick.length) {
          const want = new Set(pick)
          rows = rows.filter((x) => want.has(x.en.trim().toLowerCase()))
        }
        try {
          const out = appendToManual(r.paths, rows, {
            dryRun: false,
            domain: typeof body?.domain === 'string' ? body.domain : undefined,
          })
          /**
           * 入库成功后**自动重建 terms.csv**（2026-10-29 用户裁定走 B 方案）。
           * 否则 R11 仍用旧术语表，得手工跑 build.py —— 这一步极易被忘。
           * 重建失败不推翻入库结果，只把原因带回去。
           */
          const rebuild = (out.added ?? 0) > 0
            ? learnRebuildTerms(r.paths)
            : { ok: true, out: '无新增，跳过重建' }
          return { ok: true, ...out, total: rows.length, picked: pick.length, rebuild }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'LEARN_APPLY_FAILED' }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/incremental',
      handler: () => {
        const r = rt()
        return { ok: true, status: incrementalStatus(r.db) }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/incremental',
      handler: (_req, body) => {
        const r = rt()
        // `reset: true` → 清空增量指纹（下次把所有问题当新的）。
        // 早先只有工具侧认这个参数、而且工具也没实现；现在工具与面板都接上。
        if (body?.reset === true) {
          const before = incrementalStatus(r.db)
          resetIncremental(r.db)
          return {
            ok: true, reset: true,
            note: '增量指纹已清空 —— 下次体检会把所有问题当新的报一遍',
            before, status: incrementalStatus(r.db),
          }
        }
        const dryRun = body?.dryRun !== false
        const maxNew = Number(body?.maxNew ?? 10) || 10
        const out = runIncremental(r.db, r.paths, { dryRun, maxNew })
        /*
         * **把 dryRun 回吐出来**。
         *
         * 早先响应里没有这个字段（实测 `dryRun: undefined`）—— 行为是对的
         * （默认预演、不建候选），但调用方（面板 / agent）无法确认
         * 「我刚才跑的是预演还是真跑」。做了什么，要说得出来。
         */
        return {
          ok: true,
          ...out,
          dryRun,
          maxNew,
          note: dryRun
            ? '预演：只算不建候选。确认后带 dryRun: false 才真跑。'
            : '已真跑：新发现的问题已写入审核队列。',
          status: incrementalStatus(r.db),
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/tasks',
      handler: (req) => {
        const r = rt()
        return {
          ok: true,
          tasks: listTasks(r.db, Number(q(req, 'limit') || 20) || 20),
          // 按状态计数（面板要显示「运行中 N / 失败 N」）
          stats: taskStats(r.db),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/tasks',
      /**
       * 任务控制：**取消**与**重试**。
       *
       * 为什么必须在这层做：长任务（提炼/起草/批量翻译）跑在后台，
       * 用户唯一的干预手段就是这两个动作。没有它们，任务只能等它自己跑完
       * 或杀进程 —— 而杀进程会留下一个 `running` 的假任务。
       *
       * `cancel` 只**置标记**（`status='cancelled'`），由执行体自己查
       * `isCancelled()` 后尽快 return —— 不强杀，以免留下写了一半的状态。
       */
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? '')
        const id = String(body?.id ?? '')
        if (!id) return { ok: false, error: '需要 id' }
        if (act === 'cancel') {
          const done = cancelTask(r.db, id)
          return {
            ok: true, cancelled: done,
            note: done ? '已置取消标记；执行体会尽快停下' : '该任务不在可取消状态（可能已完成）',
            stats: taskStats(r.db),
          }
        }
        if (act === 'retry') {
          try {
            // 重试**另起新任务**并记谱系（`retry_of` / `attempt`），不覆盖历史
            const next = retryTask(r.db, id)
            return { ok: true, taskId: next.id, attempt: next.attempt, stats: taskStats(r.db) }
          } catch (e) {
            return { ok: false, error: (e         ).message, code: 'RETRY_FAILED' }
          }
        }
        return { ok: false, error: `未知动作：${act}（cancel / retry）` }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/settings',
      handler: () => {
        const r = rt()
        return {
          ok: true,
          /** 每项设置及其元数据（类型、默认、范围、是否被改过） */
          items: describeSettings(r.db),
          /** 已解析成正确类型的值，面板可直接用 */
          effective: readSettings(r.db),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/settings',
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? 'set')
        try {
          if (act === 'reset') {
            const n = resetSettings(r.db, Array.isArray(body?.keys) ? (body.keys            ) : [])
            return { ok: true, reset: n, effective: readSettings(r.db) }
          }
          const patch = (body?.values ?? body)                           
          const written = writeSettings(r.db, patch)
          return { ok: true, written, effective: readSettings(r.db) }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'SETTINGS_INVALID' }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/export',
      handler: (req) => {
        const r = rt()
        const fmt = q(req, 'format') === 'json' ? 'json' : 'markdown'
        const slug = q(req, 'slug')
        if (slug) {
          try {
            return { ok: true, slug, format: 'markdown', text: exportDocMd(r.db, slug) }
          } catch (e) {
            return { ok: false, error: (e         ).message }
          }
        }
        if (fmt === 'json') {
          const out = exportAllJson(r.db)
          return { ok: true, format: 'json', count: out.count, data: out.data }
        }
        const out = exportAllMd(r.db)
        return { ok: true, format: 'markdown', count: out.count, text: out.text }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/import',
      handler: (_req, body) => {
        const r = rt()
        /**
         * `mode: "files"` —— **按磁盘上的 `.md` 重建索引**（当新知识导入、走审核、落草稿）。
         *
         * 与默认的「粘贴文本导入」是**两件不同的事**，之前只有工具函数
         * `importKnowledgeFiles()` 却**从没接线**（0 处调用）：
         *   · `syncFromDisk` 是**就地更新索引**（纯索引操作，不进审核）
         *   · 这个把磁盘文件**当新知识导入**（走审核、落草稿）
         * 用途不同，别混 —— 典型场景是「`.md` 被手工改坏了，想按文件重建」。
         */
        if (String(body?.mode ?? '') === 'files') {
          try {
            const out = importKnowledgeFiles(r.db, r.paths, body?.dryRun !== false)
            return {
              ok: true,
              mode: 'files',
              ...out,
              note: body?.dryRun !== false
                ? '预演：只报会导入哪些，不落库。确认后带 dryRun: false。'
                : '已按磁盘文件导入（落草稿，走审核队列）。',
            }
          } catch (e) {
            return { ok: false, error: (e         ).message, code: 'IMPORT_FILES_FAILED' }
          }
        }
        const text = String(body?.text ?? '')
        if (!text.trim()) return { ok: false, error: '没有可导入的内容（或加 mode: "files" 按磁盘重建）' }
        try {
          const out = importDocs(r.db, r.paths, text, {
            into: body?.into ? String(body.into) : undefined,
            statusAsIs: body?.statusAsIs === true,
            dryRun: body?.dryRun === true,
            force: body?.force === true,
          })
          return { ok: true, ...out }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'IMPORT_FAILED' }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/changes',
      /**
       * 译文文件的变更检测（内容哈希判据，git 可选加成）。
       *
       * `snapshot=1` 会**记录新基线**；默认只 `peek`（无副作用）——
       * 面板刷新不该改变「上次检查点」。
       */
      handler: (req) => {
        const r = rt()
        const d = q(req, 'snapshot') === '1'
          ? changeSnapshot(r.paths)
          : changePeek(r.paths)
        return { ok: true, ...d, stats: changeStats(r.paths) }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/changes',
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? 'snapshot')
        if (act === 'reset') return { ok: true, ...changeReset(r.paths) }
        return { ok: true, ...changeSnapshot(r.paths) }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/feedback',
      handler: (req) => {
        const r = rt()
        const slug = q(req, 'slug')
        return {
          ok: true,
          stats: feedbackStats(r.db),
          ...(slug ? { forDoc: feedbackFor(r.db, slug) } : {}),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/feedback',
      handler: (_req, body) => {
        const r = rt()
        const slug = String(body?.slug ?? '')
        if (!slug) return { ok: false, error: '需要 slug' }
        const out = feedbackAdd(r.db, slug, body?.helpful !== false, String(body?.note ?? ''))
        return { ok: true, ...out, stats: feedbackStats(r.db) }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/kbs',
      handler: (req) => {
        const r = rt()
        const query = q(req, 'q')
        const base = { ok: true, kbs: kbsList(r.paths), stats: kbsStats(r.paths, r.db) }
        if (!query) return base
        const ids = q(req, 'kb').split(',').map((x) => x.trim()).filter(Boolean)
        return {
          ...base,
          query,
          crossKb: true,
          results: kbsSearch(r.paths, r.db, query, {
            ...(ids.length ? { kbIds: ids } : {}),
            limit: Number(q(req, 'limit') || 30) || 30,
          }),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/kbs',
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? '')
        try {
          if (act === 'add') {
            const added = kbsAdd(r.paths, String(body?.id ?? ''), String(body?.root ?? ''), {
              name: body?.name ? String(body.name) : undefined,
              scope: body?.scope ? (String(body.scope)                      ) : undefined,
            })
            return { ok: true, added, kbs: kbsList(r.paths) }
          }
          if (act === 'remove') {
            return { ok: true, ...kbsRemove(r.paths, String(body?.id ?? '')), kbs: kbsList(r.paths) }
          }
          if (act === 'use') {
            return { ok: true, ...kbsSetDefault(r.paths, String(body?.id ?? '')), kbs: kbsList(r.paths) }
          }
          return { ok: false, error: `未知动作：${act}（add / remove / use）` }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'KBS_INVALID' }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/distill',
      handler: () => {
        const r = rt()
        return { ok: true, stats: distillStats(r.paths, r.db), runs: distillRuns(r.paths, 20) }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/distill',
      handler: (_req, body) => {
        const r = rt()
        const text = String(body?.text ?? '')
        if (!text.trim()) return { ok: false, error: '没有可提炼的文本' }
        // 结束同步等待以免面板卡住；结果写进 runs，用 GET 取。
        // 失败也**只记一笔**（S12），不让它影响调用方。
        if (body?.wait === true) return { ok: false, error: '请勿同步等待；用 GET /api/distill 看结果' }
        // ⚠️ 走**任务系统**：提炼要调模型（单次可能十几秒，多模型轮询更久），
        //    以前是「发射后不管」——面板看不到进度、没法取消、崩了不知道断在哪。
        //    现在立刻返回 taskId，进度去 GET /handian/api/tasks 查。
        const tk = beginTask(r.db, 'distill', {
          source: String(body?.source ?? 'panel'),
          chars: text.length,
          dryRun: body?.dryRun === true,
        })
        void (async () => {
          try {
            tk.log(`开始提炼（${text.length} 字符）`, 5)
            const out = await distillRun(r.db, r.paths, text, {
              source: String(body?.source ?? 'panel'),
              dryRun: body?.dryRun === true,
              actor: 'web',
            })
            if (tk.cancelled()) return
            tk.log('提炼完成', 100)
            tk.finish(out)
          } catch (e) {
            tk.fail(String((e         ).message))
            try {
              const f = path.join(r.paths.derivedDir, 'distill', 'last-error.txt')
              fs.mkdirSync(path.dirname(f), { recursive: true })
              fs.writeFileSync(f, String((e         ).message), 'utf8')
            } catch { /* 记不上就算了 */ }
          }
        })()
        return {
          ok: true, started: true, taskId: tk.id,
          note: '提炼已开始；进度与结果看 GET /handian/api/tasks',
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/backups',
      handler: (req) => {
        const r = rt()
        const name = q(req, 'name')
        // 给了 name 就是预览（只读，不写任何东西）
        if (name) {
          try {
            return { ok: true, preview: previewBackup(r.paths, name) }
          } catch (e) {
            return { ok: false, error: (e         ).message, code: (e                     ).code ?? 'BACKUP_ERROR' }
          }
        }
        return { ok: true, backups: listBackups(r.paths) }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/backups',
      /**
       * 建备份 / 恢复备份。
       *
       * 恢复会**替换数据库文件**，必须关连接；所以成功后要 `resetRuntime()`，
       * 让下一次 `rt()` 重新打开库。否则后续所有接口都会拿到失效句柄。
       */
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? 'create')
        try {
          if (act === 'create') {
            const out = createBackup(r.paths, String(body?.note ?? '手动备份'))
            return { ok: true, created: out, backups: listBackups(r.paths) }
          }
          if (act === 'restore') {
            const name = String(body?.name ?? '')
            if (!name) return { ok: false, error: '需要 name' }
            /**
             * ⚠️ `resetRuntime()` 必须放在 **`finally`** 里（2026-10-31 修）。
             *
             * `restoreBackup()` 无论成败都会 `closeDb()` 再 `openDb()`，
             * 于是调用方手里的 `_runtime.db` 永久失效。而这里早先只在**成功路径**
             * 重置运行时 —— 一旦它抛错（计数不符 / 复制失败），`_runtime` 留着旧句柄，
             * 之后每个接口与 `hd_*` 调用都拿到 `database is not open`，只能重载插件。
             * 实测：恢复成功返回后原句柄即报 `database is not open`。
             *
             * 恢复是「覆盖写」，出了错也必须让运行时重新解析，不能把它留在半死状态。
             */
            try {
              const out = restoreBackup(r.paths, name)
              return { ok: true, ...out, backups: listBackups(resolvePaths(r.config)) }
            } finally {
              resetRuntime()
            }
          }
          if (act === 'prune') {
            // 只留最新 N 份（默认 5）。恢复会不断新增安全备份，不清会无限涨。
            const keep = Math.max(1, Math.trunc(Number(body?.keep ?? 5) || 5))
            const out = pruneBackups(r.paths, keep)
            return { ok: true, ...out, backups: listBackups(r.paths) }
          }
          return { ok: false, error: `未知动作：${act}（create / restore / prune）` }
        } catch (e) {
          return {
            ok: false,
            error: (e         ).message,
            code: (e                     ).code ?? 'BACKUP_ERROR',
          }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/modscan',
      handler: (req) => {
        const r = rt()
        const file = q(req, 'file')
        if (file) {
          const full = path.isAbsolute(file) ? file : path.join(modscanSourceDir(r.paths), file)
          const one = modscanFile(full)
          return {
            ok: true,
            file: path.basename(full),
            totals: one.totals,
            mods: one.mods.slice(0, 20),
            crossDomain: one.crossDomain.slice(0, Number(q(req, 'limit') || 30) || 30),
            sameEnDiffZh: one.sameEnDiffZh.slice(0, Number(q(req, 'limit') || 30) || 30),
            errors: one.errors,
          }
        }
        const all = modscanAll(r.paths)
        return {
          ok: true,
          files: all.files,
          totals: all.totals,
          byFile: all.byFile,
          crossDomain: all.crossDomain.slice(0, Number(q(req, 'limit') || 30) || 30),
          sameEnDiffZh: all.sameEnDiffZh.slice(0, Number(q(req, 'limit') || 30) || 30),
          errors: all.errors,
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/moddraft',
      handler: (req) => {
        const r = rt()
        const act = q(req, 'action') || 'list'
        if (act === 'list') {
          return { ok: true, files: modDraftable(r.paths) }
        }
        // 「哪些 key 变了」是纯事实，不需要模型
        if (act === 'diff') {
          const a = q(req, 'old')
          const b = q(req, 'new')
          if (!a || !b) return { ok: false, error: 'diff 需要 old 与 new' }
          const rd = (f        )         => {
            const dir = modscanSourceDir(r.paths)
            return path.isAbsolute(f) ? f : path.join(dir, f)
          }
          try {
            return { ok: true, ...modDiffVersions(rd(a), rd(b)) }
          } catch (e) {
            return { ok: false, error: (e         ).message }
          }
        }
        return { ok: false, error: `未知 action：${act}（list / diff）` }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/moddraft',
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? 'draft')
        try {
          if (act === 'draft') {
            const file = String(body?.file ?? '')
            if (!file) return { ok: false, error: '需要 file' }
            // 起草/复核都要调模型（十几秒到几十秒），**走任务系统**：
            // 立刻返回 taskId，进度与结果去 GET /handian/api/tasks 查。
            // 以前是「发射后不管」—— 面板看不到进度、没法取消、崩了不知断在哪。
            const tk = beginTask(r.db, 'moddraft-draft', {
              file, dryRun: body?.dryRun === true,
            })
            void (async () => {
              try {
                tk.log(`开始起草：${file}`, 5)
                const out = await modDraftProfile(r.db, r.paths, file, {
                  dryRun: body?.dryRun === true,
                  force: body?.force === true,
                  actor: 'web',
                })
                if (tk.cancelled()) return
                tk.log(out.proposal ? `已产出候选 ${out.proposal}` : '未产出候选', 100)
                tk.finish(out)
              } catch (e) {
                tk.fail(String((e         ).message))
              }
            })()
            return {
              ok: true, started: true, taskId: tk.id,
              note: '起草已开始；进度看 GET /handian/api/tasks（dryRun 时不调模型）',
            }
          }
          if (act === 'recheck') {
            const oldF = String(body?.old ?? '')
            const newF = String(body?.new ?? '')
            if (!oldF || !newF) return { ok: false, error: 'recheck 需要 old 与 new' }
            const tk = beginTask(r.db, 'moddraft-recheck', {
              old: oldF, new: newF, dryRun: body?.dryRun === true,
            })
            void (async () => {
              try {
                tk.log(`开始复核：${oldF} → ${newF}`, 5)
                const out = await modReviewUpgrade(r.db, r.paths, oldF, newF, {
                  dryRun: body?.dryRun === true, actor: 'web',
                })
                if (tk.cancelled()) return
                tk.log('复核完成', 100)
                tk.finish(out)
              } catch (e) {
                tk.fail(String((e         ).message))
              }
            })()
            return {
              ok: true, started: true, taskId: tk.id,
              note: '复核已开始；进度看 GET /handian/api/tasks，结果进审核队列',
            }
          }
          return { ok: false, error: `未知 action：${act}（draft / recheck）` }
        } catch (e) {
          return { ok: false, error: (e         ).message, code: 'MODDRAFT_FAILED' }
        }
      },
    },
    /**
     * 自动汉化流水线（2026-12-09 新增）。
     *
     * POST 而不是 GET：它**可能有副作用**（dryRun=false 时写盘）。
     * 与工具 `hd_auto` 共用 `automode.runAuto`，避免两套实现漂移。
     *
     * 安全：不接受 `targetDir = 已上传`，并把 dryRun 缺省当 true。
     */
    {
      method: 'POST',
      path: '/handian/api/auto',
      handler: async (_req, body) => {
        const r = rt()
        // 未传 targetDir → 由 runAuto 按输入车道推断（待审查/新译 或 待审查/回流）
        const dir = body?.targetDir ? String(body.targetDir) : undefined
        if (dir && (dir === '已上传' || dir.startsWith('已上传'))) {
          return {
            ok: false,
            error: '不允许自动写入「已上传」——已发布的译文只能人工修改',
          }
        }
        try {
          const { runAuto } = await import('./automode.js')
          const out = await runAuto(
            r.paths,
            {
              file: String(body?.file ?? ''),
              dryRun: body?.dryRun !== false,
              useLlm: body?.useLlm === true,
              tokenBudget: Number(body?.tokenBudget ?? 200_000) || 200_000,
              polish: body?.polish !== false,
              targetDir: dir,
            },
            body?.useLlm === true ? llmFromSettingsRoute(r) : null,
          )
          return {
            ok: out.ok,
            written: out.passport.written,
            output: out.output,
            passport: out.passport,
            text: out.text,
          }
        } catch (e) {
          const err = e                             
          return { ok: false, error: err.message.slice(0, 400), code: err.code }
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/rules',
      handler: () => {
        const r = rt()
        return { ok: true, ...rulesTable(r.paths), markdown: renderRules(r.paths) }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/llm',
      handler: (req) => {
        const r = rt()
        return {
          ok: true,
          stats: llmUsageStats(r.db),
          calls: llmListCalls(r.db, Number(q(req, 'limit') || 50) || 50),
          text: llmRenderUsage(r.db),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/llm',
      handler: (_req, body) => {
        const r = rt()
        if (String(body?.action ?? '') !== 'reset') {
          return { ok: false, error: '未知动作（只有 reset）' }
        }
        // 清空是**破坏性**的：必须显式确认，避免误点
        const out = llmResetUsage(r.db, body?.confirm === true)
        return { ok: true, ...out, stats: llmUsageStats(r.db) }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/build',
      /**
       * 当前**正在运行**的构建是哪一个。
       *
       * 为什么需要它：宿主模块可能被热重载，也可能没有——光看文件时间戳
       * 分不清「磁盘上是最新的」和「进程里跑的是最新的」。
       * 这个端点返回进程内代码里烧进去的构建标记，与磁盘比对即知。
       */
      handler: () => {
        return {
          ok: true,
          /** 构建时刻（由 build.mjs 写进这个常量）。 */
          builtAt: BUILD_MARKER,
          /** 进程启动时刻——热重载不改它，重启才改。 */
          processStartedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
          /** 已运行秒数。 */
          uptimeSec: Math.round(process.uptime()),
          pid: process.pid,
          node: process.version,
        }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/diagnose',
      /**
       * 聚合诊断（照 KnowHub 的 `/diagnose?section=...`）。
       *
       * 为什么需要：诊断信息原本散在 9 个端点（stats/tasks/storage/llm/backups/
       * rules/modscan/build/export），报障时要让人一个个贴 —— 一条命令拿全更好。
       *
       * `section` 可选：`all`（默认）/ `runtime` / `storage` / `sqlite` / `tools` / `workspace`
       */
      handler: (req) => {
        const want = String(q(req, 'section') || 'all')
        const pick = (name        )          => want === 'all' || want === name
        const out                          = { ok: true, at: new Date().toISOString() }

        // ── runtime ──
        if (pick('runtime')) {
          out.runtime = {
            node: process.version,
            pid: process.pid,
            platform: process.platform,
            arch: process.arch,
            uptimeSec: Math.round(process.uptime()),
            cwd: process.cwd(),
            dshHome: dshHome(),
            frozen: isFrozen(),
          }
        }

        // ── storage（位置解析的全貌，含来源）──
        if (pick('storage')) {
          try {
            const r = rt()
            const p = r.paths
            out.storage = {
              kbRoot: p.kbRoot,
              derivedDir: p.derivedDir,
              dbPath: p.dbPath,
              source: p.source,
              projectRoot: p.projectRoot,
              projectRootSource: p.projectRootSource,
              pointerFile: path.join(dshHome(), 'handian-location.json'),
              pointerExists: fs.existsSync(path.join(dshHome(), 'handian-location.json')),
              // 关键目录是否真的在（搬错位置时一眼看出）
              kbDirs: ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']
                .map((d) => ({ dir: d, exists: fs.existsSync(path.join(p.kbRoot, d)) })),
              projectDirs: ['待处理', '待审查', '待审查/新译', '待审查/回流', '待上传', '已上传']
                .map((d) => ({ dir: d, exists: fs.existsSync(path.join(p.projectRoot, d)) })),
            }
          } catch (e) {
            out.storage = { error: (e         ).message, code: 'RUNTIME_UNAVAILABLE' }
          }
        }

        // ── sqlite ──
        if (pick('sqlite')) {
          try {
            const r = rt()
            const db = r.db
            const tables                         = {}
            const rows = db.prepare(
              "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()                           
            for (const t of rows) {
              try { tables[t.name] = Number((db.prepare('SELECT COUNT(*) AS n FROM ' + t.name).get()                  )?.n ?? 0) }
              catch { tables[t.name] = -1 }
            }
            const ver = (db.prepare("SELECT value FROM meta WHERE key='schema_version'").get()                                  )?.value ?? '?'
            const sizeOf = (f        )         => { try { return fs.statSync(f).size } catch { return -1 } }
            out.sqlite = {
              schemaVersion: ver,
              tables,
              dbBytes: sizeOf(r.paths.dbPath),
              walBytes: sizeOf(r.paths.dbPath + '-wal'),
              shmBytes: sizeOf(r.paths.dbPath + '-shm'),
            }
          } catch (e) {
            out.sqlite = { error: (e         ).message, code: 'DB_UNAVAILABLE' }
          }
        }

        // ── tools ──
        if (pick('tools')) {
          out.tools = { note: '工具数见 /handian/api/build 与插件清单审计；这里只报路由侧' }
        }

        // ── workspace（DSH 官方 workspaceRegistry 是否可用）──
        //
        // 这一段是**为 `projectRoot` 解耦做的前置探测**：KnowHub 靠
        // `ctx.get('workspaceRegistry')` 问「当前项目在哪」。汉典现在用静态指针，
        // 先确认本机 DSH 到底给不给这个服务，再决定要不要接。
        if (pick('workspace')) {
          const info                          = {
            serviceAvailable: false,
            note: '',
            workspaces: []                                  ,
            resolvedFromCwd: null           ,
          }
          try {
            const c = ctx                                                
            const reg = typeof c?.get === 'function' ? c.get('workspaceRegistry') : undefined
            if (!reg) {
              info.note = 'ctx.get("workspaceRegistry") 返回空 —— 本 DSH 版本未提供该服务'
            } else {
              info.serviceAvailable = true
              const r = reg     
                                                           
                                                               
               
              if (typeof r.list === 'function') {
                try {
                  info.workspaces = (r.list() ?? []).map((w) => ({
                    id: w.id, path: w.path, title: w.title,
                    sessions: Array.isArray(w.sessionIds) ? w.sessionIds.length : null,
                  }))
                } catch (e) { info.note = 'list() 失败：' + (e         ).message }
              } else {
                info.note = '服务存在但没有 list()'
              }
              info.hasResolveByPath = typeof r.resolveByPath === 'function'
            }
          } catch (e) {
            info.note = '探测失败：' + (e         ).message
          }
          out.workspace = info
        }

        return out
      },
    },
    {
      method: 'GET',
      path: '/handian/api/storage',
      handler: (req) => {
        const r = rt()
        const target = q(req, 'target')
        if (target) {
          return { ok: true, preflight: preflight(target, r.paths) }
        }
        return {
          ok: true,
          ...storageStatus(r.paths.kbRoot, r.config),
          // 逐项占用 —— 总数字看不出「谁占得最多、能不能清」
          // （实测 backups/ 一度占整个 .hd 的 63%）
          breakdown: storageBreakdown(r.paths),
          counts: businessCounts(r.db),
        }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/storage',
      handler: (_req, body) => {
        const act = String(body?.action ?? '')

        /**
         * 连接管理动作**必须先于 `rt()`**。
         *
         * ⚠️ 实测踩过：早先 handler 第一行就 `const r = rt()`，于是
         * 冻结之后再调 `resume` 会在**进入 resume 分支之前**就被
         * `getRuntime()` 的冻结检查抛掉 —— 插件永久卡死，只能重载。
         * 所以这三个动作要自己取路径，不经过 `rt()`。
         */
        if (act === 'freeze' || act === 'resume' || act === 'release') {
          // 尽力取当前 dbPath 做回执（冻结时取不到就留空，不影响动作本身）
          const peekDbPath = ()         => {
            try { return rt().paths.dbPath } catch { return '' }
          }
          if (act === 'release') {
            const before = peekDbPath()
            resetRuntime()
            return {
              ok: true, released: true, frozen: false, dbPath: before,
              note: '连接已释放；下次调用会按位置指针重新解析并打开（无需重启 DSH）',
            }
          }
          if (act === 'freeze') {
            const before = peekDbPath()
            setFrozen(true)
            return {
              ok: true, released: true, frozen: true, dbPath: before,
              note: '已冻结：连接关闭且拒绝重开。搬完数据后调 action=resume。',
            }
          }
          // resume
          setFrozen(false)
          try {
            const fresh = rt()
            return {
              ok: true, frozen: false, dbPath: fresh.paths.dbPath,
              projectRoot: fresh.paths.projectRoot,
              projectRootSource: fresh.paths.projectRootSource,
              note: '已恢复，并按当前位置指针重新打开',
            }
          } catch (e) {
            return {
              ok: false, frozen: false,
              error: `恢复失败（位置可能不对）：${(e         ).message}`,
              code: 'RESUME_FAILED',
            }
          }
        }

        const r = rt()
        if (act === 'rollback') {
          return { ok: true, ...rollback(r.paths) }
        }
        if (act === 'migrate') {
          const target = String(body?.target ?? '')
          const apply = body?.apply === true
          /**
           * ⚠️ 迁移必须**先冻结**，否则搬完到重启之间的写入全丢（2026-10-31 修）。
           *
           * `migrate()` 只做「备份 → 复制 → 核对 → 写指针」，它**不动运行时**。
           * 而面板会轮询（`/api/stats`、`/api/tasks`…），agent 也可能同时批准候选 ——
           * 每次 `rt()` 都会按**旧** `dbPath` 重新开库并写旧目录。指针一写，
           * 进程还在用旧库；重启后按指针打开新位置，**这批写入在新库里看不到**；
           * 若 `keepOld=false`，旧目录已被删 → 真丢。
           *
           * `index.ts` 的注释早就写明「完整动作是 freeze → 搬 → 写指针 → resume」，
           * 这里照做：冻结（拒绝开库并关连接）→ 搬 → 解冻让下次调用按新指针重开。
           *
           * 冻结期间 `getRuntime()` 会抛 `FROZEN`，所以 `migrate()` 需要的库连接
           * 必须自己开一条独立的（`openIndependentDb`），不能走单例。
           */
          const dbPath = r.paths.dbPath
          if (!apply) {
            // 预检不搬数据，不必冻结
            return { ok: true, ...migrate(r.db, r.paths, r.config, target, { apply: false, actor: 'web' }) }
          }
          setFrozen(true)
          let conn                                              = null
          try {
            conn = openIndependentDb(dbPath)
            const out = migrate(conn, r.paths, r.config, target, {
              apply: true,
              keepOld: body?.keepOld !== false,
              actor: 'web',
            })
            return { ok: true, ...out }
          } finally {
            try { conn?.close() } catch { /* 已关 */ }
            // 解冻：下次 `rt()` 会按（可能已切换的）指针重新解析并开库
            setFrozen(false)
            resetRuntime()
          }
        }
        return { ok: false, error: `未知动作：${act}（migrate / rollback / release / freeze / resume）` }
      },
    },
  ]
}
