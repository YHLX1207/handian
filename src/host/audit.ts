/**
 * audit —— 译文审查（基于真实工作流）。
 *
 * 实际数据：待审查/新译 里是待审查的译文文件（全部已译），已上传 是上一版（若同名），
 * 待上传 为空。所以审查的核心不是「英文变了没」（英文没变），而是：
 *   1. 这个文件整体能不能过 check.py（error / warn / 规则命中）
 *   2. 逐条看译文：哪些是 check.py 命中项、空译、与英文相同（型号保留？）、无中文
 *   3. 有问题就改（写回待审查文件），再复检
 *   4. 通过 → 移到 待上传
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import type { Paths } from './paths.ts'
import { projectRoot } from './paths.ts'
import { findCheckScript } from './automode.ts'

export interface CheckHit { key: string; en?: string; zh?: string; msg?: string }
export interface CheckResult {
  ok: boolean | null
  detail: string
  summary: { error: number; warn: number; info: number }
  results: Array<{ id: string; name?: string; level?: string; hits: CheckHit[] }>
}
export interface AuditEntry {
  key: string
  domain: string
  en: string
  zh: string
  flags: string[]
  issues: Array<{ rule: string; level: string; msg: string }>
  /** 对比基准里的同一 key（用于「仅对比差异项」与并排看变化） */
  baseEn?: string
  baseZh?: string
}
export interface AuditFileInfo {
  file: string
  name: string
  lane: string
  size: number
  at: string
  entries: number
  filled: number
  empty: number
  check: CheckResult | null
  hasUploaded: boolean
  /** 对比基准（已上传 > 待上传 > 待处理/新译|回流 同名文件；没有则 null） */
  baseline?: string | null
}

/**
 * check.py 结果缓存：审查页列表会把待审查里每个文件都跑一遍 check.py，
 * 单文件 ~120ms；同一文件（mtime/size 不变、规则与术语不变）重复打开/刷新不该重复跑。
 */
const CHECK_CACHE = new Map<string, { key: string; value: CheckResult }>()

function checkCacheKey(p: Paths, file: string, script: string): string {
  const stat = (f: string): string => { try { const s = fs.statSync(f); return `${s.mtimeMs}:${s.size}` } catch { return '-' } }
  return [
    file, stat(file), script, stat(script),
    stat(path.join(p.kbRoot, '10_规范', 'rules.json')),
    stat(path.join(p.kbRoot, '20_术语库', 'terms.csv')),
    stat(path.join(p.kbRoot, '20_术语库', 'terms_manual.csv')),
  ].join('|')
}

/** 跑 check.py 并解析 JSON 结果（summary + 规则命中）。 */
export function runCheckJson(p: Paths, file: string): CheckResult {
  const script = findCheckScript(p)
  if (!script) return { ok: null, detail: '找不到 check.py', summary: { error: 0, warn: 0, info: 0 }, results: [] }
  const cacheKey = checkCacheKey(p, file, script)
  const cached = CHECK_CACHE.get(file)
  if (cached && cached.key === cacheKey) return cached.value
  const exes = ['python', 'python3', 'py']
  for (const exe of exes) {
    try {
      const out = execFileSync(exe, [script, file, '--json'], {
        cwd: path.dirname(script), timeout: 120_000, encoding: 'utf8', windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      })
      const res = parseCheck(out)
      CHECK_CACHE.set(file, { key: cacheKey, value: res })
      return res
    } catch (e) {
      const err = e as { stdout?: string; status?: number; message?: string }
      if (err.stdout) {
        try { return parseCheck(String(err.stdout)) } catch { /* fallthrough */ }
      }
      if (/ENOENT|not found|不是内部或外部命令/i.test(String(err.message ?? ''))) continue
      return { ok: null, detail: `check.py 执行失败：${String(err.message ?? '').slice(0, 160)}`, summary: { error: 0, warn: 0, info: 0 }, results: [] }
    }
  }
  return { ok: null, detail: '找不到可用的 python 解释器', summary: { error: 0, warn: 0, info: 0 }, results: [] }
}

