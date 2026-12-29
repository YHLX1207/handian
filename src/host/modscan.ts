/**
 * modscan —— 扫描原始模组 JSON：界面域分布、翻译进度、跨域撞词预警。
 *
 * 为什么需要它
 * -----------
 * 本项目最大的坑是「同一英文在不同界面域有不同译法」：
 *
 *   Off        → ui 域「关」    / contextmenu 域「关闭」
 *   Condition  → ig_ui 域「状态」/ tooltip 域「耐久」
 *   Heater     → itemname 域「加热器」/ ig_ui 域「暖气」
 *
 * 这些坑现在是**踩到了才发现**。翻译前先扫一遍，就知道这个模组有哪些域、
 * 哪些英文词跨了多个域 —— 那些词必须先查语料。
 *
 * JSON 结构（实测 12 个文件、17,316 条，**完全统一**）
 * ------------------------------------------------
 *   {
 *     模组名: {
 *       界面域: {
 *         key: { OriginalText: "英文", "Translated_zh-CN": "中文" }
 *       }
 *     }
 *   }
 *
 * 两个实测坑：
 *   · `2851584592.json` 一个文件里有 **235 个模组**（RyM_* 系列）
 *   · 域大小写不统一：有 `Recipes` 也有 `recipes` —— 统计归一，显示原样
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'

/** 待处理输入车道。新译优先，旧路径只做兼容兜底。 */
function sourceDirs(p: Paths): string[] {
  const root = projectRoot(p)
  const dirs: string[] = []
  const newDir = path.join(root, '待处理', '新译')
  const oldDir = path.join(root, '待汉化')
  dirs.push(fs.existsSync(newDir) ? newDir : oldDir)
  const reflowDir = path.join(root, '待处理', '回流')
  const oldReflow = path.join(root, '待校正')
  dirs.push(fs.existsSync(reflowDir) ? reflowDir : oldReflow)
  return dirs.filter((d) => fs.existsSync(d))
}

/** 主输入目录（新译）。 */
export function sourceDir(p: Paths): string {
  return sourceDirs(p)[0] ?? path.join(projectRoot(p), '待处理', '新译')
}

/** 叶子里的字段名（实测只有这两个）。 */
export const FIELD_EN = 'OriginalText'
export const FIELD_ZH = 'Translated_zh-CN'

/** 常见虚词，统计高频词时排除（不承载术语信息）。 */
const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'at', 'for', 'with',
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'you', 'your', 'yours',
  'it', 'its', 'this', 'that', 'these', 'those', 'as', 'by', 'from', 'not',
  'can', 'will', 'would', 'should', 'could', 'may', 'might', 'must', 'do',
  'does', 'did', 'have', 'has', 'had', 'if', 'then', 'than', 'so', 'but',
  'all', 'any', 'some', 'no', 'more', 'most', 'less', 'very', 'too', 'also',
  'into', 'out', 'up', 'down', 'over', 'under', 'about', 'after', 'before',
  'when', 'while', 'where', 'what', 'which', 'who', 'how', 'why', 'there',
  'here', 'now', 'only', 'just', 'one', 'two', 'new', 'get', 'got', 'use',
  'you', 'they', 'them', 'his', 'her', 'our', 'their', 'per', 'via', 'etc',
])

export interface DomainStat {
  domain: string
  entries: number
  /** 已有中文译文（非空）的条数 */
  translated: number
  /** 还空着的条数 */
  missing: number
  /** key 前缀分布（前 5）—— 能看出这个域的命名习惯 */
  keyPrefixes: Array<{ prefix: string; count: number }>
  /** 该域里出现最多的英文词（前 8） */
  frequent: Array<{ en: string; count: number }>
}

export interface ModStat {
  mod: string
  entries: number
  translated: number
  missing: number
  domains: DomainStat[]
}

export interface CrossDomainWord {
  en: string
  /** 出现在哪些域（小写归一） */
  domains: string[]
  /** 总出现次数 */
  count: number
}

export interface ModScanResult {
  file: string
  mods: ModStat[]
  totals: { mods: number; entries: number; translated: number; missing: number; domains: number }
  /**
   * **跨域重复出现的英文词** —— 语境冲突的候选，
   * 翻译前必须先查 `query.py pair` / 术语库。
   */
  crossDomain: CrossDomainWord[]
  /** 同一个英文原文被译成了不同中文（语境分化的实证） */
  sameEnDiffZh: SameEnDiffZh[]
  errors: string[]
}

