/**
 * learn —— 术语回流：从既有译文里挖出「该进术语库的词」。
 *
 * 为什么需要
 * ---------
 * 全库实测有 55 组跨文件一英多译。这类分歧反复出现，是因为**确认过的译法
 * 没有沉淀成约束**——下次遇到同一个词，仍然靠临场判断。
 *
 * 判据（刻意保守）
 * ---------------
 * - 高频：出现 ≥3 次（只出现一两次的更可能是语境特例）
 * - 译法唯一：所有出现处都译成同一中文（有分歧的先解决分歧）
 * - 非整句：含句末标点或超过 40 字符的多半是句子
 * - 未入库：术语表里已有该英文就跳过
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { projectRoot, type Paths } from './paths.ts'
import { listResultFiles, loadTerms, parseCsv, walkEntries, type Entry } from './scan.ts'

export interface Candidate {
  en: string
  zh: string
  count: number
  where: string
  strong: boolean
}

/** 纯通用词——译法天然会变，不该固化。 */
const GENERIC = new Set([
  'yes', 'no', 'none', 'all', 'off', 'on', 'true', 'false', 'ok', 'cancel',
  'close', 'open', 'remove', 'add', 'set', 'get', 'use', 'take', 'put',
  'high', 'low', 'medium', 'normal', 'default', 'custom', 'other', 'misc',
  'name', 'type', 'value', 'size', 'color', 'colour', 'water', 'power',
])

/**
 * 通用 UI / 属性 / 职业词（2026-12-23 扩充，依据一次真实预演：16 个候选里
 * 15 个是这类词，直接入库会污染术语库）。
 *
 * 判据：它们不是项目专有术语，而是普通英语单词或通用界面标签；
 * 每次翻译都可以也应当按上下文处理，写死会与语境冲突。
 * 这里按小写精确匹配；**不**拦截多词专名与带数字的型号。
 */
const GENERIC_EXTRA = new Set([
  'tools', 'unassigned', 'wheelchair', 'neck', 'scarf', 'edit', 'hotheaded',
  'farmer', 'cook', 'unknown', 'age', 'automatic', 'materials', 'active',
  'missing', 'tool', 'item', 'items', 'object', 'objects', 'player', 'npc',
  'health', 'hunger', 'thirst', 'fatigue', 'stress', 'pain', 'weight',
  'temperature', 'condition', 'quality', 'amount', 'count', 'level', 'rate',
  'time', 'date', 'day', 'days', 'hour', 'hours', 'minute', 'seconds',
  'enable', 'enabled', 'disable', 'disabled', 'show', 'hide', 'visible',
  'select', 'selected', 'confirm', 'apply', 'reset', 'clear', 'delete',
  'save', 'load', 'start', 'stop', 'pause', 'resume', 'running', 'stopped',
  'ready', 'waiting', 'complete', 'completed', 'done', 'finish', 'finished',
  'light', 'heavy', 'small', 'large', 'big', 'tiny', 'fast', 'slow', 'new',
  'old', 'good', 'bad', 'best', 'worst', 'common', 'rare', 'epic', 'legendary',
  'male', 'female', 'gender', 'skin', 'face', 'head', 'hair', 'eyes', 'body',
  'arm', 'arms', 'leg', 'legs', 'feet', 'hand', 'hands', 'torso', 'back',
  'shirt', 'pants', 'hat', 'shoes', 'gloves', 'jacket', 'coat', 'dress',
  'food', 'drink', 'weapon', 'weapons', 'ammo', 'armor', 'armour', 'clothing',
  'container', 'storage', 'inventory', 'map', 'vehicle', 'car', 'truck',
])

/** 整句 / 描述性短语：不是术语，不应该入库。 */
function isSentenceLike(en: string): boolean {
  const s = en.trim()
  if (/[.!?]$/.test(s)) return true
  if (/[,;:]/.test(s)) return true
  // 4 个以上英文单词大概率是整句或描述性短语
  if (s.split(/\s+/).length > 4) return true
  return false
}

