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

/** 建一个隔离的临时知识库。 */
function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-ts-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  const paths = {
    kbRoot: kb,
    derivedDir: path.join(kb, '.hd'),
    dbPath: path.join(kb, '.hd', 'test.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: path.join(kb, '.hd', 'versions'),
    backupsDir: path.join(kb, '.hd', 'backups'),
    reviewDir: path.join(kb, '.hd', 'review'),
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


// ── 原批次审计回归（已按被测模块归位）──────────────────────────

test('bug5：候选没写 locator 时，批准**不该崩**（node:sqlite 不接受 undefined）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    // 故意只给 kind + ref（locator 是类型上的可选项）
    const p = R.createProposal(c.db, 'create', {
      title: '无 locator 的候选', body: '内容', kind: 'issue',
      sources: [{ kind: 'session', ref: '某次会话' }],
    }, { origin: 'test' })
    // 原来这里 TypeError: Provided value cannot be bound to SQLite parameter 5
    assert.doesNotThrow(() => R.approve(c.db, c.paths, p.id, {}),
      '**locator 缺省不该让整次批准崩掉**')
    assert.equal(R.getProposal(c.db, p.id).status, 'approved')
  } finally { c.cleanup() }
})

test('bug5：locator 为空时写库**不抛**，且能读回来（空串）', async () => {
  const R = await imp('review.js')
  const store = await imp('store.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: '空 locator', body: '正文内容', kind: 'issue',
      sources: [{ kind: 'file', ref: 'x.md', locator: '' }],
    }, { origin: 'test' })
    // ⚠️ `createProposal` 的返回里**没有 slug**（那是 approve 的返回值）
    const ap = R.approve(c.db, c.paths, p.id, {})
    const d = store.getDoc(c.db, ap.slug)
    assert.ok(d, '应能读回文档：' + JSON.stringify(ap))
    const srcs = d.sources ?? []
    assert.equal(srcs.length, 1)
    assert.equal(srcs[0].locator, '', '缺省应落成空串，而不是 undefined/null')
  } finally { c.cleanup() }
})

test('审核误拒：`unreject` 把 rejected 退回 pending', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: '误拒', body: '内容', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.reject(c.db, p.id, '手滑')
    assert.equal(R.getProposal(c.db, p.id).status, 'rejected')
    const out = R.unreject(c.db, p.id, '点错了', 'test')
    assert.equal(out.status, 'pending', '**应退回待审**')
  } finally { c.cleanup() }
})

test('审核误拒：撤销会**清掉 decided_at / decided_by**（否则数据自相矛盾）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.reject(c.db, p.id, '手滑')
    const dec = R.getProposal(c.db, p.id)
    assert.ok(dec.decidedAt || dec.decidedBy, '拒绝后应有决定痕迹')
    R.unreject(c.db, p.id, '')
    const after = R.getProposal(c.db, p.id)
    assert.equal(after.decidedAt, '', '退回后 decided_at 应清空')
    assert.equal(after.decidedBy, '', '退回后 decided_by 应清空')
  } finally { c.cleanup() }
})

test('审核误拒：审核日志**只追加**（保留最初的 rejected 记录）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.reject(c.db, p.id, '手滑拒绝')
    R.unreject(c.db, p.id, '点错了')
    const acts = c.db.prepare('SELECT action FROM review_log WHERE proposal_id=? ORDER BY id')
      .all(p.id).map((r) => r.action)
    assert.deepEqual(acts, ['created', 'rejected', 'unrejected'],
      '历史不该被抹掉 —— 能看出「谁拒过、谁又捞回来」')
  } finally { c.cleanup() }
})

test('审核误拒：**已批准的不让撤销**（应走版本回退，不是撤销审批）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    R.approve(c.db, c.paths, p.id, {})
    assert.throws(() => R.unreject(c.db, p.id, ''), /已批准/)
  } finally { c.cleanup() }
})

test('审核误拒：**还待审的不让撤销**（无意义）', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    assert.throws(() => R.unreject(c.db, p.id, ''), /只有/)
  } finally { c.cleanup() }
})

