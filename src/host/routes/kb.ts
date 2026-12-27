/**
 * HTTP 路由 · kb 领域（由 route.ts 的 buildRoutes 调度）。
 */
import path from 'node:path'
import { resetRuntime } from '../index.ts'
import { stats } from '../store.ts'
import { runScan } from '../scan.ts'
import { buildPrep, renderPrep } from '../prep.ts'
import { look, renderLook } from '../look.ts'
import { mine, appendToManual, rebuildTerms as learnRebuildTerms } from '../learn.ts'
import { incrementalStatus, runIncremental, resetIncremental } from '../incremental.ts'
import { restore } from '../docvers.ts'
import { createBackup, listBackups, previewBackup, pruneBackups, restoreBackup } from '../storage.ts'
import { resolvePaths } from '../paths.ts'
import { describe as describeSettings, read as readSettings, reset as resetSettings, write as writeSettings } from '../settings.ts'
import { exportAllJson, exportAllMd, exportDocMd, importDocs, importKnowledgeFiles } from '../transfer.ts'
import { peek as changePeek, reset as changeReset, snapshot as changeSnapshot, stats as changeStats } from '../changes.ts'
import { add as feedbackAdd, forDoc as feedbackFor, stats as feedbackStats } from '../feedback.ts'
import { add as kbsAdd, list as kbsList, remove as kbsRemove, searchMulti as kbsSearch, setDefault as kbsSetDefault, stats as kbsStats } from '../kbs.ts'
import type { Runtime } from '../index.ts'
import type { RouteSpec } from '../route.ts'
export function routes_kb(rt: () => Runtime, q: (req: { query?: Record<string, string> }, k: string) => string): RouteSpec[] {
  return [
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
          return { ok: false, error: (e as Error).message }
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
        let write: Record<string, unknown> | null = null
        try {
          write = appendToManual(r.paths, rows, { dryRun: true }) as unknown as Record<string, unknown>
        } catch (e) {
          write = { error: (e as Error).message }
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
          ? (body.pick as unknown[]).map((x) => String(x).trim().toLowerCase()).filter(Boolean)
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
          return { ok: false, error: (e as Error).message, code: 'LEARN_APPLY_FAILED' }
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
        const out = runIncremental(r.db, r.paths, {
          dryRun, maxNew,
          keepDays: (() => { try { return readSettings(r.db).findingsKeepDays } catch { return 30 } })(),
        })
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
            const n = resetSettings(r.db, Array.isArray(body?.keys) ? (body.keys as string[]) : [])
            return { ok: true, reset: n, effective: readSettings(r.db) }
          }
          const patch = (body?.values ?? body) as Record<string, unknown>
          const written = writeSettings(r.db, patch)
          return { ok: true, written, effective: readSettings(r.db) }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'SETTINGS_INVALID' }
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
            return { ok: false, error: (e as Error).message }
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
            return { ok: false, error: (e as Error).message, code: 'IMPORT_FILES_FAILED' }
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
          return { ok: false, error: (e as Error).message, code: 'IMPORT_FAILED' }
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
              scope: body?.scope ? (String(body.scope) as 'user' | 'project') : undefined,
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
          return { ok: false, error: (e as Error).message, code: 'KBS_INVALID' }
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
            return { ok: false, error: (e as Error).message, code: (e as { code?: string }).code ?? 'BACKUP_ERROR' }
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
            let pruned: ReturnType<typeof pruneBackups> | null = null
            try {
              const keep = readSettings(r.db).backupKeep
              if (keep > 0) pruned = pruneBackups(r.paths, keep)
            } catch { /* 清理失败不影响本次备份 */ }
            return { ok: true, created: out, pruned, backups: listBackups(r.paths) }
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
            error: (e as Error).message,
            code: (e as { code?: string }).code ?? 'BACKUP_ERROR',
          }
        }
      },
    },
  ]
}