function parseCheck(text: string): CheckResult {
  const data = JSON.parse(text) as { summary?: { error?: number; warn?: number; info?: number }; results?: Array<{ id: string; name?: string; level?: string; hits?: CheckHit[] }> }
  const s = data.summary ?? {}
  const summary = { error: Number(s.error ?? 0), warn: Number(s.warn ?? 0), info: Number(s.info ?? 0) }
  const results = (data.results ?? []).map((r) => ({ id: String(r.id), name: r.name, level: r.level, hits: r.hits ?? [] }))
  return {
    ok: summary.error === 0,
    detail: summary.error === 0 ? `通过（error 0 / warn ${summary.warn}）` : `check.py 报 ${summary.error} 个 error`,
    summary, results,
  }
}

/** 读取一个译文 JSON 的全部叶子（按在文件中的嵌套顺序）。 */
export function readLeaves(file: string): {
  data: Record<string, unknown>
  leaves: Array<{ key: string; domain: string; mod: string; en: string; zh: string }>
} {
  let data: Record<string, unknown> = {}
  try { data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch { data = {} }
  const leaves: Array<{ key: string; domain: string; mod: string; en: string; zh: string }> = []
  const walk = (o: unknown, mod: string, domain: string): void => {
    if (!o || typeof o !== 'object') return
    const rec = o as Record<string, unknown>
    if (typeof rec.OriginalText === 'string') {
      leaves.push({ key: '', domain, mod, en: rec.OriginalText, zh: typeof rec['Translated_zh-CN'] === 'string' ? (rec['Translated_zh-CN'] as string) : '' })
      return
    }
    for (const [k, v] of Object.entries(rec)) {
      if (v && typeof v === 'object') walk(v, mod || k, mod ? (domain || k) : '')
    }
  }
  for (const [modName, modVal] of Object.entries(data)) {
    if (!modVal || typeof modVal !== 'object') continue
    for (const [domainName, domVal] of Object.entries(modVal as Record<string, unknown>)) {
      if (!domVal || typeof domVal !== 'object') continue
      for (const [key, leaf] of Object.entries(domVal as Record<string, unknown>)) {
        const o = (leaf ?? {}) as Record<string, unknown>
        if (typeof o.OriginalText !== 'string') continue
        leaves.push({
          key, domain: domainName, mod: modName,
          en: o.OriginalText,
          zh: typeof o['Translated_zh-CN'] === 'string' ? (o['Translated_zh-CN'] as string) : '',
        })
      }
    }
  }
  return { data, leaves }
}

const hasCJK = (s: string): boolean => /[\u4e00-\u9fff]/.test(s)

/** 审计一个待审查文件：条目 + 标记（check 命中 / 空译 / 与英文相同 / 无中文 / 与已上传不同）。 */
export function auditFile(p: Paths, rel: string): { ok: boolean; file: AuditFileInfo; entries: AuditEntry[]; check: CheckResult } | { ok: false; error: string } {
  const root = projectRoot(p)
  const relNorm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!/^待审查\/(新译|回流)\/[^/]+\.json$/.test(relNorm)) return { ok: false, error: '只接受 待审查/新译 或 待审查/回流 下的 JSON 文件' }
  const abs = path.join(root, relNorm)
  if (!fs.existsSync(abs)) return { ok: false, error: '文件不存在：' + relNorm }
  const { leaves } = readLeaves(abs)
  const check = runCheckJson(p, abs)
  const hitByKey = new Map<string, Array<{ rule: string; level: string; msg: string }>>()
  for (const r of check.results) {
    for (const h of r.hits || []) {
      if (!h.key) continue
      const arr = hitByKey.get(h.key) ?? []
      arr.push({ rule: r.id, level: String(r.level ?? ''), msg: String(h.msg ?? '') })
      hitByKey.set(h.key, arr)
    }
  }
  // 对比基准：优先已上传（上一版），其次待上传、待处理（原文）。用于「与已上传不同」和「仅对比差异项」。
  const name = path.basename(abs)
  const up = path.join(root, '已上传', name)
  const hasUploaded = fs.existsSync(up)
  let baselineLane: string | null = null
  let basePath = up
  if (hasUploaded) baselineLane = '已上传'
  else {
    for (const lane of ['待上传', '待处理/新译', '待处理/回流']) {
      const cand = path.join(root, lane, name)
      if (fs.existsSync(cand)) { basePath = cand; baselineLane = lane; break }
    }
  }
  const baseMap = new Map<string, { en: string; zh: string }>()
  if (baselineLane) {
    for (const l of readLeaves(basePath).leaves) baseMap.set(l.key, { en: l.en, zh: l.zh })
  }
  const entries: AuditEntry[] = leaves.map((l) => {
    const flags: string[] = []
    const issues = hitByKey.get(l.key) ?? []
    if (issues.some((x) => x.level === 'error')) flags.push('error')
    if (issues.some((x) => x.level === 'warn')) flags.push('warn')
    if (!l.zh.trim()) flags.push('empty')
    if (l.zh.trim() && l.en.trim() && l.zh.trim() === l.en.trim()) flags.push('sameEn')
    if (l.zh.trim() && !hasCJK(l.zh)) flags.push('noCJK')
    if (hasUploaded) {
      const u = baseMap.get(l.key)
      if (u && (u.zh !== l.zh || u.en !== l.en)) flags.push('diffUploaded')
    }
    const b = baseMap.get(l.key)
    let baseEn: string | undefined
    let baseZh: string | undefined
    if (baselineLane) {
      baseEn = b ? b.en : undefined
      baseZh = b ? b.zh : undefined
      // 「仅对比差异项」：新增 key 或英文/译文与基准不同
      if (!b || b.en !== l.en || b.zh !== l.zh) flags.push('diffBase')
    }
    return { key: l.key, domain: l.domain, en: l.en, zh: l.zh, flags, issues, baseEn, baseZh }
  })
  const filled = entries.filter((e) => e.zh.trim()).length
  const stat = fs.statSync(abs)
  return {
    ok: true,
    check,
    entries,
    file: {
      file: relNorm, name, lane: relNorm.startsWith('待审查/新译') ? '待审查/新译' : '待审查/回流',
      size: stat.size, at: stat.mtime.toISOString(), entries: entries.length, filled,
      empty: entries.length - filled, check, hasUploaded, baseline: baselineLane,
    },
  }
}

