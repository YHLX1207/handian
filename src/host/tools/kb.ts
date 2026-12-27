/**
 * 工具注册 · kb 领域（由 `tools.ts` 的 registerTools 调度）。
 */
import { counts, conflictView, createProposal, getProposal, listProposals, resolveConflict, unreject } from '../review.ts'
import { listVersions, structuredVersions } from '../docvers.ts'
import { renderRules, rulesTable } from '../rules.ts'
import { add as feedbackAdd, currentSentiment as feedbackSentiment, recent as feedbackRecent, stats as feedbackStats } from '../feedback.ts'
import { peek as changePeek, reset as changeReset, snapshot as changeSnapshot, stats as changeStats } from '../changes.ts'
import { read as readSettings } from '../settings.ts'
import { type ToolCtx, OUTPUT, str, num } from './shared.ts'
import { resolveScope } from '../scope.ts'

export function registerKbTools(ctx: ToolCtx): void {
  const { reg, runtime } = ctx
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
 * （历史草稿若保留为 draft，批准后也要保持 draft 等人补核心设定），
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
  })}
