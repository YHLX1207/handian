/**
 * proofread —— 校对辅助（升级复核）。
 *
 * 给「校对」页提供比「只列差异」更智能的辅助：
 *   · 英文变更分类：完全重写 / 只改了大小写或标点 / 只是扩写（旧译可能仍适用）/ 只是截短
 *   · 每个变更 key 的**译法建议**：
 *       - 精确原版配对（ref_paired 里 en 完全相同的 zh）
 *       - 术语库（terms.csv + terms_manual.csv）
 *       - 历史译法（已上传/待上传/待审查 里同英文的译文，按次数）
 *       - 参考译文（ref_official）
 *       - 若无精确依据，给出相似英文的原版/历史译法作参照（标注「相似」）
 *       - 拼接建议：旧译文能复用的部分 + 新英文的新增词
 *   · 可复用的旧译：只改了大小写/标点、或只是扩写时，建议沿用旧译（或微调）
 *
 * 纯确定性：不调用模型。所有建议都带「依据来源」，人只做取舍。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'
import type { ChangedKey } from './moddiff.ts'
import { parseCsv } from './scan.ts'

/** 英文变更的确定性分类。 */
export type ChangeKind = 'rewrite' | 'case-punct' | 'extend' | 'trim' | 'minor'

/** 译法来源。 */
export interface SuggestionSource {
  kind: 'vanilla' | 'term' | 'ours' | 'ref' | 'similar'
  zh: string
  count?: number
  detail?: string
}

/** 一个变更 key 的校对建议。 */
export interface KeySuggestion {
  key: string
  domain: string
  oldEn: string
  newEn: string
  oldZh: string
  kind: ChangeKind
  /** 置信度：high 有精确依据 / medium 只有相似参照 / low 无依据 */
  confidence: 'high' | 'medium' | 'low'
  /** 最推荐的译文（可能为空 = 需要人工翻译） */
  suggested: string
  /** 依据来源（去重后按可信度排序） */
  sources: SuggestionSource[]
  /** 可复用的旧译片段（extend 时） */
  reuseOld: string
  /** 新增的英文片段（extend 时） */
  addedEn: string
  /** 给校对者的一句话说明 */
  why: string
}

export interface ProofreadAdvice {
  items: KeySuggestion[]
  stats: { total: number; high: number; medium: number; low: number; reuse: number }
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()
const stripPunct = (s: string): string => s.replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase()

/** 英文变更分类（纯规则，可解释）。 */
export function classifyChange(oldEn: string, newEn: string): ChangeKind {
  const a = oldEn.trim(), b = newEn.trim()
  if (a === b) return 'case-punct'
  if (a.toLowerCase() === b.toLowerCase()) return 'case-punct'
  if (stripPunct(a) === stripPunct(b)) return 'case-punct'
  const al = a.toLowerCase(), bl = b.toLowerCase()
  // 新英文包含旧英文 → 扩写（旧译可复用，需补新增部分）
  if (bl.startsWith(al) && b.length > a.length) return 'extend'
  if (bl.includes(al) && b.length > a.length) return 'extend'
  // 忽略标点/空白后的前缀关系（如 "A sturdy blade." → "A sturdy blade, balanced for the hunt."）
  const ac = stripPunct(a), bc = stripPunct(b)
  if (bc.startsWith(ac) && bc.length > ac.length) return 'extend'
  // 新英文是旧英文的截短
  if (al.startsWith(bl) && b.length < a.length) return 'trim'
  if (al.includes(bl) && b.length < a.length) return 'trim'
  if (ac.startsWith(bc) && bc.length < ac.length) return 'trim'
  // 词集合变化很小（只差一个词）→ minor，仍算 rewrite 但提示可参照旧译
  const aw = al.split(/\s+/).filter(Boolean), bw = bl.split(/\s+/).filter(Boolean)
  const as = new Set(aw), bs = new Set(bw)
  const shared = aw.filter((w) => bs.has(w)).length
  const denom = Math.max(as.size, bs.size, 1)
  if (shared / denom >= 0.6) return 'minor'
  return 'rewrite'
}

/** 读 ref_paired：en → zh 计数。只扫一次，按需建索引。 */
function loadVanilla(p: Paths): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  const f = path.join(p.kbRoot, '30_语料', 'ref_paired.jsonl')
  if (!fs.existsSync(f)) return out
  let text = ''
  try { text = fs.readFileSync(f, 'utf8') } catch { return out }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let row: Record<string, unknown>
    try { row = JSON.parse(line) as Record<string, unknown> } catch { continue }
    const en = row.en ?? row.EN ?? row.original
    const zh = row.zh ?? row.ZH ?? row.translation
    if (typeof en !== 'string' || typeof zh !== 'string') continue
    const k = norm(en)
    if (!k) continue
    const m = out.get(k) ?? new Map<string, number>()
    m.set(zh, (m.get(zh) ?? 0) + 1)
    out.set(k, m)
  }
  return out
}

