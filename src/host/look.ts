/**
 * look —— 三源对照：一个英文词，原版语料怎么译 / 术语库怎么规定 / 我们以前怎么译。
 *
 * 匹配方式**必须与 Python 版逐字对齐**（迁移要行为一致）
 * ------------------------------------------------------
 * 早期 TS 版我写成了「精确匹配」，结果 `Battery` 只命中 1 条；
 * Python 版是**双向子串匹配**，能命中 31 条（含 `Remove Battery`、
 * `Car Battery Charger`）。这看着像小事，实际是行为回归——
 * 查一个词时看不到它出现在哪些短语里，等于失去了「这个词怎么用」的信息。
 *
 * 三源各自的匹配规则（照 query.py）：
 *   pair（原版语料）  `kw 在 en 里` 或 `kw 在 zh 里`
 *   term（术语库）    同上
 *   en （我们的译法） 先精确命中；没有则按相似度 ≥0.62 取最像的
 *
 * 判据优先级：**原版实证 > 规范示例 > 推理**。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'
import { loadTerms, parseCsv } from './scan.ts'

export interface LookResult {
  en: string
  vanilla: Array<{ zh: string; en: string; count: number }>
  terms: Array<{ zh: string; domain: string }>
  ours: Array<{ zh: string; count: number; files: string[]; exact: boolean; exampleEn?: string; ratio?: number }>
  verdict: string
  totalVanilla: number
  /** 与这条英文相关、可能给出裁决/规范的知识条目（文档层证据）。 */
  kb?: Array<{ slug: string; title: string; hits: string[]; snippet: string }>
  /** 整句在 ref_paired 里没有精确命中时，按英文分词查到的部件级原版实证（如 Canteen → 水壶）。 */
  components?: Array<{ token: string; zh: string; count: number }>
  /** 被排除的自指文件（评审当前文件时不拿自己的译文当先例）。 */
  excludedFiles?: string[]
}

const LOOK_STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'on', 'off', 'of', 'to', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'this', 'that', 'these', 'those', 'put', 'in', 'at', 'by', 'or', 'if', 'then', 'else', 'not', 'no', 'can', 'will', 'you', 'your', 'has', 'have', 'had'])

/** 英文查询的内容词（小写、≥3 字符、去停用词；型号数字也保留）。 */
function contentTokens(s: string): string[] {
  const raw = s.toLowerCase().match(/[a-z0-9]+/g) ?? []
  return [...new Set(raw.filter((w) => w.length >= 2 && !LOOK_STOP.has(w)))]
}

/** 双向子串匹配（与 query.py 的 `kw in en or kw in zh` 一致）。 */
function hit(en: string, zh: string, kw: string): boolean {
  const k = kw.trim()
  if (!k) return false
  return en.toLowerCase().includes(k.toLowerCase()) || zh.includes(k)
}

/**
 * 查询结果依赖的文件缓存。
 *
 * `look` 每次都要读 6.8MB 的 ref_paired、扫三个阶段目录（约 9MB JSON）、
 * 以及 50_知识 / 10_规范 的全部 .md —— 实测一次查询 300~450ms。
 * 索引内容只依赖文件（mtime/size 变才重建），缓存后重复查询降到几毫秒。
 */
interface LookCacheEntry { sig: string; value: unknown }
const LOOK_CACHE = new Map<string, LookCacheEntry>()

function statSig(paths: string[]): string {
  const parts: string[] = []
  for (const p of paths) {
    try {
      const s = fs.statSync(p)
      parts.push(`${s.mtimeMs}:${s.size}`)
    } catch {
      parts.push('-')
    }
  }
  return parts.join('|')
}

/** 列出目录下（递归）所有 json 文件的路径（用于阶段目录指纹）。 */
function listJsonFiles(dir: string, out: string[] = []): string[] {
  let ent: fs.Dirent[] = []
  try { ent = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const e of ent) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) listJsonFiles(full, out)
    else if (e.name.endsWith('.json')) out.push(full)
  }
  return out
}

interface LookLeaf { en: string; enLower: string; zh: string; file: string; full: string }
interface LookDocs { slug: string; title: string; lower: string; body: string; bodyLower: string }

