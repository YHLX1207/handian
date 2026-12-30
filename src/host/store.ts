/**
 * 知识仓库：把 `.md` 同步进 SQLite，并提供增删改查。
 *
 * 一致性策略
 * ----------
 * **`.md` 是真相，SQLite 是索引。** 所以：
 *   - 写：先写 `.md`（原子），再更新索引
 *   - 读：优先信 `.md`；索引缺条目时按需补
 *   - 同步：`syncFromDisk()` 全量核对（正文哈希不一致就重写索引行）
 *
 * 为什么不做「写意图表」：正文在 `.md`，索引可以随时从磁盘重建。
 * 因此不存在需要两阶段提交的写入。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Db } from './db/db.ts'
import { tx } from './db/db.ts'
import type { Paths } from './paths.ts'
import { parseYaml } from './yamlite.ts'
import {
  bodyHash,
  parseDoc,
  serializeDoc,
  slugify,
  writeFileAtomic,
  type Doc,
  type Kind,
  type Source,
} from './model.ts'

/** 知识源清单（哪 些目录算知识）。与旧版 sources.yml 语义一致。 */
export interface Manifest {
  knowledge_roots: Array<{
    path: string
    kind?: string
    include?: string[]
    exclude?: string[]
  }>
  scan_exclude?: { dirs?: string[]; files?: string[] }
}

export const DEFAULT_MANIFEST: Manifest = {
  knowledge_roots: [
    { path: '10_规范', kind: 'convention' },
    { path: '30_语料', kind: 'memory', include: ['*.md'] },
    { path: '40_模组档案', kind: 'profile', include: ['*.md'], exclude: ['_空骨架', '模组清单.md'] },
    { path: '50_知识', kind: '' },
  ],
  scan_exclude: {
    dirs: ['.git', '.hd', 'node_modules', '__pycache__', '_空骨架', '.venv'],
    files: ['*.env', '.credentials*', '.npmrc', '.netrc', '*.key', '*.pem', '*.pfx'],
  },
}

/** 极简 glob：只支持 `*`，够本项目的清单用。 */
function globMatch(name: string, pattern: string): boolean {
  const rx = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$',
    'i',
  )
  return rx.test(name)
}

/** 读清单；没有就用默认值。 */
export function loadManifest(p: Paths): Manifest {
  if (!fs.existsSync(p.manifestPath)) return DEFAULT_MANIFEST
  try {
    const parsed = parseYaml(fs.readFileSync(p.manifestPath, 'utf8'))
    const rootsRaw = parsed.knowledge_roots
    if (!Array.isArray(rootsRaw) || !rootsRaw.length) return DEFAULT_MANIFEST
    const roots: Manifest['knowledge_roots'] = []
    for (const r of rootsRaw) {
      if (!r || typeof r !== 'object') continue
      const o = r as Record<string, unknown>
      const rel = String(o.path ?? '').trim()
      if (!rel) continue
      roots.push({
        path: rel,
        kind: o.kind === undefined || o.kind === null ? '' : String(o.kind),
        include: Array.isArray(o.include) ? (o.include as unknown[]).map(String) : undefined,
        exclude: Array.isArray(o.exclude) ? (o.exclude as unknown[]).map(String) : undefined,
      })
    }
    if (!roots.length) return DEFAULT_MANIFEST
    const se = (parsed.scan_exclude ?? {}) as Record<string, unknown>
    return {
      knowledge_roots: roots,
      scan_exclude: {
        dirs: Array.isArray(se.dirs) ? (se.dirs as unknown[]).map(String) : DEFAULT_MANIFEST.scan_exclude?.dirs,
        files: Array.isArray(se.files) ? (se.files as unknown[]).map(String) : DEFAULT_MANIFEST.scan_exclude?.files,
      },
    }
  } catch {
    // 清单坏了就用默认值，不影响知识
  }
  return DEFAULT_MANIFEST
}

