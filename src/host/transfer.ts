/**
 * transfer —— 导入导出（Markdown / JSON）。
 *
 * 为什么需要它
 * ------------
 * Python 版有 `transfer.py`（251 行），TS 版重写时漏了。后果：
 * **换机器、备份知识、把知识进 Git 都做不到** —— 知识只能在 SQLite 里，出不来。
 *
 * 设计要点
 * --------
 * - **Markdown 是交换格式**：带 frontmatter，人类可读写、可进 Git（符合 P1）
 * - **导入默认落草稿**：即使文件里写 `status: approved` 也**不绕过审核**（S1 精神）
 * - **同名跳过 + 内容哈希去重**：同 slug 跳过；同正文异 slug 也算重复
 * - **导入有上限**：篇数与字节都限，防一次灌爆
 * - **导出可整库或单篇**：整库给一个文件，便于进 Git
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Db } from './db/db.ts'
import { tx } from './db/db.ts'
import type { Paths } from './paths.ts'
import type { Doc, Kind, Source } from './model.ts'
import { KINDS, parseYamlSubset, serializeDoc, slugify, splitFrontmatter } from './model.ts'
import { getDoc, listKnowledgeFiles, readDocFromIndex, upsertDoc, writeDoc } from './store.ts'
import { read as readSettings } from './settings.ts'

export class TransferError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** 正文归一化后取哈希（用于判重）。 */
function bodyHash(body: string): string {
  const norm = (body || '').replace(/\s+/g, ' ').trim()
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16)
}

// ------------------------------------------------------------------ 导出

/**
 * 导出单篇为 Markdown（带 frontmatter，可读可改、可进 Git）。
 */
export function exportDocMd(db: Db, slug: string): string {
  const doc = readDocFromIndex(db, slug)
  if (!doc) throw new TransferError('NOT_FOUND', `没有这篇知识：${slug}`)
  return serializeDoc({ ...doc, path: '' })
}

/**
 * 导出整库为**一个** Markdown 文件。
 *
 * 为什么合成一篇而不是一堆文件：便于一次复制/提交，
 * 也便于 diff 看出「这次导出的和上次差在哪」。
 * 每篇之间用 `<!-- hd:doc ... -->` 分隔，导入时按这个标记切回来。
 */
export function exportAllMd(db: Db): { text: string; count: number } {
  const rows = db
    .prepare('SELECT slug FROM docs ORDER BY kind, slug')
    .all() as Array<{ slug: string }>
  const parts: string[] = [
    '# 汉典知识库导出',
    '',
    `> 导出时刻：${new Date().toISOString()}　篇数：${rows.length}`,
    // ⚠️ 说明文字里**不能出现分隔标记的字面形式**（这里拼出来），
    //    否则解析器会把这段说明也当成一篇 —— 实测踩过：
    //    2 篇的导出被解析成 3 篇，多出来的第一篇 slug 是 `untitled`。
    '> 每篇以 HTML 注释 `hd' + ':doc` 分隔；正文用 Markdown。',
    '',
  ]
  for (const r of rows) {
    const doc = readDocFromIndex(db, r.slug)
    if (!doc) continue
    parts.push(mdSection(doc))
  }
  return { text: parts.join('\n'), count: rows.length }
}

/** 一篇的导出片段。 */
function mdSection(doc: Doc): string {
  const lines: string[] = []
  lines.push('<!-- hd:doc')
  lines.push(`id: ${doc.id}`)
  lines.push(`slug: ${doc.slug}`)
  lines.push(`title: ${doc.title}`)
  lines.push(`kind: ${doc.kind}`)
  lines.push(`status: ${doc.status}`)
  lines.push(`verifyState: ${doc.verifyState}`)
  lines.push(`confidence: ${doc.confidence}`)
  if (doc.tags.length) lines.push(`tags: [${doc.tags.join(', ')}]`)
  if (doc.parent) lines.push(`parent: ${doc.parent}`)
  for (const s of doc.sources) {
    lines.push(`- source: ${s.kind}|${s.ref}|${s.locator}`)
  }
  lines.push('-->')
  lines.push('')
  lines.push(`## ${doc.title}`)
  lines.push('')
  lines.push((doc.body || '').replace(/^\n+/, ''))
  lines.push('')
  return lines.join('\n')
}

