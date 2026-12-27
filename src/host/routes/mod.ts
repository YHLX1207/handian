/**
 * HTTP 路由 · mod 领域（由 route.ts 的 buildRoutes 调度）。
 */
import path from 'node:path'
import { scanAll as modscanAll, scanFile as modscanFile, sourceDir as modscanSourceDir } from '../modscan.ts'
import { diffVersions as modDiffVersions } from '../moddiff.ts'
import { coverage as modProfileCoverage, draftProfile as modProfileDraft } from '../modprofile.ts'
import type { Runtime } from '../index.ts'
import type { RouteSpec } from '../route.ts'
export function routes_mod(rt: () => Runtime, q: (req: { query?: Record<string, string> }, k: string) => string): RouteSpec[] {
  return [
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
      path: '/handian/api/moddiff',
      /**
       * 模组升级的**纯事实**对比：哪些 key 英文变了（带旧译文）、新增、删除。
       * 不调用任何模型 —— 2026-12-23 起汉典不再内置 LLM。
       */
      handler: (req) => {
        const r = rt()
        const a = q(req, 'old')
        const b = q(req, 'new')
        if (!a || !b) return { ok: false, error: '需要 old 与 new' }
        const full = (f: string): string =>
          path.isAbsolute(f) ? f : path.join(modscanSourceDir(r.paths), f)
        try {
          return { ok: true, ...modDiffVersions(full(a), full(b)) }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'MODDIFF_FAILED' }
        }
      },
    },

    {
      method: 'GET',
      path: '/handian/api/modprofile',
      /**
       * 模组档案覆盖检查 / 事实生成（不调模型）。
       *
       * `?action=coverage` 列在办模组与档案状态；`?action=draft&file=...&dryRun=1`
       * 生成正文预览。写候选走 POST（与 `hd_modprofile` 共用实现）。
       */
      handler: (req) => {
        const r = rt()
        const act = q(req, 'action') || 'coverage'
        try {
          if (act === 'coverage') return { ok: true, ...modProfileCoverage(r.paths) }
          if (act === 'draft') {
            const file = q(req, 'file')
            if (!file) return { ok: false, error: 'draft 需要 file' }
            const out = modProfileDraft(r.db, r.paths, file, {
              dryRun: q(req, 'dryRun') !== '0', actor: 'web',
            })
            return { ok: true, ...out }
          }
          return { ok: false, error: `未知 action：${act}` }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: (e as { code?: string }).code ?? 'MODPROFILE_FAILED' }
        }
      },
    },

    {
      method: 'POST',
      path: '/handian/api/modprofile',
      handler: (_req, body) => {
        const r = rt()
        const file = String(body?.file ?? '')
        if (!file) return { ok: false, error: '需要 file' }
        try {
          const out = modProfileDraft(r.db, r.paths, file, {
            dryRun: body?.dryRun === true, force: body?.force === true, actor: 'web',
          })
          return { ok: true, ...out }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: (e as { code?: string }).code ?? 'MODPROFILE_FAILED' }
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
          const { runAuto } = await import('./automode.ts')
          const out = await runAuto(
            r.paths,
            {
              file: String(body?.file ?? ''),
              dryRun: body?.dryRun !== false,
              polish: body?.polish !== false,
              targetDir: dir,
            },
          )
          return {
            ok: out.ok,
            written: out.passport.written,
            output: out.output,
            passport: out.passport,
            text: out.text,
          }
        } catch (e) {
          const err = e as Error & { code?: string }
          return { ok: false, error: err.message.slice(0, 400), code: err.code }
        }
      },
    },
  ]
}
