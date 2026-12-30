/**
 * 第 12 期测试：汉化专用能力（R19 / coverage / CSV 解析）。
 *
 * 最重要的一条：**R19 的判定必须与 Python 版逐条一致**。
 * 早期 TS 版因为漏了三个过滤条件（英文长度、多义词、术语声明），
 * 报出 75 组/251 条（Python 是 55 组/124 条）——多出来的全是 `No` 这类噪声。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const LIB = path.join(ROOT, 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))

const scan = await imp('scan.js')

/** 造一个最小项目结构：知识库 + 汉化成果。 */
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-scan-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  const paths = {
    kbRoot: kb,
    derivedDir: path.join(kb, '.hd'),
    dbPath: path.join(kb, '.hd', 'x.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: '', backupsDir: '', reviewDir: '',
  }
  const writeResult = (name, entries) => {
    const obj = { M: { Tooltip: {} } }
    entries.forEach(([en, zh], i) => {
      obj.M.Tooltip['k' + i] = { OriginalText: en, 'Translated_zh-CN': zh }
    })
    fs.writeFileSync(
      path.join(root, '已上传', name),
      JSON.stringify(obj), 'utf8',
    )
  }
  return { root, kb, paths, writeResult, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) }
}

test('CSV：双引号与逗号能正确解析', () => {
  const rows = scan.parseCsv('en,zh,domain\n"Smith, Wesson",史密斯&威森,weapon\nOff,关,ui\n')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].en, 'Smith, Wesson')
  assert.equal(rows[0].zh, '史密斯&威森')
  assert.equal(rows[1].domain, 'ui')
})

test('CSV：BOM 与空行被处理', () => {
  const rows = scan.parseCsv('\uFEFFen,zh\na,b\n\n')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].en, 'a')
})

test('R19：同一英文跨两个文件译法不同 → 报出', () => {
  const f = fixture()
  try {
    f.writeResult('a.json', [['Condition', '状态']])
    f.writeResult('b.json', [['Condition', '状况']])
    const { entries } = scan.loadEntries(f.paths)
    const finding = scan.checkCrossFile(entries)
    assert.ok(finding, '应报出跨文件分歧')
    assert.equal(finding.count, 1)
    const item = finding.items[0]
    assert.equal(item.en, 'Condition')
    assert.equal(item.count, 2, 'count 应是不同文件数之和')
    assert.equal(item.spread, 2)
  } finally { f.cleanup() }
})

test('R19：同一文件内的分歧不报（归 check.py R12）', () => {
  const f = fixture()
  try {
    f.writeResult('a.json', [['Condition', '状态'], ['Condition', '状况']])
    const { entries } = scan.loadEntries(f.paths)
    assert.equal(scan.checkCrossFile(entries), null)
  } finally { f.cleanup() }
})

test('R19：2 字符英文被排除（No / OK 这类噪声）', () => {
  const f = fixture()
  try {
    f.writeResult('a.json', [['No', '否']])
    f.writeResult('b.json', [['No', '不']])
    const { entries } = scan.loadEntries(f.paths)
    assert.equal(scan.checkCrossFile(entries), null, 'len<3 应被排除')
  } finally { f.cleanup() }
})

test('R19：超过 60 字符的英文被排除（多半是整句）', () => {
  const f = fixture()
  try {
    const long = 'This is a very long sentence that is clearly not a term but a full sentence.'
    f.writeResult('a.json', [[long, '甲']])
    f.writeResult('b.json', [[long, '乙']])
    const { entries } = scan.loadEntries(f.paths)
    assert.equal(scan.checkCrossFile(entries), null)
  } finally { f.cleanup() }
})

test('R19：多义词声明的被排除', () => {
  const f = fixture()
  try {
    f.writeResult('a.json', [['Magazine', '弹匣']])
    f.writeResult('b.json', [['Magazine', '杂志']])
    const { entries } = scan.loadEntries(f.paths)
    // 未声明多义 → 应报
    assert.ok(scan.checkCrossFile(entries), '未声明时应报')
    // 声明为多义 → 不报
    assert.equal(scan.checkCrossFile(entries, new Set(['magazine'])), null, '声明后不报')
  } finally { f.cleanup() }
})

