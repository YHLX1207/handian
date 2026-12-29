/**
 * 体检：读真实译文 → 跑检查器 → 产出可验证的发现。
 *
 * 这是汉典**区别于通用知识库的地方**：不靠只读文件索引猜项目结构，
 * 直接读 2 万条真实译文，报出可复现的事实。
 *
 * 检查器
 * ------
 * - **R19 跨文件一英多译**：同一英文在不同文件里译成不同中文。
 *   `check.py` 的 R12 只查**同一文件内**，跨文件是空白——这是本项目最大的实际缺口。
 * - **coverage 依据覆盖率**：哪些成果文件的英文在原版语料/术语库里几乎命中不到
 *   （意味着它们只能靠模组档案与规则，别指望语料给依据）。
 *
 * 关于「增量」
 * -----------
 * 全量体检只要不到 1 秒。所以增量的价值不在省时间，而在**不重复产出候选**——
 * 见 incremental.ts。
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Db } from './db/db.ts'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'

export interface Entry {
  en: string
  zh: string
  file: string
  group: string
  key: string
  /** 模组名（JSON 第一层）。R19 只在同一模组内比较语境。 */
  mod?: string
}

export interface Finding {
  check: string
  severity: 'info' | 'warn' | 'error'
  title: string
  detail: string
  count: number
  items: Array<Record<string, unknown>>
}

export interface ScanResult {
  at: string
  elapsedMs: number
  entries: number
  files: number
  findings: Finding[]
  failedFiles: string[]
}

/**
 * 参与体检的成果目录。
 *
 * `待审查` 是当前管线阶段（2026-12-16 起 `待审查`/`待上传` 已并入 `待审查`），
 * 早先不在这个列表里 → 文件移进 `待审查` 后 `hd_scan` 只扫到 7 个文件、
 * R19 直接归零（看起来像「问题都修好了」，其实是没扫）。
 */
const QUALITY_DIRS = ['待审查', '待上传', '已上传']

/** 递归找成果 JSON。 */
export function listResultFiles(p: Paths): Array<{ file: string; folder: string }> {
  const out: Array<{ file: string; folder: string }> = []
  const root = projectRoot(p)
  if (!fs.existsSync(root)) return out
  for (const folder of QUALITY_DIRS) {
    const dir = path.join(root, folder)
    if (!fs.existsSync(dir)) continue
    const walk = (d: string): void => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, ent.name)
        if (ent.isDirectory()) { walk(full); continue }
        if (ent.name.endsWith('.json')) out.push({ file: full, folder })
      }
    }
    walk(dir)
  }
  return out.sort((a, b) => a.file.localeCompare(b.file))
}

/** 从译文 JSON 里抽出条目。结构是 {Mod:{Group:{Key:{OriginalText,Translated_zh-CN}}}}。 */
export function walkEntries(
  obj: unknown,
  out: Entry[],
  file: string,
  group = '',
  keyPath: string[] = [],
): void {
  if (!obj || typeof obj !== 'object') return
  const rec = obj as Record<string, unknown>
  if (typeof rec.OriginalText === 'string') {
    const zh = rec['Translated_zh-CN']
    if (typeof zh === 'string' && zh.trim()) {
      out.push({
        en: rec.OriginalText,
        zh,
        file,
        group,
        key: keyPath.join('.'),
        mod: keyPath.length >= 2 ? keyPath[0] : undefined,
      })
    }
    return
  }
  for (const [k, v] of Object.entries(rec)) {
    if (v && typeof v === 'object') {
      /**
       * 层级约定：`{Mod: {Domain: {Key: {OriginalText, Translated_zh-CN}}}}`。
       *
       * `keyPath` 的长度就是**当前节点的深度**：
       *   · 深度 0 → 模组名（第 1 层，进入后 keyPath=['Mod']）
       *   · 深度 1 → **界面域**（第 2 层，如 UI / ItemName / Recipes）
       *   · 深度 2 → 文案 key，再往里就是叶子
       *
       * ⚠️ 早先写的是 `group || k` —— 于是**第一层（模组名）就被当成 group**，
       * 之后所有条目都带着模组名当「界面域」，`hd_modscan` 的域分布、
       * `hd_prep` 的域提示、`modprofile` 的类型判断全部失真
       * （实测 3820700754 的 6487 条全被标成 `LivingNPC` 一个域）。
       * 现在只在**深度 1** 取域，更深处沿用已确定的域。
       */
      const nextGroup = keyPath.length === 1 ? k : group
      walkEntries(v, out, file, nextGroup, [...keyPath, k])
    }
  }
}