/** ref_paired 解析结果缓存（每条 {en, zh}）。 */
function pairedRows(p: Paths): Array<{ en: string; zh: string }> | null {
  const f = path.join(p.kbRoot, '30_语料', 'ref_paired.jsonl')
  if (!fs.existsSync(f)) return null
  const sig = statSig([f])
  const hit = LOOK_CACHE.get('paired')
  if (hit && hit.sig === sig) return hit.value as Array<{ en: string; zh: string }>
  const rows: Array<{ en: string; zh: string }> = []
  let text = ''
  try { text = fs.readFileSync(f, 'utf8') } catch { return null }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let row: Record<string, unknown>
    try { row = JSON.parse(line) as Record<string, unknown> } catch { continue }
    const en = row.en ?? row.EN ?? row.original
    const zh = row.zh ?? row.ZH ?? row.translation
    if (typeof en === 'string' && typeof zh === 'string') rows.push({ en, zh })
  }
  LOOK_CACHE.set('paired', { sig, value: rows })
  return rows
}

/** 阶段目录（待审查/待上传/已上传）全部译文叶子缓存。 */
function stageLeaves(p: Paths): LookLeaf[] {
  const root = projectRoot(p)
  const files: string[] = []
  for (const stage of ['待审查', '待上传', '已上传']) {
    const dir = path.join(root, stage)
    if (fs.existsSync(dir)) listJsonFiles(dir, files)
  }
  const sig = statSig(files)
  const hit = LOOK_CACHE.get('stages:' + root)
  if (hit && hit.sig === sig) return hit.value as LookLeaf[]
  const leaves: LookLeaf[] = []
  for (const full of files) {
    let obj: unknown
    try { obj = JSON.parse(fs.readFileSync(full, 'utf8')) } catch { continue }
    const file = path.basename(full)
    const visit = (o: unknown): void => {
      if (!o || typeof o !== 'object') return
      const rec = o as Record<string, unknown>
      if (typeof rec.OriginalText === 'string') {
        const zh = rec['Translated_zh-CN']
        if (typeof zh === 'string' && zh.trim()) {
          const en = rec.OriginalText.trim()
          leaves.push({ en, enLower: en.toLowerCase(), zh: zh.trim(), file, full })
        }
        return
      }
      for (const v of Object.values(rec)) if (v && typeof v === 'object') visit(v)
    }
    visit(obj)
  }
  LOOK_CACHE.set('stages:' + root, { sig, value: leaves })
  return leaves
}

/** 50_知识 / 10_规范 的 md 文档缓存。 */
function kbDocs(p: Paths): LookDocs[] {
  const dirs = [path.join(p.kbRoot, '50_知识'), path.join(p.kbRoot, '10_规范')]
  const files: string[] = []
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue
    for (const name of fs.readdirSync(d)) if (name.endsWith('.md')) files.push(path.join(d, name))
  }
  const sig = statSig(files)
  const hit = LOOK_CACHE.get('docs:' + p.kbRoot)
  if (hit && hit.sig === sig) return hit.value as LookDocs[]
  const docs: LookDocs[] = []
  for (const full of files) {
    let text = ''
    try { text = fs.readFileSync(full, 'utf8') } catch { continue }
    const name = path.basename(full)
    const titleM = /^title:\s*(.+)$/m.exec(text)
    const title = titleM ? titleM[1].trim() : name.replace(/\.md$/i, '')
    const body = text.replace(/^---[\s\S]*?---\s*/, '')
    docs.push({
      slug: name.replace(/\.md$/i, ''),
      title,
      lower: text.toLowerCase(),
      body,
      bodyLower: body.toLowerCase(),
    })
  }
  LOOK_CACHE.set('docs:' + p.kbRoot, { sig, value: docs })
  return docs
}

