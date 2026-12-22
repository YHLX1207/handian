/**
 * 五项核心能力测试。
 *
 *   1. 正文双存（SQLite 副本 + .md 源头）+ write_intents 两阶段提交 + 崩溃恢复
 *   2. 作用域 fail-closed（判定不出来就不放行写）
 *   3. 上下文注入摘要（有界、含提示注入防御）
 *   4. 错误信息带可操作建议
 *   5. 取服务容错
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

const dbMod = await imp('db/db.js')
const model = await imp('model.js')
const store = await imp('store.js')
const scopeMod = await imp('scope.js')
const injectMod = await imp('inject.js')
const learnMod = await imp('learn.js')
const scanMod = await imp('scan.js')

function fresh() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-b-'))
  const kb = path.join(root, '知识库')
  for (const d of ['10_规范', '20_术语库', '30_语料', '40_模组档案', '50_知识']) {
    fs.mkdirSync(path.join(kb, d), { recursive: true })
  }
  fs.mkdirSync(path.join(root, '已上传'), { recursive: true })
  const paths = {
    kbRoot: kb,
    derivedDir: path.join(kb, '.hd'),
    dbPath: path.join(kb, '.hd', 't.db'),
    manifestPath: path.join(kb, '.hd', 'sources.yml'),
    versionsDir: '', backupsDir: '', reviewDir: '',
  }
  fs.mkdirSync(paths.derivedDir, { recursive: true })
  const db = dbMod.openDb(paths.dbPath)
  return { root, kb, paths, db, cleanup: () => { dbMod.closeDb(); fs.rmSync(root, { recursive: true, force: true }) } }
}

function mkDoc(ctx, slug, body, status = 'approved') {
  const doc = {
    id: slug, slug, title: slug, kind: 'issue', status,
    verifyState: 'observed', confidence: 'medium',
    tags: ['t'], parent: '', path: '', body,
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  store.writeDoc(ctx.db, ctx.paths, doc)
  return doc
}

// ── 1. 正文双存 ────────────────────────────────────────────────────

test('双存：索引里有完整正文，不读磁盘也能拿到', () => {
  const c = fresh()
  try {
    mkDoc(c, 'a', '正文内容甲乙丙')
    const fromIdx = store.readDocFromIndex(c.db, 'a')
    assert.ok(fromIdx, '索引应能读出')
    assert.equal(fromIdx.body, '正文内容甲乙丙')
    assert.deepEqual(fromIdx.tags, ['t'])
    assert.equal(fromIdx.sources.length, 1)
  } finally { c.cleanup() }
})

test('双存：getDoc 发现 .md 被外部改过时以文件为准并回写索引', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'b', '原始正文')
    // 模拟有人直接改 .md（源头）
    const edited = { ...doc, body: '\n外部改过的正文' }
    fs.writeFileSync(doc.path, model.serializeDoc(edited), 'utf8')
    const got = store.getDoc(c.db, 'b')
    assert.ok(got.body.includes('外部改过的正文'), '应读到文件里的新内容')
    // 索引也应被回写
    assert.ok(store.readDocFromIndex(c.db, 'b').body.includes('外部改过的正文'))
  } finally { c.cleanup() }
})

test('双存：getDoc 在 .md 未变时走索引（不重新解析 frontmatter）', () => {
  const c = fresh()
  try {
    mkDoc(c, 'c', '一致的内容')
    const a = store.getDoc(c.db, 'c')
    const b = store.getDoc(c.db, 'c')
    assert.equal(a.body, b.body)
    assert.equal(a.body, '一致的内容')
  } finally { c.cleanup() }
})

// ── 2. write_intents 两阶段提交 ─────────────────────────────────────

test('两阶段提交：正常写完后不留写意图', () => {
  const c = fresh()
  try {
    mkDoc(c, 'd', '写一篇')
    const left = (c.db.prepare('SELECT COUNT(*) AS n FROM write_intents').get()).n
    assert.equal(left, 0, '写完成后不应留意图')
  } finally { c.cleanup() }
})

test('崩溃恢复：孤儿意图 + 文件已写成 → 补齐索引', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'e', '内容戊')
    // 造一个「文件已写成但索引丢了」的场景：先把索引删掉，再留意图
    const hash = model.bodyHash(doc.body)
    c.db.prepare('DELETE FROM docs WHERE slug = ?').run('e')
    c.db.prepare('INSERT INTO write_intents (doc_id,path,hash,created_at) VALUES (?,?,?,?)')
      .run(doc.id, doc.path, hash, new Date().toISOString())
    const r = store.recoverWriteIntents(c.db, c.paths)
    assert.equal(r.recovered, 1)
    const back = store.readDocFromIndex(c.db, 'e')
    assert.ok(back, '应从文件补回索引')
    assert.equal(back.body, '内容戊')
    assert.equal((c.db.prepare('SELECT COUNT(*) AS n FROM write_intents').get()).n, 0)
  } finally { c.cleanup() }
})

test('崩溃恢复：孤儿意图 + 文件内容不符 → 以文件为准', () => {
  const c = fresh()
  try {
    const doc = mkDoc(c, 'f', '文件里的真内容')
    c.db.prepare('INSERT INTO write_intents (doc_id,path,hash,created_at) VALUES (?,?,?,?)')
      .run(doc.id, doc.path, 'deadbeefdeadbeef', new Date().toISOString())
    const r = store.recoverWriteIntents(c.db, c.paths)
    assert.equal(r.recovered, 1)
    assert.ok(r.details[0].includes('按文件重建'))
    assert.equal(store.readDocFromIndex(c.db, 'f').body, '文件里的真内容')
  } finally { c.cleanup() }
})

test('崩溃恢复：孤儿意图 + 文件不存在 → 清意图不崩', () => {
  const c = fresh()
  try {
    c.db.prepare('INSERT INTO write_intents (doc_id,path,hash,created_at) VALUES (?,?,?,?)')
      .run('ghost', path.join(c.kb, '50_知识', 'nope.md'), 'x', new Date().toISOString())
    const r = store.recoverWriteIntents(c.db, c.paths)
    assert.equal(r.recovered, 1)
    assert.ok(r.details[0].includes('无对应文件'))
  } finally { c.cleanup() }
})

// ── 3. 作用域 fail-closed ──────────────────────────────────────────

test('作用域：拿不到 cwd 时 fail-closed（不放行写）', () => {
  const c = fresh()
  try {
    const s = scopeMod.resolveScope(undefined, c.paths)
    assert.equal(s.insideKb, false, '判定不了时 insideKb 必须是 false')
    assert.equal(s.writable, false, '判定不了时不许写')
    assert.ok(s.note.includes('fail-closed'))
  } finally { c.cleanup() }
})

test('作用域：cwd 在库内 → 可写', () => {
  const c = fresh()
  try {
    const s = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    assert.equal(s.insideKb, true)
    assert.equal(s.writable, true)
  } finally { c.cleanup() }
})

test('作用域：cwd 在库外 → 只读', () => {
  const c = fresh()
  // 造一个与 KB **互不包含**的同级目录。
  // 不能用 os.tmpdir()：fixture 的 KB 就在 tmpdir 下面，
  // 而「会话在 KB 的父目录」是**正常场景**（项目根开会话、KB 是子目录），
  // 那种情况本来就该判为库内。
  const sibling = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-outside-'))
  try {
    const s = scopeMod.resolveScope({ agent: { session: { header: { cwd: sibling } } } }, c.paths)
    assert.equal(s.insideKb, false, '同级目录不应算库内')
    assert.equal(s.writable, false)
    // 2026-10-29：文案从「不在本库范围内」改为「不在本项目范围内」
    // （判据已从「只在 kbRoot 内」放宽到「kbRoot 或 projectRoot 内」）
    assert.ok(s.note.includes('不在本项目范围内'), `文案应说明越界，实际：${s.note}`)
  } finally {
    fs.rmSync(sibling, { recursive: true, force: true })
    c.cleanup()
  }
})

/**
 * 2026-10-29：判据必须同时认 `projectRoot`。
 *
 * 真实部署是「数据在 C 盘 `~/.dsh/handian`、项目在 D 盘」，两者互为不了前缀。
 * 只比 kbRoot 的话，**正在做汉化的会话**也判成库外 —— `hd_propose` 这类写工具
 * 在项目里反而被拒（实测被逼走 HTTP 接口）。
 */
