/**
 * HTTP 路由 · review 领域（由 route.ts 的 buildRoutes 调度）。
 */
import path from 'node:path'
import { approve, autoApproveEligible, bulk, conflictView, counts, createProposal, getProposal, listProposals, logEntries, reject, resolveConflict, unreject } from '../review.ts'
import { renderText as renderDiff } from '../diffview.ts'
import { listVersions, restore, structuredVersions } from '../docvers.ts'
import type { Runtime } from '../index.ts'
import type { RouteSpec } from '../route.ts'
export function routes_review(rt: () => Runtime, q: (req: { query?: Record<string, string> }, k: string) => string): RouteSpec[] {
  return [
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
          ? (body.ids as unknown[]).map(String).filter(Boolean)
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
            const raw = (body?.payload ?? {}) as Record<string, unknown>
            if (typeof raw.body !== 'string' || !raw.body.trim()) {
              return { ok: false, error: 'propose 需要 payload.body（不能为空）' }
            }
            if (body?.create === true) {
              // 新建：P6 要求必须有来源，否则不进库
              const srcs = Array.isArray(raw.sources) ? (raw.sources as unknown[]) : []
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
              } as never, {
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
                ...(Array.isArray(raw.sources) ? { sources: raw.sources as never } : {}),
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
            const id = ids[0]!
            if (act === 'approve') {
              const p = approve(r.db, r.paths, id, { ...(note ? { note } : {}), actor: 'web' })
              return { ok: true, proposal: p, counts: counts(r.db) }
            }
            const p = reject(r.db, id, note, 'web')
            return { ok: true, proposal: p, counts: counts(r.db) }
          }
          if (act === 'auto') {
            // 按当前设置判断是否够格（够格才批，不够格说明原因）
            const id = ids[0]!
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
            const out = { done: [] as string[], failed: [] as Array<{ id: string; why: string }> }
            for (const id of ids) {
              try {
                unreject(r.db, id, note ?? '', 'web')
                out.done.push(id)
              } catch (e) {
                out.failed.push({ id, why: (e as Error).message })
              }
            }
            return { ok: true, ...out, counts: counts(r.db) }
          }
          return { ok: false, error: `未知动作：${act}（approve / reject / unreject / auto / propose）` }
        } catch (e) {
          return {
            ok: false,
            error: (e as Error).message,
            code: (e as { code?: string }).code ?? 'REVIEW_FAILED',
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
            const d = v.diff as { hunks: unknown[] }
            return {
              ok: true,
              text: renderDiff(
                (v.current as { body: string }).body,
                (v.proposed as { body: string }).body,
                (v.current as { title?: string }).title ?? '当前',
                '候选',
              ),
              diff: d,
            }
          }
          return { ok: true, ...v }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'REVIEW_ERROR' }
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
            ...(mode ? { mode: mode as 'keep_current' | 'use_proposed' | 'merge' } : {}),
            ...(body?.body !== undefined ? { body: body.body } : {}),
            note: String(body?.note ?? '面板冲突处理'),
            actor: 'web',
            ...(body?.title ? { title: String(body.title) } : {}),
          })
          return { ok: true, ...out, counts: counts(r.db) }
        } catch (e) {
          return {
            ok: false,
            error: (e as Error).message,
            code: (e as { code?: string }).code ?? 'REVIEW_CONFLICT',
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
            return { ok: false, error: (e as Error).message }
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
          return { ok: false, error: (e as Error).message, code: 'VERSION_RESTORE_FAILED' }
        }
      },
    },
  ]
}
