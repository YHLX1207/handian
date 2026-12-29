/**
 * changes —— 变更检测：记住译文文件的内容哈希，算出「这次变了什么」。
 *
 * 为什么需要它（Python 版有 `changes.py`，TS 版重写时漏了）
 * ------------------------------------------------------
 * `hd_incremental` 需要知道「哪些译文文件变过」，才能说清
 * 「这次为什么会有新问题」。没有它，体检每次都像第一次跑，
 * 看不出「是你刚改的那几个文件带来的」。
 *
 * 判据：**内容哈希**（不是修改时间）
 * --------------------------------
 * 时间戳不可靠：触碰文件、复制粘贴、Git 检出都会改时间但不改内容。
 * 哈希只看内容是否真的变了，这才是「变更」的定义。
 *
 * Git 是**可选加成**，不是前提：工程当前不是 git 仓库，
 * 而且面板要能在没有 git 的机器上工作。git 可用时结果应当与哈希一致
 * （不一致说明有人绕过 git 改了文件 —— 以哈希为准，它反映磁盘真实状态）。
 *
 * 数据落在 `.hd/changes.json`（派生态，可丢弃）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'
import { listResultFiles } from './scan.ts'

const STATE_NAME = 'changes.json'

/** 状态文件路径（放在派生态根，不是 `database/` —— 它不是数据库）。 */
function statePath(p: Paths): string {
  return path.join(p.derivedDir, STATE_NAME)
}

/**
 * 文件哈希缓存：`peek()` 每次打开版本页都会对全部成果文件重算 sha256
 * （实测 90 个文件约 360ms）；文件 mtime+size 不变时不需要重读。
 * key = 绝对路径，value = { sig, hash }。
 */
const CHANGES_HASH_CACHE = new Map<string, { sig: string; hash: string }>()
/** git 可用性探测有子进程成本；面板反复刷版本页时 5 秒内复用结果。 */
const GIT_AVAIL_CACHE = new Map<string, { at: number; ok: boolean }>()

function fileSig(file: string): string {
  try {
    const s = fs.statSync(file)
    return `${s.mtimeMs}:${s.size}`
  } catch {
    return '-'
  }
}

/**
 * 文件内容哈希。**只读前 4 MB** ——
 * 成果文件通常几十 KB，真遇到超大文件也没必要为它读全盘。
 */
function hashFileRaw(file: string, limit = 4 * 1024 * 1024): string {
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const buf = Buffer.alloc(Math.min(limit, fs.statSync(file).size))
      const n = fs.readSync(fd, buf, 0, buf.length, 0)
      return crypto.createHash('sha256').update(buf.subarray(0, n)).digest('hex').slice(0, 16)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return ''
  }
}

function hashFile(file: string, limit = 4 * 1024 * 1024): string {
  const sig = fileSig(file) + '|' + limit
  const hit = CHANGES_HASH_CACHE.get(file)
  // ⚠️ 只有「签名一致且文件已稳定 2 秒」才复用缓存。
  // 本机时钟粒度下，同尺寸文件在同一毫秒内改了又改回，mtime/size 完全不变 ——
  // 只看签名会把旧哈希当成新内容（kbs.test 实测踩中）。新鲜文件一律重算。
  let fresh = false
  try {
    fresh = Date.now() - fs.statSync(file).mtimeMs < 2000
  } catch { fresh = true }
  if (!fresh && hit && hit.sig === sig) return hit.hash
  const hash = hashFileRaw(file, limit)
  CHANGES_HASH_CACHE.set(file, { sig, hash })
  return hash
}

export interface ChangeState {
  at: string
  files: Record<string, string>
  mode: 'git' | 'hash'
}

function loadState(p: Paths): ChangeState {
  const f = statePath(p)
  try {
    if (!fs.existsSync(f)) return { at: '', files: {}, mode: '' as never }
    const d = JSON.parse(fs.readFileSync(f, 'utf8')) as Partial<ChangeState>
    return {
      at: typeof d.at === 'string' ? d.at : '',
      files: (d.files && typeof d.files === 'object') ? d.files as Record<string, string> : {},
      mode: d.mode === 'git' ? 'git' : 'hash',
    }
  } catch {
    return { at: '', files: {}, mode: 'hash' }
  }
}

