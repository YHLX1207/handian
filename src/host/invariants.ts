/**
 * invariants —— 译文不变量校验。
 *
 * 为什么需要它
 * -----------
 * `check.py` 有 19 条规则，但实测有一类错误它**查不出**：译文凭空多一个词。
 * 2026-12-09 实测证据：
 *
 *   EN: "Soup, medicine and tissues help."
 *   ZH: "热、汤、药物和纸巾会有所帮助."      ← 多出一个「热」
 *
 * 这条译文的标点、空格、术语、占位符全部合规，`check.py` 报通过、
 * `polish.py` 报 0 疑点 —— 但它把意思译错了。人一眼能看出，工具全绿。
 *
 * 本项目还有一条已定案的经验（`50_知识/用原文数字在译文里完全消失检测过时译文`）：
 * 数字对不上是**过时译文**的强信号。这里把它纳入统一的不变量检查。
 *
 * 与 check.py 的分工（刻意不重叠）
 * -------------------------------
 *   check.py  = 格式与规范（标点、空格、全半角、术语、标题、占位符）→ 上传门禁
 *   invariants = 语义载体（数字、标签、换行、结构）→ 自动改写的前置断言
 *
 * **两边都要过**。这里的任何 error 都意味着「不能交给自动流程」，因为它
 * 会静默产出一个看起来合格、实际错掉的译文。
 */

/** 一条不变量违例。 */
export interface Violation {
  /** 稳定的机读类别——聚合、统计、豁免都靠它 */
  kind:
    | 'placeholder'   // %1 %2 %% 对不上
    | 'tag'           // <LINE> <RGB:..> 富文本标签对不上
    | 'number'        // 数字丢失 / 多余
    | 'newline'       // 换行数对不上
    | 'empty'         // 原文非空但译文为空
    | 'blank-source'  // 原文为空（源文件损坏或占位键）—— 译文也应为空
    | 'latin'         // 译文残留未预期的拉丁文（非白名单）
    | 'noise'         // 连续空格、重复标点等
  /** error = 必须拦住；warn = 提示，不阻断 */
  severity: 'error' | 'warn'
  /** 人读的说明，要能直接抄进护照 */
  message: string
  /** 相关片段，便于定位 */
  detail?: string
}

export interface InvariantReport {
  key: string
  en: string
  zh: string
  violations: Violation[]
  /** 有没有 error 级违例 */
  blocked: boolean
}

/**
 * 允许保留的拉丁词（大小写不敏感）。
 *
 * 判据：游戏/技术缩写、本项目规定保留的专名、单位。
 * **不要往里加普通英文单词** —— 每加一个就少一层保护。
 */
const LATIN_ALLOW = new Set([
  // 游戏与技术缩写
  'npc', 'npcs', 'pc', 'ai', 'ui', 'hud', 'hp', 'xp', 'fps', 'pz',
  'id', 'url', 'json', 'api', 'dsh',
  // 项目规定不译的专名 / 系列代号
  'alife', 'a-life', 'ers', 'swat', 'lcpd', 'gps', 'tv', 'cd', 'dvd',
  // 单位
  'mm', 'cm', 'm', 'km', 'kg', 'g', 'ml', 'l', 'ltr', 'in', 'ft', 'lb',
])

/** 富文本/占位符标签。PZ 的文本里有 <LINE> <RGB:1,1,1> <SIZE:medium> 这类。 */
const TAG_RE = /<[^>]{0,40}>/g
const PLACEHOLDER_RE = /%\d+|%%/g
const NUM_RE = /\d+/g
const LATIN_WORD_RE = /[A-Za-z][A-Za-z0-9'-]*/g

/** 提取占位符集合（排序，便于比较）。 */
export function placeholders(s: string): string[] {
  return (s.match(PLACEHOLDER_RE) ?? []).sort()
}

/** 提取标签集合（排序）。 */
export function tags(s: string): string[] {
  return (s.match(TAG_RE) ?? []).sort()
}

/** 中文数字字符 → 数值。只收 0–99 常用的那些，够覆盖沙盒档位与数量。 */
const CJK_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
  五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}

/**
 * 把中文数字串转成数值。
 *
 * 为什么必须做（2026-12-09 实测）：英文 `3 tablets` 规范译法是「三粒药」——
 * 数字**本来就该消失**，换成汉字。若只比阿拉伯数字，这条会被判成
 * 「原文数字在译文中消失」，是硬 error，直接把正确译文拦下来。
 * 这类误报一旦多了，用户就会无视整个不变量层，等于这一层不存在。
 *
 * 支持：`三` / `十三` / `三十` / `三十五` / `一百` 这类，以及 `两`（=2）。
 */
export function cjkToNumber(text: string): number | null {
  const s = text.trim()
  if (!s) return null
  if (s in CJK_DIGIT) return CJK_DIGIT[s]
  if (!/^[零〇一二两三四五六七八九十百]+$/.test(s)) return null

  const DIGIT: Record<string, number> = {
    零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4,
    五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
  }
  let total = 0
  let section = 0
  let num = 0
  for (const ch of s) {
    if (ch in DIGIT) { num = DIGIT[ch]; continue }
    if (ch === '十') { section += (num || 1) * 10; num = 0; continue }
    if (ch === '百') { section += (num || 1) * 100; num = 0; continue }
  }
  total = section + num
  return Number.isFinite(total) ? total : null
}