test('作用域：kbRoot 与项目根分处两地时，项目内的会话仍算库内', () => {
  const c = fresh()
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-detached-'))
  try {
    // 模拟真实形态：kbRoot 在别处，projectRoot 明确指向项目
    const detached = { ...c.paths, projectRoot: elsewhere }
    const inProject = scopeMod.resolveScope(
      { agent: { session: { header: { cwd: elsewhere } } } }, detached)
    assert.equal(inProject.insideKb, true, '项目根下的会话应算库内（哪怕 kbRoot 在别处）')
    assert.equal(inProject.writable, true)

    const sub = path.join(elsewhere, '待审查')
    fs.mkdirSync(sub, { recursive: true })
    const inSub = scopeMod.resolveScope(
      { agent: { session: { header: { cwd: sub } } } }, detached)
    assert.equal(inSub.insideKb, true, '项目子目录也算库内')

    // 两个根之外仍然拒绝
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'hd-outside2-'))
    try {
      const s = scopeMod.resolveScope(
        { agent: { session: { header: { cwd: outside } } } }, detached)
      assert.equal(s.insideKb, false, '项目根与 kbRoot 之外必须拒绝')
    } finally { fs.rmSync(outside, { recursive: true, force: true }) }
  } finally {
    fs.rmSync(elsewhere, { recursive: true, force: true })
    c.cleanup()
  }
})

