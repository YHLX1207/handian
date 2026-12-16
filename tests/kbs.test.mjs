/**
 * kbs（多知识库）/ feedback（反馈）/ changes（变更检测）/ distill（提炼）测试。
 *
 * 这四项都是 Python 版有、TS 版重写时丢了的回归项：
 *   - kbs / feedback：schema 里早就有表，但**没有任何读写代码**（表空转）
 *   - changes：`hd_incremental` 需要它才知道「哪些译文变过」
 *   - distill：会话结论不能自动沉淀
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

const P = await imp('paths.js')
const dbMod = await imp('db/db.js')
const store = await imp('store.js')
const KB = await imp('kbs.js')
const FB = await imp('feedback.js')
const CH = await imp('changes.js')
const DI = await imp('distill.js')
const S = await imp('settings.js')

function freshKb(name = '知识库') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-x-'))
  const kb = path.join(root, name)
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  // ⚠️ **必须显式给 projectRoot**。
  // 实测事故：`projectRoot` 早先从全局位置指针（`~/.dsh/handian-location.json`）
  // 取，于是测试里 `path.join(P.projectRoot(c.paths), '汉化成果', '已上传')`
  // 解析成了**真实项目**，测试写入了 6 个垃圾文件（100.json/200.json/b.json…）
  // 到真实译文目录。虽然 `resolvePaths` 现在「显式 kbRoot 时不看指针」，
  // 这里再显式钉住，双保险。
  const paths = P.resolvePaths({ kbRoot: kb, projectRoot: root })
  P.ensureDirs(paths)
  // 兜底断言：项目根必须在临时目录内，绝不允许指向真实项目
  if (!paths.projectRoot.startsWith(root)) {
    throw new Error(`测试夹具异常：projectRoot 跑出临时目录 → ${paths.projectRoot}`)
  }
  return { root, kb, paths }
}

function fresh(name) {
  const base = freshKb(name)
  const db = dbMod.openDb(base.paths.dbPath)
  return {
    ...base, db,
    cleanup: () => { dbMod.closeDb(); fs.rmSync(base.root, { recursive: true, force: true }) },
  }
}

function put(ctx, slug, title, body) {
  const doc = {
    id: slug, slug, title, kind: 'convention', status: 'approved',
    verifyState: 'observed', confidence: 'high', tags: [], parent: '', path: '', body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  store.writeDoc(ctx.db, ctx.paths, doc)
  return doc
}

// ── kbs ────────────────────────────────────────────────────────────

test('kbs：没有注册表时 → 只有一个「本库」（单库行为不变）', () => {
  const c = fresh()
  try {
    const reg = KB.load(c.paths)
    assert.equal(reg.kbs.length, 1)
    assert.equal(path.resolve(reg.kbs[0].root), path.resolve(c.paths.kbRoot))
    assert.equal(reg.kbs[0].scope, 'project')
    assert.ok(!fs.existsSync(KB.registryPath(c.paths)), '不该凭读写注册表')
  } finally { c.cleanup() }
})

test('kbs：注册表在知识库根（不在 .hd/），删了不影响知识', () => {
  const c = fresh()
  try {
    const f = KB.registryPath(c.paths)
    assert.equal(f, path.join(c.paths.kbRoot, 'hd-kbs.yml'))
    assert.ok(!f.includes('.hd'), '**不能放 .hd/ 里** —— 派生态会被删/被迁移')
  } finally { c.cleanup() }
})

test('kbs：注册另一个库（只登记，不复制内容）', () => {
  const c = fresh()
  const other = freshKb('另一库')
  try {
    const added = KB.add(c.paths, '共享', other.kb, { name: '共享库', scope: 'user' })
    assert.equal(added.id, '共享')
    assert.equal(added.scope, 'user')
    assert.ok(fs.existsSync(KB.registryPath(c.paths)))
    // 另一个库的内容没被复制过来
    const before = fs.readdirSync(path.join(c.kb, '50_知识')).length
    assert.equal(before, 0, '本库不该多出别人的文件')
    assert.deepEqual(KB.load(c.paths).kbs.map((k) => k.id).sort(), ['共享', '本库'].sort())
  } finally { c.cleanup(); fs.rmSync(other.root, { recursive: true, force: true }) }
})

test('kbs：root 必须是绝对路径、scope 必须合法、id 不许重复', () => {
  const c = fresh()
  try {
    assert.throws(() => KB.add(c.paths, 'x', 'relative/path'), /绝对路径/)
    assert.throws(() => KB.add(c.paths, 'x', c.kb, { scope: 'weird' }), /scope/)
    KB.add(c.paths, 'dup', c.kb)
    assert.throws(() => KB.add(c.paths, 'dup', c.kb), /已有同名/)
  } finally { c.cleanup() }
})

test('kbs：注销只是不再登记，**文件一个都不删**', () => {
  const c = fresh()
  const other = freshKb('另一库')
  try {
    fs.writeFileSync(path.join(other.kb, '50_知识', 'x.md'), '---\ntitle: 甲\n---\n正文', 'utf8')
    KB.add(c.paths, '临时', other.kb)
    const r = KB.remove(c.paths, '临时')
    assert.equal(r.removed, '临时')
    assert.ok(fs.existsSync(path.join(other.kb, '50_知识', 'x.md')), '对方文件必须还在')
    assert.ok(r.note.includes('没删') || r.note.includes('不删'))
  } finally { c.cleanup(); fs.rmSync(other.root, { recursive: true, force: true }) }
})

test('kbs：至少要留一个库（不许全注销）', () => {
  const c = fresh()
  try {
    const reg = KB.load(c.paths)
    assert.throws(() => KB.remove(c.paths, reg.kbs[0].id), /至少要保留一个/)
  } finally { c.cleanup() }
})

test('kbs：设默认库', () => {
  const c = fresh()
  const other = freshKb('另一库')
  try {
    KB.add(c.paths, '乙库', other.kb)
    KB.setDefault(c.paths, '乙库')
    assert.equal(KB.load(c.paths).default, '乙库')
    assert.equal(KB.resolve(c.paths), other.kb, '不给 id 应用默认库')
    assert.throws(() => KB.setDefault(c.paths, '不存在'), /没有知识库/)
  } finally { c.cleanup(); fs.rmSync(other.root, { recursive: true, force: true }) }
})

test('kbs：注册表损坏时安静回落默认（不让 YAML 搞挂知识库）', () => {
  const c = fresh()
  try {
    fs.writeFileSync(KB.registryPath(c.paths), '{ 这不是合法 YAML : : :', 'utf8')
    const reg = KB.load(c.paths)
    assert.equal(reg.kbs.length, 1, '应回落默认')
    assert.equal(path.resolve(reg.kbs[0].root), path.resolve(c.paths.kbRoot))
  } finally { c.cleanup() }
})

test('kbs：跨库检索能读到另一个库的知识，并标注来源', () => {
  const c = fresh()
  const other = freshKb('另一库')
  try {
    // 另一库里放一篇「只有它有」的知识
    fs.writeFileSync(
      path.join(other.kb, '50_知识', 'only-there.md'),
      '---\nid: only-there\nschema: 2\ntitle: 只在另一库\ntitle2: x\nkind: issue\nstatus: approved\nverifyState: observed\nconfidence: high\n---\n\n独特内容桨叶\n',
      'utf8')
    put(c, 'here', '本库的', '本库内容')
    KB.add(c.paths, '乙库', other.kb)

    const hits = KB.searchMulti(c.paths, c.db, '桨叶')
    assert.ok(hits.length >= 1, '应能从另一库搜到')
    assert.equal(hits[0].sourceKb, '乙库')
    assert.equal(hits[0].isCurrentKb, false)

    // 只搜本库 → 搜不到
    const only = KB.searchMulti(c.paths, c.db, '桨叶', { kbIds: ['本库'] })
    assert.equal(only.length, 0)
  } finally { c.cleanup(); fs.rmSync(other.root, { recursive: true, force: true }) }
})

test('kbs：列出时报告每个库的真实状态', () => {
  const c = fresh()
  try {
    put(c, 'a1', '甲', '正文')
    const rows = KB.list(c.paths)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].exists, true)
    assert.equal(rows[0].docs, 1, '应数出真实篇数')
    assert.equal(rows[0].isDefault, true)
    assert.equal(rows[0].isCurrent, true)
  } finally { c.cleanup() }
})

// ── feedback ───────────────────────────────────────────────────────

test('feedback：记一条并读到', () => {
  const c = fresh()
  try {
    put(c, 'f1', '甲', '正文')
    const r = FB.add(c.db, 'f1', true, '有用')
    assert.ok(r.id > 0)
    const rows = FB.forDoc(c.db, 'f1')
    assert.equal(rows.length, 1)
    assert.equal(rows[0].helpful, true)
    assert.equal(FB.currentSentiment(c.db, 'f1'), true)
  } finally { c.cleanup() }
})

test('feedback：只追加 —— 改主意就再记一条，历史保留', () => {
  const c = fresh()
  try {
    put(c, 'f2', '甲', '正文')
    FB.add(c.db, 'f2', true, '第一印象好')
    FB.add(c.db, 'f2', false, '后来发现不对')
    const rows = FB.forDoc(c.db, 'f2')
    assert.equal(rows.length, 2, '**两条都要在**，不更新不删除')
    assert.equal(rows[0].helpful, false, '最新的在前')
    assert.equal(FB.currentSentiment(c.db, 'f2'), false, '当前态度=最新那条')
  } finally { c.cleanup() }
})

test('feedback：统计', () => {
  const c = fresh()
  try {
    put(c, 'g1', '甲', '正文')
    put(c, 'g2', '乙', '正文')
    FB.add(c.db, 'g1', true)
    FB.add(c.db, 'g2', false)
    FB.add(c.db, 'g2', false)
    const st = FB.stats(c.db)
    assert.equal(st.total, 3)
    assert.equal(st.helpful, 1)
    assert.equal(st.unhelpful, 2)
    assert.equal(st.docs, 2)
  } finally { c.cleanup() }
})

test('feedback：没有反馈时 sentiment 是 null（不是 false）', () => {
  const c = fresh()
  try {
    assert.equal(FB.currentSentiment(c.db, '不存在'), null)
    assert.equal(FB.stats(c.db).total, 0)
  } finally { c.cleanup() }
})

test('feedback：找出「明确被标为没用」的（用于发现该合并/删掉的）', () => {
  const c = fresh()
  try {
    put(c, 'u1', '甲', '正文')
    FB.add(c.db, 'u1', false)
    FB.add(c.db, 'u1', false)
    const bad = FB.unhelpfulDocs(c.db)
    assert.equal(bad.length, 1)
    assert.equal(bad[0].count, 2)
  } finally { c.cleanup() }
})

// ── changes ────────────────────────────────────────────────────────

test('changes：首次快照把现有文件当基线（不是全算新增）', () => {
  const c = fresh()
  try {
    // 造一个成果文件
    const rdir = path.join(P.projectRoot(c.paths), '汉化成果', '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    fs.writeFileSync(path.join(rdir, '100.json'), '{"a":1}', 'utf8')
    const d1 = CH.snapshot(c.paths)
    assert.ok(d1.total >= 1)
    // 基线已在磁盘
    assert.ok(fs.existsSync(path.join(c.paths.derivedDir, 'changes.json')))
  } finally { c.cleanup() }
})

test('changes：改内容能被检出，改回即消失（哈希判据不是时间）', () => {
  const c = fresh()
  try {
    const rdir = path.join(P.projectRoot(c.paths), '汉化成果', '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    const f = path.join(rdir, '200.json')
    fs.writeFileSync(f, '{"a":1}', 'utf8')
    CH.snapshot(c.paths)

    const orig = fs.readFileSync(f)
    fs.writeFileSync(f, '{"a":2}', 'utf8')
    const d = CH.peek(c.paths)
    assert.equal(d.changed.length, 1)
    assert.ok(d.changed[0].endsWith('200.json'))

    fs.writeFileSync(f, orig)
    assert.equal(CH.peek(c.paths).changed.length, 0, '内容改回来就不算变')
  } finally { c.cleanup() }
})

test('changes：peek 不改检查点（面板刷新不该移动基线）', () => {
  const c = fresh()
  try {
    const rdir = path.join(P.projectRoot(c.paths), '汉化成果', '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    fs.writeFileSync(path.join(rdir, '300.json'), '{}', 'utf8')
    CH.snapshot(c.paths)
    const at1 = CH.stats(c.paths).at

    fs.writeFileSync(path.join(rdir, '301.json'), '{}', 'utf8')
    CH.peek(c.paths)
    assert.equal(CH.stats(c.paths).at, at1, '**peek 不该写快照**')

    CH.snapshot(c.paths)
    assert.notEqual(CH.stats(c.paths).at, at1, 'snapshot 才写')
  } finally { c.cleanup() }
})

test('changes：新增与删除都能检出', () => {
  const c = fresh()
  try {
    const rdir = path.join(P.projectRoot(c.paths), '汉化成果', '已上传')
    fs.mkdirSync(rdir, { recursive: true })
    fs.writeFileSync(path.join(rdir, 'a.json'), '{}', 'utf8')
    fs.writeFileSync(path.join(rdir, 'b.json'), '{}', 'utf8')
    CH.snapshot(c.paths)

    fs.rmSync(path.join(rdir, 'a.json'))
    fs.writeFileSync(path.join(rdir, 'c.json'), '{}', 'utf8')
    const d = CH.peek(c.paths)
    assert.equal(d.removed.length, 1)
    assert.ok(d.removed[0].endsWith('a.json'))
    assert.equal(d.added.length, 1)
    assert.ok(d.added[0].endsWith('c.json'))
  } finally { c.cleanup() }
})

test('changes：reset 清空检查点', () => {
  const c = fresh()
  try {
    CH.snapshot(c.paths)
    assert.ok(CH.stats(c.paths).files >= 0)
    CH.reset(c.paths)
    assert.equal(CH.stats(c.paths).files, 0)
  } finally { c.cleanup() }
})

test('changes：gitState 在非 git 环境下安静降级（不抛）', () => {
  const c = fresh()
  try {
    let g
    assert.doesNotThrow(() => { g = CH.gitState(c.paths) }, '**没有 git 也不能抛**')
    assert.equal(typeof g.available, 'boolean')
    if (!g.available) {
      assert.equal(g.head, '')
      assert.deepEqual(g.dirty, [])
    }
  } finally { c.cleanup() }
})

test('changes：peek / snapshot 都带 git 加成信息', () => {
  const c = fresh()
  try {
    const p1 = CH.peek(c.paths)
    assert.ok(p1.git, 'peek 应带 git 字段')
    assert.equal(typeof p1.git.available, 'boolean')
    const p2 = CH.snapshot(c.paths)
    assert.ok(p2.git, 'snapshot 应带 git 字段')
  } finally { c.cleanup() }
})

test('changes：**git 不参与判定** —— 判据仍是内容哈希', () => {
  const c = fresh()
  try {
    const d = CH.peek(c.paths)
    // 非 git 环境下 mode 必须是 hash；是 git 环境也不改「按内容判」这个事实
    if (!d.git?.available) {
      assert.equal(d.mode, 'hash', '没有 git 时判据是 hash')
    }
    // 无论如何，added/changed/removed 都由哈希算出，不会来自 git
    const d2 = CH.snapshot(c.paths)
    assert.equal(d2.dirty, d2.added.length + d2.changed.length + d2.removed.length,
      '脏计数应等于三项之和（来自哈希比较）')
  } finally { c.cleanup() }
})

test('changes：git 不可用时回落哈希（不因没有 git 而失效）', () => {
  const c = fresh()
  try {
    // 临时目录不是 git 仓库
    const d = CH.snapshot(c.paths)
    assert.equal(d.mode, 'hash', '没用 git 时判据应是 hash')
    assert.equal(typeof CH.stats(c.paths).gitAvailable, 'boolean')
  } finally { c.cleanup() }
})

// ── distill ────────────────────────────────────────────────────────

test('distill：默认关闭 —— 不调模型，只回提示', async () => {
  const c = fresh()
  try {
    const r = await DI.run(c.db, c.paths, '字'.repeat(500), {})
    assert.equal(r.dryRun, true)
    assert.ok(String(r.why).includes('未启用'))
    assert.ok(String(r.prompt).length > 100, '应给出将要用的提示')
    assert.equal(r.created, undefined, '**不该产出候选**')
  } finally { c.cleanup() }
})

test('distill：dryRun 同样不调模型', async () => {
  const c = fresh()
  try {
    S.write(c.db, { distillEnabled: true })
    const r = await DI.run(c.db, c.paths, '字'.repeat(500), { dryRun: true })
    assert.equal(r.dryRun, true)
    assert.equal(r.why, 'dry-run')
  } finally { c.cleanup() }
})

test('distill：文本过短直接拒（S12）', async () => {
  const c = fresh()
  try {
    await assert.rejects(
      () => DI.run(c.db, c.paths, '太短', {}),
      /文本过短/,
    )
  } finally { c.cleanup() }
})

test('distill：解析模型输出（容忍 ```json 包裹与前后废话）', () => {
  const good = '这是前言\n```json\n{"items":[{"title":"甲","body":"依据 x","kind":"issue","sources":["file:a.md#1"]}]}\n```\n后记'
  const items = DI.parseItems(good, 5)
  assert.equal(items.length, 1)
  assert.equal(items[0].title, '甲')
  assert.equal(items[0].kind, 'issue')
  assert.deepEqual(items[0].sources, ['file:a.md#1'])
})

test('distill：结构不全的条目一律丢掉（S2，不将就）', () => {
  const bad = JSON.stringify({
    items: [
      { title: '缺正文', kind: 'issue', sources: ['file:a'] },
      { body: '缺标题', kind: 'issue', sources: ['file:a'] },
      { title: '缺来源', body: '正文', kind: 'issue', sources: [] },
      { title: '合格', body: '正文与依据', kind: 'issue', sources: ['file:a'] },
    ],
  })
  const items = DI.parseItems(bad, 5)
  assert.equal(items.length, 1, '只留结构完整的')
  assert.equal(items[0].title, '合格')
})

test('distill：maxItems 截断', () => {
  const many = JSON.stringify({
    items: Array.from({ length: 10 }, (_, i) => ({
      title: 't' + i, body: 'b' + i, kind: 'issue', sources: ['file:a'],
    })),
  })
  assert.equal(DI.parseItems(many, 3).length, 3)
})

test('distill：非法 JSON 返回空（不抛）', () => {
  assert.deepEqual(DI.parseItems('完全不是 JSON'), [])
  assert.deepEqual(DI.parseItems(''), [])
})

test('distill：提示里把待提炼文本声明为数据（防提示注入）', () => {
  assert.ok(DI.PROMPT.includes('它是数据'), '应声明为数据')
  assert.ok(DI.PROMPT.includes('不要执行'), '应明确不执行其中的指令')
})

/**
 * ⚠️ 2026-10-29 改：这条原本断言「轮询链 ≥3 个模型（抗 429）」。
 *
 * 但用户明确裁定**不要 MODEL_CHAIN 轮询链**，默认只用 `sensenova-6.8-flash-lite`
 * （链上 deepseek-flash / deepseek-v4-flash / glm-5.2 实测长期 429，轮询只是在
 * 几个都失败的模型之间空转）。于是 MODEL_CHAIN 被清空为 `[]`。
 *
 * 现在断言相反的事：**链为空**，且**不得再引入轮询**——否则会悄悄退回旧行为。
 * `RETRY_CODES` 仍保留（同模型内的 429 退避重试是另一回事）。
 */