/** 译文里出现的所有中文数字的数值形式（用于和阿拉伯数字对齐）。 */
export function cjkNumbers(zh: string): string[] {
  const out = new Set<string>()
  const cleaned = zh.replace(PLACEHOLDER_RE, '').replace(TAG_RE, '')
  const re = /[零〇一二两三四五六七八九十百]+/g
  for (const m of cleaned.matchAll(re)) {
    // 单个「一」在中文里常作冠词/虚词（「一个」「一些」），不算数量；
    // 但「十」「两」和两位以上要算。这条豁免避免海量误报：
    // EN `a small box` 译「一个小盒子」不该被判「多出数字 1」。
    if (m[0] === '一') continue
    const n = cjkToNumber(m[0])
    if (n !== null) out.add(String(n))
  }
  return [...out]
}

/**
 * 提取有效数字集合。
 *
 * ⚠️ 先剔除占位符与标签内部的数字：
 *   `%1` 的 `1` 不是数字，`<RGB:1,1,1>` 的 `1` 也不是。
 * 早先不剔除时，`%1` 被当成数字 1，导致每条带占位符的译文都误报「数字不一致」。
 *
 * 中文数字（三 / 十三 / 两）也折算成数值，见 `cjkToNumber` 的注释。
 */
export function numbers(s: string, opts: { cjk?: boolean } = {}): string[] {
  const cleaned = s.replace(PLACEHOLDER_RE, '').replace(TAG_RE, '')
  const ascii = cleaned.match(NUM_RE) ?? []
  const out = new Set(ascii)
  if (opts.cjk) for (const n of cjkNumbers(cleaned)) out.add(n)
  return [...out].sort()
}

/** 判断一个拉丁词是否在白名单内（大小写不敏感）。 */
export function latinAllowed(word: string): boolean {
  return LATIN_ALLOW.has(word.toLowerCase())
}