/** 原版配对语料：双向子串，按译法聚合。 */
function vanillaFor(p: Paths, kw: string, limit = 10): {
  rows: Array<{ zh: string; en: string; count: number }>
  total: number
  exactRows: Array<{ zh: string; count: number }>
  tokenRows: Array<{ token: string; zh: string; count: number }>
} {
  /**
   * **每条展示文本有长度上限**（2026-10-29 修）。
   *
   * ref_paired 里混着**整版报纸富文本**（`<type:texture>…` 的 XML，单条 4 KB+）。
   * 这种条目会因正文里偶然含有检索词（如报纸正文里的 "farmers"）而命中，
   * 原样吐给 agent 就是几 KB 的噪声 —— 既挤占上下文，又把真正有用的配对淹没。
   *
   * 截断放在**分组之前**：先截再分组，同一条长文不会被当成多个不同的 zh。
   */
  const CAP = 160
  const clip = (s: string): string => {
    const t = s.replace(/\s+/g, ' ').trim()
    return [...t].length <= CAP ? t : [...t].slice(0, CAP).join('') + '…'
  }
  const rowsRaw = pairedRows(p)
  if (!rowsRaw) return { rows: [], total: 0, exactRows: [], tokenRows: [] }
  const tokens = contentTokens(kw)
  const tokenCount = new Map<string, number>()
  const byZh = new Map<string, { zh: string; en: string; count: number }>()
  const exactZh = new Map<string, number>()
  const kwLow = kw.trim().toLowerCase()
  let total = 0
  for (const row of rowsRaw) {
    const en = row.en
    const zh = row.zh
    // 部件级实证：整句精确里没有，但组成词的 exact 英文在语料里有对照
    const enLower = en.trim().toLowerCase()
    if (tokens.length > 1 && tokens.includes(enLower)) {
      const k = enLower + '\u0000' + clip(zh)
      tokenCount.set(k, (tokenCount.get(k) ?? 0) + 1)
    }
    if (!hit(en, zh, kw)) continue
    total++
    const zhC = clip(zh)
    const enC = clip(en)
    // 精确命中单独记一份：只有它才配得上「原版实证」的措辞
    if (en.trim().toLowerCase() === kwLow) exactZh.set(zhC, (exactZh.get(zhC) ?? 0) + 1)
    const cur = byZh.get(zhC)
    if (cur) cur.count++
    else byZh.set(zhC, { zh: zhC, en: enC, count: 1 })
  }
  const rows = [...byZh.values()].sort((a, b) => b.count - a.count).slice(0, limit)
  const exactRows = [...exactZh.entries()]
    .map(([zh, count]) => ({ zh, count }))
    .sort((a, b) => b.count - a.count)
  const tokenRows = [...tokenCount.entries()].map(([k, count]) => {
    const [token, zh] = k.split('\u0000')
    return { token: token!, zh: zh!, count }
  }).sort((a, b) => b.count - a.count).slice(0, 30)
  return { rows, total, exactRows, tokenRows }
}

/**
 * 术语库：双向子串。
 *
 * ⚠️ 必须读**两个**文件（2026-10-31 修）。
 *
 * `terms_manual.csv` 是人工源头，`terms.csv` 是 `build.py` 的生成物。
 * 早先这里只读生成物，而 `scan.ts` 的 `loadTerms()` 是**两个合并** ——
 * 于是「术语回流刚入库、还没跑 `build.py`」的这段时间里，
 * 体检/R19 认得这个词，`hd_look` 却报「术语库未收录」。
 * 两处口径不一致比「都旧」更难查：用户会以为术语没存进去。
 *
 * 生成物先读、人工源头后读（源头优先，且能补上尚未 build 的新条目）。
 */