test('R19：术语表按域声明过全部译法 → 视为合法分歧', () => {
  const f = fixture()
  try {
    f.writeResult('a.json', [['Off', '关']])
    f.writeResult('b.json', [['Off', '关闭']])
    const { entries } = scan.loadEntries(f.paths)
    const terms = new Map([['off', new Set(['关', '关闭'])]])
    assert.equal(scan.checkCrossFile(entries, new Set(), terms), null)
    // 只声明了一种 → 仍应报
    const partial = new Map([['off', new Set(['关'])]])
    assert.ok(scan.checkCrossFile(entries, new Set(), partial))
  } finally { f.cleanup() }
})

test('真实数据对照：R19 与当前基线一致（2026-12-16）', async () => {
  // 位置**问运行时解析器**，不靠目录层级推导（插件目录搬过，层级不可靠）
  const { resolvePaths, projectRoot } = await imp('paths.js')
  const P = resolvePaths()
  const PROJ = projectRoot(P)
  if (!fs.existsSync(path.join(PROJ))) return // 没有成果就跳过
  // CI/新机器上没有知识库语料：跳过（runScan 会得到 0 条，断言 R19 必然失败）
  if (!fs.existsSync(path.join(P.kbRoot, '10_规范')) ||
      !fs.existsSync(path.join(P.kbRoot, '30_语料'))) return
  // 有知识库但没有项目阶段目录（例如 CI 上 DSH_HOME 为空、只剩默认家目录知识库）：
  // 没有译文输入，R19 必然为空，同样跳过而不是误报失败。
  const hasStages = ['待处理', '待审查', '待上传', '已上传']
    .some((d) => fs.existsSync(path.join(PROJ, d)))
  if (!hasStages) return
  const r = scan.runScan({
    ...P,
    derivedDir: path.join(P.kbRoot, '.hd'),
    dbPath: path.join(P.kbRoot, '.hd', 'x.db'),
    manifestPath: path.join(P.kbRoot, '.hd', 'sources.yml'),
    versionsDir: '', backupsDir: '', reviewDir: '',
  })
  const r19 = r.findings.find((x) => x.check === 'r19')
  assert.ok(r19, '应有 R19 发现')
  // 数据是**活的工作目录**，具体组数会随翻译进度变化；这里只校验格式。
  // 真正的基线漂移由 tests/parity.mjs 的指纹 + 基线负责。
  assert.match(r19.title, /^跨文件一英多译：\d+ 组，涉及 \d+ 条目$/)
})


// ── 原批次审计回归（已按被测模块归位）──────────────────────────

test('R19：纯颜色词与连接词不报（红/红色 不是术语冲突）', () => {
  const f = fixture()
  try {
    const entries = [
      { en: 'Red', zh: '红', file: 'a.json', group: 'UI', key: 'k1', mod: 'A' },
      { en: 'Red', zh: '红色', file: 'b.json', group: 'UI', key: 'k2', mod: 'B' },
      { en: 'and', zh: '与', file: 'a.json', group: 'UI', key: 'k3', mod: 'A' },
      { en: 'and', zh: '和', file: 'b.json', group: 'UI', key: 'k4', mod: 'B' },
    ]
    assert.equal(scan.checkCrossFile(entries), null, '颜色词/连接词不该进 R19')
  } finally { f.cleanup() }
})

test('R19：跨模组同词、各自内部唯一时不报（不同模组的语境差异）', () => {
  const f = fixture()
  try {
    const entries = [
      { en: 'Weight', zh: '重量', file: 'a.json', group: 'ItemName', key: 'k1', mod: 'A' },
      { en: 'Weight', zh: '体重', file: 'b.json', group: 'IG_UI', key: 'k2', mod: 'B' },
    ]
    assert.equal(scan.checkCrossFile(entries), null, '两个模组各自自洽，不是可裁决的分歧')
  } finally { f.cleanup() }
})

test('R19：同一模组内部多译仍然要报（这是真问题）', () => {
  const f = fixture()
  try {
    const entries = [
      { en: 'Grappling Hook', zh: '钩爪', file: 'a.json', group: 'ItemName', key: 'k1', mod: 'A' },
      { en: 'Grappling Hook', zh: '飞爪', file: 'b.json', group: 'ItemName', key: 'k2', mod: 'A' },
    ]
    const r = scan.checkCrossFile(entries)
    assert.ok(r, '同模组内两种译法必须报')
    assert.equal(r.items[0].en, 'Grappling Hook')
  } finally { f.cleanup() }
})
