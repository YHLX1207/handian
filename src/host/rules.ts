/**
 * rules —— 检查器 ↔ 规范的对照表。
 *
 * 为什么需要它
 * -----------
 * `check.py` 有 18 条规则（R01–R18），`10_规范/统一汉化翻译规范.md` 是几百行正文，
 * **两者的对应关系靠人脑记**。新人或新 agent 想知道「R10 到底查什么、为什么
 * ItemName 整组豁免」，只能翻 AGENTS.md + 规范 + 源码三处。
 *
 * 这个模块把三者拼成一张表：
 *   规则 id / 名称 / 级别 / 查什么（check.py 的函数名）/
 *   对应规范章节（rules.json 的 doc）/ 已知豁免（人工整理，注来源）
 *
 * 数据来源（**不靠 LLM 生成**，全是现成事实）
 * ------------------------------------------
 *   ① `10_规范/rules.json` —— 18 条规则的 id/name/level/check/doc
 *   ② `90_工具/check.py`   —— 规则实现（用于核对 check 函数确实存在）
 *   ③ `AGENTS.md §四`      —— 已知的误判与豁免（人工整理的结论）
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'

export interface RuleRow {
  id: string
  name: string
  level: string
  /** check.py 里的实现函数名 */
  check: string
  /** 对应规范章节 */
  doc: string
  /** 已知豁免/误判（人工整理，注明来源） */
  exemptions: string[]
  /** check.py 里确实有这个函数吗。`null` = **无法核对**（读不到 check.py），与 `false`（确认没有）不同 */
  implemented: boolean | null
}

/** 人工整理的豁免表 —— 来自 `AGENTS.md §四「check.py 容易误判的地方」`。 */
const EXEMPTIONS: Record<string, string[]> = {
  R10: [
    '`ItemName` / `Moveables` / `Recipes` 等命名组**整组豁免**（§1 适用范围）',
  ],
  R07: [
    '口径以点开头（`.357` / `.45`）不是句号，**已豁免**',
  ],
  R11: [
    '只校验 `place` / `org` / `weapon` / `vehicle` / `npc` 且 ≥4 字符、带空格或数字的术语',
    '单词术语（`Off` / `Heater`）**不强制校验** —— 硬校验单词必然误报',
    '原文是分号分隔的内部 ID 列表（`Fossoil;Gas2Go;ThunderGas`）时跳过 —— 引擎要认这些 token，必须原样保留（2026-10-28）',
    '地名带行政区后缀时允许只用核心名：`West Point`=西点镇 → 车名「西点警察版」、店名「西点枪店」（2026-10-28）',
  ],
  R12: [
    '若每种译法都在所属域由术语表声明过，则**放行**',
    '该英文在 `30_语料/多义词.csv` 里声明过则跳过（如 `Gas2Go`、`H.E.C.U. Shirt`）',
    '原文不含任何字母数字（源文件损坏，如 `3800233932` 的 `????` 鱼名）则跳过 —— 不同 key 指不同物种（2026-10-28）',
    '与 §16 的「中文 (英文原名)」后缀归一后相同则跳过：Sandbox 页签名「燃烧载具 (Burning Vehicles)」vs 界面标题「燃烧载具」',
  ],
  R15: [
    '只对 key 含 `VehicleName` 的条目生效（2026-10-28）：旧判据会把 `P4Carabiner`（含 car）的「登山扣 (斯皮福)」、`PaintRaceCar` 的「涂装赛车模型」误判成车名，一次 14 条误报',
  ],
  R14: [
    '译文与原文都是 `????` 时属**源文件已损坏**，不是本项目的错（已实测 `3800233932.json`）',
  ],
}

/** rules.json 的位置。 */
export function rulesFile(p: Paths): string {
  return path.join(p.kbRoot, '10_规范', 'rules.json')
}

/**
 * check.py 的位置。
 *
 * ⚠️ 早先写的是 `projectRoot(p)/'知识库'/'90_工具'/'check.py'` —— 它把
 * 「知识库」这个名字**硬编码**进去，而 `kbRoot` 是**可配置**的
 * （可能叫别的名字、也可能在别处）。搬一次就失效。
 *
 * 现在**以 `kbRoot` 为基准**：`check.py` 与知识是同级的
 * （都在 `<kbRoot>/90_工具/`），这样 kbRoot 怎么配都找得到。
 *
 * 顺序：`<kbRoot>/90_工具/check.py` → 旧的 `项目根/知识库/90_工具/check.py`（兼容）。
 */
function checkScript(p: Paths): string {
  const byKb = path.join(p.kbRoot, '90_工具', 'check.py')
  if (fs.existsSync(byKb)) return byKb
  return path.join(projectRoot(p), '知识库', '90_工具', 'check.py')
}