function termsFor(p: Paths, kw: string): Array<{ zh: string; domain: string }> {
  const out: Array<{ zh: string; domain: string }> = []
  const seen = new Set<string>()
  for (const name of ['terms.csv', 'terms_manual.csv']) {
    const f = path.join(p.kbRoot, '20_术语库', name)
    if (!fs.existsSync(f)) continue
    let text = ''
    try { text = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '') } catch { continue }
    /**
     * 用 `parseCsv`（RFC 4180）而不是 `split(',')` —— 2026-10-29 与
     * `appendToManual` 判重同批修复（Bug 1 的同类潜伏点）。
     *
     * terms.csv 里迟早会出现引号包裹的字段（术语含逗号时 `csvField` 会转义，
     * `build.py` 原样带进生成物），naive split 会在引号内的逗号处截断 →
     * en/zh 列错位 → 术语查不到或查错。
     */
    for (const r of parseCsv(text)) {
      const en = (r.en ?? '').trim()
      const zh = (r.zh ?? '').trim()
      if (!en && !zh) continue
      if (!hit(en, zh, kw)) continue
      const domain = (r.domain ?? '').trim()
      // 两个文件会有重叠条目：按「译法 + 域」去重，避免同一规定列两遍
      const key = zh + '\u0000' + domain
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ zh, domain })
    }
  }
  return out
}

/** difflib 的相似度比值（2M/T，M 为匹配字符数）。 */
function ratio(a: string, b: string): number {
  if (!a.length && !b.length) return 1
  if (!a.length || !b.length) return 0
  // 用 LCS 长度算 M
  const n = a.length
  const m = b.length
  if (n * m > 4_000_000) return 0 // 太长不比，避免卡死
  const prev = new Array<number>(m + 1).fill(0)
  const cur = new Array<number>(m + 1).fill(0)
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      cur[j] = a[i - 1] === b[j - 1]
        ? (prev[j - 1]! + 1)
        : Math.max(prev[j]!, cur[j - 1]!)
    }
    for (let j = 0; j <= m; j++) prev[j] = cur[j]!
  }
  const lcs = prev[m]!
  return (2 * lcs) / (n + m)
}

