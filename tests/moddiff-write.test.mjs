/**
 * 升级复核写出：POST /api/moddiff 把改过的译文写进新版本完整副本 → 待审查/新译。
 * 只改 edits 给出的 key；不覆盖旧文件；旧版本里已有的其它 key 原样保留。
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

const leaf = (en, zh) => ({ OriginalText: en, 'Translated_zh-CN': zh })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-mw-'))
  for (const d of ['待处理/新译', '待审查/新译', '已上传']) fs.mkdirSync(path.join(root, d), { recursive: true })
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识', '90_工具']) fs.mkdirSync(path.join(kb, d), { recursive: true })
  const paths = resolvePaths({ kbRoot: kb, projectRoot: root })
  fs.writeFileSync(path.join(root, '已上传', 'm.json'), JSON.stringify({ M: { UI: {
    k1: leaf('Battery', '电瓶'), k2: leaf('Same', '同'), k3: leaf('Gone', '没了'),
  } } }), 'utf8')
  fs.writeFileSync(path.join(root, '待处理', '新译', 'm.json'), JSON.stringify({ M: { UI: {
    k1: leaf('Hand Battery', '电瓶'), k2: leaf('Same', '同'), k4: leaf('Fresh', ''),
  } } }), 'utf8')
  const db = openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

test('POST /api/moddiff：写出新版本副本，只改 edits 里的 key', async () => {
  const c = fixture()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/moddiff' && r.method === 'POST')
    assert.ok(post, '应有 POST /handian/api/moddiff')
    const out = await post.handler({}, {
      old: '已上传/m.json', new: '待处理/新译/m.json',
      edits: { k1: '手持电池', k4: '新鲜' },
    })
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(out.applied, 2, 'k1 与 k4 各改一次')
    const written = JSON.parse(fs.readFileSync(out.output, 'utf8'))
    assert.equal(written.M.UI.k1['Translated_zh-CN'], '手持电池', '英文变了的 key 写入新译文')
    assert.equal(written.M.UI.k4['Translated_zh-CN'], '新鲜', '新增 key 写入新译文')
    assert.equal(written.M.UI.k2['Translated_zh-CN'], '同', '未改的 key 原样保留')
    assert.equal(written.M.UI.k1.OriginalText, 'Hand Battery', '原文来自新版本')
    assert.ok(out.output.includes(path.join('待审查', '新译')), '写到 待审查/新译')
    // 旧文件不被改动
    const oldStill = JSON.parse(fs.readFileSync(path.join(c.root, '已上传', 'm.json'), 'utf8'))
    assert.equal(oldStill.M.UI.k1['Translated_zh-CN'], '电瓶', '已上传 的旧文件不能动')
  } finally { c.cleanup() }
})

test('POST /api/moddiff：已存在同名输出时不覆盖（加 _校对 后缀）', async () => {
  const c = fixture()
  try {
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'm.json'), '{"keep":true}', 'utf8')
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/moddiff' && r.method === 'POST')
    const out = await post.handler({}, { old: '已上传/m.json', new: '待处理/新译/m.json', edits: { k1: '手持电池' } })
    assert.equal(out.ok, true)
    assert.ok(out.output.endsWith('m_校对.json'), '应加 _校对 后缀，实际 ' + out.output)
    assert.equal(JSON.parse(fs.readFileSync(path.join(c.root, '待审查', '新译', 'm.json'), 'utf8')).keep, true, '原文件不能被覆盖')
  } finally { c.cleanup() }
})

test('POST /api/moddiff：edits 里不存在的 key 被忽略并报告', async () => {
  const c = fixture()
  try {
    const routes = buildRoutes(() => ({ db: c.db, paths: c.paths, config: {} }), undefined)
    const post = routes.find((r) => r.path === '/handian/api/moddiff' && r.method === 'POST')
    const out = await post.handler({}, { old: '已上传/m.json', new: '待处理/新译/m.json', edits: { nope: 'x', k1: '手持电池' } })
    assert.equal(out.ok, true)
    assert.deepEqual(out.unknown, ['nope'])
    assert.equal(out.applied, 1)
  } finally { c.cleanup() }
})