/** 列出待审查文件（轻量：只读条目数 + 已译数 + check 摘要）。 */
export function listAuditFiles(p: Paths): AuditFileInfo[] {
  const root = projectRoot(p)
  const out: AuditFileInfo[] = []
  for (const lane of ['待审查/新译', '待审查/回流']) {
    const dir = path.join(root, lane)
    if (!fs.existsSync(dir)) continue
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const abs = path.join(dir, name)
      const { leaves } = readLeaves(abs)
      const filled = leaves.filter((l) => l.zh.trim()).length
      let check: CheckResult | null = null
      try { check = runCheckJson(p, abs) } catch { check = null }
      const st = fs.statSync(abs)
      let baseline: string | null = null
      for (const bl of ['已上传', '待上传', '待处理/新译', '待处理/回流']) {
        if (fs.existsSync(path.join(root, bl, name))) { baseline = bl; break }
      }
      out.push({
        file: `${lane}/${name}`, name, lane, size: st.size, at: st.mtime.toISOString(),
        entries: leaves.length, filled, empty: leaves.length - filled,
        check, hasUploaded: fs.existsSync(path.join(root, '已上传', name)), baseline,
      })
    }
  }
  return out
}

/** 把 edits（key → 新译文）写回文件（in place）。返回实际改了几条。 */
export function applyEditsToFile(abs: string, edits: Record<string, unknown>): number {
  const raw = fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '')
  const data = JSON.parse(raw) as Record<string, Record<string, Record<string, Record<string, unknown>>>>
  let applied = 0
  for (const [key, v] of Object.entries(edits)) {
    if (typeof v !== 'string') continue
    for (const modVal of Object.values(data)) {
      if (!modVal || typeof modVal !== 'object') continue
      for (const domVal of Object.values(modVal)) {
        if (!domVal || typeof domVal !== 'object') continue
        const leaf = domVal[key]
        if (leaf && typeof leaf === 'object' && typeof (leaf as Record<string, unknown>).OriginalText === 'string') {
          if ((leaf as Record<string, unknown>)['Translated_zh-CN'] !== v) {
            (leaf as Record<string, unknown>)['Translated_zh-CN'] = v
            applied++
          }
        }
      }
    }
  }
  if (applied > 0) fs.writeFileSync(abs, JSON.stringify(data, null, 2) + '\n', 'utf8')
  return applied
}

