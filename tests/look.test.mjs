import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'
const lookMod = await imp('look.js')


test('B13 术语：回流刚入库（未 build）的词，look 也认得', () => {
  const c = fresh()
  try {
    // 只写人工源头，不写生成物（模拟「刚入库、还没跑 build.py」）
    fs.writeFileSync(path.join(c.kb, '20_术语库', 'terms_manual.csv'),
      'en,domain,zh,type,scope,aliases,forbidden,note,status\n' +
      'Test Term X,,测试术语X,misc,mod,,,回流,approved\n', 'utf8')
    const r = lookMod.look(c.paths, 'Test Term X')
    assert.ok(r.terms.length > 0, '**look 必须能看到未 build 的人工术语**（早先只读 terms.csv → 0 条）')
    assert.equal(r.terms[0].zh, '测试术语X')
  } finally { c.cleanup() }
})
