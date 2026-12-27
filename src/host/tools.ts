/**
 * Agent 工具注册（总调度）。
 *
 * 25 个工具按领域拆到 `tools/ui.ts`（基础查询/上下文/体检/术语回流）、
 * `tools/kb.ts`（规则/冲突/版本/审核/候选/反馈/变更）、
 * `tools/mod.ts`（界面域/版本对比/档案/自动流水线）、
 * `tools/ops.ts`（多库/导入导出/备份/设置）。
 *
 * 本文件只保留：作用域守卫、会话可见性 `when`、工具清单与调度。
 */
import { isHandianActive } from './activation.ts'
import { resolveScope, ScopeError, cwdFromExec } from './scope.ts'
import { type Runtime } from './index.ts'
import { type ToolDef, type ToolCtx, policyOf } from './tools/shared.ts'
import { registerUiTools } from './tools/ui.ts'
import { registerKbTools } from './tools/kb.ts'
import { registerModTools } from './tools/mod.ts'
import { registerOpsTools } from './tools/ops.ts'

export type { ToolDef } from './tools/shared.ts'

export function registerTools(
  tools: {
    register: (
      tool: unknown,
      options?: { when?: (c: { agent?: unknown }) => boolean | Promise<boolean> },
    ) => () => void
  },
  runtime: () => Runtime,
): void {
  const guard = (t: ToolDef): ToolDef => {
    const policy = policyOf(t.name)
    const orig = t.execute
    return {
      ...t,
      async execute(args, exec) {
        if (!cwdFromExec(exec)) return orig(args, exec)
        let scope: ReturnType<typeof resolveScope> | null = null
        try {
          scope = resolveScope(exec, runtime().paths)
        } catch {
          scope = null
        }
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
        return orig(args, exec)
      },
    }
  }
  const reg = (t: ToolDef): void => {
    tools.register(guard(t), { when: (c) => isHandianActive(c?.agent) })
  }
  const ctx: ToolCtx = { reg, runtime }
  registerUiTools(ctx)
  registerKbTools(ctx)
  registerModTools(ctx)
  registerOpsTools(ctx)
}
