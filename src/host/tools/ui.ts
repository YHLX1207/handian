/**
 * 工具注册 · ui 领域（由 `tools.ts` 的 registerTools 调度）。
 */
import { search, snippet } from '../search.ts'
import { runScan } from '../scan.ts'
import { buildPrep, renderPrep } from '../prep.ts'
import { look, renderLook } from '../look.ts'
import { mine, renderLearn, appendToManual, rebuildTerms as learnRebuildTerms } from '../learn.ts'
import { runIncremental, incrementalStatus, resetIncremental } from '../incremental.ts'
import { allSlugs, getDoc, stats } from '../store.ts'
import { read as readSettings } from '../settings.ts'
import { type ToolCtx, OUTPUT, str, num } from './shared.ts'
import { resolveScope } from '../scope.ts'

export function registerUiTools(ctx: ToolCtx): void {
  const { reg, runtime } = ctx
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
        excludeFile: { type: 'string', description: '可选：排除这个文件（评审当前文件时不拿它自己的译文当先例）' },
      },
      required: ['text'],
    },
    isConcurrencySafe: () => true,
    output: OUTPUT,
    async execute(args) {
      const rt = runtime()
      const r = look(rt.paths, str(args.text), { excludeFile: str(args.excludeFile) || undefined })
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
      const r = runIncremental(rt.db, rt.paths, {
          dryRun, maxNew: num(args.maxNew, maxNew),
          keepDays: 30,
        })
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
  })}
