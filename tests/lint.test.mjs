import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fresh, imp, SRC, REPO_ROOT } from './_helpers.mjs'
const ROOT = REPO_ROOT


test('清理：4 个未使用的 import 已移除', () => {
  const cases = [
    ['docvers.ts', 'diffLineCount'],
    ['review.ts', 'getSetting'],
  ]
  for (const [f, name] of cases) {
    const t = SRC(f)
    const n = (t.match(new RegExp('\\b' + name + '\\b', 'g')) || []).length
    assert.equal(n, 0, `${f} 里不该再出现 ${name}（只是 import 了从没用）`)
  }
})

test('清理：全仓 import 名都在文件里被用过（规则化）', async () => {
  // 递归收集 src/host 下全部 .ts（含 tools/ 与 routes/ 子目录）
  const files = []
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name)
      if (ent.isDirectory()) walk(full)
      else if (ent.name.endsWith('.ts')) files.push(path.relative(path.join(ROOT, 'src', 'host'), full))
    }
  }
  walk(path.join(ROOT, 'src', 'host'))
  const bad = []
  for (const f of files) {
    const t = SRC(f)
    const body = t.replace(/^import[\s\S]*?from\s*'[^']*'\n?/gm, '')
    for (const m of t.matchAll(/import\s*\{([^}]+)\}\s*from/g)) {
      for (const part of m[1].split(',')) {
        const k = part.trim().split(/\s+as\s+/).pop().trim()
        if (!k || k.startsWith('type ')) continue
        if (!new RegExp('\\b' + k.replace(/\$/g, '\\$') + '\\b').test(body)) bad.push(f + ' → ' + k)
      }
    }
  }
  assert.equal(bad.length, 0, '未使用的 import：\n' + bad.join('\n'))
})

test('④ 内部辅助：纯自用函数**不再 export**（避免误当对外 API）', async () => {
  const cases = [
    ['changes.js', 'hashFile'], ['changes.js', 'loadState'],
    ['incremental.js', 'itemIdentity'],
    ['docvers.js', 'getVersion'],
  ]
  for (const [f, name] of cases) {
    const m = await imp(f)
    assert.equal(m[name], undefined,
      f + '.' + name + ' 是纯内部辅助（跨文件 0 引用），不该 export')
  }
})
