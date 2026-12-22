/**
 * activation —— 「按会话启用」的状态（2026-12-16 升级为范围版）。
 *
 * 要解决的问题
 * -----------
 * 汉典的 25 个 `hd_*` 工具原先**全局注册**，于是每个会话（包括跟汉化毫无关系的）
 * 的工具声明里都躺着 27 条 schema。代价：
 *   1. 工具列表本身就是请求的一部分 → 占 token；
 *   2. 用户看到一堆用不上的工具，选择困难；
 *   3. 别的项目的会话会误以为「这里有汉化工具」。
 *
 * 做法：**默认关闭，`/hd` 才启用**。工具注册时带 `when` 条件，
 * 不在启用状态时**既不进入声明也不参与分派**（宿主语义，见
 * `@deepseek-ai/dsh-tools` 的 `ToolRegistrationOptions.when`）。
 *
 * 为什么状态从会话日志里折叠，而不是放内存
 * ------------------------------------
 * 会话日志是唯一的真相（DSH 的硬约束）。放内存的后果：
 *   · DSH 重启 / 会话恢复（resume、fork）后状态丢失；
 *   · 子会话/分叉会继承一份不知道来历的布尔值。
 *
 * `command/run` 事件在**处理器运行之前**就已追加（见 `dsh-commands` 的
 * `execute()`），所以折叠日志能看到「本次 `/hd`」，天然没有时序问题。
 *
 * 2026-12-16：从布尔升级为**范围**（scope）
 * ---------------------------------------
 * 用户意图是 `/hd <路径>` 让**当前会话的 agent** 自动使用并维护汉典。
 * 所以 `/hd` 后面跟的路径就是本会话的「工作范围」，它决定：
 *   · 自动做什么（待汉化→翻译；成果文件→校对/润色；目录→批量；维护→保养）
 *   · 注入什么工作协议（告诉 agent 完整流程与维护清单）
 * 范围同样从日志折叠：重启/恢复后依然正确，且**只属于当前会话**。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Paths } from './paths.ts'

/** 主命令名。DSH 强制小写 ASCII：`/^[a-z][a-z0-9_-]*$/`。 */
export const COMMAND_NAME = 'handian'
/** 短别名。两个名字都会注册，任一个都能启用。 */
export const COMMAND_ALIAS = 'hd'

/** 一次折叠的缓存：事件条数 → 状态。 */
interface CacheEntry {
  events: number
  state: ActivationState
}
const cache = new Map<string, CacheEntry>()

/** 供测试清空。 */
export function resetActivationCache(): void {
  cache.clear()
}

/** 从一条 `command/run` 里取「子命令词」（第一个词，小写）。 */
export function subcommandOf(args: string): string {
  const s = String(args ?? '').trim()
  if (!s) return ''
  return (s.split(/\s+/)[0] ?? '').toLowerCase()
}

/** 工作范围：`/hd <路径>` 解析出来的结果。 */
export interface WorkScope {
  /** 规范化后的绝对路径；空串表示没给路径（仅唤醒） */
  target: string
  /** 目标类型；一次给多个文件时为 `queue` */
  kind: 'translate' | 'proofread' | 'batch' | 'queue' | 'maintain' | 'auto'
  /** 批量任务：按处理顺序排列的绝对路径（单个文件时不填） */
  targets?: string[]
  /** 用户附带的说明（可选，原样保留） */
  note?: string
}

/** 本会话的激活状态。 */
export interface ActivationState {
  active: boolean
  scope?: WorkScope
}

/**
 * 不改变状态的词：
 *   · `status` / `help` → 查询与帮助
 *   · `快速`/`quick`/`auto` → 零 token 快路（不点亮工具，避免击穿缓存）
 */
const NO_STATE_WORDS = new Set([
  'status', 'help', '?', '？',
  '快速', '快', 'quick', 'auto',
])

/** 维护类关键词：`/hd 维护` 表示保养汉典本身。 */
const MAINTAIN_WORDS = new Set(['维护', '保养', '整理', 'maintain'])

/** 去掉首尾引号。 */
export function unquote(raw: string): string {
  let s = String(raw ?? '').trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1)
  }
  return s.trim()
}

/** 把 `~` 展开成 home（`~/x` / `~\x` / `~`）。 */
export function expandTilde(raw: string): string {
  const s = unquote(raw)
  if (s === '~') return os.homedir()
  if (s.startsWith('~/') || s.startsWith('~\\')) return path.join(os.homedir(), s.slice(2))
  return s
}

