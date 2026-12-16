/**
 * kbs —— 多知识库注册表与跨库检索。
 *
 * 为什么需要它（Python 版有 `kbs.py`，TS 版重写时漏了）
 * --------------------------------------------------
 * schema 里早就有 `kbs` 表，但**没有读写代码** —— 表是空转的。
 * 后果：有些知识是跨项目共用的（「PZ 模组的 JSON 结构长什么样」
 * 「原版语料从哪来」），却只能塞进当前项目库里，别的项目看不到。
 *
 * 设计上刻意保守
 * --------------
 * 1. **注册表存在知识库根**（`hd-kbs.yml`），不在 `.hd/` 里 ——
 *    它必须能在派生态被删掉、被迁移之后仍然存在（P2/P7）。
 * 2. **默认只有一个库**（就是本库），所以不配置时行为与单库**完全一致**。
 * 3. **不复制知识**：每篇知识永远只在一个库里有一份正文。
 *    跨库检索是「分别读、合并结果」，不是「同步副本」——避免两份真相（P1）。
 * 4. **作用域由服务端判定**：调用方传 `kb=` 只是选库，不能越权读到
 *    本机没有注册的路径。
 *
 * ⚠️ 与 `db.ts` 单例的约束
 * ------------------------
 * `db.ts` 的 `openDb()` 是**进程级单连接**：开第二个库会关掉第一个。
 * 所以跨库检索**不走 SQLite**，而是直接读那些库的 `.md` 文件
 * （`docsAt()`）—— 这反而更正确：别的库的索引可能没建过，
 * 而 `.md` 永远是源头。
 */
import fs from 'node:fs'
import path from 'node:path'
                                    
                                       
                                                   
import { parseYamlSubset } from './model.js'
import { parseDoc, slugify } from './model.js'
import { readDocFromIndex, stats as storeStats } from './store.js'
import { search as searchLocal } from './search.js'

export const REGISTRY_NAME = 'hd-kbs.yml'

/** 作用域取值（`user` 可跨项目共享；`project` 只属本库）。 */
                                          
export const SCOPES              = ['user', 'project']

                          
            
              
              
                  
 

                           
                        
                 
                
 

/** 注册表路径（在**知识库根**，不是 `.hd/`）。 */
export function registryPath(p       )         {
  return path.join(p.kbRoot, REGISTRY_NAME)
}

/** 没有注册表时的默认值：只有一个「本库」。**这是单库行为的保证**。 */
function defaultRegistry(p       )           {
  return {
    schema_version: 1,
    default: '本库',
    kbs: [{
      id: '本库',
      name: path.basename(p.kbRoot.replace(/[\\/]+$/, '')) || '本库',
      root: p.kbRoot,
      scope: 'project',
    }],
  }
}

/**
 * 读注册表（**容错**：文件缺失/损坏/字段不全一律回落默认值，
 * 不让一个 YAML 把知识库搞挂）。
 */
export function load(p       )           {
  const f = registryPath(p)
  try {
    if (!fs.existsSync(f)) return defaultRegistry(p)
    const text = fs.readFileSync(f, 'utf8')
    const data = parseYamlSubset(text)                           
    const rawList = data.kbs
    if (!Array.isArray(rawList) || !rawList.length) return defaultRegistry(p)
    const clean            = []
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue
      const o = item                           
      const id = String(o.id ?? '').trim()
      const root = String(o.root ?? '').trim()
      if (!id || !root) continue
      const scope = String(o.scope ?? 'project')
      clean.push({
        id,
        name: String(o.name ?? id),
        root,
        scope: (SCOPES            ).includes(scope) ? (scope             ) : 'project',
      })
    }
    if (!clean.length) return defaultRegistry(p)
    const def = String(data.default ?? clean[0] .id)
    return {
      schema_version: 1,
      default: clean.some((c) => c.id === def) ? def : clean[0] .id,
      kbs: clean,
    }
  } catch {
    return defaultRegistry(p)
  }
}