/** 读全部条目。 */
export function loadEntries(p: Paths): { entries: Entry[]; files: number; failed: string[] } {
  const entries: Entry[] = []
  const failed: string[] = []
  const files = listResultFiles(p)
  for (const f of files) {
    try {
      const text = fs.readFileSync(f.file, 'utf8')
      walkEntries(JSON.parse(text), entries, path.basename(f.file))
    } catch {
      failed.push(path.basename(f.file))
    }
  }
  return { entries, files: files.length, failed }
}

/**
 * R19：跨文件一英多译。
 *
 * 判据与 Python 版**逐条对齐**（迁移要行为一致，不能凭感觉改）：
 *   - 英文长度 3–60（太短易误报，太长多半是整句）
 *   - 有 ≥2 种中文译法
 *   - 译法**分布在 ≥2 个不同文件**（同文件内的归 check.py R12 管）
 *   - `count` 数的是**不同文件数**，不是出现次数
 *   - 排除 `30_语料/多义词.csv` 显式声明的真多义
 *   - 排除术语表按域声明过的合法分歧（每种译法都声明过才放行）
 *
 * 早期 TS 版忘了上面几条，结果报 75 组/251 条（Python 是 55 组/124 条）——
 * 多出来的全是 `No`（2 字符）这类噪声。**对照测试抓到的**。
 */
/**
 * 纯视觉/连接词：不纳入跨文件 R19。
 *
 * 依据（2026-12-23 实测，合并已上传后 R19 从 20 组涨到 214 组）：
 * 多出来的绝大多数是「红/红色、蓝/蓝色、与/和、其他/操作」这类
 * 同义长短写法或连接词——它们受 UI 宽度与句式影响，不是可裁决的术语分歧。
 * 真正需要裁决的是专名、装备名、技能名、配方动作等实词。
 */
const VISUAL_OR_CONNECTOR = new Set([
  'red', 'blue', 'green', 'white', 'yellow', 'black', 'orange', 'purple',
  'pink', 'gray', 'grey', 'brown', 'and', 'or', 'other', 'others', 'all',
  'none', 'yes', 'no', 'more', 'less', 'up', 'down', 'left', 'right',
])

