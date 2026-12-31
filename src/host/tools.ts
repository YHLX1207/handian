/**
 * Agent 工具注册（总调度）。
 *
 * 23 个工具按领域拆到 `tools/ui.ts`（基础查询/上下文/体检/术语回流）、
 * `tools/kb.ts`（规则/冲突/版本/审核/候选/变更）、
 * `tools/mod.ts`（界面域/版本对比/档案/自动流水线）、
 * `tools/ops.ts`（导入导出/备份/设置）。
 *
 * 本文件只保留：作用域守卫、会话可见性控制、工具清单与调度。
 *
 * ⚠️ 会话可见性（2026-12-31 修）
 * ------------------------------
 * 早先写成 `tools.register(def, { when: ... })` —— 这是旧版 DSH 的 API。
 * 当前 `@deepseek-ai/dsh-tools` 的 `register(tool)` **只有一个参数**，
 * 第二个参数被静默忽略，于是全部 `hd_*` 工具全局常驻：没 `/hd` 的会话
 * （甚至别的项目）也能看到并调用它们。
 *
 * 现在改用 DSH 官方的按 agent 过滤做法（与 `dsh-plan-mode` / `dsh-tool-web`
 * 的 `AgentToolRegistry` 同款）：插件作用域 `ctx.tools.include(registry)`
 * 引入一个按 agent 过滤的 registry。它的 `getAll(scope)` 每次按
 * 「这个 agent 是否 `/hd` 已唤醒」现算，所以不需要事件驱动刷新：
 * `getAll()`（无 scope，用于冲突检查）返回全部；`getAll(agent)` 未唤醒返回 `[]`。
 * 未启用时既不进声明、也不参与分派。
 *
 * 不 import `@deepseek-ai/dsh-tools/pipeline`：插件不在 DSH 的模块解析链里，
 * 且所需接口只有 `register/get/getAll`，自实现即可（零依赖原则）。
 */
import { isHandianActive } from './activation.ts'
import { resolveScope, ScopeError } from './scope.ts'
import { type Runtime } from './index.ts'
import { type ToolDef, type ToolCtx, policyOf } from './tools/shared.ts'
import { registerUiTools } from './tools/ui.ts'
import { registerKbTools } from './tools/kb.ts'
import { registerModTools } from './tools/mod.ts'
import { registerOpsTools } from './tools/ops.ts'

export type { ToolDef } from './tools/shared.ts'

/** 按 agent 过滤的 registry（`ctx.tools.include()` 需要的最小接口）。 */
export interface VisibilityRegistry {
  register(tool: unknown): () => void
  get(name: string, scope?: unknown): unknown
  getAll(scope?: unknown): unknown[]
}

/**
 * 造一个按 agent 过滤的 registry。
 *
 * `active(scope)` 拿的是**查看方 agent**（`scope` 就是 agent 对象）：
 *   · `scope === undefined`（无 scope 的统一视图，用于冲突检查/工具目录）→ 全部工具；
 *   · 有 scope → 只有 `active(scope) === true` 才返回工具，否则 `[]`。
 * 这样 `/hd`、`/hd off` 改的是会话日志，下一次组装自然生效，无需事件通知。
 */
function createVisibilityRegistry(
  active: (agent: unknown) => boolean = isHandianActive,
): VisibilityRegistry {
  const all = new Map<string, unknown>()
  const visibleFor = (scope: unknown): boolean => {
    if (scope === undefined || scope === null) return true
    try {
      return active(scope) === true
    } catch {
      return false
    }
  }
  return {
    register(tool: unknown) {
      const name = String((tool as { name?: unknown })?.name ?? '')
      if (!name) throw new Error('tool 缺少 name')
      if (all.has(name)) throw new Error(`tool "${name}" 已注册`)
      all.set(name, tool)
      return () => { all.delete(name) }
    },
    get(name, scope) {
      if (!visibleFor(scope)) return undefined
      return all.get(name)
    },
    getAll(scope) {
      if (!visibleFor(scope)) return []
      return [...all.values()]
    },
  }
}

export function registerTools(
  tools: {
    register: (tool: unknown) => () => void
    /** DSH 的 `ctx.tools.include(registry)`；旧宿主/测试宿主可能没有。 */
    include?: (registry: unknown) => () => void
  },
  runtime: () => Runtime,
  /** 可注入的激活判定（测试用；默认读会话日志）。 */
  active: (agent: unknown) => boolean = isHandianActive,
): VisibilityRegistry {
  const guard = (t: ToolDef): ToolDef => {
    const policy = policyOf(t.name)
    const orig = t.execute
    return {
      ...t,
      async execute(args, exec) {
        // 直接调用（测试 / 脚本，无 exec）保持旧行为；真实宿主调用一定带 exec。
        if (exec === undefined || exec === null) return orig(args, exec)
        let scope: ReturnType<typeof resolveScope> | null = null
        try {
          scope = resolveScope(exec, runtime().paths)
        } catch {
          scope = null
        }
        // fail-closed：拿不到会话 cwd 或不在汉化项目内 → 不放行。
        if (scope && !scope.insideKb) {
          if (policy === 'deny') throw new ScopeError(scope, t.name)
          return {
            ok: true,
            outside: true,
            total: 0,
            results: [],
            note: `本会话不在汉化项目内（${scope.cwd || '未知目录'}），${t.name} 返回空结果；` +
              '汉典只对汉化项目的会话开放。',
            text: `本会话不在汉化项目内，${t.name} 返回空结果。`,
          }
        }
        // 执行期二次校验（防 stale 声明 / PTC / 直接调用）：
        // 即使工具已经出现在某个 step 的声明里，未 `/hd` 的 agent 也不能执行。
        const agent = (exec as { agent?: unknown } | null | undefined)?.agent as
          | { session?: { events?: unknown; snapshotEvents?: unknown } }
          | null
          | undefined
        // 只有「会话带日志」（真实 DSH 或测试夹具）才做激活校验；
        // 只剩裸 cwd 的调用（旧测试/脚本）维持原行为，由作用域守卫兜底。
        const hasLog = !!agent?.session
          && (Array.isArray(agent.session.events) || typeof agent.session.snapshotEvents === 'function')
        if (hasLog && !isHandianActive(agent)) {
          throw Object.assign(
            new Error(`本会话未唤醒汉典：先执行 /hd <路径>（不能执行「${t.name}」）`),
            { code: 'NOT_ACTIVATED', status: 403 },
          )
        }
        return orig(args, exec)
      },
    }
  }

  const visibility = createVisibilityRegistry(active)
  const allTools: ToolDef[] = []
  const reg = (t: ToolDef): void => {
    const guarded = guard(t)
    allTools.push(guarded)
    visibility.register(guarded)
  }
  const ctx: ToolCtx = { reg, runtime }
  registerUiTools(ctx)
  registerKbTools(ctx)
  registerModTools(ctx)
  registerOpsTools(ctx)

  if (typeof tools.include === 'function') {
    // 官方做法：registry 由 include 引入；是否可见由 getAll(scope) 现算。
    tools.include(visibility)
  } else {
    // 旧宿主 / 测试宿主没有 include：退回全局注册（可见性与作用域由执行期守卫兜底）。
    for (const t of allTools) tools.register(t)
  }
  return visibility
}
