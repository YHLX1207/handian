import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'
const { resolveGitRoot } = await imp('paths.js')


test('gitRoot：优先选含阶段目录的仓库（译文仓库），不是插件仓库', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-git-'))
  try {
    // 模拟：插件仓库（有 .git，无阶段目录）
    const plugin = path.join(root, '_系统', '插件源码', 'handian')
    fs.mkdirSync(path.join(plugin, '.git'), { recursive: true })
    // 模拟：译文仓库（有 .git 且有 待审查/已上传）
    const repo = path.join(root, '_系统', '发布副本', 'project')
    fs.mkdirSync(path.join(repo, '.git'), { recursive: true })
    fs.mkdirSync(path.join(repo, '待审查'), { recursive: true })
    fs.mkdirSync(path.join(repo, '已上传'), { recursive: true })

    const got = resolveGitRoot({}, root)
    assert.equal(got, repo, `应选译文仓库，实际 ${got}`)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('gitRoot：显式配置优先于自动发现', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-git2-'))
  try {
    const other = path.join(root, 'custom')
    fs.mkdirSync(path.join(other, '.git'), { recursive: true })
    const got = resolveGitRoot({ gitRoot: other }, root)
    assert.equal(got, other)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
