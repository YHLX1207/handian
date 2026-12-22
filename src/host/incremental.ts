/**
 * incremental —— 增量更新：只把**新出现**的问题变成候选。
 *
 * 定位（这点必须说清）
 * -------------------
 * 全量体检只要约 140 ms。所以「增量」**不是为了省计算**，而是为了
 * **不重复产出同样的候选**：第一次跑塞 55 条进审核队列，第二次若还是那 55 条，
 * 队列就没法用了。真正的痛点是噪声。
 *
 * 做法
 * ----
 * 1. 给每个发现项算**指纹**（稳定的、与顺序无关）
 * 2. 只对新指纹建候选；老指纹跳过并计入「已知」
 * 3. 比对上次，报告「哪些老问题已消失」（可能已修好）
 *
 * 关于「跨文件检查无法只看变更文件」
 * --------------------------------
 * R19 要判断「同一英文在**不同文件**里译法不同」，只读变过的文件得不出结论——
 * 必须看全量。所以这里退一步：**计算看全量，产出只看新增**。
 * 这是这套数据下唯一站得住的增量语义。
 */
import crypto from 'node:crypto'
import type { Db } from './db/db.ts'
import type { Paths } from './paths.ts'
import { createProposal, type Payload } from './review.ts'
import { runScan, type Finding } from './scan.ts'

export interface IncrResult {
  at: string
  entries: number
  files: number
  findings: number
  new: number
  known: number
  created: Array<{ fingerprint: string; proposal?: string; title: string }>
  skipped: Array<{ identity: string; why: string }>
  vanished: Array<{ fingerprint: string; identity: string }>
}

/**
 * 给一个发现项取「身份」。稳定、与顺序无关、**同一问题永远是同一个指纹**。
 *
 * 两个已修的漂移源（2026-12-23）：
 *   ① coverage 有两个发现（原版语料 / 术语库），都用 check='coverage' + file，
 *      早先 identity 都是 `coverage:file=xxx` → 同一个文件的两个发现撞成同一条，
 *      后一个覆盖前一个（实测 skipped 里同一文件出现两次）。
 *      现在 identity 带上**发现标题前缀**（vanilla/term），两者彻底分开。
 *   ② R19 的旧 identity 把当前译文变体列表拼进去 → 改了一处译法，整组指纹就变，
 *      旧问题 vanished、新问题重新入队。现在 identity 只用 `r19:en=英文`，
 *      变体变化视为同一问题的**内容更新**，不再产生「新问题」。
 */
function itemIdentity(check: string, item: Record<string, unknown>): string {
  if ('en' in item) {
    return `${check}:en=${item.en}`
  }
  if ('file' in item) {
    // 优先用发现项自带的 identityKey（coverage 的两个发现各带 vanilla/term）
    const kind = typeof item.identityKey === 'string' ? item.identityKey : ''
    return `${check}:${kind ? kind + ':' : ''}file=${item.file}`
  }
  if ('key' in item) return `${check}:key=${item.key}`
  if ('slug' in item) return `${check}:slug=${item.slug}`
  return `${check}:${JSON.stringify(item, Object.keys(item).sort()).slice(0, 200)}`
}

export function fingerprint(identity: string): string {
  return crypto.createHash('sha256').update(identity, 'utf8').digest('hex').slice(0, 16)
}

/** 把一项发现摊平成若干可独立跟踪的项。 */
function iterItems(f: Finding): Array<{ item: Record<string, unknown>; whole: boolean }> {
  const items = f.items ?? []
  if (!items.length) return [{ item: { _whole: f.title }, whole: true }]
  return items.map((it) => ({ item: it as Record<string, unknown>, whole: false }))
}

function titleFor(f: Finding, item: Record<string, unknown>): string {
  if ('en' in item) return `跨文件多译：${item.en}`
  if ('file' in item) {
    const kind = item.identityKey === 'term' ? '术语库' : item.identityKey === 'vanilla' ? '原版语料' : '依据'
    return `依据覆盖不足（${kind}）：${item.file}`
  }
  return String(f.title ?? '').slice(0, 80)
}

function bodyFor(f: Finding, item: Record<string, unknown>): string {
  const L: string[] = [`来源：增量体检（检查器 \`${f.check}\`）`, '']
  if ('en' in item) {
    L.push(`英文：${item.en}　涉及 ${item.count} 处`)
    L.push('')
    L.push('现有译法（同一英文在不同文件里不一致）：')
    const vs = Array.isArray(item.variants) ? (item.variants as Array<Record<string, unknown>>) : []
    for (const v of vs) L.push(`  - 「${v.zh}」×${v.count}`)
    L.push('')
    L.push('处理方式：逐组决定统一为哪一译法；若确实按界面域分化，')
    L.push('写进 `20_术语库/terms.csv` 的 `domain` 列声明为合法分歧。')
  } else if ('file' in item) {
    L.push(`文件：${item.file}　条目 ${item.n} 条`)
    L.push('')
    L.push('该文件的英文在原版语料/术语库里几乎命中不到——')
    L.push('意味着它只能靠模组档案与规则来译，别指望语料给依据。')
  } else {
    L.push(String(f.title ?? ''))
  }
  return L.join('\n')
}

