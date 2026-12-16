/**
 * Agent 工具注册。
 *
 * 形态对齐 DSH 官方 tool 定义：原生 JSON Schema 的 `parameters`，
 * `{ schema, render }` 的 `output`，`execute(args, exec)` 里拿执行上下文。
 * 只读工具标 `isConcurrencySafe`，让宿主可以并发调用。
 *
 * 汉化专用能力（KnowHub 没有的）都在这里暴露：
 *   hd_prep 单文件上下文包 / hd_look 三源对照 / hd_scan 体检 /
 *   hd_incremental 指纹增量 / hd_learn 术语回流
 */
import { allSlugs, getDoc, stats } from './store.ts'
import { search, snippet } from './search.ts'
import { resolveScope, assertWritable, ScopeError, cwdFromExec } from './scope.ts'
import { runScan } from './scan.ts'
import { buildPrep, renderPrep } from './prep.ts'
import { look, renderLook } from './look.ts'
import { mine, renderLearn, appendToManual, rebuildTerms as learnRebuildTerms } from './learn.ts'
import { runIncremental, incrementalStatus, resetIncremental } from './incremental.ts'
import { isHandianActive } from './activation.ts'
import { counts, conflictView, createProposal, getProposal, listProposals, resolveConflict, unreject } from './review.ts'
import { listVersions, structuredVersions } from './docvers.ts'
import { getTask, listTasks, cancelTask, retryTask, stats as taskStats } from './tasks.ts'
import {
  add as feedbackAdd,
  currentSentiment as feedbackSentiment,
  recent as feedbackRecent,
  stats as feedbackStats,
} from './feedback.ts'
import {
  peek as changePeek,
  reset as changeReset,
  snapshot as changeSnapshot,
  stats as changeStats,
} from './changes.ts'
import {
  add as kbsAdd,
  list as kbsList,
  remove as kbsRemove,
  searchMulti as kbsSearch,
  setDefault as kbsSetDefault,
  stats as kbsStats,
} from './kbs.ts'
import {
  run as distillRun,
  runs as distillRuns,
  stats as distillStats,
} from './distill.ts'
import {
  describe as describeSettings,
  read as readSettings,
  reset as resetSettings,
  write as writeSettings,
} from './settings.ts'
import {
  exportAllJson,
  exportAllMd,
  exportDocMd,
  exportToFile,
  importDocs,
} from './transfer.ts'
import fs from 'node:fs'
import path from 'node:path'
import { resetRuntime, type Runtime } from './index.ts'
import {
  draftProfile as modDraftProfile,
  draftable as modDraftable,
  diffVersions as modDiffVersions,
  reviewUpgrade as modReviewUpgrade,
} from './moddraft.ts'
import { renderRules, rulesTable } from './rules.ts'
import {
  listCalls as llmListCalls,
  renderUsage as llmRenderUsage,
  usageStats as llmUsageStats,
} from './llm.ts'
import {
  scanAll,
  scanFile,
  sourceDir as modSourceDir,
} from './modscan.ts'
import {
  createBackup as backupCreate,
  listBackups as backupList,
  previewBackup as backupPreview,
  pruneBackups as backupPrune,
  restoreBackup as backupRestore,
} from './storage.ts'

/** 读文件（工具里用，出错交给调用方处理）。 */
function fsRead(p: string): string {
  return fs.readFileSync(p, 'utf8')
}

/** 写文件（先建目录）。 */
function fsWrite(p: string, text: string): void {
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, text, 'utf8')
}

interface ToolDef {
  name: string
  description: string
  isConcurrencySafe?: () => boolean
  parameters: Record<string, unknown>
  output: { schema: Record<string, unknown>; render: (args: unknown, value: unknown) => unknown }
  execute: (args: Record<string, unknown>, exec: unknown) => Promise<unknown>
}

function text(value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }]
}

const OUTPUT = {
  schema: { type: 'object', additionalProperties: true },
  render: (_a: unknown, v: unknown) => text(v),
}

/** 把字符串参数安全取出。 */
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback
}
function num(v: unknown, fallback: number): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

/**
 * 库外会话的策略（2026-10-29，参照 KnowHub 的组合）。
 *
 * 背景：DSH 的工具是**全局注册**的，别的项目的会话也会看到这 26 个 `hd_*`。
 * 只做注入隔离不够 —— agent 仍可能因为「工具列表里有 hd_ask」去调用、读到汉化知识。
 *
 * 两档（与 KnowHub 的 `knowledge_search` / `knowledge_get` 同构）：
 *   - `empty`：读类。库外返回**空结果 + 一行说明**，不报错。
 *     理由：别的项目里误调一次不该抛异常打断它，但也不该拿到内容。
 *   - `deny` ：指名访问 / 有副作用。库外抛 `SCOPE_FORBIDDEN`，与写保护同口径。
 *
 * **默认 deny**：没列出的工具一律收紧（新增工具不会被默默放行）。
 */
const OUTSIDE_POLICY: Record<string, 'empty' | 'deny'> = {
  // 检索/体检/统计 —— 库外返回空
  hd_ask: 'empty',
  hd_look: 'empty',
  hd_scan: 'empty',
  hd_list: 'empty',
  hd_stats: 'empty',
  hd_rules: 'empty',
  hd_modscan: 'empty',
  hd_llm: 'empty',
  hd_tasks: 'empty',
  hd_changes: 'empty',
  hd_versions: 'empty',
  hd_review: 'empty',
  hd_export: 'empty',
  // 其余一律 deny（hd_get / hd_prep / hd_propose / hd_incremental /
  // hd_learn / hd_moddraft / hd_distill / hd_feedback / hd_conflict /
  // hd_kb / hd_settings / hd_backup / hd_import …）
}

