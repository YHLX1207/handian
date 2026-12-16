/**
 * 汉典 · 宿主插件入口。
 *
 * 形态对齐 KnowHub（这是本次重写的目标）
 * --------------------------------------
 * 1. **进程内**：不是子进程 + CLI，直接持有 SQLite 连接与知识仓库。
 * 2. **`inject` 为空数组**：不把任何服务列为必需依赖。
 *    用 `ctx.inject([...], cb)` 可选注入 —— 缺服务时插件照常加载，
 *    只是少一块能力（桌面版可能没有 webServer）。
 * 3. **`ctx.effect` 管生命周期**：注册即绑定到插件生命周期，
 *    卸载时框架负责清理，不需要自己写 kill。
 * 4. **作用域从执行上下文反查**：见 `scope.ts`，不接受调用方传作用域。
 *
 * 与 KnowHub 的差异（刻意的）
 * --------------------------
 * - 正文仍落 `.md`（KnowHub 用 SQLite 存正文 + 写意图表保证一致）。
 *   我们一份真相，索引随时可重建，不需要两阶段提交。
 * - 检索用 LIKE 逐词 AND，不用 FTS5（中文分词会失效，见 search.ts）。
 * - 保留汉化专用能力（R19 / prep / look / learn / incremental）。
 */
import type { Db } from './db/db.ts'
import { closeDb, openDb } from './db/db.ts'
import {
  resolvePaths,
  ensureDirs,
  migrateDbLayout,
  pickWorkspaceRoot,
  setWorkspaceProjectRoot,
  type Config,
  type Paths,
} from './paths.ts'
import { syncFromDisk, recoverWriteIntents } from './store.ts'
import { recoverStale } from './tasks.ts'
import { registerTools } from './tools.ts'
import { buildRoutes } from './route.ts'
import { registerContextInjection, setDbGetter, belongsToProject, agentFromPayload } from './inject.ts'
import { registerHandianCommand } from './command.ts'
import { read as readSettings } from './settings.ts'
import { migrateAll } from './migrate.ts'

export const name = 'handian'

/** 不声明必需依赖：桌面版没有 webServer 时插件仍要能加载。 */
export const inject: string[] = []

interface Ctx {
  inject?: (names: string[], cb: (sub: Ctx) => void) => void
  effect?: (fn: () => void | (() => void), label?: string) => void
  tools?: { register: (tool: unknown) => () => void }
  logger?: { info?: (m: string) => void; warn?: (m: string) => void }
  webServer?: { register: (spec: unknown) => () => void }
  /** 事件订阅（用于 agent/created 等）。Cordis 提供。 */
  on?: (event: string, cb: (payload: unknown) => void) => unknown
  /** 取服务（比直接读 ctx.xxx 更容错，KnowHub 也这么做）。 */
  get?: (name: string) => unknown
}

export interface Runtime {
  db: Db
  paths: Paths
  config: Config
}

/**
 * 懒初始化运行时：首次调用工具时才连库，避免插件加载时就做重活。
 *
 * `log` 可选，用于把「处理了遗留写意图」这类事实报出去。
 */
/** 懒初始化运行时：首次调用工具时才连库，避免插件加载时就做重活。 */
let _runtime: Runtime | null = null

