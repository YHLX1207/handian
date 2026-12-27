/**
 * 重载汉典插件到正在运行的 DSH —— **不需要重启**。
 *
 * 实测依据（2026-10-27）
 * ---------------------
 *   ① 改 `lib/` 下的文件          → **不触发**重载（改文件后端点没变）
 *   ② `dsh plugin remove`          → 插件卸载（端点消失）
 *   ③ `remove` + `add`             → **重新加载**（新端点出现，builtAt 更新）
 *
 * 且进程没重启：`processStartedAt` 始终是 DSH 启动时刻，`uptime` 一直增长。
 *
 * 为什么要这个脚本
 * ----------------
 * 之前我以为「宿主代码改动必须重启 DSH」，于是反复让用户重启。
 * 实测证明不必 —— 只要走 `remove` + `add`。但**有两点时序要求**：
 *   1. `remove` 后要等它真的卸载完（PNPM 写完 + 宿主响应）
 *   2. `add` 后要等它真的加载完
 * 手工敲命令容易太快，于是脚本里带等待与**验证**。
 *
 * 用法
 * ----
 *   node scripts/reload.mjs          # 构建 → 重装 → 等到 /api/build 变化
 *   node scripts/reload.mjs --check  # 只看当前跑的是哪一版
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// scripts/ 位于仓库根下一级
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const PKG = 'handian'
const PROFILE = process.env.HD_DSH_PROFILE || 'desktop'
const DSH = process.env.HD_DSH_CLI ||
  'D:\\Program Files\\DSH\\resources\\runtime\\cli\\bin\\dsh.cmd'

const onlyCheck = process.argv.includes('--check')

/**
 * GUI 端口 —— **自动探测**，不用再传环境变量。
 *
 * 为什么不能写死：DSH 每次启动挑的端口不一定相同
 * （本会话里见过 8485、14085、7390、6182、11336）。
 * 早先写死 8485，结果每次都要手动 `$env:HD_DSH_PORT=...`，
 * 忘了就得到「插件未加载 / 端点不可达」的误导性结论 ——
 * 插件其实好好的，只是探错了端口。
 *
 * 探测顺序：
 *   1. `HD_DSH_PORT`（显式指定优先）
 *   2. 本机**正在监听**的端口里，逐个试 `/handian/api/build`
 *   3. 都失败时退回常见候选（防止 netstat 不可用）
 */
let PORT = process.env.HD_DSH_PORT || ''

/** 本机正在监听的 TCP 端口（去重、排除系统端口）。 */
function listeningPorts() {
  try {
    const out = String(execFileSync('netstat', ['-ano', '-p', 'TCP'], {
      encoding: 'utf8', timeout: 8000, windowsHide: true,
    }))
    const ports = new Set()
    for (const line of out.split('\n')) {
      // 形如：TCP    127.0.0.1:14085    0.0.0.0:0    LISTENING    15180
      const m = /^\s*TCP\s+\S*?:(\d+)\s+\S+\s+LISTENING/i.exec(line)
      if (!m) continue
      const p = Number(m[1])
      if (p > 1024 && p < 65536) ports.add(p)
    }
    return [...ports]
  } catch {
    return []
  }
}

/**
 * 试一个端口，返回 `/handian/api/build` 的响应或 null。
 *
 * ⚠️ **不能只看 HTTP 200**：本机有别的服务也返回 200 + JSON
 * （实测 13767 回 `{"errcode":200,"message":"METHOD_NOT_ALLOWED"}`），
 * 只看状态码就会把它误当成汉典，于是重载脚本盯着一个无关端口等，
 * 等到超时还以为「插件没装上」—— 其实早就装好并生效了。
 *
 * 所以必须验证响应**长得像我们的端点**：`ok === true` 且有 `builtAt` 字符串。
 */
async function probe(port) {
  const http = await import('node:http')
  return new Promise((resolve) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/handian/api/build', timeout: 1200 },
      (res) => {
        let body = ''
        res.on('data', (c) => { body += c })
        res.on('end', () => {
          if (res.statusCode !== 200) return resolve(null)
          try {
            const d = JSON.parse(body)
            // 必须是汉典自己的端点（别的服务也会返回 200 + JSON）
            if (!d || d.ok !== true || typeof d.builtAt !== 'string') return resolve(null)
            resolve(d)
          } catch { resolve(null) }
        })
      },
    )
    req.on('error', () => resolve(null))
    req.on('timeout', () => { req.destroy(); resolve(null) })
    req.end()
  })
}