/** 读 ref_official：en → zh 计数。 */
function loadOfficial(p: Paths): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  const f = path.join(p.kbRoot, '30_语料', 'ref_official.jsonl')
  if (!fs.existsSync(f)) return out
  let text = ''
  try { text = fs.readFileSync(f, 'utf8') } catch { return out }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let row: Record<string, unknown>
    try { row = JSON.parse(line) as Record<string, unknown> } catch { continue }
    const en = row.en ?? row.EN ?? row.original
    const zh = row.zh ?? row.ZH ?? row.translation
    if (typeof en !== 'string' || typeof zh !== 'string') continue
    const k = norm(en)
    if (!k) continue
    const m = out.get(k) ?? new Map<string, number>()
    m.set(zh, (m.get(zh) ?? 0) + 1)
    out.set(k, m)
  }
  return out
}

/** 读术语库：en(lower) → [{zh, domain}]。 */
function loadTermMap(p: Paths): Map<string, Array<{ zh: string; domain: string }>> {
  const out = new Map<string, Array<{ zh: string; domain: string }>>()
  const seen = new Set<string>()
  for (const name of ['terms.csv', 'terms_manual.csv']) {
    const f = path.join(p.kbRoot, '20_术语库', name)
    if (!fs.existsSync(f)) continue
    let text = ''
    try { text = fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '') } catch { continue }
    for (const r of parseCsv(text)) {
      const en = (r.en ?? '').trim().toLowerCase()
      const zh = (r.zh ?? '').trim()
      if (!en || !zh) continue
      const key = en + '\u0000' + zh + '\u0000' + (r.domain ?? '')
      if (seen.has(key)) continue
      seen.add(key)
      const arr = out.get(en) ?? []
      arr.push({ zh, domain: (r.domain ?? '').trim() })
      out.set(en, arr)
    }
  }
  return out
}

/** 读我们以前的译法：en(lower) → zh 计数（只扫 已上传/待上传/待审查）。 */
function loadOurs(p: Paths): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>()
  const root = projectRoot(p)
  const visitFile = (file: string): void => {
    let obj: unknown
    try { obj = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return }
    const walk = (o: unknown): void => {
      if (!o || typeof o !== 'object') return
      const rec = o as Record<string, unknown>
      if (typeof rec.OriginalText === 'string') {
        const en = norm(rec.OriginalText)
        const zh = rec['Translated_zh-CN']
        if (en && typeof zh === 'string' && zh.trim()) {
          const m = out.get(en) ?? new Map<string, number>()
          m.set(zh.trim(), (m.get(zh.trim()) ?? 0) + 1)
          out.set(en, m)
        }
        return
      }
      for (const v of Object.values(rec)) if (v && typeof v === 'object') walk(v)
    }
    walk(obj)
  }
  const walkDir = (dir: string): void => {
    let ents: fs.Dirent[] = []
    try { ents = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const ent of ents) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) walkDir(full)
      else if (ent.name.endsWith('.json')) visitFile(full)
    }
  }
  for (const stage of ['已上传', '待上传', '待审查']) {
    const dir = path.join(root, stage)
    if (fs.existsSync(dir)) walkDir(dir)
  }
  return out
}