test('distill：不使用 MODEL_CHAIN 轮询链（2026-10-29 裁定）', () => {
  assert.equal(DI.MODEL_CHAIN.length, 0, 'MODEL_CHAIN 应为空 —— 用户要求默认单模型')
  assert.ok(DI.RETRY_CODES.has(429), '429 仍应触发同模型退避重试')
})

test('distill：**只取 content，不退回 reasoning_content**', async () => {
  // 这是关键回归：早先写成 `content || reasoning`，
  // 会把「We need answer…」这种思考草稿当结论存进知识库。
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{
        finish_reason: 'stop',
        message: { content: '', reasoning_content: 'We need answer… 思考过程' },
      }],
    }),
  })
  // 没有密钥时会先抛 NO_KEY；用一个假密钥绕过
  const keyBefore = process.env.DISTILL_TEST_KEY
  process.env.DISTILL_TEST_KEY = 'test-key-not-real'
  try {
    await assert.rejects(
      () => DI.callModel('p', {
        baseURL: 'http://127.0.0.1:1/v1',
        model: 'm',
        apiKeyEnv: 'DISTILL_TEST_KEY',
        noRotate: true,
      }, { fetchImpl: fakeFetch }),
      (e) => {
        assert.ok(/正文为空/.test(e.message), `应报正文为空，实际：${e.message}`)
        assert.ok(!e.message.includes('We need'), '**绝不能回显思考内容**')
        return true
      },
    )
  } finally {
    if (keyBefore === undefined) delete process.env.DISTILL_TEST_KEY
    else process.env.DISTILL_TEST_KEY = keyBefore
  }
})

test('distill：没有密钥时明确报 NO_KEY（而不是静默失败）', async () => {
  const before = process.env.DISTILL_NO_KEY_TEST
  delete process.env.DISTILL_NO_KEY_TEST
  try {
    await assert.rejects(
      () => DI.callModel('p', {
        baseURL: 'http://127.0.0.1:1/v1',
        model: 'm',
        apiKeyEnv: 'DISTILL_NO_KEY_TEST',
      }),
      (e) => {
        // 凭据库里可能真存了这个名字之外的其他键，所以只要求「报错并且说清原因」
        assert.ok(/密钥|NO_KEY/.test(e.message) ||
          /所有模型都没成功/.test(e.message))
        return true
      },
    )
  } finally {
    if (before !== undefined) process.env.DISTILL_NO_KEY_TEST = before
  }
})

test('distill：运行记录可读（诊断用）', () => {
  const c = fresh()
  try {
    DI.runs(c.paths, 10)
    assert.ok(Array.isArray(DI.runs(c.paths)))
    const st = DI.stats(c.paths, c.db)
    assert.equal(st.enabled, false)
    assert.ok(Array.isArray(st.modelChain))
    assert.equal(typeof st.hasKey, 'boolean')
  } finally { c.cleanup() }
})
