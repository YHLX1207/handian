/**
 * 版本快照：查看、对比、回退。
 *
 * 设计要点
 * --------
 * - **回退也是追加**：回退到旧版本时不删除新版本，而是把旧内容作为**新版本**写入。
 *   这样「回退错了」还能再回来（S8 的精神）。
 * - 回退前先给当前内容存一份恢复点。
 * - 只回退正文——元数据（status/tags/sources）属于当前工作状态，不动。
 */
import type { Db } from './db/db.ts'
import type { Paths } from './paths.ts'
import { getDoc, snapshotVersion, writeDoc } from './store.ts'
import { renderText as renderDiff, structured as structuredDiff } from './diffview.ts'
export interface VersionRow {
  stamp: string
  title: string
  createdAt: string
  note: string
  size: number
}
/** 某篇的版本列表（新的在前）。 */
export function listVersions(db: Db, slug: string, limit = 50): VersionRow[] {
  const doc = getDoc(db, slug)
  if (!doc) return []
  return (
    db
      .prepare(
        `SELECT stamp, title, created_at, note, LENGTH(body) AS size
         FROM versions WHERE doc_id = ? ORDER BY created_at DESC LIMIT ?`,
      )
      .all(doc.id, limit) as Array<Record<string, unknown>>
  ).map((r) => ({
    stamp: String(r.stamp),
    title: String(r.title ?? ''),
    createdAt: String(r.created_at),
    note: String(r.note ?? ''),
    size: Number(r.size ?? 0),
  }))
}
/** 取某版本正文。 */
function getVersion(db: Db, slug: string, stamp: string): string | null {
  const doc = getDoc(db, slug)
  if (!doc) return null
  const row = db
    .prepare('SELECT body FROM versions WHERE doc_id = ? AND stamp = ?')
    .get(doc.id, stamp) as { body?: string } | undefined
  return row?.body ?? null
}
/**
 * 文本版差异（给人看）。
 *
 * **转发给 `diffview`**，不再自己实现一份——早先这里手写了一个 LCS，
 * 和 `diffview.ts` 是两套算法，行为会漂（一处算 replace、一处算 delete+insert）。
 * 单一实现，两处调用。
 */
export function diffText(left: string, right: string, a: string, b: string): string {
  return renderDiff(left, right, a, b, 2)
}
/**
 * 结构化差异（**给面板画绿增红删 + 词元高亮 + 并排**）。
 *
 * 文本版只够命令行看；面板要的是结构 —— 每行是 add/del/mod、
 * 行内每段标出 changed，前端才能上色。
 */
export function structuredVersions(
  db: Db,
  slug: string,
  a: string,
  b = '@now',
): ReturnType<typeof structuredDiff> {
  const left = getVersion(db, slug, a) ?? ''
  const right = b === '@now'
    ? (getDoc(db, slug)?.body ?? '')
    : (getVersion(db, slug, b) ?? '')
  return structuredDiff(left, right, { leftLabel: a, rightLabel: b, context: 3 })
}
/** 候选 vs 当前内容的结构化差异（审核流用）。 */
export function structuredProposal(
  db: Db,
  currentBody: string,
  proposedBody: string,
  leftLabel = '当前（磁盘）',
  rightLabel = '候选',
  /**
   * 变更点前后保留几行。传很大的值等于**不折叠** ——
   * 逐行挑选合并必须这样：折叠掉的未变行不在 hunks 里，
   * 就拼不回完整正文（拼出来的会缺一大段，而且看起来「成功」了）。
   */
  context = 3,
): ReturnType<typeof structuredDiff> {
  return structuredDiff(currentBody, proposedBody, { leftLabel, rightLabel, context })
}
/** 统计差异行数（供面板显示）。 */
export function diffStat(db: Db, slug: string, stamp: string, target = '@now'): {
  added: number
  removed: number
  changed: number
} {
  const d = structuredVersions(db, slug, stamp, target)
  return d.stats
}
/**
 * 回退到某版本。
 *
 * **回退也是追加**：先把当前内容存一份恢复点，再把旧内容作为新版本写入。
 */
export function restore(
  db: Db,
  p: Paths,
  slug: string,
  stamp: string,
): { slug: string; restoredFrom: string; recoveryPoint: string } {
  const doc = getDoc(db, slug)
  if (!doc) throw new Error(`没有这篇知识：${slug}`)
  const old = getVersion(db, slug, stamp)
  if (old === null) throw new Error(`没有版本 ${stamp}`)
  // S8：回退前给当前内容存恢复点
  const recoveryPoint = snapshotVersion(db, doc, `回退到 ${stamp} 前的恢复点`)
  doc.body = old
  writeDoc(db, p, doc, { snapshot: true })
  return { slug, restoredFrom: stamp, recoveryPoint }
}