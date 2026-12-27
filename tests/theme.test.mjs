/**
 * 主题令牌核对：客户端用的每个 `--dsw-*` 变量必须在 DSH 里**真实存在**。
 *
 * 为什么需要这条测试
 * ----------------
 * 我最初按猜的名字写了 7 个主题变量，**6 个不存在**
 * （text-primary / border-subtle / bg-elevated / text-accent / text-danger / text-success）。
 * 后果很隐蔽：CSS 变量不存在时浏览器**不报错**，只是让整条声明失效 ——
 * 于是颜色全部退到 `var(..., #1f2430)` 那个硬编码兜底值。
 * 结果是面板在深色主题下「看起来还行」，换到亮色主题就是错的，
 * 而且**没有任何报错提示你**。
 *
 * 所以这里从 `app.asar` 里枚举真实的令牌集合，逐个核对构建产物。
 * 令牌名写错、拼错、用了不存在的语义名，这条测试都会挡住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const BUNDLE = path.join(ROOT, 'lib', 'client', 'client.js')

/** DSH 的 asar 位置（可用 env 覆盖，便于换机器）。 */
const ASAR = process.env.DSH_ASAR ||
  'D:\\Program Files\\DSH\\resources\\app.asar'

function extract(text) {
  const out = new Set()
  for (const m of text.matchAll(/--dsw-[a-z0-9-]*[a-z0-9]/g)) out.add(m[0])
  return out
}

/** 从 asar 里取真实令牌集合；取不到就返回 null（让测试跳过而不是误报）。 */
function realTokens() {
  try {
    if (!fs.existsSync(ASAR)) return null
    const raw = fs.readFileSync(ASAR).toString('latin1')
    const set = extract(raw)
    return set.size > 50 ? set : null
  } catch {
    return null
  }
}

const bundleText = fs.existsSync(BUNDLE) ? fs.readFileSync(BUNDLE, 'utf8') : ''
const used = extract(bundleText)
const real = realTokens()

test('客户端 bundle 里确实用了主题令牌（不是硬编码颜色）', () => {
  assert.ok(bundleText, '应先构建：node scripts/build.mjs')
  assert.ok(used.size >= 10, `应至少用 10 个令牌，实际 ${used.size}`)
})

test('**每个用到的令牌都在 DSH 里真实存在**', (t) => {
  if (!real) {
    t.skip(`读不到 ${ASAR}（换机器时用 DSH_ASAR 指定），跳过核对`)
    return
  }
  const missing = [...used].filter((x) => !real.has(x)).sort()
  assert.deepEqual(
    missing, [],
    '这些令牌不存在，会导致整条样式失效并退回硬编码兜底：\n      ' +
    missing.join('\n      '),
  )
})

test('用到的令牌覆盖了关键语义（文字/底色/描边/错误/成功/diff）', (t) => {
  if (!real) { t.skip('无 asar'); return }
  const need = [
    ['--dsw-alias-label-primary', '主文字'],
    ['--dsw-alias-label-tertiary', '弱文字'],
    ['--dsw-alias-bg-base', '底色'],
    ['--dsw-alias-bg-layer-1', '卡片底'],
    ['--dsw-alias-border-l2', '描边'],
    ['--dsw-alias-label-error', '错误色'],
    ['--dsw-alias-state-success-primary', '成功色'],
    ['--dsw-alias-brand-primary', '强调色'],
    ['--dsw-alias-code-diff-added', 'diff 增'],
    ['--dsw-alias-code-diff-deleted', 'diff 删'],
  ]
  for (const [name, why] of need) {
    assert.ok(used.has(name), `应使用 ${name}（${why}）`)
  }
})

test('不残留旧的无效应令牌名', (t) => {
  if (!real) { t.skip('无 asar'); return }
  // 这几个是我早期猜的、DSH 里并不存在
  const bogus = [
    '--dsw-alias-text-primary',
    '--dsw-alias-border-subtle',
    '--dsw-alias-bg-elevated',
    '--dsw-alias-text-accent',
    '--dsw-alias-text-danger',
    '--dsw-alias-text-success',
  ]
  for (const b of bogus) {
    assert.ok(!used.has(b), `不该再用不存在的 ${b}`)
  }
})
