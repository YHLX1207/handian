/**
 * 工具注册共享设施：`reg` 的上下文类型 + 常用辅助。
 *
 * `tools.ts` 保留作用域守卫与总调度；各领域模块（`ui.ts` / `kb.ts` / `mod.ts` / `ops.ts`）
 * 只声明"有哪些工具"，通过 `ToolContext` 拿到 `reg`、`runtime` 与公共辅助。
 *
 * 为什么要拆：原 `tools.ts` 一文件 1442 行、25 个工具平铺，review 困难。
 */
import path from 'node:path'
import type { Runtime } from '../index.ts'
import { OUTSIDE_POLICY } from './policy.ts'

export interface ToolDef {
  name: string
  description: string
  isConcurrencySafe?: () => boolean
  parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => unknown }
  execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown>
}

export function text(value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

export const OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_a: unknown, v: unknown) => text(v),
}

/** 把字符串参数安全取出。 */
export function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback
}
export function num(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

export interface ToolCtx {
  /** 注册一个工具（已包作用域守卫与会话可见性）。 */
  reg: (t: ToolDef) => void
  runtime: () => Runtime
}

export function policyOf(name: string): 'empty' | 'deny' {
  return OUTSIDE_POLICY[name] ?? 'deny'
}

/**
 * 路径边界闸（2026-12-23）：`hd_export` 的 `out` / `hd_import` 的 `file`
 * 只允许写/读**知识库根、项目根、系统临时目录**之内。
 *
 * 为什么：这两个参数早先接受任意绝对路径（`C:\Windows\...`、`~/.ssh/...`），
 * 虽然插件是本机可信工具，但「模型说导出到某路径」就把任意文件写掉/读进来，
 * 属于不必要的攻击面。越界一律 `PATH_FORBIDDEN`。
 */
export function assertSafePath(p: string, allowedRoots: string[]): void {
  const abs = path.resolve(p)
  const ok = allowedRoots.some((root) => {
    const r = path.resolve(root).replace(/[\\/]+$/, '')
    return abs === r || abs.startsWith(r + path.sep)
  })
  if (!ok) {
    throw Object.assign(new Error(`路径越界：${abs}（只允许在知识库、项目或系统临时目录内）`), {
      code: 'PATH_FORBIDDEN',
    })
  }
}