export function checkCrossFile(
  entries: Entry[],
  polysemy: Set<string> = new Set(),
  terms: Map<string, Set<string>> = new Map(),
): Finding | null {
  // en -> zh -> set(files)。同时记「en -> 模组 -> zh 集合」：
  // **跨模组**的通用词差异不是同一语境，不报。
  const byEn = new Map<string, Map<string, Set<string>>>()
  const perMod = new Map<string, Map<string, Set<string>>>()
  for (const e of entries) {
    const en = (e.en ?? '').trim()
    const zh = (e.zh ?? '').trim()
    if (!en || !zh) continue
    if (en.length < 3 || en.length > 60) continue
    let m = byEn.get(en)
    if (!m) { m = new Map(); byEn.set(en, m) }
    const files = m.get(zh) ?? new Set<string>()
    files.add(e.file)
    m.set(zh, files)
    const mod = (e.mod ?? '').trim().toLowerCase()
    if (mod) {
      let pm = perMod.get(en)
      if (!pm) { pm = new Map(); perMod.set(en, pm) }
      const zs = pm.get(mod) ?? new Set<string>()
      zs.add(zh)
      pm.set(mod, zs)
    }
  }

  const groups: Array<Record<string, unknown>> = []
  for (const [en, zhs] of byEn) {
    if (zhs.size < 2) continue
    // **必须真的跨文件**：同文件内的分歧归 R12，这里再报只是噪声
    const filesSeen = new Set<string>()
    for (const fs2 of zhs.values()) for (const f of fs2) filesSeen.add(f)
    if (filesSeen.size < 2) continue
    const low = en.toLowerCase()
    if (polysemy.has(low)) continue            // 显式声明的真多义
    // 纯颜色词（Red/Blue/Green/White/Yellow…）与 and/other 这类连接词：
    // 「红/红色」「与/和」是同一语义的书写长度差异，不是术语冲突。
    // 这类词在单文件里也常因 UI 宽度而长短不同；不纳入跨文件 R19。
    if (VISUAL_OR_CONNECTOR.has(low)) continue
    // 跨模组同词：各模组内部各自唯一时，视为不同模组的语境差异，不报。
    // 只有**同一模组内部**出现 ≥2 种译法，才是可裁决的术语分歧。
    const pm = perMod.get(en)
    if (pm && pm.size > 1 && ![...pm.values()].some((s) => s.size > 1)) continue
    const declared = terms.get(low)
    if (declared && declared.size) {
      // 术语表把「每种译法」都声明过 → 合法分歧
      const allDeclared = [...zhs.keys()].every((zh) => declared.has(zh.trim()))
      if (allDeclared) continue
    }
    const total = [...zhs.values()].reduce((s, fs2) => s + fs2.size, 0)
    groups.push({
      en,
      variants: [...zhs.entries()]
        .map(([zh, fs2]) => ({ zh, count: fs2.size, files: [...fs2].sort().slice(0, 4) }))
        .sort((a, b) => b.count - a.count),
      count: total,
      spread: zhs.size,
    })
  }
  groups.sort((a, b) =>
    Number(b.count) - Number(a.count) ||
    Number(b.spread) - Number(a.spread) ||
    String(a.en).localeCompare(String(b.en)))
  if (!groups.length) return null
  const affected = groups.reduce((s, g) => s + Number(g.count), 0)
  return {
    check: 'r19',
    severity: 'warn',
    title: `跨文件一英多译：${groups.length} 组，涉及 ${affected} 条目`,
    detail:
      '同一英文在不同文件里被译成不同中文。请逐组决定统一为哪一译法，' +
      '或按域写进术语库的 domain 列声明为合法分歧。' +
      '（check.py 的 R12 只查同一文件内，跨文件是它查不到的。）',
    count: groups.length,
    items: groups,
  }
}

/** coverage：依据覆盖率。 */
function checkCoverage(
  entries: Entry[],
  terms: Set<string>,
  vanilla: Set<string>,
): Finding[] {
  const byFile = new Map<string, { n: number; term: number; vanilla: number }>()
  for (const e of entries) {
    const cur = byFile.get(e.file) ?? { n: 0, term: 0, vanilla: 0 }
    cur.n++
    if (terms.has(e.en.trim().toLowerCase())) cur.term++
    if (vanilla.has(e.en.trim())) cur.vanilla++
    byFile.set(e.file, cur)
  }
  const findings: Finding[] = []
  const lowVanilla = [...byFile.entries()]
    .filter(([, v]) => v.n >= 20 && v.vanilla / v.n < 0.05)
    .map(([file, v]) => ({ file, identityKey: 'vanilla', ...v }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 15)
  if (lowVanilla.length) {
    findings.push({
      check: 'coverage',
      severity: 'info',
      title: `原版语料几乎覆盖不到的成果文件：${lowVanilla.length} 个`,
      detail:
        '这些文件的英文在原版配对语料里命中率 <5%——它们靠模组档案与规则，' +
        '别指望原版语料能给出依据。',
      count: lowVanilla.length,
      items: lowVanilla,
    })
  }
  const lowTerm = [...byFile.entries()]
    .filter(([, v]) => v.n >= 20 && v.term / v.n < 0.02)
    .map(([file, v]) => ({ file, identityKey: 'term', ...v }))
    .sort((a, b) => b.n - a.n)
    .slice(0, 15)
  if (lowTerm.length) {
    findings.push({
      check: 'coverage',
      severity: 'info',
      title: `术语库几乎覆盖不到的成果文件：${lowTerm.length} 个`,
      detail: '命中率 <2%。术语库目前 80% 是道路名，对物品/界面类内容基本无覆盖。',
      count: lowTerm.length,
      items: lowTerm,
    })
  }
  return findings
}

/** 极简 CSV 解析（支持双引号包裹与转义引号）。 */
export function parseCsv(text: string): Array<Record<string, string>> {
  const rows: string[][] = []
  let cur: string[] = []
  let field = ''
  let inQuote = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (inQuote) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++ }
        else inQuote = false
      } else field += ch
      continue
    }
    if (ch === '"') { inQuote = true; continue }
    if (ch === ',') { cur.push(field); field = ''; continue }
    if (ch === '\n') { cur.push(field); rows.push(cur); cur = []; field = ''; continue }
    if (ch === '\r') continue
    field += ch
  }
  if (field !== '' || cur.length) { cur.push(field); rows.push(cur) }
  if (!rows.length) return []
  const header = rows[0]!.map((h) => h.trim())
  const out: Array<Record<string, string>> = []
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r]!
    if (row.length === 1 && !row[0]) continue
    const rec: Record<string, string> = {}
    header.forEach((h, i) => { rec[h] = (row[i] ?? '').trim() })
    out.push(rec)
  }
  return out
}