export function getRuntime(config: Config = {}, log?: (m: string) => void): Runtime {
  if (_runtime) return _runtime
  // 冻结期间**拒绝开库** —— 否则面板轮询会把刚释放的连接重新打开，
  // 搬家时文件又锁上（实测踩过：release 后 .hd/database 仍 EBUSY）。
  if (_frozen) {
    throw Object.assign(
      new Error('知识库已冻结（正在搬迁数据）。完成后再调用即可恢复。'),
      { code: 'FROZEN', status: 503 },
    )
  }
  const paths = resolvePaths(config)
  ensureDirs(paths)
  // ⓪ **旧布局搬库**：v0.3 起 DB 落在 `database/` 子目录。
  //    不搬就会「打开一个空库」——审核队列、增量指纹、版本、任务全部看不见，
  //    而且看起来像丢了。搬家是复制语义（旧文件保留），核对不过就不切。
  //    必须在 openDb 之前做。
  const moved = migrateDbLayout(paths)
  if (moved.moved) log?.(`数据库已搬到新布局：${moved.to}（${moved.reason}）`)
  const db = openDb(paths.dbPath)
  // ① **先处理上次崩溃留下的写意图**——它记录了「写到一半」的状态，
  //    必须在任何同步之前处理，否则 syncFromDisk 会看到不一致的中间态。
  const rec = recoverWriteIntents(db, paths)
  if (rec.recovered) {
    log?.(`处理了 ${rec.recovered} 条遗留写意图：${rec.details.join('；')}`)
  }
  // ①b **清理上次崩溃遗留的「运行中」任务**。
  //     任务状态落 SQLite，进程死了它不会自己更新 —— 不清理的话面板会
  //     永远显示一个假的「进行中」，分不清是死了还是还在跑。
  //     只在这里（进程启动/首次连库）跑一次：跑多次会把刚建、还没起跑的
  //     `queued` 误判成中断（`recoverStale` 只认 `running`，这里再加一层保险）。
  try {
    const stale = recoverStale(db)
    if (stale) log?.(`清理了 ${stale} 个上次中断的遗留任务（标为 interrupted）`)
  } catch (e) {
    log?.(`遗留任务清理失败（不影响新任务）：${String((e as Error).message).slice(0, 60)}`)
  }
  // ② 同步一次磁盘（索引可能是空的，或者 .md 被外部改过）
  syncFromDisk(db, paths)
  // ③ **迁移旧 Python 版的数据**（审核队列、增量指纹）。
  //    不迁的话：新面板显示「待审 0 条」，而旧格式里攒着 18 条人工审核项；
  //    增量指纹不迁，下次体检会把 55 组老问题当新问题重新塞满队列。
  //    **幂等**（按 id 去重），且**只导入不删除**——旧文件原样保留。
  try {
    const mig = migrateAll(db, paths) as {
      proposals?: { found?: number; imported?: number }
      incremental?: { fingerprints?: number }
    }
    const np = mig.proposals?.imported ?? 0
    const nf = mig.incremental?.fingerprints ?? 0
    if (np || nf) {
      log?.(`已从旧格式迁移：审核候选 ${np} 条、增量指纹 ${nf} 条`)
    }
  } catch (e) {
    log?.(`旧数据迁移失败（不影响新数据）：${String((e as Error).message).slice(0, 80)}`)
  }
  _runtime = { db, paths, config }
  return _runtime
}

export function resetRuntime(): void {
  closeDb()
  _runtime = null
}

/**
 * 「冻结」开关：冻结期间 `getRuntime()` **拒绝开库**。
 *
 * 为什么需要：搬 `.hd/` 时 SQLite 必须处于关闭状态，但**面板会轮询**
 * （切标签、刷新统计都会打 API）—— 一次 `release` 之后几百毫秒内就被
 * 面板的下一次轮询重新打开，文件又锁上，搬不动。
 *
 * 实测：`POST {action:'release'}` 之后 `.hd/database/handian.db` 仍是 EBUSY，
 * 逐个测下来只有它锁着 —— 就是被重新打开了。
 *
 * 所以「搬数据」的完整动作是：
 *   freeze（拒绝开库）→ 搬 → 写指针 → resume（下次调用在新位置开）
 */
let _frozen = false

/** 冻结/解冻。冻结期间任何 API 都会拿到 503 而不是重新开库。 */
export function setFrozen(v: boolean): void {
  _frozen = v
  if (v) resetRuntime()
}

export function isFrozen(): boolean {
  return _frozen
}