/** 按清单枚举 `.md` 文件，返回 [{path, declaredKind}]。 */
export function listKnowledgeFiles(p: Paths): Array<{ path: string; declaredKind: string }> {
  const mf = loadManifest(p)
  const out: Array<{ path: string; declaredKind: string }> = []
  for (const root of mf.knowledge_roots) {
    const base = path.join(p.kbRoot, root.path)
    if (!fs.existsSync(base)) continue
    const include = root.include ?? ['*.md']
    const exclude = root.exclude ?? []
    const walk = (dir: string): void => {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        if (exclude.includes(ent.name)) continue
        const full = path.join(dir, ent.name)
        if (ent.isDirectory()) { walk(full); continue }
        if (!include.some((pat) => globMatch(ent.name, pat))) continue
        if (exclude.some((pat) => globMatch(ent.name, pat))) continue
        out.push({ path: full, declaredKind: root.kind ?? '' })
      }
    }
    walk(base)
  }
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

/** 同步磁盘 → 索引。返回 {docs, errors, changed}。 */
export function syncFromDisk(
  db: Db,
  p: Paths,
): { docs: number; errors: string[]; changed: number } {
  const files = listKnowledgeFiles(p)
  const errors: string[] = []
  let changed = 0
  const seenSlugs = new Set<string>()

  tx(db, () => {
    for (const f of files) {
      let text: string
      try {
        text = fs.readFileSync(f.path, 'utf8')
      } catch (e) {
        errors.push(`${f.path}: ${String((e as Error).message)}`)
        continue
      }
      let doc: Doc
      try {
        doc = parseDoc(text, f.path, f.declaredKind)
      } catch (e) {
        errors.push(`${f.path}: ${(e as Error).message}`)
        continue
      }
      seenSlugs.add(doc.slug)
      const hash = bodyHash(doc.body)
      const existing = db
        .prepare('SELECT body_hash FROM docs WHERE slug = ?')
        .get(doc.slug) as { body_hash?: string } | undefined
      if (existing && existing.body_hash === hash) continue
      upsertDoc(db, doc, hash)
      changed++
    }
    // 磁盘上已经没有的 slug：从索引移除（正文本就没了，索引不该留着）
    for (const row of db.prepare('SELECT slug FROM docs').all() as Array<{ slug: string }>) {
      if (!seenSlugs.has(row.slug)) {
        db.prepare('DELETE FROM docs WHERE slug = ?').run(row.slug)
        changed++
      }
    }
  })
  return { docs: seenSlugs.size, errors, changed }
}

/** 写一行（含 tags/sources）。 */
export function upsertDoc(db: Db, doc: Doc, hash = bodyHash(doc.body)): void {
  db.prepare(
    `INSERT INTO docs (id, slug, title, kind, status, verify_state, confidence, parent,
                       path, body_hash, body_text, kb_id, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(slug) DO UPDATE SET
       title=excluded.title, kind=excluded.kind, status=excluded.status,
       verify_state=excluded.verify_state, confidence=excluded.confidence,
       parent=excluded.parent, path=excluded.path, body_hash=excluded.body_hash,
       body_text=excluded.body_text, updated_at=excluded.updated_at`,
  ).run(
    doc.id, doc.slug, doc.title, doc.kind, doc.status, doc.verifyState,
    doc.confidence, doc.parent, doc.path, hash, doc.body, '',
    doc.createdAt, doc.updatedAt,
  )
  const docId = (db.prepare('SELECT id FROM docs WHERE slug = ?').get(doc.slug) as { id: string }).id
  db.prepare('DELETE FROM tags WHERE doc_id = ?').run(docId)
  for (const t of doc.tags) {
    db.prepare('INSERT OR IGNORE INTO tags (doc_id, tag) VALUES (?,?)').run(docId, t)
  }
  db.prepare('DELETE FROM sources WHERE doc_id = ?').run(docId)
  doc.sources.forEach((s, i) => {
    /**
     * ⚠️ `locator` 必须**兜底成空串**。
     *
     * `node:sqlite` 不接受 `undefined` 作为绑定值 —— 直接
     * `TypeError: Provided value cannot be bound to SQLite parameter 5`。
     * 而 `locator` 在类型上是可选字段（`createProposal` 只强制 `kind` + `ref`），
     * 于是「候选没写 locator → 批准 → 写库」这条路会**整条崩掉**。
     * 实测踩过（2026-10-28 端到端验证 `unreject` 时暴露）。
     *
     * `kind` 与 `ref` 同理兜底：P6 里它们是必填，但数据可能来自旧文件或
     * 手工构造的候选 —— 不该让一条脏来源把整次批准搞崩。
     */
    const kind = typeof s.kind === 'string' && (s.kind as string) !== '' ? s.kind : 'file'
    const ref = s.ref === undefined || s.ref === null ? '' : String(s.ref)
    const locator = typeof s.locator === 'string' ? s.locator : ''
    db.prepare(
      'INSERT INTO sources (doc_id, seq, kind, ref, locator) VALUES (?,?,?,?,?)',
    ).run(docId, i, kind, ref, locator)
  })
}

