/**
 * 静态检查：**零依赖**的轻量审计（不引入 tsc / eslint）。
 *
 * 为什么不用 tsc / eslint
 * ----------------------
 * 汉典的卖点之一是「零第三方依赖、零构建链」（README 与 AGENTS 都写明）。
 * 装 TypeScript 会带来 60+ MB 依赖与 lockfile，与项目定位冲突。
 * 但我们确实需要一层「构建前就能发现的问题」——所以做**只看确定性问题**的检查：
 *
 *   ① 未使用的 import（名字在文件其余部分一次都没出现）
 *   ② 导入路径必须存在（`.ts` → 相对路径）
 *   ③ 导出但全仓零引用的函数（死导出提示，非错误）
 *   ④ `any` 计数（只报数字，作为债务指标）
 *   ⑤ 空 catch 计数（只报数字）
 *   ⑥ 单文件行数超阈值（提示拆分）
 *
 * **只报事实，不做风格裁决**：`--check` 里有 error 才非零退出；
 * warn 与 info 只打印。这样它不会变成「改一个字就红」的噪声源。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
// scripts/ 位于仓库根下一级
const ROOT = path.dirname(HERE)
const SRC = path.join(ROOT, 'src')

const LIMITS = {
  /** 单文件行数提示阈值 */
  fileLines: 1200,
  /** 单文件 `any` 提示阈值 */
  anyPerFile: 40,
}

function collect(dir) {
  const out = []
  const walk = (d) => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name)
      if (ent.isDirectory()) walk(full)
      else if (ent.name.endsWith('.ts')) out.push(full)
    }
  }
  walk(dir)
  return out.sort()
}

/**
 * 去掉注释与字符串字面量，减少误判。
 *
 * ⚠️ 必须**按词法顺序**扫描：早先用正则「先块注释再行注释再字符串」，
 * 字符串里的 `/**`（例如 `'.../**核心设定...**，'`）会被当成块注释开头，
 * 吞掉后面到下一个 `*​/` 之间的整段代码 —— 导致「未使用的 import」误报
 * 和「死导出」漏报。
 *
 * `keepStrings` 为 true 时保留字符串字面量（import 语句需要模块说明符）。
 */
function stripNoise(src, keepStrings = false) {
  let out = ''
  let i = 0
  const n = src.length
  while (i < n) {
    const c = src[i]
    const next = src[i + 1]
    if (c === '/' && next === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end === -1 ? n : end + 2
      out += ' '
      continue
    }
    if (c === '/' && next === '/') {
      const end = src.indexOf('\n', i + 2)
      i = end === -1 ? n : end
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      const start = i
      const quote = c
      i++
      while (i < n) {
        if (src[i] === '\\') { i += 2; continue }
        if (src[i] === quote) { i++; break }
        i++
      }
      out += keepStrings ? src.slice(start, i) : "''"
      continue
    }
    out += c
    i++
  }
  return out
}

function main() {
  const files = collect(SRC)
  const errors = []
  const warns = []
  const infos = []

  /** 全仓正文（用于统计所谓「死导出」的引用数）。 */
  const bodies = new Map()
  for (const f of files) {
    const raw = fs.readFileSync(f, 'utf8')
    bodies.set(f, raw)
  }
  // 测试目录：死导出判据必须包含它（详见 ③ 的注释）
  const testCorpus = (() => {
    const dir = path.join(ROOT, 'tests')
    if (!fs.existsSync(dir)) return ''
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.mjs'))
      .map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
      .join('\n')
  })()

  let anyTotal = 0
  let emptyCatchTotal = 0

  for (const f of files) {
    const rel = path.relative(ROOT, f).replace(/\\/g, '/')
    const raw = bodies.get(f)
    const src = stripNoise(raw)
    const lines = raw.split('\n').length

    // ① 未使用的 import
    //    注意：不能用 stripNoise 后的 src —— 它会把 import 里的模块说明符
    //    单引号替换成 ''，下面的正则一条都匹配不到（规则形同虚设）。
    //    这里用 raw（只去注释）做 import 检查。
    const rawNoComments = stripNoise(raw, true)
    const bodyNoImports = rawNoComments.replace(/^import[\s\S]*?from\s*'[^']*'\n?/gm, '')
    for (const m of rawNoComments.matchAll(/import\s*\{([^}]+)\}\s*from\s*'([^']+)'/g)) {
      const spec = m[2]
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop().trim()
        if (!name || name.startsWith('type ')) continue
        if (!new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(bodyNoImports)) {
          errors.push(`${rel}: 未使用的 import \`${name}\`（来自 ${spec}）`)
        }
      }
      // ② 相对导入必须存在
      if (spec.startsWith('.')) {
        const target = path.resolve(path.dirname(f), spec)
        const cand = [target, target + '.ts', path.join(target, 'index.ts')]
        if (!cand.some((c) => fs.existsSync(c))) {
          errors.push(`${rel}: 导入路径不存在 \`${spec}\``)
        }
      }
    }

    // ③ 死导出（提示级）：导出名在**源码与测试**里出现 0 次。
    //    必须把 tests/ 算进来 —— 大量内部函数只被测试直接调用
    //    （例如 `buildTm` / `mechanicalFix`），不扫测试会全是误报。
    for (const m of src.matchAll(/export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g)) {
      const name = m[1]
      if (name === 'apply' || name === 'name' || name === 'inject') continue
      const others = files
        .filter((g) => g !== f)
        .map((g) => stripNoise(bodies.get(g)))
        .join('\n')
      const inTests = testCorpus.includes(name)
      if (!new RegExp(`\\b${name}\\b`).test(others) && !inTests) {
        infos.push(`${rel}: 导出 \`${name}\` 全仓（含 tests）零引用`)
      }
    }

    // ④ / ⑤ 债务计数
    const anys = (src.match(/:\s*any\b|as\s+any\b|<any>/g) || []).length
    anyTotal += anys
    if (anys > LIMITS.anyPerFile) warns.push(`${rel}: ${anys} 处 any（> ${LIMITS.anyPerFile}）`)
    const emptyCatch = (src.match(/catch\s*(?:\([^)]*\))?\s*\{\s*\}/g) || []).length
    emptyCatchTotal += emptyCatch

    // ⑥ 文件过大
    if (lines > LIMITS.fileLines) {
      warns.push(`${rel}: ${lines} 行（> ${LIMITS.fileLines}，建议拆分）`)
    }
  }

  infos.push(`全仓 any：${anyTotal} 处；空 catch：${emptyCatchTotal} 处`)

  const print = (label, list) => {
    if (!list.length) return
    console.log(`\n${label}（${list.length}）：`)
    for (const x of list.slice(0, 40)) console.log('  ' + x)
    if (list.length > 40) console.log(`  …还有 ${list.length - 40} 条`)
  }
  print('✅ 无', [])
  print('✖ error', errors)
  print('! warn', warns)
  print('· info', infos)

  const verbose = process.argv.includes('--verbose')
  if (!errors.length) {
    console.log(`\n静态检查通过：${files.length} 个文件，0 error，${warns.length} warn，${infos.length} info`)
    if (!verbose) {
      console.log('（提示级信息可加 --verbose 查看全部导出引用情况）')
    }
    return 0
  }
  console.log(`\n静态检查失败：${errors.length} 个 error、${warns.length} 个 warn`)
  return 1
}

process.exit(main())
