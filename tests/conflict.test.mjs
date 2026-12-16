/**
 * 冲突合并 与 版本对比 测试。
 *
 * 这两项是 Python 版有、TS 版重写时丢了的回归项：
 *   - `resolve_conflict`：冲突候选本来只能「放弃」，不能合并
 *   - 结构化版本 diff：服务端只有纯文本，面板画不出绿增红删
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

const P = await imp('paths.js')
const dbMod = await imp('db/db.js')
const store = await imp('store.js')
const R = await imp('review.js')
const D = await imp('docvers.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-cf-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  const paths = P.resolvePaths({ kbRoot: kb })
  P.ensureDirs(paths)
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

function mkDoc(ctx, slug, title, body) {
  const doc = {
    id: slug, slug, title, kind: 'issue', status: 'approved',
    verifyState: 'observed', confidence: 'medium',
    tags: [], parent: '', path: '', body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  store.writeDoc(ctx.db, ctx.paths, doc)
  return doc
}

/** 造一个真冲突：提候选 → 改目标 → 批准会转 conflict。 */
function makeConflict(ctx, slug, proposed) {
  const doc = mkDoc(ctx, slug, '标题', '原始正文\n第二行')
  const p = R.createProposal(ctx.db, 'update', { body: proposed }, { targetSlug: slug })
  doc.body = '别人改的正文\n第二行'
  store.writeDoc(ctx.db, ctx.paths, doc)
  try { R.approve(ctx.db, ctx.paths, p.id) } catch { /* 预期转 conflict */ }
  return p.id
}

// ── 冲突视图 ───────────────────────────────────────────────────────

test('冲突：批准时基线变了 → 转 conflict，绝不覆盖', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'c1', '候选正文\n第二行')
    assert.equal(R.getProposal(c.db, pid).status, 'conflict')
    assert.equal(store.getDoc(c.db, 'c1').body, '别人改的正文\n第二行', '**绝不能覆盖**')
  } finally { c.cleanup() }
})

test('冲突视图：给出结构化差异（不是纯文本）', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'c2', '候选正文\n第二行')
    const v = R.conflictView(c.db, pid)
    assert.ok(v.diff, '应有 diff')
    assert.ok(v.diff.stats, 'stats 应在')
    assert.ok(Array.isArray(v.diff.hunks), 'hunks 应是数组')
    assert.equal(v.current.changed, true, '应标明基线已变')
    assert.ok(v.current.body.includes('别人改的'))
    assert.ok(v.proposed.body.includes('候选'))
  } finally { c.cleanup() }
})

test('冲突视图：行内有词元级标记（面板能高亮）', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'c3', '候选正文\n第二行')
    const v = R.conflictView(c.db, pid)
    const rows = v.diff.hunks.flatMap((h) => h.rows ?? [])
    assert.ok(rows.length > 0, '应有变化行')
    const mod = rows.find((r) => r.type === 'mod')
    assert.ok(mod, '应识别为 mod（一行改一行）而不是一删一加')
    assert.ok(mod.leftTokens.some((t) => t.changed), '左侧应有变化词元')
    assert.ok(mod.rightTokens.some((t) => t.changed), '右侧应有变化词元')
  } finally { c.cleanup() }
})

test('冲突视图：不存在的候选报错', () => {
  const c = fresh()
  try {
    assert.throws(() => R.conflictView(c.db, 'no-such-id'), /没有候选/)
  } finally { c.cleanup() }
})

// ── 人工合并 ───────────────────────────────────────────────────────

test('合并：必须给人给的正文（空一律拒绝）', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'm1', '候选正文')
    // 传了 body 就当 merge，空正文必须拒
    assert.throws(() => R.resolveConflict(c.db, c.paths, pid, ''), /不允许空/)
    assert.throws(() => R.resolveConflict(c.db, c.paths, pid, '   '), /不允许空/)
    // 什么都不给（也没说 mode）→ 要求明确处理方式
    assert.throws(() => R.resolveConflict(c.db, c.paths, pid, undefined),
      /需要指定处理方式|不允许空/)
    // 明确说 merge 但没给正文 → 同样拒
    assert.throws(() => R.resolveConflict(c.db, c.paths, pid, { mode: 'merge' }), /不允许空/)
    // 拒绝后候选仍是 conflict，没被吃掉
    assert.equal(R.getProposal(c.db, pid).status, 'conflict')
  } finally { c.cleanup() }
})