/**
 * 从**索引**读一篇（不碰磁盘）。
 *
 * 这是正文双存的收益所在：检索一次要取几十条，若每条都 `readFileSync` + 解析
 * frontmatter，规模上去就成瓶颈。索引里有完整正文副本，直接拼出来即可。
 *
 * 代价是可能与 `.md` 不一致 —— 所以 `getDoc` 会校验哈希，不一致就回来重读。
 * **检索走索引（快），单篇读走校验（准）**，这是刻意的分工。
 */
export function readDocFromIndex(db: Db, slug: string): Doc | null {
  const full = db.prepare('SELECT * FROM docs WHERE slug = ?').get(slug) as
    | Record<string, unknown>
    | undefined
  if (!full) return null
  const docId = String(full.id)
  const tags = (db.prepare('SELECT tag FROM tags WHERE doc_id = ?').all(docId) as Array<{ tag: string }>)
    .map((t) => t.tag)
  const sources = (db
    .prepare('SELECT kind, ref, locator FROM sources WHERE doc_id = ? ORDER BY seq')
    .all(docId) as Array<{ kind: string; ref: string; locator: string }>)
    .map((s) => ({ kind: s.kind as Source['kind'], ref: s.ref, locator: s.locator }))
  return {
    id: docId,
    slug: String(full.slug),
    title: String(full.title),
    kind: String(full.kind) as Kind,
    status: String(full.status) as Doc['status'],
    verifyState: String(full.verify_state),
    confidence: String(full.confidence),
    tags,
    parent: String(full.parent ?? ''),
    path: String(full.path ?? ''),
    body: String(full.body_text ?? ''),
    sources,
    createdAt: String(full.created_at),
    updatedAt: String(full.updated_at),
  }
}

/**
 * 按 slug 取一篇。
 *
 * **先读索引，再拿 `.md` 的哈希校验**：一致就返回索引副本（不解析 frontmatter）；
 * 不一致说明有人直接改了 `.md`（那是源头），于是重读文件、回写索引、返回新内容。
 *
 * `verify: false` 时跳过校验（检索内部用，追求快）。
 */
export function getDoc(db: Db, slug: string, opts: { verify?: boolean } = {}): Doc | null {
  const verify = opts.verify !== false
  const indexed = readDocFromIndex(db, slug)
  if (!indexed) return null
  if (!verify) return indexed
  const target = indexed.path
  if (!target || !fs.existsSync(target)) return indexed
  let onDisk: Doc
  try {
    onDisk = parseDoc(fs.readFileSync(target, 'utf8'), target)
  } catch {
    return indexed          // 文件读坏了：用索引副本，不把知识弄丢
  }
  if (bodyHash(onDisk.body) === bodyHash(indexed.body)) return indexed
  // `.md` 是源头 —— 它以新，回写索引
  upsertDoc(db, onDisk)
  return onDisk
}

/**
 * 写一篇：落 `.md` + 更新索引 + 存版本快照。
 *
 * **两阶段提交**（正文双存的代价）
 * ------------------------------------------------------------------
 * 顺序很关键，不能图省事合成一个事务：
 *   ① 登记写意图并**立即提交** —— 崩溃后它还留着，恢复时才有线索
 *   ② 写 `.md`（原子写）
 *   ③ 更新索引 + 删意图（一个事务）
 *
 * 若中途崩：意图留着。下次启动 `recoverWriteIntents` 按它判断
 * 「文件写成没有」，然后补齐或回滚。**这样不会出现「库里说改了、文件没改」
 * 或相反的不一致状态。**
 */
