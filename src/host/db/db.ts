/**
 * 数据库连接与迁移。
 *
 * 关键约束：**派生数据可丢弃**。库文件在 `.hd/` 下，删掉后由 `.md` 重建。
 * 所以迁移策略可以简单：schema 版本不符就重建索引表（正文永远在 .md 里）。
 */
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from './schema.ts'

export type Db = DatabaseSync

let _db: Db | null = null
let _dbPath = ''

/** 打开（或复用）数据库连接。 */
export function openDb(dbPath: string): Db {
  if (_db && _dbPath === dbPath) return _db
  if (_db) {
    try { _db.close() } catch { /* 已关闭 */ }
    _db = null
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new DatabaseSync(dbPath)
  // 并发与一致性设置
  //   busy_timeout：别的连接正持锁时**等 5 秒**再报错，而不是立刻失败。
  //     面板轮询与工具调用可能同时写，没有它会偶发「database is locked」。
  //   WAL 与 foreign_keys 在 schema 里设（那里已有 PRAGMA）。
  try { db.exec('PRAGMA busy_timeout = 5000') } catch { /* 老版本不支持就算了 */ }
  migrate(db)
  _db = db
  _dbPath = dbPath
  return db
}

/** 关闭当前连接（测试与插件卸载时用）。 */
export function closeDb(): void {
  if (_db) {
    try { _db.close() } catch { /* 忽略 */ }
    _db = null
    _dbPath = ''
  }
}

/**
 * 建表与迁移。
 *
 * 版本不符时**不删数据**——只补建缺失的表/列，并把版本号更新。
 * 因为派生态可以随时丢弃，没必要写复杂的降级迁移；
 * 真正要保护的是 `.md`，它不在这个库里。
 */
function migrate(db: Db): void {
  for (const sql of SCHEMA_STATEMENTS) {
    db.exec(sql)
  }
  // v1 → v2：`body_index` 改名 `body_text`（正文双存，读走 SQLite）。
  //   `CREATE TABLE IF NOT EXISTS` 不会给已存在的表补列，所以要显式迁移。
  //   旧库里 body_index 本来就在存正文，改名即可，不丢数据。
  renameColumnIfNeeded(db, 'docs', 'body_index', 'body_text')
  addColumnIfMissing(db, 'docs', 'body_text', "body_text TEXT NOT NULL DEFAULT ''")
  // v4（2026-12-23）：汉典自带的 LLM 已整体移除。
  //   清掉旧记账表与配套设置 —— 它们不再有任何读写方，留着只会让诊断误以为还有 LLM。
  try { db.exec('DROP TABLE IF EXISTS llm_calls') } catch { /* 老库有锁也先跳过 */ }
  // v5：任务系统已删除（无生产者），清掉遗留表。
  try { db.exec('DROP TABLE IF EXISTS tasks') } catch { /* 同上 */ }
  try { db.exec("DELETE FROM settings WHERE key LIKE 'distill%'") } catch { /* 同上 */ }
  // v6（2026-12-31）：多知识库与反馈功能已移除，清掉遗留表。
  try { db.exec('DROP TABLE IF EXISTS kbs') } catch { /* 同上 */ }
  try { db.exec('DROP TABLE IF EXISTS feedback') } catch { /* 同上 */ }
  // 已移除功能留下的设置项（自动批准 / 旧界面计数等）；当前 SCHEMA 不再有它们。
  try {
    db.exec(`DELETE FROM settings WHERE key IN (
      'autoApprove', 'autoApproveMaxDiffLines', 'autoApproveKinds',
      'injectMaxTitles', 'bulkApproveLimit', 'reviewerName', 'scanDetailLimit'
    )`)
  } catch { /* 同上 */ }

  const row = db.prepare(`SELECT value FROM meta WHERE key = 'schema_version'`).get() as
    | { value?: string }
    | undefined
  const current = row?.value ? Number(row.value) : 0
  if (current !== SCHEMA_VERSION) {
    db.prepare(
      `INSERT INTO meta (key, value) VALUES ('schema_version', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    ).run(String(SCHEMA_VERSION))
  }
}

/** 表里有没有这一列。 */
function hasColumn(db: Db, table: string, column: string): boolean {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>
    return cols.some((c) => c.name === column)
  } catch {
    return false
  }
}

function addColumnIfMissing(db: Db, table: string, column: string, ddl: string): void {
  if (hasColumn(db, table, column)) return
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`) } catch { /* 加不上就算了 */ }
}

function renameColumnIfNeeded(db: Db, table: string, from: string, to: string): void {
  if (!hasColumn(db, table, from) || hasColumn(db, table, to)) return
  try { db.exec(`ALTER TABLE ${table} RENAME COLUMN ${from} TO ${to}`) } catch { /* 版本太老就算了 */ }
}

/** 在一个事务里执行；抛错自动回滚。 */
export function tx<T>(db: Db, fn: () => T): T {
  // **BEGIN IMMEDIATE** 而不是裸 BEGIN：
  // 裸 BEGIN 是 deferred——先拿读锁，等第一次写时才升写锁；
  // 那一刻若别人也持有锁，SQLite 会直接报 "database is locked" 而**不能等**。
  // BEGIN IMMEDIATE 一开始就要写锁，配合 busy_timeout 就能老老实实排队。
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    try { db.exec('ROLLBACK') } catch { /* 已回滚 */ }
    throw e
  }
}

/** 读一个设置值。 */
export function getSetting(db: Db, key: string, fallback: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value?: string }
    | undefined
  return row?.value ?? fallback
}

/** 写一个设置值。 */
export function setSetting(db: Db, key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value)
}

/** 全部设置（合并默认值）。 */
export function allSettings(
  db: Db,
  defaults: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = { ...defaults }
  for (const row of db.prepare('SELECT key, value FROM settings').all() as Array<{
    key: string
    value: string
  }>) {
    out[row.key] = row.value
  }
  return out
}
