/**
 * 旧数据迁移测试（Python 格式 → SQLite）。
 *
 * 为什么单独测：这是**真实踩到的坑**——重写把审核队列从 JSONL 搬进 SQLite，
 * 但忘了搬旧数据，导致新面板显示「待审 0 条」，而旧格式里攒着 18 条人工审核项。
 * 那些是 R19 的 55 组、增量新增等人工攒下来的，丢了要重新发现一遍。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const LIB = path.join(ROOT, 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))

const dbMod = await imp('db/db.js')
const mig = await imp('migrate.js')
const review = await imp('review.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mig-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = {
    kbRoot: kb,
    derivedDir: path.join(kb, '.hd'),
    dbPath: path.join(kb, '.hd', 't.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: '', backupsDir: '', reviewDir: '',
  }
  fs.mkdirSync(path.join(paths.derivedDir, 'review'), { recursive: true })
  fs.mkdirSync(path.join(paths.derivedDir, 'incr'), { recursive: true })
  const db = dbMod.openDb(paths.dbPath)
  const writeProposals = (rows) => {
    fs.writeFileSync(path.join(paths.derivedDir, 'review', 'proposals.jsonl'),
      rows.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  }
  const writeIncr = (fingerprints) => {
    fs.writeFileSync(path.join(paths.derivedDir, 'incr', 'state.json'),
      JSON.stringify({ fingerprints }), 'utf8')
  }
  return {
    root, kb, paths, db, writeProposals, writeIncr,
    cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) },
  }
}

test('JSONL：坏行跳过并记录，不整体失败', () => {
  const f = path.join(os.tmpdir(), `hd-bad-${Date.now()}.jsonl`)
  fs.writeFileSync(f, '{"a":1}\n不是 JSON\n{"b":2}\n', 'utf8')
  try {
    const { rows, errors } = mig.readJsonl(f)
    assert.equal(rows.length, 2, '合法行应全部读出')
    assert.equal(errors.length, 1, '坏行应记一笔')
    assert.ok(errors[0].includes('第 2 行'))
  } finally { fs.rmSync(f, { force: true }) }
})

test('JSONL：文件不存在时返回空而不是抛错', () => {
  const { rows, errors } = mig.readJsonl(path.join(os.tmpdir(), 'hd-nope-xyz.jsonl'))
  assert.deepEqual(rows, [])
  assert.deepEqual(errors, [])
})

test('迁移候选：状态与时间保留，日志留下审计链', () => {
  const c = fresh()
  try {
    c.writeProposals([
      {
        id: 'prop_a', action: 'create', targetSlug: '',
        payload: { title: '甲', body: '正文甲', kind: 'convention' },
        origin: 'human', reason: '面板测试', status: 'pending',
        createdAt: '2026-10-26T15:01:23+08:00',
      },
      {
        id: 'prop_b', action: 'update', targetSlug: 'some-slug',
        payload: { body: '新正文' }, baseVersion: 'abc',
        origin: 'scan', status: 'approved',
        createdAt: '2026-10-26T15:02:00+08:00',
        decidedAt: '2026-10-26T15:03:00+08:00', decidedBy: 'human', note: '可以',
      },
    ])
    const r = mig.migrateProposals(c.db, c.paths)
    assert.equal(r.found, 2)
    assert.equal(r.imported, 2)

    const a = review.getProposal(c.db, 'prop_a')
    assert.equal(a.status, 'pending')
    assert.equal(a.createdAt, '2026-10-26T15:01:23+08:00')
    assert.equal(a.payload.title, '甲')

    const b = review.getProposal(c.db, 'prop_b')
    assert.equal(b.status, 'approved')
    assert.equal(b.targetSlug, 'some-slug')
    assert.equal(b.baseVersion, 'abc')
    assert.equal(b.decidedBy, 'human')

    // 审计链：原始 note 应进 review_log
    const logs = review.logEntries(c.db, 20)
    assert.ok(logs.some((l) => String(l.note ?? '').includes('可以')),
      'note 应进审计日志')
  } finally { c.cleanup() }
})

test('迁移候选：幂等（重复跑不产生重复）', () => {
  const c = fresh()
  try {
    c.writeProposals([
      { id: 'prop_x', action: 'create', payload: { title: 'x', body: 'b' }, status: 'pending' },
    ])
    const r1 = mig.migrateProposals(c.db, c.paths)
    assert.equal(r1.imported, 1)
    const r2 = mig.migrateProposals(c.db, c.paths)
    assert.equal(r2.imported, 0, '第二次不该再导入')
    assert.equal(r2.skipped, 1, '应报告为跳过')
    assert.equal(review.counts(c.db).pending, 1, '队列里只应有一条')
  } finally { c.cleanup() }
})

test('迁移候选：缺 id 的行跳过并记录，不崩', () => {
  const c = fresh()
  try {
    c.writeProposals([
      { action: 'create', payload: { title: '无 id' }, status: 'pending' },
      { id: 'prop_ok', action: 'create', payload: { title: '有 id', body: 'b' }, status: 'pending' },
    ])
    const r = mig.migrateProposals(c.db, c.paths)
    assert.equal(r.imported, 1, '只应导入有 id 的那条')
    assert.ok(r.errors.some((e) => e.includes('缺 id')))
  } finally { c.cleanup() }
})

test('迁移指纹：导入后增量不再把老问题当新问题', () => {
  const c = fresh()
  try {
    c.writeIncr({
      fp1: { check: 'r19', identity: 'r19:en=Off:关闭,关', first: '2026-10-26T10:00:00+08:00' },
      fp2: { check: 'coverage', identity: 'coverage:file=a.json', first: '2026-10-26T10:00:00+08:00' },
    })
    const r = mig.migrateIncremental(c.db, c.paths)
    assert.equal(r.fingerprints, 2)
    const n = (c.db.prepare('SELECT COUNT(*) AS n FROM findings').get()).n
    assert.equal(n, 2)
    // 幂等
    const r2 = mig.migrateIncremental(c.db, c.paths)
    assert.equal(r2.fingerprints, 2, '仍报 2 条（ON CONFLICT DO NOTHING）')
    assert.equal((c.db.prepare('SELECT COUNT(*) AS n FROM findings').get()).n, 2, '但库里仍只有 2 条')
  } finally { c.cleanup() }
})

test('旧文件不被删除（只导入，不破坏历史）', () => {
  const c = fresh()
  try {
    c.writeProposals([{ id: 'prop_keep', action: 'create', payload: { title: 'k', body: 'b' }, status: 'pending' }])
    c.writeIncr({ f: { check: 'r19', identity: 'x' } })
    mig.migrateAll(c.db, c.paths)
    assert.ok(fs.existsSync(path.join(c.paths.derivedDir, 'review', 'proposals.jsonl')),
      '旧候选文件必须保留')
    assert.ok(fs.existsSync(path.join(c.paths.derivedDir, 'incr', 'state.json')),
      '旧指纹文件必须保留')
  } finally { c.cleanup() }
})

test('没有旧文件时迁移返回 0，不抛错', () => {
  const c = fresh()
  try {
    const r = mig.migrateAll(c.db, c.paths)
    assert.equal(r.proposals.found, 0)
    assert.equal(r.proposals.imported, 0)
    assert.equal(r.incremental.fingerprints, 0)
  } finally { c.cleanup() }
})
