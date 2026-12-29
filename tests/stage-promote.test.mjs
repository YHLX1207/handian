/**
 * 校对通过 → 待上传：stage/list 与 stage/promote。
 *
 * 门禁是 check.py（stub 一个只返回 summary 的脚本）；0 error 才移动，否则原地不动。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const LIB = path.join(process.cwd(), 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))
const { buildRoutes } = await imp('route.js')
const { resolvePaths } = await imp('paths.js')
const { openDb, closeDb } = await imp('db/db.js')

function makeCheck(kb, errors) {
  const dir = path.join(kb, '90_工具')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'check.py'),
    'import json\nprint(json.dumps({"summary":{"error":' + errors + '},"results":[]}))\n', 'utf8')
}

function fixture(errors = 0) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-sp-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) fs.mkdirSync(path.join(kb, d), { recursive: true })
  for (const d of ['待处理/新译', '待处理/回流', '待审查/新译', '待审查/回流', '待上传', '已上传']) fs.mkdirSync(path.join(root, d), { recursive: true })
  makeCheck(kb, errors)
  const paths = resolvePaths({ kbRoot: kb, projectRoot: root })
  const db = openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

test('stage/list：只列允许阶段，返回 JSON 文件', () => {
  const c = fixture()
  try {
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'a.json'), '{"a":1}', 'utf8')
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'b.txt'), 'x', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const get = routes.find((r) => r.path === '/handian/api/stage/list' && r.method === 'GET')
    const out = get.handler({ query: { stage: '待审查/新译' } })
    assert.equal(out.ok, true)
    assert.deepEqual(out.files.map((f) => f.name), ['a.json'])
    const up = get.handler({ query: { stage: '已上传' } })
    assert.equal(up.ok, true, '已上传 允许只读列出')
    const bad = get.handler({ query: { stage: '../../etc' } })
    assert.equal(bad.ok, false, '不允许越界阶段')
  } finally { c.cleanup() }
})

test('stage/promote：check.py 0 error → 移动到 待上传', () => {
  const c = fixture(0)
  try {
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'm.json'), '{"a":1}', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/stage/promote' && r.method === 'POST')
    const out = post.handler({}, { file: '待审查/新译/m.json' })
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.moved, true)
    assert.equal(out.gate.ok, true)
    assert.ok(fs.existsSync(path.join(c.root, '待上传', 'm.json')), '应进入 待上传')
    assert.ok(!fs.existsSync(path.join(c.root, '待审查', '新译', 'm.json')), '待审查 应移除')
  } finally { c.cleanup() }
})

test('stage/promote：check.py 有 error → 不移动', () => {
  const c = fixture(2)
  try {
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'm.json'), '{"a":1}', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/stage/promote' && r.method === 'POST')
    const out = post.handler({}, { file: '待审查/新译/m.json' })
    assert.equal(out.ok, false)
    assert.equal(out.code, 'CHECK_FAILED')
    assert.ok(fs.existsSync(path.join(c.root, '待审查', '新译', 'm.json')), '失败要留在原地')
    assert.ok(!fs.existsSync(path.join(c.root, '待上传', 'm.json')))
  } finally { c.cleanup() }
})

test('stage/promote：目标同名不同内容 → 拒绝覆盖', () => {
  const c = fixture(0)
  try {
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'm.json'), '{"a":1}', 'utf8')
    fs.writeFileSync(path.join(c.root, '待上传', 'm.json'), '{"a":2}', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/stage/promote' && r.method === 'POST')
    const out = post.handler({}, { file: '待审查/新译/m.json' })
    assert.equal(out.ok, false)
    assert.equal(out.code, 'TARGET_EXISTS')
    assert.equal(fs.readFileSync(path.join(c.root, '待上传', 'm.json'), 'utf8'), '{"a":2}', '目标不能被覆盖')
  } finally { c.cleanup() }
})

test('moddiff/pairs：待审核（待审查）自动配同名基准（待处理原文优先，其次已上传）', () => {
  const c = fixture()
  try {
    for (const d of ['待处理/新译', '待审查/新译']) fs.mkdirSync(path.join(c.root, d), { recursive: true })
    fs.writeFileSync(path.join(c.root, '已上传', 'a.json'), '{"a":1}', 'utf8')
    fs.writeFileSync(path.join(c.root, '待处理', '新译', 'a.json'), '{"a":0}', 'utf8')
    fs.writeFileSync(path.join(c.root, '待处理', '新译', 'b.json'), '{"b":1}', 'utf8')
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'a.json'), '{"a":2}', 'utf8')
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'c.json'), '{"c":1}', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const get = routes.find((r) => r.path === '/handian/api/moddiff/pairs' && r.method === 'GET')
    const out = get.handler({ query: {} })
    assert.equal(out.ok, true)
    const byName = Object.fromEntries(out.pairs.map((p) => [p.name, p]))
    assert.deepEqual(Object.keys(byName).sort(), ['a.json', 'c.json'], '列出待审查里的待审核文件')
    assert.equal(byName['a.json'].new, '待审查/新译/a.json')
    assert.equal(byName['a.json'].old, '待处理/新译/a.json', '基准优先取待处理原文')
    assert.equal(byName['c.json'].old, '', '没有同名基准时 old 为空（只审译文）')
  } finally { c.cleanup() }
})
