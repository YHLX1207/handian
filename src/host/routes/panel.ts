/**
 * HTTP 路由 · panel 领域（由 route.ts 的 buildRoutes 调度）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { isFrozen, resetRuntime, setFrozen } from '../index.ts'
import { allSlugs, getDoc, stats } from '../store.ts'
import { KIND_LABELS, KINDS } from '../model.ts'
import { search, snippet } from '../search.ts'
import { counts } from '../review.ts'
import { businessCounts, migrate, openIndependentDb, preflight, rollback, storageStatus, storageBreakdown } from '../storage.ts'
import { dshHome } from '../paths.ts'
import { renderRules, rulesTable } from '../rules.ts'
import { BUILD_MARKER } from '../build-info.ts'
import { rotateJsonl } from '../storage.ts'
import type { Runtime } from '../index.ts'
import type { RouteSpec } from '../route.ts'
/**
 * `client-report.jsonl` 保留上限（原定义在 route.ts，拆分后随 panel 路由走）。
 * 面板每切一次标签页写一行 —— 不设上限会无限涨；超过阈值轮转到保留窗口。
 */
const CLIENT_REPORT_MAX_LINES = 2000

export function routes_panel(rt: () => Runtime, q: (req: { query?: Record<string, string> }, k: string) => string): RouteSpec[] {
  return [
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
        let lines: string[] = []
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
        const where: string[] = []
        const params: Array<string | number> = []
        if (kind) { where.push('kind = ?'); params.push(kind) }
        if (status) { where.push('status = ?'); params.push(status) }
        const sql =
          `SELECT slug, title, kind, status, confidence, updated_at FROM docs` +
          (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
          ` ORDER BY kind, title LIMIT ?`
        let rows: Array<Record<string, unknown>> = []
        try {
          rows = r.db.prepare(sql).all(...params, limit) as Array<Record<string, unknown>>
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
        const byKind: Record<string, typeof documents> = {}
        for (const k of KINDS) byKind[k] = []
        for (const d of documents) {
          if (!byKind[d.kind]) byKind[d.kind] = []
          byKind[d.kind]!.push(d)
        }
        return {
          ok: true,
          total: documents.length,
          groups: KINDS.map((k) => ({
            kind: k,
            label: KIND_LABELS[k] ?? k,
            count: byKind[k]!.length,
            documents: byKind[k]!,
          })),
          other: Object.entries(byKind)
            .filter(([k]) => !(KINDS as readonly string[]).includes(k))
            .map(([k, v]) => ({ kind: k, label: k, count: v.length, documents: v })),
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
       * 聚合诊断。
       *
       * 为什么需要：诊断信息原本散在 9 个端点（stats/tasks/storage/backups/
       * rules/modscan/build/export），报障时要让人一个个贴 —— 一条命令拿全更好。
       *
       * `section` 可选：`all`（默认）/ `runtime` / `storage` / `sqlite` / `tools` / `workspace`
       */
      handler: (req) => {
        const want = String(q(req, 'section') || 'all')
        const pick = (name: string): boolean => want === 'all' || want === name
        const out: Record<string, unknown> = { ok: true, at: new Date().toISOString() }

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
              kbDirs: ['00_索引', '10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具', '99_体检']
                .map((d) => ({ dir: d, exists: fs.existsSync(path.join(p.kbRoot, d)) })),
              projectDirs: ['待处理', '待审查', '待审查/新译', '待审查/回流', '待上传', '已上传']
                .map((d) => ({ dir: d, exists: fs.existsSync(path.join(p.projectRoot, d)) })),
            }
          } catch (e) {
            out.storage = { error: (e as Error).message, code: 'RUNTIME_UNAVAILABLE' }
          }
        }

        // ── sqlite ──
        if (pick('sqlite')) {
          try {
            const r = rt()
            const db = r.db
            const tables: Record<string, number> = {}
            const rows = db.prepare(
              "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all() as Array<{ name: string }>
            for (const t of rows) {
              try { tables[t.name] = Number((db.prepare('SELECT COUNT(*) AS n FROM ' + t.name).get() as { n?: number })?.n ?? 0) }
              catch { tables[t.name] = -1 }
            }
            const ver = (db.prepare("SELECT value FROM meta WHERE key='schema_version'").get() as { value?: string } | undefined)?.value ?? '?'
            const sizeOf = (f: string): number => { try { return fs.statSync(f).size } catch { return -1 } }
            out.sqlite = {
              schemaVersion: ver,
              tables,
              dbBytes: sizeOf(r.paths.dbPath),
              walBytes: sizeOf(r.paths.dbPath + '-wal'),
              shmBytes: sizeOf(r.paths.dbPath + '-shm'),
            }
          } catch (e) {
            out.sqlite = { error: (e as Error).message, code: 'DB_UNAVAILABLE' }
          }
        }

        // ── tools ──
        if (pick('tools')) {
          out.tools = { note: '工具数见 /handian/api/build 与插件清单审计；这里只报路由侧' }
        }

        // ── workspace（DSH 官方 workspaceRegistry 是否可用）──
        //
        // 这一段是**为 `projectRoot` 解耦做的前置探测**：
        // `ctx.get('workspaceRegistry')` 用来问「当前项目在哪」。汉典现在用静态指针，
        // 先确认本机 DSH 到底给不给这个服务，再决定要不要接。
        if (pick('workspace')) {
          const info: Record<string, unknown> = {
            serviceAvailable: false,
            note: '',
            workspaces: [] as Array<Record<string, unknown>>,
            resolvedFromCwd: null as unknown,
          }
          try {
            const c = ctx as { get?: (n: string) => unknown } | undefined
            const reg = typeof c?.get === 'function' ? c.get('workspaceRegistry') : undefined
            if (!reg) {
              info.note = 'ctx.get("workspaceRegistry") 返回空 —— 本 DSH 版本未提供该服务'
            } else {
              info.serviceAvailable = true
              const r = reg as {
                list?: () => Array<Record<string, unknown>>
                resolveByPath?: (p: string) => Promise<unknown>
              }
              if (typeof r.list === 'function') {
                try {
                  info.workspaces = (r.list() ?? []).map((w) => ({
                    id: w.id, path: w.path, title: w.title,
                    sessions: Array.isArray(w.sessionIds) ? w.sessionIds.length : null,
                  }))
                } catch (e) { info.note = 'list() 失败：' + (e as Error).message }
              } else {
                info.note = '服务存在但没有 list()'
              }
              info.hasResolveByPath = typeof r.resolveByPath === 'function'
            }
          } catch (e) {
            info.note = '探测失败：' + (e as Error).message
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
          const peekDbPath = (): string => {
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
              error: `恢复失败（位置可能不对）：${(e as Error).message}`,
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
          let conn: ReturnType<typeof openIndependentDb> | null = null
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
