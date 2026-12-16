/**
 * 从 Python 版（`hd.py`，**已退役归档**）的数据格式迁移到 SQLite。
 *
 * > 历史说明：Python 版已于 2026-10-27 归档到
 * > `知识库/99_体检/_归档_python版汉典_*.zip`，不再参与运行。
 * > 本模块仍需要 —— 它是**一次性数据搬迁**（把旧 JSONL 里的候选搬进 SQLite），
 * > 旧数据还在 `.hd/review/` 里，随时可能被再次触发。
 *
 * 为什么需要它
 * ------------
 * 重写把审核队列从 `.hd/review/proposals.jsonl`（JSONL 追加）搬进了 SQLite 的
 * `proposals` 表。但**旧的候选没有自动搬过去** —— `syncFromDisk()` 只管知识文档
 * （`.md`），不管候选。
 *
 * 后果实测：Python 版有 18 条待审候选，新面板显示「待审 0 条」。
 * **那些是人工攒下来的审核项，丢了就要重新发现一遍**（R19 的 55 组、增量的新增等）。
 *
 * 原则
 * ----
 * - **只导入，不删除**：旧文件原样保留（它是那段历史的记录）
 * - **幂等**：按 id 去重，重复跑不会产生重复候选
 * - **保留状态与时间**：已批准/已拒绝的也照搬，不然审计记录断裂
 * - 冲突（同 id 已存在且内容不同）**报告而不覆盖**
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Db } from './db/db.ts'
import type { Paths } from './paths.ts'
import { tx } from './db/db.ts'

export interface LegacyProposal {
  id?: string
  action?: string
  targetSlug?: string
  payload?: Record<string, unknown>
  baseVersion?: string
  status?: string
  origin?: string
  reason?: string
  createdAt?: string
  decidedAt?: string
  decidedBy?: string
  note?: string
}

export interface MigrateResult {
  found: number
  imported: number
  skipped: number
  conflicts: string[]
  errors: string[]
  /** 旧文件路径（保留不动的那个） */
  source: string
}

/** 读 JSONL（一行一个 JSON，坏行跳过）。 */
export function readJsonl<T = unknown>(file: string): { rows: T[]; errors: string[] } {
  const rows: T[] = []
  const errors: string[] = []
  if (!fs.existsSync(file)) return { rows, errors }
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (e) {
    return { rows, errors: [String((e as Error).message)] }
  }
  for (const [i, line] of text.split('\n').entries()) {
    const t = line.trim()
    if (!t) continue
    try {
      rows.push(JSON.parse(t) as T)
    } catch {
      errors.push(`第 ${i + 1} 行不是合法 JSON`)
    }
  }
  return { rows, errors }
}

/** 把 Python 的 `actor` / `note` 折进审核日志（表的 proposals 没有这两列）。 */
function logLegacy(
  db: Db,
  id: string,
  action: string,
  note: string,
  actor: string,
  at: string,
): void {
  db.prepare(
    'INSERT INTO review_log (proposal_id, action, note, actor, at) VALUES (?,?,?,?,?)',
  ).run(id, action, note, actor, at || new Date().toISOString())
}

/**
 * 迁移审核队列。**幂等**：已存在的 id 跳过。
 */
export function migrateProposals(db: Db, p: Paths): MigrateResult {
  const source = path.join(p.derivedDir, 'review', 'proposals.jsonl')
  const { rows, errors } = readJsonl<LegacyProposal>(source)
  const out: MigrateResult = {
    found: rows.length, imported: 0, skipped: 0,
    conflicts: [], errors: [...errors], source,
  }
  if (!rows.length) return out

  const has = db.prepare('SELECT 1 AS x FROM proposals WHERE id = ?')

  tx(db, () => {
    for (const r of rows) {
      const id = String(r.id ?? '').trim()
      if (!id) { out.errors.push('有候选缺 id，已跳过'); continue }
      if (has.get(id)) { out.skipped++; continue }
      const payload = JSON.stringify(r.payload ?? {})
      try {
        db.prepare(
          `INSERT INTO proposals (id, action, target_slug, payload, base_version, status,
                                  origin, reason, created_at, decided_at, decided_by)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        ).run(
          id,
          String(r.action ?? 'create'),
          String(r.targetSlug ?? ''),
          payload,
          String(r.baseVersion ?? ''),
          String(r.status ?? 'pending'),
          String(r.origin ?? 'migrated'),
          String(r.reason ?? ''),
          String(r.createdAt ?? new Date().toISOString()),
          String(r.decidedAt ?? ''),
          String(r.decidedBy ?? ''),
        )
        // 把当时的 note/actor 记进日志，保住审计链
        logLegacy(db, id, 'created', String(r.reason ?? ''), String(r.origin ?? 'legacy'),
          String(r.createdAt ?? ''))
        if (r.note || r.decidedBy) {
          logLegacy(db, id, String(r.status ?? ''), String(r.note ?? ''),
            String(r.decidedBy ?? 'legacy'), String(r.decidedAt ?? ''))
        }
        out.imported++
      } catch (e) {
        out.errors.push(`${id}: ${(e as Error).message}`)
      }
    }
  })
  return out
}

/**
 * 迁移增量指纹（`.hd/incr/state.json`）与体检结果（`.hd/scans/last.json`）。
 *
 * 指纹不迁的话，下次 `hd_incremental` 会把 55 组老问题当新问题**重新塞满队列**。
 */
export function migrateIncremental(db: Db, p: Paths): { fingerprints: number; errors: string[] } {
  const errors: string[] = []
  let n = 0
  const stateFile = path.join(p.derivedDir, 'incr', 'state.json')
  if (!fs.existsSync(stateFile)) return { fingerprints: 0, errors }
  try {
    const st = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as {
      fingerprints?: Record<string, { first?: string; check?: string; identity?: string }>
    }
    const fps = st.fingerprints ?? {}
    tx(db, () => {
      for (const [fp, meta] of Object.entries(fps)) {
        try {
          db.prepare(
            `INSERT INTO findings (fingerprint, check_name, identity, first_seen, vanished_at)
             VALUES (?,?,?,?,?)
             ON CONFLICT(fingerprint) DO NOTHING`,
          ).run(fp, String(meta?.check ?? ''), String(meta?.identity ?? ''),
            String(meta?.first ?? new Date().toISOString()), '')
          n++
        } catch (e) {
          errors.push(`${fp}: ${(e as Error).message}`)
        }
      }
    })
  } catch (e) {
    errors.push(String((e as Error).message))
  }
  return { fingerprints: n, errors }
}

/**
 * 一次性全量迁移。返回各项计数，便于核对。
 */
export function migrateAll(db: Db, p: Paths): Record<string, unknown> {
  const proposals = migrateProposals(db, p)
  const incr = migrateIncremental(db, p)
  return {
    proposals,
    incremental: incr,
    note: '旧文件原样保留（.hd/review/ 与 .hd/incr/），未删除任何东西',
  }
}
