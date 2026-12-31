/**
 * changes（变更检测）测试。
 *
 * 判据是内容哈希（不是修改时间）；git 可用时作为加成。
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
const CH = await imp('changes.js')
const S = await imp('settings.js')

function freshKb(name = '知识库') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-x-'))
  const kb = path.join(root, name)
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  // ⚠️ **必须显式给 projectRoot**。
  // 实测事故：`projectRoot` 早先从全局位置指针（`~/.dsh/handian-location.json`）
  // 取，于是测试里 `path.join(P.projectRoot(c.paths), '已上传')`
  // 解析成了**真实项目**，测试写入了 6 个垃圾文件（100.json/200.json/b.json…）
  // 到真实译文目录。虽然 `resolvePaths` 现在「显式 kbRoot 时不看指针」，
  // 这里再显式钉住，双保险。
  const paths = P.resolvePaths({ kbRoot: kb, projectRoot: root })
  P.ensureDirs(paths)
  // 兜底断言：项目根必须在临时目录内，绝不允许指向真实项目
  if (!paths.projectRoot.startsWith(root)) {
    throw new Error(`测试夹具异常：projectRoot 跑出临时目录 → ${paths.projectRoot}`)
  }
  return { root, kb, paths }
}

function fresh(name) {
  const base = freshKb(name)
  const db = dbMod.openDb(base.paths.dbPath)
  return {
    ...base, db,
    cleanup: () => { dbMod.closeDb(); fs.rmSync(base.root, { recursive: true, force: true }) },
  }
}

function put(ctx, slug, title, body) {
  const doc = {
    id: slug, slug, title, kind: 'convention', status: 'approved',
    verifyState: 'observed', confidence: 'high', tags: [], parent: '', path: '', body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  store.writeDoc(ctx.db, ctx.paths, doc)
  return doc
}

// ── changes ────────────────────────────────────────────────────────

test('changes：首次快照把现有文件当基线（不是全算新增）', () => {
  const c = fresh()
  try {
    // 造一个成果文件
    const rdir = path.join(P.projectRoot(c.paths), '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    fs.writeFileSync(path.join(rdir, '100.json'), '{"a":1}', 'utf8')
    const d1 = CH.snapshot(c.paths)
    assert.ok(d1.total >= 1)
    // 基线已在磁盘
    assert.ok(fs.existsSync(path.join(c.paths.derivedDir, 'changes.json')))
  } finally { c.cleanup() }
})

test('changes：改内容能被检出，改回即消失（哈希判据不是时间）', () => {
  const c = fresh()
  try {
    const rdir = path.join(P.projectRoot(c.paths), '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    const f = path.join(rdir, '200.json')
    fs.writeFileSync(f, '{"a":1}', 'utf8')
    CH.snapshot(c.paths)

    const orig = fs.readFileSync(f)
    fs.writeFileSync(f, '{"a":2}', 'utf8')
    const d = CH.peek(c.paths)
    assert.equal(d.changed.length, 1)
    assert.ok(d.changed[0].endsWith('200.json'))

    fs.writeFileSync(f, orig)
    assert.equal(CH.peek(c.paths).changed.length, 0, '内容改回来就不算变')
  } finally { c.cleanup() }
})

test('changes：peek 不改检查点（面板刷新不该移动基线）', () => {
  const c = fresh()
  try {
    const rdir = path.join(P.projectRoot(c.paths), '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    fs.writeFileSync(path.join(rdir, '300.json'), '{}', 'utf8')
    CH.snapshot(c.paths)
    const at1 = CH.stats(c.paths).at

    fs.writeFileSync(path.join(rdir, '301.json'), '{}', 'utf8')
    CH.peek(c.paths)
    assert.equal(CH.stats(c.paths).at, at1, '**peek 不该写快照**')

    CH.snapshot(c.paths)
    assert.notEqual(CH.stats(c.paths).at, at1, 'snapshot 才写')
  } finally { c.cleanup() }
})

test('changes：新增与删除都能检出', () => {
  const c = fresh()
  try {
    const rdir = path.join(P.projectRoot(c.paths), '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    fs.writeFileSync(path.join(rdir, 'a.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(rdir, 'b.json'), '{}', 'utf8')
    CH.snapshot(c.paths)

    fs.rmSync(path.join(rdir, 'a.json'))
    fs.writeFileSync(path.join(rdir, 'c.json'), '{}', 'utf8')
    const d = CH.peek(c.paths)
    assert.equal(d.removed.length, 1)
    assert.ok(d.removed[0].endsWith('a.json'))
    assert.equal(d.added.length, 1)
    assert.ok(d.added[0].endsWith('c.json'))
  } finally { c.cleanup() }
})

test('changes：reset 清空检查点', () => {
  const c = fresh()
  try {
    CH.snapshot(c.paths)
    assert.ok(CH.stats(c.paths).files >= 0)
    CH.reset(c.paths)
    assert.equal(CH.stats(c.paths).files, 0)
  } finally { c.cleanup() }
})

test('changes：gitState 在非 git 环境下安静降级（不抛）', () => {
  const c = fresh()
  try {
    let g
    assert.doesNotThrow(() => { g = CH.gitState(c.paths) }, '**没有 git 也不能抛**')
    assert.equal(typeof g.available, 'boolean')
    if (!g.available) {
      assert.equal(g.head, '')
      assert.deepEqual(g.dirty, [])
    }
  } finally { c.cleanup() }
})

test('changes：peek / snapshot 都带 git 加成信息', () => {
  const c = fresh()
  try {
    const p1 = CH.peek(c.paths)
    assert.ok(p1.git, 'peek 应带 git 字段')
    assert.equal(typeof p1.git.available, 'boolean')
    const p2 = CH.snapshot(c.paths)
    assert.ok(p2.git, 'snapshot 应带 git 字段')
  } finally { c.cleanup() }
})

test('changes：**git 不参与判定** —— 判据仍是内容哈希', () => {
  const c = fresh()
  try {
    const d = CH.peek(c.paths)
    // 非 git 环境下 mode 必须是 hash；是 git 环境也不改「按内容判」这个事实
    if (!d.git?.available) {
      assert.equal(d.mode, 'hash', '没有 git 时判据是 hash')
    }
    // 无论如何，added/changed/removed 都由哈希算出，不会来自 git
    const d2 = CH.snapshot(c.paths)
    assert.equal(d2.dirty, d2.added.length + d2.changed.length + d2.removed.length,
      '脏计数应等于三项之和（来自哈希比较）')
  } finally { c.cleanup() }
})

test('changes：git 不可用时回落哈希（不因没有 git 而失效）', () => {
  const c = fresh()
  try {
    // 临时目录不是 git 仓库
    const d = CH.snapshot(c.paths)
    assert.equal(d.mode, 'hash', '没用 git 时判据应是 hash')
    assert.equal(typeof CH.stats(c.paths).gitAvailable, 'boolean')
  } finally { c.cleanup() }
})