/**
 * 把用户输入的路径解析成绝对路径。
 *
 * 支持：
 *   · 绝对路径（`D:\...` / `D:/...` / `/abs/...`）
 *   · 相对路径（相对 `baseDir`，如 `待汉化/x.json`、`./x.json`、`../x`）
 *   · `~` 展开（`~/...`）
 *   · 首尾引号（`"a b.json"`）
 */
export function resolveUserPath(raw: string, baseDir: string): string {
  const s = expandTilde(unquote(raw))
  if (!s) return ''
  return path.resolve(baseDir, s)
}

/** 在若干基准目录下试路径是否存在；返回第一个存在的绝对路径（否则 null）。 */
function findExisting(raw: string, baseDirs: string[]): string | null {
  for (const base of baseDirs) {
    const abs = resolveUserPath(raw, base)
    if (abs && fs.existsSync(abs)) return abs
  }
  return null
}

/** 项目内的阶段目录名（不带斜杠）。旧布局也认，便于发布快照。 */
const KNOWN_DIRS = new Set([
  '待处理', '待汉化', '待校正', '待审查', '待上传', '已上传',
  '原始文件', '汉化成果',
])

/**
 * 把一个参数词看成“路径”而不是“说明”。
 *
 * 判据宁可宽松：带盘符、带分隔符、带扩展名、是阶段目录名、或确实存在。
 * 不存在但形态像路径的也要收进来，交给 command 层报「路径不存在」，
 * 而不是静默把它当说明。
 */
function looksLikePathToken(raw: string, baseDirs: string[]): boolean {
  const p = unquote(raw)
  if (!p) return false
  if (p === '.' || p === '..') return true
  if (p.startsWith('~')) return true
  if (/^[A-Za-z]:[\\/]/.test(p)) return true
  if (/[\\/]/.test(p)) return true
  if (KNOWN_DIRS.has(p)) return true
  if (/\.[A-Za-z0-9]{1,6}$/.test(p)) return true
  return findExisting(p, baseDirs) !== null
}

/**
 * 把 `/hd` 的参数拆成**有序任务列表** + 说明。
 *
 * 从开头连续解析路径词；遇到第一个不像路径的词，后面全部算说明。
 * 引号路径内部可以有空格；不带引号的路径按 token 处理（含空格时请加引号）。
 *
 * 这是批量汉化的入口：`/hd "a.json" "b.json" "c.json"` 得到 3 个任务；
 * 说明（如「重点看术语」）不会混进任务列表。
 */
export function splitTargetsAndNote(
  rawArgs: string,
  baseDirs: string[],
): { targets: string[]; note: string } {
  const raw = String(rawArgs ?? '').trim()
  if (!raw) return { targets: [], note: '' }
  const tokens = raw.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+/g) ?? []
  const targets: string[] = []
  let i = 0
  while (i < tokens.length) {
    const token = tokens[i]!
    if (!looksLikePathToken(token, baseDirs)) break
    // 未加引号的路径可能有空格（如 `My Project`）：优先按“存在的最长连续词”拼回去
    let matched: string | null = null
    let end = i
    for (let j = tokens.length - 1; j >= i; j--) {
      const cand = tokens.slice(i, j + 1).join(' ')
      if (findExisting(cand, baseDirs)) {
        matched = cand
        end = j
        break
      }
    }
    if (matched) {
      targets.push(unquote(matched))
      i = end + 1
      continue
    }
    targets.push(unquote(token))
    i++
  }
  return { targets, note: tokens.slice(i).join(' ').trim() }
}

/**
 * 把 `/hd` 的参数拆成「路径 + 说明」。
 *
 * 难点：路径里可能有空格（如 `Program Files`），而说明也在空格后面。
 * 做法：
 *   · 带引号 → 引号内整体是路径，后面是说明；
 *   · 不带引号 → 从最长前缀开始试，找到**真实存在**的那一段作为路径，
 *     剩余部分作为说明；都找不到就退回第一个 token（交给 command 报「不存在」）。
 */
