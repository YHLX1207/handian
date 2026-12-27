/**
 * HTTP 路由：给内嵌面板（client.js）取数据用。
 *
 * 为什么需要它
 * ------------
 * Client 插件跑在浏览器里，拿不到 Node 的 SQLite。它必须通过 HTTP 向宿主要数据。
 * 汉典挂在 `/handian/api/*`。
 *
 * 桌面版可能没有 webServer 服务——那就**静默跳过**，不影响工具能力。
 * 面板会显示「宿主未注册路由」而不是假装有数据。
 *
 * 2026-12-27：41 条路由按领域拆到 `routes/{panel,review,kb,mod}.ts`，
 * 本文件只保留 `RouteSpec` 类型与 `buildRoutes` 调度。
 */
import type { Runtime } from './index.ts'
import { routes_panel } from './routes/panel.ts'
import { routes_review } from './routes/review.ts'
import { routes_kb } from './routes/kb.ts'
import { routes_mod } from './routes/mod.ts'

export interface RouteSpec {
  method: 'GET' | 'POST'
  path: string
  handler: (
    req: { query?: Record<string, string> },
    body?: Record<string, unknown>,
  ) => unknown
}

/** 全部 API。返回纯数据，由 webServer 负责序列化。 */
export function buildRoutes(rt: () => Runtime, ctx?: unknown): RouteSpec[] {
  const q = (req: { query?: Record<string, string> }, k: string): string =>
    String(req.query?.[k] ?? '')
  void ctx
  return [
    ...routes_panel(rt, q),
    ...routes_review(rt, q),
    ...routes_kb(rt, q),
    ...routes_mod(rt, q),
  ]
}
