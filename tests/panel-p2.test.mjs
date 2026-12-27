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

test('标签元数据：新增 自动 / 模组 / 诊断 / 校对 四个页签，共 13 个', () => {
  const ids = [...SRC.matchAll(/\{ id: '([a-z]+)', label: '([^']+)'/g)].map((m) => m[1])
  for (const id of ['auto', 'mod', 'diag', 'proofread']) assert.ok(ids.includes(id), '缺标签 ' + id)
  assert.equal(ids.length, 13, '应有 13 个标签页')
})

test('自动页：文件输入 + 预演 / 真跑 + 护照展示，调 /api/auto', () => {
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

test('校对页（独立）：升级复核全部能力移到 tab_proofread', () => {
  const t = read('tab_proofread.ts')
  assert.match(t, /人工校对辅助|校对/); assert.match(t, /待重译/); assert.match(t, /保留旧译/)
  assert.match(t, /查三源/); assert.match(t, /复制待校对清单/); assert.match(t, /写出校对结果/)
  assert.match(t, /校对通过 → 待上传/); assert.match(t, /通过 → 待上传/)
  assert.match(t, /采用全部高置信建议/); assert.match(t, /采用建议/); assert.match(t, /建议译文/)
  assert.match(t, /可对比的文件对/)
  assert.match(t, /现有文件（自动抓取）/)
  assert.match(t, /自动读取各阶段文件/)
  assert.match(t, /待审查文件 → 待上传/)
  const panel = fs.readFileSync(path.join(partsDir, '08_panel.ts'), 'utf8')
  assert.match(panel, /api\('\/handian\/api\/moddiff'/)
  assert.match(panel, /post\('\/handian\/api\/moddiff'/)
  assert.match(panel, /\/handian\/api\/stage\/list/)
  assert.match(panel, /\/handian\/api\/stage\/promote/)
})

test('诊断页：构建信息 / 运行时 / 存储 / SQLite / 客户端上报，调 diagnose + build + client-report', () => {
  const t = read('tab_diag.ts')
  for (const ep of ['/handian/api/diagnose', '/handian/api/build', '/handian/api/client-report']) assert.ok(t.includes(ep), '应取 ' + ep)
  assert.match(t, /schema 版本/); assert.match(t, /SQLite 大小/); assert.match(t, /客户端上报/)
})

test('知识页：排序（最近更新 / 标题）+ 只看草稿 + 搜索空态提示', () => {
  const t = read('tab_kb.ts')
  assert.match(t, /kbSort/); assert.match(t, /kbDraftOnly/); assert.match(t, /最近更新/); assert.match(t, /只看草稿/)
  assert.match(t, /localeCompare/)
  assert.match(t, /hd_ask 工具/)
  assert.match(t, /d\.snippet \|\| d\.summary/)
})