/** 我们自己的译文：先精确，再模糊 ≥0.62。 */
function oursFor(p: Paths, kw: string, limit = 10, exclude?: string): { rows: Array<{
  zh: string; count: number; files: string[]; exact: boolean; exampleEn?: string; ratio?: number
}>; excluded: string[] } {
  const skip = new Set<string>()
  const root = projectRoot(p)
  // exclude 可给绝对路径，也可给相对项目根的路径（如 待审查/新译/xxx.json）
  if (exclude) skip.add(path.isAbsolute(exclude) ? path.resolve(exclude) : path.resolve(path.join(root, exclude)))
  // 注意：**不能**用 `dirname(p.kbRoot)` —— `kbRoot` 可被配到别处，
  // 那时推导会指错（实测：配到 ~/.dsh 后这里就找不到汉化成果）。
  if (!fs.existsSync(root)) return { rows: [], excluded: [] }
  const target = kw.trim()
  const targetL = target.toLowerCase()
  const srcTokens = contentTokens(target)
  const leaves = stageLeaves(p)
  const excludedSet = new Set<string>()
  const exactMap = new Map<string, { count: number; files: Set<string> }>()
  const fuzzy: Array<{ en: string; zh: string; ratio: number; file: string }> = []

  // 第一遍：只找精确命中（便宜，字符串比较）。有精确命中就完全不跑模糊 LCS。
  for (const leaf of leaves) {
    const resolved = path.resolve(leaf.full)
    if (skip.has(resolved)) {
      excludedSet.add(leaf.file)
      continue
    }
    if (leaf.enLower === targetL) {
      const cur = exactMap.get(leaf.zh) ?? { count: 0, files: new Set<string>() }
      cur.count++
      cur.files.add(leaf.file)
      exactMap.set(leaf.zh, cur)
    }
  }
  if (!exactMap.size) {
    // 第二遍（仅无精确命中时）：模糊匹配。
    // ⚠ 不能只用整串字符相似度：`provider count` / `Raider vehicle chance`
    // 与 `Raider Canteen` 的字符 LCS 都能到 0.62+，但语义毫不相干。
    // 多词查询必须有**内容词交集**，且相似度够高（共享词只覆盖一半时要求 0.65），
    // 单字查询保持原阈值。
    for (const leaf of leaves) {
      if (skip.has(path.resolve(leaf.full))) continue
      if (fuzzy.length >= 800) break
      const candTokens = contentTokens(leaf.en)
      let shared = 0
      for (const w of srcTokens) if (candTokens.includes(w)) shared++
      const tokenOk = srcTokens.length <= 1 || shared > 0
      if (!tokenOk) continue
      const threshold = srcTokens.length > 1 && shared <= Math.ceil(srcTokens.length / 2) ? 0.65 : 0.62
      const r = ratio(targetL, leaf.enLower)
      if (r >= threshold) fuzzy.push({ en: leaf.en, zh: leaf.zh, ratio: r, file: leaf.file })
    }
  }

  if (exactMap.size) {
    return { rows: [...exactMap.entries()]
      .map(([zh, v]) => ({ zh, count: v.count, files: [...v.files].slice(0, 3), exact: true }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit), excluded: [...excludedSet] }
  }
  // 模糊兜底：按相似度降序，按译法聚合（保留最相似的那条英文作示例）
  const byZh = new Map<string, { count: number; files: Set<string>; best: number; exampleEn: string }>()
  for (const f of fuzzy.sort((a, b) => b.ratio - a.ratio).slice(0, 60)) {
    const cur = byZh.get(f.zh) ?? { count: 0, files: new Set<string>(), best: f.ratio, exampleEn: f.en }
    cur.count++
    cur.files.add(f.file)
    if (f.ratio > cur.best) { cur.best = f.ratio; cur.exampleEn = f.en }
    byZh.set(f.zh, cur)
  }
  return { rows: [...byZh.entries()]
    .map(([zh, v]) => ({ zh, count: v.count, files: [...v.files].slice(0, 3), exact: false, exampleEn: v.exampleEn, ratio: v.best }))
    .sort((a, b) => (b.ratio ?? 0) - (a.ratio ?? 0) || b.count - a.count)
    .slice(0, limit), excluded: [...excludedSet] }
}

/**
 * 知识文档检索：按英文关键词（≥3 字符、去停用词）在 10_规范 / 50_知识 的标题与正文里找相关条目。
 * 用于给「三源都没有」的查询补上规范/裁决层面的证据（如弹药容器统一格式）。
 */
function kbDocsFor(p: Paths, kw: string, limit = 4): Array<{ slug: string; title: string; hits: string[]; snippet: string }> {
  const stop = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'put', 'are', 'you', 'your', 'this', 'that', 'has', 'have', 'not'])
  const tokens = [...new Set((kw.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((t) => !stop.has(t)))]
  if (!tokens.length) return []
  const out: Array<{ slug: string; title: string; hits: string[]; snippet: string }> = []
  for (const doc of kbDocs(p)) {
    const hits = tokens.filter((t) => doc.lower.includes(t))
    if (hits.length < 2) continue
    // 摘要：第一条命中 token 附近的正文片段
    let snippet = ''
    for (const tok of hits) {
      const i = doc.bodyLower.indexOf(tok)
      if (i >= 0) { snippet = doc.body.slice(Math.max(0, i - 40), i + 80).replace(/\s+/g, ' ').trim(); break }
    }
    out.push({ slug: doc.slug, title: doc.title, hits, snippet })
  }
  return out.sort((a, b) => b.hits.length - a.hits.length).slice(0, limit)
}

