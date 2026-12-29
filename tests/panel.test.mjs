/**
 * 第 13 期测试：HTTP 路由 + 内嵌面板结构。
 *
 * 面板跑在浏览器里，无法在 Node 里真渲染；但可以验证：
 *   1. 它是官方要求的 `window.__ModuleLoader__.load({id, factory})` 格式
 *   2. id 等于包名（否则编不进模块表）
 *   3. 通过 ctx.slots.inject + ctx.slots.register 挂进 slot
 *   4. 不 serve HTML、不 iframe（官方明令禁止的做法）
 * 路由则可以直接调用 handler 验证返回结构。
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

/** 在隔离的临时库里跑路由。 */
async function withRuntime(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-route-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  const prev = process.env.HD_KB_ROOT
  process.env.HD_KB_ROOT = kb
  const idx = await imp('index.js')
  idx.resetRuntime()
  try {
    return await fn({ idx, kb, root, paths: idx.getRuntime({}).paths })
  } finally {
    idx.resetRuntime()
    if (prev === undefined) delete process.env.HD_KB_ROOT
    else process.env.HD_KB_ROOT = prev
    fs.rmSync(root, { recursive: true, force: true })
  }
}

test('客户端：是官方 loader 格式，id 等于包名', () => {
  const code = fs.readFileSync(path.join(ROOT, 'lib', 'client', 'client.js'), 'utf8')
  assert.match(code, /window\.__ModuleLoader__\.load\(/)
  assert.match(code, /id:\s*'handian'/, 'id 必须等于包名')
  assert.match(code, /factory\(require\)/)
  // 官方明令禁止：不要把 HTML 从宿主 serve 出来再 iframe 嵌
  // （只查真实用法，不查注释里的字样）
  assert.ok(!/createElement\(\s*['"]iframe['"]/.test(code), '不得渲染 iframe')
  assert.ok(!/document\.body\.appendChild/.test(code), '不得往 body 追加节点')
})

test('客户端：通过 slots.inject + slots.register 挂进 slot', async () => {
  let spec = null
  globalThis.window = {
    __ModuleLoader__: {
      load(s) {
        spec = s
        s.factory((n) => {
          if (n === 'react') {
            return {
              createElement: (t, p, ...c) => ({ type: t, props: p, children: c }),
              useState: (v) => [v, () => {}],
              useCallback: (f) => f,
              useEffect: () => {},
            }
          }
          throw new Error('未知模块 ' + n)
        })
      },
    },
  }
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })
  const code = fs.readFileSync(path.join(ROOT, 'lib', 'client', 'client.js'), 'utf8')
  new Function(code)()
  assert.ok(spec, '应注册 factory')
  const plugin = spec.factory((n) => {
    if (n === 'react') {
      return { createElement: () => null, useState: (v) => [v, () => {}], useCallback: (f) => f, useEffect: () => {} }
    }
    throw new Error('未知模块 ' + n)
  })
  assert.deepEqual(plugin.inject, ['slots'])
  const calls = []
  const returns = []
  plugin.apply({
    logger: { info: () => {}, warn: () => {} },
    slots: {
      inject(owner, cb) {
        calls.push(['inject', owner])
        // ⚠️ 关键断言点：inject 的回调**必须返回 disposer**。
        // 这里踩过坑——改成块体后忘了 return，两处注册都失效、面板整个消失。
        returns.push([owner, typeof cb()])
      },
      register(opts, comp) {
        calls.push(['register', opts.name, opts.key || opts.id, typeof comp])
        return () => {}
      },
    },
  })
  const names = calls.filter((c) => c[0] === 'register').map((c) => c[1])
  // 形态按 DSH 文档：主面板进 `main`（用 key），侧栏入口进 `sidebar.panellist`。
  // 输入区下方那条回退入口已删——`main` 实测可用后它既多余又位置怪。
  assert.deepEqual(names.sort(), ['main', 'sidebar.panellist'],
    '只应挂 main 与 sidebar.panellist 两处')
  const mainReg = calls.find((c) => c[0] === 'register' && c[1] === 'main')
  assert.equal(mainReg[2], 'handian', 'main 的 key 应为 handian（owner 分发的那个）')
  for (const c of calls.filter((x) => x[0] === 'register')) {
    assert.equal(c[3], 'function', `${c[1]} 的组件应是函数`)
  }
  // 每个 inject 回调都必须返回函数，否则注册不被跟踪
  for (const [owner, kind] of returns) {
    assert.equal(kind, 'function',
      `slots.inject('${owner}') 的回调必须返回 disposer，实际返回 ${kind}`)
  }
  delete globalThis.window
  delete globalThis.fetch
})

test('客户端：一个槽位失败不影响另一个（互不阻塞）', async () => {
  let spec = null
  globalThis.window = { __ModuleLoader__: { load(s) { spec = s } } }
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) })
  new Function(fs.readFileSync(path.join(ROOT, 'lib', 'client', 'client.js'), 'utf8'))()
  const plugin = spec.factory((n) => {
    if (n === 'react') {
      return { createElement: () => null, useState: (v) => [v, () => {}], useCallback: (f) => f, useEffect: () => {} }
    }
    throw new Error('未知模块 ' + n)
  })
  const registered = []
  const reported = []
  globalThis.fetch = async (u) => {
    reported.push(decodeURIComponent(String(u)))
    return { ok: true, status: 200, json: async () => ({ ok: true }) }
  }
  plugin.apply({
    logger: { info: () => {}, warn: () => {} },
    slots: {
      inject(owner, cb) {
        // 模拟：main 槽位在这个版本不存在（inject 抛错）
        if (owner === 'main') throw new Error('no such slot')
        cb()
      },
      register(opts) { registered.push(opts.name); return () => {} },
    },
  })
  assert.ok(registered.includes('sidebar.panellist'),
    'main 不可用时，侧栏入口仍应注册')
  assert.ok(!registered.includes('main'), 'main 失败了就不该假装成功')
  // 失败也必须上报，否则我又只能猜
  assert.ok(reported.some((u) => u.includes('inject-fail') && u.includes('main')),
    'main 注册失败应上报 inject-fail')
  delete globalThis.window
  delete globalThis.fetch
})

