/**
 * 对照基线（金标准）：把 TS 版的 18 项产出值与**输入数据的指纹**一起记下来。
 *
 * 为什么不再实时跑 Python
 * ----------------------
 * 这套 18 项对照原来是「跑 Python 拿数 vs 跑 TS 拿数」，靠 `hd.py` 当基准。
 * 但 Python 版是**同一套逻辑的第二实现**（`hdserver/` 46 文件 665 KB），
 * 维护两份没意义 —— 已归档退役（见 `99_体检/_归档_python版汉典_*.zip`）。
 *
 * 改成金标准后**比原来更能定位问题**：
 *   指纹不变 + 值变了 → **代码漂了**（真 bug，就是我们迁移期最怕的）
 *   指纹变了 + 值变了 → **数据变了**（正常，需要重新基线）
 *
 * 原来是分不清这两者的 —— 上一轮实测踩过：R19 从 55 组变 54 组，
 * 花了很久才确认「不是代码漂了，是 `待上传` 那份文件被动过」。
 *
 * 用法
 * ----
 *   node tests/parity.mjs             本机真实数据对照（指纹不符会提示重新基线）
 *   node tests/parity.mjs --save      把当前值记为**新基线**（数据确实变了时才用）
 *   node tests/parity.mjs --fixture   CI 固定小数据集对照：数据恒定，值漂移必 exit 1
 *   node tests/parity.mjs --fixture --save   仅在确认修改了 fixture 后刷新 fixture 基线
 *
 * ⚠️ `--save` 会把当前值当成正确值。**只在确认数据变化是预期的之后才用**——
 *    否则会把「代码漂了」当成新标准固化下来。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import os from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const LIB = path.join(ROOT, 'lib', 'host')
const FIXTURE = process.argv.includes('--fixture')
// 允许用环境变量指向另一份 fixture 副本（测试 CRLF 检出等平台差异）
const FIX_SRC = process.env.HD_PARITY_FIXTURE || path.join(HERE, 'fixtures', 'parity-data')
const GOLDEN = path.join(HERE, FIXTURE ? 'parity.fixture.golden.json' : 'parity.golden.json')
const imp = (rel) => import('file:///' + path.join(LIB, rel).replace(/\\/g, '/'))

const SAVE = process.argv.includes('--save')

/**
 * 知识库根 / 项目根 —— **问运行时的解析器**，不靠目录层级推导。
 *
 * ⚠️ 早先写的是三级上推（`dirname(ROOT)` × 3），假设插件在
 *    `<项目>/知识库/90_工具/handian`。插件搬到 `<项目>/handian` 后
 *    全部错位 —— 实测指纹变成「0 个输入文件」（`e3b0c442` 是空数据哈希），
 *    也就是说**它静默地什么都没检查，还报「与基线一致」**。
 *
 * 改为直接问 `resolvePaths()`（与插件运行时同源），位置怎么变都不漂。
 */
const { resolvePaths: _rp, projectRoot: _proot } = await imp('paths.js')
// --fixture 模式把仓库内固定小数据集复制到临时目录运行，不写脏工作区、不碰默认知识库
let FIX_TMP = null
let FIX_CFG = {}
if (FIXTURE) {
  FIX_TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-parity-fix-'))
  fs.cpSync(path.join(FIX_SRC, 'kb'), path.join(FIX_TMP, 'kb'), { recursive: true })
  fs.cpSync(path.join(FIX_SRC, 'proj'), path.join(FIX_TMP, 'proj'), { recursive: true })
  FIX_CFG = { kbRoot: path.join(FIX_TMP, 'kb'), projectRoot: path.join(FIX_TMP, 'proj') }
}
const _P = _rp(FIX_CFG)
const KB = _P.kbRoot
const PROJ = _proot(_P)

// ── 输入数据指纹 ────────────────────────────────────────────────────
//
// 覆盖**所有会影响这 18 项结果的输入**：
//   · 知识正文（.md）—— 影响「知识篇数 / 类型分布 / 检索」
//   · 术语库与语料    —— 影响「look / learn」
//   · 模组档案        —— 影响「prep」
//   · 待审查/待上传/已上传 —— 影响「R19 / learn / prep」
//
// **不含** `.hd/`（派生，可从上面全部重建，纳入反而会让指纹乱跳）。

const KB_DIRS = ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']

