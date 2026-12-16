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
  ours: Array<{ zh: string; count: number; files: string[]; exact: boolean }>
  verdict: string
  totalVanilla: number
}

/** 双向子串匹配（与 query.py 的 `kw in en or kw in zh` 一致）。 */
function hit(en: string, zh: string, kw: string): boolean {
  const k = kw.trim()
  if (!k) return false
  return en.toLowerCase().includes(k.toLowerCase()) || zh.includes(k)
}

/** 原版配对语料：双向子串，按译法聚合。 */
function vanillaFor(p: Paths, kw: string, limit = 10): {
  rows: Array<{ zh: string; en: string; count: number }>
  total: number
  exactRows: Array<{ zh: string; count: number }>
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
  const f = path.join(p.kbRoot, '30_语料', 'ref_paired.jsonl')
  if (!fs.existsSync(f)) return { rows: [], total: 0, exactRows: [] }
  const byZh = new Map<string, { zh: string; en: string; count: number }>()
  const exactZh = new Map<string, number>()
  const kwLow = kw.trim().toLowerCase()
  let total = 0
  const text = fs.readFileSync(f, 'utf8')
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let row: Record<string, unknown>
    try { row = JSON.parse(line) as Record<string, unknown> } catch { continue }
    const en = row.en ?? row.EN ?? row.original
    const zh = row.zh ?? row.ZH ?? row.translation
    if (typeof en !== 'string' || typeof zh !== 'string') continue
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
  return { rows, total, exactRows }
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
function oursFor(p: Paths, kw: string, limit = 10): Array<{
  zh: string; count: number; files: string[]; exact: boolean
}> {
  // 注意：**不能**用 `dirname(p.kbRoot)` —— `kbRoot` 可被配到别处，
  // 那时推导会指错（实测：配到 ~/.dsh 后这里就找不到汉化成果）。
  const root = projectRoot(p)
  if (!fs.existsSync(root)) return []
  const target = kw.trim()
  const targetL = target.toLowerCase()
  const exactMap = new Map<string, { count: number; files: Set<string> }>()
  const fuzzy: Array<{ en: string; zh: string; ratio: number; file: string }> = []

  const walk = (dir: string): void => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      if (ent.isDirectory()) { walk(full); continue }
      if (!ent.name.endsWith('.json')) continue
      let obj: unknown
      try { obj = JSON.parse(fs.readFileSync(full, 'utf8')) } catch { continue }
      const visit = (o: unknown): void => {
        if (!o || typeof o !== 'object') return
        const rec = o as Record<string, unknown>
        if (typeof rec.OriginalText === 'string') {
          const en = rec.OriginalText.trim()
          const zh = rec['Translated_zh-CN']
          if (typeof zh !== 'string' || !zh.trim()) return
          if (en === target) {
            const cur = exactMap.get(zh) ?? { count: 0, files: new Set<string>() }
            cur.count++
            cur.files.add(ent.name)
            exactMap.set(zh, cur)
            return
          }
          // 模糊：只在没有精确命中时才有意义，这里先收集
          if (fuzzy.length < 400) {
            const r = ratio(targetL, en.toLowerCase())
            if (r >= 0.62) fuzzy.push({ en, zh: zh.trim(), ratio: r, file: ent.name })
          }
          return
        }
        for (const v of Object.values(rec)) if (v && typeof v === 'object') visit(v)
      }
      visit(obj)
    }
  }
  // 只走阶段目录，不递归 `_系统/`（参考译文、发布副本都是大目录）
  for (const stage of ['待审查', '待上传', '已上传']) {
    const dir = path.join(root, stage)
    if (fs.existsSync(dir)) walk(dir)
  }

  if (exactMap.size) {
    return [...exactMap.entries()]
      .map(([zh, v]) => ({ zh, count: v.count, files: [...v.files].slice(0, 3), exact: true }))
      .sort((a, b) => b.count - a.count)
      .slice(0, limit)
  }
  // 模糊兜底：按相似度降序，按译法聚合
  const byZh = new Map<string, { count: number; files: Set<string>; best: number }>()
  for (const f of fuzzy.sort((a, b) => b.ratio - a.ratio).slice(0, 60)) {
    const cur = byZh.get(f.zh) ?? { count: 0, files: new Set<string>(), best: f.ratio }
    cur.count++
    cur.files.add(f.file)
    cur.best = Math.max(cur.best, f.ratio)
    byZh.set(f.zh, cur)
  }
  return [...byZh.entries()]
    .map(([zh, v]) => ({ zh, count: v.count, files: [...v.files].slice(0, 3), exact: false }))
    .sort((a, b) => b.count - a.count)
    .slice(0, limit)
}

/** 三源对照。 */
export function look(p: Paths, kw: string): LookResult {
  const v = vanillaFor(p, kw)
  const terms = termsFor(p, kw)
  const ours = oursFor(p, kw)

  let verdict: string
  if (v.exactRows.length) {
    verdict = `原版实证（精确）：${v.exactRows[0]!.zh}（${v.exactRows[0]!.count} 次）—— 判据最高优先级`
  } else if (v.rows.length) {
    verdict = `原版没有精确词条「${kw}」；相关配对里最多的是「${v.rows[0]!.zh}」（${v.rows[0]!.count} 次，共 ${v.total} 条相关）—— 仅供参照，不能直接当译名依据`
  } else if (terms.length) {
    verdict = `术语库规定：${terms.map((t) => t.zh + (t.domain ? `(${t.domain})` : '')).join('、')}`
  } else if (ours.length) {
    const kind = ours[0]!.exact ? '精确' : '模糊'
    verdict = `没有原版实证也没有术语规定，沿用我们以前的${kind}译法：${ours[0]!.zh}（${ours[0]!.count} 次）`
  } else {
    verdict = '三源都没有依据 —— 按规范推理，并把结论写进模组档案或术语库'
  }
  return { en: kw, vanilla: v.rows, terms, ours, verdict, totalVanilla: v.total }
}

/** 渲染文本。 */
export function renderLook(r: LookResult): string {
  const L: string[] = [`# ${r.en}`, '']
  L.push(`## 原版语料　共 ${r.totalVanilla} 条相关配对（精确匹配优先，无精确时仅供参照）`)
  if (r.vanilla.length) {
    for (const v of r.vanilla) L.push(`  ${v.zh}　×${v.count}　例：${v.en}`)
  } else L.push('  （原版配对语料里没有这个词）')
  L.push('')
  L.push('## 术语库规定')
  if (r.terms.length) for (const t of r.terms) L.push(`  ${t.zh}${t.domain ? `　[${t.domain}]` : ''}`)
  else L.push('  （未收录）')
  L.push('')
  L.push('## 我们以前的译法')
  if (r.ours.length) {
    for (const o of r.ours) {
      L.push(`  ${o.zh}　×${o.count}　${o.exact ? '精确' : '模糊'}　${o.files.join(', ')}`)
    }
  } else L.push('  （没译过）')
  L.push('')
  L.push(`**结论**：${r.verdict}`)
  return L.join('\n')
}

export { loadTerms }