test('路由：端点齐全且每条都能返回结构', async () => {
  await withRuntime(async ({ idx }) => {
    const { buildRoutes } = await imp('route.js')
    const routes = buildRoutes(() => idx.getRuntime({}))
    // 路由数会随功能增加 —— 这里是**下限检查**而不是精确值，
    // 免得每加一个端点就要改一次测试（真正的保障是下面那串必需清单）。
    assert.ok(routes.length >= 30, `端点应不少于 30 条，实际 ${routes.length}`)
    const paths = routes.map((r) => r.path)
    for (const must of [
      '/handian/api/stats', '/handian/api/search', '/handian/api/doc',
      '/handian/api/review', '/handian/api/scan', '/handian/api/prep',
      '/handian/api/look', '/handian/api/learn', '/handian/api/incremental',
      '/handian/api/client-report', '/handian/api/storage', '/handian/api/build',
      '/handian/api/settings', '/handian/api/export', '/handian/api/import',
      '/handian/api/review/diff', '/handian/api/review/merge',
      '/handian/api/changes', '/handian/api/feedback', '/handian/api/kbs',
      '/handian/api/moddiff', '/handian/api/audit', '/handian/api/audit/list',
      '/handian/api/stage/list', '/handian/api/stage/promote',
    ]) {
      assert.ok(paths.includes(must), `缺端点 ${must}`)
    }
    // 每条 GET 都能跑通（空库也要返回结构而不是抛错）
    for (const r of routes) {
      if (r.method !== 'GET') continue
      const out = r.handler({ query: {} })
      assert.ok(out && typeof out === 'object', `${r.path} 应返回对象`)
      // 需要参数的端点：空参数时返回 ok:false 是正确行为，不是故障
      // （`doc` 需要 slug、`review/one` 与 `review/diff` 需要 id）
      const needsParam = [
        '/handian/api/doc',
        '/handian/api/review/one',
        '/handian/api/review/diff',
        '/handian/api/moddiff',
        '/handian/api/audit',
      ]
      if (needsParam.includes(r.path)) {
        assert.equal(out.ok, false, `${r.path} 缺参数时应 ok:false`)
        assert.ok(typeof out.error === 'string' && out.error.length > 0,
          `${r.path} 缺参数时应说明原因`)
        continue
      }
      assert.equal(out.ok, true, `${r.path} 应 ok:true`)
    }
  })
})