test('冲突三模式：keep_current 保留当前正文、候选结为 rejected', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'k1', '候选正文\n第二行')
    const out = R.resolveConflict(c.db, c.paths, pid, { mode: 'keep_current', note: '看过两边' })
    assert.equal(out.mode, 'keep_current')
    assert.equal(out.changed, false, '**正文不该被改**')
    assert.equal(store.getDoc(c.db, 'k1').body, '别人改的正文\n第二行', '仍是别人的版本')
    assert.equal(R.getProposal(c.db, pid).status, 'rejected', '候选结为 rejected')
    assert.ok(R.logEntries(c.db, 20).some((l) => String(l.note).includes('keep_current')),
      '决策语义要在日志里留下')
  } finally { c.cleanup() }
})

test('冲突三模式：use_proposed 整体采用候选、结为 approved', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'k2', '候选正文\n第二行')
    const out = R.resolveConflict(c.db, c.paths, pid, { mode: 'use_proposed' })
    assert.equal(out.mode, 'use_proposed')
    assert.equal(out.changed, true)
    assert.equal(store.getDoc(c.db, 'k2').body, '候选正文\n第二行', '应换成候选正文')
    assert.equal(R.getProposal(c.db, pid).status, 'approved')
    assert.ok(R.logEntries(c.db, 20).some((l) => String(l.note).includes('use_proposed')))
  } finally { c.cleanup() }
})

test('冲突三模式：mode 非法被拒', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'k3', '候选')
    assert.throws(() => R.resolveConflict(c.db, c.paths, pid, { mode: '乱写', body: 'x' }),
      /需要指定处理方式/)
  } finally { c.cleanup() }
})

test('冲突三模式：模式清单与中文标签齐全', () => {
  assert.deepEqual(R.CONFLICT_MODES, ['keep_current', 'use_proposed', 'merge'])
  for (const m of R.CONFLICT_MODES) {
    assert.ok(R.CONFLICT_MODE_LABEL[m], `应有 ${m} 的中文说明`)
  }
})

test('合并：按人给的内容写入并结为 approved', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'm2', '候选正文\n第二行')
    const out = R.resolveConflict(c.db, c.paths, pid, '最终合并的正文\n第二行',
      { note: '人看过了', actor: 'tester' })
    assert.equal(out.merged, true)
    assert.equal(out.slug, 'm2')
    assert.equal(store.getDoc(c.db, 'm2').body, '最终合并的正文\n第二行')
    assert.equal(R.getProposal(c.db, pid).status, 'approved')
  } finally { c.cleanup() }
})

test('合并：先存快照（合并也可能出错，要能回退）', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'm3', '候选正文')
    const before = D.listVersions(c.db, 'm3').length
    R.resolveConflict(c.db, c.paths, pid, '合并结果')
    const after = D.listVersions(c.db, 'm3').length
    assert.ok(after > before, `应新增快照：${before} → ${after}`)
  } finally { c.cleanup() }
})

test('合并：只对 conflict 状态开放（pending 该走 approve）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'm4', '标题', '正文')
    const p = R.createProposal(c.db, 'update', { body: '新版' }, { targetSlug: 'm4' })
    assert.throws(() => R.resolveConflict(c.db, c.paths, p.id, '随便写'),
      /只有 conflict 状态/)
  } finally { c.cleanup() }
})

test('合并：写审核日志（注明是合并）', () => {
  const c = fresh()
  try {
    const pid = makeConflict(c, 'm5', '候选正文')
    R.resolveConflict(c.db, c.paths, pid, '合并结果', { note: '看过两边' })
    const logs = R.logEntries(c.db, 20)
    assert.ok(logs.some((l) => String(l.note ?? '').includes('合并')), '日志应注明合并')
  } finally { c.cleanup() }
})