/**
 * 读术语库：en_lower -> {所有声明的中文译法}。
 *
 * 2026-10-29 改：**同时读 `terms_manual.csv`（人工源头）与 `terms.csv`（build.py 生成物）并合并**。
 *
 * 为什么（用户反馈「入库之后还在」）：
 *   早先只读 `terms.csv`。而术语回流的写入目标是 `terms_manual.csv`，
 *   必须等 `build.py` 重建后才会同步到 `terms.csv` —— 于是「入库成功、刷新候选还在」，
 *   中间那一步极易被忽略，看起来就像 bug。
 *   合并后：入库即生效，`build.py` 仍作为正式步骤（重建语料/档案/索引），只是不再是「候选消失」的前提。
 */
export function loadTerms(p: Paths): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  // 先读生成物，再并入人工源头（源头优先，且能补上尚未 build 的新条目）
  for (const name of ['terms.csv', 'terms_manual.csv']) {
    const f = path.join(p.kbRoot, '20_术语库', name)
    if (!fs.existsSync(f)) continue
    let text = ''
    try { text = fs.readFileSync(f, 'utf8') } catch { continue }
    // terms_manual.csv 无 id 列，不影响：这里只取 en / zh
    for (const r of parseCsv(text)) {
      const en = (r.en ?? '').trim().toLowerCase()
      const zh = (r.zh ?? '').trim()
      if (!en || !zh) continue
      const set = out.get(en) ?? new Set<string>()
      set.add(zh)
      out.set(en, set)
    }
  }
  return out
}

/** 读多义词声明：en_lower 集合。 */
function loadPolysemy(p: Paths): Set<string> {
  const out = new Set<string>()
  const f = path.join(p.kbRoot, '30_语料', '多义词.csv')
  if (!fs.existsSync(f)) return out
  for (const r of parseCsv(fs.readFileSync(f, 'utf8'))) {
    const en = (r.en ?? '').trim().toLowerCase()
    if (en) out.add(en)
  }
  return out
}

/** 读原版配对语料（英文侧）。 */
export function loadVanilla(p: Paths): Set<string> {
  const out = new Set<string>()
  const f = path.join(p.kbRoot, '30_语料', 'ref_paired.jsonl')
  if (!fs.existsSync(f)) return out
  const text = fs.readFileSync(f, 'utf8')
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line) as Record<string, unknown>
      const en = row.en ?? row.EN ?? row.original
      if (typeof en === 'string' && en.trim()) out.add(en.trim())
    } catch { /* 坏行跳过 */ }
  }
  return out
}

/** 跑一次全量体检。 */
export function runScan(p: Paths): ScanResult {
  const t0 = Date.now()
  const { entries, files, failed } = loadEntries(p)
  const terms = loadTerms(p)
  const vanilla = loadVanilla(p)
  const polysemy = loadPolysemy(p)
  const findings: Finding[] = []
  const r19 = checkCrossFile(entries, polysemy, terms)
  if (r19) findings.push(r19)
  // coverage 用「英文是否被术语库收录」判断，所以传键集合
  findings.push(...checkCoverage(entries, new Set(terms.keys()), vanilla))
  return {
    at: new Date().toISOString(),
    elapsedMs: Date.now() - t0,
    entries: entries.length,
    files,
    findings,
    failedFiles: failed,
  }
}