function isCandidate(en: string, zh: string): boolean {
  if (!en || !zh) return false
  if (en.length < 3 || en.length > 40) return false
  if (/[.!?]$/.test(en.trim())) return false          // 整句
  if (/[<>%{}[\]]/.test(en)) return false             // 富文本 / 占位符
  // 4 个及以上英文词基本都是描述性短语/句子；型号串除外（含数字）
  if (en.split(/\s+/).length > 3 && !/\d/.test(en)) return false
  // 冠词开头（`An innate activity preference`）不是术语
  if (/^(a|an|the)\s/i.test(en.trim())) return false
  if (isSentenceLike(en)) return false
  const low = en.trim().toLowerCase()
  if (GENERIC.has(low) || GENERIC_EXTRA.has(low)) return false
  // 纯颜色词 / 连接词
  if (VISUAL_WORDS.has(low)) return false
  /**
   * **单个英文单词一律不进候选**（2026-12-23）。
   *
   * 依据：收紧后仍出 200 条，全是 `Mount`/`Barrel`/`Explosion`/`Receiver` 这类
   * 普通名词——它们是项目专有术语还是通用词，**只能由人裁定**，不是靠频次能推出来的。
   * 自动入库会与语境冲突（例如 `Barrel` 在枪上是枪管、在容器上是桶）。
   * 多词专名（`Grappling Hook`）、带数字/型号（`M9 Pistol`、`7.62x51mm`）才值得自动提。
   */
  const words = en.trim().split(/\s+/)
  if (words.length < 2 && !/\d/.test(en)) return false
  /**
   * **动作/配方串**不进候选：`Open Box (20 Rounds)`、`Open Gun Case`、
   * `Make .300 BLK`。这类是 Recipes/ContextMenu 的动作文本，不是术语；
   * 它们的译法由《弹药容器动作统一格式》等规则约束，不该固化进术语表。
   */
  if (/[()]/.test(en)) return false
  /**
   * **译文与原文相同**（纯型号/代号原样保留，如 `GEN M3` → `GEN M3`）：不是译名，
   * 入库没有约束意义；它们靠 `保留拉丁词` 规则，不需要术语表。
   */
  if (en.trim().toLowerCase() === zh.trim().toLowerCase()) return false
  if (/^(open|pack|make|assemble|disassemble|convert|fill|add|remove|take|put|place|unpack|load|unload|use|repair|craft|build|insert|insert\b)\b/i.test(en.trim())) return false
  return true
}

const VISUAL_WORDS = new Set([
  'red', 'blue', 'green', 'white', 'yellow', 'black', 'orange', 'purple',
  'pink', 'gray', 'grey', 'brown',
])

/** 挖候选。 */
export function mine(p: Paths, opts: { minCount?: number; limit?: number } = {}): Candidate[] {
  const minCount = opts.minCount ?? 3
  const limit = opts.limit ?? 200
  const existing = new Set(loadTerms(p).keys())

  const counts = new Map<string, number>()
  const variants = new Map<string, Set<string>>()
  const where = new Map<string, Set<string>>()

  for (const f of listResultFiles(p)) {
    if (f.folder !== '已上传') continue
    let obj: unknown
    try { obj = JSON.parse(fs.readFileSync(f.file, 'utf8')) } catch { continue }
    const rows: Entry[] = []
    walkEntries(obj, rows, path.basename(f.file))
    for (const r of rows) {
      const en = (r.en ?? '').trim()
      const zh = (r.zh ?? '').trim()
      if (!isCandidate(en, zh)) continue
      counts.set(en, (counts.get(en) ?? 0) + 1)
      const v = variants.get(en) ?? new Set<string>()
      v.add(zh)
      variants.set(en, v)
      const w = where.get(en) ?? new Set<string>()
      w.add(f.folder)
      where.set(en, w)
    }
  }

  const out: Candidate[] = []
  for (const [en, n] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    if (n < minCount) continue
    if (existing.has(en.toLowerCase())) continue
    const zhs = variants.get(en)!
    if (zhs.size !== 1) continue                       // 有分歧 → 先解决分歧
    out.push({
      en,
      zh: [...zhs][0]!,
      count: n,
      where: [...(where.get(en) ?? [])].sort().join('/'),
      strong: /\s/.test(en) || /\d/.test(en),
    })
    if (out.length >= limit) break
  }
  return out
}