test('合并：payload 里的 title/kind 一并生效', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'm6', '原标题', '正文')
    const p = R.createProposal(c.db, 'update',
      { body: '新正文', title: '改过的标题', kind: 'convention' }, { targetSlug: 'm6' })
    doc.body = '别人改的'
    store.writeDoc(c.db, c.paths, doc)
    try { R.approve(c.db, c.paths, p.id) } catch { /* conflict */ }
    R.resolveConflict(c.db, c.paths, p.id, '最终正文')
    const d = store.getDoc(c.db, 'm6')
    assert.equal(d.title, '改过的标题', '标题应更新')
    assert.equal(d.kind, 'convention', '类型应更新')
  } finally { c.cleanup() }
})

// ── 结构化版本 diff ────────────────────────────────────────────────

test('版本 diff：返回结构化数据（面板能画）', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'v1', '标题', '第一版内容')
    const stamps = D.listVersions(c.db, 'v1')
    assert.ok(stamps.length >= 1, '写文档时应自动存快照')
    const first = stamps[stamps.length - 1].stamp
    doc.body = '第二版内容'
    store.writeDoc(c.db, c.paths, doc)

    const d = D.structuredVersions(c.db, 'v1', first, '@now')
    assert.ok(d.hunks.length > 0)
    assert.ok(d.left.label.includes(first.slice(0, 4)), '左标签应是版本 stamp')
    assert.equal(d.right.label, '@now')
  } finally { c.cleanup() }
})

test('版本 diff：diffStat 返回 added/removed/changed 三项', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'v2', '标题', '甲\n乙\n丙')
    const first = D.listVersions(c.db, 'v2').slice(-1)[0].stamp
    doc.body = '甲\n乙改\n丙'
    store.writeDoc(c.db, c.paths, doc)
    const st = D.diffStat(c.db, 'v2', first)
    assert.equal(typeof st.added, 'number')
    assert.equal(typeof st.removed, 'number')
    assert.equal(typeof st.changed, 'number', '**应有 changed**（一行改一行 ≠ 一删一加）')
    assert.equal(st.changed, 1)
  } finally { c.cleanup() }
})

test('版本 diff：候选 vs 当前 的结构化对比', () => {
  const c = fresh()
  try {
    const d = D.structuredProposal(c.db, '当前内容\n第二行', '候选内容\n第二行')
    assert.equal(d.left.label, '当前（磁盘）')
    assert.equal(d.right.label, '候选')
    const rows = d.hunks.flatMap((h) => h.rows ?? [])
    assert.equal(rows[0].type, 'mod')
  } finally { c.cleanup() }
})

test('版本 diff：回退也是追加（历史不丢）', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'v3', '标题', '版本甲')
    const first = D.listVersions(c.db, 'v3').slice(-1)[0].stamp
    doc.body = '版本乙'
    store.writeDoc(c.db, c.paths, doc)
    const n1 = D.listVersions(c.db, 'v3').length

    const r = D.restore(c.db, c.paths, 'v3', first)
    assert.ok(r.recoveryPoint, '回退前应存恢复点')
    assert.equal(store.getDoc(c.db, 'v3').body, '版本甲', '应回到旧内容')
    assert.ok(D.listVersions(c.db, 'v3').length > n1, '**回退应追加新版本**，不是删除历史')
  } finally { c.cleanup() }
})

test('版本 diff：docvers 与 diffview 用同一套算法（不漂）', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'v4', '标题', 'a\nb\nc')
    const first = D.listVersions(c.db, 'v4').slice(-1)[0].stamp
    doc.body = 'a\nB\nc'
    store.writeDoc(c.db, c.paths, doc)

    const viaDocvers = D.diffStat(c.db, 'v4', first)
    const viaDiffview = D.structuredVersions(c.db, 'v4', first).stats
    assert.deepEqual(viaDocvers, viaDiffview, '两处应给同一结果')

    const text = D.diffText('a\nb', 'a\nB', 'x', 'y')
    assert.ok(text.includes('-b'), '文本版应含删除行')
    assert.ok(text.includes('+B'), '文本版应含新增行')
  } finally { c.cleanup() }
})