/** 从英文文本取词（小写归一，去虚词与过短词）。 */
function words(text: string): string[] {
  const out: string[] = []
  for (const m of String(text).matchAll(/[A-Za-z]{3,}/g)) {
    const w = m[0].toLowerCase()
    if (STOPWORDS.has(w)) continue
    out.push(w)
  }
  return out
}

/** key 的前缀（第一个分隔符之前）。 */
function keyPrefix(key: string): string {
  const m = /^([A-Za-z]+)[_.]/.exec(key)
  return m ? m[1]! : '(无前缀)'
}

/**
 * 读一条叶子的英文与译文。
 *
 * 兼容三种形状（实测只有第一种，但别让格式微调把整次扫描搞挂）：
 *   ① { OriginalText, Translated_zh-CN }   ← 实测 17,316 条全是这个
 *   ② 纯字符串（当成英文原文）
 *   ③ 其它对象（取不到就算空）
 */
function readLeaf(val: unknown): { en: string; zh: string } {
  if (typeof val === 'string') return { en: val, zh: '' }
  if (!val || typeof val !== 'object') return { en: '', zh: '' }
  const o = val as Record<string, unknown>
  const en = typeof o[FIELD_EN] === 'string' ? o[FIELD_EN] : ''
  const zh = typeof o[FIELD_ZH] === 'string' ? o[FIELD_ZH] : ''
  return { en, zh }
}

function topN(map: Map<string, number>, n: number): Array<{ k: string; count: number }> {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n)
    .map(([k, count]) => ({ k, count }))
}

/** 累加器：跨域撞词统计（单文件与全库共用）。 */
interface WordAcc {
  domains: Map<string, Set<string>>
  count: Map<string, number>
}
function newAcc(): WordAcc {
  return { domains: new Map(), count: new Map() }
}
function feed(acc: WordAcc, domain: string, en: string): void {
  for (const w of words(en)) {
    acc.count.set(w, (acc.count.get(w) ?? 0) + 1)
    if (!acc.domains.has(w)) acc.domains.set(w, new Set())
    acc.domains.get(w)!.add(domain)
  }
}
function crossOf(acc: WordAcc): CrossDomainWord[] {
  return [...acc.domains.entries()]
    .filter(([, ds]) => ds.size >= 2)
    .map(([en, ds]) => ({ en, domains: [...ds].sort(), count: acc.count.get(en) ?? 0 }))
    .sort((a, b) => b.domains.length - a.domains.length || b.count - a.count)
}

/** 扫一个模组 JSON 文件。 */
export function scanFile(file: string): ModScanResult {
  const errors: string[] = []
  const empty: ModScanResult = {
    file, mods: [],
    totals: { mods: 0, entries: 0, translated: 0, missing: 0, domains: 0 },
    crossDomain: [], sameEnDiffZh: [], errors,
  }
  let data: unknown
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    errors.push(`JSON 解析失败：${(e as Error).message}`)
    return empty
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    errors.push('顶层不是对象')
    return empty
  }

  const mods: ModStat[] = []
  const acc = newAcc()
  const allDomains = new Set<string>()

  for (const [modName, modVal] of Object.entries(data as Record<string, unknown>)) {
    if (!modVal || typeof modVal !== 'object' || Array.isArray(modVal)) {
      errors.push(`模组 ${modName} 不是对象，已跳过`)
      continue
    }
    const domains: DomainStat[] = []
    let modEntries = 0
    let modTranslated = 0

    for (const [domainName, domVal] of Object.entries(modVal as Record<string, unknown>)) {
      if (!domVal || typeof domVal !== 'object' || Array.isArray(domVal)) {
        errors.push(`域 ${modName}/${domainName} 不是对象，已跳过`)
        continue
      }
      const norm = domainName.toLowerCase()
      allDomains.add(norm)
      const prefixMap = new Map<string, number>()
      const wordMap = new Map<string, number>()
      let translated = 0
      let count = 0

      for (const [key, leaf] of Object.entries(domVal as Record<string, unknown>)) {
        count++
        const { en, zh } = readLeaf(leaf)
        const pre = keyPrefix(key)
        prefixMap.set(pre, (prefixMap.get(pre) ?? 0) + 1)
        if (zh.trim()) translated++
        if (en) {
          for (const w of words(en)) {
            wordMap.set(w, (wordMap.get(w) ?? 0) + 1)
          }
          feed(acc, norm, en)
        }
      }

      domains.push({
        domain: domainName,
        entries: count,
        translated,
        missing: count - translated,
        keyPrefixes: topN(prefixMap, 5).map((x) => ({ prefix: x.k, count: x.count })),
        frequent: topN(wordMap, 8).map((x) => ({ en: x.k, count: x.count })),
      })
      modEntries += count
      modTranslated += translated
    }

    domains.sort((a, b) => b.entries - a.entries)
    mods.push({
      mod: modName,
      entries: modEntries,
      translated: modTranslated,
      missing: modEntries - modTranslated,
      domains,
    })
  }

  mods.sort((a, b) => b.entries - a.entries)

  return {
    file,
    mods,
    totals: {
      mods: mods.length,
      entries: mods.reduce((s, m) => s + m.entries, 0),
      translated: mods.reduce((s, m) => s + m.translated, 0),
      missing: mods.reduce((s, m) => s + m.missing, 0),
      domains: allDomains.size,
    },
    crossDomain: crossOf(acc),
    // ⚠️ 这里**不能**用 `sameEnOf(acc)`：`acc` 是跨域撞词的累加器（`{domains,count}`），
    // 而 `sameEnOf` 要的是变体累加器（`{map}`）。两者形状不同，混用会崩。
    // 变量分化单独扫一遍（同一文件读两次），换来清晰的职责边界。
    sameEnDiffZh: scanVariants(file),
    errors,
  }
}