/** 列出译文里所有「未预期的」拉丁词。 */
export function unexpectedLatin(zh: string): string[] {
  // 先去掉 URL 与占位符，否则 `https://x` 会被拆成 https、x
  const cleaned = zh
    .replace(/(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(PLACEHOLDER_RE, '')
    .replace(TAG_RE, '')
  const out: string[] = []
  for (const m of cleaned.matchAll(LATIN_WORD_RE)) {
    const w = m[0]
    // 单字母（如 `T 恤` 的 T）按项目规则要粘在汉字上，不算残留
    if (w.length <= 1) continue
    if (!latinAllowed(w)) out.push(w)
  }
  return [...new Set(out)]
}

/**
 * 核心：校验一条译文。
 *
 * 设计原则：**宁可报一条假 warn，不要漏一条真 error**。
 * 所以数字不一致按 severity 分级：
 *   - 原文有、译文无 → error（译文把信息丢了，或译文是旧的）
 *   - 译文多、原文无 → warn（可能是中文量词补充，也可能是幻觉多词）
 * 之所以「多余」不判 error：中文表达里确实会出现英文没有的数字
 * （如 `1=仅同层` 的译文 `1=仅同层` 之外的「一次」「三天」之类），
 * 一律拦死会造成大面积误报，反而训练用户忽略告警。
 */
export function checkInvariants(
  en: string,
  zh: string,
  opts: { key?: string; allowLatin?: boolean } = {},
): InvariantReport {
  const key = opts.key ?? ''
  const v: Violation[] = []
  const enTrim = (en ?? '').trim()
  const zhTrim = (zh ?? '').trim()

  // ── 空值判定 ──────────────────────────────────────────────
  // 原文为空是源文件问题（`R03 应豁免原文也为空的占位键`），
  // 此时**译文空才是对的**，不能报「空译」。
  if (!enTrim) {
    if (zhTrim) {
      v.push({
        kind: 'blank-source', severity: 'warn',
        message: '原文为空，译文却有内容——多为分隔行或占位键，通常应留空',
        detail: zhTrim.slice(0, 40),
      })
    }
    return { key, en, zh, violations: v, blocked: false }
  }
  if (!zhTrim) {
    v.push({ kind: 'empty', severity: 'error', message: '译文为空' })
    return { key, en, zh, violations: v, blocked: true }
  }

  // ── 占位符 ────────────────────────────────────────────────
  const ep = placeholders(enTrim)
  const zp = placeholders(zhTrim)
  if (ep.join(',') !== zp.join(',')) {
    // 数量或编号对不上是硬错：轻则 `%1` 位置错，重则引擎整句不显示
    const missing = ep.filter((x) => !zp.includes(x))
    const extra = zp.filter((x) => !ep.includes(x))
    v.push({
      kind: 'placeholder', severity: 'error',
      message: `占位符不一致（原文 ${ep.length} 个 / 译文 ${zp.length} 个）`,
      detail: [
        missing.length ? `缺 ${missing.join(' ')}` : '',
        extra.length ? `多 ${extra.join(' ')}` : '',
      ].filter(Boolean).join('；') || `原文 ${ep.join(' ')} → 译文 ${zp.join(' ')}`,
    })
  }

  // ── 富文本标签 ────────────────────────────────────────────
  const et = tags(enTrim)
  const zt = tags(zhTrim)
  if (et.join('|') !== zt.join('|')) {
    v.push({
      kind: 'tag', severity: 'error',
      message: '富文本标签不一致（<LINE> / <RGB:..> 这类丢了会导致排版错乱）',
      detail: `原文 ${et.join(' ')} → 译文 ${zt.join(' ')}`.slice(0, 120),
    })
  }

  // ── 数字 ──────────────────────────────────────────────────
  // 英文侧只取阿拉伯数字；中文侧要**同时**取阿拉伯数字与中文数字。
  // 因为 `3 tablets` → 「三粒药」是规范译法，数字本来就该换成汉字。
  const en_ = numbers(enTrim)
  const zn_ = numbers(zhTrim, { cjk: true })
  const lost = en_.filter((x) => !zn_.includes(x))
  const extraNum = zn_.filter((x) => !en_.includes(x))
  if (lost.length) {
    v.push({
      kind: 'number', severity: 'error',
      message: `原文数字在译文中消失（过时译文或漏译的强信号）`,
      detail: `丢失 ${lost.join(', ')}`,
    })
  }
  if (extraNum.length) {
    v.push({
      kind: 'number', severity: 'warn',
      message: '译文出现原文没有的数字（可能是补充表达，也可能是凭空多词）',
      detail: `多出 ${extraNum.join(', ')}`,
    })
  }

  // ── 换行 ──────────────────────────────────────────────────
  const enNl = (enTrim.match(/\n/g) ?? []).length
  const zhNl = (zhTrim.match(/\n/g) ?? []).length
  if (enNl !== zhNl && (enNl > 0 || zhNl > 0)) {
    // 行数不一致未必错（中文可以合并短行），但在 tooltip 里常导致排版问题，
    // 而且它是「译文结构与原文脱节」的信号，值得报 warn。
    v.push({
      kind: 'newline', severity: 'warn',
      message: `换行数不一致（原文 ${enNl} / 译文 ${zhNl}）`,
    })
  }

  // ── 拉丁残留 ──────────────────────────────────────────────
  if (opts.allowLatin !== false) {
    const latin = unexpectedLatin(zhTrim)
    if (latin.length) {
      v.push({
        kind: 'latin', severity: 'warn',
        message: '译文残留未预期的拉丁文（若是有意保留的专名，应登记进术语库）',
        detail: latin.slice(0, 5).join(' '),
      })
    }
  }

  // ── 噪声 ──────────────────────────────────────────────────
  if (/ {2,}/.test(zhTrim)) {
    v.push({ kind: 'noise', severity: 'warn', message: '出现连续空格' })
  }

  return {
    key, en, zh, violations: v,
    blocked: v.some((x) => x.severity === 'error'),
  }
}

/** 批量校验，返回每条的报告（含无问题的那条，便于统计）。 */
export function checkAll(
  rows: Array<{ key: string; en: string; zh: string }>,
): InvariantReport[] {
  return rows.map((r) => checkInvariants(r.en, r.zh, { key: r.key }))
}

/** 汇总：给护照用的一句话结论。 */
export function summarize(reports: InvariantReport[]): {
  total: number
  blocked: number
  warned: number
  clean: number
  byKind: Array<{ kind: string; count: number }>
} {
  let blocked = 0
  let warned = 0
  let clean = 0
  const counter = new Map<string, number>()
  for (const r of reports) {
    if (r.violations.length === 0) { clean++; continue }
    let hasError = false
    for (const x of r.violations) {
      counter.set(x.kind, (counter.get(x.kind) ?? 0) + 1)
      if (x.severity === 'error') hasError = true
    }
    if (hasError) blocked++
    else warned++
  }
  return {
    total: reports.length,
    blocked,
    warned,
    clean,
    byKind: [...counter.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count),
  }
}

/** 渲染成人读文本（护照/工具输出用）。 */
export function renderInvariants(reports: InvariantReport[], limit = 20): string {
  const s = summarize(reports)
  const L: string[] = [
    `不变量：${s.total} 条　｜　拦截 ${s.blocked}　｜　告警 ${s.warned}　｜　干净 ${s.clean}`,
  ]
  if (s.byKind.length) {
    L.push('分类：' + s.byKind.map((x) => `${x.kind}=${x.count}`).join('　'))
  }
  const bad = reports.filter((r) => r.violations.length)
  for (const r of bad.slice(0, limit)) {
    for (const x of r.violations) {
      L.push(`  [${x.severity === 'error' ? '✗' : '!'}] ${r.key}　${x.kind}　${x.message}` +
        (x.detail ? `　(${x.detail})` : ''))
    }
  }
  if (bad.length > limit) L.push(`  …还有 ${bad.length - limit} 条`)
  return L.join('\n')
}