test('审核误拒：conflict 也能退回', async () => {
  const R = await imp('review.js')
  const c = fresh()
  try {
    const p = R.createProposal(c.db, 'create', {
      title: 'x', body: 'y', kind: 'issue', sources: [{ kind: 'session', ref: 't' }],
    }, { origin: 'test' })
    // 直接置成 conflict（模拟「目标被改动」那条路）
    c.db.prepare("UPDATE proposals SET status='conflict' WHERE id=?").run(p.id)
    const out = R.unreject(c.db, p.id, '')
    assert.equal(out.status, 'pending')
  } finally { c.cleanup() }
})

test('体验：hd_review 暴露 unreject，路由也认它', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const { buildRoutes } = await imp('route.js')
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => idx.getRuntime({}))
  assert.ok('action' in tools['hd_review'].parameters.properties,
    '**工具应暴露 action=unreject** —— 早先只能靠重提新候选救')
  const routes = buildRoutes(() => idx.getRuntime({}), undefined)
  assert.ok(routes.some((r) => r.path === '/handian/api/review' && r.method === 'POST'),
    '路由应支持 POST（含 unreject）')
  idx.resetRuntime()
})

test('① propose：支持 `create: true` 新建（面板早先只能改已有文档）', async () => {
  const { buildRoutes } = await imp('route.js')
  const idx = await imp('index.js')
  const c = fresh()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/review' && r.method === 'POST')

    // 新建缺来源 → 必须被 P6 挡住
    const noSrc = post.handler({}, {
      action: 'propose', create: true,
      payload: { title: '新知识', body: '正文' },
    })
    assert.equal(noSrc.ok, false, 'P6：没有来源不该进库')
    assert.equal(noSrc.code, 'SOURCES_REQUIRED')

    // 带来源 → 建出 create 候选
    const ok = post.handler({}, {
      action: 'propose', create: true,
      payload: {
        title: '新知识', body: '正文', kind: 'issue',
        sources: [{ kind: 'session', ref: '某次会话' }],
      },
    })
    assert.equal(ok.ok, true, '带来源应能新建')
    assert.equal(ok.created, true)
    assert.equal(ok.proposal.action, 'create')
    assert.equal(ok.proposal.status, 'pending', '**落草稿，批准才生效**')

    /**
     * 回归：**批准的 create 候选，文档必须是 approved**（2026-10-30 修）。
     *
     * 早期 `hd_propose` 在 payload 里写死 `status: 'draft'`，
     * `approve()` 的 create 分支又原样采用 payload.status →
     * 「点了批准、队列记 approved，正文却还是 draft」。
     * 实测批量批 23 条，23 篇全挂 draft，`hd_get`/`hd_ask` 也报 draft，
     * 后续 agent 按 AGENTS.md「draft 不能当已确认事实」直接拒用。
     *
     * 这里同时钉两件事：payload 里不该带 status；批准后文档应是 approved。
     */
    assert.ok(
      !('status' in (ok.proposal.payload ?? {})),
      'hd_propose 不该在 payload 里塞 status —— 会让批准后的文档停在 draft',
    )
    const R = await imp('review.js')
    const S = await imp('store.js')
    const out = R.approve(c.db, c.paths, ok.proposal.id)
    assert.equal(out.slug, '新知识')
    const doc = S.getDoc(c.db, out.slug)
    assert.equal(doc.status, 'approved', '批准后的知识必须是 approved，不能停在 draft')
    // 磁盘 frontmatter 也要跟上（否则只修了索引、正文还写着 draft）
    const md = fs.readFileSync(doc.path, 'utf8')
    assert.ok(/^status:\s*approved\s*$/m.test(md), '正文 frontmatter 的 status 也必须是 approved')

    /**
     * 回归：**update 候选能改 sources**（2026-10-30 修）。
     *
     * 早先 `approve()` 的 update 分支给 8 个字段都写了 `if (payload.x)`，
     * 唯独漏掉 `sources` —— 它在 create 用过两次（校验、写入），
     * update 时被**静默丢弃**：提交成功、批准成功，证据链却一字未变。
     */
    const upd = R.createProposal(c.db, 'update', {
      body: doc.body,
      sources: [{ kind: 'file', ref: '新证据.md' }],
    }, { targetSlug: out.slug })
    R.approve(c.db, c.paths, upd.id)
    const after = S.getDoc(c.db, out.slug)
    assert.equal(after.sources.length, 1, 'update 后 sources 应被替换为新证据')
    assert.equal(after.sources[0].ref, '新证据.md', 'sources 内容要真的变过来')
  } finally { c.cleanup(); idx.resetRuntime() }
})