/** 相似英文：按词重叠找最像的几条（只用于「无精确依据」时的参照）。 */
function similarKeys(idx: Map<string, unknown>, target: string, limit = 4): string[] {
  const tw = new Set(target.toLowerCase().split(/\s+/).filter(Boolean))
  if (!tw.size) return []
  const scored: Array<{ k: string; score: number }> = []
  for (const k of idx.keys()) {
    const kw = new Set(k.split(/\s+/).filter(Boolean))
    let shared = 0
    for (const w of tw) if (kw.has(w)) shared++
    if (!shared) continue
    const score = shared / Math.max(tw.size, kw.size)
    if (score >= 0.5) scored.push({ k, score })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((x) => x.k)
}

const topZh = (m: Map<string, number> | undefined): { zh: string; count: number } | null => {
  if (!m || !m.size) return null
  let best: { zh: string; count: number } | null = null
  for (const [zh, count] of m) {
    if (!best || count > best.count || (count === best.count && zh.length < best.zh.length)) best = { zh, count }
  }
  return best
}

/**
 * 缓存：索引的构建成本高（ref_paired 6.8MB + 三个阶段目录全扫），
 * 但审查页每次「对比」都会调 advise —— 没有变更时连读都不该读。
 */
const ADVISE_CACHE = new Map<string, { sig: string; value: ProofreadAdvice }>()

/** 核心：给一组变更生成校对建议。 */
export function advise(p: Paths, changed: ChangedKey[]): ProofreadAdvice {
  if (!changed.length) return { items: [], stats: { total: 0, high: 0, medium: 0, low: 0, reuse: 0 } }
  const vanilla = loadVanilla(p)
  const official = loadOfficial(p)
  const terms = loadTermMap(p)
  const ours = loadOurs(p)

  const items: KeySuggestion[] = []
  for (const c of changed) {
    const kind = classifyChange(c.oldEn, c.newEn)
    const sources: SuggestionSource[] = []
    const newKey = norm(c.newEn)

    // ① 精确原版配对
    const vExact = topZh(vanilla.get(newKey))
    if (vExact) sources.push({ kind: 'vanilla', zh: vExact.zh, count: vExact.count, detail: '原版配对精确命中' })
    // ② 术语库（精确 en）
    const tExact = terms.get(newKey) || []
    for (const t of tExact.slice(0, 4)) sources.push({ kind: 'term', zh: t.zh, detail: t.domain || '术语库' })
    // ③ 我们的历史译法（精确英文）
    const oExact = topZh(ours.get(newKey))
    if (oExact) sources.push({ kind: 'ours', zh: oExact.zh, count: oExact.count, detail: '我们以前译过' })
    // ④ 官方参考译文
    const off = topZh(official.get(newKey))
    if (off) sources.push({ kind: 'ref', zh: off.zh, count: off.count, detail: '参考译文' })

    // ⑤ 无精确依据时：相似英文的原版/历史译法
    if (!sources.length) {
      for (const sk of similarKeys(vanilla, newKey)) {
        const z = topZh(vanilla.get(sk))
        if (z) sources.push({ kind: 'similar', zh: z.zh, count: z.count, detail: `相似英文「${sk}」的原版译法` })
      }
      for (const sk of similarKeys(ours, newKey)) {
        const z = topZh(ours.get(sk))
        if (z) sources.push({ kind: 'similar', zh: z.zh, count: z.count, detail: `相似英文「${sk}」的历史译法` })
      }
    }

    // 分类相关的可复用提示
    let reuseOld = ''
    let addedEn = ''
    let why = ''
    let suggested = ''
    let confidence: 'high' | 'medium' | 'low' = 'low'

    if (kind === 'case-punct') {
      suggested = c.oldZh
      reuseOld = c.oldZh
      why = '英文只改了大小写或标点 → 旧译可直接沿用'
      confidence = c.oldZh ? 'high' : 'low'
    } else if (kind === 'extend') {
      // 找出新增的英文尾部（大小写不敏感前缀）
      const al = c.oldEn.toLowerCase(), bl = c.newEn.toLowerCase()
      addedEn = bl.startsWith(al) ? c.newEn.slice(c.oldEn.length).trim() : ''
      reuseOld = c.oldZh
      why = addedEn
        ? `新英文 = 旧英文 + 「${addedEn}」→ 旧译「${c.oldZh}」可复用，需补上新增部分`
        : `新英文是在旧英文基础上扩写 → 旧译「${c.oldZh}」可作基础，补上新增部分`
      if (sources.length) { suggested = sources[0]!.zh; confidence = 'high' }
      else if (c.oldZh) { suggested = c.oldZh; confidence = 'medium' }
    } else if (kind === 'trim') {
      reuseOld = c.oldZh
      why = `新英文比旧英文短 → 旧译「${c.oldZh}」可能仍适用（或需删减）`
      if (sources.length) { suggested = sources[0]!.zh; confidence = 'high' }
      else if (c.oldZh) { suggested = c.oldZh; confidence = 'medium' }
    } else if (kind === 'minor') {
      reuseOld = c.oldZh
      why = `英文只差少量词 → 旧译「${c.oldZh}」可参照`
      if (sources.length) { suggested = sources[0]!.zh; confidence = 'high' }
      else if (c.oldZh) { suggested = c.oldZh; confidence = 'medium' }
    } else {
      why = '英文几乎完全重写 → 旧译大概率不适用，需重译'
      if (sources.length) { suggested = sources[0]!.zh; confidence = 'high' }
      else { suggested = ''; confidence = 'low' }
    }
    if (sources.length && !suggested) suggested = sources[0]!.zh
    if (!why) why = '无明确规则'
    items.push({
      key: c.key, domain: c.domain, oldEn: c.oldEn, newEn: c.newEn, oldZh: c.oldZh,
      kind, confidence, suggested, sources, reuseOld, addedEn, why,
    })
  }
  const stats = {
    total: items.length,
    high: items.filter((x) => x.confidence === 'high').length,
    medium: items.filter((x) => x.confidence === 'medium').length,
    low: items.filter((x) => x.confidence === 'low').length,
    reuse: items.filter((x) => x.kind === 'case-punct' || x.kind === 'extend' || x.kind === 'trim' || x.kind === 'minor').length,
  }
  return { items, stats }
}


/** 一条「译文变了 / 缺译 / 多译」的条目（文本审查用）。 */
export interface TextChanged {
  key: string
  domain: string
  en: string
  oldZh: string
  newZh: string
  kind: 'empty' | 'filled' | 'changed' | 'removed'
}

/**
 * 文本审查对比：两份**同一英文结构**的译文 JSON，找出译文差异。
 *
 *   · `filled`  —— 旧版本空译、新版本有译文（最常见：新翻译待审）
 *   · `changed` —— 两版译文不同（需人工确认）
 *   · `empty`   —— 新版本仍为空（待翻译）
 *   · `removed` —— 旧版本有译文、新版本没有该 key
 * 同时返回英文是否变过的数量（英文变了通常也需要人看）。
 */
export function diffTexts(oldFile: string, newFile: string): {
  items: TextChanged[]
  stats: { filled: number; changed: number; empty: number; removed: number; enChanged: number; total: number }
} {
  const index = (file: string): Map<string, { domain: string; en: string; zh: string }> => {
    const out = new Map<string, { domain: string; en: string; zh: string }>()
    let data: unknown
    try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { return out }
    if (!data || typeof data !== 'object') return out
    for (const modVal of Object.values(data as Record<string, unknown>)) {
      if (!modVal || typeof modVal !== 'object') continue
      for (const [domainName, domVal] of Object.entries(modVal as Record<string, unknown>)) {
        if (!domVal || typeof domVal !== 'object') continue
        for (const [key, leaf] of Object.entries(domVal as Record<string, unknown>)) {
          const o = (leaf ?? {}) as Record<string, unknown>
          out.set(key, {
            domain: domainName,
            en: typeof o['OriginalText'] === 'string' ? (o['OriginalText'] as string) : '',
            zh: typeof o['Translated_zh-CN'] === 'string' ? (o['Translated_zh-CN'] as string) : '',
          })
        }
      }
    }
    return out
  }
  const oldIdx = index(oldFile)
  const newIdx = index(newFile)
  const items: TextChanged[] = []
  let enChanged = 0
  for (const [key, nv] of newIdx.entries()) {
    const ov = oldIdx.get(key)
    const oldZh = ov ? ov.zh : ''
    const newZh = nv.zh
    if (ov && ov.en !== nv.en) enChanged++
    if (!oldZh.trim() && newZh.trim()) items.push({ key, domain: nv.domain, en: nv.en, oldZh, newZh, kind: 'filled' })
    else if (oldZh.trim() && newZh.trim() && oldZh !== newZh) items.push({ key, domain: nv.domain, en: nv.en, oldZh, newZh, kind: 'changed' })
    else if (!newZh.trim()) items.push({ key, domain: nv.domain, en: nv.en, oldZh, newZh, kind: 'empty' })
    else if (oldZh.trim() && !newZh.trim()) items.push({ key, domain: nv.domain, en: nv.en, oldZh, newZh, kind: 'removed' })
  }
  // old-only keys (deleted in new) with non-empty zh
  for (const [key, ov] of oldIdx.entries()) {
    if (newIdx.has(key)) continue
    if (!ov.zh.trim()) continue
    items.push({ key, domain: ov.domain, en: ov.en, oldZh: ov.zh, newZh: '', kind: 'removed' })
  }
  const stats = {
    filled: items.filter((x) => x.kind === 'filled').length,
    changed: items.filter((x) => x.kind === 'changed').length,
    empty: items.filter((x) => x.kind === 'empty').length,
    removed: items.filter((x) => x.kind === 'removed').length,
    enChanged,
    total: newIdx.size,
  }
  return { items, stats }
}
