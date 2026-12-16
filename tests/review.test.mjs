/**
 * 第 11 期测试：审核流 / 版本 / 任务。
 *
 * 重点验证安全约束：
 *   S1 已批准知识不被静默覆盖（基线变了转 conflict）
 *   S2 结构不全的候选不落库
 *   P6 没有来源的 create 候选被拒
 *   自动批准只放行 update + 小差异 + 基线未变
 *   回退也是追加（回退前存恢复点）
 *   任务重试另起新任务、保留谱系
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
const model = await imp('model.js')
const store = await imp('store.js')
const review = await imp('review.js')
const docvers = await imp('docvers.js')
const tasks = await imp('tasks.js')

/** 建一个隔离的临时知识库。 */
function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ts-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '汉化成果', '已上传'), { recursive: true })
  const paths = {
    kbRoot: kb,
    derivedDir: path.join(kb, '.hd'),
    dbPath: path.join(kb, '.hd', 'test.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: path.join(kb, '.hd', 'versions'),
    backupsDir: path.join(kb, '.hd', 'backups'),
    reviewDir: path.join(kb, '.hd', 'review'),
    tasksDir: path.join(kb, '.hd', 'tasks'),
  }
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

function mkDoc(ctx, slug, title, body, kind = 'issue', status = 'approved') {
  const doc = {
    id: slug, slug, title, kind, status,
    verifyState: 'observed', confidence: 'medium',
    tags: [], parent: '', path: '',
    body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  store.writeDoc(ctx.db, ctx.paths, doc)
  return doc
}

test('P6：没有来源的 create 候选被拒', () => {
  const c = fresh()
  try {
    assert.throws(
      () => review.createProposal(c.db, 'create', { title: '无来源', body: '正文' }),
      (e) => e.code === 'SOURCES_REQUIRED',
    )
  } finally { c.cleanup() }
})

test('S2：create 候选缺 title/body 被拒', () => {
  const c = fresh()
  try {
    assert.throws(
      () => review.createProposal(c.db, 'create', { body: 'x', sources: [{ kind: 'file', ref: 'a' }] }),
      (e) => e.code === 'INVALID_PAYLOAD',
    )
  } finally { c.cleanup() }
})

test('create 候选批准后成为正式知识', () => {
  const c = fresh()
  try {
    const p = review.createProposal(c.db, 'create', {
      title: '装填与打包是两个层级', body: 'Pack rounds → 装填；Pack case → 打包',
      kind: 'convention', sources: [{ kind: 'file', ref: 'a.json', locator: 'k1' }],
    })
    const out = review.approve(c.db, c.paths, p.id)
    assert.ok(out.slug)
    const doc = store.getDoc(c.db, out.slug)
    assert.ok(doc, '批准后应能读到')
    assert.equal(doc.kind, 'convention')
    assert.equal(review.getProposal(c.db, p.id).status, 'approved')
  } finally { c.cleanup() }
})

test('S1：基线变了 → 转 conflict，不覆盖', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 't1', '标题', '原始正文')
    const p = review.createProposal(c.db, 'update', { body: '候选正文' }, { targetSlug: 't1' })
    // 有人先改了
    doc.body = '别人改的正文'
    store.writeDoc(c.db, c.paths, doc)
    assert.throws(
      () => review.approve(c.db, c.paths, p.id),
      (e) => e.code === 'CONFLICT',
    )
    assert.equal(review.getProposal(c.db, p.id).status, 'conflict')
    assert.equal(store.getDoc(c.db, 't1').body, '别人改的正文', '绝不能覆盖')
  } finally { c.cleanup() }
})

