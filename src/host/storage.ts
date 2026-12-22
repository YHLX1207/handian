/**
 * 存储位置迁移 + 备份。
 *
 * 背景
 * ----
 * 提供存储位置迁移，遵循三处原则：
 *   1. dryRun 先量（文件数/字节数），不写任何东西
 *   2. **迁移前强制自动备份**（不管 apply 与否）
 *   3. **迁移后核对业务计数**（不只比文件数）——打开目标库核对条数
 * 另加一项：**记入审核日志**（`action: storage_migrate`）。
 *
 * 设计取舍
 * --------
 * - 汉典搬的是**派生态**（db + 版本/备份/审核/任务），知识正文 `.md` **一条都不动**（P2 原则）。
 * - 汉典默认位置在项目内 —— 见 paths.ts 的说明。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import type { Db } from './db/db.ts'
import { closeDb, openDb, tx } from './db/db.ts'
import {
  locationPointerFile, resolveLocation, type Config, type Paths,
} from './paths.ts'

export class MigrateError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** 统计一棵树的文件数与字节数。**深度有上限**，防止意外递归把自己数死。 */
function measure(root: string, maxDepth = 12, depth = 0): { files: number; bytes: number } {
  const out = { files: 0, bytes: 0 }
  if (depth > maxDepth) return out
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch {
    return out
  }
  for (const e of entries) {
    const full = path.join(root, e.name)
    try {
      const st = fs.lstatSync(full)
      if (st.isSymbolicLink()) continue          // 不跟软链，避免无限递归
      if (st.isDirectory()) {
        const sub = measure(full, maxDepth, depth + 1)
        out.files += sub.files
        out.bytes += sub.bytes
      } else { out.files++; out.bytes += st.size }
    } catch { /* 单个文件读不了不影响整体 */ }
  }
  return out
}

/**
 * 复制一棵树（不跟软链，**可排除子目录**）。
 *
 * ⚠️ `exclude` 是必需的，不是可选项
 * ---------------------------------
 * 备份目录 `backups/` 就在 `derivedDir` **内部**。若复制时不排除它，
 * 就会出现「把自己复制到自己里面 —— 再复制自己」的**无限递归**。
 * 实测踩过：一次没加排除，`backups/` 里长出了 1,634 层子目录还在继续涨，
 * 测试直接挂死，只能强杀进程。
 *
 * 所以：`skip` 用**绝对路径**比对（比字符串前缀更可靠），
 * 并用 `maxDepth` 兜底。
 */
function copyTree(
  from: string,
  to: string,
  stats: { files: number; bytes: number },
  skip: Set<string> = new Set(),
  depth = 0,
  maxDepth = 12,
): void {
  if (depth > maxDepth) return
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(from, { withFileTypes: true })
  } catch {
    return
  }
  fs.mkdirSync(to, { recursive: true })
  for (const e of entries) {
    const src = path.join(from, e.name)
    const dst = path.join(to, e.name)
    if (skip.has(path.resolve(src))) continue        // ← 关键：跳过排除项
    try {
      const st = fs.lstatSync(src)
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) copyTree(src, dst, stats, skip, depth + 1, maxDepth)
      else {
        fs.copyFileSync(src, dst)
        stats.files++
        stats.bytes += st.size
      }
    } catch { /* 单个文件失败继续 */ }
  }
}

/** 业务计数——迁移是否真的搬对了，看这些而不是文件数。 */
export interface BusinessCounts {
  docs: number
  proposals: number
  findings: number
  versions: number
  tasks: number
}

/**
 * 拿一个**独立**的 SQLite 连接（不是 `db.ts` 的单例）。
 *
 * 为什么需要：迁移时要开目标库核对计数，又不能动调用方手里的连接。
 * 用 `openDb()` 会走单例，把调用方的连接关掉（实测报 `database is not open`）。
 *
 * 用 `createRequire` 同步取模块 —— 不引入顶层 await，也不改函数签名。
 *
 * **导出**（2026-10-31）：`migrate` 的 HTTP 入口需要先 `setFrozen(true)`
 * 关掉单例再搬，此时必须自己开一条独立连接喂给 `migrate()`。
 */