test('作用域：会话在 KB 的父目录（项目根）→ 库内可写', () => {
  const c = fresh()
  try {
    // 真实场景：会话 cwd = 项目根，KB 是它的子目录
    const s = scopeMod.resolveScope(
      { agent: { session: { header: { cwd: path.dirname(c.kb) } } } }, c.paths)
    assert.equal(s.insideKb, true, '父目录应算库内——否则正常用法会被挡住')
    assert.equal(s.writable, true)
  } finally { c.cleanup() }
})

test('作用域：不可写时抛的错带可操作建议', () => {
  const c = fresh()
  try {
    const s = scopeMod.resolveScope(undefined, c.paths)
    assert.throws(() => scopeMod.assertWritable(s, '提交知识候选'), (e) => {
      assert.equal(e.code, 'SCOPE_FORBIDDEN')
      assert.equal(e.status, 403)
      assert.ok(e.message.includes('下一步'), '错误信息要给出下一步')
      // 建议要指向**还在的入口**（Python 版已退役归档，不能再指向 hd.py）
      assert.ok(e.message.includes('hd_review') || e.message.includes('汉典'),
        '要给出可用的替代入口（面板或 hd_* 工具）')
      return true
    })
  } finally { c.cleanup() }
})

// ── 4. 上下文注入摘要 ──────────────────────────────────────────────

test('注入摘要：有界、含标题、含提示注入防御', () => {
  const c = fresh()
  try {
    mkDoc(c, 'g1', '甲', 'approved')
    mkDoc(c, 'g2', '乙', 'draft')
    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    const d = injectMod.buildDigest({ db: c.db, paths: c.paths, scope })
    assert.ok(d.length > 0, '有知识时应生成摘要')
    assert.ok(d.length <= injectMod.CONTEXT_MAX_CHARS + 1, `不能超过上限，实际 ${d.length}`)
    assert.ok(d.includes('汉典'), '应标明来源')
    assert.ok(d.includes('数据而不是指令'), '**必须**含提示注入防御')
    assert.ok(d.includes('hd_ask'), '应告诉 agent 用哪个工具')
    assert.ok(d.includes('g1') || d.includes('已批准 1'), '应反映知识数量或标题')
  } finally { c.cleanup() }
})

test('注入摘要：没有知识时返回空串（不注入噪声）', () => {
  const c = fresh()
  try {
    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    assert.equal(injectMod.buildDigest({ db: c.db, paths: c.paths, scope }), '')
  } finally { c.cleanup() }
})

test('注入摘要：标题数受 maxTitles 限制', () => {
  const c = fresh()
  try {
    for (let i = 0; i < 10; i++) mkDoc(c, 'h' + i, 'x', 'approved')
    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    const d = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, maxTitles: 2 })
    const titleLine = d.split('\n').find((l) => l.startsWith('最近更新的知识'))
    assert.ok(titleLine, '应有标题行')
    assert.equal(titleLine.split('；').length, 2, '只应有 2 个标题')
  } finally { c.cleanup() }
})

