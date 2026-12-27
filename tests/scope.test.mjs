import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'


test('作用域：库外会话 —— 检索类返回空，指名访问类抛 403', async () => {
  const idx = await imp('index.js')
  const { registerTools } = await imp('tools.js')
  const { ScopeError } = await imp('scope.js')
  const rt = idx.getRuntime({})
  // CI/新机器上库是空的：没有可检索内容时跳过（作用域逻辑本身由其它用例覆盖）
  if (rt.db.prepare('SELECT COUNT(*) AS c FROM docs').get().c === 0) {
    idx.resetRuntime()
    return
  }
  const tools = {}
  registerTools({ register: (t) => { tools[t.name] = t; return () => { } } }, () => rt)

  const inside = { agent: { session: { header: { cwd: rt.paths.projectRoot } } } }
  const outside = { agent: { session: { header: { cwd: 'C:/definitely/not/this/project' } } } }
  try {
    // ① 项目内：正常返回
    const okAsk = await tools['hd_ask'].execute({ query: '空格' }, inside)
    assert.equal(okAsk.outside, undefined, '项目内不应被标记为库外')
    assert.ok((okAsk.total ?? 0) > 0, '项目内应能检索到结果')

    // ② 库外：检索类返回空 + 一行说明，**不抛错**
    const emptyAsk = await tools['hd_ask'].execute({ query: '空格' }, outside)
    assert.equal(emptyAsk.outside, true, 'hd_ask 应标为库外')
    assert.equal(emptyAsk.total, 0, 'hd_ask 库外应返回 0 条')
    assert.deepEqual(emptyAsk.results, [], 'hd_ask 库外不应返回内容')
    assert.ok(String(emptyAsk.note).includes('不在汉化项目内'), '应说明原因')

    // ③ 库外：指名访问类**抛 SCOPE_FORBIDDEN**
    for (const name of ['hd_get', 'hd_prep', 'hd_propose']) {
      await assert.rejects(
        () => tools[name].execute({ slug: 'x', file: 'x', title: 'x', body: 'x', sources: [] }, outside),
        (e) => e instanceof ScopeError || e.code === 'SCOPE_FORBIDDEN',
        `${name} 在库外应抛 SCOPE_FORBIDDEN`,
      )
    }

    // ④ 不传 exec（测试/脚本直接调）：**不拦**，交给工具自身处理
    const noExec = await tools['hd_ask'].execute({ query: '空格' })
    assert.equal(noExec.outside, undefined, '无 exec 时不做作用域拦截')
  } finally { idx.resetRuntime() }
})