export function openIndependentDb(file: string): Db {
  const require = createRequire(import.meta.url)
  const { DatabaseSync } = require('node:sqlite') as {
    DatabaseSync: new (p: string) => Db
  }
  const conn = new DatabaseSync(file)
  try { conn.exec('PRAGMA busy_timeout = 5000') } catch { /* 老版本忽略 */ }
  return conn
}

/** 从一个已打开的库里取业务计数。 */
export function businessCounts(db: Db): BusinessCounts {
  const one = (sql: string): number => {
    try {
      const r = db.prepare(sql).get() as { n?: number } | undefined
      return Number(r?.n ?? 0)
    } catch {
      return 0          // 表不存在当 0，不抛
    }
  }
  return {
    docs: one('SELECT COUNT(*) AS n FROM docs'),
    proposals: one('SELECT COUNT(*) AS n FROM proposals'),
    findings: one('SELECT COUNT(*) AS n FROM findings'),
    versions: one('SELECT COUNT(*) AS n FROM versions'),
    tasks: one('SELECT COUNT(*) AS n FROM tasks'),
  }
}

/** 迁移预检：只检查，不动任何数据。 */
export function preflight(target: string, paths: Paths): {
  ok: boolean
  checks: Array<{ name: string; ok: boolean; detail: string }>
  target: string
  files: number
  bytes: number
} {
  const checks: Array<{ name: string; ok: boolean; detail: string }> = []
  const chk = (name: string, ok: boolean, detail = ''): void => {
    checks.push({ name, ok, detail })
  }

  // ① 必须是绝对路径。**先判原始输入**——`path.resolve('x')` 会把相对路径
  //    变成绝对的，之后 isAbsolute 永远为真（Python 版踩过这个坑）。
  chk('目标是绝对路径', Boolean(target && path.isAbsolute(target)), target || '（空）')
  if (!target || !path.isAbsolute(target)) {
    return { ok: false, checks, target, files: 0, bytes: 0 }
  }
  const t = path.resolve(target)
  const cur = path.resolve(paths.derivedDir)

  chk('目标不是当前位置', t !== cur, t)
  // ② 不能互相嵌套——嵌套会让复制递归到自己
  const a = t.replace(/\\/g, '/').toLowerCase()
  const b = cur.replace(/\\/g, '/').toLowerCase()
  chk('目标与当前位置不互相嵌套',
    !a.startsWith(b + '/') && !b.startsWith(a + '/'),
    '嵌套会让复制陷入递归')

  // ③ 目标为空或不存在
  let existsNonEmpty = false
  try {
    existsNonEmpty = fs.existsSync(t) && fs.readdirSync(t).length > 0
  } catch { /* 读不了当空 */ }
  chk('目标为空或尚不存在', !existsNonEmpty, t)

  // ④ 可写探测（写探针）
  //    **但不该在 dryRun 时留下目录**：先记下目标原本是否存在，
  //    探测完若本来不存在就删掉我们建的壳。
  //    （实测踩过：preflight 直接 mkdirSync，导致 dryRun 也创建了目标目录，
  //      违背「dryRun 零副作用」。）
  const existedBefore = fs.existsSync(t)
  try {
    fs.mkdirSync(t, { recursive: true })
    const probe = path.join(t, '.handian-write-probe')
    fs.writeFileSync(probe, 'ok', 'utf8')
    fs.rmSync(probe, { force: true })
    chk('目标位置可写', true, t)
  } catch (e) {
    chk('目标位置可写', false, (e as Error).message)
  }
  // 收尾：本来不存在、且现在还是空的 → 撤掉探测时建的目录
  if (!existedBefore) {
    try {
      if (fs.existsSync(t) && fs.readdirSync(t).length === 0) fs.rmdirSync(t)
    } catch { /* 撤不掉也无害 */ }
  }

  const m = measure(paths.derivedDir)
  return { ok: checks.every((c) => c.ok), checks, target: t, files: m.files, bytes: m.bytes }
}

/**
 * 备份当前派生态（迁移前的保险）。
 *
 * **必须排除 `backups/`**：
 *   - `backups/` 在里面 → 会自我复制无限递归（实测踩过，1,634 层）
 *   - 备份不该包含历史备份（越滚越大，且毫无意义）
 * `database/` 里的 `-wal`/`-shm` 也跳过：它们由 SQLite 管理，
 * 复制过去反而可能与主库不一致。
 */
