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


test('look：排除自指文件（评审当前文件不拿自己的译文当先例）', () => {
  const c = fresh()
  try {
    const root = c.root
    fs.mkdirSync(path.join(root, '待审查', '新译'), { recursive: true })
    fs.writeFileSync(path.join(root, '待审查', '新译', 'a.json'),
      JSON.stringify({ M: { Recipes: { k1: { OriginalText: 'Test Thing X', 'Translated_zh-CN': '测试物X' } } } }), 'utf8')
    const r1 = lookMod.look(c.paths, 'Test Thing X')
    assert.equal(r1.ours.length, 1, '不排除时应看到自己的译文')
    const self = path.join(root, '待审查', '新译', 'a.json')
    const r2 = lookMod.look(c.paths, 'Test Thing X', { excludeFile: self })
    assert.equal(r2.ours.length, 0, '排除后不应把自己的译文算作先例')
    assert.ok((r2.excludedFiles || []).length >= 1)
  } finally { c.cleanup() }
})

test('look：三源无依据时给出相关规范/裁决（知识文档层证据）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '50_知识', 'ammo-box-rule.md'),
      '---\ntitle: 弹药容器统一格式\n---\n## 结论\nAmmo box 统一写作 弹药装盒。\n', 'utf8')
    const r = lookMod.look(c.paths, 'Put 7.62 Ammo in a Box (20)')
    assert.ok((r.kb || []).length >= 1, '应按 ammo/box 命中知识文档')
    assert.match(r.verdict, /相关规范|裁决|弹药容器/)
  } finally { c.cleanup() }
})


test('look：多词查询的模糊匹配要求内容词有交集（不把 Raider vehicle chance 当成 Raider Canteen 的先例）', () => {
  const c = fresh()
  try {
    fs.mkdirSync(path.join(c.root, '已上传'), { recursive: true })
    fs.writeFileSync(path.join(c.root, '已上传', 'other.json'),
      JSON.stringify({ M: { X: {
        a: { OriginalText: 'Raider vehicle chance', 'Translated_zh-CN': '掠夺者载具概率' },
        b: { OriginalText: 'provider count', 'Translated_zh-CN': '提供者数' },
        c: { OriginalText: 'Raider storage chance', 'Translated_zh-CN': '掠夺者储物概率' },
      } } }), 'utf8')
    const r = lookMod.look(c.paths, 'Raider Canteen')
    assert.equal(r.ours.length, 0, 'canteen 与这些英文没有内容词交集，不该算模糊命中')
  } finally { c.cleanup() }
})

test('look：整句无精确命中但组成词有原版对照时给出词级证据（canteen → 水壶）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '30_语料', 'ref_paired.jsonl'),
      JSON.stringify({ en: 'Canteen', zh: '军用水壶' }) + '\n' +
      JSON.stringify({ en: 'Canteen', zh: '水壶' }) + '\n' +
      JSON.stringify({ en: 'Bark Canteen', zh: '树皮水壶' }) + '\n', 'utf8')
    fs.mkdirSync(path.join(c.root, '已上传'), { recursive: true })
    fs.writeFileSync(path.join(c.root, '已上传', 'other.json'),
      JSON.stringify({ M: { X: { a: { OriginalText: 'Bark Canteen', 'Translated_zh-CN': '树皮水壶' } } } }), 'utf8')
    const r = lookMod.look(c.paths, 'Raider Canteen')
    assert.ok((r.components || []).some((x) => x.token === 'canteen' && /水壶/.test(x.zh)), '应给 canteen 的词级原版对照')
    assert.match(r.text || lookMod.renderLook(r), /组成词的原版对照/)
    assert.match(r.verdict, /组成词|词级/)
  } finally { c.cleanup() }
})


test('look：缓存随文件变化失效（改了阶段文件/语料后结果更新）', async () => {
  const c = fresh()
  try {
    fs.writeFileSync(path.join(c.kb, '30_语料', 'ref_paired.jsonl'),
      JSON.stringify({ en: 'Cache Probe', zh: '缓存探针' }) + '\n', 'utf8')
    const r1 = lookMod.look(c.paths, 'Cache Probe')
    assert.ok(r1.vanilla.some((x) => x.zh === '缓存探针'), '首次应命中')
    // 改语料：缓存应按 mtime/size 失效
    await new Promise((r) => setTimeout(r, 30))
    fs.writeFileSync(path.join(c.kb, '30_语料', 'ref_paired.jsonl'),
      JSON.stringify({ en: 'Cache Probe', zh: '缓存探针改' }) + '\n', 'utf8')
    const r2 = lookMod.look(c.paths, 'Cache Probe')
    assert.ok(r2.vanilla.some((x) => x.zh === '缓存探针改'), '改语料后应重新读取')
    assert.ok(!r2.vanilla.some((x) => x.zh === '缓存探针'), '旧值不应残留')
    // 改阶段文件：ours 应按 mtime/size 失效
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'x.json'),
      JSON.stringify({ M: { Recipes: { k1: { OriginalText: 'Own Probe', 'Translated_zh-CN': '我们的旧' } } } }), 'utf8')
    const r3 = lookMod.look(c.paths, 'Own Probe')
    assert.ok(r3.ours.some((x) => x.zh === '我们的旧'))
    await new Promise((r) => setTimeout(r, 30))
    fs.writeFileSync(path.join(c.root, '待审查', '新译', 'x.json'),
      JSON.stringify({ M: { Recipes: { k1: { OriginalText: 'Own Probe', 'Translated_zh-CN': '我们的新' } } } }), 'utf8')
    const r4 = lookMod.look(c.paths, 'Own Probe')
    assert.ok(r4.ours.some((x) => x.zh === '我们的新'), '改阶段文件后应重新读取')
  } finally { c.cleanup() }
})