/** 写注册表（原子写，手写 YAML —— 不引依赖）。 */
export function save(p       , reg          )         {
  const f = registryPath(p)
  const lines           = [
    '# 汉典 · 多知识库注册表',
    '# 「有哪些库」由这里声明。删掉会回落到「只有一个本库」，不影响任何知识。',
    '',
    `schema_version: 1`,
    `default: ${reg.default}`,
    'kbs:',
  ]
  for (const kb of reg.kbs) {
    lines.push(`  - id: ${kb.id}`)
    lines.push(`    name: ${kb.name}`)
    lines.push(`    root: ${kb.root}`)
    lines.push(`    scope: ${kb.scope}`)
  }
  const tmp = `${f}.tmp-${process.pid}`
  fs.writeFileSync(tmp, lines.join('\n') + '\n', 'utf8')
  fs.renameSync(tmp, f)
  return f
}

/** 列出全部库，附带磁盘上的真实状态。 */
export function list(p       )                   
                 
              
                    
                    
   {
  const reg = load(p)
  return reg.kbs.map((kb) => {
    const exists = fs.existsSync(kb.root)
    let docs = 0
    if (exists) {
      try { docs = docsAt(kb.root).length } catch { docs = 0 }
    }
    return {
      ...kb,
      exists,
      docs,
      isDefault: kb.id === reg.default,
      isCurrent: path.resolve(kb.root) === path.resolve(p.kbRoot),
    }
  })
}

/** 按 id 取库根；不给 id 用默认库。 */
export function resolve(p       , id         )         {
  const reg = load(p)
  const want = id || reg.default
  const kb = reg.kbs.find((k) => k.id === want)
  if (!kb) {
    throw new Error(`没有知识库「${want}」（可用：${reg.kbs.map((k) => k.id).join('、')}）`)
  }
  return kb.root
}

/** 注册一个库（**只登记，不复制内容**）。 */
export function add(
  p       ,
  id        ,
  root        ,
  opts                                       = {},
)          {
  const kid = String(id ?? '').trim()
  const kroot = String(root ?? '').trim()
  if (!kid) throw new Error('id 不能为空')
  if (!kroot || !path.isAbsolute(kroot)) throw new Error('root 必须是绝对路径')
  const scope = (opts.scope ?? 'project')             
  if (!(SCOPES            ).includes(scope)) {
    throw new Error(`scope 只能是 ${SCOPES.join(' / ')}`)
  }
  const reg = load(p)
  if (reg.kbs.some((k) => k.id === kid)) throw new Error(`已有同名知识库「${kid}」`)
  reg.kbs.push({ id: kid, name: opts.name || kid, root: kroot, scope })
  save(p, reg)
  return { id: kid, name: opts.name || kid, root: kroot, scope }
}

/** 注销（**不删任何文件**，只是不再登记）。 */
export function remove(p       , id        )                          {
  const reg = load(p)
  if (reg.kbs.length <= 1) throw new Error('至少要保留一个知识库')
  const keep = reg.kbs.filter((k) => k.id !== id)
  if (keep.length === reg.kbs.length) throw new Error(`没有知识库「${id}」`)
  const def = reg.default === id ? keep[0] .id : reg.default
  save(p, { ...reg, kbs: keep, default: def })
  return { removed: id, default: def, note: '只是不再登记，文件一个都没删' }
}

/** 设默认库。 */
export function setDefault(p       , id        )                          {
  const reg = load(p)
  if (!reg.kbs.some((k) => k.id === id)) throw new Error(`没有知识库「${id}」`)
  save(p, { ...reg, default: id })
  return { default: id }
}

// ------------------------------------------------------------------ 跨库读

/** 另一个库的知识源清单（没有就用默认清单形状）。 */
function manifestAt(root        )                                                      {
  const f = path.join(root, '.hd', 'sources.yml')
  if (fs.existsSync(f)) {
    try {
      const d = parseYamlSubset(fs.readFileSync(f, 'utf8'))                           
      if (Array.isArray(d.knowledge_roots) && d.knowledge_roots.length) {
        return { knowledge_roots: d.knowledge_roots                                   }
      }
    } catch { /* 回落默认 */ }
  }
  return {
    knowledge_roots: [
      { path: '50_知识', kind: '' },
      { path: '10_规范', kind: 'convention' },
    ],
  }
}

function globMatch(fn        , pattern        )          {
  const rx = new RegExp(
    '^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i',
  )
  return rx.test(fn)
}

/**
 * 读某个库的全部知识（**直接读 `.md`，不碰它的 SQLite**）。
 *
 * 为什么不用它的索引：那个库可能从没被本进程打开过，
 * 索引也可能没建；而 `.md` 永远是源头（P1）。
 */