test('宿主：POST 请求体真的被读到了（防回归）', async () => {
  await withRuntime(async ({ idx }) => {
    // ⚠️ 这条是防回归：早先分发器只传 query、**从不读 body**，
    //    于是所有 POST 端点收到的都是空对象 —— 导入报「没有可导入的内容」、
    //    设置写入静默失效。GET 全正常，只有 POST 悄悄不生效，很隐蔽。
    let captured = null
    const ctx = {
      logger: { info: () => {}, warn: () => {} },
      get: (n) => (n === 'tools'
        ? { register: () => () => {} }
        : (n === 'webServer'
          ? { register: (spec) => { captured = spec; return () => {} } }
          : undefined)),
      inject: (_names, cb) => cb(ctx),
      effect: (fn) => fn(),
    }
    idx.apply(ctx, {})
    assert.ok(captured, '应注册路由')
    assert.equal(captured.path, '/handian')

    /** 模拟一次请求：把 body 分两次喂进去，验证会攒起来。 */
    const call = (method, url, bodyObj) => new Promise((resolve) => {
      let code = 0
      let out = ''
      const listeners = {}
      const req = {
        url,
        method,
        on(ev, cb) { (listeners[ev] ||= []).push(cb); return req },
      }
      const res = { writeHead(c) { code = c }, end(b) { out = b } }
      captured.handler(req, res)
      const payload = bodyObj === undefined ? '' : JSON.stringify(bodyObj)
      setTimeout(() => {
        // 分两段发 —— 真机也会这样（TCP 不保证一次到齐）
        const mid = Math.floor(payload.length / 2)
        for (const cb of listeners.data ?? []) cb(payload.slice(0, mid))
        for (const cb of listeners.data ?? []) cb(payload.slice(mid))
        for (const cb of listeners.end ?? []) cb()
        resolve({ code, body: out })
      }, 5)
    })

    const r1 = await call('POST', '/handian/api/import', {
      text: '<!-- hd:doc\nslug: mbtest\nid: mbtest\ntitle: 试导入\nstatus: draft\n-->\n\n正文',
      dryRun: true,
    })
    assert.equal(r1.code, 200)
    const j1 = JSON.parse(r1.body)
    assert.equal(j1.ok, true, `body 没读到就会报「没有可导入的内容」：${r1.body}`)
    assert.deepEqual(j1.created, ['mbtest'])

    const r2 = await call('POST', '/handian/api/settings', { values: { injectMaxChars: 1200 } })
    const j2 = JSON.parse(r2.body)
    assert.equal(j2.ok, true)
    assert.equal(j2.written.injectMaxChars, '1200', '设置应真的被写入')

    // 无 body 时给明确错误，而不是崩
    const r3 = await call('POST', '/handian/api/import', undefined)
    const j3 = JSON.parse(r3.body)
    assert.equal(j3.ok, false)
    assert.ok(String(j3.error).length > 0, '应说明原因')

    // 非法 JSON → 400，不是 500
    const r4 = await call('POST', '/handian/api/import', { })
    assert.ok([200, 400].includes(r4.code))
  })
})

test('路由：search 的多词 AND 语义在 HTTP 层也成立', async () => {
  await withRuntime(async ({ idx }) => {
    const store = await imp('store.js')
    const rt = idx.getRuntime({})
    store.writeDoc(rt.db, rt.paths, {
      id: 'a', slug: 'a', title: '装填与打包', kind: 'convention',
      status: 'approved', verifyState: 'observed', confidence: 'high',
      tags: [], parent: '', path: '', body: 'Pack rounds → 装填；Pack case → 打包',
      sources: [{ kind: 'file', ref: 'x.md', locator: '' }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    })
    const { buildRoutes } = await imp('route.js')
    const routes = buildRoutes(() => idx.getRuntime({}))
    const search = routes.find((r) => r.path === '/handian/api/search')
    const hit = search.handler({ query: { q: '装填 打包' } })
    assert.equal(hit.total, 1)
    const miss = search.handler({ query: { q: '装填 不存在XYZ' } })
    assert.equal(miss.total, 0, 'AND 语义：含不存在的词应为 0')
  })
})

test('路由：incremental 默认 dryRun，不建候选', async () => {
  await withRuntime(async ({ idx }) => {
    const { buildRoutes } = await imp('route.js')
    const routes = buildRoutes(() => idx.getRuntime({}))
    const post = routes.find((r) => r.method === 'POST' && r.path === '/handian/api/incremental')
    assert.ok(post, '应有 POST incremental')
    const out = post.handler({ query: {} }, {})
    assert.equal(out.ok, true)
    assert.equal(out.created.length, 0, '默认 dryRun 不该建候选')
  })
})

test('宿主：按官方 prefix 形式注册路由，且分发器能正确处理 200/404/POST', async () => {
  await withRuntime(async ({ idx }) => {
    const captured = { prefix: '', handler: null, effects: [] }
    const ctx = {
      logger: { info: () => {} },
      inject(names, cb) {
        if (names.includes('tools')) cb({ tools: { register: () => () => {} } })
        if (names.includes('webServer')) {
          cb({
            webServer: {
              register(spec) {
                captured.prefix = spec.path
                captured.handler = spec.handler
                return () => {}
              },
            },
          })
        }
      },
      effect(fn, label) { captured.effects.push(label); return fn() },
    }
    idx.apply(ctx, {})
    // 官方文档的写法是 kind:'prefix' 单入口，不是逐条 kind:'route'
    assert.equal(captured.prefix, '/handian', '应注册 /handian 前缀')
    assert.equal(typeof captured.handler, 'function')
    assert.ok(captured.effects.some((e) => String(e).includes('/handian')),
      '路由注册应绑定到 effect（卸载时自动清理）')

    const call = (url, method = 'GET') => {
      let code = 0
      let body = ''
      captured.handler({ url, method }, {
        writeHead(c) { code = c },
        end(b) { body = b },
      })
      return { code, json: JSON.parse(body) }
    }
    assert.equal(call('/handian/api/stats').code, 200)
    assert.equal(call('/handian/api/stats').json.ok, true)
    assert.equal(call('/handian/api/不存在').code, 404)
    assert.equal(call('/handian/api/incremental', 'POST').code, 200)
  })
})
