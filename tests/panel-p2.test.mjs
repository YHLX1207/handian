/**
 * 面板 P2 回归：新增「自动 / 模组 / 诊断」三个标签页 + 知识页排序/摘要。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { clientSource, REPO_ROOT } from './_helpers.mjs'

const SRC = clientSource()
const partsDir = path.join(REPO_ROOT, 'src', 'client', 'parts')
const read = (n) => fs.readFileSync(path.join(partsDir, n), 'utf8')

test('标签元数据：合并为 8 个页签（审查 / 对照含回流 / 设置含导入导出 / 工具含自动·模组·诊断）', () => {
  const ids = [...SRC.matchAll(/\{ id: '([a-z]+)', label: '([^']+)'/g)].map((m) => m[1])
  for (const id of ['overview', 'kb', 'review', 'scan', 'look', 'versions', 'settings', 'tools']) assert.ok(ids.includes(id), '缺标签 ' + id)
  assert.ok(!ids.includes('proofread'), '校对已改名为审查并合并')
  assert.ok(!ids.includes('learn') && !ids.includes('transfer') && !ids.includes('auto') && !ids.includes('mod') && !ids.includes('diag'), '子页签不应占一级标签')
  assert.equal(ids.length, 8, '应有 8 个标签页')
})

test('工具页内自动流水线：文件输入 + 预演 / 真跑 + 护照展示，调 /api/auto', () => {
  const t = read('tab_auto.ts')
  assert.match(t, /确定性流水线/); assert.match(t, /体检护照/); assert.match(t, /预演/); assert.match(t, /真跑并写入待审查/)
  const panel = fs.readFileSync(path.join(partsDir, '08_panel.ts'), 'utf8')
  assert.match(panel, /const runAutoMode = useCallback/)
  assert.match(panel, /post\('\/handian\/api\/auto', \{ file: autoFile\.trim\(\), dryRun \}\)/)
})

test('模组页：只保留档案覆盖 / 界面域两个子页签', () => {
  const t = read('tab_mod.ts')
  assert.match(t, /档案覆盖/); assert.match(t, /界面域/)
  assert.doesNotMatch(t, /sub\('diff'/, '升级复核子页签已移除（独立成校对页）')
  assert.match(t, /\/handian\/api\/modprofile/)
})

test('审查页（译文审查）：待审查文件列表 + 单文件审查 + 通过后进待上传', () => {
  const t = read('tab_review.ts')
  assert.match(t, /待审查文件/)
  assert.match(t, /审查通过 → 待上传/)
  assert.match(t, /保存修改/)
  assert.match(t, /与英文相同|noCJK|diffUploaded/)
  assert.match(t, /loadAuditList\(\)/)
  assert.match(t, /仅对比差异项/)
  assert.match(t, /diffBase/)
  const panel = fs.readFileSync(path.join(partsDir, '08_panel.ts'), 'utf8')
  assert.match(panel, /\/handian\/api\/audit\/list/)
  assert.match(panel, /post\('\/handian\/api\/audit'/)
})

test('审查页：待审查文件可排序（时间 / 名称 / 条目数 + 升降序），条目可排序且行距更紧凑', () => {
  const t = read('tab_review.ts')
  // 文件清单排序控件
  assert.match(t, /sortBtn\('time', '按时间'\)/)
  assert.match(t, /sortBtn\('name', '按名称'\)/)
  assert.match(t, /sortBtn\('entries', '按条目'\)/)
  assert.match(t, /localeCompare/)
  assert.match(t, /sortDir|auditSortDir/)
  // 条目排序控件
  assert.match(t, /条目排序/)
  assert.match(t, /sb\('key', '按 key'\)/)
  assert.match(t, /sb\('en', '按英文'\)/)
  assert.match(t, /sb\('issue', '问题优先'\)/)
  // 更紧凑的行样式（不再用宽松的 S.card 原样）
  assert.match(t, /padding: '6px 9px'/)
  // 条目搜索（key / 英文 / 译文）+ check 规则命中压缩成药丸行
  assert.match(t, /auditQuery/)
  assert.match(t, /筛条目/)
  assert.match(t, /check 规则/)
  // 用户体验：规则药丸可点击筛条目、已改条目高亮、单文件视图吸顶操作条
  assert.match(t, /auditRule/)
  assert.match(t, /按此规则筛/)
  assert.match(t, /auditRowDirty/)
  assert.match(t, /auditSticky/)
  assert.match(t, /sortBtn\('problem', '按问题'\)/)
  assert.match(t, /confirmLeave/)
  // 待审查文件清单搜索（按名称 / 通道筛）
  assert.match(t, /筛文件/)
  assert.match(t, /auditFileQuery/)
  assert.match(t, /没有匹配的文件/)
  const panel = fs.readFileSync(path.join(partsDir, '08_panel.ts'), 'utf8')
  assert.match(panel, /const \[auditSort, setAuditSort\] = useState\('time'\)/)
  assert.match(panel, /const \[auditSortDir, setAuditSortDir\] = useState\('desc'\)/)
  assert.match(panel, /const \[auditEntrySort, setAuditEntrySort\] = useState\('issue'\)/)
  assert.match(panel, /const \[auditQuery, setAuditQuery\] = useState\(''\)/)
  assert.match(panel, /const \[auditFileQuery, setAuditFileQuery\] = useState\(''\)/)
  assert.match(panel, /const \[auditRule, setAuditRule\] = useState\(''\)/)
  // 切页/返回列表/重新读取前的未保存修改确认
  assert.match(panel, /未保存的修改/)
})

test('诊断页：构建信息 / 运行时 / 存储 / SQLite / 客户端上报，调 diagnose + build + client-report', () => {
  const t = read('tab_diag.ts')
  for (const ep of ['/handian/api/diagnose', '/handian/api/build', '/handian/api/client-report']) assert.ok(t.includes(ep), '应取 ' + ep)
  assert.match(t, /schema 版本/); assert.match(t, /SQLite 大小/); assert.match(t, /客户端上报/)
})

test('知识页：排序（最近更新 / 标题）+ 只看未批准 + 搜索空态提示', () => {
  const t = read('tab_kb.ts')
  assert.match(t, /kbSort/); assert.match(t, /kbDraftOnly/); assert.match(t, /最近更新/); assert.match(t, /只看未批准/)
  assert.match(t, /localeCompare/)
  assert.match(t, /hd_ask 工具/)
  assert.match(t, /d\.snippet \|\| d\.summary/)
})
