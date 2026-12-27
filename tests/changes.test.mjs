import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'


test('bug1：`changedSince` 已删除（文档说只读、实现却写盘）', async () => {
  const ch = await imp('changes.js')
  assert.equal(ch.changedSince, undefined,
    'changedSince 必须删掉 —— 它注释写「不更新快照」但调 snapshot() → saveState() 写盘')
})

test('bug1：只读版 `peek` 仍在，且**真的不写**快照', async () => {
  const ch = await imp('changes.js')
  assert.equal(typeof ch.peek, 'function', 'peek 是只读版本，必须留')
  const c = fresh()
  try {
    // 首次 peek：还没有基线
    const before = fs.existsSync(path.join(c.paths.derivedDir, 'changes.json'))
    ch.peek(c.paths)
    const after = fs.existsSync(path.join(c.paths.derivedDir, 'changes.json'))
    assert.equal(before, after,
      '**peek 不该创建 changes.json** —— 它承诺无副作用')
  } finally { c.cleanup() }
})

test('bug1：`snapshot` 才是写快照的那个（对照）', async () => {
  const ch = await imp('changes.js')
  const c = fresh()
  try {
    const f = path.join(c.paths.derivedDir, 'changes.json')
    assert.equal(fs.existsSync(f), false, '前置：还没有基线')
    ch.snapshot(c.paths)
    assert.equal(fs.existsSync(f), true, 'snapshot 应写出基线')
  } finally { c.cleanup() }
})
