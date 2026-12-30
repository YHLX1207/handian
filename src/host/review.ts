/**
 * 审核流：候选 → 人工批准 → 正式知识。
 *
 * 安全约束（沿用 Python 版 S1/S2，一条都不能少）
 * ---------------------------------------------
 * - **S1 已批准知识不被静默覆盖**：update 候选若发现目标基线已变，转 `conflict`，
 *   绝不覆盖。人对比后才允许合并。
 * - **S2 模型输出校验失败不落库**：payload 结构不全直接拒。
 * - **只有 approved 才算正式知识**：机器产出（体检、提炼、增量）一律先进候选。
 *
 * 自动批准（阈值从严）
 * ----------------------------------------
 * 同时满足才放行：开关打开 + 动作是 update + 基线未变 + 差异 ≤ 阈值 + kind 在白名单。
 * `create` / `delete` **永不自动批**——新建该有人看一眼，删错了找不回来。
 */
import crypto from 'node:crypto'
import type { Db } from './db/db.ts'
import type { Paths } from './paths.ts'
import type { Doc, Kind, Source } from './model.ts'
import { bodyHash, KINDS, STATUSES } from './model.ts'
import { getDoc, removeDoc, snapshotVersion, writeDoc } from './store.ts'
import { structuredProposal } from './docvers.ts'
export class ReviewError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
export interface Payload {
  title?: string
  body?: string
  kind?: string
  status?: string
  confidence?: string
  verifyState?: string
  tags?: string[]
  parent?: string
  sources?: Source[]
}
export interface Proposal {
  id: string
  action: 'create' | 'update' | 'delete'
  targetSlug: string
  payload: Payload
  baseVersion: string
  status: string
  origin: string
  reason: string
  createdAt: string
  decidedAt: string
  decidedBy: string
}
function newId(prefix = 'prop'): string {
  return prefix + '_' + crypto.randomBytes(6).toString('hex')
}
function nowIso(): string {
  return new Date().toISOString()
}
/** 当前正文哈希（冲突检测的基线）。 */
function contentHash(db: Db, slug: string): string {
  const doc = getDoc(db, slug)
  return doc ? bodyHash(doc.body) : ''
}
/** 建候选。 */
export function createProposal(
  db: Db,
  action: 'create' | 'update' | 'delete',
  payload: Payload,
  opts: { targetSlug?: string; origin?: string; reason?: string; actor?: string } = {},
): Proposal {
  if (!['create', 'update', 'delete'].includes(action)) {
    throw new ReviewError('INVALID_ACTION', `非法动作：${action}`)
  }
  if (action === 'create') {
    if (!payload.title || !payload.body) {
      throw new ReviewError('INVALID_PAYLOAD', 'create 候选必须有 title 与 body')
    }
    if (!payload.sources || payload.sources.length === 0) {
      throw new ReviewError('SOURCES_REQUIRED', '没有来源的知识不进库（P6）')
    }
    if (payload.kind && !(KINDS as readonly string[]).includes(payload.kind)) {
      throw new ReviewError('INVALID_KIND', `非法 kind：${payload.kind}`)
    }
  }
  const targetSlug = opts.targetSlug ?? ''
  let baseVersion = ''
  if (action === 'update' || action === 'delete') {
    if (!targetSlug) throw new ReviewError('TARGET_REQUIRED', `${action} 必须指定 targetSlug`)
    if (!getDoc(db, targetSlug)) {
      throw new ReviewError('NOT_FOUND', `目标知识不存在：${targetSlug}`)
    }
    baseVersion = contentHash(db, targetSlug)
  }
  const id = newId()
  const at = nowIso()
  db.prepare(
    `INSERT INTO proposals (id, action, target_slug, payload, base_version, status,
                            origin, reason, created_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
  ).run(
    id, action, targetSlug, JSON.stringify(payload), baseVersion, 'pending',
    opts.origin ?? 'human', opts.reason ?? '', at,
  )
  logEntry(db, id, 'created', opts.reason ?? '', opts.actor ?? 'human')
  return getProposal(db, id) as Proposal
}
/** 取候选。 */
export function getProposal(db: Db, id: string): Proposal | null {
  const row = db.prepare('SELECT * FROM proposals WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined
  if (!row) return null
  return {
    id: String(row.id),
    action: String(row.action) as Proposal['action'],
    targetSlug: String(row.target_slug ?? ''),
    payload: JSON.parse(String(row.payload ?? '{}')) as Payload,
    baseVersion: String(row.base_version ?? ''),
    status: String(row.status),
    origin: String(row.origin ?? ''),
    reason: String(row.reason ?? ''),
    createdAt: String(row.created_at),
    decidedAt: String(row.decided_at ?? ''),
    decidedBy: String(row.decided_by ?? ''),
  }
}
/** 列候选。 */
export function listProposals(db: Db, status = 'pending', limit = 100): Proposal[] {
  const rows = db
    .prepare('SELECT id FROM proposals WHERE status = ? ORDER BY created_at DESC LIMIT ?')
    .all(status, limit) as Array<{ id: string }>
  return rows.map((r) => getProposal(db, r.id)).filter((p): p is Proposal => p !== null)
}
/** 计数。 */
export function counts(db: Db): Record<string, number> {
  const out: Record<string, number> = {}
  for (const s of ['pending', 'approved', 'rejected', 'conflict']) out[s] = 0
  for (const r of db
    .prepare('SELECT status, COUNT(*) AS c FROM proposals GROUP BY status')
    .all() as Array<{ status: string; c: number }>) {
    out[r.status] = r.c
  }
  return out
}
function logEntry(db: Db, proposalId: string, action: string, note: string, actor: string): void {
  db.prepare(
    'INSERT INTO review_log (proposal_id, action, note, actor, at) VALUES (?,?,?,?,?)',
  ).run(proposalId, action, note, actor, nowIso())
}
function decide(db: Db, id: string, status: string, note: string, actor: string): Proposal {
  const cur = getProposal(db, id)
  if (!cur) throw new ReviewError('NOT_FOUND', `没有候选 ${id}`)
  if (cur.status !== 'pending' && cur.status !== 'conflict') {
    throw new ReviewError('ALREADY_DECIDED', `候选已是 ${cur.status}，不能改为 ${status}`)
  }
  db.prepare(
    'UPDATE proposals SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?',
  ).run(status, nowIso(), actor, id)
  logEntry(db, id, status, note, actor)
  return getProposal(db, id) as Proposal
}
/** 差异行数（新增 + 删除），用于自动批准阈值。 */
export function diffLineCount(db: Db, slug: string, newBody: string): number {
  const cur = getDoc(db, slug)
  const oldLines = (cur?.body ?? '').split('\n')
  const newLines = (newBody ?? '').split('\n')
  // 简易 LCS 行数差：不做完整 diff，只数「不在对方里」的行数
  const oldSet = new Map<string, number>()
  for (const l of oldLines) oldSet.set(l, (oldSet.get(l) ?? 0) + 1)
  const newSet = new Map<string, number>()
  for (const l of newLines) newSet.set(l, (newSet.get(l) ?? 0) + 1)
  let added = 0
  let removed = 0
  for (const [l, n] of newSet) {
    const have = oldSet.get(l) ?? 0
    if (n > have) added += n - have
  }
  for (const [l, n] of oldSet) {
    const have = newSet.get(l) ?? 0
    if (n > have) removed += n - have
  }
  return added + removed
}
/**
 * 自动批准是否够格。返回 [是否, 原因]。
 *
 * `settings` 省略时**从库里读**（`settings.ts`）——
 * 这样调用方不必自己拼装，也就不会因为漏传而让开关形同虚设。
 */
export function autoApproveEligible(
  db: Db,
  id: string,
  settings?: { autoApprove: boolean; autoApproveMaxDiffLines: number; autoApproveKinds: string[] },
): [boolean, string] {
  if (!settings) {
    // 自动批准不再作为可配置项暴露（设置里只保留常用项）；默认关闭。
    settings = { autoApprove: false, autoApproveMaxDiffLines: 10, autoApproveKinds: ['convention', 'issue'] }
  }
  if (!settings.autoApprove) return [false, '自动批准未开启（设置里可开）']
  const p = getProposal(db, id)
  if (!p) return [false, '候选不存在']
  if (p.status !== 'pending') return [false, `候选已是 ${p.status}`]
  if (p.action !== 'update') return [false, `${p.action} 不自动批准（只放行 update）`]
  if (!getDoc(db, p.targetSlug)) return [false, '目标知识不存在']
  if (contentHash(db, p.targetSlug) !== p.baseVersion) {
    return [false, '目标在候选提交后已被改动']
  }
  const kind = p.payload.kind ?? getDoc(db, p.targetSlug)?.kind ?? ''
  if (settings.autoApproveKinds.length && !settings.autoApproveKinds.includes(kind)) {
    return [false, `kind=${kind} 不在自动批准范围`]
  }
  if (typeof p.payload.body === 'string') {
    const n = diffLineCount(db, p.targetSlug, p.payload.body)
    if (n > settings.autoApproveMaxDiffLines) {
      return [false, `差异 ${n} 行 > 阈值 ${settings.autoApproveMaxDiffLines}`]
    }
  }
  return [true, '满足自动批准条件']
}
/** 批准候选 → 落正式库。 */
export function approve(
  db: Db,
  p: Paths,
  id: string,
  opts: { note?: string; actor?: string; edits?: Payload } = {},
): { proposal: string; slug: string } {
  const prop = getProposal(db, id)
  if (!prop) throw new ReviewError('NOT_FOUND', `没有候选 ${id}`)
  if (prop.status !== 'pending') {
    throw new ReviewError('ALREADY_DECIDED', `候选已是 ${prop.status}，不能重复审批`)
  }
  const payload: Payload = { ...prop.payload, ...(opts.edits ?? {}) }
  const actor = opts.actor ?? 'human'
  const note = opts.note ?? ''
  if (prop.action === 'update' || prop.action === 'delete') {
    const cur = contentHash(db, prop.targetSlug)
    if (cur !== prop.baseVersion) {
      decide(db, id, 'conflict', '提交后目标已被改动，需人工对比', actor)
      throw new ReviewError(
        'CONFLICT',
        '目标知识在候选提交后已被改动，已标记为冲突；请对比后重提',
      )
    }
  }
  if (prop.action === 'delete') {
    const doc = getDoc(db, prop.targetSlug)
    if (doc) {
      snapshotVersion(db, doc, '删除前快照')
      /**
       * ⚠️ 必须走 `removeDoc()`（2026-10-31 修）。
       *
       * 早先这里只 `DELETE FROM docs`，删文件那步调 `globalThis.__hdUnlink` ——
       * 那个全局**全仓从未被赋值**，于是永远空操作。实测：批准 delete 后
       * `docs` 0 条、`.md` 还在 → 下次 `syncFromDisk()` 把它读回来 → **知识复活**；
       * 同时 `versions` 留下孤儿行。
       *
       * 现在由 `removeDoc()` 先删 `.md`（失败就报错、不删索引），
       * 再在一个事务里清 docs / tags / sources / versions。
       */
      // 删除与审核单状态放进同一个 SQLite 事务：要么都成功，要么文件/索引都退回去
      const out = removeDoc(db, prop.targetSlug, {
        inTx: () => { decide(db, id, 'approved', note, actor) },
      })
      if (!out.removed) {
        throw new ReviewError(
          'DELETE_FAILED',
          `删除失败：${out.reason ?? '未知原因'}。索引未删，知识仍在。`,
        )
      }
      return { proposal: id, slug: prop.targetSlug }
    }
    decide(db, id, 'approved', note, actor)
    return { proposal: id, slug: prop.targetSlug }
  }
  if (prop.action === 'update') {
    const doc = getDoc(db, prop.targetSlug)
    if (!doc) throw new ReviewError('NOT_FOUND', `目标知识不存在：${prop.targetSlug}`)
    snapshotVersion(db, doc, '更新前快照')
    if (payload.title) doc.title = payload.title
    if (payload.kind) doc.kind = payload.kind as Kind
    if (payload.status) doc.status = payload.status as Doc['status']
    if (payload.body !== undefined) doc.body = payload.body
    if (payload.confidence) doc.confidence = payload.confidence
    if (payload.verifyState) doc.verifyState = payload.verifyState
    if (payload.tags) doc.tags = payload.tags
    if (payload.parent !== undefined) doc.parent = payload.parent
    /**
     * `sources` 也要能被更新（2026-10-30 修）。
     *
     * 早先这里少一行，`sources` 只在 create 分支用过（L80 校验 / L297 写入），
     * 提交 update 候选时它被**静默丢弃** —— 面板显示「已提交」，批准也成功，
     * 但证据链一个字没变。实测：「BUG（已修复）」那条想把 sources 从
     * 「docs/索引 仍 draft」换成修复后的实证，连提两次都没生效。
     *
     * 用 `!== undefined` 而非真值判断：`sources: []` 是合法输入
     * （表示「证据链清空」），用真值判断会把它当成「没传」而跳过。
     */
    if (payload.sources !== undefined) doc.sources = payload.sources
    // 索引更新、审核单状态、审核日志放进同一个 SQLite 事务：
    // 避免「正文已入库、审核单仍是 pending」的中间态（同库表回滚一致）。
    writeDoc(db, p, doc, { inTx: () => { decide(db, id, 'approved', note, actor) } })
    return { proposal: id, slug: doc.slug }
  }
  // create
  const title = String(payload.title ?? '').trim()
  if (!title) throw new ReviewError('INVALID_PAYLOAD', '缺标题')
  const slug = slugFrom(title)
  if (getDoc(db, slug)) {
    throw new ReviewError('EXISTS', `同名知识已存在：${slug}`)
  }
  const doc: Doc = {
    id: slug,
    slug,
    title,
    kind: (payload.kind ?? 'issue') as Kind,
    status: (payload.status && (STATUSES as readonly string[]).includes(payload.status)
      ? payload.status
      : 'approved') as Doc['status'],
    verifyState: payload.verifyState ?? 'observed',
    confidence: payload.confidence ?? 'medium',
    tags: payload.tags ?? [],
    parent: payload.parent ?? '',
    path: '',
    body: payload.body ?? '',
    sources: payload.sources ?? [],
    createdAt: nowIso(),
    updatedAt: nowIso(),
  }
  writeDoc(db, p, doc, { inTx: () => { decide(db, id, 'approved', note, actor) } })
  return { proposal: id, slug }
}
function slugFrom(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '') || 'untitled'
}
/** 拒绝候选。 */
export function reject(db: Db, id: string, note = '', actor = 'human'): Proposal {
  return decide(db, id, 'rejected', note, actor)
}

/**
 * 撤销拒绝：把 `rejected` 退回 `pending`，让它重新进入审核队列。
 *
 * ⚠️ 为什么必须单独有它（2026-10-28 审计发现）：
 * 早先**没有撤销路径** —— `decide()` 是裸 `UPDATE`，但没有任何导出函数
 * 接受「回 pending」；而 `approve()` 明确拒绝非 `pending` 状态
 * （`ALREADY_DECIDED`）。于是误点「拒绝」后：
 *   · 面板上只有「已拒」列表，**没有任何按钮能救**
 *   · 只能靠**重新提交一个一模一样的新候选**（实测可行，但会留下
 *     两条并存：旧的 `rejected` + 新的 `pending`，审核队列越滚越脏）
 *   · 或者直接改数据库（普通人不会）
 *
 * 允许从 `rejected` **与** `conflict` 退回（两者都是「有人做了决定但想反悔」）；
 * 已 `approved` 的**不在此列** —— 那已经写进知识正文，要走版本回退，不是撤销审批。
 *
 * 退回时**清掉 `decided_at` / `decided_by`**，否则会显示「已拒/已批 0 条」
 * 但某条又带着决定时间，数据自相矛盾。
 *
 * 日志**只追加**：记一条 `unrejected`，原来那条 `rejected` 保留 ——
 * 于是能看出「谁拒过、谁又捞回来」，而不是把历史抹掉。
 */
export function unreject(
  db: Db,
  id: string,
  note = '',
  actor = 'human',
): Proposal {
  const prop = getProposal(db, id)
  if (!prop) throw new ReviewError('NOT_FOUND', `没有候选 ${id}`)
  if (prop.status === 'approved') {
    throw new ReviewError(
      'ALREADY_APPROVED',
      '该候选已批准并写入知识正文 —— 撤销审批没有意义，请走「版本」页回退',
    )
  }
  if (prop.status !== 'rejected' && prop.status !== 'conflict') {
    throw new ReviewError(
      'NOT_REJECTED',
      `只有「已拒」或「冲突」的候选能退回待审（当前 ${prop.status}）`,
    )
  }
  db.prepare(
    "UPDATE proposals SET status = 'pending', decided_at = '', decided_by = '' WHERE id = ?",
  ).run(id)
  // 日志只追加：原来的 rejected 记录不动，这里再记一笔「捞回来了」
  logEntry(db, id, 'unrejected', note || `由 ${prop.status} 退回待审`, actor)
  return getProposal(db, id) as Proposal
}

/** 批量批准/拒绝（有上限，防手滑全选）。上限默认**从设置读**。 */
export function bulk(
  db: Db,
  p: Paths,
  ids: string[],
  action: 'approve' | 'reject',
  opts: { note?: string; actor?: string; limit?: number } = {},
): Record<string, unknown> {
  let limit = opts.limit
  if (limit === undefined) {
    limit = 50
  }
  const refused = ids.length > limit ? ids.slice(limit) : []
  const use = ids.slice(0, limit)
  const results: Array<Record<string, unknown>> = []
  for (const id of use) {
    try {
      if (action === 'approve') approve(db, p, id, opts)
      else reject(db, id, opts.note, opts.actor)
      results.push({ id, ok: true })
    } catch (e) {
      results.push({ id, ok: false, error: (e as Error).message })
    }
  }
  const ok = results.filter((r) => r.ok).length
  const out: Record<string, unknown> = {
    action, total: use.length, ok, failed: use.length - ok, results, limit,
  }
  if (refused.length) {
    out.refused = refused
    out.message = `一次最多批 ${limit} 条，本次处理前 ${use.length} 条；另有 ${refused.length} 条未处理，请分批再来。`
  }
  return out
}
/** 审核日志。 */
export function logEntries(db: Db, limit = 50): Array<Record<string, unknown>> {
  return db
    .prepare('SELECT proposal_id, action, note, actor, at FROM review_log ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>
}
// ------------------------------------------------------------------ 冲突合并
/**
 * 给「冲突」候选算一份**可比对的视图**：当前正文 vs 候选正文。
 *
 * 为什么需要它
 * ------------
 * 冲突的产生原因是「提交后目标被改动」，系统刻意不覆盖（S1）。
 * 但那时人看到的是两个版本，**必须有个地方并排看** ——
 * 否则「人工合并」无从谈起。Python 版有 `conflict_view` + `resolve_conflict`，
 * TS 版重写时漏了，这里补上。
 *
 * 返回结构化 diff（行级 + 词元级），面板据此画绿增红删。
 */
export function conflictView(
  db: Db,
  id: string,
  /**
   * 变更点前后保留几行。默认 3 便于阅读；
   * **逐行挑选合并要传很大的值**（等于不折叠）—— 折叠掉的未变行不在 hunks 里，
   * 按 hunks 拼回去会缺一大段，而且缺得不易察觉。
   */
  context = 3,
): Record<string, unknown> {
  const prop = getProposal(db, id)
  if (!prop) throw new ReviewError('NOT_FOUND', `没有候选 ${id}`)
  const slug = prop.targetSlug
  const cur = getDoc(db, slug)
  const payload = prop.payload ?? {}
  const curBody = cur?.body ?? ''
  const newBody = typeof payload.body === 'string' ? payload.body : curBody
  const diff = structuredProposal(db, curBody, newBody, '当前（磁盘）', '候选', context)
  return {
    proposal: prop,
    current: {
      slug,
      title: cur?.title ?? '',
      body: curBody,
      // 关键：告诉人「基线是否已变」——这正是它成为冲突的原因
      changed: contentHash(db, slug) !== prop.baseVersion,
    },
    proposed: {
      title: payload.title ?? cur?.title ?? '',
      body: newBody,
      kind: payload.kind ?? cur?.kind ?? '',
    },
    diff,
    canMerge: Boolean(cur),
  }
}
/**
 * 冲突**人工合并**：用调用方给的正文覆盖目标，并把候选结为 approved。
 *
 * 与普通 `approve` 的区别：**不做 baseVersion 校验** ——
 * 正因为基线变了才需要人来看，人看过了就按人的结果写。
 * 但仍写审核日志，并注明「这是合并的结果」。
 *
 * `mergedBody` 必须是调用方**明确给出**的合并后正文；
 * 不传就不许「自动合并」（两个版本的意图只有人能判断，机器猜会丢信息）。
 */
/** 冲突的三种处理方式。 */
export type ConflictMode = 'keep_current' | 'use_proposed' | 'merge'
export const CONFLICT_MODES: ConflictMode[] = ['keep_current', 'use_proposed', 'merge']
export const CONFLICT_MODE_LABEL: Record<ConflictMode, string> = {
  keep_current: '确认保留当前（放弃候选）',
  use_proposed: '整体采用候选',
  merge: '人工合并（给出合并后的正文）',
}
/**
 * 冲突**人工处理**：三种方式之一。
 *
 * | mode | 目标正文 | 候选结局 | 适用 |
 * |---|---|---|---|
 * | `keep_current` | 不动 | rejected | 看过两边，确认现在的更好 |
 * | `use_proposed` | 换成候选正文 | approved | 确认候选更对 |
 * | `merge` | 换成你给的正文 | approved | 各取所需，需要人写 |
 *
 * 为什么要有 `keep_current`：早先只能用「删掉候选」表达「我确认保留现状」，
 * 那会**丢掉决策语义** —— 事后看不出这条冲突是「处理过」还是「没人管」。
 *
 * 向后兼容：第 4 个参数传字符串时按 `merge` 的正文处理（旧调用方式）。
 */
export function resolveConflict(
  db: Db,
  p: Paths,
  id: string,
  mergedBodyOrOpts?: unknown,
  maybeOpts: { note?: string; actor?: string; title?: string } = {},
): Record<string, unknown> {
  // 兼容旧的「直接传合并正文」写法
  let opts: { mode?: ConflictMode; body?: unknown; note?: string; actor?: string; title?: string }
  if (typeof mergedBodyOrOpts === 'string') {
    opts = { ...maybeOpts, body: mergedBodyOrOpts }
  } else if (mergedBodyOrOpts && typeof mergedBodyOrOpts === 'object') {
    opts = { ...maybeOpts, ...(mergedBodyOrOpts as object) }
  } else {
    opts = { ...maybeOpts }
  }
  const prop = getProposal(db, id)
  if (!prop) throw new ReviewError('NOT_FOUND', `没有候选 ${id}`)
  if (prop.status !== 'conflict') {
    throw new ReviewError(
      'NOT_CONFLICT',
      `只有 conflict 状态的候选能这样处理（本候选是 ${prop.status}）；` +
      'pending 的应走正常批准/拒绝',
    )
  }
  // 没显式给 mode：带 body 就当 merge，否则报错要求明确
  const mode: ConflictMode = opts.mode
    ?? (opts.body !== undefined ? 'merge' : ('' as ConflictMode))
  if (!(CONFLICT_MODES as string[]).includes(mode)) {
    throw new ReviewError(
      'CONFLICT_INVALID_MODE',
      `需要指定处理方式：${CONFLICT_MODES.join(' / ')}（` +
      CONFLICT_MODES.map((m) => `${m}=${CONFLICT_MODE_LABEL[m]}`).join('；') + '）',
    )
  }
  const slug = prop.targetSlug
  const cur = getDoc(db, slug)
  if (!cur) throw new ReviewError('NOT_FOUND', `目标知识不存在：${slug}`)
  const payload = prop.payload ?? {}
  const actor = opts.actor ?? 'human'
  const extra = opts.note ? `：${opts.note}` : ''
  // ── keep_current：不动正文，把候选结为 rejected ──
  // 注意是 rejected 而不是 approved —— 我们要表达的是「这条提议没被采纳」，
  // 但**采纳与否**和**冲突是否处理过**是两件事，所以日志里写明 mode。
  if (mode === 'keep_current') {
    const out = decide(
      db, id, 'rejected',
      `冲突处理【keep_current】确认保留当前内容，放弃该候选${extra}`,
      actor,
    )
    return { proposal: out, slug, mode, changed: false }
  }
  // ── 取正文 ──
  let body = ''
  if (mode === 'use_proposed') {
    body = typeof payload.body === 'string' ? payload.body : ''
    if (!body.trim()) {
      throw new ReviewError(
        'EMPTY_PROPOSED',
        '候选里没有正文，无法「整体采用候选」；请改用 merge 手工给出正文',
      )
    }
  } else {
    body = typeof opts.body === 'string' ? opts.body : ''
    if (!body.trim()) {
      throw new ReviewError('EMPTY_MERGE', '合并必须给出合并后的正文（不允许空）')
    }
  }
  if (opts.title) cur.title = opts.title
  else if (payload.title) cur.title = payload.title
  if (payload.kind && (KINDS as readonly string[]).includes(payload.kind)) {
    cur.kind = payload.kind as Kind
  }
  // 先存快照再改 —— 改错了要能回退
  snapshotVersion(db, cur, `冲突处理【${mode}】前的快照`)
  cur.body = body
  // 与 approve() 的 create/update 一样，正文落库与审核单状态同一个事务
  let out: Proposal | undefined
  writeDoc(db, p, cur, {
    inTx: () => {
      out = decide(
        db, id, 'approved',
        `冲突处理【${mode}】${mode === 'merge' ? '人工合并' : '整体采用候选'}${extra}`,
        actor,
      )
    },
  })
  out = out ?? (getProposal(db, id) as Proposal)
  return { proposal: out, slug, mode, merged: mode === 'merge', changed: true }
}
