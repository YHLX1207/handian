/**
 * 汉典（TypeScript 版）测试。
 *
 * 跑法：node --test tests/
 *
 * 覆盖重点（都是踩过的坑）：
 *   1. YAML 子集解析：kind / exclude 不能丢（早期正则版把 49 篇错成 296 篇）
 *   2. 清单枚举：`_空骨架` 必须被排除
 *   3. 检索：多词 AND、中文 2 字词、无命中返回空
 *   4. frontmatter 往返：解析 → 序列化 → 再解析，字段不丢
 *   5. 构建产物：lib/ 与 src/ 一一对应，且无类型残留
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.dirname(HERE)
const LIB = path.join(ROOT, 'lib', 'host')

const yamlite = await import('file:///' + path.join(LIB, 'yamlite.js').replace(/\\/g, '/'))
const model = await import('file:///' + path.join(LIB, 'model.js').replace(/\\/g, '/'))
const store = await import('file:///' + path.join(LIB, 'store.js').replace(/\\/g, '/'))
const searchMod = await import('file:///' + path.join(LIB, 'search.js').replace(/\\/g, '/'))

test('YAML：内联映射与块状列表都能解析', () => {
  const text = `
schema_version: 1
knowledge_roots:
  - {path: 10_规范, kind: convention}
  - path: 40_模组档案
    kind: profile
    include:
      - "*.md"
    exclude:
      - _空骨架
      - 模组清单.md
  - {path: 50_知识, kind: ""}
`
  const out = yamlite.parseYaml(text)
  assert.equal(out.schema_version, 1)
  const roots = out.knowledge_roots
  assert.equal(roots.length, 3)
  assert.equal(roots[0].path, '10_规范')
  assert.equal(roots[0].kind, 'convention')
  // 关键：块状写法的 kind 与 exclude 不能丢
  assert.equal(roots[1].path, '40_模组档案')
  assert.equal(roots[1].kind, 'profile')
  assert.deepEqual(roots[1].include, ['*.md'])
  assert.deepEqual(roots[1].exclude, ['_空骨架', '模组清单.md'])
  assert.equal(roots[2].kind, '')
})

/**
 * 真实知识库根 —— **不靠目录层级推导**。
 *
 * ⚠️ 早先写的是 `path.resolve(ROOT, '..', '..')`，它假设插件目录是
 *    `<项目>/知识库/90_工具/handian`。插件搬到 `<项目>/handian` 后
 *    这个推导指向了 `<项目>/..`（错的），测试就静默拿不到数据。
 *
 * 现在按同一优先级问**运行时的路径解析**：环境变量 → 配置 → 内置默认。
 */
/**
 * 真实知识库根 —— **直接问运行时的路径解析器**。
 *
 * ⚠️ 历史教训（2026-10-28，第二次踩同一个坑）：
 *   ① 最初写 `path.resolve(ROOT, '..', '..')`，假设插件在
 *      `<项目>/知识库/90_工具/handian`。插件搬到 `<项目>/handian` 后失效。
 *   ② 改成「从构建产物正则扒 `DEFAULT_KB_ROOT`」——**又错了**：
 *      `DEFAULT_KB_ROOT` 是**编译期常量**（旧路径 `...\知识库`），
 *      而运行时优先读**位置指针** `~/.dsh/handian-location.json`。
 *      于是测试去读一个**已被清空的旧目录**，断言全为 0，
 *      而插件本身完全正常。
 *
 * 现在调用 `resolvePaths({})` —— 它就是运行时的真相，优先级
 * （环境变量 → 指针 → 默认）与插件完全一致，不会再分叉。
 *
 * 用 `await` 是因为 `paths.js` 是 ESM，顶层 import 要在模块加载时做；
 * 这里做成**惰性缓存**，避免每个 test 都 import 一次。
 */
let _kbRootCache = null
async function realKbRoot() {
  if (process.env.HD_KB_ROOT) return process.env.HD_KB_ROOT
  if (_kbRootCache !== null) return _kbRootCache
  try {
    const P = await import('file:///' + path.join(LIB, 'paths.js').replace(/\\/g, '/'))
    _kbRootCache = P.resolvePaths({}).kbRoot ?? ''
  } catch { _kbRootCache = '' }
  return _kbRootCache
}

test('YAML：注释与空行被跳过', () => {
  const out = yamlite.parseYaml('# 注释\n\na: 1\n\n# 又一个注释\nb: 2\n')
  assert.deepEqual(out, { a: 1, b: 2 })
})

test('清单：真实 sources.yml 解析出 4 个知识源且 exclude 正确', async () => {
  const kbRoot = await realKbRoot()
  if (!kbRoot || !fs.existsSync(kbRoot)) return // 找不到就跳过
  const p = { kbRoot, manifestPath: path.join(kbRoot, '.hd', 'sources.yml') }
  if (!fs.existsSync(p.manifestPath)) return // 没有清单就跳过（用默认值）
  const mf = store.loadManifest(p)
  assert.equal(mf.knowledge_roots.length, 4)
  const profile = mf.knowledge_roots.find((r) => r.path === '40_模组档案')
  assert.ok(profile, '应有 40_模组档案')
  assert.equal(profile.kind, 'profile')
  assert.ok(profile.exclude.includes('_空骨架'), '_空骨架 必须被排除')
})