/** 读 rules.json（容错：坏了就返回空表，不让体检因此挂掉）。 */
export function loadRules(p: Paths): Array<{
  id: string; name: string; level: string; check: string; doc: string
}> {
  try {
    const j = JSON.parse(fs.readFileSync(rulesFile(p), 'utf8')) as {
      rules?: Array<Record<string, unknown>>
    }
    const arr = Array.isArray(j.rules) ? j.rules : []
    return arr.map((r) => ({
      id: String(r.id ?? ''),
      name: String(r.name ?? ''),
      level: String(r.level ?? ''),
      check: String(r.check ?? ''),
      doc: String(r.doc ?? ''),
    })).filter((r) => r.id)
  } catch {
    return []
  }
}

/**
 * check.py 里定义了哪些实现函数。
 *
 * 命名约定是 `r_<check>`（如 `r_bom` / `r_cjk_alnum_space`），
 * 所以匹配时要加前缀 —— 早先只按裸名匹配，18 条全被判成「未实现」（假阳性）。
 */
export function checkFunctions(p: Paths): Set<string> {
  const out = new Set<string>()
  try {
    const src = fs.readFileSync(checkScript(p), 'utf8')
    for (const m of src.matchAll(/^def\s+([a-zA-Z_]\w*)/gm)) out.add(m[1]!)
    // 规则注册表里的映射（更权威，直接反映「哪条规则挂了哪个函数」）
    for (const m of src.matchAll(/["']([a-z_]+)["']\s*:\s*(r_[a-zA-Z_]\w*)/g)) {
      out.add(m[2]!)
      out.add(m[1]!)
    }
  } catch { /* 读不到就空集 */ }
  return out
}

/** 对照表（面板/工具用）。 */
export function rulesTable(p: Paths): {
  total: number
  byLevel: Record<string, number>
  rows: RuleRow[]
  /** 能不能核对实现（读不到 check.py 时为 false） */
  canVerify: boolean
  /** 文档里写了但 check.py 里找不到实现的规则（无法核对时为空） */
  notImplemented: string[]
  /** 来源说明 */
  sources: string[]
} {
  const rules = loadRules(p)
  const fns = checkFunctions(p)
  /**
   * `check.py` 读不到时**不能说「已实现」**。
   *
   * 实测踩过：把 `check.py` 移走后 `fns` 是空集，旧逻辑把空集当「无从核对 → 全部算已实现」，
   * 于是「18 条全部有实现」——**假阳性**。真相反而是「核对不了」。
   * 现在分开表达：`implemented: null` 表示无法核对（面板/工具要显示出来）。
   */
  const canVerify = fns.size > 0
  const rows: RuleRow[] = rules.map((r) => ({
    ...r,
    exemptions: EXEMPTIONS[r.id] ?? [],
    // 约定：实现函数名是 `r_<check>`；也容忍注册表里直接给了函数名
    implemented: canVerify ? (fns.has(`r_${r.check}`) || fns.has(r.check)) : null,
  }))
  const byLevel: Record<string, number> = {}
  for (const r of rows) byLevel[r.level] = (byLevel[r.level] ?? 0) + 1
  return {
    total: rows.length,
    byLevel,
    rows,
    /** 能不能核对实现（读不到 check.py 时为 false）。 */
    canVerify,
    /** 文档有、实现里确认没有的规则。**无法核对时为空**（不能瞎报）。 */
    notImplemented: canVerify
      ? rows.filter((r) => r.implemented === false).map((r) => `${r.id}(${r.check})`)
      : [],
    sources: [
      '规则清单：10_规范/rules.json',
      canVerify
        ? '实现核对：90_工具/check.py 的 def 名'
        : '实现核对：**读不到 check.py，本次未核对**',
      '豁免表：AGENTS.md §四（人工整理）',
    ],
  }
}

/** 渲染成 Markdown（可直接落进知识库或报告）。 */
export function renderRules(p: Paths): string {
  const t = rulesTable(p)
  const lines: string[] = [
    '# 检查器 ↔ 规范对照表',
    '',
    `> 共 ${t.total} 条规则（${Object.entries(t.byLevel).map(([k, v]) => `${k} ${v}`).join(' / ')}）`,
    `> 来源：${t.sources.join('；')}`,
    '',
    '| 规则 | 名称 | 级别 | 查什么 | 规范章节 | 已知豁免 |',
    '|---|---|---|---|---|---|',
  ]
  for (const r of t.rows) {
    lines.push(
      `| ${r.id} | ${r.name} | ${r.level} | \`${r.check}\` | ${r.doc} | ` +
      `${r.exemptions.length ? r.exemptions.join('；') : '—'} |`,
    )
  }
  if (t.notImplemented.length) {
    lines.push('', `> ⚠️ 文档里有、check.py 里找不到实现的规则：${t.notImplemented.join('、')}`)
  }
  return lines.join('\n')
}