/**
 * **同一个英文原文，在不同界面域被译成了不同中文**。
 *
 * 这是比「词频跨域」强得多的信号：
 *   · 词频跨域只说明「这个词出现在多个域」—— `arrow` / `through` / `like`
 *     这类常用词必然跨域，噪声极大
 *   · 而「同一个 OriginalText 在不同域有不同译文」是**已经发生的语境分化**，
 *     正是 `30_语料/多义词判定规则.md` 与 `check.py` R12 关心的事
 *
 * 产出可以直接喂进术语域模型：每种译法都属于哪个域、各出现几次。
 */
export interface SameEnDiffZh {
  en: string
  /** 各域用的译法 → 次数 */
  variants: Array<{ zh: string; domains: string[]; count: number }>
  /** 涉及的域数量 */
  domainCount: number
}

/** 跨文件累积「同英文不同译文」的累加器。 */
interface VariantAcc {
  /** en → zh → 域集合 + 次数 */
  map: Map<string, Map<string, { domains: Set<string>; count: number }>>
}
function newVariantAcc(): VariantAcc {
  return { map: new Map() }
}
function feedVariant(acc: VariantAcc, domain: string, en: string, zh: string): void {
  const key = String(en).trim()
  const val = String(zh).trim()
  if (!key || !val) return              // 未译的不算
  if (!acc.map.has(key)) acc.map.set(key, new Map())
  const byZh = acc.map.get(key)!
  if (!byZh.has(val)) byZh.set(val, { domains: new Set(), count: 0 })
  const rec = byZh.get(val)!
  rec.domains.add(domain)
  rec.count++
}
function sameEnOf(acc: VariantAcc, limit = 60): SameEnDiffZh[] {
  const out: SameEnDiffZh[] = []
  for (const [en, byZh] of acc.map.entries()) {
    if (byZh.size < 2) continue         // 只有一种译法，没有分化
    const variants = [...byZh.entries()]
      .map(([zh, r]) => ({ zh, domains: [...r.domains].sort(), count: r.count }))
      .sort((a, b) => b.count - a.count)
    const domainCount = new Set(variants.flatMap((v) => v.domains)).size
    out.push({ en, variants, domainCount })
  }
  // 域数多、译法多的排前面 —— 那是最值得进术语库的
  out.sort((a, b) =>
    b.domainCount - a.domainCount ||
    b.variants.length - a.variants.length ||
    a.en.localeCompare(b.en))
  return out.slice(0, limit)
}