export function registerTools(
  tools: {
    register: (
      tool: unknown,
      options?: { when?: (c: { agent?: unknown }) => boolean | Promise<boolean> },
    ) => () => void
  },
  runtime: () => Runtime,
): void {
  /**
   * 包一层作用域拦截。放在 `reg` 里统一做，避免 26 个工具各写一遍
   * （漏一个就是一处越界）。
   *
   * ⚠️ **只在拿得到会话 cwd 时才拦**。拿不到 cwd 有两种可能：
   *   ① 非 agent 调用（单元测试、脚本直接调 `execute(args)`）；
   *   ② 宿主没给执行上下文。
   * 对 ①来说，「拦」没有安全收益（调用方是可信代码），却会让测试与脚本失效
   * —— `audit.test.mjs` 就大量这么调。真正的 agent 会话**一定有 cwd**
   * （`session.header.cwd` 在会话创建时冻结），所以放行 ① 不影响隔离效果。
   * 写操作另有 `assertWritable` 兜底，那条仍然 fail-closed。
   */
  const guard = (t: ToolDef): ToolDef => {
    const policy = OUTSIDE_POLICY[t.name] ?? 'deny'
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
  /**
   * 注册一个工具：作用域拦截 + **按会话可见性**。
   *
   * `when` 是宿主的逐步骤激活条件（`@deepseek-ai/dsh-tools` 的
   * `ToolRegistrationOptions.when`）：返回 false 时该工具
   * **既不进入工具声明，也不参与分派**。于是未 `/hd` 的会话里，
   * 这 26 个工具对模型完全不存在 —— 不占 token、不进缓存前缀。
   *
   * 状态来自会话日志折叠（见 `activation.ts`），所以重启/恢复后依然正确。
   * 直接调 `execute()`（测试、脚本、路由）不经过 `when`，行为不变。
   */
  const reg = (t: ToolDef): void => {
    tools.register(guard(t), { when: (c) => isHandianActive(c?.agent) })
  }

  // ── 检索知识 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_ask',
    description:
      '检索「汉典」——本汉化项目自有的知识库（规范、语料实证、模组档案、已知坑、裁决）。' +
      '多词按 AND 匹配（中文 2 字词也查得到，不像分词器那样失效）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '关键词，空格分隔多个词（AND）' },
        kind: { type: 'string', description: '可选：知识类型过滤' },
        limit: { type: 'number', description: '返回条数，默认 12' },
      },
      required: ['query'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args, exec) {
      const rt = runtime()
      const scope = resolveScope(exec, rt.paths)
      const q = str(args.query)
      const hits = search(rt.db, q, args.kind ? { kind: str(args.kind) } : {}, num(args.limit, 12))
      return {
        ok: true,
        scope: { cwd: scope.cwd, insideKb: scope.insideKb, note: scope.note },
        total: hits.length,
        results: hits.map((h) => ({
          slug: h.doc.slug, title: h.doc.title, kind: h.doc.kind,
          status: h.doc.status, snippet: snippet(h.doc, q), path: h.doc.path,
        })),
      }
    },
  })

  // ── 读全文 ───────────────────────────────────────────────────────
  reg({
    name: 'hd_get',
    description: '取汉典里某一篇知识的完整正文与元数据（来源证据链、状态、置信度、标签）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: { slug: { type: 'string', description: '知识 slug（文件名基名）' } },
      required: ['slug'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const doc = getDoc(rt.db, str(args.slug))
      if (!doc) return { ok: false, error: { code: 'NOT_FOUND', message: '没有这篇知识' } }
      return { ok: true, document: doc }
    },
  })

  // ── 列表 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_list',
    description: '列出汉典里的知识（可按类型/状态过滤）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        kind: { type: 'string' },
        status: { type: 'string' },
        limit: { type: 'number' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const hits = search(
        rt.db, '',
        {
          ...(args.kind ? { kind: str(args.kind) } : {}),
          ...(args.status ? { status: str(args.status) } : {}),
        },
        num(args.limit, 50),
      )
      return {
        ok: true,
        total: hits.length,
        documents: hits.map((h) => ({
          slug: h.doc.slug, title: h.doc.title, kind: h.doc.kind,
          status: h.doc.status, updatedAt: h.doc.updatedAt,
        })),
      }
    },
  })

  // ── 统计 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_stats',
    description: '汉典知识库统计：篇数、按类型分布、正文体积、库路径。',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute() {
      const rt = runtime()
      return { ok: true, ...stats(rt.db, rt.paths), slugs: allSlugs(rt.db).length }
    },
  })

  // ── 单文件上下文包（动文件前必跑）───────────────────────────────
  reg({
    name: 'hd_prep',
    description:
      '**动某个译文文件之前先跑这个**：一次拿全该文件的上下文——' +
      '它属于哪个模组、该模组档案里的关键术语与已知坑、相关硬规则、' +
      '原版语料里查不到的英文、以及可复用的既有译法（已排除本文件自指）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        file: { type: 'string', description: '源 json 路径（待处理/新译/ 或 待处理/回流/ 下）' },
        text: { type: 'boolean', description: '返回可读文本而非 JSON，默认 true' },
      },
      required: ['file'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      try {
        const pack = buildPrep(rt.paths, str(args.file))
        if (args.text === false) return { ok: true, pack }
        return { ok: true, text: renderPrep(pack), entries: pack.file.entries, mods: pack.mods }
      } catch (e) {
        return { ok: false, error: { code: 'PREP_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 三源对照 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_look',
    description:
      '查一个英文词的三方依据：原版官中语料怎么译、术语库怎么规定、我们自己以前怎么译。' +
      '判据优先级：原版实证 > 规范示例 > 推理。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要查的英文（或中文）' },
        raw: { type: 'boolean', description: '返回结构化 JSON 而非文本，默认 false' },
      },
      required: ['text'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const r = look(rt.paths, str(args.text))
      if (args.raw === true) return { ok: true, ...r }
      return { ok: true, text: renderLook(r), verdict: r.verdict }
    },
  })

  // ── 体检 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_scan',
    description:
      '数据体检：读全部译文跑检查器。**R19 跨文件一英多译**（check.py 的 R12 只查同一文件内，' +
      '跨文件是它查不到的）+ 依据覆盖率。约 150 ms。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        top: { type: 'number', description: '每项发现列几条明细，默认 8' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const r = runScan(rt.paths)
      const top = num(args.top, 8)
      return {
        ok: true,
        at: r.at, elapsedMs: r.elapsedMs, entries: r.entries, files: r.files,
        findings: r.findings.map((f) => ({
          check: f.check, severity: f.severity, title: f.title, count: f.count,
          items: f.items.slice(0, top),
        })),
        failedFiles: r.failedFiles,
      }
    },
  })

  // ── 增量 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_incremental',
    description:
      '增量体检：只把**新出现**的问题变成审核候选（老问题不重复塞队列），' +
      '并报告哪些老问题这次没再出现（可能已修好）。' +
      '`reset: true` 清空增量指纹 —— 下次会把**所有**问题当新的重新报一遍。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        dryRun: { type: 'boolean', description: '只算不建候选，默认 true' },
        maxNew: { type: 'number', description: '本次最多建几条候选，默认 10' },
        /**
         * 清空指纹库（`findings` 表）。
         *
         * ⚠️ 这个参数**文档里一直写着、但工具从来没实现过**（2026-10-28 审计发现）：
         * `resetIncremental()` 函数存在却 0 处调用 → 按文档敲 `reset: true`
         * 不会报错、也**什么都不做**（参数被 `additionalProperties: false` 挡掉
         * 之前是直接被忽略）。现在接上。
         */
        reset: { type: 'boolean', description: '清空增量指纹（下次全部当新问题），默认 false' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      // 先处理 reset：它只清指纹，不跑体检
      if (args.reset === true) {
        const before = incrementalStatus(rt.db)
        resetIncremental(rt.db)
        return {
          ok: true,
          reset: true,
          note: '增量指纹已清空 —— 下次体检会把所有问题当新的报一遍',
          before,
          status: incrementalStatus(rt.db),
        }
      }
      const dryRun = args.dryRun !== false
      // 配额优先用调用方给的；没给就从**设置**读（不再写死 10）
      let maxNew = 10
      try { maxNew = readSettings(rt.db).incrementalMaxNew } catch { /* 用兜底值 */ }
      const r = runIncremental(rt.db, rt.paths, { dryRun, maxNew: num(args.maxNew, maxNew) })
      return { ok: true, ...r, status: incrementalStatus(rt.db) }
    },
  })

  // ── 术语回流 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_learn',
    description:
      '术语回流：从既有译文里挖出「高频、译法唯一、尚未入库」的词，' +
      '作为该进术语库的候选。' +
      '`apply: true` 时把这些候选**追加进 `20_术语库/terms_manual.csv`**' +
      '（默认只预演，报「会新增几条」；已存在的会跳过）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        minCount: { type: 'number', description: '至少出现几次，默认 3' },
        top: { type: 'number', description: '返回前几个，默认 20' },
        /**
         * 是否真的写入 `terms_manual.csv`（默认 false = 只预演）。
         *
         * 为什么默认预演：这是**写知识源头**（术语库是人工维护的真相）。
         * 早先 `appendToManual()` 存在却 0 处调用 —— 挖出候选后**没有入库路径**，
         * 只能手工复制粘贴 CSV。现在接上，但仍按项目惯例「先预演」。
         */
        apply: { type: 'boolean', description: '真的写进 terms_manual.csv，默认 false（只预演）' },
        pick: {
          type: 'array',
          items: { type: 'string' },
          description: '只入库这些英文（按 en 精确匹配，忽略大小写）。不给则全量入库。',
        },
        domain: { type: 'string', description: '写入时的 domain 列（可选）' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      // 阈值优先用调用方给的；没给就从**设置**读（不再写死 3）
      let minCount = 3
      try { minCount = readSettings(rt.db).learnMinCount } catch { /* 用兜底值 */ }
      const rows = mine(rt.paths, { minCount: num(args.minCount, minCount) })
      // 按条选择：只入库指定 en（忽略大小写）；不给则全量
      const pick = Array.isArray(args.pick)
        ? (args.pick as unknown[]).map((x) => String(x).trim().toLowerCase()).filter(Boolean)
        : []
      const picked = pick.length
        ? (() => {
            const want = new Set(pick)
            return rows.filter((x) => want.has(x.en.trim().toLowerCase()))
          })()
        : rows
      const apply = args.apply === true
      /** 入库结果（预演时是 `wouldAdd`，真写时是 `added`）。 */
      let write: Record<string, unknown> | null = null
      try {
        write = appendToManual(rt.paths, picked, {
          dryRun: !apply,
          domain: typeof args.domain === 'string' ? args.domain : undefined,
        }) as unknown as Record<string, unknown>
      } catch (e) {
        write = { error: (e as Error).message }
      }
      const tail = write && 'wouldAdd' in write
        ? `\n\n预演：会新增 ${write.wouldAdd} 条（已存在跳过 ${write.skipped} 条）。确认后带 apply: true 真正写入。`
        : write && 'added' in write
          ? (() => {
              // 入库后自动重建 terms.csv（2026-10-29 用户裁定 B 方案），否则 R11 仍用旧表
              const rb = Number(write.added) > 0 ? learnRebuildTerms(rt.paths) : { ok: true, out: '无新增' }
              return `\n\n已写入 ${write.added} 条到 terms_manual.csv（跳过已存在的 ${write.skipped} 条）。` +
                (rb.ok ? `\n已自动重建 terms.csv：${rb.out ?? '完成'}` : `\n⚠ 自动重建失败：${rb.error}　请手动跑 python build.py`)
            })()
          : write && 'error' in write
            ? `\n\n写入检查失败：${write.error}`
            : ''
      return {
        ok: true,
        total: rows.length,
        picked: picked.length,
        candidates: rows.slice(0, num(args.top, 20)),
        applied: apply,
        write,
        text: renderLearn(rows, num(args.top, 20)) + tail,
      }
    },
  })

  // ── 模组档案起草 / 升级复核（LLM，只出候选）─────────────────────
  reg({
    name: 'hd_moddraft',
    description:
      '给空骨架的模组档案**起草**「核心设定」初稿，或**复核模组升级**后旧译文是否仍适用。' +
      '两者都**只产出审核候选**，不写库。' +
      '起草时**不提供模组名**（给了名字模型会按名字编剧情），只喂 key + 原文；' +
      '输出强制分三栏，unknown（模型明确说不知道的）会原样保留 —— 那正是要你补的部分。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          description: 'list（可起草的文件）/ draft（起草）/ diff（版本对比，纯事实）/ recheck（升级复核）',
        },
        file: { type: 'string', description: 'draft 时的待处理文件名' },
        old: { type: 'string', description: 'diff / recheck 的旧版本文件名' },
        new: { type: 'string', description: 'diff / recheck 的新版本文件名' },
        dryRun: { type: 'boolean', description: '只看提示词/差异，不调模型' },
        force: { type: 'boolean', description: 'draft 时强制重做（默认已有待审/已批准候选就跳过，幂等）' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = str(args.action) || 'list'
      const dir = modSourceDir(rt.paths)
      const full = (f: string): string => (path.isAbsolute(f) ? f : path.join(dir, f))
      try {
        if (act === 'list') return { ok: true, files: modDraftable(rt.paths) }
        if (act === 'diff') {
          const o = str(args.old); const n = str(args.new)
          if (!o || !n) return { ok: false, error: 'diff 需要 old 与 new' }
          return { ok: true, ...modDiffVersions(full(o), full(n)) }
        }
        if (act === 'draft') {
          const f = str(args.file)
          if (!f) return { ok: false, error: 'draft 需要 file' }
          return {
            ok: true,
            ...(await modDraftProfile(rt.db, rt.paths, f, {
              dryRun: args.dryRun === true, actor: 'agent', force: args.force === true,
            })),
          }
        }
        if (act === 'recheck') {
          const o = str(args.old); const n = str(args.new)
          if (!o || !n) return { ok: false, error: 'recheck 需要 old 与 new' }
          return {
            ok: true,
            ...(await modReviewUpgrade(rt.db, rt.paths, o, n, {
              dryRun: args.dryRun === true, actor: 'agent',
            })),
          }
        }
        return { ok: false, error: `未知 action：${act}` }
      } catch (e) {
        return {
          ok: false,
          error: {
            code: (e as { code?: string }).code ?? 'MODDRAFT_FAILED',
            message: (e as Error).message,
          },
        }
      }
    },
  })

  // ── LLM 用量记账 ─────────────────────────────────────────────────
  reg({
    name: 'hd_llm',
    description:
      '查看 LLM 调用记账：总次数、成功/失败、**token 合计**、按来源（提炼/起草/复核）' +
      '与按模型分组、最近调用明细。用于判断「这个功能花了多少额度、值不值得继续开」。' +
      '上游若不返回 token 数会记 0 但**调用本身仍被记下**（失败的那次也记）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        limit: { type: 'number', description: '最近调用返回几条，默认 20' },
        text: { type: 'boolean', description: '同时返回可读文本' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const rows = llmListCalls(rt.db, num(args.limit, 20))
      const stats = llmUsageStats(rt.db)
      return {
        ok: true,
        stats,
        recent: rows,
        ...(args.text === true ? { rendered: llmRenderUsage(rt.db) } : {}),
      }
    },
  })

  // ── 检查器 ↔ 规范对照 ────────────────────────────────────────────
  reg({
    name: 'hd_rules',
    description:
      '检查器 ↔ 规范的**对照表**：每条规则的 id / 名称 / 级别 / 查什么 / 对应规范章节 / 已知豁免。' +
      '数据来自 rules.json + check.py（含实现核对）+ AGENTS.md §四（豁免表），' +
      '**不靠模型生成**。想知道「R10 到底查什么、为什么 ItemName 豁免」时用它。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        markdown: { type: 'boolean', description: '同时返回 Markdown 表格' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const t = rulesTable(rt.paths)
      return {
        ok: true,
        ...t,
        ...(args.markdown === true ? { rendered: renderRules(rt.paths) } : {}),
      }
    },
  })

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

  // ── 多知识库 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_kb',
    description:
      '多知识库：列出/注册/注销/设默认，以及**跨库检索**（scope=user 的库可跨项目共享）。' +
      '注册表在知识库根（hd-kbs.yml），**不复制知识** —— 每篇正文只有一份。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          description: 'list（默认）/ add / remove / use / search',
        },
        id: { type: 'string', description: '库 id（add/remove/use 需要）' },
        root: { type: 'string', description: '库的绝对路径（add 需要）' },
        name: { type: 'string', description: '显示名（add 可选）' },
        scope: { type: 'string', description: 'user（可跨项目）或 project（默认）' },
        query: { type: 'string', description: 'search 时的关键词（多词按 AND）' },
        limit: { type: 'number', description: 'search 返回几条，默认 30' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = str(args.action) || 'list'
      try {
        if (act === 'add') {
          const added = kbsAdd(rt.paths, str(args.id), str(args.root), {
            ...(args.name ? { name: str(args.name) } : {}),
            ...(args.scope ? { scope: str(args.scope) as 'user' | 'project' } : {}),
          })
          return { ok: true, added, kbs: kbsList(rt.paths) }
        }
        if (act === 'remove') {
          return { ok: true, ...kbsRemove(rt.paths, str(args.id)), kbs: kbsList(rt.paths) }
        }
        if (act === 'use') {
          return { ok: true, ...kbsSetDefault(rt.paths, str(args.id)), kbs: kbsList(rt.paths) }
        }
        if (act === 'search') {
          const query = str(args.query)
          if (!query) return { ok: false, error: 'search 需要 query' }
          const results = kbsSearch(rt.paths, rt.db, query, { limit: num(args.limit, 30) })
          return { ok: true, query, crossKb: true, total: results.length, results }
        }
        return { ok: true, kbs: kbsList(rt.paths), stats: kbsStats(rt.paths, rt.db) }
      } catch (e) {
        return { ok: false, error: (e as Error).message, code: 'KBS_INVALID' }
      }
    },
  })

  // ── 自动提炼 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_distill',
    description:
      '把一段会话/笔记提炼成**审核候选**（要模型；设置里 distillEnabled 默认关）。' +
      '**只产出候选，绝不直接入库**（S1）。dryRun 可先看将要用的提示。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要提炼的文本' },
        source: { type: 'string', description: '来源标注（写进候选理由）' },
        dryRun: { type: 'boolean', description: '只看提示、不调模型' },
        view: { type: 'boolean', description: '只看统计与历史运行记录' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      if (args.view === true || !args.text) {
        return { ok: true, stats: distillStats(rt.paths, rt.db), runs: distillRuns(rt.paths, 20) }
      }
      const text = str(args.text)
      if (!text.trim()) {
        return { ok: false, error: '缺少 text（或加 view:true 只看统计）' }
      }
      try {
        const out = await distillRun(rt.db, rt.paths, text, {
          source: str(args.source) || 'agent',
          dryRun: args.dryRun === true,
          actor: 'agent',
        })
        return { ok: true, ...out }
      } catch (e) {
        return {
          ok: false,
          error: { code: 'DISTILL_FAILED', message: (e as Error).message },
          runs: distillRuns(rt.paths, 5),
        }
      }
    },
  })

  // ── 任务 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_tasks',
    description:
      '查看汉典的长时间任务（提炼、档案起草/复核等）的状态、进度与日志；' +
      '也可以**取消**（`action: "cancel"`）或**重试**（`action: "retry"`）。' +
      'agent 用它确认「刚才那个操作跑完了没、结果如何」，或中止一个跑歪的长任务。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '给 id 则取该任务详情（action 也需要它）' },
        limit: { type: 'number', description: '列几条，默认 20' },
        status: { type: 'string', description: '只看某个状态（running/failed/succeeded…）' },
        /**
         * 任务控制（需要 `id`）：
         *   `cancel` —— 置取消标记，执行体自己查 `isCancelled()` 后停下（**协作式，不强杀**）
         *   `retry`  —— **另起新任务**并记谱系（`retry_of` / `attempt`），不覆盖历史
         *
         * 为什么补在工具侧：早先只有 HTTP `POST /api/tasks` 与面板按钮能做这两件事，
         * agent 想中止一个跑歪的任务只能干等（或去点面板）。现在能直接在工具里收掉。
         */
        action: {
          type: 'string',
          enum: ['cancel', 'retry'],
          description: 'cancel 请求取消 / retry 另起新任务（需要 id）',
        },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = args.action ? str(args.action) : ''

      // ── 控制动作（需要 id）──
      if (act === 'cancel' || act === 'retry') {
        const id = str(args.id ?? '')
        if (!id) return { ok: false, error: `action=${act} 需要 id` }
        if (act === 'cancel') {
          const done = cancelTask(rt.db, id)
          const t = getTask(rt.db, id)
          return {
            ok: true, cancelled: done, task: t,
            note: done
              ? '已置取消标记；执行体下次查 isCancelled() 时会停下 —— ' +
                '**不会立刻停**（协作式，避免留下写了一半的状态）'
              : `该任务不在可取消状态（当前 ${t?.status ?? '不存在'}）`,
          }
        }
        try {
          const next = retryTask(rt.db, id)
          return { ok: true, retried: true, task: next, attempt: next.attempt }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'RETRY_FAILED' }
        }
      }

      // ── 查询 ──
      if (args.id) {
        const t = getTask(rt.db, str(args.id))
        return t ? { ok: true, task: t } : { ok: false, error: '没有该任务' }
      }
      let rows = listTasks(rt.db, num(args.limit, 20))
      if (args.status) rows = rows.filter((t) => t.status === str(args.status))
      return {
        ok: true,
        total: rows.length,
        stats: taskStats(rt.db),
        tasks: rows.map((t) => ({
          id: t.id, kind: t.kind, status: t.status, progress: t.progress,
          stage: t.stage, error: t.error, createdAt: t.createdAt,
          retryOf: t.retryOf, attempt: t.attempt,
        })),
      }
    },
  })

  // ── 反馈 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_feedback',
    description:
      '记一条知识反馈（有用 / 没用），或查看反馈统计。**只追加**：要改主意就再记一条。' +
      '用于事后发现「哪些知识真的被用上、哪些写了没人看」。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string', description: '给 slug 就记一条反馈' },
        helpful: { type: 'boolean', description: '是否有用，默认 true' },
        note: { type: 'string', description: '可选的说明' },
        view: { type: 'boolean', description: '只看统计与最近记录，不记' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const slug = str(args.slug)
      if (!slug || args.view === true) {
        return {
          ok: true,
          stats: feedbackStats(rt.db),
          recent: feedbackRecent(rt.db, 20),
        }
      }
      const out = feedbackAdd(rt.db, slug, args.helpful !== false, str(args.note))
      return {
        ok: true,
        recorded: out,
        stats: feedbackStats(rt.db),
        sentiment: feedbackSentiment(rt.db, slug),
      }
    },
  })

  // ── 变更检测 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_changes',
    description:
      '译文文件的变更检测：算出「自上次检查点以来，哪些 file 新增/改动/删除」。' +
      '判据是**内容哈希**（不是修改时间）；git 可用时作为加成，以哈希为准。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        snapshot: { type: 'boolean', description: '记录新基线（默认只看，不改检查点）' },
        reset: { type: 'boolean', description: '清空检查点（下次全算新增）' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      if (args.reset === true) {
        return { ok: true, ...changeReset(rt.paths) }
      }
      const d = args.snapshot === true
        ? changeSnapshot(rt.paths)
        : changePeek(rt.paths)
      return { ok: true, ...d, stats: changeStats(rt.paths) }
    },
  })

  // ── 冲突对比与处理 ───────────────────────────────────────────────
  reg({
    name: 'hd_conflict',
    description:
      '查看冲突候选的**结构化差异**（当前内容 vs 候选），或处理它。' +
      '冲突的原因是「候选提交后目标被改动」，系统刻意不覆盖（S1）。' +
      '三种处理方式：**keep_current**（确认保留当前，候选结为拒绝）/ ' +
      '**use_proposed**（整体采用候选）/ **merge**（你给合并后的正文，不接受空）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        id: { type: 'string', description: '候选 id' },
        mode: {
          type: 'string',
          description: 'keep_current / use_proposed / merge（都不给则只查看差异）',
        },
        mergeBody: {
          type: 'string',
          description: 'merge 时的完整正文（不给 mode 但给了它 → 按 merge）',
        },
        note: { type: 'string', description: '说明（写进审核日志）' },
      },
      required: ['id'],
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const id = str(args.id)
      if (!id) return { ok: false, error: '需要 id' }
      const mode = str(args.mode)
      const hasBody = typeof args.mergeBody === 'string'
      // 给了 mode 或 mergeBody 就是执行处理
      if (mode || hasBody) {
        try {
          const out = resolveConflict(rt.db, rt.paths, id, {
            ...(mode ? { mode: mode as 'keep_current' | 'use_proposed' | 'merge' } : {}),
            ...(hasBody ? { body: args.mergeBody } : {}),
            note: str(args.note) || 'agent 冲突处理',
            actor: 'agent',
          })
          return { ok: true, ...out, counts: counts(rt.db) }
        } catch (e) {
          return {
            ok: false,
            error: {
              code: (e as { code?: string }).code ?? 'REVIEW_CONFLICT',
              message: (e as Error).message,
            },
          }
        }
      }
      try {
        const v = conflictView(rt.db, id)
        return { ok: true, ...v }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
      }
    },
  })

  // ── 版本历史 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_versions',
    description:
      '查看某篇知识的版本历史，或对比两个版本（结构化差异：行级 + 词元级）。' +
      '`b` 省略时表示与当前内容比。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string', description: '知识 slug' },
        a: { type: 'string', description: '左版本 stamp（省略=只列历史）' },
        b: { type: 'string', description: '右版本 stamp，默认 @now（当前内容）' },
        context: { type: 'number', description: '变更点前后保留几行，默认 3' },
      },
      required: ['slug'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const slug = str(args.slug)
      if (!slug) return { ok: false, error: '需要 slug' }
      const list = listVersions(rt.db, slug, 50)
      if (!args.a) {
        return { ok: true, slug, total: list.length, versions: list }
      }
      try {
        const d = structuredVersions(rt.db, slug, str(args.a), str(args.b) || '@now')
        return { ok: true, slug, from: str(args.a), to: str(args.b) || '@now', diff: d }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
      }
    },
  })

  // ── 审核队列 ─────────────────────────────────────────────────────
  reg({
    name: 'hd_review',
    description:
      '查看汉典审核队列（待审 / 已批准 / 已拒绝 / 冲突）与候选详情。' +
      '`action: "unreject"` 可把**误拒**的候选退回待审（也能退 `conflict`）。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        status: { type: 'string', description: 'pending / approved / rejected / conflict' },
        id: { type: 'string', description: '给 id 则取该候选详情（action 也需要它）' },
        limit: { type: 'number' },
        /**
         * 撤销拒绝：把 `rejected` / `conflict` 退回 `pending`。
         *
         * ⚠️ 为什么需要（2026-10-28 审计）：早先**没有撤销路径** ——
         * `approve()` 明确拒绝非 `pending`（`ALREADY_DECIDED`），也没有别的
         * 导出函数能回退。误点「拒绝」后只能**重提一个一模一样的新候选**
         * （会留下两条并存）或直接改库。
         */
        action: {
          type: 'string',
          enum: ['unreject'],
          description: 'unreject：把已拒/冲突的候选退回待审（需要 id）',
        },
        note: { type: 'string', description: '撤销说明（写进审核日志）' },
      },
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = args.action ? str(args.action) : ''

      if (act === 'unreject') {
        const id = str(args.id ?? '')
        if (!id) return { ok: false, error: 'action=unreject 需要 id' }
        try {
          const p = unreject(rt.db, id, str(args.note ?? ''), 'agent')
          return {
            ok: true, unrejected: true, proposal: p,
            counts: counts(rt.db),
            note: '已退回待审；历史的「已拒」记录保留在审核日志里（只追加，不抹掉）',
          }
        } catch (e) {
          return { ok: false, error: (e as Error).message, code: 'UNREJECT_FAILED' }
        }
      }

      if (args.id) {
        const p = getProposal(rt.db, str(args.id))
        return p ? { ok: true, proposal: p } : { ok: false, error: '没有该候选' }
      }
      const status = str(args.status, 'pending')
      return {
        ok: true,
        counts: counts(rt.db),
        proposals: listProposals(rt.db, status, num(args.limit, 50)),
      }
    },
  })

  // ── 导出 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_export',
    description:
      '导出汉典的知识：整库（Markdown 或 JSON）或指定一篇。' +
      'Markdown 带 frontmatter，人类可读写、可进 Git。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        slug: { type: 'string', description: '只导出这一篇（留空=整库）' },
        format: { type: 'string', description: 'markdown（默认）或 json' },
        out: { type: 'string', description: '写到这个路径（留空=只返回内容）' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const slug = str(args.slug)
      const fmt = str(args.format) === 'json' ? 'json' : 'markdown'
      try {
        if (slug) {
          const text = exportDocMd(rt.db, slug)
          if (args.out) {
            const out = str(args.out)
            fsWrite(out, text)
            return { ok: true, file: out, slug, bytes: Buffer.byteLength(text, 'utf8') }
          }
          return { ok: true, slug, format: 'markdown', text }
        }
        if (args.out) {
          const out = str(args.out)
          const w = exportToFile(rt.db, out, fmt)
          return { ok: true, ...w, format: fmt }
        }
        if (fmt === 'json') {
          const out = exportAllJson(rt.db)
          return { ok: true, format: 'json', count: out.count, data: out.data }
        }
        const out = exportAllMd(rt.db)
        return { ok: true, format: 'markdown', count: out.count, text: out.text }
      } catch (e) {
        return { ok: false, error: { code: 'EXPORT_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 导入 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_import',
    description:
      '导入知识（Markdown 或 JSON）。**默认落草稿**，即使文件里写 approved 也不绕过审核。' +
      '同名跳过；同正文异 slug 也判重。默认只预演，要 --apply 才真写。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        text: { type: 'string', description: '要导入的内容（Markdown 或 JSON）' },
        file: { type: 'string', description: '改为从文件读（与 text 二选一）' },
        into: { type: 'string', description: '导入到哪个目录，默认 50_知识' },
        statusAsIs: { type: 'boolean', description: '保留文件里的 status（默认 false=强制草稿）' },
        apply: { type: 'boolean', description: '真正写入；默认只预演' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      let text = str(args.text)
      if (!text && args.file) {
        const f = str(args.file)
        try { text = fsRead(f) } catch (e) {
          return { ok: false, error: { code: 'READ_FAILED', message: (e as Error).message } }
        }
      }
      if (!text.trim()) return { ok: false, error: '没有可导入的内容（给 text 或 file）' }
      try {
        const out = importDocs(rt.db, rt.paths, text, {
          into: str(args.into) || undefined,
          statusAsIs: args.statusAsIs === true,
          dryRun: args.apply !== true,
        })
        return {
          ok: true, ...out,
          note: out.dryRun ? '预演结果（未写入）。确认后加 apply: true' : '已导入',
        }
      } catch (e) {
        return { ok: false, error: { code: 'IMPORT_FAILED', message: (e as Error).message } }
      }
    },
  })

  // ── 备份与恢复 ───────────────────────────────────────────────────
  reg({
    name: 'hd_backup',
    description:
      '备份与恢复派生态（索引/审核/版本/任务）。action: list（列出）/ preview（预览一个）' +
      '/ create（现在做一份）/ restore（恢复）/ prune（清理旧备份）。**恢复前会自动给当前状态再备份一份**，' +
      '恢复错了用那份再恢复即可。恢复会替换数据库文件，之后连接需要重建。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          description: 'list（默认）/ preview / create / restore',
        },
        name: { type: 'string', description: '备份名（preview / restore 需要）' },
        note: { type: 'string', description: 'create 时的说明' },
        keep: { type: 'number', description: 'prune 时保留几份，默认 5' },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const act = str(args.action) || 'list'
      try {
        if (act === 'preview') {
          const name = str(args.name)
          if (!name) return { ok: false, error: '需要 name' }
          return { ok: true, preview: backupPreview(rt.paths, name) }
        }
        if (act === 'create') {
          const out = backupCreate(rt.paths, str(args.note) || 'agent 手动备份')
          return { ok: true, created: out, backups: backupList(rt.paths) }
        }
        if (act === 'restore') {
          const name = str(args.name)
          if (!name) return { ok: false, error: '需要 name' }
          /**
           * ⚠️ `resetRuntime()` 必须在 `finally` 里（2026-10-31 修）。
           *
           * `restoreBackup()` 无论成败都 `closeDb()` + `openDb()`，调用方手里的
           * `_runtime.db` 因此永久失效。早先只在成功路径重置 —— 抛错时（计数不符、
           * 复制失败）运行时留着已关闭的句柄，之后**每个** `hd_*` 调用都报
           * `database is not open`，只能重载插件。实测复现。
           */
          try {
            const out = backupRestore(rt.paths, name)
            return {
              ok: true, ...out,
              note: '恢复完成；连接已重建，后续调用正常',
            }
          } finally {
            resetRuntime()
          }
        }
        if (act === 'prune') {
          // 只留最新 N 份 —— 恢复会不断新增安全备份，不清会无限涨
          const keep = Math.max(1, Math.trunc(num(args.keep, 5)))
          const out = backupPrune(rt.paths, keep)
          return { ok: true, ...out, backups: backupList(rt.paths) }
        }
        return { ok: true, backups: backupList(rt.paths) }
      } catch (e) {
        return {
          ok: false,
          error: { code: (e as { code?: string }).code ?? 'BACKUP_ERROR', message: (e as Error).message },
        }
      }
    },
  })

  // ── 设置 ─────────────────────────────────────────────────────────
  reg({
    name: 'hd_settings',
    description:
      '查看或修改汉典的设置（自动批准阈值、批量上限、注入预算、导入限制、提炼开关…）。' +
      '不传 values 就是查；传了就是改，会做类型与范围校验。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        values: {
          type: 'object',
          description: '要修改的键值对，如 {"autoApprove": true}。留空则只查看',
          additionalProperties: true,
        },
        reset: {
          type: 'array',
          description: '要重置回默认的键名数组（留空数组=全部重置）',
          items: { type: 'string' },
        },
      },
    },
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      try {
        if (Array.isArray(args.reset)) {
          const n = resetSettings(rt.db, args.reset as string[])
          return { ok: true, reset: n, effective: readSettings(rt.db) }
        }
        const values = args.values as Record<string, unknown> | undefined
        if (values && Object.keys(values).length) {
          const written = writeSettings(rt.db, values)
          return { ok: true, written, effective: readSettings(rt.db) }
        }
        return {
          ok: true,
          items: describeSettings(rt.db),
          effective: readSettings(rt.db),
        }
      } catch (e) {
        return { ok: false, error: { code: 'SETTINGS_INVALID', message: (e as Error).message } }
      }
    },
  })

  // ── 提交候选（唯一的写入口）───────────────────────────────────────
  reg({
    name: 'hd_propose',
    description:
      '把一条新知识提交为**审核候选**（草稿）。必须给来源（P6：没有来源的知识不进库）。' +
      '**不会直接进正式库**——要人批准后才算数。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        title: { type: 'string', description: '一句话结论，要具体到能被搜索命中' },
        body: { type: 'string', description: '正文：结论 + 依据' },
        kind: {
          type: 'string',
          description: 'convention / decision / issue / memory / todo / preference / profile / wiki',
        },
        sources: {
          type: 'array',
          description: '来源数组 [{kind: file|commit|session|task|url, ref, locator?}]，至少一条',
          items: { type: 'object', additionalProperties: true },
        },
        reason: { type: 'string', description: '为什么提这条（写给人审核时看）' },
        confidence: { type: 'string', description: 'high / medium / low，默认 medium' },
      },
      required: ['title', 'body', 'sources'],
    },
    output: OUTPUT,
    async execute(args, exec) {
      const rt = runtime()
      // **fail-closed**：作用域判定不出来就不给写（只读工具没这个限制）
      const scope = resolveScope(exec, rt.paths)
      try {
        assertWritable(scope, '提交知识候选')
      } catch (e) {
        return { ok: false, error: { code: 'SCOPE_FORBIDDEN', message: (e as Error).message } }
      }
      const sources = Array.isArray(args.sources)
        ? (args.sources as Array<Record<string, unknown>>).map((s) => ({
            kind: String(s.kind ?? 'file') as 'file' | 'commit' | 'session' | 'task' | 'url',
            ref: String(s.ref ?? ''),
            locator: String(s.locator ?? ''),
          }))
        : []
      if (!sources.length) {
        return { ok: false, error: '必须给 sources（P6：没有来源的知识不进库）' }
      }
      try {
        const p = createProposal(
          rt.db,
          'create',
          {
            title: str(args.title),
            body: str(args.body),
            kind: str(args.kind, 'issue'),
            confidence: str(args.confidence, 'medium'),
            /**
             * ⚠️ **不要在这里写 `status: 'draft'`**（2026-10-30 修）。
             *
             * 曾在这里写死 `status: 'draft'`，于是每次 `hd_propose` 建的知识候选，
             * 批准后文档仍停在 `draft` —— 用户明明点了批准、审核队列也记 approved，
             * 但正文 frontmatter 与 docs 索引都是 draft。实测批准 23 条，
             * 磁盘 23 篇全挂 draft，`hd_get` / `hd_ask` 也返回 draft，
             * 后续 agent 按 AGENTS.md「status=draft 不能当作已确认事实」直接**拒用**。
             *
             * 不传 status → `approve()` 的 create 分支落到兜底 `'approved'`。
             * 「批准」这个动作本身就是人工确认，文档没理由还是草稿。
             *
             * 注意：**模组档案的 `status: 'draft'` 是另一回事**
             * （`moddraft.ts` 起草的初稿，批准后也要保持 draft 等人补核心设定），
             * 那里必须保留，不要一起删。
             */
            sources,
          },
          { origin: 'agent', reason: str(args.reason) },
        )
        return {
          ok: true,
          proposalId: p.id,
          status: p.status,
          message: `候选已进审核队列（${p.id}），需人工批准后才成为正式知识。`,
        }
      } catch (e) {
        return { ok: false, error: (e as Error).message }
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
   *   · 不调 LLM 也能产生价值（机械格式修正 + TM 复用）
   */
  reg({
    name: 'hd_auto',
    description:
      '自动汉化流水线：对**一个文件**依次跑 翻译记忆复用 → 机械格式修正 → ' +
      '（可选）LLM 起草 → 不变量门禁 → check.py 复检，产出一份体检护照。' +
      '**默认预演不写盘**；`dryRun:false` 才写入 `待审查`（不动 待上传/已上传）。' +
      '不传 `useLlm` 时是纯确定性模式，零 token。' +
      '**定位：生产翻译与语义判断由当前会话 agent 负责；`useLlm=true` 只适合低风险草稿，' +
      '不应作为正式译文来源。**',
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
        useLlm: {
          type: 'boolean',
          description: '是否调用模型起草空缺条目（默认 false，纯确定性）',
        },
        polish: {
          type: 'boolean',
          description: '是否对已有译文做语感检查并给出候选（默认 true，只报不改）',
        },
        tokenBudget: {
          type: 'number',
          description: '单文件 token 预算上限（默认 200000），超了停手不硬冲',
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
        const { runAuto, llmFromSettings } = await import('./automode.ts')
        const llm = llmFromSettings((k) => String(readSettings(rt.db)[k as never] ?? ''))
        const r = await runAuto(
          rt.paths,
          {
            file: str(args.file),
            dryRun: args.dryRun !== false,
            useLlm: args.useLlm === true,
            tokenBudget: num(args.tokenBudget, 200_000),
            polish: args.polish !== false,
            targetDir,
          },
          args.useLlm === true ? llm : null,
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
            modelCalls: r.passport.modelCalls,
            tokens: r.passport.usage.totalTokens,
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
  })
}