/** 三源对照。`opts.excludeFile`：评审某文件时不把该文件自己的译文当先例。 */
export function look(p: Paths, kw: string, opts: { excludeFile?: string } = {}): LookResult {
  const v = vanillaFor(p, kw)
  const terms = termsFor(p, kw)
  const oursAll = oursFor(p, kw, 10, opts.excludeFile)
  const ours = oursAll.rows
  const kb = kbDocsFor(p, kw)
  // 多词查询：整句精确没命中时，给部件级原版对照（每个内容词自己的 exact 英文→中文）。单字查询不重复展示。
  const srcTokens = contentTokens(kw)
  const components = srcTokens.length > 1 && !v.exactRows.length
    ? v.tokenRows.filter((r) => srcTokens.includes(r.token)).slice(0, 12)
    : []

  let verdict: string
  if (v.exactRows.length) {
    verdict = `原版实证（精确）：${v.exactRows[0]!.zh}（${v.exactRows[0]!.count} 次）—— 判据最高优先级`
  } else if (v.rows.length) {
    verdict = `原版没有精确词条「${kw}」；相关配对里最多的是「${v.rows[0]!.zh}」（${v.rows[0]!.count} 次，共 ${v.total} 条相关）—— 仅供参照，不能直接当译名依据`
  } else if (terms.length) {
    verdict = `术语库规定：${terms.map((t) => t.zh + (t.domain ? `(${t.domain})` : '')).join('、')}`
  } else if (ours.length && ours[0]!.exact) {
    verdict = `没有原版实证也没有术语规定，沿用我们以前的精确译法：${ours[0]!.zh}（${ours[0]!.count} 次）`
  } else if (components.length) {
    const head = components.slice(0, 4).map((c) => `${c.token} → ${c.zh}（${c.count}）`).join('；')
    verdict = `整句无精确原版实证；但组成词在原版语料里有对照：${head} —— 可作词级参考，整句仍需按规范组合`
    if (ours.length && ours[0]!.ratio && ours[0]!.ratio >= 0.7) verdict += `；我们以前的近似译法：${ours[0]!.zh}（与「${ours[0]!.exampleEn}」相似 ${Math.round(ours[0]!.ratio * 100)}%）`
    else if (kb.length) verdict += `；相关规范/裁决：${kb.slice(0, 2).map((k) => k.title).join('；')}`
  } else if (kb.length) {
    verdict = `三源无直接依据（原版 / 术语 / 精确旧译均未命中）；相关规范/裁决：${kb.slice(0, 2).map((k) => k.title).join('；')}（详见下方「相关知识」）`
    if (ours.length) verdict += `；相似旧译仅供参考：${ours[0]!.zh}（模糊，${ours[0]!.count} 次）`
  } else if (ours.length) {
    verdict = `没有原版实证也没有术语规定，沿用我们以前的模糊译法：${ours[0]!.zh}（${ours[0]!.count} 次）—— 相似匹配，仅供参照`
  } else {
    verdict = '三源都没有依据 —— 按规范推理，并把结论写进模组档案或术语库'
  }
  return { en: kw, vanilla: v.rows, terms, ours, verdict, totalVanilla: v.total, kb, components, excludedFiles: oursAll.excluded }
}

/** 渲染文本。 */
export function renderLook(r: LookResult): string {
  const L: string[] = [`# ${r.en}`, '']
  L.push(`## 原版语料　共 ${r.totalVanilla} 条相关配对（精确匹配优先，无精确时仅供参照）`)
  if (r.vanilla.length) {
    for (const v of r.vanilla) L.push(`  ${v.zh}　×${v.count}　例：${v.en}`)
  } else L.push('  （原版配对语料里没有这个词）')
  if (r.components && r.components.length) {
    L.push('  ### 组成词的原版对照（词级参考，不是整句译法）')
    for (const c of r.components) L.push(`  ${c.token} → ${c.zh}　×${c.count}`)
  }
  L.push('')
  L.push('## 术语库规定')
  if (r.terms.length) for (const t of r.terms) L.push(`  ${t.zh}${t.domain ? `　[${t.domain}]` : ''}`)
  else L.push('  （未收录）')
  L.push('')
  L.push('## 我们以前的译法')
  if (r.ours.length) {
    for (const o of r.ours) {
      const sim = !o.exact && o.ratio ? `　相似 ${Math.round(o.ratio * 100)}%` : ''
      const ex = !o.exact && o.exampleEn ? `　对应英文：${o.exampleEn}` : ''
      L.push(`  ${o.zh}　×${o.count}　${o.exact ? '精确' : '模糊'}${sim}${ex}　${o.files.join(', ')}`)
    }
  } else L.push('  （没译过）')
  L.push('')
  if (r.kb && r.kb.length) {
    L.push('## 相关知识（规范 / 裁决）')
    for (const k of r.kb) {
      L.push(`  《${k.title}》　命中：${k.hits.join(', ')}`)
      if (k.snippet) L.push(`    ${k.snippet}`)
    }
    L.push('')
  }
  L.push(`**结论**：${r.verdict}`)
  return L.join('\n')
}

export { loadTerms }