/** 单文件扫描也带上「同英文不同译文」。 */
function scanVariants(file: string): SameEnDiffZh[] {
  let data: unknown
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return [] }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return []
  const acc = newVariantAcc()
  for (const modVal of Object.values(data as Record<string, unknown>)) {
    if (!modVal || typeof modVal !== 'object') continue
    for (const [domainName, domVal] of Object.entries(modVal as Record<string, unknown>)) {
      if (!domVal || typeof domVal !== 'object') continue
      const norm = domainName.toLowerCase()
      for (const leaf of Object.values(domVal as Record<string, unknown>)) {
        const { en, zh } = readLeaf(leaf)
        feedVariant(acc, norm, en, zh)
      }
    }
  }
  return sameEnOf(acc)
}

/** 列出可扫描的待汉化。 */
export function listSources(p: Paths): string[] {
  const out: string[] = []
  for (const dir of sourceDirs(p)) {
    try {
      out.push(
        ...fs.readdirSync(dir)
          .filter((f) => f.toLowerCase().endsWith('.json'))
          .map((f) => path.join(dir, f)),
      )
    } catch { /* 目录不存在就跳过 */ }
  }
  return out.sort()
}

/**
 * 跨文件扫「同一个英文原文不同译文」。
 *
 * **合并粒度按文件**：先把每个文件里的 (en → zh → 域) 累积起来，
 * 最后一次性求出分化项 —— 这样跨文件的译法分歧也能被发现
 * （同一个词在 A 模组译 X、在 B 模组译 Y，同样值得进术语库）。
 */
function scanVariantsAll(p: Paths, only?: string[], limit = 60): SameEnDiffZh[] {
  const wanted = only?.length ? only : listSources(p)
  const acc = newVariantAcc()
  for (const f of wanted) {
    let data: unknown
    try { data = JSON.parse(fs.readFileSync(f, 'utf8')) } catch { continue }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue
    for (const modVal of Object.values(data as Record<string, unknown>)) {
      if (!modVal || typeof modVal !== 'object') continue
      for (const [domainName, domVal] of Object.entries(modVal as Record<string, unknown>)) {
        if (!domVal || typeof domVal !== 'object') continue
        const norm = domainName.toLowerCase()
        for (const leaf of Object.values(domVal as Record<string, unknown>)) {
          const { en, zh } = readLeaf(leaf)
          feedVariant(acc, norm, en, zh)
        }
      }
    }
  }
  return sameEnOf(acc, limit)
}

/** 扫全部待汉化（或指定几个），合并统计。 */
export function scanAll(p: Paths, only?: string[]): {
  files: number
  totals: { mods: number; entries: number; translated: number; missing: number; domains: number }
  byFile: Array<{
    file: string; mods: number; entries: number; translated: number
    missing: number; domains: string[]
  }>
  crossDomain: CrossDomainWord[]
  /** 同英文不同译文（跨文件合并，含**不同模组之间**的分歧） */
  sameEnDiffZh: SameEnDiffZh[]
  errors: string[]
} {
  const wanted = only?.length ? only : listSources(p)
  const acc = newAcc()
  const byFile: Array<{
    file: string; mods: number; entries: number; translated: number
    missing: number; domains: string[]
  }> = []
  const errors: string[] = []
  const allDomains = new Set<string>()
  let mods = 0
  let entries = 0
  let translated = 0
  let missing = 0

  for (const f of wanted) {
    const r = scanFile(f)
    errors.push(...r.errors.map((e) => `${path.basename(f)}: ${e}`))
    mods += r.totals.mods
    entries += r.totals.entries
    translated += r.totals.translated
    missing += r.totals.missing
    const doms = new Set<string>()
    for (const m of r.mods) for (const d of m.domains) doms.add(d.domain)
    for (const d of doms) allDomains.add(d.toLowerCase())
    byFile.push({
      file: path.basename(f),
      mods: r.totals.mods,
      entries: r.totals.entries,
      translated: r.totals.translated,
      missing: r.totals.missing,
      domains: [...doms].sort(),
    })
    // 合并撞词
    for (const w of r.crossDomain) {
      for (const d of w.domains) {
        if (!acc.domains.has(w.en)) acc.domains.set(w.en, new Set())
        acc.domains.get(w.en)!.add(d)
      }
      acc.count.set(w.en, (acc.count.get(w.en) ?? 0) + w.count)
    }
  }

  return {
    files: byFile.length,
    totals: { mods, entries, translated, missing, domains: allDomains.size },
    byFile,
    crossDomain: crossOf(acc),
    sameEnDiffZh: scanVariantsAll(p, only),
    errors,
  }
}
