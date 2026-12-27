import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT, leaf } from './_helpers.mjs'
const prep = await imp('prep.js')


test('B1 prep：原版语料里查不到的英文不再是空数组', () => {
  const c = fresh()
  try {
    // 成果文件里放一个「原版语料一定没有」的英文
    const file = path.join(c.root, '已上传', 'm.json')
    fs.writeFileSync(file, JSON.stringify({
      M: { ItemName: { k1: { OriginalText: 'Zzz Nonexistent Mod Item 9000', 'Translated_zh-CN': '某物' } } },
    }), 'utf8')
    // 回归：档案正文只是举例提到别的 mod 名，不应被当成本模组档案
    fs.mkdirSync(path.join(c.root, '40_模组档案'), { recursive: true })
    fs.writeFileSync(
      path.join(c.root, '40_模组档案', 'Other.md'),
      '---\nstatus: approved\n---\n# Other\n\n正文举例提到 m，但这不是本模组的档案。\n',
      'utf8',
    )
    const pack = prep.buildPrep(c.paths, path.join('已上传', 'm.json'))
    assert.ok(pack.vanilla.length > 0, '**必须产出条目**（早先循环里一次 push 都没有，恒空）')
    assert.ok(pack.vanilla.some((v) => v.en === 'Zzz Nonexistent Mod Item 9000'))
    assert.equal(pack.profiles.length, 0, '正文偶然提到 mod 名不应命中档案')
  } finally { c.cleanup() }
})

test('B2 prep：可复用译法默认就有值（不再要求 keepSelf）', () => {
  const c = fresh()
  try {
    const up = path.join(c.root, '已上传')
    fs.writeFileSync(path.join(up, 'a.json'), JSON.stringify({
      M: { G: { k1: { OriginalText: 'Shared Term', 'Translated_zh-CN': '共享术语' } } },
    }), 'utf8')
    fs.writeFileSync(path.join(up, 'b.json'), JSON.stringify({
      M: { G: { k1: { OriginalText: 'Shared Term', 'Translated_zh-CN': '共享术语' } } },
    }), 'utf8')

    const pack = prep.buildPrep(c.paths, path.join('已上传', 'a.json'))
    assert.ok(pack.reuse.count > 0, '**默认就要去找**（早先只在 keepSelf=true 时有值，而没人传它）')
    assert.equal(pack.reuse.samples[0].zh, '共享术语')
    assert.notEqual(pack.reuse.samples[0].from, 'a.json', '默认应排除本文件自指')
  } finally { c.cleanup() }
})

test('prep：只给 workshop id 也能在阶段目录里找到文件', () => {
  const f = fresh()
  try {
    fs.writeFileSync(
      path.join(f.root, '待审查', '新译', '9999999999.json'),
      JSON.stringify({ ModA: { UI: { k: leaf('Hello', '你好') } } }), 'utf8',
    )
    const got = prep.resolvePrepFile(f.paths, '9999999999.json')
    assert.ok(got.endsWith(path.join('待审查', '新译', '9999999999.json')),
      `应解析到待审查/新译，实际 ${got}`)
  } finally { f.cleanup() }
})

test('prep：相对子路径不被裸名搜索劫持', () => {
  const f = fresh()
  try {
    const got = prep.resolvePrepFile(f.paths, '待审查/新译/不存在.json')
    assert.ok(got.endsWith(path.join('待审查', '新译', '不存在.json')),
      '给了子路径就应原样拼，不去各阶段乱搜')
  } finally { f.cleanup() }
})