/**
 * CSV 字段转义（RFC 4180）。
 *
 * ⚠️ 为什么必须有（2026-10-28 审计发现的**数据损坏 bug**）：
 * 早先是直接 `row.join(',')`。而实测候选中**真的含逗号** ——
 * 例如 `Wandering spawn radius, tiles`（148 个候选里有 2 个）。
 * 那样写出来的行会**多一列、整行错位**，而且读回来时
 * `l.split(',')[0]` 也被带偏 → 术语库静默损坏。
 *
 * 规则：含 `,` / `"` / 换行 时用双引号包住，内部的 `"` 翻倍。
 */
function csvField(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v)
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** 把候选写进 terms_manual.csv（**默认只预演**）。 */
export function appendToManual(
  p: Paths,
  rows: Candidate[],
  opts: { domain?: string; dryRun?: boolean } = {},
): { added?: number; wouldAdd?: number; skipped: number; path: string } {
  const file = path.join(p.kbRoot, '20_术语库', 'terms_manual.csv')
  if (!fs.existsSync(file)) throw new Error(`找不到 ${file}`)
  const raw = fs.readFileSync(file, 'utf8')
  /**
   * 保留原文件的 **BOM 状态**与**行尾风格**。
   *
   * ⚠️ 早先固定写 `'\uFEFF' + … + '\n'`，实测后果：
   *   · 原文件**没有 BOM**（实测 `有 BOM: false`）→ 被凭空加上 BOM，
   *     而 AGENTS.md 明确要求「写文件用无 BOM 的 UTF-8（`check.py` R01 会拦）」
   *   · 原文件是 **CRLF**（实测 108 个 CRLF / 0 个 LF）→ 被整体改成 LF，
   *     于是「只追加一行」变成「整个文件 108 行全变」，git diff 一片红
   */
  const hasBom = raw.charCodeAt(0) === 0xFEFF
  const text = hasBom ? raw.slice(1) : raw
  const eol = /\r\n/.test(text) ? '\r\n' : '\n'
  const DEFAULT_HEADER = 'en,domain,zh,type,scope,aliases,forbidden,note,status'.split(',')
  /**
   * **读写统一走 `parseCsv`**（2026-10-29，Bug 1 的完整修法）。
   *
   * 两处教训叠加：
   *
   * 1. **判重**早先用 `l.split(',')[0]`：遇到引号包裹、内部含逗号的 en
   *    （实测存在，如 `Wandering spawn radius, tiles`）会在引号内的逗号处截断，
   *    判重键残缺 → **同一候选重复入库**（实测 added=1/added=1、行数 +2）。
   * 2. **回写**早先用「按行 split 再 join」：`csvField` 允许字段内含换行
   *    （`isCandidate` 只挡富文本标签与整句，没挡换行），一旦真有这种行，
   *    按行 split 会把一条记录撕成两截。
   *
   * 现在**读**（`parseCsv` 解析成记录）与**写**（按 header 逐列 `csvField` 重排）
   * 用同一个 RFC 4180 解析器——引号、转义引号、引号内逗号/换行整类问题消除。
   *
   * 代价：已存在的行会以「规范形」重写（无谓引号消失、多余列被截掉）。
   * 实测当前 149 行逐字节等价（现有字段都不含需要转义的字符）。
   */
  const records = parseCsv(text)
  const header = (() => {
    const h = records.length ? Object.keys(records[0]!) : []
    return h.includes('en') && h.includes('zh') ? h : [...DEFAULT_HEADER]
  })()

  const have = new Set(records.map((r) => (r.en ?? '').trim().toLowerCase()).filter(Boolean))
  const add = rows.filter((r) => !have.has(r.en.trim().toLowerCase()))
  const skipped = rows.length - add.length
  if (opts.dryRun !== false) {
    return { wouldAdd: add.length, skipped, path: file }
  }
  for (const r of add) {
    const rec: Record<string, string> = {}
    for (const h of header) rec[h] = ''
    rec.en = r.en
    rec.zh = r.zh
    rec.domain = opts.domain ?? ''
    rec.type = 'misc'
    rec.scope = 'mod'
    rec.status = 'approved'
    rec.note = `回流：出现 ${r.count} 次（${r.where}）`
    records.push(rec)
  }
  const body = [header.join(',')]
    .concat(records.map((rec) => header.map((h) => csvField(rec[h] ?? '')).join(',')))
    .join(eol)
  fs.writeFileSync(file, (hasBom ? '\uFEFF' : '') + body + eol, 'utf8')
  return { added: add.length, skipped, path: file }
}