/** 导出为 JSON（结构化，便于程序处理）。 */
export function exportAllJson(db: Db): { data: Record<string, unknown>; count: number } {
  const rows = db
    .prepare('SELECT slug FROM docs ORDER BY kind, slug')
    .all() as Array<{ slug: string }>
  const docs = rows
    .map((r) => readDocFromIndex(db, r.slug))
    .filter((d): d is Doc => d !== null)
    .map((d) => ({
      slug: d.slug, title: d.title, kind: d.kind, status: d.status,
      verifyState: d.verifyState, confidence: d.confidence,
      tags: d.tags, parent: d.parent, body: d.body, sources: d.sources,
      createdAt: d.createdAt, updatedAt: d.updatedAt,
    }))
  return {
    data: { schema: 'handian/v1', exportedAt: new Date().toISOString(), count: docs.length, docs },
    count: docs.length,
  }
}

/** 写入文件（导出到磁盘）。 */
export function exportToFile(db: Db, out: string, format: 'markdown' | 'json'): {
  file: string; count: number; bytes: number
} {
  const text = format === 'markdown'
    ? exportAllMd(db).text
    : JSON.stringify(exportAllJson(db).data, null, 2)
  const count = format === 'markdown' ? exportAllMd(db).count : exportAllJson(db).count
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, text, 'utf8')
  return { file: out, count, bytes: Buffer.byteLength(text, 'utf8') }
}

// ------------------------------------------------------------------ 导入

/** 解析后的条目。 */
interface ParsedItem {
  slug: string
  title: string
  kind: string
  status: string
  verifyState: string
  confidence: string
  tags: string[]
  parent: string
  body: string
  sources: Source[]
}

