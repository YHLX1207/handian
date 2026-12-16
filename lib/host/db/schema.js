/**
 * SQLite schema（v1）。
 *
 * 设计取舍
 * --------
 * - **正文仍在 `.md`**，SQLite 存元数据、索引、审核、版本、任务。
 *   这样「删掉 .hd/ 不影响知识」这条原则继续成立（P2）。
 * - **检索不用 FTS5**。实测：FTS5 的 unicode61 把中文整段当一个 token，
 *   `MATCH '装填'` 查不到「装填与打包」；trigram 又不索引 2 字词。
 *   而中文里 2 字词占绝大多数 —— 用 FTS5 等于重蹈 KnowHub 的覆辙。
 *   这里改用 **LIKE 逐词 AND**（见 search.ts），对中文完全正确。
 * - `docs.body_text` 是**正文副本**，只用于快读快搜；真相是 `.md`（可人工编辑）。
 *   两者不一致时以 `.md` 为准（sync 会重算）。
 */

/** 每条语句单独执行，便于定位失败的那一条。 */
export const SCHEMA_STATEMENTS           = [
  `PRAGMA journal_mode = WAL`,
  `PRAGMA foreign_keys = ON`,

  // ── 知识库注册表（多库）──
  `CREATE TABLE IF NOT EXISTS kbs (
     id          TEXT PRIMARY KEY,
     name        TEXT NOT NULL,
     root        TEXT NOT NULL,
     scope       TEXT NOT NULL DEFAULT 'project',
     created_at  TEXT NOT NULL
   )`,

  // ── 知识文档 ──
  `CREATE TABLE IF NOT EXISTS docs (
     id           TEXT PRIMARY KEY,
     slug         TEXT NOT NULL UNIQUE,
     title        TEXT NOT NULL,
     kind         TEXT NOT NULL,
     status       TEXT NOT NULL,
     verify_state TEXT NOT NULL DEFAULT 'observed',
     confidence   TEXT NOT NULL DEFAULT 'medium',
     parent       TEXT NOT NULL DEFAULT '',
     path         TEXT NOT NULL DEFAULT '',
     body_hash    TEXT NOT NULL DEFAULT '',
     body_text    TEXT NOT NULL DEFAULT '',
     kb_id        TEXT NOT NULL DEFAULT '',
     created_at   TEXT NOT NULL,
     updated_at   TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_docs_kind ON docs(kind)`,
  `CREATE INDEX IF NOT EXISTS idx_docs_status ON docs(status)`,
  `CREATE INDEX IF NOT EXISTS idx_docs_kb ON docs(kb_id)`,

  // ── 标签（一对多，便于按标签过滤）──
  `CREATE TABLE IF NOT EXISTS tags (
     doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
     tag    TEXT NOT NULL,
     PRIMARY KEY (doc_id, tag)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_tags_tag ON tags(tag)`,

  // ── 来源（P6：没有来源的知识不进库）──
  `CREATE TABLE IF NOT EXISTS sources (
     doc_id  TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
     seq     INTEGER NOT NULL,
     kind    TEXT NOT NULL,
     ref     TEXT NOT NULL,
     locator TEXT NOT NULL DEFAULT '',
     PRIMARY KEY (doc_id, seq)
   )`,

  // ── 版本快照（正文副本；回退靠它）──
  `CREATE TABLE IF NOT EXISTS versions (
     doc_id     TEXT NOT NULL,
     stamp      TEXT NOT NULL,
     body       TEXT NOT NULL,
     title      TEXT NOT NULL DEFAULT '',
     created_at TEXT NOT NULL,
     note       TEXT NOT NULL DEFAULT '',
     PRIMARY KEY (doc_id, stamp)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_versions_doc ON versions(doc_id, created_at)`,

  // ── 审核候选 ──
  `CREATE TABLE IF NOT EXISTS proposals (
     id           TEXT PRIMARY KEY,
     action       TEXT NOT NULL,
     target_slug  TEXT NOT NULL DEFAULT '',
     payload      TEXT NOT NULL,
     base_version TEXT NOT NULL DEFAULT '',
     status       TEXT NOT NULL DEFAULT 'pending',
     origin       TEXT NOT NULL DEFAULT '',
     reason       TEXT NOT NULL DEFAULT '',
     created_at   TEXT NOT NULL,
     decided_at   TEXT NOT NULL DEFAULT '',
     decided_by   TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE INDEX IF NOT EXISTS idx_proposals_status ON proposals(status)`,
  `CREATE INDEX IF NOT EXISTS idx_proposals_target ON proposals(target_slug)`,

  // ── 审核日志（只追加）──
  `CREATE TABLE IF NOT EXISTS review_log (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     proposal_id TEXT NOT NULL,
     action      TEXT NOT NULL,
     note        TEXT NOT NULL DEFAULT '',
     actor       TEXT NOT NULL DEFAULT '',
     at          TEXT NOT NULL
   )`,

  // ── 任务（进度/日志/重试谱系）──
  `CREATE TABLE IF NOT EXISTS tasks (
     id         TEXT PRIMARY KEY,
     kind       TEXT NOT NULL,
     status     TEXT NOT NULL,
     progress   INTEGER NOT NULL DEFAULT 0,
     stage      TEXT NOT NULL DEFAULT '',
     error      TEXT NOT NULL DEFAULT '',
     input      TEXT NOT NULL DEFAULT '{}',
     result     TEXT NOT NULL DEFAULT '',
     logs       TEXT NOT NULL DEFAULT '[]',
     retry_of   TEXT NOT NULL DEFAULT '',
     attempt    INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_created ON tasks(created_at)`,

  // ── 设置（键值）──
  `CREATE TABLE IF NOT EXISTS settings (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,

  // ── 反馈（只追加）──
  `CREATE TABLE IF NOT EXISTS feedback (
     id      INTEGER PRIMARY KEY AUTOINCREMENT,
     doc_id  TEXT NOT NULL,
     helpful INTEGER NOT NULL,
     note    TEXT NOT NULL DEFAULT '',
     at      TEXT NOT NULL
   )`,

  // ── 增量更新的问题指纹 ──
  `CREATE TABLE IF NOT EXISTS findings (
     fingerprint TEXT PRIMARY KEY,
     check_name  TEXT NOT NULL,
     identity    TEXT NOT NULL,
     first_seen  TEXT NOT NULL,
     vanished_at TEXT NOT NULL DEFAULT '',
     proposal_id TEXT NOT NULL DEFAULT ''
   )`,

  // ── 写意图（两阶段提交）──
  // 正文**双存**：SQLite 存副本供快读快搜，`.md` 仍是人工可编辑的源头。
  // 两者必须一致，于是写路径变成三段：
  //   ① BEGIN → 写意图（doc_id/path/hash）→ 写 .md → 更新 docs → 删意图 → COMMIT
  // 中途崩了会留下孤儿意图，启动时按它在两处之间补齐。
  `CREATE TABLE IF NOT EXISTS write_intents (
     doc_id     TEXT PRIMARY KEY,
     path       TEXT NOT NULL,
     hash       TEXT NOT NULL,
     created_at TEXT NOT NULL
   )`,

  // ── LLM 调用记账 ──
  // 每调一次模型记一行。**不管上游给不给 usage 都要记** ——
  // 取不到 token 就记 0，但「调过一次、成没成、花了多久」必须留下。
  // 不记的话根本不知道提炼/起草花了多少额度。
  `CREATE TABLE IF NOT EXISTS llm_calls (
     id          INTEGER PRIMARY KEY AUTOINCREMENT,
     at          TEXT NOT NULL,
     source      TEXT NOT NULL,
     model       TEXT NOT NULL,
     ok          INTEGER NOT NULL,
     prompt_tokens     INTEGER NOT NULL DEFAULT 0,
     completion_tokens INTEGER NOT NULL DEFAULT 0,
     total_tokens      INTEGER NOT NULL DEFAULT 0,
     cache_hit_tokens  INTEGER NOT NULL DEFAULT 0,
     cache_miss_tokens INTEGER NOT NULL DEFAULT 0,
     elapsed_ms  INTEGER NOT NULL DEFAULT 0,
     finish_reason TEXT NOT NULL DEFAULT '',
     attempts    TEXT NOT NULL DEFAULT '',
     chars       INTEGER NOT NULL DEFAULT 0,
     error       TEXT NOT NULL DEFAULT ''
   )`,
  `CREATE INDEX IF NOT EXISTS idx_llm_calls_at ON llm_calls(at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_llm_calls_source ON llm_calls(source)`,

  // ── schema 版本 ──
  `CREATE TABLE IF NOT EXISTS meta (
     key   TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
]

/** 当前 schema 版本。改结构时 +1 并在 db.ts 里加迁移。 */
// v2：`body_index` → `body_text`（正文双存，读走 SQLite）；新增 `write_intents`。
// v3：新增 `llm_calls`（LLM 调用记账）。
export const SCHEMA_VERSION = 3