// 文本类输入在指纹里统一按 LF 归一：Windows 默认 core.autocrlf=true 会把
// 仓库里的 LF 检出成 CRLF，若按原始字节哈希，18 项数值全对但指纹会假红。
const TEXT_EXT = new Set(['.md', '.csv', '.json', '.jsonl', '.txt', '.yml', '.yaml'])

function fingerprint() {
  const parts = []
  const rel = (p) => path.relative(PROJ, p).replace(/\\/g, '/')
  const add = (p) => {
    let st
    try { st = fs.statSync(p) } catch { return }
    if (st.isDirectory()) {
      let es = []
      try { es = fs.readdirSync(p).sort() } catch { return }
      for (const e of es) add(path.join(p, e))
    } else {
      try {
        const raw = fs.readFileSync(p)
        const data = TEXT_EXT.has(path.extname(p).toLowerCase())
          ? Buffer.from(raw.toString('utf8').replace(/\r\n/g, '\n'), 'utf8')
          : raw
        const h = crypto.createHash('sha256').update(data).digest('hex').slice(0, 16)
        parts.push(rel(p) + ':' + h)
      } catch { /* 读不到就跳过 */ }
    }
  }
  for (const d of KB_DIRS) add(path.join(KB, d))
  // 只统计阶段目录：_系统/、工作区/ 不属于项目数据，绝不能进指纹
  for (const d of ['待处理', '待审查', '待上传', '已上传']) add(path.join(PROJ, d))
  return {
    hash: crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16),
    files: parts.length,
  }
}

// ── 采集 18 项（TS 版）──────────────────────────────────────────────

const { getRuntime, resetRuntime } = await imp('index.js')
const store = await imp('store.js')
const searchMod = await imp('search.js')
const scanMod = await imp('scan.js')
const learnMod = await imp('learn.js')
const lookMod = await imp('look.js')
const prepMod = await imp('prep.js')

// 复用上面已解析的 _P（与指纹用的是同一份，避免两次解析不一致）
const p = _P
const rt = getRuntime(FIXTURE ? FIX_CFG : {})
const values = {}
const record = (name, v, note = '') => { values[name] = { value: String(v), note } }

// 1. 知识篇数 / 类型分布
{
  const st = store.stats(rt.db, p.paths ?? p)
  record('知识篇数', st.docs)
  record('类型分布', Object.entries(st.byKind).sort()
    .map(([k, v]) => `${k}=${v}`).join(','))
}

// 2. 检索（多词 AND）—— 中文 2 字词也要查得到
{
  const qs = ['装填 打包', '枪械 空格', '术语 语境', '装填 空格',
              '模组 档案', '特质 技能', '不存在的XYZ组合']
  for (const q of qs) {
    record(`检索「${q}」`, searchMod.search(rt.db, q, {}, 50).length)
  }
}

// 3. R19 跨文件多译（TS 独有的那部分能力）
{
  const r = scanMod.runScan(p.paths ?? p)
  const r19 = r.findings.find((f) => f.check === 'r19')
  record('R19 标题', r19?.title ?? '?')
  record('R19 条目总数', r.entries)
}

// 4. 术语回流
{
  const rowsTs = learnMod.mine(p.paths ?? p, { minCount: 3 })
  record('回流候选数', rowsTs.length)
  record('回流前5', rowsTs.slice(0, 5).map((x) => `${x.count}:${x.en}`).join(' | '))
}

// 5. look 三源对照（只比底层数据，不比措辞）
{
  for (const w of ['Battery', 'Heater', 'Fridge']) {
    const r = lookMod.look(p.paths ?? p, w)
    record(`look「${w}」原版命中`, r.totalVanilla,
      `术语${r.terms.length}/我们${r.ours.length}`)
  }
}

// 6. prep 上下文包
{
  /**
   * ⚠️ 路径**不能写死**（2026-10-29 修）：原来固定用
   * `待审查/3820971639.json`，而该文件已被推进到 `已上传`，
   * 于是 `entries` 变成 0、parity 报「数据不一致」——
   * 其实只是**文件搬家了**，不是代码漂了。这种脆性会让基线失去意义。
   *
   * 改为按阶段优先级找第一个存在的候选文件。
   */
  const candidates = ['待审查/新译', '待审查/回流', '待上传', '已上传']
    .map((d) => `${d}/3820971639.json`)
  const found = candidates.find((f) => {
    try { return fs.statSync(path.join(PROJ, f)).isFile() } catch { return false }
  })
  if (found) {
    const pack = prepMod.buildPrep(p.paths ?? p, found)
    record('prep 模组档案', pack.profiles.map((x) => x.mod).join('、'))
    record('prep 条目数', pack.file.entries)
  } else {
    record('prep 模组档案', '(文件不存在)')
    record('prep 条目数', -1)
  }
}