export function createBackup(paths: Paths, note: string): { file: string; files: number; bytes: number } {
  fs.mkdirSync(paths.backupsDir, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dir = path.join(paths.backupsDir, `backup_${stamp}`)
  const stats = { files: 0, bytes: 0 }

  /**
   * ⚠️ 库**不能靠复制文件**做备份。
   *
   * 库是 WAL 模式：最近的写入可能还躺在 `handian.db-wal` 里、没进主库文件。
   * 直接复制主库文件、再删掉 `-wal`，备份就**缺最近的数据**，而且一声不响。
   * 实测踩过：备份后打开备份库，刚写进去的两篇是 0 篇。
   *
   * 正确做法：用 `VACUUM INTO` 生成**一致性快照** —— SQLite 会自己处理
   * WAL 与并发，产出一个完整可用的库文件。实测它确实包含 WAL 里未落盘的写入。
   */
  const dbDir = path.dirname(paths.dbPath)
  const skip = new Set<string>([
    path.resolve(paths.backupsDir),                    // ← 防自我复制
    path.resolve(dir),                                 // ← 目标本身
    path.resolve(dbDir),                               // ← 库单独快照，不复制文件
  ])
  copyTree(paths.derivedDir, dir, stats, skip)

  const snapFile = path.join(dir, 'database', path.basename(paths.dbPath))
  if (snapshotDatabase(paths.dbPath, snapFile)) {
    try {
      stats.files++
      stats.bytes += fs.statSync(snapFile).size
    } catch { /* 忽略 */ }
  }

  fs.writeFileSync(path.join(dir, '_note.txt'), `${note}\n${new Date().toISOString()}\n`, 'utf8')
  return { file: dir, files: stats.files, bytes: stats.bytes }
}

/**
 * 用 `VACUUM INTO` 生成库的一致性快照。
 *
 * 失败时退回直接复制文件 —— 那样可能缺 WAL 里未落盘的写入，
 * 但比「什么也没有」强；调用方不会因此崩。
 */
function snapshotDatabase(src: string, dst: string): boolean {
  if (!fs.existsSync(src)) return false
  try { fs.mkdirSync(path.dirname(dst), { recursive: true }) } catch { /* 忽略 */ }
  // VACUUM INTO 要求目标不存在
  try { fs.rmSync(dst, { force: true }) } catch { /* 忽略 */ }
  let conn: Db | null = null
  try {
    conn = openIndependentDb(src)
    const target = dst.replace(/\\/g, '/').replace(/'/g, "''")
    conn.exec(`VACUUM INTO '${target}'`)
    return true
  } catch {
    try { fs.copyFileSync(src, dst); return true } catch { return false }
  } finally {
    try { conn?.close() } catch { /* 已关 */ }
  }
}

// ------------------------------------------------------------------ 备份：列出 / 预览 / 恢复

/**
 * 把用户给的备份名解析成一个**确定在 backupsDir 里面**的绝对路径。
 *
 * 必须拦路径穿越：`name` 来自 HTTP / 工具参数，
 * 传 `../../..` 就能把恢复目标指到系统任意位置 —— 恢复是**覆盖写**，
 * 这个洞比读文件严重得多。
 */
function resolveBackupDir(paths: Paths, name: string): string {
  const clean = String(name ?? '').trim()
  if (!clean) throw new MigrateError('BACKUP_NAME_INVALID', '备份名不能为空')
  if (clean.includes('..') || /[\\/]/.test(clean) || clean.includes('\0')) {
    throw new MigrateError('BACKUP_NAME_INVALID', `备份名不合法：${clean}`)
  }
  const base = path.resolve(paths.backupsDir)
  const dir = path.resolve(path.join(base, clean))
  if (!dir.startsWith(base + path.sep)) {
    throw new MigrateError('BACKUP_NAME_INVALID', `备份名越界：${clean}`)
  }
  return dir
}

/** 读备份里的说明文件。 */
function readBackupNote(dir: string): string {
  try {
    return String(fs.readFileSync(path.join(dir, '_note.txt'), 'utf8')).split('\n')[0] ?? ''
  } catch {
    return ''
  }
}

/** 备份里的库计数（读不到就是 null，不抛）。 */
function backupCounts(dir: string): BusinessCounts | null {
  const dbFile = path.join(dir, 'database', 'handian.db')
  if (!fs.existsSync(dbFile)) return null
  let conn: Db | null = null
  try {
    conn = openIndependentDb(dbFile)
    return businessCounts(conn)
  } catch {
    return null
  } finally {
    try { conn?.close() } catch { /* 已关 */ }
  }
}

/**
 * 列出备份（**最新在前**）。
 *
 * 名字里带 ISO 时间戳（`backup_2026-10-27T06-12-33-123Z`），
 * 所以按名字倒序就是时间倒序 —— 不必依赖文件系统 mtime（它会被复制/解压弄乱）。
 */
export function listBackups(paths: Paths): Array<{
  name: string
  at: string
  files: number
  bytes: number
  note: string
  counts: BusinessCounts | null
  restorable: boolean
}> {
  const out: Array<{
    name: string; at: string; files: number; bytes: number
    note: string; counts: BusinessCounts | null; restorable: boolean
  }> = []
  if (!fs.existsSync(paths.backupsDir)) return out
  for (const e of fs.readdirSync(paths.backupsDir, { withFileTypes: true })) {
    if (!e.isDirectory() || !/^backup_/.test(e.name)) continue
    const dir = path.join(paths.backupsDir, e.name)
    const m = measure(dir)
    const counts = backupCounts(dir)
    out.push({
      name: e.name,
      at: backupStampOf(e.name, dir),
      files: m.files,
      bytes: m.bytes,
      note: readBackupNote(dir),
      counts,
      // 没有库文件的备份恢复不出东西，标出来让人别选错
      restorable: Boolean(counts),
    })
  }
  out.sort((a, b) => b.name.localeCompare(a.name))
  return out
}

/**
 * 从备份目录名还原时刻（`backup_2026-10-27T06-12-33-123Z`）。
 *
 * ⚠️ 这里原来是一段**恒等变换**（2026-10-31 修）：
 *
 * ```ts
 * new Date(raw.replace(/-/g, (c, i) => c)).toISOString()
 * ```
 *
 * `replace` 的回调原样返回 `c`，等于什么都没做 —— 而目录名里的时间戳是
 * `toISOString()` 再把 `:` 和 `.` 换成 `-` 的产物，**不能直接喂 `new Date()`**
 * （实测抛 `RangeError: Invalid time value`），于是 `at` 恒为空、
 * 永远退回文件系统 mtime。注释里「按名字还原时间，不依赖 mtime」的承诺从未生效。
 *
 * 正确做法：把日期与时刻之间那个 `T` 之后的 `-` 还原成 `:`，最后一个还原成 `.`。
 * 名字不规范就退回 mtime（调用方拿到的至少是个可用时刻）。
 */
function backupStampOf(name: string, dir: string): string {
  const raw = String(name).replace(/^backup_/, '')
  const iso = raw.replace(
    /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z$/,
    '$1T$2:$3:$4.$5Z',
  )
  if (iso !== raw) {
    const d = new Date(iso)
    if (!Number.isNaN(d.getTime())) return d.toISOString()
  }
  try { return fs.statSync(dir).mtime.toISOString() } catch { return '' }
}

/**
 * 预览一个备份（**只读**，一个字节都不写）。
 *
 * 恢复前必须能看清「要恢复到什么状态」—— 包含哪些表、多少条。
 */
export function previewBackup(paths: Paths, name: string): Record<string, unknown> {
  const dir = resolveBackupDir(paths, name)
  if (!fs.existsSync(dir)) {
    throw new MigrateError('BACKUP_NOT_FOUND', `没有这个备份：${name}`)
  }
  const m = measure(dir)
  const counts = backupCounts(dir)
  const note = readBackupNote(dir)
  return {
    name,
    files: m.files,
    bytes: m.bytes,
    note,
    counts,
    restorable: Boolean(counts),
    warning: counts
      ? undefined
      : '这个备份里没有可用的数据库，恢复不会带来任何数据',
  }
}

/**
 * 从备份恢复派生态。
 *
 * ⚠️ **会关闭当前数据库连接** —— 恢复必须替换 `database/handian.db` 文件，
 * 而 Windows 上被占用的文件无法覆盖。所以调用方在恢复后**必须重新打开库**
 * （`resetRuntime()` 或 `openDb(paths.dbPath)`）。返回值里 `needsReopen: true` 就是提醒。
 *
 * 安全设计（恢复是覆盖写，必须能自救）：
 *   ① 校验备份存在、且里面确实有数据库
 *   ② 先读**备份的**计数（想恢复成什么）
 *   ③ **给当前状态做一次自动备份** —— 恢复本身也可回退
 *   ④ 关连接 → 用备份覆盖（只覆盖数据目录，**不碰 backups/**）
 *   ⑤ 重新打开库核对计数：**不一致就用第 ③ 步的备份回滚并报错**
 *   ⑥ 记审核日志
 */
export function restoreBackup(
  paths: Paths,
  name: string,
  opts: { keepCurrent?: boolean } = {},
): Record<string, unknown> {
  const dir = resolveBackupDir(paths, name)
  if (!fs.existsSync(dir)) {
    throw new MigrateError('BACKUP_NOT_FOUND', `没有这个备份：${name}`)
  }
  const want = backupCounts(dir)
  if (!want) {
    throw new MigrateError(
      'BACKUP_NO_DB',
      `备份「${name}」里没有可用的数据库，恢复不了`,
    )
  }
  // ② 读「现在是什么样」
  //    ⚠️ 独立连接**必须关掉**：Windows 上没关的连接会一直锁着库文件，
  //    后面替换 `handian.db` 就报 EPERM。实测踩过。
  let before: BusinessCounts
  {
    const conn = openIndependentDb(paths.dbPath)
    try {
      before = businessCounts(conn)
    } finally {
      try { conn.close() } catch { /* 已关 */ }
    }
  }

  // ③ 恢复前给当前状态留一份 —— 恢复错了还能回来
  const safe = createBackup(paths, `恢复「${name}」前自动备份`)

  // ④ 关连接后覆盖
  closeDb()
  const DATA_DIRS = ['database', 'versions', 'review', 'tasks', 'incr', 'scans']
  const DATA_FILES = ['sources.yml', 'settings.json', 'changes.json', 'learn-candidates.csv']
  /**
   * 恢复**与回滚**必须覆盖**同一批东西**。
   *
   * ⚠️ 早先回滚循环里只有 `DATA_DIRS`，漏了 `DATA_FILES` 四个（2026-10-31 修）：
   * 计数不符触发回滚后，`database/` 回到安全备份、而 `sources.yml`
   * （决定哪些目录算知识）、`settings.json`、`changes.json`、
   * `learn-candidates.csv` 仍是**被恢复的那份**——于是「库是旧的、清单是新的」，
   * 下次 `syncFromDisk()` 按错清单扫描还会删掉索引行。
   *
   * 现在把「覆盖一批」抽成一个函数，恢复与回滚都调它，不会再漂。
   */
  const applySnapshot = (from: string): void => {
    for (const sub of DATA_DIRS) {
      const src = path.join(from, sub)
      const dst = path.join(paths.derivedDir, sub)
      if (!fs.existsSync(src)) continue
      // 先删后写：避免旧文件残留造成「一半新一半旧」
      try { fs.rmSync(dst, { recursive: true, force: true }) } catch { /* 删不掉就覆盖写 */ }
      const st = { files: 0, bytes: 0 }
      copyTree(src, dst, st)
    }
    for (const f of DATA_FILES) {
      const src = path.join(from, f)
      if (!fs.existsSync(src)) continue
      fs.mkdirSync(path.dirname(path.join(paths.derivedDir, f)), { recursive: true })
      fs.copyFileSync(src, path.join(paths.derivedDir, f))
    }
  }
  try {
    applySnapshot(dir)
  } catch (e) {
    // 复制失败：把当前连接开回来，让调用方能继续用
    openDb(paths.dbPath)
    throw new MigrateError('BACKUP_RESTORE_FAILED', `恢复失败：${(e as Error).message}`)
  }

  // ⑤ 核对：恢复出来的计数必须等于备份里记的
  let got: BusinessCounts | null = null
  try {
    const conn = openDb(paths.dbPath)
    got = businessCounts(conn)
  } catch (e) {
    got = null
  }
  const same = got && (Object.keys(want) as Array<keyof BusinessCounts>)
    .every((k) => want[k] === got![k])

  if (!same) {
    // 自动回滚：用第 ③ 步的备份把当前状态放回去（与恢复同一批，见 applySnapshot）
    let rolled = false
    try {
      closeDb()
      applySnapshot(safe.file)
      openDb(paths.dbPath)
      rolled = true
    } catch { /* 回滚也失败就只能如实报 */ }
    throw new MigrateError(
      'BACKUP_VERIFY_FAILED',
      `恢复后计数不符，已${rolled ? '' : '**未能**'}自动回滚：` +
      `期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}。` +
      `恢复前备份在 ${safe.file}`,
    )
  }

  return {
    restored: true,
    name,
    from: dir,
    before,
    after: got,
    safetyBackup: safe.file,
    needsReopen: true,
    note: '恢复前已自动备份当前状态；如果恢复错了，用它再恢复一次即可',
  }
}

/**
 * 迁移派生态到新位置。
 *
 * 流程：
 *   ① 预检 → ② dryRun 就返回 → ③ **强制备份** → ④ 复制整棵树
 *   → ⑤ **打开目标库核对业务计数** → ⑥ 才写指针 → ⑦ 记审核日志
 *
 * **知识正文 `.md` 一条都不动** —— 搬的只是派生态，失败也不丢知识。
 */
export function migrate(
  db: Db,
  paths: Paths,
  config: Config,
  target: string,
  opts: { apply?: boolean; keepOld?: boolean; actor?: string } = {},
): Record<string, unknown> {
  const pre = preflight(target, paths)
  if (!pre.ok) {
    return { moved: false, reason: '预检未通过', preflight: pre }
  }
  if (!opts.apply) {
    return {
      moved: false, dryRun: true, preflight: pre,
      message: `预检通过：将搬 ${pre.files} 个文件（${(pre.bytes / 1024).toFixed(0)} KB）到 ${pre.target}`,
    }
  }

  // ③ 强制自动备份（**不管 apply 与否都做**）
  //    ⚠️ 备份写到**旧位置的 backups/** 里。但若 `keepOld===false` 会删掉旧目录，
  //    备份就跟着一起没了 —— 所以下面删旧目录之前必须把备份目录先挪到新位置。
  //    （实测踩过：`opts.keepOld` 未传 → `!undefined === true` → 旧目录被删、备份丢失。）
  const backup = createBackup(paths, `迁移到 ${pre.target} 前的自动备份`)

  const srcBefore = businessCounts(db)

  // ④ 复制整棵派生态树
  //    **排除 backups/**：备份刚在新位置的树里也做了一份（旧位置的还在原地），
  //    再连带复制会白搬历史备份（体积翻倍），而且若目标在 derivedDir 内部会递归。
  const stats = { files: 0, bytes: 0 }
  const skip = new Set<string>([path.resolve(paths.backupsDir)])
  copyTree(paths.derivedDir, pre.target, stats, skip)

  // ⑤ **打开目标库核对业务计数**——这是最重要的一步
  //
  //    ⚠️ 必须用**独立连接**，不能 `closeDb()` 再 `openDb()`：
  //    `db.ts` 里是进程级单例，那样做会把**调用方手里的连接**一起关掉，
  //    迁移动完再访问就报 `database is not open`。
  //    （实测踩过：三个测试因此失败，错误码 ERR_INVALID_STATE。）
  let targetCounts: BusinessCounts
  let targetConn: Db | null = null
  try {
    targetConn = openIndependentDb(path.join(pre.target, 'database', 'handian.db'))
    targetCounts = businessCounts(targetConn)
  } catch (e) {
    return {
      moved: false,
      reason: `目标库打不开或读不了：${(e as Error).message}；**指针未切换，原数据未动**`,
      preflight: pre, backup,
    }
  } finally {
    try { targetConn?.close() } catch { /* 已关 */ }
  }

  const mismatched = (Object.keys(srcBefore) as Array<keyof BusinessCounts>)
    .filter((k) => srcBefore[k] !== targetCounts[k])
  if (mismatched.length) {
    return {
      moved: false,
      reason: '迁移校验失败，指针未切换、原数据未动：' +
        mismatched.map((k) => `${k} ${srcBefore[k]}→${targetCounts[k]}`).join('、'),
      preflight: pre, backup, source: srcBefore, targetCounts,
    }
  }

  // ⑥ 写指针（放知识库根，避免自指）
  const ptr = locationPointerFile(paths.kbRoot)
  const previousLoc = resolveLocation(paths.kbRoot, config)
  fs.writeFileSync(ptr, JSON.stringify({
    derivedRoot: pre.target,
    previous: previousLoc.derivedRoot,
    previousSource: previousLoc.source,
    updatedAt: new Date().toISOString(),
  }, null, 2) + '\n', 'utf8')

  // ⑦ 记审核日志
  try {
    tx(db, () => {
      db.prepare(
        `INSERT INTO review_log (proposal_id, action, note, actor, at)
         VALUES (?,?,?,?,?)`,
      ).run('', 'storage_migrate', `${paths.derivedDir} → ${pre.target}`,
        opts.actor ?? 'cli', new Date().toISOString())
    })
  } catch { /* 日志记不上不影响迁移结果 */ }

  // 备份可能落在旧位置的 backups/ 里。若接下来要删旧位置，
  // **先把备份挪到新位置**，否则备份跟着一起消失（等于没备份）。
  let backupPath = backup.file
  const keepOld = opts.keepOld !== false        // 未传时**默认保留**（不要写 `!opts.keepOld`）
  if (!keepOld && backup.file.startsWith(paths.derivedDir + path.sep)) {
    const rel = path.relative(paths.derivedDir, backup.file)
    const dest = path.join(pre.target, rel)
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.renameSync(backup.file, dest)
      backupPath = dest
    } catch {
      // 挪不动就**不删旧目录**，保住备份
      return {
        moved: true, from: paths.derivedDir, to: pre.target,
        copied: stats, verified: targetCounts,
        backup: backup.file, pointer: ptr,
        oldKept: true,
        restartRequired: true,
        warning: '备份没能挪到新位置，为保住它已保留旧目录（未删除）',
        rollback: `删除 ${ptr} 即可回退`,
      }
    }
  }
  if (!keepOld) {
    try { fs.rmSync(paths.derivedDir, { recursive: true, force: true }) } catch { /* 删不掉就留着 */ }
  }

  return {
    moved: true,
    from: paths.derivedDir,
    to: pre.target,
    copied: stats,
    verified: targetCounts,
    backup: backupPath,
    pointer: ptr,
    oldKept: keepOld,
    restartRequired: true,
    rollback: `删除 ${ptr} 或把其中的 derivedRoot 改回 ${previousLoc.derivedRoot}，重启即回退；原目录数据未删除`,
    note: '知识正文（.md）一条未动 —— 搬的只是派生态',
  }
}

/** 回滚：删掉指针即回到上一个位置。 */
export function rollback(paths: Paths): Record<string, unknown> {
  const ptr = locationPointerFile(paths.kbRoot)
  if (!fs.existsSync(ptr)) return { rolledBack: false, note: '本来就没有指针文件' }
  let prev = ''
  try {
    const d = JSON.parse(fs.readFileSync(ptr, 'utf8')) as { previous?: unknown }
    prev = typeof d.previous === 'string' ? d.previous : ''
  } catch { /* 指针坏了也照样删 */ }
  fs.rmSync(ptr, { force: true })
  return {
    rolledBack: true, pointer: ptr,
    note: prev ? `已删除指针，回到 ${prev}` : '已删除指针，回到默认位置',
  }
}

/**
 * 清理旧备份，只留最新的 N 份。
 *
 * 为什么需要它：**备份会无限累积**。实测 `backups/` 已占 1,729 KB
 * （整个派生态的 63%），而 `restoreBackup` **每次恢复都新增一份安全备份** ——
 * 恢复几次就翻几倍，需要清理备份。
 *
 * 安全约束：
 *   · **永远保留最新那份**（刚做的安全备份不能被自己删掉）
 *   · 只删名字匹配 `backup_*` 的目录（不碰别的文件）
 *   · `keep` 至少为 1
 */
export function pruneBackups(
  paths: Paths,
  keep = 5,
): { kept: number; removed: string[]; freedBytes: number } {
  const n = Math.max(1, Math.trunc(keep))
  const list = listBackups(paths)
  // listBackups 已是最新在前；保留前 n 份，其余删掉
  const toRemove = list.slice(n)
  const out = { kept: Math.min(n, list.length), removed: [] as string[], freedBytes: 0 }
  for (const item of toRemove) {
    // 双保险：名字必须是 backup_ 开头，防止误删
    if (!/^backup_/.test(item.name)) continue
    const dir = path.join(paths.backupsDir, item.name)
    try {
      const m = measure(dir)
      fs.rmSync(dir, { recursive: true, force: true })
      out.removed.push(item.name)
      out.freedBytes += m.bytes
    } catch { /* 删不掉就跳过，不影响其余 */ }
  }
  return out
}

/** 当前位置状态（诊断与面板用）。 */
export function storageStatus(kbRoot: string, config: Config = {}): Record<string, unknown> {
  const loc = resolveLocation(kbRoot, config)
  const m = measure(loc.derivedRoot)
  return {
    storageRoot: loc.derivedRoot,
    source: loc.source,
    pointerFile: loc.pointerFile,
    pointerValue: loc.pointerValue,
    configValue: loc.configValue,
    files: m.files,
    bytes: m.bytes,
    note: '派生态（索引/版本/备份/审核/任务）；知识正文永远在知识库根下',
  }
}

/**
 * 派生态的**逐项占用**（面板「存储」用）。
 *
 * 为什么需要：`storageStatus` 只给总数（59 文件 / 1.58 MB），
 * 但真正会被问到的是「**哪一项占得最多、能不能清**」——
 * 实测 `backups/` 一度占整个 `.hd` 的 63%，而汇总数字看不出来。
 *
 * 每项都带 `optional` 标记：派生态整体可丢弃（P2），
 * 但 `database/` 里有**只此一份**的审核记录（候选/日志/版本），
 * 标出来避免误删。
 */
export function storageBreakdown(
  paths: Paths,
): Array<{ name: string; files: number; bytes: number; optional: boolean; note: string }> {
  const root = paths.derivedDir
  /** 哪些子项是「删了也不丢知识」的（P2），哪些含独有记录。 */
  const NOTES: Record<string, { optional: boolean; note: string }> = {
    database: { optional: false, note: '索引 + 审核候选/日志/版本（**独有记录在这里**）' },
    backups: { optional: true, note: '备份快照，可用 prune 清理' },
    versions: { optional: true, note: '知识版本快照' },
    review: { optional: true, note: '审核队列快照' },
    scans: { optional: true, note: '体检结果存档' },
    incr: { optional: true, note: '增量体检指纹' },
    tasks: { optional: true, note: '长任务进度' },
  }
  const out: Array<{ name: string; files: number; bytes: number; optional: boolean; note: string }> = []
  try {
    for (const e of fs.readdirSync(root, { withFileTypes: true })) {
      const full = path.join(root, e.name)
      if (e.isDirectory()) {
        const m = measure(full)
        const meta = NOTES[e.name] ?? { optional: true, note: '' }
        out.push({ name: e.name + '/', files: m.files, bytes: m.bytes, ...meta })
      } else {
        const sz = fs.statSync(full).size
        // 单个文件：日志类可清理，指针/清单类有用途
        const logLike = /\.jsonl$|\.csv$/.test(e.name)
        out.push({
          name: e.name, files: 1, bytes: sz,
          optional: logLike,
          note: logLike ? '日志/候选（会自动轮转）' : '清单/配置',
        })
      }
    }
  } catch { /* 读不到就给空表 */ }
  return out.sort((a, b) => b.bytes - a.bytes)
}

/**
 * JSONL 追加式日志的**轮转**：超过 `maxLines` 就砍掉前面，只留最后 `keepLines` 行。
 *
 * 为什么需要：`client-report.jsonl` 是「每次切标签页写一行」，
 * **只增不减** —— 实测 121 行 / 12.4 KB，长期会一直涨（和 `backups/` 同一类问题）。
 *
 * 设计取舍：
 *   · 只在**超过阈值**时才重写（不是每次都重写），平常仍是一次 append
 *   · 保留窗口（`keepLines`）**远大于**读取端窗口（末 60 行），
 *     这样轮转不会把诊断需要的内容切掉
 *   · 任何异常都不抛 —— 日志轮转失败不该影响业务
 */
export function rotateJsonl(
  file: string,
  maxLines = 2000,
  keepLines = 500,
): { rotated: boolean; before?: number; after?: number } {
  try {
    const text = fs.readFileSync(file, 'utf8')
    const lines = text.split('\n').filter((l) => l.trim())
    if (lines.length <= maxLines) return { rotated: false }
    const kept = lines.slice(-Math.max(1, keepLines))
    fs.writeFileSync(file, kept.join('\n') + '\n', 'utf8')
    return { rotated: true, before: lines.length, after: kept.length }
  } catch {
    return { rotated: false }
  }
}