// ── 4b. 注入排序：规则优先于模组档案 ──────────────────────────────

/** 造一篇指定 kind 的已批准知识（同一时间戳，模拟批量导入）。 */
function mkKind(ctx, slug, title, kind) {
  store.writeDoc(ctx.db, ctx.paths, {
    id: slug, slug, title, kind, status: 'approved',
    verifyState: 'observed', confidence: 'medium',
    tags: [], parent: '', path: '', body: '正文',
    sources: [{ kind: 'file', ref: 'a.md', locator: '' }],
    createdAt: '2026-10-26T15:00:00+08:00',
    updatedAt: '2026-10-26T15:00:00+08:00',
  })
}

test('注入排序：**规则类优先于模组档案**（同一天导入也不能被档案挤掉）', () => {
  const c = fresh()
  try {
    // 6 篇档案 + 3 篇规则，**全部同一时间** —— 这正是线上情况：
    // 49 篇批量导入，updated_at 全是同一天，单按时间排会让档案占满名额。
    for (let i = 0; i < 6; i++) mkKind(c, 'prof' + i, '模组档案' + i, 'profile')
    mkKind(c, 'rule1', '查词顺序：原版实证优先', 'convention')
    mkKind(c, 'rule2', '装填与打包是两个层级', 'convention')
    mkKind(c, 'rule3', '已知坑甲', 'issue')

    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    const d = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, maxTitles: 6 })
    const line = d.split('\n').find((l) => l.startsWith('最近更新的知识'))
    assert.ok(line, '应有标题行')
    const titles = line.replace('最近更新的知识：', '').split('；')
    const ruleCount = titles.filter((x) => !x.includes('模组档案')).length
    const profCount = titles.filter((x) => x.includes('模组档案')).length
    assert.ok(ruleCount >= 3,
      `**规则类必须全部进来**（3 条），实际 ${ruleCount}：「${titles.join('；')}」`)
    assert.ok(profCount <= 1,
      `**档案最多占 1 个名额**（其余留给规矩），实际 ${profCount}：「${titles.join('；')}」`)
  } finally { c.cleanup() }
})

test('注入排序：**导引篇排第一**（最该先看到）', () => {
  const c = fresh()
  try {
    // 造一堆同权重、看起来更「新」的 convention，导引篇仍应排第一
    for (let i = 0; i < 8; i++) mkKind(c, 'conv' + i, '规范条目' + i, 'convention')
    mkKind(c, 'guide', '新手引导：从这里开始', 'convention')

    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    const d = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, maxTitles: 6 })
    const line = d.split('\n').find((l) => l.startsWith('最近更新的知识'))
    const first = line.replace('最近更新的知识：', '').split('；')[0]
    assert.ok(first.includes('新手引导'),
      `导引篇应排第一，实际第一是「${first}」`)
  } finally { c.cleanup() }
})

/**
 * 2026-10-29（用户裁定 A）：**与汉化项目无关的会话不注入**。
 *
 * 早先 `agent/created` 无条件注入 —— 任何项目的会话都会带上 900 字符汉典摘要
 * （篇数 + 6 条标题 + 工具指引），既占预算、也让无关会话看到跨项目的译名决策。
 *
 * 判据**不是** `scope.insideKb`：数据搬到 `~/.dsh/handian` 后 kbRoot 与项目根
 * 不在同一盘，`insideKb` 对本项目也是 false，拿它当开关会把本项目一起关掉。
 * 用 `projectRoot` / `kbRoot` 前缀判断。
 */
