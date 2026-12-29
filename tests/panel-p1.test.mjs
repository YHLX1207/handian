/**
 * 面板 P1（信息架构）回归：概览合并、版本与变更合并、审核筛选/全选、设置分组+搜索。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { clientSource, REPO_ROOT } from './_helpers.mjs'

const SRC = clientSource()
const partsDir = path.join(REPO_ROOT, 'src', 'client', 'parts')
const hasPart = (name) => fs.existsSync(path.join(partsDir, name))

test('标签元数据：概览排第一，版本与变更合并，不再有独立「统计」「变更」', () => {
  const ids = [...SRC.matchAll(/\{ id: '([a-z]+)', label: '([^']+)'/g)].map((m) => [m[1], m[2]])
  assert.equal(ids[0][0], 'overview', '第一个标签应是 overview')
  assert.ok(ids.some(([id, label]) => id === 'versions' && label === '版本与变更'), '应有「版本与变更」')
  assert.ok(!ids.some(([id]) => id === 'stats' || id === 'changes'), '不应再有独立 stats/changes')
})

test('概览页：KPI + 体检摘要 + 备份数，取 stats/scan/backups/storage', () => {
  assert.ok(hasPart('tab_overview.ts'))
  const t = fs.readFileSync(path.join(partsDir, 'tab_overview.ts'), 'utf8')
  assert.match(t, /知识条目/); assert.match(t, /体检摘要/); assert.match(t, /R19/); assert.match(t, /覆盖/)
  assert.match(t, /备份：/)
  for (const ep of ['/handian/api/stats', '/handian/api/scan', '/handian/api/backups']) assert.ok(t.includes(ep), '应取 ' + ep)
})

test('版本与变更页：版本历史 + 变更区块（记录基线 / 重置）', () => {
  const t = fs.readFileSync(path.join(partsDir, 'tab_versions.ts'), 'utf8')
  assert.match(t, /变更（内容哈希）/); assert.match(t, /记录基线/); assert.match(t, /重置/)
  assert.match(t, /判据是\*\*内容哈希\*\*/)
})

test('知识候选队列（审查页子视图）：筛选（关键词 + 动作类型）、全选、每行勾选框', () => {
  const t = fs.readFileSync(path.join(partsDir, 'tab_knowledge_review.ts'), 'utf8')
  assert.match(t, /reviewQuery/); assert.match(t, /reviewKind/); assert.match(t, /reviewChecked/)
  assert.match(t, /全部动作/); assert.match(t, /取消全选|全选 \(/)
  assert.match(t, /type: 'checkbox'/)
  assert.match(t, /显示 \$\{proposals\.length\} \/ \$\{proposalsAll\.length\} 条/)
})

test('设置页：分组（审核/注入/体检与回流/导入导出与备份）+ 搜索', () => {
  const t = fs.readFileSync(path.join(partsDir, 'tab_settings.ts'), 'utf8')
  for (const g of ['注入', '体检与回流', '导入导出与备份']) assert.ok(t.includes("'" + g + "'"), '应有分组 ' + g)
  assert.match(t, /settingsQuery/); assert.match(t, /搜索设置项/); assert.match(t, /aria-expanded/)
})
