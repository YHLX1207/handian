/**
 * HTTP 路由 · mod 领域（由 route.ts 的 buildRoutes 调度）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { projectRoot } from '../paths.ts'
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
        // 相对路径：先按项目根解析（如 已上传/xxx.json），不存在再退回源目录（裸文件名）
        const root = projectRoot(r.paths)
        const full = (f: string): string => {
          if (path.isAbsolute(f)) return f
          const direct = path.join(root, f)
          if (fs.existsSync(direct)) return direct
          return path.join(modscanSourceDir(r.paths), f)
        }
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

    {
      method: 'POST',
      path: '/handian/api/moddiff',
      /**
       * 人工校对辅助：把「升级复核」里改过的译文写成一个**新版本完整副本**。
       *
       * 只写 `待审查/新译` 或 `待审查/回流`；不覆盖旧文件、不写 `已上传`。
       * 请求体：{ old, new, edits: { key: zh }, outName? }
       *   · 以 `new` 的原文结构为准（mods/domains/keys 原样）
       *   · 只替换 edits 里给出的 key 的 `Translated_zh-CN`
       *   · 输出到 `待审查/新译/<basename(new)>`（同名已存在则加 `_校对` 后缀，不覆盖）
       */
      handler: (_req, body) => {
        const r = rt()
        const oldFile = String(body?.old ?? '')
        const newFile = String(body?.new ?? '')
        const edits = (body?.edits ?? {}) as Record<string, unknown>
        if (!oldFile || !newFile) return { ok: false, error: '需要 old 与 new' }
        // 相对路径先按项目根解析（允许「已上传/xxx.json」「待处理/新译/xxx.json」），
        // 不存在再退回源目录（允许只写裸文件名）
        const root = projectRoot(r.paths)
        const full = (f: string): string => {
          if (path.isAbsolute(f)) return f
          const direct = path.join(root, f)
          if (fs.existsSync(direct)) return direct
          return path.join(modscanSourceDir(r.paths), f)
        }
        const nf = full(newFile)
        try {
          // 先做一次纯事实对比，保证 old/new 可解析，并确认只接受「新版本里存在的 key」
          const d = modDiffVersions(full(oldFile), nf)
          const known = new Set<string>([
            ...d.changed.map((c) => c.key),
            ...d.added.map((a) => a.key),
            ...d.unchangedKeys,
          ])
          const raw = fs.readFileSync(nf, 'utf8').replace(/^\uFEFF/, '')
          const data = JSON.parse(raw) as Record<string, Record<string, Record<string, Record<string, unknown>>>>
          let applied = 0
          const unknown: string[] = []
          for (const [key, zh] of Object.entries(edits)) {
            if (!known.has(key)) { unknown.push(key); continue }
            const text = String(zh ?? '')
            for (const modVal of Object.values(data)) {
              if (!modVal || typeof modVal !== 'object') continue
              for (const domVal of Object.values(modVal)) {
                if (!domVal || typeof domVal !== 'object') continue
                const leaf = (domVal as Record<string, any>)[key]
                if (leaf && typeof leaf === 'object') {
                  leaf['Translated_zh-CN'] = text
                  applied++
                }
              }
            }
          }
          if (!applied) return { ok: false, error: '没有可写的改动（edits 里的 key 在新版本里都不存在）', unknown }
          const base = path.basename(nf)
          const outDir = path.join(projectRoot(r.paths), '待审查', '新译')
          fs.mkdirSync(outDir, { recursive: true })
          let outName = String(body?.outName || base)
          if (!outName.endsWith('.json')) outName += '.json'
          outName = path.basename(outName)
          let outPath = path.join(outDir, outName)
          if (fs.existsSync(outPath)) outPath = path.join(outDir, outName.replace(/\.json$/i, '_校对.json'))
          fs.writeFileSync(outPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
          return {
            ok: true, output: outPath, applied, keys: Object.keys(edits).length,
            unknown, diff: { changed: d.changed.length, added: d.added.length, removed: d.removed.length },
          }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'MODDIFF_WRITE_FAILED' }
        }
      },
    },
  ]
}
