/**
 * 汉典构建脚本：TypeScript → JavaScript，零第三方依赖。
 *
 * 为什么不用 tsc
 * --------------
 * 本机全盘没有 TypeScript 编译器，而项目原则是「零第三方依赖」。
 * Node 24 自带 `module.stripTypeScriptTypes()`，能把类型注解剥掉留下合法 JS
 * —— 这正好够用：我们只写「可擦除语法」（不用 enum / namespace）。
 *
 * 为什么必须构建
 * --------------
 * Node **拒绝对 node_modules 下的文件做类型剥离**
 * （`ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING`），
 * 而 DSH 插件恰恰装在 profile 的 node_modules 里。
 * 所以 `.ts` 不能直接作入口，必须先落成 `.js`。
 *
 * 用法
 * ----
 *   node scripts/build.mjs           # 构建 src/**\/*.ts -> lib/**\/*.js
 *   node scripts/build.mjs --check   # 只校验语法，不写文件

 */
import fs from 'node:fs'
import path from 'node:path'
import module from 'node:module'
import { fileURLToPath } from 'node:url'

// scripts/ 目录：仓库根在上一级（脚本与源码分开放，根目录保持干净）
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const SRC = path.join(ROOT, 'src')
const LIB = path.join(ROOT, 'lib')
const CHECK_ONLY = process.argv.includes('--check')

/** 递归收集 .ts（跳过 .d.ts）。 */
function collect(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      // 客户端片段由 client.ts 的 @@PART 标记内联，不单独产出 js
      if (path.basename(p) === 'parts' && path.basename(dir) === 'client') continue
      collect(p, out)
    } else if (ent.name.endsWith('.ts') && !ent.name.endsWith('.d.ts')) out.push(p)
  }
  return out
}

/** 把 `// @@PART:<name>` 替换为 `src/client/parts/<name>.ts` 的内容（客户端单入口 bundle 用）。 */
function inlineClientParts(src, file) {
  if (path.basename(file) !== 'client.ts' || !src.includes('@@PART:')) return src
  const partsDir = path.join(path.dirname(file), 'parts')
  let out = src
  // 片段里还可以再引用片段（如 08_panel → tab_*），最多展开 5 层
  for (let depth = 0; depth < 5 && out.includes('@@PART:'); depth++) {
    out = out.replace(/^[ \t]*\/\/ @@PART:(\w+)[ \t]*$/gm, (_m, name) => {
      const f = path.join(partsDir, name + '.ts')
      if (!fs.existsSync(f)) throw new Error(`找不到客户端片段 ${name}.ts`)
      return fs.readFileSync(f, 'utf8').replace(/\n$/, '')
    })
  }
  return out
}

/**
 * 把 `.ts` 的相对导入改成 `.js`。
 *
 * 构建产物是 JS，源码里写 `./db.ts` 或 `./db` 都不对——
 * ESM 必须带扩展名，且指向真实存在的 .js 文件。
 */
function rewriteImports(code) {
  return code.replace(
    /(\bfrom\s*['"])(\.[^'"]+?)(?:\.ts)?(['"])/g,
    (m, pre, spec, post) => {
      if (spec.endsWith('.js') || spec.endsWith('.json')) return m
      return `${pre}${spec}.js${post}`
    },
  ).replace(
    /(\bimport\s*\(\s*['"])(\.[^'"]+?)(?:\.ts)?(['"]\s*\))/g,
    (m, pre, spec, post) => {
      if (spec.endsWith('.js')) return m
      return `${pre}${spec}.js${post}`
    },
  )
}

function main() {
  const files = collect(SRC)
  if (files.length === 0) {
    console.error('!! src/ 下没有 .ts 文件')
    process.exit(1)
  }
  // 构建标记：写进产物，运行时可读出来判断「进程跑的是哪一版」。
  // 没有它就无法区分「磁盘上是最新的」与「进程里是最新的」——
  // 热重载不一定发生，光看文件时间戳会误判。
  const builtAt = new Date().toISOString()
  let ok = 0
  const errors = []
  for (const file of files) {
    const rel = path.relative(SRC, file)
    let src = fs.readFileSync(file, 'utf8')
    try {
      src = inlineClientParts(src, file)
    } catch (e) {
      errors.push(`${rel}: ${String(e.message).split('\n')[0]}`)
      continue
    }
    let js
    try {
      js = module.stripTypeScriptTypes(src, { mode: 'strip' })
    } catch (e) {
      errors.push(`${rel}: ${String(e.message).split('\n')[0]}`)
      continue
    }
    js = rewriteImports(js)
    // 替换构建标记（源码里是 __BUILD_MARKER__ 占位）
    js = js.replace(/__BUILD_MARKER__/g, builtAt)
    if (!CHECK_ONLY) {
      const out = path.join(LIB, rel.replace(/\.ts$/, '.js'))
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, js, 'utf8')
    }
    ok++
  }
  if (errors.length) {
    console.error(`构建失败 ${errors.length} 个文件：`)
    errors.forEach((e) => console.error('  ' + e))
    process.exit(1)
  }
  // 清理孤儿产物：源码已删除的 .js 不该继续留在 lib/ 里（否则会被打进包、
  // 被安装副本复制，甚至被误 import）。只删「lib 里有、src 里没有对应 .ts」的。
  if (!CHECK_ONLY) {
    const expected = new Set(files.map((f) => path.join(LIB, path.relative(SRC, f).replace(/\.ts$/, '.js'))))
    const prune = (dir) => {
      if (!fs.existsSync(dir)) return 0
      let n = 0
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name)
        if (ent.isDirectory()) n += prune(p)
        else if (ent.name.endsWith('.js') && !expected.has(p)) {
          fs.rmSync(p, { force: true })
          n++
        }
      }
      return n
    }
    const pruned = prune(LIB)
    if (pruned) console.log(`清理孤儿产物：${pruned} 个 .js（源码已删除）`)
  }
  console.log(`${CHECK_ONLY ? '语法校验' : '构建'}通过：${ok} 个文件` +
    (CHECK_ONLY ? '' : ` → lib/（构建时刻 ${builtAt}）`))
}

main()
