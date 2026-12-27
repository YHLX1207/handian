/**
 * 工具注册 · mod 领域（由 `tools.ts` 的 registerTools 调度）。
 */
import { runScan } from '../scan.ts'
import { scanAll, scanFile, sourceDir as modSourceDir } from '../modscan.ts'
import { diffVersions as modDiffVersions } from '../moddiff.ts'
import { coverage as modProfileCoverage, draftProfile as modProfileDraft } from '../modprofile.ts'
import { runAuto } from '../automode.ts'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { type ToolCtx, OUTPUT, str, num } from './shared.ts'
import { assertSafePath } from './shared.ts'
import { findCheckScript } from '../automode.ts'

export function registerModTools(ctx: ToolCtx): void {
  const { reg, runtime } = ctx
  // ── 待汉化：界面域与撞词 ───────────────────────────────────────
  reg({
    name: 'hd_modscan',
    description:
      '扫原始模组 JSON：**界面域分布**、翻译进度（已译/未译）、' +
      '**跨域撞词**（同一英文出现在多个域 → 翻译前必须先查语料）、' +
      '以及**同英文不同译文**（语境分化的实证，可直接喂术语域模型）。' +
      '翻译某个模组前先跑它，能预判哪些词会踩语境坑。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        file: { type: 'string', description: '只扫这个待处理文件（留空=全部）' },
        variants: { type: 'boolean', description: '只看「同英文不同译文」' },
        limit: { type: 'number', description: '跨域撞词/分化列表各返回几条，默认 30' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const limit = num(args.limit, 30)
      const file = str(args.file)
      try {
        if (file) {
          const full = path.isAbsolute(file) ? file : path.join(modSourceDir(rt.paths), file)
          const r = scanFile(full)
          return {
            ok: true,
            file: path.basename(full),
            totals: r.totals,
            mods: r.mods.slice(0, 20).map((m) => ({
              mod: m.mod, entries: m.entries, translated: m.translated, missing: m.missing,
              domains: m.domains.map((d) => ({
                domain: d.domain, entries: d.entries,
                translated: d.translated, missing: d.missing,
                frequent: d.frequent.slice(0, 5).map((f) => f.en),
              })),
            })),
            crossDomain: r.crossDomain.slice(0, limit),
            sameEnDiffZh: r.sameEnDiffZh.slice(0, limit),
            errors: r.errors,
          }
        }
        const all = scanAll(rt.paths)
        if (args.variants === true) {
          return {
            ok: true,
            files: all.files,
            total: all.sameEnDiffZh.length,
            sameEnDiffZh: all.sameEnDiffZh.slice(0, limit),
          }
        }
        return {
          ok: true,
          files: all.files,
          totals: all.totals,
          byFile: all.byFile,
          crossDomain: all.crossDomain.slice(0, limit),
          sameEnDiffZh: all.sameEnDiffZh.slice(0, limit),
          errors: all.errors,
          hint: 'crossDomain 是**候选**（常用词也会跨域）；sameEnDiffZh 才是语境外化的实证',
        }
      } catch (e) {
        return { ok: false, error: { code: 'MODSCAN_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 模组升级：纯事实对比（不调模型）──────────────────────────────
  reg({
    name: 'hd_moddiff',
    description:
      '对比同一模组的两个版本，列出**英文原文变了的 key**（带旧译文）、新增 key、删除 key。' +
      '全是事实计算，不调用任何模型；「旧译文是否仍适用」由当前会话 agent 或人判断。' +
      '参数是文件名（相对待处理/新译、待处理/回流等源目录）或绝对路径。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        old: { type: 'string', description: '旧版本文件名或路径' },
        new: { type: 'string', description: '新版本文件名或路径' },
      },
      required: ['old', 'new'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const o = str(args.old)
      const n = str(args.new)
      if (!o || !n) return { ok: false, error: '需要 old 与 new' }
      const dir = modSourceDir(rt.paths)
      const full = (f: string): string => (path.isAbsolute(f) ? f : path.join(dir, f))
      try {
        return { ok: true, ...modDiffVersions(full(o), full(n)) }
      } catch (e) {
        return { ok: false, error: { code: 'MODDIFF_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 模组档案：事实生成 / 覆盖检查（不调模型）────────────────────
  reg({
    name: 'hd_modprofile',
    description:
      '模组档案工具（**只写事实，不写推断**）。' +
      '`action=coverage`：列出所有在办模组，以及它们**有没有可用档案**' +
      '（与 `hd_prep` 同一判据：文件名或标题行含 workshop id）。' +
      '`action=draft`：按成果文件生成档案候选 —— 条目数/界面域/术语库已声明译法/' +
      '原版语料查不到的英文/本文件内多译/跨文件分歧/**核心设定（译文实证）**，' +
      '全部是可核对的事实（题材按词频判断、按界面域列代表条目，不编剧情）。' +
      '已有同 id 档案时走 `update` 候选（不覆盖）。`dryRun` 只回正文不建候选。' +
      '**这是汉典维护工作的一部分**：每轮收尾应让覆盖率 100%，且每篇档案都有核心设定。' +
      '目录职责见 `00_索引/知识库结构说明.md`。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', description: 'coverage（默认，看覆盖）/ draft（生成候选）' },
        file: { type: 'string', description: 'draft 时的成果文件（相对项目根或绝对路径）' },
        dryRun: { type: 'boolean', description: '只回正文、不建候选（默认 true 对 draft 生效前先预览）' },
        force: { type: 'boolean', description: '正文与现有档案一致时也提交候选' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = str(args.action) || 'coverage'
      try {
        if (act === 'coverage') {
          const c = modProfileCoverage(rt.paths)
          return {
            ok: true,
            ...c,
            note: c.missing + c.draft > 0
              ? `还有 ${c.missing + c.draft} 个在办模组没有可用档案 —— 用 action=draft 逐个补`
              : '全部在办模组都有可用档案',
          }
        }
        if (act === 'draft') {
          const f = str(args.file)
          if (!f) return { ok: false, error: 'draft 需要 file' }
          const out = modProfileDraft(rt.db, rt.paths, f, {
            dryRun: args.dryRun === true,
            force: args.force === true,
            actor: 'agent',
          })
          return {
            ok: true,
            ...out,
            note: out.dryRun
              ? '预演：正文见 body。确认后加 dryRun:false 建候选（走审核）'
              : out.proposal
                ? `已建 ${out.action} 候选 ${out.proposal}，批准后生效`
                : (out.why ?? '未提交候选'),
          }
        }
        return { ok: false, error: `未知 action：${act}（coverage / draft）` }
      } catch (e) {
        return {
          ok: false,
          error: {
            code: (e as { code?: string }).code ?? 'MODPROFILE_FAILED',
            message: (e as Error).message,
          },
        }
      }
    },
  })

  // ── 自动汉化流水线（2026-12-09 新增）──────────────────────────
  /**
   * 这是「几乎全自动」的入口。
   *
   * 与其它工具的关键差别：**它有严格的自主边界**——
   *   · 默认 `dryRun: true`（预演），要显式传 `dryRun: false` 才落盘
   *   · 只写 `待审查`（`胡化成果/待审查`），`待上传`/`已上传` 永不动
   *   · 落盘前必须过 `check.py`，跑不过就整批不写
   *   · 纯确定性：机械格式修正 + TM 复用 + 门禁；不生成语义译文
   */
  reg({
    name: 'hd_auto',
    description:
      '自动汉化流水线：对**一个文件**依次跑 翻译记忆复用 → 机械格式修正 → ' +
      '不变量门禁 → check.py 复检，产出一份体检护照。' +
      '**默认预演不写盘**；`dryRun:false` 才写入 `待审查`（不动 待上传/已上传）。' +
      '**定位：确定性预处理；空缺译文与语义判断仍由当前会话 agent 或人负责。**',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        file: {
          type: 'string',
          description: '目标文件，相对项目根（如 待处理/新译/3830500541.json）或绝对路径',
        },
        dryRun: {
          type: 'boolean',
          description: '预演（默认 true）。false 才写入 待审查',
        },
        polish: {
          type: 'boolean',
          description: '是否对已有译文做语感检查并给出候选（默认 true，只报不改）',
        },
        targetDir: {
          type: 'string',
    description: '写入哪个成果目录（默认按输入车道写入 待审查/新译 或 待审查/回流；不允许 已上传）',
        },
      },
      required: ['file'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const rt = runtime()
      // 写操作要过作用域检查；但 dryRun 只读，放开（否则预演也要授权）
      const willWrite = args.dryRun === false
      if (willWrite) {
        try {
          assertWritable(resolveScope(exec, rt.paths), '自动汉化写盘')
        } catch (e) {
          return { ok: false, error: { code: 'SCOPE_FORBIDDEN', message: (e as Error).message } }
        }
      }

      // 不传 targetDir 时交给 runAuto 按输入车道推断（待审查/新译 或 待审查/回流）
      const targetDir = args.targetDir ? str(args.targetDir) : undefined
      if (targetDir && (targetDir === '已上传' || targetDir.startsWith('已上传'))) {
        return {
          ok: false,
          error: {
            code: 'REFUSED_UPLOADED',
            message: '不允许自动写入「已上传」——已发布的译文只能人工修改。' +
              '如果确有需要，请先移动到「待审查」再处理。',
          },
        }
      }

      try {
        const { runAuto } = await import('./automode.ts')
        const r = await runAuto(
          rt.paths,
          {
            file: str(args.file),
            dryRun: args.dryRun !== false,
            polish: args.polish !== false,
            targetDir,
          },
        )
        return {
          ok: r.ok,
          written: r.passport.written,
          output: r.output,
          passport: {
            entries: r.passport.entries,
            empty: r.passport.empty,
            filled: r.passport.filled,
            fixed: r.passport.fixed,
            blocked: r.passport.blocked,
            invariants: r.passport.invariants,
            style: r.passport.style,
            checkOk: r.passport.checkOk,
            checkDetail: r.passport.checkDetail,
          },
          text: r.text,
        }
      } catch (e) {
        const err = e as Error & { code?: string }
        return {
          ok: false,
          error: { code: err.code ?? 'AUTO_FAILED', message: err.message.slice(0, 400) },
        }
      }
    },
  })}
