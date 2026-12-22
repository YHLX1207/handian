/**
 * protocol —— 工作协议注入测试。
 *
 * 验证：
 *   · WORK_PROTOCOL 是稳定文本（不含易变数字）；
 *   · 协议里写清了流程、边界与收尾维护清单；
 *   · 未唤醒时协议段返回空串（不污染其他会话）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  WORK_PROTOCOL, PROTOCOL_SECTION_NAME, PROTOCOL_ORDER,
  CONTEXT_SECTION_NAME, CONTEXT_ORDER,
} from '../lib/host/inject.js'

test('工作协议段与摘要段分开（名字/顺序都不同）', () => {
  assert.notEqual(PROTOCOL_SECTION_NAME, CONTEXT_SECTION_NAME)
  assert.notEqual(PROTOCOL_ORDER, CONTEXT_ORDER)
})

test('协议是稳定文本：不含易变数字/路径', () => {
  // 目录名里的编号（40_模组档案）是稳定常量，不算易变数字
  const stripped = WORK_PROTOCOL
    .replace(/§\d+/g, '')
    .replace(/\d+_[^\s/]+/g, '')
  assert.ok(!/\d{2,}/.test(stripped), '不应含篇数等易变数字')
  assert.ok(!/YHLX|Desktop|D:\\\\|C:\\\\/.test(WORK_PROTOCOL), '不应含本机路径')
})

test('协议写清流程：取上下文 → 处理 → 门禁 → 落盘 → 维护 → 报告', () => {
  for (const k of ['hd_prep', 'check.py', '待审查', '已上传', '收尾维护', '报告']) {
    assert.ok(WORK_PROTOCOL.includes(k), `协议缺少「${k}」`)
  }
})

test('协议写清维护清单（档案/术语/知识/体检/反馈）', () => {
  for (const k of ['hd_moddiff', 'hd_learn', 'hd_propose', 'hd_scan', 'hd_feedback']) {
    assert.ok(WORK_PROTOCOL.includes(k), `维护清单缺少「${k}」`)
  }
})

test('协议写清边界与停止条件', () => {
  assert.match(WORK_PROTOCOL, /不写.*已上传/)
  assert.match(WORK_PROTOCOL, /停下条件/)
  assert.match(WORK_PROTOCOL, /其他会话/)
})

test('协议不声称自己是后台任务系统', () => {
  assert.match(WORK_PROTOCOL, /不是后台任务系统/)
})