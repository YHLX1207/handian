/**
 * 自检：按 DSH 官方插件清单逐项核对本包是否合规。
 *
 * 为什么要这个脚本
 * ---------------
 * 「重启后插件真的出现」这一步需要人重启 DSH，我做不到。
 * 但官方文档把要求写得很具体，可以**逐条静态核对**——
 * 把能自动验的都验掉，剩下的就只有「DSH 是否真的执行了它」这一件不确定。
 *
 * 用法：node scripts/selfcheck.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// scripts/ 位于仓库根下一级
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const rows = []
function check(name, ok, detail = '') {
  rows.push({ name, ok: Boolean(ok), detail })
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch { return null }
}
function read(p) {
  try { return fs.readFileSync(p, 'utf8') } catch { return '' }
}

// ── 1. 清单（官方 host-plugin.md「Manifest」）──
const pkg = readJson(path.join(ROOT, 'package.json'))
check('package.json 可解析', pkg !== null)
check('type: module', pkg?.type === 'module', String(pkg?.type))
check('dsh.bundle.patch 已声明', Boolean(pkg?.dsh?.bundle?.patch),
  String(pkg?.dsh?.bundle?.patch ?? ''))
check('exports "." 指向宿主入口', Boolean(pkg?.exports?.['.']),
  String(pkg?.exports?.['.'] ?? ''))
check('exports "./client" 指向客户端入口', Boolean(pkg?.exports?.['./client']),
  String(pkg?.exports?.['./client'] ?? ''))

// ── 2. 客户端声明（官方 ui-plugin.md）──
check('dsh.client.platform = web', pkg?.dsh?.client?.platform === 'web',
  String(pkg?.dsh?.client?.platform ?? ''))
check('dsh.client 声明了 inject（只用于排序激活）',
  Array.isArray(pkg?.dsh?.client?.inject))

// ── 3. 显示元数据（官方 host-plugin.md「Display metadata and icon」）──
const enLocale = readJson(path.join(ROOT, 'locale', 'en.json'))
check('locale/en.json 有 meta.title', Boolean(enLocale?.meta?.title),
  String(enLocale?.meta?.title ?? ''))
check('locale/en.json 有 meta.description', Boolean(enLocale?.meta?.description))
const zhLocale = readJson(path.join(ROOT, 'locale', 'zh.json'))
check('locale/zh.json 存在且含 meta.title', Boolean(zhLocale?.meta?.title))
const iconPath = path.join(ROOT, 'icon.svg')
const iconText = read(iconPath)
check('icon.svg 存在', fs.existsSync(iconPath))
check('icon.svg 是合法 SVG', iconText.trimStart().startsWith('<svg'))
check('icon.svg 小于 256 KiB', fs.existsSync(iconPath) && fs.statSync(iconPath).size < 256 * 1024,
  fs.existsSync(iconPath) ? `${fs.statSync(iconPath).size} B` : '')
check('exports "./icon" 已声明', Boolean(pkg?.exports?.['./icon']))
check('exports "./locale/*.json" 已声明', Boolean(pkg?.exports?.['./locale/*.json']))

// ── 4. patch（官方 host-plugin.md）──
const patch = read(path.join(ROOT, 'cordis.patch.yml'))
check('cordis.patch.yml 存在', patch.length > 0)
check('patch 有 - insert:', /^\s*-\s*insert:/m.test(patch))
check('patch 声明了 id', /^\s*-\s*id:\s*\S+/m.test(patch))
check('patch 声明了 name', /^\s*name:\s*\S+/m.test(patch))
const patchName = /name:\s*['"]?([^'"\n]+)['"]?/m.exec(patch)?.[1]?.trim()
check('patch 的 name 等于包名', patchName === pkg?.name, `${patchName} vs ${pkg?.name}`)

// ── 5. 宿主入口（官方 host-plugin.md「Host plugin export forms」）──
const hostEntry = path.join(ROOT, String(pkg?.exports?.['.'] ?? '').replace(/^\.\//, ''))
check('宿主入口文件存在', fs.existsSync(hostEntry), hostEntry.replace(ROOT, '.'))
const hostSrc = read(hostEntry)
check('宿主入口导出 apply', /export\s+function\s+apply|export\s*\{[^}]*\bapply\b/.test(hostSrc))
check('宿主入口导出 name', /export\s+const\s+name\s*=/.test(hostSrc))
check('宿主 inject 是数组（可为空=可选依赖）', /export\s+const\s+inject\s*=\s*\[/.test(hostSrc))
check('用 ctx.inject 做可选注入（缺服务不抛错）', /\.inject\s*\(/.test(hostSrc))
check('用 ctx.effect 管生命周期', /\.effect\s*\(/.test(hostSrc))
check('路由用 kind: prefix（官方写法）', /kind:\s*['"]prefix['"]/.test(hostSrc))

// ── 6. 客户端入口（官方 ui-plugin.md「Client module」）──
const clientEntry = path.join(ROOT, String(pkg?.exports?.['./client'] ?? '').replace(/^\.\//, ''))
check('客户端入口文件存在', fs.existsSync(clientEntry), clientEntry.replace(ROOT, '.'))
const clientSrc = read(clientEntry)
check('客户端是 __ModuleLoader__.load 格式', /window\.__ModuleLoader__\.load\(/.test(clientSrc))
const clientId = /id:\s*['"]([^'"]+)['"]/.exec(clientSrc)?.[1]
check('客户端 id 等于包名', clientId === pkg?.name, `${clientId} vs ${pkg?.name}`)
check('客户端用 ctx.slots.inject + register', /slots\.inject\(/.test(clientSrc) && /slots\.register\(/.test(clientSrc))
check('客户端不渲染 iframe（官方明令禁止）', !/createElement\(\s*['"]iframe['"]/.test(clientSrc))
check('客户端不往 document.body 追加', !/document\.body\.appendChild/.test(clientSrc))

// ── 7. files 覆盖全部运行期文件 ──
const files = Array.isArray(pkg?.files) ? pkg.files : []
check('files 含 lib', files.some((f) => String(f).startsWith('lib')))
check('files 含 cordis.patch.yml', files.includes('cordis.patch.yml'))
check('files 含 locale', files.some((f) => String(f).startsWith('locale')))
check('files 含 icon', files.some((f) => String(f).startsWith('icon')))
// Apache-2.0 §4：分发物必须带上 NOTICE（npm 包只打 files 白名单，漏了就不随包分发）
check('files 含 LICENSE', files.includes('LICENSE'))
check('files 含 NOTICE', files.includes('NOTICE'))

// ── 8. 构建产物与源码一一对应 ──
function walkTs(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) walkTs(p, out)
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.push(p)
  }
  return out
}
// client/parts 是内联片段（进 lib/client/client.js），不单独产出 js
const srcs = walkTs(path.join(ROOT, 'src')).filter((s) => !/[\\/]client[\\/]parts[\\/]/.test(s))
const missing = srcs.filter((s) => {
  const rel = path.relative(path.join(ROOT, 'src'), s).replace(/\.ts$/, '.js')
  return !fs.existsSync(path.join(ROOT, 'lib', rel))
})
check(`构建产物齐全（${srcs.length} 个源文件）`, missing.length === 0,
  missing.map((m) => m.replace(ROOT, '.')).join(', '))
const withTypes = srcs.filter((s) => {
  const rel = path.relative(path.join(ROOT, 'src'), s).replace(/\.ts$/, '.js')
  const out = path.join(ROOT, 'lib', rel)
  if (!fs.existsSync(out)) return false
  return /\binterface\s+\w+\s*\{/.test(read(out))
})
check('产物里没有残留类型声明', withTypes.length === 0,
  withTypes.map((m) => m.replace(ROOT, '.')).join(', '))

// ── 输出 ──
const pass = rows.filter((r) => r.ok).length
const fail = rows.length - pass
const width = Math.max(...rows.map((r) => r.name.length)) + 2
for (const r of rows) {
  const mark = r.ok ? 'OK  ' : '!!  '
  const detail = r.detail ? `  ${r.detail}` : ''
  console.log(`  [${mark}] ${r.name.padEnd(width)}${detail}`)
}
console.log('')
console.log(`  ${rows.length} 项检查，${pass} 通过，${fail} 失败`)
if (fail) {
  console.log('')
  console.log('  失败项意味着插件可能装不上或加载后不工作——先修这些。')
  process.exit(1)
}