function saveState(p: Paths, st: ChangeState): void {
  const f = statePath(p)
  fs.mkdirSync(path.dirname(f), { recursive: true })
  const tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, JSON.stringify(st, null, 1), 'utf8')
  fs.renameSync(tmp, f)
}

/** Git 是否可用（**只读探测**，绝不执行仓库内脚本、绝不写工作区）。 */
export function gitAvailable(p: Paths): boolean {
  const root = p.gitRoot || projectRoot(p)
  const hit = GIT_AVAIL_CACHE.get(root)
  if (hit && Date.now() - hit.at < 5000) return hit.ok
  let ok = false
  try {
    const require = createRequire(import.meta.url)
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process')
    const out = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      cwd: root, timeout: 5000, stdio: 'pipe', windowsHide: true,
    })
    ok = String(out).trim().toLowerCase() === 'true'
  } catch {
    ok = false
  }
  GIT_AVAIL_CACHE.set(root, { at: Date.now(), ok })
  return ok
}

export interface ChangeDiff {
  mode: 'git' | 'hash'
  added: string[]
  changed: string[]
  removed: string[]
  total: number
  dirty: number
  /** 上次快照时刻（没有则空） */
  since: string
  /** Git 状态（加成信息，**不参与判定**） */
  git?: GitState
}

/**
 * Git 状态。
 *
 * **只作加成，不作判据**：判据永远是内容哈希。
 * 理由 —— git 反映的是「相对于某个提交」的差异，而我们要回答的是
 * 「磁盘上的文件相比上次检查变没变」。两者可能不一致：
 *   · 改了文件又 `git checkout` 回去 → git 干净但内容确实变了又变回来
 *   · `git add` 了但没提交 → git 有暂存但工作区没变
 * 所以：**哈希说了算，git 用来告诉人「是谁在哪个提交里改的」**。
 */
export interface GitState {
  available: boolean
  /** 短 commit（HEAD） */
  head: string
  branch: string
  /** 工作区里被改动/未跟踪的文件（相对项目根） */
  dirty: string[]
  error?: string
}

/** 只读地取 git 状态（**不执行任何写仓库的命令**）。 */
function gitStateRaw(p: Paths): GitState {
  // git 仓库可能在 projectRoot 的祖先或子目录（本项目就在 `_系统/发布副本/…`），
  // 用解析好的 gitRoot，找不到才退回 projectRoot（那会静默降级为 available:false）。
  const root = p.gitRoot || projectRoot(p)
  const run = (args: string[]): string => {
    const require = createRequire(import.meta.url)
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process')
    return String(execFileSync('git', args, {
      cwd: root, timeout: 5000, stdio: 'pipe', windowsHide: true, encoding: 'utf8',
    }))
  }
  try {
    if (run(['rev-parse', '--is-inside-work-tree']).trim().toLowerCase() !== 'true') {
      return { available: false, head: '', branch: '', dirty: [] }
    }
    const head = run(['rev-parse', '--short', 'HEAD']).trim()
    const branch = run(['rev-parse', '--abbrev-ref', 'HEAD']).trim()
    // porcelain 格式：` M path` / `?? path` / `A  path`
    const dirty = run(['status', '--porcelain'])
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => l.slice(2).trim())
      .filter(Boolean)
    return { available: true, head, branch, dirty }
  } catch (e) {
    // 没装 git、不是仓库、仓库损坏 —— 一律安静降级
    return { available: false, head: '', branch: '', dirty: [], error: String(e).slice(0, 200) }
  }
}

/**
 * 记录当前各成果文件的内容哈希，并返回与上次的差异。
 *
 * **首次运行时所有文件都算「新增」** —— 这是对的：确实没有基线可比。
 */