function docsAt(root        )        {
  const mf = manifestAt(root)
  const out        = []
  for (const entry of mf.knowledge_roots) {
    const rel = String(entry.path ?? '').trim()
    if (!rel) continue
    const base = path.join(root, rel)
    if (!fs.existsSync(base)) continue
    // 与 store.listKnowledgeFiles 同一条规则：默认只收 .md
    const include = Array.isArray(entry.include) ? (entry.include            ) : ['*.md']
    const exclude = Array.isArray(entry.exclude) ? (entry.exclude            ) : []
    const declared = String(entry.kind ?? '')
    const walk = (dir        )       => {
      let entries             
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (exclude.includes(e.name)) continue
        const full = path.join(dir, e.name)
        if (e.isDirectory()) { walk(full); continue }
        if (!include.some((pat) => globMatch(e.name, pat))) continue
        try {
          out.push(parseDoc(fs.readFileSync(full, 'utf8'), full, declared))
        } catch { /* 单篇读不了不影响其余 */ }
      }
    }
    walk(base)
  }
  return out
}

/** 与 `store.search` 同样的 AND 语义（保持两处行为一致）。 */
function matches(d     , query        , filter                        )          {
  const terms = String(query ?? '').replace(/\u3000/g, ' ').split(' ').filter(Boolean)
  const hay = [d.title, d.body, d.slug, (d.tags ?? []).join(' ')].join(' ').toLowerCase()
  for (const t of terms) if (!hay.includes(t.toLowerCase())) return false
  for (const [k, want] of Object.entries(filter)) {
    if (!want) continue
    if (k === 'kind' && d.kind !== want) return false
    if (k === 'status' && d.status !== want) return false
    if (k === 'tag' && !(d.tags ?? []).includes(want)) return false
    if (k === 'confidence' && d.confidence !== want) return false
  }
  return true
}

const KIND_WEIGHT                         = {
  convention: 5, decision: 4, issue: 4, profile: 3,
  preference: 3, memory: 2, wiki: 2, todo: 1,
}
const CONF_WEIGHT                         = { high: 2, medium: 1, low: 0 }

/**
 * 跨库检索：分别读、合并、按相关性截断。**结果带 sourceKb 标注**。
 */
export function searchMulti(
  p       ,
  db    ,
  query        ,
  opts                                                                        = {},
)                                 {
  const reg = load(p)
  const byId = new Map(reg.kbs.map((k) => [k.id, k]))
  const ids = opts.kbIds?.length ? opts.kbIds : reg.kbs.map((k) => k.id)
  const limit = opts.limit ?? 30
  const filter = opts.filter ?? {}
  const hits                                                     = []

  for (const kid of ids) {
    const kb = byId.get(kid)
    if (!kb || !fs.existsSync(kb.root)) continue
    const isCurrent = path.resolve(kb.root) === path.resolve(p.kbRoot)
    if (isCurrent) {
      // 本库走正常检索（带排序与权重），保持一致
      for (const h of searchLocal(db, query, filter, limit)) {
        hits.push({
          w: (KIND_WEIGHT[h.doc.kind] ?? 2) + (CONF_WEIGHT[h.doc.confidence] ?? 1),
          row: {
            ...h.doc, body: undefined,
            sourceKb: kid, kbScope: kb.scope, isCurrentKb: true,
          },
        })
      }
      continue
    }
    for (const d of docsAt(kb.root)) {
      if (!matches(d, query, filter)) continue
      hits.push({
        w: (KIND_WEIGHT[d.kind] ?? 2) + (CONF_WEIGHT[d.confidence] ?? 1),
        row: {
          ...d, body: undefined,
          sourceKb: kid, kbScope: kb.scope, isCurrentKb: false,
        },
      })
    }
  }
  hits.sort((a, b) => b.w - a.w || String(a.row.title).localeCompare(String(b.row.title)))
  return hits.slice(0, limit).map((h) => h.row)
}

/** 统计。 */
export function stats(p       , db    )                          {
  const reg = load(p)
  const rows = list(p)
  const local = storeStats(db, p)
  return {
    total: rows.length,
    default: reg.default,
    userScoped: rows.filter((r) => r.scope === 'user').length,
    missing: rows.filter((r) => !r.exists).length,
    docs: rows.reduce((s, r) => s + r.docs, 0),
    localDocs: local.docs,
    registry: registryPath(p),
  }
}

export { readDocFromIndex, slugify,                        }
