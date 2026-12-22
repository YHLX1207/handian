/**
 * 端到端冒烟：用真实知识库与真实文件跑一遍 runAuto。
 *
 * 不调 LLM（干跑、确定性模式），验证：
 *   · TM 能否从既有项目里找到复用
 *   · 不变量/语感能否跑通
 *   · check.py 能否被正确调用
 *   · 护照是否可读
 *
 * 路径从环境变量/位置指针取，**不写死本机路径**（换机器自动跳过）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolvePaths } from '../lib/host/paths.js'
import { runAuto, buildTm, renderPassport } from '../lib/host/automode.js'

function loadPointer() {
  try {
    const f = path.join(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'), 'handian-location.json')
    return JSON.parse(fs.readFileSync(f, 'utf8'))
  } catch {
    return {}
  }
}

const pointer = loadPointer()
const PROJECT = process.env.HD_PROJECT_ROOT || pointer.projectRoot || ''
const KB = process.env.HD_KB_ROOT || pointer.kbRoot || path.join(os.homedir(), '.dsh', 'handian')
const hasProject = Boolean(PROJECT) && fs.existsSync(PROJECT)

/** 找一个当前真实存在的输入文件（新译优先，兼容旧路径）。 */
function findSource() {
  for (const rel of ['待处理/新译', '待汉化']) {
    const dir = path.join(PROJECT, rel)
    try {
      const name = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.json'))
      if (name) return `${rel}/${name}`
    } catch { /* 目录不存在 */ }
  }
  return ''
}

const source = hasProject ? findSource() : ''

test('runAuto 端到端（真实文件，不写盘）', { skip: !source }, async () => {
  const p = resolvePaths({ projectRoot: PROJECT, kbRoot: KB })
  const r = await runAuto(p, {
    file: source,
    dryRun: true,
    }, { now: () => '2026-12-09T00:00:00.000Z' })

  // 基本结构
  assert.ok(r.passport.entries > 0)
  assert.equal(r.passport.written, false)
  assert.equal(r.output, null)

  // check.py 必须真的跑成（这验证了 python 调用链）
  assert.notEqual(r.passport.checkOk, null,
    'check.py 根本没跑成：' + r.passport.checkDetail)

  // 护照可渲染
  const txt = renderPassport(r.passport)
  assert.match(txt, /体检护照/)
  assert.match(txt, /安全边界/)

  console.log('--- 端到端结果 ---')
  console.log('条目', r.passport.entries, '原本为空', r.passport.empty)
  console.log('填入', r.passport.filled, '修正', r.passport.fixed, '转人工', r.passport.blocked)
  console.log('不变量', JSON.stringify(r.passport.invariants))
  console.log('语感', JSON.stringify(r.passport.style))
  console.log('check', r.passport.checkOk, r.passport.checkDetail)
})

test('buildTm 能从项目里读到既有译文', { skip: !source }, () => {
  const p = resolvePaths({ projectRoot: PROJECT, kbRoot: KB })
  const tm = buildTm(p, path.join(PROJECT, source))
  assert.ok(tm.size > 1000, `TM 太小：${tm.size}`)
  assert.ok(tm.has('Heater') || tm.size > 5000)
  console.log('TM 条目数', tm.size)
})

test('文件不存在时报 NOT_FOUND', { skip: !hasProject }, async () => {
  const p = resolvePaths({ projectRoot: PROJECT, kbRoot: KB })
  await assert.rejects(
    () => runAuto(p, { file: '待处理/新译/不存在的文件.json' }, {}),
    /文件不存在/,
  )
})
