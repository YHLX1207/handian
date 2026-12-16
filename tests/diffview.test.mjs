/**
 * diffview 测试：结构化差异（行级 + 词元级）。
 *
 * 这是 Python 版有、TS 版重写时丢了的回归项。
 * 服务端只给纯文本 unified diff 的话，面板画不出「绿增红删 + 词元高亮」。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const LIB = path.join(ROOT, 'lib', 'host')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))

const D = await imp('diffview.js')

// ── 词元级 ─────────────────────────────────────────────────────────

test('词元：只标变化的字符，未变部分保留', () => {
  const [l, r] = D.wordDiff('普通状态', '普通状况')
  assert.deepEqual(l.filter((s) => s.changed).map((s) => s.text), ['态'])
  assert.deepEqual(r.filter((s) => s.changed).map((s) => s.text), ['况'])
  assert.ok(l.filter((s) => !s.changed).map((s) => s.text).join('').includes('普通状'))
})

test('词元：英文按词比，不拆成半个词', () => {
  // 纯按字符比会把 `rounds` → `case` 拆成 `round` / `cae`（看起来像拼写错误）
  const [l, r] = D.wordDiff('Pack rounds', 'Pack case')
  assert.deepEqual(l.filter((s) => s.changed).map((s) => s.text), ['rounds'])
  assert.deepEqual(r.filter((s) => s.changed).map((s) => s.text), ['case'])
})

test('词元：中文数字替换也精确', () => {
  const [l, r] = D.wordDiff('行20', '行二十')
  assert.deepEqual(l.filter((s) => s.changed).map((s) => s.text), ['20'])
  assert.deepEqual(r.filter((s) => s.changed).map((s) => s.text), ['二十'])
})

test('词元：完全相同则无变化段', () => {
  const [l, r] = D.wordDiff('一模一样', '一模一样')
  assert.equal(l.filter((s) => s.changed).length, 0)
  assert.equal(r.filter((s) => s.changed).length, 0)
})

test('词元：超长行退化为整行替换（不做 O(n²)）', () => {
  const long = '字'.repeat(D.MAX_INLINE_CHARS + 10)
  const [l] = D.wordDiff(long, long + '尾')
  assert.equal(l.length, 1)
  assert.equal(l[0].changed, true)
})

// ── 行级 ───────────────────────────────────────────────────────────

test('行级：一行改一行 → 一个 mod（不是一删一加）', () => {
  const d = D.structured('a\nb\nc', 'a\nB\nc')
  const rows = d.hunks.flatMap((h) => h.rows ?? [])
  assert.equal(rows.length, 1, '**应合成一个 mod**')
  assert.equal(rows[0].type, 'mod')
  assert.equal(rows[0].left, 'b')
  assert.equal(rows[0].right, 'B')
  assert.deepEqual(d.stats, { added: 0, removed: 0, changed: 1 })
})

test('行级：中间插入 → add', () => {
  const d = D.structured('a\nc', 'a\nb\nc')
  const rows = d.hunks.flatMap((h) => h.rows ?? [])
  assert.deepEqual(rows.map((r) => r.type), ['add'])
  assert.deepEqual(d.stats, { added: 1, removed: 0, changed: 0 })
})

test('行级：中间删除 → del', () => {
  const d = D.structured('a\nb\nc', 'a\nc')
  const rows = d.hunks.flatMap((h) => h.rows ?? [])
  assert.deepEqual(rows.map((r) => r.type), ['del'])
  assert.deepEqual(d.stats, { added: 0, removed: 1, changed: 0 })
})

test('行级：空 → 一行 算新增（不是修改）', () => {
  // 早期把空文本切成 ['']，导致「空→一行」被算成 mod
  const d = D.structured('', '全新的一行')
  assert.deepEqual(d.stats, { added: 1, removed: 0, changed: 0 })
  assert.deepEqual(d.hunks.flatMap((h) => h.rows ?? []).map((r) => r.type), ['add'])
})

test('行级：一行 → 空 算删除', () => {
  const d = D.structured('要删的', '')
  assert.deepEqual(d.stats, { added: 0, removed: 1, changed: 0 })
})

test('行级：大段未变应折叠，否则界面滚不动', () => {
  const left = Array.from({ length: 40 }, (_, i) => '行' + i).join('\n')
  const right = left.replace('行20', '行二十')
  const d = D.structured(left, right, { context: 2 })
  const fold = d.hunks.find((h) => h.type === 'fold')
  assert.ok(fold, '应有折叠块')
  assert.ok(fold.skipped > 10, `折叠应超过 10 行，实际 ${fold.skipped}`)
  // 变更点附近应保留
  const equalText = d.hunks.filter((h) => h.type === 'equal').flatMap((h) => h.lines ?? [])
  assert.ok(equalText.some((l) => l === '行18'), '变更点前 2 行应保留')
  assert.ok(equalText.some((l) => l === '行22'), '变更点后 2 行应保留')
})

test('行级：多处变更分成多个 change 块', () => {
  const left = Array.from({ length: 30 }, (_, i) => '行' + i).join('\n')
  const right = left.replace('行5', '改5').replace('行25', '改25')
  const d = D.structured(left, right, { context: 1 })
  const changes = d.hunks.filter((h) => h.type === 'change')
  assert.equal(changes.length, 2, '两处独立变更应是两个块')
})

test('行级：完全没变 → 只有 equal，stats 全零', () => {
  const d = D.structured('a\nb\nc', 'a\nb\nc', { context: 0 })
  assert.deepEqual(d.stats, { added: 0, removed: 0, changed: 0 })
  assert.equal(d.hunks.flatMap((h) => h.rows ?? []).length, 0)
})

test('行级：行号带在块上（供界面显示）', () => {
  const d = D.structured('a\nb\nc', 'a\nB\nc', { context: 5 })
  const all = d.hunks.filter((h) => h.leftStart !== undefined)
  assert.ok(all.length > 0)
  for (const h of all) {
    assert.ok(h.leftStart >= 1, '行号从 1 起')
    assert.ok(h.rightStart >= 1)
  }
})

test('行级：整段重写也能算（不炸）', () => {
  const left = '甲\n乙\n丙'
  const right = '壹\n贰\n叁'
  const d = D.structured(left, right)
  assert.equal(d.stats.changed + d.stats.added + d.stats.removed, 3)
})

test('行级：labels 与总数', () => {
  const d = D.structured('a\nb', 'a\nb\nc', { leftLabel: '旧版', rightLabel: '候选' })
  assert.equal(d.left.label, '旧版')
  assert.equal(d.right.label, '候选')
  assert.equal(d.left.total, 2)
  assert.equal(d.right.total, 3)
})

// ── 文本版 ─────────────────────────────────────────────────────────

test('文本版：可读且有 unified 头', () => {
  const t = D.renderText('旧内容', '新内容', 'v1', 'v2')
  assert.ok(t.startsWith('--- v1'))
  assert.ok(t.includes('+++ v2'))
  assert.ok(t.includes('-旧内容'))
  assert.ok(t.includes('+新内容'))
})

test('文本版：与结构化统计一致', () => {
  const L = 'a\nb\nc\nd'
  const R = 'a\nB\nc\nD'
  const t = D.renderText(L, R)
  const minuses = t.split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---')).length
  const pluses = t.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).length
  const d = D.structured(L, R)
  assert.equal(minuses, d.stats.removed + d.stats.changed, '删的行数（含 mod 的左侧）')
  assert.equal(pluses, d.stats.added + d.stats.changed, '增的行数（含 mod 的右侧）')
})

test('统计：stats() 与 structured().stats 一致', () => {
  const L = 'x\ny\nz'
  const R = 'x\nY\nz'
  assert.deepEqual(D.stats(L, R), D.structured(L, R).stats)
})

// ── 规模保护 ───────────────────────────────────────────────────────

test('规模：超长输入不卡死（退化为整体替换）', () => {
  const big = Array.from({ length: 2000 }, (_, i) => 'line' + i).join('\n')
  const t0 = Date.now()
  const d = D.structured(big, big + '\nextra')
  const ms = Date.now() - t0
  assert.ok(ms < 3000, `不该超过 3 秒，实际 ${ms}ms`)
  assert.ok(d.stats.added >= 1, '至少要报出新增')
})

test('规模：真实译文规模（2 万字符）在可接受时间内', () => {
  const left = Array.from({ length: 400 }, (_, i) => `第${i}行内容：Pack rounds → 装填子弹`).join('\n')
  const right = left.replace('第200行内容：Pack rounds → 装填子弹',
    '第200行内容：Pack case → 打包子弹')
  const t0 = Date.now()
  const d = D.structured(left, right, { context: 3 })
  const ms = Date.now() - t0
  assert.ok(ms < 3000, `400 行应快，实际 ${ms}ms`)
  assert.equal(d.stats.changed, 1)
})