export function splitPathAndNote(
  rawArgs: string,
  baseDirs: string[],
): { pathText: string; note: string } {
  const raw = String(rawArgs ?? '').trim()
  if (!raw) return { pathText: '', note: '' }
  const quoted = /^(["'])(.*?)\1\s*(.*)$/.exec(raw)
  if (quoted) return { pathText: quoted[2], note: quoted[3].trim() }

  const tokens = raw.split(/\s+/)
  for (let k = tokens.length; k >= 1; k--) {
    const cand = tokens.slice(0, k).join(' ')
    if (findExisting(cand, baseDirs)) {
      return { pathText: cand, note: tokens.slice(k).join(' ').trim() }
    }
  }
  return { pathText: tokens[0] ?? '', note: tokens.slice(1).join(' ').trim() }
}

/**
 * 把 `/hd` 后面的输入解析成工作范围。
 *
 * 语义（尽量简单，不做 CLI 开关）：
 *   · 路径（绝对 / 相对 / `~` / 引号）或 `维护` → 作为范围，其余作为 note
 *   · 不是路径且不是维护词 → 当作自然语言任务（无固定范围）
 *
 * 相对路径依次相对 `projectRoot` 与 `cwd`（会话工作目录）解析；
 * 存在性用 `fs.existsSync` 校验（command 层仍会再确认并报错）。
 */
export function parseScope(
  rawArgs: string,
  projectRoot: string,
  cwd = '',
): WorkScope | undefined {
  const raw = String(rawArgs ?? '').trim()
  if (!raw) return undefined
  const first = raw.split(/\s+/)[0] ?? ''
  const word = first.toLowerCase()

  if (MAINTAIN_WORDS.has(word)) {
    return { target: '', kind: 'maintain', note: raw.slice(first.length).trim() || undefined }
  }

  const baseDirs = [projectRoot, cwd].filter((d) => typeof d === 'string' && d.trim() !== '')
  if (baseDirs.length === 0) baseDirs.push(process.cwd())

  const { targets: rawTargets, note } = splitTargetsAndNote(raw, baseDirs)
  if (!rawTargets.length) return undefined

  // 逐个规范化成绝对路径；去重但保持顺序
  const resolved: string[] = []
  const seen = new Set<string>()
  for (const rawTarget of rawTargets) {
    const p = unquote(rawTarget)
    const target = findExisting(p, baseDirs) ?? resolveUserPath(p, baseDirs[0])
    if (!target) continue
    const key = target.replace(/\\/g, '/').toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    resolved.push(target)
  }
  if (!resolved.length) return undefined

  if (resolved.length > 1) {
    return { target: resolved[0]!, kind: 'queue', targets: resolved, note: note || undefined }
  }
  const target = resolved[0]!
  return { target, kind: classifyTarget(target), note: note || undefined }
}

/**
 * 按路径判断活种。
 *
 *   · 待汉化/ 下 → 翻译
 *   ·  下 → 校对/润色（若文件为空译多则仍会翻译）
 *   · 目录 → 批量
 *   · 其它 → auto（让 agent 看情况）
 */
export function classifyTarget(target: string): WorkScope['kind'] {
  const t = String(target).replace(/\\/g, '/').replace(/\/+$/, '')
  const last = t.split('/').pop() ?? ''
  const isFile = /\.[A-Za-z0-9]{1,6}$/.test(last)
  // 目录（末段没有扩展名）一律批量；文件再按所在阶段判
  if (!isFile) return 'batch'
  if (/\/待(汉化|校正)\//.test(t) || /\/待处理\/(新译|回流)\//.test(t)) return 'translate'
  if (/\/待(审查|上传)\/|\/已上传\//.test(t)) return 'proofread'
  return 'auto'
}

/**
 * 折叠日志：得到「是否激活 + 当前范围」。
 *
 * 语义（刻意保守）：
 *   · `/hd off` → 关
 *   · `/hd status` / `help` → 不改变状态
 *   · `/hd 快速 …` → 不改变状态（零 token 快路不需要工具）
 *   · 其余任何 `/hd …`（含无参数）→ 开；带路径则记录范围
 */
export function foldActivationState(events: readonly unknown[]): ActivationState {
  let active = false
  let scope: WorkScope | undefined
  for (const raw of events) {
    const ev = raw as { type?: unknown; data?: unknown }
    if (!ev || ev.type !== 'command/run') continue
    const data = ev.data as { name?: unknown; args?: unknown } | undefined
    const name = String(data?.name ?? '')
    if (name !== COMMAND_NAME && name !== COMMAND_ALIAS) continue
    const args = String(data?.args ?? '')
    const sub = subcommandOf(args)
    if (sub === 'off') { active = false; scope = undefined; continue }
    if (NO_STATE_WORDS.has(sub)) continue
    active = true
    // 范围解析放在这里：projectRoot 未知时先保留原始第一个 token，
    // 由 isHandianActive 的调用方按需规范化（见 resolveScopeFromArgs）。
    scope = { target: args, kind: 'auto' }
  }
  return { active, scope }
}

/** 兼容旧调用：只问是否激活。 */
export function foldActivation(events: readonly unknown[]): boolean {
  return foldActivationState(events).active
}

/**
 * 这个 agent 是否已启用汉典。
 *
 * 拿不到会话（脚本/测试直接调）时返回 `false` —— 与工具 `when` 的
 * 「不启用不出现」一致。但**直接调用 `execute()` 不受影响**：
 * `when` 只在分派前裁决，测试走的不是那条路。
 */
export function isHandianActive(agent: unknown): boolean {
  return getActivation(agent).active
}

/**
 * 取本会话的激活状态（含范围）。
 *
 * 缓存按「事件条数」失效：日志只追加，条数没变就复用上次结论。
 */
export function getActivation(agent: unknown): ActivationState {
  const a = agent as { id?: unknown; session?: { events?: unknown } } | null | undefined
  const session = a?.session
  if (!session) return { active: false }
  const events = session.events
  if (!Array.isArray(events)) return { active: false }

  const id = String(a?.id ?? '')
  const hit = cache.get(id)
  if (hit && hit.events === events.length) return hit.state

  const state = foldActivationState(events)
  cache.set(id, { events: events.length, state })
  return state
}

/**
 * 把折叠出来的原始范围规范化成真正的 `WorkScope`。
 *
 * 折叠时不知道 projectRoot（日志里只有原始 args），所以这里做二次解析：
 * 取 args 的第一个 token，按 projectRoot 解析成绝对路径并分类。
 * 对 `维护` 等词保持 maintain。
 */
export function resolveScope(
  state: ActivationState,
  projectRoot: string,
  cwd = '',
): WorkScope | undefined {
  if (!state.active || !state.scope) return undefined
  const raw = state.scope.target
  const parsed = parseScope(raw, projectRoot, cwd)
  if (parsed) return parsed
  // 自然语言（不是路径）：保留原文，kind=auto
  return { target: '', kind: 'auto', note: raw }
}

/** 渲染状态（`/hd status` 用）。 */
export function renderActivation(active: boolean, p: Paths): string {
  return [
    `汉典：${active ? '已唤醒（本会话）' : '未唤醒'}`,
    `命令：/${COMMAND_ALIAS} <路径> [说明]　｜　/${COMMAND_ALIAS} 维护　｜　/${COMMAND_ALIAS} off　｜　/${COMMAND_ALIAS} status`,
    `知识库：${p.kbRoot}`,
    active
      ? '本会话可用：hd_prep / hd_look / hd_ask / hd_auto / hd_scan …'
      : '未唤醒时这些工具不存在，也不注入知识摘要 —— 不占 token、不影响其他会话。',
  ].join('\n')
}

/** 渲染带范围的状态。 */
export function renderActivationState(state: ActivationState, p: Paths): string {
  const base = renderActivation(state.active, p)
  if (!state.active || !state.scope) return base
  const s = state.scope
  const kindLabel: Record<string, string> = {
    translate: '翻译', proofread: '校对/润色', batch: '批量处理', queue: '批量（按任务列表顺序）',
    maintain: '维护汉典', auto: '自动判断',
  }
  if (s.targets?.length) {
    const shown = s.targets.slice(0, 30)
    return [
      base,
      '',
      `工作范围：${s.targets.length} 个文件（队列）`,
      ...shown.map((t, i) => `${i + 1}. ${t}`),
      ...(s.targets.length > shown.length ? [`… 还有 ${s.targets.length - shown.length} 个`] : []),
      `活种：${kindLabel[s.kind] ?? s.kind}` + (s.note ? `　说明：${s.note}` : ''),
    ].join('\n')
  }
  return [
    base,
    '',
    `工作范围：${s.target || '（未指定，按说明执行）'}`,
    `活种：${kindLabel[s.kind] ?? s.kind}` + (s.note ? `　说明：${s.note}` : ''),
  ].join('\n')
}