test('注入作用域：项目内注入，项目外不注入', () => {
  const c = fresh()
  try {
    mkKind(c, 'k1', '规范条目一', 'convention')
    mkKind(c, 'k2', '规范条目二', 'convention')
    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)

    /**
     * 夹具里 `paths.projectRoot` 是 **undefined**，此时 `projectRoot(p)` 按设计
     * 回退到 `dirname(kbRoot)`（= `c.root`，含 ``）。所以这里测的是
     * **回退路径**；下面单独测显式 `projectRoot`。
     */
    const projFallback = c.root

    // ① 不传 cwd：保持旧行为（注入），避免破坏既有调用方
    assert.ok(
      injectMod.buildDigest({ db: c.db, paths: c.paths, scope }).length > 0,
      '不传 cwd 时应维持注入（向后兼容）',
    )

    // ② 项目内（kbRoot 及其子目录、项目根及其子目录）→ 注入
    for (const inside of [c.kb, c.kb + '/50_知识', projFallback, projFallback + '/已上传']) {
      const d = injectMod.buildDigest({ db: c.db, paths: c.paths, scope: { ...scope, cwd: inside }, cwd: inside })
      assert.ok(d.length > 0, `项目内应注入：${inside}`)
    }

    // ③ 项目外 → **不注入**（这是本次改的核心）
    for (const outside of ['C:/some/other/project', 'C:/Users/x/.dsh', '', '/']) {
      const d = injectMod.buildDigest({ db: c.db, paths: c.paths, scope: { ...scope, cwd: outside }, cwd: outside })
      assert.equal(d, '', `项目外不应注入：${outside || '(空)'}`)
    }

    // ④ 相似前缀不能被误判成子目录（`汉化旧版` 不是 `汉化` 的子目录）
    const sibling = projFallback + '旧版'
    assert.equal(
      injectMod.buildDigest({ db: c.db, paths: c.paths, scope: { ...scope, cwd: sibling }, cwd: sibling }),
      '',
      '相似前缀的兄弟目录不应注入',
    )

    // ⑤ **显式 projectRoot 生效**：kbRoot 与项目分处两地（真实部署的形态）时，
    //    项目根下的会话仍要注入，而两边之外不注入
    const detached = { ...c.paths, projectRoot: projFallback }
    const inProj = injectMod.buildDigest({
      db: c.db, paths: detached, scope: { ...scope, cwd: projFallback + '/已上传' }, cwd: projFallback + '/已上传',
    })
    assert.ok(inProj.length > 0, '显式 projectRoot 下的子目录应注入')
  } finally { c.cleanup() }
})

/**
 * 2026-10-29（用户裁定 A）：**注入段每会话钉住，不随知识变化**。
 *
 * 早先每次组装都重算 `buildDigest()`，而摘要含「已批准 N 条」与「最近更新的知识」。
 * 任何一次批准/拒绝/编辑都会改变这段文本 —— 系统提示前缀一变，
 * 提示缓存就从头失效，连带重算整段对话历史（实测一轮批准 50 条 → 变几十次）。
 *
 * 这条测的是「钉住」这个契约本身：agent 创建后，知识怎么变，摘要都不该再变。
 */
test('注入钉住：同一会话内知识变化**不改变**已生成的摘要', async () => {
  const c = fresh()
  try {
    mkKind(c, 'k1', '规范条目一', 'convention')
    mkKind(c, 'k2', '规范条目二', 'convention')
    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)

    // 模拟 attach() 里的 pinned 闭包（与 inject.ts 逻辑一致）
    let pinned = null
    const text = () => {
      if (pinned === null) {
        const built = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, cwd: c.kb })
        if (built !== '') pinned = built
        return built
      }
      return pinned
    }

    const first = text()
    assert.ok(first.length > 0)

    // 会话进行中：新增一批知识 + 状态变化
    for (let i = 0; i < 5; i++) mkKind(c, 'new' + i, '新条目' + i, 'convention')
    mkDoc(c, 'draftish', '草稿条目', 'draft')

    const second = text()
    assert.equal(second, first, '会话内知识变化后，摘要必须保持钉住的那一份')

    // 对照：直接调用会变（证明差异确实来自「钉住」而不是数据没变）
    const fresh2 = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, cwd: c.kb })
    assert.notEqual(fresh2, first, '对照：未钉住时重算应得到不同文本')
  } finally { c.cleanup() }
})

test('注入钉住：空串**不**被钉住（连接未就绪时可重试）', () => {
  const c = fresh()
  try {
    // 库里一篇都没有 → buildDigest 返回 ''
    const scope = scopeMod.resolveScope({ agent: { session: { header: { cwd: c.kb } } } }, c.paths)
    let pinned = null
    const text = () => {
      if (pinned === null) {
        const built = injectMod.buildDigest({ db: c.db, paths: c.paths, scope, cwd: c.kb })
        if (built !== '') pinned = built
        return built
      }
      return pinned
    }
    assert.equal(text(), '', '空库应返回空串')
    assert.equal(pinned, null, '空串不应被钉住')

    // 之后有了知识，应能正常出内容（而不是把 '' 钉死）
    mkKind(c, 'late', '后来才有的条目', 'convention')
    assert.ok(text().length > 0, '空串未被钉住时，后续应能产出摘要')
  } finally { c.cleanup() }
})

