import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'
const searchMod = await imp('search.js')
const store = await imp('store.js')

function mkDoc(slug, extra = {}) {
  return {
    id: slug, slug, title: slug, kind: 'issue', status: 'approved',
    verifyState: 'observed', confidence: 'medium', tags: [], parent: '', path: '',
    body: '正文', sources: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    ...extra,
  }
}


test('A2 检索：高权重知识不会因命中数超限被截掉', () => {
  const c = fresh()
  try {
    // 200 篇低权重（todo/low）+ 1 篇最高权重（convention/high），全部含关键词
    for (let i = 0; i < 200; i++) {
      store.writeDoc(c.db, c.paths, mkDoc(`todo-${i}`, { kind: 'todo', confidence: 'low', body: '关键词' }), { snapshot: false })
    }
    store.writeDoc(c.db, c.paths, mkDoc('zzz-convention', { kind: 'convention', confidence: 'high', body: '关键词' }), { snapshot: false })

    const hits = searchMod.search(c.db, '关键词', {}, 10)
    assert.equal(hits.length, 10)
    assert.ok(
      hits.some((h) => h.doc.slug === 'zzz-convention'),
      '最高权重的那篇必须在结果里（早先被 SQL 的 LIMIT 40 提前截掉）',
    )
    assert.equal(hits[0].doc.slug, 'zzz-convention', '权重最高的应排第一')
  } finally { c.cleanup() }
})

test('A2 检索：sort=title / updated 也仍然可用', () => {
  const c = fresh()
  try {
    store.writeDoc(c.db, c.paths, mkDoc('b-doc', { title: 'B' }), { snapshot: false })
    store.writeDoc(c.db, c.paths, mkDoc('a-doc', { title: 'A' }), { snapshot: false })
    const byTitle = searchMod.search(c.db, '', {}, 10, 'title')
    assert.deepEqual(byTitle.map((h) => h.doc.slug), ['a-doc', 'b-doc'])
    const byUpdated = searchMod.search(c.db, '', {}, 10, 'updated')
    assert.equal(byUpdated.length, 2)
  } finally { c.cleanup() }
})