resetRuntime()

const fp = fingerprint()
if (FIX_TMP) { try { fs.rmSync(FIX_TMP, { recursive: true, force: true }) } catch { /* 清不掉无碍 */ } }
if (FIXTURE && fp.files === 0) {
  console.error('\n  🔴 fixture 模式输入文件为 0 —— 禁止空转通过。')
  process.exit(1)
}

// ── 与金标准比对 ────────────────────────────────────────────────────

if (SAVE) {
  const out = {
    at: new Date().toISOString(),
    fingerprint: fp.hash,
    files: fp.files,
    note: FIXTURE ? 'CI fixture 固定小数据集基线：输入恒定，任何值变化都视为代码漂移。' : 'TS 版对照基线。值变了先看指纹：指纹不变=代码漂了；指纹变了=数据变了。',
    rows: values,
  }
  fs.writeFileSync(GOLDEN, JSON.stringify(out, null, 1) + '\n', 'utf8')
  console.log(`\n  已写基线：${out.rows ? Object.keys(values).length : 0} 项`)
  console.log(`  数据指纹：${fp.hash}（${fp.files} 个输入文件）`)
  console.log(`  文件：${path.relative(ROOT, GOLDEN).replace(/\\/g, '/')}\n`)
  process.exit(0)
}

let golden = null
try { golden = JSON.parse(fs.readFileSync(GOLDEN, 'utf8')) } catch { /* 无基线 */ }

if (!golden) {
  console.log('\n  没有基线文件。先跑一次 node tests/parity.mjs --save 建立基线。\n')
  process.exit(0)
}

const fpSame = golden.fingerprint === fp.hash
const rows = Object.keys(golden.rows)
const diffs = rows.filter((k) => values[k] && values[k].value !== golden.rows[k].value)
const missing = rows.filter((k) => !values[k])

const w = Math.max(...rows.map((k) => k.length)) + 2
for (const k of rows) {
  const cur = values[k]
  const want = golden.rows[k].value
  const same = cur && cur.value === want
  const note = (cur?.note || golden.rows[k].note || '')
  console.log(`  [${same ? 'OK  ' : '!!  '}] ${k.padEnd(w)}` +
    (same ? '' : `   基线=${want}  现在=${cur?.value ?? '(缺)'}`) +
    (note ? `  (${note})` : ''))
}

const pass = rows.length - diffs.length
console.log('')
console.log(`  ${rows.length} 项对照，${pass} 一致，${diffs.length} 不一致`)
console.log(`  数据指纹：${fpSame ? '与基线一致' : '**已变**'}（${golden.fingerprint} → ${fp.hash}，${fp.files} 个输入文件）`)

if (FIXTURE ? (fpSame && !diffs.length && !missing.length) : (!diffs.length && !missing.length)) {
  console.log('')
  console.log('  ✅ 输出与基线一致。')
  if (!fpSame) {
    console.log('  注：数据变过但结果没变 —— 可以 --save 刷新指纹，让下次比对更准。')
  }
  console.log('')
  process.exit(0)
}

console.log('')
if (FIXTURE) {
  // fixture 数据由仓库固定，任何指纹或结果变化都不允许放行（防 CI 空转）
  console.log('  🔴 fixture 基线不符（指纹一致=%s，差异 %d 项）：视为代码或 fixture 漂移，禁止通过。', fpSame, diffs.length)
  console.log('     若是刻意修改了 fixture 输入，确认预期后跑 node tests/parity.mjs --fixture --save。')
} else if (!fpSame) {
  console.log('  ⚠️ **数据变了**，所以这 %d 项差异**无法判定是代码漂了还是数据变了**。', diffs.length)
  console.log('     确认数据变化是预期的之后，跑 --save 重新基线，然后再跑一次看是否稳定。')
} else {
  console.log('  🔴 **数据没变、结果变了 → 代码漂了**（迁移期最怕的就是这个）。')
  console.log('     请先查清根因，**不要直接 --save**（那会把 bug 固化成新标准）。')
}
console.log('')
process.exit(FIXTURE ? 1 : (fpSame ? 1 : 0))
