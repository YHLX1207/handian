/**
 * HTTP 路由 · mod 领域（由 route.ts 的 buildRoutes 调度）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { projectRoot } from '../paths.ts'
import { scanAll as modscanAll, scanFile as modscanFile, sourceDir as modscanSourceDir } from '../modscan.ts'
import { diffVersions as modDiffVersions } from '../moddiff.ts'
import { coverage as modProfileCoverage, draftProfile as modProfileDraft } from '../modprofile.ts'
import { runCheck } from '../automode.ts'
import { advise as proofreadAdvise, diffTexts as proofreadTexts } from '../proofread.ts'
import { listAuditFiles, auditFile, saveAuditFile, passAuditFile } from '../audit.ts'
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
          const d = modDiffVersions(full(a), full(b))
          let advice: unknown = null
          try { advice = proofreadAdvise(r.paths, d.changed) } catch (e) { advice = { error: (e as Error).message } }
          // 文本审查：按译文差异列条目（英文未变但译文为空/不同也能审）
          let texts: unknown = null
          try { texts = proofreadTexts(full(a), full(b)) } catch (e) { texts = { error: (e as Error).message } }
          return { ok: true, ...d, advice, texts }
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
        if (!newFile) return { ok: false, error: '需要 new（待审查文件）' }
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
          // old 为空 = 直接审 new（文本审查，无基准）；否则先做一次纯事实对比
          const hasOld = Boolean(oldFile)
          const d = hasOld
            ? modDiffVersions(full(oldFile), nf)
            : { changed: [], added: [], removed: [], unchanged: 0, unchangedKeys: [] }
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
            if (hasOld && !known.has(key)) { unknown.push(key); continue }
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
          if (!applied && Object.keys(edits).length > 0) return { ok: false, error: '没有可写的改动（edits 里的 key 在新版本里都不存在）', unknown }
          const base = path.basename(nf)
          const target = String(body?.target || '待审查/新译')
          if (!['待审查/新译', '待上传'].includes(target)) {
            return { ok: false, error: 'target 只允许 待审查/新译 或 待上传' }
          }
          // 先写到 待审查/新译（待上传时作为 check.py 的临时落点）
          const stageDir = path.join(root, '待审查', '新译')
          fs.mkdirSync(stageDir, { recursive: true })
          let outName = String(body?.outName || base)
          if (!outName.endsWith('.json')) outName += '.json'
          outName = path.basename(outName)
          let outPath = path.join(stageDir, target === '待上传' ? ('__check_' + outName) : outName)
          if (fs.existsSync(outPath)) outPath = path.join(stageDir, outName.replace(/\.json$/i, '_校对.json'))
          fs.writeFileSync(outPath, JSON.stringify(data, null, 2) + '\n', 'utf8')
          const diff = { changed: d.changed.length, added: d.added.length, removed: d.removed.length }
          if (target !== '待上传') {
            return { ok: true, output: outPath, applied, keys: Object.keys(edits).length, unknown, diff }
          }
          // 待上传：先过 check.py 门禁，再把临时文件移到 待上传
          const gate = runCheck(r.paths, outPath)
          if (gate.ok !== true) {
            try { fs.unlinkSync(outPath) } catch { /* ignore */ }
            return { ok: false, error: 'check.py 未通过，未进入 待上传', code: 'CHECK_FAILED', gate, unknown, diff }
          }
          const dstDir = path.join(root, '待上传')
          fs.mkdirSync(dstDir, { recursive: true })
          const dst = path.join(dstDir, base)
          try {
            if (fs.existsSync(dst)) {
              const a = fs.readFileSync(outPath); const b = fs.readFileSync(dst)
              if (a.equals(b)) {
                fs.unlinkSync(outPath)
                return { ok: true, already: true, output: dst, applied, gate, unknown, diff }
              }
              fs.unlinkSync(outPath)
              return { ok: false, error: '待上传已有同名但内容不同的文件，未覆盖', code: 'TARGET_EXISTS', gate }
            }
            fs.renameSync(outPath, dst)
            // 待审查原件消费：new 来自 待审查 且内容一致时删除（避免 待审查 里留旧版）
            let consumed = false
            if (body?.consume === true && /^待审查\//.test(newFile)) {
              try {
                const srcNew = full(newFile)
                if (fs.existsSync(srcNew) && fs.readFileSync(srcNew).equals(fs.readFileSync(dst))) {
                  fs.unlinkSync(srcNew); consumed = true
                }
              } catch { /* 消费失败不影响结果 */ }
            }
            return { ok: true, promoted: true, output: dst, applied, gate, unknown, diff, consumed }
          } catch (e) {
            return { ok: false, error: (e as Error).message, code: 'PROMOTE_FAILED', gate }
          }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'MODDIFF_WRITE_FAILED' }
        }
      },
    },

    {
      method: 'GET',
      path: '/handian/api/moddiff/pairs',
      /**
       * 自动发现「待审查文件 + 参照基准」对：
       *   · 待审查：待审查/新译、待审查/回流 里的 JSON（待审对象，审查通过会进待上传）
       *   · 参照基准：同名文件在 待处理/新译|回流（原文，用于看新译）> 已上传（上一版，用于看升级变化）
       * 返回 { pairs: [{ name, new, old, baseline }] }（new = 待审查文件）。
       */
      handler: () => {
        const r = rt()
        const root = projectRoot(r.paths)
        const list = (rel: string): string[] => {
          try {
            const dir = path.join(root, rel)
            if (!fs.existsSync(dir)) return []
            return fs.readdirSync(dir).filter((n) => n.endsWith('.json'))
          } catch { return [] }
        }
        const newLanes = ['待审查/新译', '待审查/回流']
        const baselines = ['待处理/新译', '待处理/回流', '已上传', '待上传']
        const pairs: Array<{ name: string; old: string; new: string; baseline: string }> = []
        for (const nl of newLanes) {
          for (const name of list(nl)) {
            let old = ''
            let baseline = ''
            for (const bl of baselines) {
              if (list(bl).includes(name)) { old = bl + '/' + name; baseline = bl; break }
            }
            pairs.push({ name, old, new: nl + '/' + name, baseline })
          }
        }
        return { ok: true, pairs }
      },
    },

    {
      method: 'GET',
      path: '/handian/api/audit/list',
      /** 待审查文件清单（带条目数 / 已译 / check.py 摘要）。 */
      handler: () => {
        try {
          const r = rt()
          return { ok: true, files: listAuditFiles(r.paths) }
        } catch (e) { return { ok: false, error: (e as Error).message } }
      },
    },
    {
      method: 'GET',
      path: '/handian/api/audit',
      /** 审一个待审查文件：`?file=待审查/新译/xxx.json` → 条目 + 标记 + check.py 命中。 */
      handler: (req) => {
        const r = rt()
        const file = String(q(req, 'file') || '')
        if (!file) return { ok: false, error: '需要 file（如 待审查/新译/xxx.json）' }
        try {
          const out = auditFile(r.paths, file)
          if (!out.ok) return out
          return { ok: true, ...out }
        } catch (e) { return { ok: false, error: (e as Error).message } }
      },
    },
    {
      method: 'POST',
      path: '/handian/api/audit',
      /**
       * 审查动作：
       *   · `{ action:'save', file, edits }` —— 保存修改并复检（写回待审查文件）
       *   · `{ action:'pass', file, edits }` —— 保存修改 → check.py 门禁 → 通过才移入 待上传
       */
      handler: (_req, body) => {
        const r = rt()
        const act = String(body?.action ?? '')
        const file = String(body?.file ?? '')
        const edits = (body?.edits && typeof body.edits === 'object') ? body.edits as Record<string, unknown> : {}
        if (!file) return { ok: false, error: '需要 file' }
        try {
          if (act === 'save') {
            const out = saveAuditFile(r.paths, file, edits)
            return { ...out, ok: Boolean(out.ok) }
          }
          if (act === 'pass') {
            const out = passAuditFile(r.paths, file, edits)
            return { ...out, ok: Boolean(out.ok) }
          }
          return { ok: false, error: '未知 action：' + act + '（save / pass）' }
        } catch (e) { return { ok: false, error: (e as Error).message } }
      },
    },

    {
      method: 'GET',
      path: '/handian/api/stage/list',
      /**
       * 列出阶段目录里的 JSON（校对/发布流水线用）。
       * `stage` 只允许投稿/待上传三条：待审查/新译、待审查/回流、待上传。
       */
      handler: (req) => {
        const r = rt()
        const root = projectRoot(r.paths)
        const allowed = ['待处理/新译', '待处理/回流', '待审查/新译', '待审查/回流', '待上传', '已上传']
        const stage = String(q(req, 'stage') || '待审查/新译')
        if (!allowed.includes(stage)) return { ok: false, error: '不允许的阶段：' + stage }
        const dir = path.join(root, stage)
        const files: Array<{ name: string; size: number; at: string }> = []
        try {
          if (fs.existsSync(dir)) {
            for (const name of fs.readdirSync(dir)) {
              if (!name.endsWith('.json')) continue
              const st = fs.statSync(path.join(dir, name))
              files.push({ name, size: st.size, at: st.mtime.toISOString() })
            }
          }
        } catch (e) { return { ok: false, error: (e as Error).message } }
        files.sort((a, b) => b.at.localeCompare(a.at))
        return { ok: true, stage, files }
      },
    },

    {
      method: 'POST',
      path: '/handian/api/stage/promote',
      /**
       * 人工审查通过 → 待上传。
       *
       * 只接受「待审查/新译」「待审查/回流」里的 .json；
       * 先跑 check.py（门禁），通过后**移动**到 待上传；
       * 目标已存在且内容不同 → 拒绝（不静默覆盖）。失败会留下原文件。
       */
      handler: (_req, body) => {
        const r = rt()
        const root = projectRoot(r.paths)
        const rel = String(body?.file || '').replace(/\\/g, '/').replace(/^\/+/, '')
        const lanes = ['待审查/新译', '待审查/回流']
        const lane = lanes.find((x) => rel.startsWith(x + '/'))
        if (!lane) return { ok: false, error: '只接受 待审查/新译 或 待审查/回流 下的文件' }
        const src = path.join(root, lane, path.basename(rel))
        if (!fs.existsSync(src)) return { ok: false, error: '文件不存在：' + rel }
        const gate = runCheck(r.paths, src)
        if (gate.ok !== true) {
          return {
            ok: false, error: '审查未通过（check.py 有 error），未移动', code: 'CHECK_FAILED',
            gate, from: rel,
          }
        }
        const dstDir = path.join(root, '待上传')
        fs.mkdirSync(dstDir, { recursive: true })
        const dst = path.join(dstDir, path.basename(src))
        try {
          if (fs.existsSync(dst)) {
            const a = fs.readFileSync(src); const b = fs.readFileSync(dst)
            if (!a.equals(b)) {
              return { ok: false, error: '待上传已有同名但内容不同的文件，未覆盖', code: 'TARGET_EXISTS', from: rel, to: path.relative(root, dst).replace(/\\/g, '/') }
            }
            fs.unlinkSync(src)
            return { ok: true, moved: false, already: true, gate, from: rel, to: path.relative(root, dst).replace(/\\/g, '/') }
          }
          fs.renameSync(src, dst)
          return { ok: true, moved: true, gate, from: rel, to: path.relative(root, dst).replace(/\\/g, '/') }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'PROMOTE_FAILED', gate }
        }
      },
    },
  ]
}