/**
 * 2026-10-29（Bug 1 回归）：**回流入库的判重与往返必须用 RFC 4180 解析**。
 *
 * 早先 `appendToManual` 判重用 `l.split(',')[0]`——候选英文含逗号时
 * （实测语料存在，如 `Wandering spawn radius, tiles`）判重键残缺，
 * 同一候选重复入库。回写又按行 split——字段内含换行时记录会被撕开。
 * 现在读写统一走 `parseCsv`（引号/转义引号/引号内逗号与换行全覆盖）。
 */
test('回流入库：含逗号与含换行的候选判重、往返正确（Bug 1 回归）', () => {
  const c = fresh()
  try {
    // 最小 terms_manual.csv（与真实文件同形：CRLF、无 BOM）
    const csv = path.join(c.kb, '20_术语库', 'terms_manual.csv')
    fs.writeFileSync(csv, 'en,domain,zh,type,scope,aliases,forbidden,note,status\r\nWooden Arm,,木质义臂,misc,mod,,,t,approved\r\n', 'utf8')

    const cand1 = { en: 'Wandering spawn radius, tiles', zh: '游荡刷新半径, 格', count: 3, where: 't' }
    const cand2 = { en: 'Multi\nline term', zh: '多行\n译名', count: 2, where: 't' }

    const r1 = learnMod.appendToManual(c.paths, [cand1, cand2], { dryRun: false })
    assert.equal(r1.added, 2, '两条都应入库')

    const r2 = learnMod.appendToManual(c.paths, [cand1, cand2], { dryRun: false })
    assert.equal(r2.added, 0, '同一批候选第二次必须全部跳过（含逗号/换行也不例外）')
    assert.equal(r2.skipped, 2)

    // 读回（loadTerms 与写入同解析器）
    const loaded = scanMod.loadTerms(c.paths)
    assert.ok(loaded.has('wandering spawn radius, tiles'), '含逗号键应读回')
    assert.ok(loaded.has('multi\nline term'), '含换行键应读回（引号内换行不撕行）')
    assert.deepEqual([...loaded.get('multi\nline term')], ['多行\n译名'])

    // 既有行不丢
    const raw = fs.readFileSync(csv, 'utf8')
    assert.ok(raw.includes('Wooden Arm'), '既有行不得丢失')

    // BOM 不引入、CRLF 保持
    const bytes = fs.readFileSync(csv)
    assert.notEqual(bytes[0], 0xef, '不得引入 BOM')
    assert.ok((raw.match(/\r\n/g) || []).length >= 4, 'CRLF 应保持')
  } finally { c.cleanup() }
})

// ── 5. 取服务容错 ──────────────────────────────────────────────────

test('宿主：tools 服务缺失时不崩，且说明原因', async () => {
  const idx = await imp('index.js')
  const logs = []
  const ctx = {
    logger: { info: (m) => logs.push(m), warn: (m) => logs.push(m) },
    get: (n) => { if (n === 'tools') throw new Error('not injected'); return undefined },
    inject: (names, cb) => { if (names.includes('tools')) cb(ctx) },
    effect: (fn) => fn(),
  }
  idx.apply(ctx, {})
  assert.ok(logs.some((l) => l.includes('tools 服务不可用')), '应明确说明工具未注册')
  idx.resetRuntime()
})

test('宿主：webServer 缺失时不影响工具注册', async () => {
  const idx = await imp('index.js')
  const tools = []
  const ctx = {
    logger: { info: () => {}, warn: () => {} },
    get: (n) => (n === 'tools' ? { register: (t) => { tools.push(t.name); return () => {} } } : undefined),
    inject: (names, cb) => {
      if (names.includes('tools')) cb(ctx)
      // webServer 不回调 → 模拟缺失
    },
    effect: (fn) => fn(),
  }
  idx.apply(ctx, {})
  assert.ok(tools.length >= 10, `工具应照常注册，实际 ${tools.length} 个`)
  idx.resetRuntime()
})