/** 保存修改并复检。 */
export function saveAuditFile(p: Paths, rel: string, edits: Record<string, unknown>): { ok: boolean; error?: string; applied?: number; check?: CheckResult } {
  const root = projectRoot(p)
  const relNorm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!/^待审查\/(新译|回流)\/[^/]+\.json$/.test(relNorm)) return { ok: false, error: '只接受 待审查/新译 或 待审查/回流 下的 JSON 文件' }
  const abs = path.join(root, relNorm)
  if (!fs.existsSync(abs)) return { ok: false, error: '文件不存在：' + relNorm }
  try {
    const applied = applyEditsToFile(abs, edits || {})
    return { ok: true, applied, check: runCheckJson(p, abs) }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** 审查通过：保存修改 → check.py 门禁 → 移到 待上传。 */
export function passAuditFile(p: Paths, rel: string, edits: Record<string, unknown>): {
  ok: boolean; error?: string; code?: string; applied?: number; check?: CheckResult; promoted?: boolean; already?: boolean; from?: string; to?: string
} {
  const root = projectRoot(p)
  const relNorm = rel.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!/^待审查\/(新译|回流)\/[^/]+\.json$/.test(relNorm)) return { ok: false, error: '只接受 待审查/新译 或 待审查/回流 下的 JSON 文件' }
  const abs = path.join(root, relNorm)
  if (!fs.existsSync(abs)) return { ok: false, error: '文件不存在：' + relNorm }
  let applied = 0
  try {
    if (edits && Object.keys(edits).length) applied = applyEditsToFile(abs, edits)
  } catch (e) {
    return { ok: false, error: (e as Error).message, code: 'SAVE_FAILED' }
  }
  const check = runCheckJson(p, abs)
  if (check.ok !== true) {
    return { ok: false, error: '审查未通过：' + check.detail + '，未移动', code: 'CHECK_FAILED', applied, check, from: relNorm }
  }
  const name = path.basename(abs)
  const dstDir = path.join(root, '待上传')
  fs.mkdirSync(dstDir, { recursive: true })
  const dst = path.join(dstDir, name)
  try {
    if (fs.existsSync(dst)) {
      const a = fs.readFileSync(abs); const b = fs.readFileSync(dst)
      if (a.equals(b)) { fs.unlinkSync(abs); return { ok: true, promoted: false, already: true, applied, check, from: relNorm, to: '待上传/' + name } }
      return { ok: false, error: '待上传已有同名但内容不同的文件，未覆盖', code: 'TARGET_EXISTS', applied, check, from: relNorm, to: '待上传/' + name }
    }
    fs.renameSync(abs, dst)
    return { ok: true, promoted: true, applied, check, from: relNorm, to: '待上传/' + name }
  } catch (e) {
    return { ok: false, error: (e as Error).message, code: 'PROMOTE_FAILED', applied, check }
  }
}