test('检索：多词按 AND，中文 2 字词也查得到', async () => {
  const kbRoot = await realKbRoot()
  if (!kbRoot || !fs.existsSync(kbRoot)) return // 找不到真实库就跳过
  // CI/新机器上没有知识文档：跳过（否则会在空库上断言「应有命中」）
  if (!fs.existsSync(path.join(kbRoot, '10_规范'))) return
  const rt = {
    kbRoot,
    derivedDir: path.join(kbRoot, '.hd'),
    dbPath: path.join(kbRoot, '.hd', 'handian.test.db'),
    manifestPath: path.join(kbRoot, '.hd', 'sources.yml'),
    versionsDir: '', backupsDir: '', reviewDir: '',
  }
  for (const f of [rt.dbPath, rt.dbPath + '-wal', rt.dbPath + '-shm']) {
    if (fs.existsSync(f)) fs.unlinkSync(f)
  }
  return import('file:///' + path.join(LIB, 'db', 'db.js').replace(/\\/g, '/')).then((m) => {
    const h = m.openDb(rt.dbPath)
    store.syncFromDisk(h, rt)
    const n1 = searchMod.search(h, '装填 打包', {}, 50).length
    const n2 = searchMod.search(h, '装填 不存在的词XYZ', {}, 50).length
    const n3 = searchMod.search(h, '不存在XYZ', {}, 50).length
    m.closeDb()
    try { fs.unlinkSync(rt.dbPath) } catch {}
    assert.ok(n1 > 0, '装填 打包 应有命中')
    assert.equal(n2, 0, 'AND 语义：含不存在的词应为 0')
    assert.equal(n3, 0, '完全无关的词应为 0')
  })
})

test('frontmatter：解析 → 序列化 → 再解析，字段不丢', () => {
  const doc = {
    id: 'x1', slug: 'x1', title: '装填与打包',
    kind: 'convention', status: 'approved', verifyState: 'observed',
    confidence: 'high', tags: ['弹药', '操作'], parent: '',
    path: '', body: '\n正文第一行\n正文第二行\n',
    sources: [{ kind: 'file', ref: 'a.json', locator: 'k1' }],
    createdAt: '2026-10-26T00:00:00.000Z',
    updatedAt: '2026-10-26T00:00:00.000Z',
  }
  const text = model.serializeDoc(doc)
  const back = model.parseDoc(text, 'C:/tmp/x1.md', '')
  assert.equal(back.title, doc.title)
  assert.equal(back.kind, doc.kind)
  assert.equal(back.status, doc.status)
  assert.deepEqual(back.tags, doc.tags)
  assert.equal(back.sources.length, 1)
  assert.equal(back.sources[0].ref, 'a.json')
  assert.equal(back.sources[0].locator, 'k1')
  assert.ok(back.body.includes('正文第一行'))
})

test('构建产物：src 与 lib 一一对应，且无类型残留', () => {
  const walk = (dir, out = []) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        // client/parts：客户端片段由 build.mjs 内联进 client.js，不单独产出文件
        if (e.name === 'parts' && path.basename(dir) === 'client') continue
        walk(p, out)
      }
      else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.push(p)
    }
    return out
  }
  const srcs = walk(path.join(ROOT, 'src'))
  assert.ok(srcs.length > 0, 'src 下应有 .ts')
  for (const s of srcs) {
    const rel = path.relative(path.join(ROOT, 'src'), s).replace(/\.ts$/, '.js')
    const out = path.join(ROOT, 'lib', rel)
    assert.ok(fs.existsSync(out), `缺构建产物: ${rel}`)
    const code = fs.readFileSync(out, 'utf8')
    assert.ok(!/\binterface\s+\w+\s*\{/.test(code), `${rel} 残留 interface`)
    assert.ok(!/^\s*(export\s+)?type\s+\w+\s*=/m.test(code), `${rel} 残留 type`)
  }
})

test('插件入口：inject 为空数组（可选依赖），apply 是函数', async () => {
  const mod = await import('file:///' + path.join(LIB, 'index.js').replace(/\\/g, '/'))
  assert.equal(mod.name, 'handian')
  assert.deepEqual(mod.inject, [])
  assert.equal(typeof mod.apply, 'function')
})

test('插件入口：webServer 缺失时不抛错，工具照常注册', async () => {
  const mod = await import('file:///' + path.join(LIB, 'index.js').replace(/\\/g, '/'))
  const tools = []
  const effects = []
  const ctx = {
    logger: { info: () => {} },
    inject(names, cb) {
      // 只提供 tools；webServer 缺失
      if (names.includes('tools')) {
        cb({ tools: { register: (t) => { tools.push(t.name); return () => {} } } })
      }
    },
    effect(fn, label) { effects.push(label); return fn() },
  }
  mod.apply(ctx, {})
  // 汉化专用能力必须在列，不能丢
  for (const must of ['hd_ask', 'hd_get', 'hd_list', 'hd_stats',
                      'hd_prep', 'hd_look', 'hd_scan', 'hd_incremental',
                      'hd_learn', 'hd_review', 'hd_propose']) {
    assert.ok(tools.includes(must), `缺工具 ${must}`)
  }
  assert.ok(effects.some((e) => String(e).includes('lifecycle')), '应注册生命周期 effect')
  mod.resetRuntime()
})


// ── 原批次审计回归（已按被测模块归位）──────────────────────────

test('清单：`dsh.client` 不设 `immediately: true`（否则每个会话都加载面板 bundle）', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  const client = pkg?.dsh?.client ?? {}
  assert.notEqual(client.immediately, true,
    '`immediately: true` 会让客户端 bundle 全局立即加载，应移除（见本条注释）')
  assert.equal(client.platform, 'web', '面板是 web 端插件')
})