/** 跑一次增量。 */
export function runIncremental(
  db: Db,
  p: Paths,
  opts: { maxNew?: number; dryRun?: boolean; actor?: string; keepDays?: number } = {},
): IncrResult {
  const maxNew = opts.maxNew ?? 20
  const dryRun = opts.dryRun ?? false

  /**
   * 清理长期「已消失」的指纹（2026-12-23）。
   *
   * 为什么需要：旧指纹（R19 变体列表拼进 identity、coverage 的 file-only identity）
   * 在升级后全部消失，若一直留着会污染 known/active 统计；而**当前仍在报的项**
   * 无论多久都不能删——它们每次都会 `ON CONFLICT ... vanished_at=''` 续命。
   * 只删 `vanished_at` 早于 N 天前的记录，N 由 `keepDays` 给（默认 30，0=不清理）。
   * 只在**真跑**时清理；dryRun 不能有副作用。
   */
  const keepDays = opts.keepDays ?? 30
  if (!dryRun && keepDays > 0) {
    const cutoff = new Date(Date.now() - keepDays * 24 * 3600 * 1000).toISOString()
    try {
      db.prepare("DELETE FROM findings WHERE vanished_at != '' AND vanished_at < ?").run(cutoff)
    } catch { /* 老库没有该列时忽略 */ }
  }

  const knownRows = db.prepare('SELECT fingerprint, identity FROM findings').all() as Array<{
    fingerprint: string
    identity: string
  }>
  const known = new Map(knownRows.map((r) => [r.fingerprint, r.identity]))

  const scan = runScan(p)
  const seen = new Map<string, { identity: string; check: string; item: Record<string, unknown>; finding: Finding }>()
  const newItems: Array<{ fp: string; identity: string; title: string }> = []
  let knownCount = 0

  for (const f of scan.findings) {
    for (const { item, whole } of iterItems(f)) {
      const identity = whole
        ? `${f.check}:title=${f.title}`
        : itemIdentity(f.check, item)
      const fp = fingerprint(identity)
      seen.set(fp, { identity, check: f.check, item, finding: f })
      if (known.has(fp)) knownCount++
      else newItems.push({ fp, identity, title: titleFor(f, item) })
    }
  }

  const vanished = [...known.keys()].filter((fp) => !seen.has(fp))

  const created: IncrResult['created'] = []
  const skipped: IncrResult['skipped'] = []
  let budget = Math.max(0, maxNew)
  /**
   * 只把**真的产出候选**的项记进指纹库（`findings` 表）。
   *
   * ⚠️ 早先这里记的是**全部** `newItems` —— 于是「超出本次配额」与
   * 「建候选失败」的项也被标成「已处理」，下一次跑就不再报（`known.has(fp)` 命中），
   * 而审核队列里根本没有它们。实测：3 个新问题 + `maxNew:1` → 建 1 条，
   * 另 2 条永久消失，第二次跑 `new = 0`。
   *
   * 这等于**静默丢问题**，与「增量只报新出现的」这个定位正相反 ——
   * 增量的承诺是「不重复报**已经报过**的」，不是「不报没报完的」。
   */
  const recorded: Array<{ fp: string; identity: string; check: string }> = []
  for (const it of newItems) {
    if (budget <= 0) { skipped.push({ identity: it.identity, why: '超出本次配额' }); continue }
    if (dryRun) { created.push({ fingerprint: it.fp, title: it.title }); budget--; continue }
    const meta = seen.get(it.fp)!
    const payload: Payload = {
      title: it.title,
      body: bodyFor(meta.finding, meta.item),
      kind: 'issue',
      confidence: 'medium',
      status: 'draft',
      sources: [{ kind: 'task', ref: `incremental:${meta.check}`, locator: it.identity.slice(0, 120) }],
    }
    try {
      const prop = createProposal(db, 'create', payload, {
        origin: 'incremental',
        actor: opts.actor ?? 'incremental',
        reason: `增量更新：新出现的问题（${meta.check}）`,
      })
      created.push({ fingerprint: it.fp, proposal: prop.id, title: it.title })
      recorded.push({ fp: it.fp, identity: it.identity, check: meta.check })
      budget--
    } catch (e) {
      skipped.push({ identity: it.identity, why: (e as Error).message })
    }
  }

  if (!dryRun) {
    const at = new Date().toISOString()
    for (const r of recorded) {
      db.prepare(
        `INSERT INTO findings (fingerprint, check_name, identity, first_seen, vanished_at)
         VALUES (?,?,?,?,?)
         ON CONFLICT(fingerprint) DO UPDATE SET vanished_at = ''`,
      ).run(r.fp, r.check, r.identity, at, '')
    }
    /**
     * 「消失」只针对**进过指纹库**的项。
     *
     * 注意 `vanished` 由 `known`（上次库里的）与 `seen`（这次扫到的）算，
     * 而这次因配额没建的项**在 `seen` 里**（它是这次扫到的），所以不会被误判为消失 ——
     * 它只是没被记进库，下次仍算「新」。这正是我们要的。
     */
    for (const fp of vanished) {
      db.prepare('UPDATE findings SET vanished_at = ? WHERE fingerprint = ?').run(at, fp)
    }
  }

  return {
    at: new Date().toISOString(),
    entries: scan.entries,
    files: scan.files,
    findings: scan.findings.length,
    new: newItems.length,
    known: knownCount,
    created,
    skipped,
    vanished: vanished.map((fp) => ({ fingerprint: fp, identity: known.get(fp) ?? '' })),
  }
}

/** 状态。 */
export function incrementalStatus(db: Db): Record<string, unknown> {
  const total = (db.prepare('SELECT COUNT(*) AS c FROM findings').get() as { c: number }).c
  const vanished = (db
    .prepare("SELECT COUNT(*) AS c FROM findings WHERE vanished_at != ''")
    .get() as { c: number }).c
  return { known: total, vanished, active: total - vanished }
}

/** 清空增量状态（下次会把所有问题当新的）。 */
export function resetIncremental(db: Db): void {
  db.prepare('DELETE FROM findings').run()
}
