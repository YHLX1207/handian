/**
 * 检索：**LIKE 逐词 AND**，不用 FTS5。
 *
 * 为什么不用 FTS5（实测依据）
 * ---------------------------
 * - `unicode61`（FTS5 默认）把中文整段当一个 token：`MATCH '装填'` 查不到
 *   「装填与打包」。实测返回 0 条，且与「真没有」无法区分。
 * - `trigram` 要求每个词 ≥3 字。中文里 2 字词占绝大多数（装填、打包、枪械、
 *   空格…），所以 `装填 打包` 这种最自然的查询形态整体失效。
 *
 * 汉典从设计上避开这一点：**不做分词，逐词子串 AND**。
 * 代价是全表扫描——但本库规模（49 篇 / 几百 KB）下，LIKE 只要毫秒级。
 * 规模上去后可以加一层「先按 kind/status 过滤再扫」的裁剪，而不必换分词器。
 */
import type { Db } from './db/db.ts'
import type { Doc } from './model.ts'
import { readDocFromIndex } from './store.ts'

export interface SearchFilter {
  kind?: string
  status?: string
  tag?: string
  confidence?: string
  verifyState?: string
}

export interface SearchHit {
  doc: Doc
  weight: number
}

const KIND_WEIGHT: Record<string, number> = {
  convention: 5,
  decision: 4,
  issue: 4,
  profile: 3,
  preference: 3,
  memory: 2,
  wiki: 2,
  todo: 1,
}

const CONF_WEIGHT: Record<string, number> = { high: 2, medium: 1, low: 0 }

/** 把查询串切成词（空格与全角空格都算分隔）。 */
function splitTerms(query: string): string[] {
  return String(query ?? '')
    .replace(/\u3000/g, ' ')
    .split(' ')
    .map((t) => t.trim())
    .filter(Boolean)
}

/**
 * 检索。空查询 = 列出全部（按权重排序）。
 *
 * **每个词都必须命中**（AND 语义）：标题、正文、slug、tags 任一命中即算该词命中。
 *
 * ⚠️ **排序必须下推到 SQL**（2026-10-31 修）
 * ----------------------------------------
 * 早先是「SQL 里 `LIMIT limit*4` → JS 里按权重排序 → `slice(0, limit)`」。
 * 那等于**先截断再排序**：命中数超过 `limit*4` 时，高权重的条目可能根本
 * 没进候选集，于是「最该被看到的规矩」排在 40 名之外就永久看不见。
 *
 * 实测（真实库）：搜「术语」命中 85 篇 → 返回 12 条里有 **8 条不在**
 * 「按权重应得的前 12」；构造 200 篇 todo + 1 篇 convention 时，
 * 那篇 convention **完全不在结果里**。
 *
 * 现在权重表达式直接写进 `ORDER BY`，`LIMIT` 作用在排好序的全集上。
 * 代价是一次全表扫描的排序 —— 本库规模（百来篇）下仍是毫秒级，
 * 而且 `LIMIT` 之前不再有「取谁不取谁」的任意性。
 */
export function search(
  db: Db,
  query: string,
  filter: SearchFilter = {},
  limit = 50,
  sort: 'weight' | 'updated' | 'title' = 'weight',
): SearchHit[] {
  const terms = splitTerms(query)
  const where: string[] = []
  const params: Array<string | number> = []

  for (const t of terms) {
    where.push(
      `(d.title LIKE ? OR d.body_text LIKE ? OR d.slug LIKE ? OR EXISTS (
         SELECT 1 FROM tags tg WHERE tg.doc_id = d.id AND tg.tag LIKE ?))`,
    )
    const like = `%${t}%`
    params.push(like, like, like, like)
  }
  if (filter.kind) { where.push('d.kind = ?'); params.push(filter.kind) }
  if (filter.status) { where.push('d.status = ?'); params.push(filter.status) }
  if (filter.confidence) { where.push('d.confidence = ?'); params.push(filter.confidence) }
  if (filter.verifyState) { where.push('d.verify_state = ?'); params.push(filter.verifyState) }
  if (filter.tag) {
    where.push('EXISTS (SELECT 1 FROM tags tg2 WHERE tg2.doc_id = d.id AND tg2.tag = ?)')
    params.push(filter.tag)
  }

  // 权重表达式与 JS 里的 KIND_WEIGHT / CONF_WEIGHT 保持一致（单一语义，两处同源）
  const kindCase = Object.entries(KIND_WEIGHT)
    .map(([k, w]) => `WHEN '${k}' THEN ${w}`).join(' ')
  const confCase = Object.entries(CONF_WEIGHT)
    .map(([k, w]) => `WHEN '${k}' THEN ${w}`).join(' ')
  const weightSql =
    `(CASE d.kind ${kindCase} ELSE 2 END) + (CASE d.confidence ${confCase} ELSE 1 END)`

  const orderBy =
    sort === 'updated' ? 'd.updated_at DESC, d.title ASC'
      : sort === 'title' ? 'd.title ASC'
        : `${weightSql} DESC, d.title ASC`

  const sql =
    `SELECT d.slug FROM docs d` +
    (where.length ? ` WHERE ${where.join(' AND ')}` : '') +
    ` ORDER BY ${orderBy} LIMIT ?`
  params.push(Math.max(1, Math.trunc(limit)))

  const rows = db.prepare(sql).all(...params) as Array<{ slug: string }>
  const hits: SearchHit[] = []
  for (const r of rows) {
    // **走索引读正文，不碰磁盘**。检索一次取几十条，逐条 `readFileSync` + 解析
    // frontmatter 在规模上去后就是瓶颈。索引里有完整正文副本；
    // 单篇精读由 `getDoc()` 负责校验（见 store.ts 里的分工说明）。
    const doc = readDocFromIndex(db, r.slug)
    if (!doc) continue
    const weight = (KIND_WEIGHT[doc.kind] ?? 2) + (CONF_WEIGHT[doc.confidence] ?? 1)
    hits.push({ doc, weight })
  }
  return hits
}

/** 生成命中片段（高亮词附近的一段）。 */
export function snippet(doc: Doc, query: string, width = 120): string {
  const terms = splitTerms(query)
  const body = doc.body || ''
  if (!terms.length) return body.slice(0, width).replace(/\s+/g, ' ').trim()
  const lower = body.toLowerCase()
  let at = -1
  for (const t of terms) {
    const i = lower.indexOf(t.toLowerCase())
    if (i >= 0 && (at < 0 || i < at)) at = i
  }
  if (at < 0) return body.slice(0, width).replace(/\s+/g, ' ').trim()
  const start = Math.max(0, at - Math.floor(width / 3))
  return (start > 0 ? '…' : '') +
    body.slice(start, start + width).replace(/\s+/g, ' ').trim() +
    (start + width < body.length ? '…' : '')
}