export function apply(ctx: Ctx, config: Config = {}): void {
  const log = (m: string): void => ctx.logger?.info?.(`[handian] ${m}`)

  // ── 问 DSH 官方 workspaceRegistry：当前项目在哪 ────────────────────
  //
  // 照 KnowHub 的做法（`src/host/workspace.ts`）：它用
  // `ctx.get('workspaceRegistry').resolveByPath(cwd)` 反查工作区。
  //
  // 这里**只用同步的 `list()`**，不用异步的 `resolveByPath` —— 因为
  // `resolvePaths()` 是同步且不带 ctx 的（30+ 处调用），
  // 把异步传染进去要改一圈。`list()` 足够：挑出最像本项目的那个缓存起来，
  // `resolvePaths` 之后同步读 `_wsProjectRoot` 即可。
  //
  // **容错**：服务不在 / 抛错 / 挑不出唯一 → 一律 null，回退到指针与推导。
  try {
    const c = ctx as { get?: (n: string) => unknown }
    const reg = typeof c?.get === 'function' ? c.get('workspaceRegistry') : undefined
    if (reg && typeof (reg as { list?: unknown }).list === 'function') {
      const list = ((reg as { list: () => Array<{ path?: unknown }> }).list() ?? [])
      const picked = pickWorkspaceRoot(list, process.cwd())
      setWorkspaceProjectRoot(picked)
      log(picked
        ? `工作区已识别：${picked}（workspaceRegistry，${list.length} 个候选）`
        : `workspaceRegistry 可用但挑不出唯一项目（${list.length} 个候选），回退到指针`)
    } else {
      setWorkspaceProjectRoot(null)
      log('workspaceRegistry 不可用，projectRoot 走指针/推导')
    }
  } catch (e) {
    setWorkspaceProjectRoot(null)
    log('workspaceRegistry 探测失败（回退到指针）：' + String((e as Error).message).slice(0, 80))
  }

  // ── 让注入模块能拿到当前库连接（避免 index ↔ inject 循环依赖）──────
  setDbGetter(() => getRuntime(config, (m) => log(m)).db)

  // ── 上下文注入：监听 agent/created，把知识摘要挂进该 agent 的系统提示 ──
  // 借 KnowHub 的做法：text 用函数每次重算；注册包在 agentCtx.effect 里自动清理。
  // **容错**：宿主没有 systemPrompt 扩展点就静默降级，注入是增强不是必需品。
  try {
    registerContextInjection(
      ctx,
      () => resolvePaths(config),
      log,
    )
  } catch {
    log('上下文注入不可用（宿主无 systemPrompt 扩展点），已跳过')
  }

  // ── 生命周期：把「关闭数据库」挂到 effect 上 ──────────────────────
  // 文档要求：资源注册在 apply 内、用 ctx.effect 并返回清理函数。
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      log('插件已加载，准备知识库连接')
      return () => {
        resetRuntime()
        log('插件已卸载，数据库连接已关闭')
      }
    }, 'handian: sqlite lifecycle')
  }

  // ── 斜杠命令：按会话、按项目唤醒（2026-12-11 改为隔离版）──────
  //
  // 为什么是命令而不是常驻工具：`ctx.commands` 的注册/执行/输出**都不进入模型请求**
  // （不占 token、不影响缓存）；工具本身再由 `when` 控制可见性。
  //
  // **隔离**（用户 2026-12-11 强调的核心）：
  //   ① 只在**汉化项目内**的会话注册 —— 别的项目的命令面板看不到 `/hd`；
  //   ② 注册到 `agent.ctx`（会话作用域），不是插件根 ctx；
  //   ③ 工具可见性与知识注入也按同一判据 —— 三处一致，才不会半隔离。
  const projectPaths = () => resolvePaths(config)
  const llmForCommands = (): {
    baseURL: string
    model: string
    apiKeyEnv: string
  } | null => {
    try {
      const s = readSettings(getRuntime(config, (m) => log(m)).db)
      const baseURL = String(s.distillBaseURL ?? '').trim()
      const model = String(s.distillModel ?? '').trim()
      if (!baseURL || !model) return null
      return { baseURL, model, apiKeyEnv: String(s.distillApiKeyEnv ?? '').trim() }
    } catch {
      return null
    }
  }
  /** 取服务（比直接读 ctx.xxx 更容错）。 */
  const service = (sub: Ctx, name: string): any => {
    try {
      if (typeof sub.get === 'function') return sub.get(name)
    } catch { /* 未注入该服务 */ }
    return (sub as unknown as Record<string, unknown>)[name]
  }

  /**
   * 给一个会话注册 /hd（幂等：先注销该 ctx 上的旧注册）。
   *
   * 2026-12-16 修：插件 HMR 重载后**不会**对已存在的 agent 重发 `agent/created`，
   * 旧一代的 /hd 处理器又不会被 DSH 清理（agent 作用域注册不随插件卸载释放），
   * 于是已开着的会话一直跑旧代码（实测：带引号的绝对路径被旧版拼错）。
   * 所以除了监听新会话，还要在插件加载时**对已存在的 agent 补一次注册**。
   */
  const attachCommand = (agent: unknown): void => {
    try {
      const a = agent as { session?: { header?: { cwd?: unknown } }; ctx?: unknown } | null
      const cwd = a?.session?.header?.cwd
      const cwdStr = typeof cwd === 'string' ? cwd : ''
      if (!a) return
      if (!belongsToProject(projectPaths(), cwdStr)) return
      if (!a.ctx) return
      registerHandianCommand(a.ctx, { paths: projectPaths, log, llm: llmForCommands })
    } catch { /* 单个会话注册失败不影响别的会话 */ }
  }
  try {
    ctx.on?.('agent/created', (payload: unknown) => {
      attachCommand(agentFromPayload(payload))
    })
    log('已按会话注册 /hd（仅汉化项目内可见）')
  } catch {
    log('命令注册不可用（宿主无 agent/created 事件），/hd 已跳过')
  }
  // 补注册：HMR 重载不会重发 agent/created，已存在的会话要主动补上
  try {
    const agents = service(ctx, 'agents')
    if (agents && typeof agents.list === 'function') {
      const live = agents.list() as unknown[]
      for (const a of live) attachCommand(a)
      if (live.length) log(`已对 ${live.length} 个已存在会话补注册 /hd`)
    }
  } catch { /* 没有 agents 服务就只靠 agent/created */ }

  // ── 工具注册（可选注入）──────────────────────────────────────────
  const register = (sub: Ctx): void => {
    const tools = service(sub, 'tools')
    if (!tools || typeof tools.register !== 'function') {
      log('tools 服务不可用，agent 工具未注册（命令行仍可用）')
      return
    }
    registerTools(tools, () => getRuntime(config, (m) => log(m)))
    log('已注册 agent 工具')
  }
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], register)
  } else {
    register(ctx)
  }

  // ── HTTP 路由（可选注入；桌面版可能没有 webServer，静默跳过）──────
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (web) => {
      const server = service(web, 'webServer')
      if (!server || typeof server.register !== 'function') {
        log('webServer 服务不可用，面板将无法取数（agent 工具不受影响）')
        return
      }
      const routes = buildRoutes(() => getRuntime(config), ctx)

      /**
       * 单入口分发。
       *
       * 按官方文档的写法：`webServer.register({ kind: 'prefix', path, handler })`，
       * 一个前缀挂一个 handler，自己分发子路径。
       *
       * ⚠️ **必须自己读请求体**（`req.on('data')` 攒起来再 JSON.parse）。
       * 早先我只把 query 传下去、从没读 body —— 于是所有 POST 端点
       * 收到的都是空对象：导入接口报「没有可导入的内容」、设置写入也静默失效。
       * 这类 bug 很隐蔽：GET 全部正常，只有 POST 悄悄不生效。
       */
      const dispatch = (req: unknown, res: unknown): void => {
        const r = req as {
          url?: string
          method?: string
          on?: (ev: string, cb: (chunk?: unknown) => void) => void
          [k: string]: unknown
        }
        const w = res as {
          writeHead?: (code: number, headers: Record<string, string>) => void
          end?: (body: string) => void
          setHeader?: (k: string, v: string) => void
        }
        const url = new URL(r.url ?? '/', 'http://127.0.0.1')
        const pathname = url.pathname
        const query: Record<string, string> = {}
        url.searchParams.forEach((v, k) => { query[k] = v })
        const method = (r.method ?? 'GET').toUpperCase()
        const hit = routes.find((x) => x.path === pathname && x.method === method)

        const send = (code: number, payload: unknown): void => {
          const text = JSON.stringify(payload)
          const headers = {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          }
          if (typeof w.writeHead === 'function') w.writeHead(code, headers)
          else if (typeof w.setHeader === 'function') {
            w.setHeader('Content-Type', headers['Content-Type'])
          }
          w.end?.(text)
        }

        if (!hit) {
          send(404, { ok: false, error: `没有这个端点：${method} ${pathname}` })
          return
        }

        /** 真正跑 handler（拿到 body 之后）。 */
        const run = (body: Record<string, unknown> | undefined): void => {
          try {
            const payload = hit.handler({ query }, body)
            send(200, payload)
          } catch (e) {
            send(500, { ok: false, error: (e as Error).message })
          }
        }

        const isWrite = method === 'POST' || method === 'PUT' || method === 'PATCH'
        if (!isWrite || typeof r.on !== 'function') {
          run(undefined)
          return
        }

        // 读请求体。**要防两个坑**：
        //   1. 分多次到达 —— 必须攒起来
        //   2. 超大或畸形 —— 限长 + 解析失败不炸（当空）
        const MAX_BODY = 8 * 1024 * 1024
        let raw = ''
        let tooBig = false
        r.on('data', (chunk?: unknown) => {
          if (tooBig) return
          raw += typeof chunk === 'string' ? chunk : String(chunk)
          if (raw.length > MAX_BODY) { tooBig = true; raw = '' }
        })
        r.on('end', () => {
          if (tooBig) {
            send(413, { ok: false, error: `请求体过大（上限 ${MAX_BODY / 1024 / 1024} MB）` })
            return
          }
          let body: Record<string, unknown> | undefined
          if (raw.trim()) {
            try {
              const parsed = JSON.parse(raw)
              body = (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
                ? (parsed as Record<string, unknown>)
                : { value: parsed }
            } catch {
              send(400, { ok: false, error: '请求体不是合法 JSON' })
              return
            }
          }
          run(body)
        })
        // 出错时也别让请求挂死
        r.on('error', () => run(undefined))
      }

      const registerPrefix = (): unknown =>
        server.register({ kind: 'prefix', path: '/handian', handler: dispatch })

      if (typeof ctx.effect === 'function') {
        ctx.effect(registerPrefix as () => void, 'handian: /handian 路由')
      } else {
        registerPrefix()
      }
      log(`已注册 /handian 前缀路由，含 ${routes.length} 条端点`)
    })
  }
}