export function snapshot(p: Paths): ChangeDiff {
  const prev = loadState(p)
  const old = prev.files ?? {}
  const cur: Record<string, string> = {}
  const root = projectRoot(p)

  for (const f of listResultFiles(p)) {
    const rel = path.relative(root, f.file).replace(/\\/g, '/')
    cur[rel] = hashFile(f.file)
  }

  const added = Object.keys(cur).filter((k) => !(k in old)).sort()
  const removed = Object.keys(old).filter((k) => !(k in cur)).sort()
  const changed = Object.keys(cur).filter((k) => k in old && old[k] !== cur[k]).sort()

  const mode: ChangeDiff['mode'] = gitAvailable(p) ? 'git' : 'hash'
  saveState(p, { at: new Date().toISOString(), files: cur, mode })

  return {
    mode, added, changed, removed,
    total: Object.keys(cur).length,
    dirty: added.length + changed.length + removed.length,
    since: prev.at,
    git: gitState(p),
  }
}

// ⚠️ 这里原本有个 `changedSince(p)`，**已删**（2026-10-28 审计）。
//
// 它是个坑：注释写「**不更新快照**」、还说「这个只读」，但实现是
//   `const d = snapshot(p)` —— 而 `snapshot()` 末尾会 `saveState()` **写盘**。
// 名字与文档承诺「只读」，行为却有写副作用；谁按文档用它就会**悄悄改掉基线**，
// 之后 `hd_changes` 的比对就全错了（而且很难查，因为基线是静默变的）。
//
// 另外它**0 处调用**，而下面 `peek()` 才是真正的只读版本（实现与注释一致）。
// 所以直接删掉，不留「文档骗人」的 API。

/** gitState 的 3 秒 TTL 缓存（子进程成本高，面板刷版本页时复用）。 */
const GIT_STATE_CACHE = new Map<string, { at: number; value: GitState }>()

/** 只读地取 git 状态（带 3 秒缓存）。 */
export function gitState(p: Paths): GitState {
  const root = p.gitRoot || projectRoot(p)
  const hit = GIT_STATE_CACHE.get(root)
  if (hit && Date.now() - hit.at < 3000) return hit.value
  const value = gitStateRaw(p)
  GIT_STATE_CACHE.set(root, { at: Date.now(), value })
  return value
}

/** 只读地算差异，**不写快照**（面板展示用，不该有副作用）。 */
export function peek(p: Paths): ChangeDiff {
  const prev = loadState(p)
  const old = prev.files ?? {}
  const cur: Record<string, string> = {}
  const root = projectRoot(p)
  for (const f of listResultFiles(p)) {
    const rel = path.relative(root, f.file).replace(/\\/g, '/')
    cur[rel] = hashFile(f.file)
  }
  const added = Object.keys(cur).filter((k) => !(k in old)).sort()
  const removed = Object.keys(old).filter((k) => !(k in cur)).sort()
  const changed = Object.keys(cur).filter((k) => k in old && old[k] !== cur[k]).sort()
  return {
    mode: gitAvailable(p) ? 'git' : 'hash',
    added, changed, removed,
    total: Object.keys(cur).length,
    dirty: added.length + changed.length + removed.length,
    since: prev.at,
    git: gitState(p),
  }
}

/** 状态摘要（诊断与面板用）。 */
export function stats(p: Paths): {
  at: string
  files: number
  mode: string
  gitAvailable: boolean
  statePath: string
} {
  const st = loadState(p)
  return {
    at: st.at,
    files: Object.keys(st.files ?? {}).length,
    mode: st.mode || '未跑过',
    gitAvailable: gitAvailable(p),
    statePath: statePath(p),
  }
}

/** 清空快照（下次会把所有文件当新增）。 */
export function reset(p: Paths): { reset: boolean } {
  const f = statePath(p)
  if (fs.existsSync(f)) fs.rmSync(f, { force: true })
  return { reset: true }
}

// listResultFiles 在 scan.ts 里（它负责扫「汉化成果」目录）
export { listResultFiles }