test('自动批准：默认关；开启后只放行 update + 小差异', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 't2', '标题', '行一\n行二\n行三')
    const p = review.createProposal(c.db, 'update', { body: '行一\n行二改\n行三' }, { targetSlug: 't2' })
    const off = review.autoApproveEligible(c.db, p.id, {
      autoApprove: false, autoApproveMaxDiffLines: 10, autoApproveKinds: [],
    })
    assert.equal(off[0], false)
    const on = review.autoApproveEligible(c.db, p.id, {
      autoApprove: true, autoApproveMaxDiffLines: 10, autoApproveKinds: ['issue'],
    })
    assert.equal(on[0], true, on[1])
    // create 永不自动批
    const pc = review.createProposal(c.db, 'create', {
      title: '新的', body: 'x', kind: 'issue', sources: [{ kind: 'file', ref: 'a' }],
    })
    const noCreate = review.autoApproveEligible(c.db, pc.id, {
      autoApprove: true, autoApproveMaxDiffLines: 10, autoApproveKinds: ['issue'],
    })
    assert.equal(noCreate[0], false)
    assert.match(noCreate[1], /update/)
    void doc
  } finally { c.cleanup() }
})

test('批量审批：超过上限的部分被拒绝并说明', () => {
  const c = fresh()
  try {
    const ids = []
    for (let i = 0; i < 5; i++) {
      ids.push(review.createProposal(c.db, 'create', {
        title: '批量' + i, body: 'b', kind: 'issue',
        sources: [{ kind: 'file', ref: 'a' }],
      }).id)
    }
    const r = review.bulk(c.db, c.paths, ids, 'approve', { limit: 2 })
    assert.equal(r.total, 2)
    assert.equal(r.refused.length, 3)
    assert.match(r.message, /分批/)
  } finally { c.cleanup() }
})

test('版本：回退也是追加，回退前存恢复点', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'v1', '标题', '版本甲')
    const stamps = docvers.listVersions(c.db, 'v1')
    assert.ok(stamps.length >= 1, '写文档时应自动存快照')
    const first = stamps[stamps.length - 1].stamp
    // 改正文
    doc.body = '版本乙'
    store.writeDoc(c.db, c.paths, doc)
    // 回退到甲
    const r = docvers.restore(c.db, c.paths, 'v1', first)
    assert.ok(r.recoveryPoint, '应存恢复点')
    assert.equal(store.getDoc(c.db, 'v1').body, '版本甲')
    // 版本数应增加（回退是追加）
    const after = docvers.listVersions(c.db, 'v1')
    assert.ok(after.length > stamps.length, '回退应追加新版本')
  } finally { c.cleanup() }
})

test('任务：重试另起新任务并保留谱系', () => {
  const c = fresh()
  try {
    const t = tasks.createTask(c.db, 'scan', { foo: 1 })
    tasks.startTask(c.db, t.id)
    tasks.failTask(c.db, t.id, 'boom')
    const next = tasks.retryTask(c.db, t.id)
    assert.notEqual(next.id, t.id, '应另起任务')
    assert.equal(next.retryOf, t.id)
    assert.equal(next.attempt, 2)
    assert.equal(tasks.getTask(c.db, t.id).status, 'failed', '原任务状态不被覆盖')
  } finally { c.cleanup() }
})

test('任务：运行中不能重试；崩溃恢复把 running 标成 interrupted', () => {
  const c = fresh()
  try {
    const t = tasks.createTask(c.db, 'scan')
    tasks.startTask(c.db, t.id)
    assert.throws(() => tasks.retryTask(c.db, t.id), /正在运行/)
    const n = tasks.recoverStale(c.db)
    assert.equal(n, 1)
    assert.equal(tasks.getTask(c.db, t.id).status, 'interrupted')
  } finally { c.cleanup() }
})

test('任务：日志与进度可查、可取消', () => {
  const c = fresh()
  try {
    const t = tasks.createTask(c.db, 'scan')
    tasks.startTask(c.db, t.id)
    tasks.logTask(c.db, t.id, '读译文条目', 30)
    const got = tasks.getTask(c.db, t.id)
    assert.equal(got.progress, 30)
    assert.equal(got.stage, '读译文条目')
    assert.ok(tasks.cancelTask(c.db, t.id))
    assert.equal(tasks.isCancelled(c.db, t.id), true)
  } finally { c.cleanup() }
})