test('A3 删除：批准 delete 后 .md 一并删除，再次同步不会复活', () => {
  const reviewMod = review
  const c = fresh()
  try {
    store.writeDoc(c.db, c.paths, {
      id: 'gone', slug: 'gone', title: 'gone', kind: 'issue', status: 'approved',
      verifyState: 'observed', confidence: 'medium', tags: ['x'], parent: '', path: '',
      body: '正文', sources: [{ kind: 'file', ref: 'a', locator: '' }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    })
    const doc = store.getDoc(c.db, 'gone')
    assert.ok(fs.existsSync(doc.path), '写入后 .md 应存在')
    const p = reviewMod.createProposal(c.db, 'delete', {}, { targetSlug: 'gone' })
    reviewMod.approve(c.db, c.paths, p.id)
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM docs').get()).c, 0)
    assert.ok(!fs.existsSync(doc.path), '**.md 必须被删掉**（早先只删索引，文件还在）')
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM versions').get()).c, 0, '版本不该留孤儿')
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM tags').get()).c, 0)
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM sources').get()).c, 0)
    store.syncFromDisk(c.db, c.paths)
    assert.equal((c.db.prepare('SELECT COUNT(*) AS c FROM docs').get()).c, 0,
      '再次同步后**不能复活**（早先会变回 1 条）')
  } finally { c.cleanup() }
})

test('writeDoc 的 inTx 回调抛错时，磁盘、docs 索引与审核单改动一起回滚（不留半截事务）', () => {
  const c = fresh()
  try {
    const old = mkDoc(c, 'tx-rollback-doc', '原题', '旧正文', 'issue')
    const before = c.db.prepare('SELECT body_hash FROM docs WHERE slug = ?').get('tx-rollback-doc').body_hash
    const diskBefore = fs.readFileSync(old.path, 'utf8')
    const p = review.createProposal(c.db, 'create', {
      title: '同事务审核单', body: '审核单正文',
      kind: 'issue', sources: [{ kind: 'file', ref: 'a.json', locator: 'k1' }],
    })
    const doc = { ...store.getDoc(c.db, 'tx-rollback-doc'), title: '新题', body: '新正文' }

    assert.throws(() => {
      store.writeDoc(c.db, c.paths, doc, {
        inTx: () => {
          // 模拟审核单状态已改、紧接着写事务失败
          c.db.prepare("UPDATE proposals SET status = 'approved' WHERE id = ?").run(p.id)
          throw new Error('simulated mid-transaction failure')
        },
      })
    }, /simulated mid-transaction failure/)

    const afterHash = c.db.prepare('SELECT body_hash FROM docs WHERE slug = ?').get('tx-rollback-doc').body_hash
    assert.equal(afterHash, before, '异常回滚后数据库 docs.body_hash 必须保持旧值')
    assert.equal(review.getProposal(c.db, p.id).status, 'pending', '同事务里的审核单改动也必须回滚为 pending')
    assert.equal(fs.readFileSync(old.path, 'utf8'), diskBefore, '回滚后磁盘 .md 也必须退回旧内容')
    assert.equal(store.getDoc(c.db, 'tx-rollback-doc').body, '旧正文', '索引正文应仍是旧内容')
    assert.equal(c.db.prepare('SELECT COUNT(*) AS c FROM write_intents').get().c, 0,
      '磁盘与索引都已回滚，不应再留写意图（否则下次恢复会把新正文复活）')
  } finally { c.cleanup() }
})

test('approve(delete) 事务失败时：文件、索引与审核单状态一起保持原样', () => {
  const c = fresh()
  try {
    const old = mkDoc(c, 'del-rollback', '删不掉的题', '要保留的正文', 'issue')
    const diskBefore = fs.readFileSync(old.path, 'utf8')
    const p = review.createProposal(c.db, 'delete', {}, { targetSlug: 'del-rollback' })
    const orig = c.db.prepare('SELECT status FROM proposals WHERE id = ?').get(p.id).status
    // 模拟事务里 decide 之后抛错：用一个触发器让审核单更新失败
    c.db.exec(`CREATE TRIGGER fail_proposal_update BEFORE UPDATE ON proposals
               WHEN NEW.id = '${p.id}' BEGIN SELECT RAISE(ABORT, 'simulated failure'); END`)
    try {
      assert.throws(() => review.approve(c.db, c.paths, p.id), /simulated failure/)
    } finally {
      c.db.exec('DROP TRIGGER fail_proposal_update')
    }
    assert.equal(store.getDoc(c.db, 'del-rollback').body, '要保留的正文', '索引应仍在')
    assert.equal(fs.readFileSync(old.path, 'utf8'), diskBefore, '磁盘 .md 必须被放回去')
    assert.equal(c.db.prepare('SELECT status FROM proposals WHERE id = ?').get(p.id).status, orig,
      '审核单应仍是原状态')
  } finally { c.cleanup() }
})

test('resolveConflict(use_proposed/merge) 事务失败时：磁盘、索引与审核单一起回滚', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'cf-tx', '冲突题', '当前正文', 'issue')
    const p = review.createProposal(c.db, 'update', { body: '候选正文' }, { targetSlug: 'cf-tx' })
    doc.body = '别人改的正文'
    store.writeDoc(c.db, c.paths, doc)
    try { review.approve(c.db, c.paths, p.id) } catch { /* 转 conflict */ }
    assert.equal(review.getProposal(c.db, p.id).status, 'conflict')
    const diskBefore = fs.readFileSync(doc.path, 'utf8')
    c.db.exec(`CREATE TRIGGER fail_cf_update BEFORE UPDATE ON proposals
               WHEN NEW.id = '${p.id}' BEGIN SELECT RAISE(ABORT, 'simulated cf failure'); END`)
    try {
      assert.throws(
        () => review.resolveConflict(c.db, c.paths, p.id, { mode: 'use_proposed' }),
        /simulated cf failure/,
      )
    } finally {
      c.db.exec('DROP TRIGGER fail_cf_update')
    }
    assert.equal(review.getProposal(c.db, p.id).status, 'conflict', '审核单应仍是 conflict')
    assert.equal(store.getDoc(c.db, 'cf-tx').body, '别人改的正文', '索引应保持原正文')
    assert.equal(fs.readFileSync(doc.path, 'utf8'), diskBefore, '磁盘应保持原正文')
  } finally { c.cleanup() }
})

test('approve 走 writeDoc 同事务回调后：正文、索引 hash 与审核单状态一次落齐', () => {
  const c = fresh()
  try {
    const p = review.createProposal(c.db, 'create', {
      title: '原子提交验证', body: '正文 A',
      kind: 'issue', sources: [{ kind: 'file', ref: 'a.json', locator: 'k1' }],
    })
    const out = review.approve(c.db, c.paths, p.id, { actor: 'tester' })
    const row = c.db.prepare('SELECT body_hash FROM docs WHERE slug = ?').get(out.slug)
    assert.ok(row, 'docs 索引应已写入')
    assert.equal(row.body_hash, model.bodyHash(store.getDoc(c.db, out.slug).body))
    assert.equal(store.getDoc(c.db, out.slug).body.trim(), '正文 A')
    assert.equal(review.getProposal(c.db, p.id).status, 'approved')
    assert.equal(c.db.prepare('SELECT COUNT(*) AS c FROM write_intents').get().c, 0)
  } finally { c.cleanup() }
})