export function writeDoc(db: Db, p: Paths, doc: Doc, opts: { snapshot?: boolean; inTx?: () => void } = {}): Doc {
  // 新文档落到哪：**按 kind 分目录**（2026-10-29 修）。
  // 之前一律写 50_知识，导致历史初稿 profile 落到知识目录里 ——
  // `hd_prep` 只扫 40_模组档案，于是档案写了也用不上；`syncFromDisk` 还会把它的 kind 判丢。
  const newDir = doc.kind === 'profile' ? '40_模组档案' : '50_知识'
  const target = doc.path && doc.path.endsWith('.md')
    ? doc.path
    : path.join(p.kbRoot, newDir, `${slugify(doc.slug)}.md`)
  doc.path = target
  doc.updatedAt = new Date().toISOString()
  const text = serializeDoc(doc)
  const hash = bodyHash(doc.body)

  // ① 登记意图（独立提交，确保崩溃后仍在）
  db.prepare(
    `INSERT INTO write_intents (doc_id, path, hash, created_at) VALUES (?,?,?,?)
     ON CONFLICT(doc_id) DO UPDATE SET
       path=excluded.path, hash=excluded.hash, created_at=excluded.created_at`,
  ).run(doc.id, target, hash, new Date().toISOString())

  // ② 写文件
  //    先留住旧内容：万一 ③ 里的事务回滚，要把磁盘也退回去，
  //    否则会出现「文件已是新正文、索引/审核单回滚成旧状态」。
  let prevText: string | null = null
  try { prevText = fs.readFileSync(target, 'utf8') } catch { /* 新文件 */ }
  writeFileAtomic(target, text)

  // ③ 更新索引 + 删意图（调用方附加的 inTx 钩子也在同一事务里，一起提交/回滚）
  try {
    tx(db, () => {
      upsertDoc(db, doc, hash)
      db.prepare('DELETE FROM write_intents WHERE doc_id = ?').run(doc.id)
      opts.inTx?.()
    })
  } catch (e) {
    // 事务回滚了：磁盘也必须回滚，并把写意图一并清掉（不留半截事务）。
    // 若磁盘回滚失败，则保留意图，让 recoverWriteIntents 按文件对齐索引。
    let restored = false
    try {
      if (prevText !== null) writeFileAtomic(target, prevText)
      else if (fs.existsSync(target)) fs.rmSync(target, { force: true })
      restored = true
    } catch { /* 恢复失败：保留意图 */ }
    if (restored) {
      try { db.prepare('DELETE FROM write_intents WHERE doc_id = ?').run(doc.id) } catch { /* 忽略 */ }
    }
    throw e
  }

  if (opts.snapshot !== false) snapshotVersion(db, doc)
  return doc
}

/**
 * 崩溃恢复：处理遗留的写意图。
 *
 * 对每条孤儿意图，比「文件里的正文哈希」与「意图里记的哈希」：
 *   - 相等 → 文件已经写成，只是索引没跟上 → 补写索引
 *   - 不等 → 文件没写成（或被人改过），**`.md` 是源头** → 从文件重建索引
 * 两种情况都清掉意图。
 *
 * 返回处理条数与明细，便于诊断。
 */
export function recoverWriteIntents(db: Db, p: Paths): { recovered: number; details: string[] } {
  const rows = db.prepare('SELECT doc_id, path, hash FROM write_intents').all() as Array<{
    doc_id: string
    path: string
    hash: string
  }>
  const details: string[] = []
  for (const r of rows) {
    let onDisk: Doc | null = null
    try {
      if (r.path && fs.existsSync(r.path)) {
        onDisk = parseDoc(fs.readFileSync(r.path, 'utf8'), r.path)
      }
    } catch { /* 文件读不了：当没写成 */ }

    if (onDisk && bodyHash(onDisk.body) === r.hash) {
      // 文件已写成，索引没跟上 → 补索引
      upsertDoc(db, onDisk, r.hash)
      details.push(`补齐索引：${onDisk.slug}（文件已写成）`)
    } else if (onDisk) {
      // 文件与意图不符：以文件为准
      upsertDoc(db, onDisk)
      details.push(`按文件重建索引：${onDisk.slug}（文件内容与意图不符）`)
    } else {
      // 文件不在：索引里的旧内容保留，只清意图并记一笔
      details.push(`意图无对应文件，已忽略：${r.path}`)
    }
    db.prepare('DELETE FROM write_intents WHERE doc_id = ?').run(r.doc_id)
  }
  void p
  return { recovered: rows.length, details }
}

