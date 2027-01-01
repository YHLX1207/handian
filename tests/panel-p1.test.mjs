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
  assert.match(t, /判据是内容哈希/)
})

test('知识候选队列（审查页子视图）：筛选（关键词 + 动作类型）、全选、每行勾选框', () => {
  const t = fs.readFileSync(path.join(partsDir, 'tab_knowledge_review.ts'), 'utf8')
  assert.match(t, /reviewQuery/); assert.match(t, /reviewKind/); assert.match(t, /reviewChecked/)
  assert.match(t, /全部动作/); assert.match(t, /取消全选|全选 \(/)
  assert.match(t, /type: 'checkbox'/)
  assert.match(t, /显示 \$\{proposals\.length\} \/ \$\{proposalsAll\.length\} 条/)
  // 排序：创建时间 / 标题 / 目标 / 动作 + 升降序
  assert.match(t, /reviewSort/); assert.match(t, /最近创建/); assert.match(t, /pCreated/); assert.match(t, /aria-pressed/)
  const panel = fs.readFileSync(path.join(partsDir, '08_panel.ts'), 'utf8')
  assert.match(panel, /const \[reviewSort, setReviewSort\] = useState\('created'\)/)
  assert.match(panel, /const \[reviewSortDir, setReviewSortDir\] = useState\('desc'\)/)
})

test('其它列表也补齐排序：回流候选 / 备份 / 模组档案 / 体检发现 / 规则对照 / 界面域 / 版本历史', () => {
  const read = (n) => fs.readFileSync(path.join(partsDir, n), 'utf8')
  const learn = read('tab_learn.ts')
  assert.match(learn, /learnSort/); assert.match(learn, /按出现次数/); assert.match(learn, /按英文/); assert.match(learn, /sortedCandidates/)
  const settings = read('tab_settings.ts')
  assert.match(settings, /backupSort/); assert.match(settings, /按大小/); assert.match(settings, /按名称/)
  const mod = read('tab_mod.ts')
  assert.match(mod, /modSort/); assert.match(mod, /按状态/); assert.match(mod, /sortedItems/)
  const scan = read('tab_scan.ts')
  assert.match(scan, /scanSort/); assert.match(scan, /按严重度/); assert.match(scan, /rulesSort/); assert.match(scan, /按级别/); assert.match(scan, /domSort/); assert.match(scan, /按次数/)
  const versions = read('tab_versions.ts')
  assert.match(versions, /verSortDir/); assert.match(versions, /最新在前/); assert.match(versions, /sortedVersions/)
  const panel = fs.readFileSync(path.join(partsDir, '08_panel.ts'), 'utf8')
  for (const s of ['learnSort', 'backupSort', 'modSort', 'scanSort', 'rulesSort', 'domSort', 'verSortDir']) {
    assert.ok(panel.includes('const [' + s), 'panel 应有状态 ' + s)
  }
  // 搜索结果排序（相关度 / 最近更新 / 标题）
  const kb = read('tab_kb.ts')
  assert.match(kb, /hitSort/); assert.match(kb, /相关度/); assert.match(kb, /最近更新/); assert.match(kb, /setHitSort/)
  assert.match(panel, /const \[hitSort, setHitSort\] = useState\('weight'\)/)
})

test('设置页：分组（审核/注入/体检与回流/导入导出与备份）+ 搜索', () => {
  const t = fs.readFileSync(path.join(partsDir, 'tab_settings.ts'), 'utf8')
  for (const g of ['注入', '体检与回流', '导入导出与备份']) assert.ok(t.includes("'" + g + "'"), '应有分组 ' + g)
  assert.match(t, /settingsQuery/); assert.match(t, /搜索设置项/); assert.match(t, /aria-expanded/)
})