/** 解析出真正在跑汉典的那个端口。 */
async function resolvePort() {
  if (PORT) {
    const ok = await probe(Number(PORT))
    if (ok) return Number(PORT)
    console.log(`  ⚠️ 指定的端口 ${PORT} 上没有汉典端点，改为自动探测`)
  }
  // ① 本机监听端口
  const live = listeningPorts()
  for (const p of live) {
    if (await probe(p)) return p
  }
  // ② 常见候选（netstat 不可用或端口列表拿不到时兜底）
  for (const p of [14085, 8485, 7390, 6182, 11336, 3000, 8080]) {
    if (live.includes(p)) continue
    if (await probe(p)) return p
  }
  return 0
}

/** 问运行中的插件：你跑的是哪一版。 */
async function runningBuild() {
  if (!PORT) return null
  return probe(Number(PORT))
}

/** 磁盘上最新一次构建的时刻。 */
function builtOnDisk() {
  const f = path.join(ROOT, 'lib', 'host', 'build-info.js')
  try {
    // 引号两种都要匹配 —— `stripTypeScriptTypes` 会把源码里的单引号原样留下
    const m = /BUILD_MARKER\s*=\s*['"]([^'"]+)['"]/.exec(fs.readFileSync(f, 'utf8'))
    return m?.[1] ?? null
  } catch {
    return null
  }
}

/**
 * 跑 dsh 命令。
 *
 * ⚠️ 两个 Windows 坑（都踩过）：
 *   1. `execFileSync` **不能直接跑 `.cmd`**（EINVAL）—— 必须经 shell
 *   2. 经 shell 后**参数不自动转义** —— DSH 路径与项目路径都含空格，
 *      必须自己加引号，否则报「'D:\Program' 不是内部或外部命令」
 */
function runDsh(args) {
  const q = (s) => (/[\s"&()]/.test(s) ? '"' + s.replace(/"/g, '\\"') + '"' : s)
  const cmd = q(DSH) + ' ' + args.map(q).join(' ')
  execFileSync(cmd, { stdio: 'pipe', shell: true, windowsHide: true })
}

async function main() {
  // 先定端口：探不到就明确报错，别让它看起来像「插件没装」
  const found = await resolvePort()
  if (!found) {
    console.error('  ✗ 探不到汉典端点。可能是：')
    console.error('    ① DSH 没在运行；② 插件没装上；③ webServer 服务不可用')
    console.error('    可显式指定端口再试：$env:HD_DSH_PORT="14085"; node scripts/reload.mjs --check')
    process.exitCode = 1
    return
  }
  PORT = String(found)
  console.log('  端口: ' + PORT)

  const running = await runningBuild()
  const disk = builtOnDisk()

  if (onlyCheck) {
    console.log('  进程里跑的：' + (running?.builtAt ?? '插件未加载 / 端点不可达'))
    console.log('  磁盘上的：  ' + (disk ?? '未构建'))
    if (running && disk) {
      console.log('  ' + (running.builtAt === disk ? '✅ 一致' : '⚠️ 不一致 —— 需要重载'))
    }
    console.log(`  进程启动：${running?.processStartedAt ?? '—'}　已运行 ${running?.uptimeSec ?? '—'} 秒`)
    return
  }

  console.log('  运行中: ' + (running?.builtAt ?? '（未加载）'))

  // ① 构建
  console.log('  ① 构建…')
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs')], { stdio: 'pipe' })
  const want = builtOnDisk()
  console.log('     期望版本: ' + want)

  // ② 卸载 → ③ 安装。**必须分两步且各等一会儿**：
  //    实测「一次 remove+add」有时 add 太快、pnpm 还在写，宿主读到旧的。
  console.log('  ② 卸载…')
  try {
    runDsh(['plugin', '--profile', PROFILE, 'remove', PKG])
  } catch { /* 本来就没装也不影响 */ }
  await new Promise((r) => setTimeout(r, 2500))

  console.log('  ③ 安装…')
  runDsh(['plugin', '--profile', PROFILE, 'add', 'file:' + ROOT])

  // ④ 验证：轮询等它变成期望版本（最多 40 秒）
  console.log('  ④ 等宿主加载…')
  for (let i = 1; i <= 20; i++) {
    await new Promise((r) => setTimeout(r, 2000))
    const now = await runningBuild()
    if (now?.builtAt === want) {
      console.log(`     ✅ 已加载新版本（等了约 ${i * 2} 秒）`)
      console.log(`        进程启动：${now.processStartedAt}　uptime ${now.uptimeSec} 秒`)
      console.log('        **DSH 没有重启** —— 只是插件被重新加载')
      return
    }
    if (i % 5 === 0) console.log(`     … 还没生效（${i * 2} 秒）`)
  }
  console.error('     ⚠️ 40 秒内没等到新版本。可能 DSH 需要真重启：')
  console.error('        完全退出并重开 DSH。')
  process.exitCode = 1
}

main()