/**
 * 入库后重建 `terms.csv`（调 `90_工具/build.py`）。
 *
 * 为什么要有这一步（2026-10-29）：`terms_manual.csv` 是人工源头，`terms.csv` 是
 * build.py 的生成物。早先入库只写源头，候选要等下次 build 才消失 —— 看起来像没生效。
 * `loadTerms()` 现在同时读两个文件（所以入库立即生效），但 `terms.csv` 仍需要重建
 * 才能让 `check.py` 的 R11 用上新术语。
 *
 * **失败不影响入库**：入库本身已成功，重建只是「让下游也看到」。失败时把原因带回给调用方。
 */
export function rebuildTerms(p: Paths, timeoutMs = 120000): { ok: boolean; out?: string; error?: string } {
  /**
   * ⚠ `build.py` **不在知识库里**（2026-10-29 实测）：
   *   数据搬到了 `~/.dsh/handian`，而工具链留在项目的 `知识库/90_工具/` ——
   *   这是有意的解耦（见 `_kbpath.py` 顶部说明）。所以先按「项目根」找，再退回 kbRoot。
   *   早先只试 `kbRoot/90_工具/build.py`，直接报「找不到」，自动重建形同虚设。
   */
  const candidates = [
    path.join(projectRoot(p), '知识库', '90_工具', 'build.py'),
    path.join(p.kbRoot, '90_工具', 'build.py'),
  ]
  const script = candidates.find((f) => fs.existsSync(f))
  if (!script) return { ok: false, error: `找不到 build.py（试过：${candidates.join(' ｜ ')}）` }
  try {
    const out = execFileSync('python', [script], {
      cwd: path.dirname(script),
      timeout: timeoutMs,
      encoding: 'utf8',
      windowsHide: true,
    })
    return { ok: true, out: String(out).split('\n').filter((l) => l.includes('术语')).join(' ｜ ') }
  } catch (e) {
    return { ok: false, error: String((e as Error).message).slice(0, 300) }
  }
}

/** 渲染文本。 */
export function renderLearn(rows: Candidate[], top = 25): string {
  const L: string[] = [`回流候选 ${rows.length} 个（高频、译法唯一、未入库）`, '']
  for (const r of rows.slice(0, top)) {
    L.push(`  ${String(r.count).padStart(3)}×  [${r.strong ? '强' : '弱'}]  ${r.en.slice(0, 44).padEnd(46)} → ${r.zh.slice(0, 22)}`)
  }
  if (rows.length > top) L.push(`  … 另有 ${rows.length - top} 个`)
  return L.join('\n')
}