/** 解析 `<!-- hd:doc ... -->` 格式（本模块自己导出的格式）。 */
export function parseMdExport(text: string): ParsedItem[] {
  const out: ParsedItem[] = []
  const re = /<!--\s*hd:doc\s*([\s\S]*?)-->/gi
  let m: RegExpExecArray | null
  const marks: Array<{ fm: string; start: number }> = []
  while ((m = re.exec(text)) !== null) {
    marks.push({ fm: m[1] ?? '', start: m.index + m[0].length })
  }
  for (let i = 0; i < marks.length; i++) {
    const { fm, start } = marks[i]!
    const end = i + 1 < marks.length ? text.lastIndexOf('<!--', marks[i + 1]!.start) : text.length
    let body = text.slice(start, end)
    // 去掉紧随其后的 `## 标题` 行（那是我导出时加的，正文里不该重复）
    const meta = parseYamlSubset(fm) as Record<string, unknown>
    const title = String(meta.title ?? '')
    if (title) {
      body = body.replace(/^\s*##[^\n]*\n/, '')
    }
    // frontmatter 里的 source 行（形如 `- source: kind|ref|locator`）
    const sources: Source[] = []
    for (const line of fm.split('\n')) {
      const sm = /^\s*-\s*source:\s*(.+)$/.exec(line)
      if (!sm) continue
      const [kind, ref, locator] = sm[1]!.split('|')
      if (ref) {
        sources.push({
          kind: (kind?.trim() || 'file') as Source['kind'],
          ref: ref.trim(),
          locator: (locator ?? '').trim(),
        })
      }
    }
    // **必须有标题或 slug 才算一篇**。
    // 否则文件里偶然出现的 `<!-- hd:doc` 字样（比如说明文字、文档示例）
    // 会凭空造出一篇 slug=`untitled` 的空知识 —— 实测踩过。
    if (!title && !meta.slug) continue
    out.push({
      slug: String(meta.slug ?? slugify(title || 'untitled')),
      title: title || String(meta.slug ?? 'untitled'),
      kind: String(meta.kind ?? 'issue'),
      status: String(meta.status ?? 'draft'),
      verifyState: String(meta.verifyState ?? 'observed'),
      confidence: String(meta.confidence ?? 'medium'),
      tags: Array.isArray(meta.tags) ? (meta.tags as unknown[]).map(String) : [],
      parent: String(meta.parent ?? ''),
      body: body.trimStart(),
      sources,
    })
  }
  return out
}

/**
 * 解析「YAML frontmatter + 正文」的普通 Markdown（手工写的知识文件）。
 *
 * 与上面那个的区别：这是**给人写**的格式，没有 `<!-- hd:doc -->` 包裹。
 */
export function parsePlainMd(text: string): ParsedItem[] {
  const { fm, body } = splitFrontmatter(text)
  if (!fm) {
    // 没有 frontmatter：用第一个标题当标题，整篇当正文
    const h = /^\s*#\s+(.+)$/m.exec(text)
    const title = h?.[1]?.trim() ?? ''
    if (!title) return []
    return [{
      slug: slugify(title), title, kind: 'issue', status: 'draft',
      verifyState: 'observed', confidence: 'medium', tags: [], parent: '',
      body: text, sources: [],
    }]
  }
  const meta = parseYamlSubset(fm) as Record<string, unknown>
  const title = String(meta.title ?? '')
  if (!title) return []
  const sourcesRaw = Array.isArray(meta.sources) ? (meta.sources as unknown[]) : []
  const sources: Source[] = []
  for (const s of sourcesRaw) {
    if (s && typeof s === 'object') {
      const o = s as Record<string, unknown>
      sources.push({
        kind: String(o.kind ?? 'file') as Source['kind'],
        ref: String(o.ref ?? ''),
        locator: String(o.locator ?? ''),
      })
    }
  }
  return [{
    slug: String(meta.slug ?? slugify(title)),
    title,
    kind: String(meta.kind ?? 'issue'),
    status: String(meta.status ?? 'draft'),
    verifyState: String(meta.verifyState ?? 'observed'),
    confidence: String(meta.confidence ?? 'medium'),
    tags: Array.isArray(meta.tags) ? (meta.tags as unknown[]).map(String) : [],
    parent: String(meta.parent ?? ''),
    body,
    sources,
  }]
}

/** 自动判断格式并解析。 */
export function parseAny(text: string): ParsedItem[] {
  if (/<!--\s*hd:doc/i.test(text)) return parseMdExport(text)
  return parsePlainMd(text)
}

/** 导入结果。 */
export interface ImportResult {
  created: string[]
  skipped: Array<{ slug: string; why: string }>
  errors: Array<{ title?: string; why: string }>
  total: number
  /** 被上限拒绝时的说明（没有则不出现） */
  refused?: string
  dryRun: boolean
}

/**
 * 导入检查限制（单次最多 200 篇 / 2 MB）。
 *
 * **不是为了性能，是为了安全**：一次灌进来的东西如果全是错的，
 * 清理的代价比一条条导大得多。
 */
function checkLimits(db: Db, text: string, items: number): { ok: boolean; why: string } {
  let maxDocs = 200
  let maxBytes = 2 * 1024 * 1024
  try {
    const s = readSettings(db)
    maxDocs = s.importMaxDocs
    maxBytes = s.importMaxBytes
  } catch { /* 用默认 */ }
  if (items > maxDocs) {
    return { ok: false, why: `一次最多导入 ${maxDocs} 篇，本次 ${items} 篇；请分批` }
  }
  const size = Buffer.byteLength(text, 'utf8')
  if (size > maxBytes) {
    return {
      ok: false,
      why: `内容 ${(size / 1024 / 1024).toFixed(1)} MB 超过上限 ${(maxBytes / 1024 / 1024).toFixed(1)} MB；请分批`,
    }
  }
  return { ok: true, why: '' }
}

/**
 * 导入 Markdown / JSON。
 *
 * **默认落草稿**（`statusAsIs: false`）：即使文件里写 `status: approved`
 * 也不绕过审核 —— 这是必须坚持的安全规则。
 *
 * 去重两道（按哈希合并）：
 *   1. 同 slug → 跳过
 *   2. 同正文哈希 → 跳过并说明撞了哪一篇
 */
export function importDocs(
  db: Db,
  p: Paths,
  text: string,
  opts: {
    into?: string
    statusAsIs?: boolean
    defaultKind?: string
    dryRun?: boolean
    force?: boolean
  } = {},
): ImportResult {
  const items = /^\s*[{[]/.test(text)
    ? parseJsonDocs(text)
    : parseAny(text)

  const out: ImportResult = {
    created: [], skipped: [], errors: [], total: items.length, dryRun: opts.dryRun === true,
  }
  if (!opts.force) {
    const lim = checkLimits(db, text, items.length)
    if (!lim.ok) {
      out.refused = lim.why
      out.errors.push({ why: lim.why })
      return out
    }
  }

  const existing = new Set(
    (db.prepare('SELECT slug FROM docs').all() as Array<{ slug: string }>).map((r) => r.slug),
  )
  // 正文哈希 → 已有 slug（判「换标题的同一篇」）
  const byHash = new Map<string, string>()
  for (const r of db.prepare('SELECT slug FROM docs').all() as Array<{ slug: string }>) {
    const d = readDocFromIndex(db, r.slug)
    if (d) byHash.set(bodyHash(d.body), d.slug)
  }

  const into = opts.into ?? '50_知识'
  for (const it of items) {
    try {
      const slug = slugify(it.slug || it.title)
      if (!slug) { out.errors.push({ title: it.title, why: '无法生成 slug' }); continue }
      if (existing.has(slug)) { out.skipped.push({ slug, why: '同名已存在' }); continue }

      const h = bodyHash(it.body)
      const hit = byHash.get(h)
      if (hit) {
        out.skipped.push({ slug, why: `正文与已有知识「${hit}」完全相同（按内容哈希判重）` })
        continue
      }

      const kind = (KINDS as readonly string[]).includes(it.kind)
        ? (it.kind as Kind)
        : ((KINDS as readonly string[]).includes(opts.defaultKind ?? '')
          ? (opts.defaultKind as Kind)
          : 'issue')
      const status = opts.statusAsIs ? it.status : 'draft'

      if (out.dryRun) {
        out.created.push(slug)
        existing.add(slug)
        byHash.set(h, slug)
        continue
      }

      const sources = it.sources.length
        ? it.sources
        : [{ kind: 'file' as const, ref: `${into}/${slug}.md`, locator: '导入' }]
      const doc: Doc = {
        id: slug, slug, title: it.title, kind,
        status: status as Doc['status'],
        verifyState: it.verifyState, confidence: it.confidence,
        tags: it.tags, parent: it.parent,
        path: '', body: it.body, sources,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }
      writeDoc(db, p, doc, { snapshot: false })
      existing.add(slug)
      byHash.set(h, slug)
      out.created.push(slug)
    } catch (e) {
      out.errors.push({ title: it.title, why: `${(e as Error).name}: ${(e as Error).message}` })
    }
  }
  return out
}

/** 解析 JSON 格式（本模块 `exportAllJson` 的产物）。 */
function parseJsonDocs(text: string): ParsedItem[] {
  let obj: unknown
  try {
    obj = JSON.parse(text)
  } catch (e) {
    throw new TransferError('BAD_JSON', `JSON 解析失败：${(e as Error).message}`)
  }
  const docs = (obj as { docs?: unknown })?.docs
  if (!Array.isArray(docs)) return []
  return docs.map((d) => {
    const o = (d ?? {}) as Record<string, unknown>
    const sources = Array.isArray(o.sources)
      ? (o.sources as Array<Record<string, unknown>>).map((s) => ({
          kind: String(s.kind ?? 'file') as Source['kind'],
          ref: String(s.ref ?? ''),
          locator: String(s.locator ?? ''),
        }))
      : []
    return {
      slug: String(o.slug ?? ''),
      title: String(o.title ?? o.slug ?? ''),
      kind: String(o.kind ?? 'issue'),
      status: String(o.status ?? 'draft'),
      verifyState: String(o.verifyState ?? 'observed'),
      confidence: String(o.confidence ?? 'medium'),
      tags: Array.isArray(o.tags) ? (o.tags as unknown[]).map(String) : [],
      parent: String(o.parent ?? ''),
      body: String(o.body ?? ''),
      sources,
    }
  })
}

/**
 * 从磁盘上的知识文件重新导入（用于「`.md` 被手工改坏了，想按文件重建索引」）。
 *
 * 与 `syncFromDisk` 的区别：那个是**就地更新索引**；
 * 这个是**当成新知识导入**（走审核、落草稿）。用途不同，别混。
 */
export function importKnowledgeFiles(db: Db, p: Paths, dryRun = false): ImportResult {
  const files = listKnowledgeFiles(p)
  const out: ImportResult = { created: [], skipped: [], errors: [], total: files.length, dryRun }
  for (const f of files) {
    try {
      const text = fs.readFileSync(f.path, 'utf8')
      const items = parseAny(text)
      if (!items.length) { out.errors.push({ why: `无法解析：${f.path}` }); continue }
      const r = importDocs(db, p, text, { dryRun, force: true })
      out.created.push(...r.created)
      out.skipped.push(...r.skipped)
      out.errors.push(...r.errors)
    } catch (e) {
      out.errors.push({ why: `${f.path}: ${(e as Error).message}` })
    }
  }
  return out
}

export { getDoc, upsertDoc, tx }
