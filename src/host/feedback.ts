/**
 * feedback —— 知识反馈：某篇「有用 / 没用」。
 *
 * 为什么需要它（Python 版有 `feedback.py`，TS 版重写时漏了）
 * ------------------------------------------------------
 * schema 里早就建了 `feedback` 表，但**没有任何读写代码** ——
 * 表是空转的。这在实践中意味着：看不出哪些知识真的被用上、
 * 哪些写了没人看（那可能是该合并或删掉的）。
 *
 * 设计：**只追加**
 * ----------------
 * 不更新、不删除。理由：反馈是「什么时刻有人这么觉得」的记录，
 * 改历史会让它失去意义。要改主意就再记一条（`helpful=false`）。
 * 统计时按**最新的那条**算当前态度，但**保留全部历史**。
 */
import type { Db } from './db/db.ts'

export interface FeedbackRow {
  id: number
  docId: string
  helpful: boolean
  note: string
  at: string
}

export interface FeedbackStats {
  total: number
  helpful: number
  unhelpful: number
  /** 有反馈的知识篇数 */
  docs: number
  /** 最近一条反馈的时刻 */
  lastAt: string
}

/** 记一条反馈（**只追加**）。 */
export function add(
  db: Db,
  slug: string,
  helpful: boolean,
  note = '',
): { id: number; slug: string; helpful: boolean; at: string } {
  const at = new Date().toISOString()
  // doc_id 优先存 slug 对应的真实 id；找不到就存 slug 本身
  // （不存在的知识也可能被反馈 —— 那说明有人在找它）
  let docId = slug
  try {
    const row = db.prepare('SELECT id FROM docs WHERE slug = ?').get(slug) as
      | { id?: string }
      | undefined
    if (row?.id) docId = String(row.id)
  } catch { /* 表不存在时退回 slug */ }

  db.prepare(
    'INSERT INTO feedback (doc_id, helpful, note, at) VALUES (?,?,?,?)',
  ).run(docId, helpful ? 1 : 0, String(note ?? '').slice(0, 500), at)

  const id = (
    db.prepare('SELECT MAX(id) AS n FROM feedback').get() as { n?: number } | undefined
  )?.n ?? 0
  return { id: Number(id), slug, helpful, at }
}

/** 某篇的全部反馈（**按时间倒序，最新在前**）。 */
export function forDoc(db: Db, slug: string): FeedbackRow[] {
  const ids = new Set<string>([slug])
  try {
    const row = db.prepare('SELECT id FROM docs WHERE slug = ?').get(slug) as
      | { id?: string }
      | undefined
    if (row?.id) ids.add(String(row.id))
  } catch { /* 忽略 */ }

  const out: FeedbackRow[] = []
  for (const id of ids) {
    const rows = db
      .prepare('SELECT id, doc_id, helpful, note, at FROM feedback WHERE doc_id = ? ORDER BY id DESC')
      .all(id) as Array<Record<string, unknown>>
    for (const r of rows) {
      out.push({
        id: Number(r.id),
        docId: String(r.doc_id),
        helpful: Number(r.helpful) === 1,
        note: String(r.note ?? ''),
        at: String(r.at),
      })
    }
  }
  out.sort((a, b) => b.id - a.id)
  return out
}

/** 某篇「当前态度」= 最新那条。没有反馈返回 null。 */
export function currentSentiment(db: Db, slug: string): boolean | null {
  const rows = forDoc(db, slug)
  return rows.length ? rows[0]!.helpful : null
}

/** 全部反馈（最近 N 条）。 */
export function recent(db: Db, limit = 50): FeedbackRow[] {
  const rows = db
    .prepare('SELECT id, doc_id, helpful, note, at FROM feedback ORDER BY id DESC LIMIT ?')
    .all(limit) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    id: Number(r.id),
    docId: String(r.doc_id),
    helpful: Number(r.helpful) === 1,
    note: String(r.note ?? ''),
    at: String(r.at),
  }))
}

/** 统计。 */
export function stats(db: Db): FeedbackStats {
  const one = (sql: string): number => {
    try {
      const r = db.prepare(sql).get() as { n?: number } | undefined
      return Number(r?.n ?? 0)
    } catch {
      return 0
    }
  }
  return {
    total: one('SELECT COUNT(*) AS n FROM feedback'),
    helpful: one('SELECT COUNT(*) AS n FROM feedback WHERE helpful = 1'),
    unhelpful: one('SELECT COUNT(*) AS n FROM feedback WHERE helpful = 0'),
    docs: one('SELECT COUNT(DISTINCT doc_id) AS n FROM feedback'),
    lastAt: (() => {
      try {
        const r = db.prepare('SELECT MAX(at) AS t FROM feedback').get() as
          | { t?: string }
          | undefined
        return String(r?.t ?? '')
      } catch {
        return ''
      }
    })(),
  }
}

/**
 * 「没人看的知识」——**用于发现该合并或删掉的条目**。
 *
 * 只统计有反馈记录的；**完全没反馈的不算**（那可能是没人看过，
 * 而不是没用 —— 两者不能混）。所以这里返回「明确被标为没用」的。
 */
export function unhelpfulDocs(db: Db, limit = 20): Array<{ docId: string; count: number }> {
  try {
    return (
      db
        .prepare(
          `SELECT doc_id, COUNT(*) AS count FROM feedback
           WHERE helpful = 0 GROUP BY doc_id ORDER BY count DESC LIMIT ?`,
        )
        .all(limit) as Array<Record<string, unknown>>
    ).map((r) => ({ docId: String(r.doc_id), count: Number(r.count) }))
  } catch {
    return []
  }
}