/**
 * 真正删掉一篇知识：`.md` + 索引行 + 标签/来源/版本。
 *
 * ⚠️ 为什么必须有它（2026-10-31 审计）
 * -----------------------------------
 * 早先 `approve()` 的 delete 分支只 `DELETE FROM docs`，删文件那步调的是
 * `globalThis.__hdUnlink` —— 那个全局**全仓从未被赋值**，于是永远是空操作。
 * 后果：索引删了、`.md` 还在 → 下次 `syncFromDisk()` 把它重新读回来 →
 * **删掉的知识复活**（实测：批准 delete 后 docs 0 条，再同步变回 1 条）。
 * 而 `versions` 表没有外键，还会留下指向已删文档的孤儿行。
 *
 * 语义：**`.md` 是源头，源头不删就不算删。**
 * 所以这里先删文件（失败就报错，不假装成功），再删索引与关联行。
 */
export function removeDoc(
  db: Db,
  slug: string,
  opts: { inTx?: () => void } = {},
): { removed: boolean; path: string; reason?: string } {
  const doc = getDoc(db, slug)
  if (!doc) return { removed: false, path: '', reason: '没有这篇知识' }
  const target = doc.path
  let prevText: string | null = null
  if (target && fs.existsSync(target)) {
    try {
      prevText = fs.readFileSync(target, 'utf8')
      fs.rmSync(target, { force: true })
    } catch (e) {
      // 文件删不掉就**不要**删索引 —— 否则又变成「索引没了、文件还在」的复活局
      return { removed: false, path: target, reason: `删文件失败：${(e as Error).message}` }
    }
  }
  try {
    tx(db, () => {
      // tags / sources 有 ON DELETE CASCADE，但显式删一遍更稳（老库可能没开外键）
      db.prepare('DELETE FROM tags WHERE doc_id = ?').run(doc.id)
      db.prepare('DELETE FROM sources WHERE doc_id = ?').run(doc.id)
      db.prepare('DELETE FROM versions WHERE doc_id = ?').run(doc.id)
      db.prepare('DELETE FROM docs WHERE slug = ?').run(slug)
      opts.inTx?.()
    })
  } catch (e) {
    // 事务回滚：把删掉的文件放回去，保证「文件在、索引在」一起成立
    if (prevText !== null && target) {
      try { writeFileAtomic(target, prevText) } catch { /* 恢复失败：交给调用方报错 */ }
    }
    throw e
  }
  return { removed: true, path: target }
}

/** 存一份版本快照。 */
export function snapshotVersion(db: Db, doc: Doc, note = ''): string {  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  db.prepare(
    `INSERT OR REPLACE INTO versions (doc_id, stamp, body, title, created_at, note)
     VALUES (?,?,?,?,?,?)`,
  ).run(doc.id, stamp, doc.body, doc.title, new Date().toISOString(), note)
  return stamp
}

/** 全部 slug。 */
export function allSlugs(db: Db): string[] {
  return (db.prepare('SELECT slug FROM docs ORDER BY slug').all() as Array<{ slug: string }>)
    .map((r) => r.slug)
}

/** 统计。 */
export function stats(db: Db, p: Paths) {
  const n = (db.prepare('SELECT COUNT(*) AS c FROM docs').get() as { c: number }).c
  const byKind: Record<string, number> = {}
  for (const r of db.prepare('SELECT kind, COUNT(*) AS c FROM docs GROUP BY kind').all() as Array<{
    kind: string
    c: number
  }>) {
    byKind[r.kind] = r.c
  }
  const bytes = (db.prepare('SELECT COALESCE(SUM(LENGTH(body_text)),0) AS b FROM docs').get() as {
    b: number
  }).b
  return { docs: n, byKind, bodyBytes: bytes, kbRoot: p.kbRoot, dbPath: p.dbPath }
}
