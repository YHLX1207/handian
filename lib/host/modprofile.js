/**
 * modprofile —— 模组档案的**事实生成与覆盖检查**。
 *
 * 为什么重写这个能力（2026-12-23）
 * ----------------------------
 * 早先的档案起草靠模型自由发挥，结果 50 篇草稿里 203 条「我也不知道」，
 * 而且因为 `status: draft` 被 `hd_prep` 过滤，**从来没有参与过翻译**。
 * 现在改成**只写能从数据里算出来的事实**：
 *
 *   · 模组名 / workshop id / 条目数 / 界面域分布   —— 从 JSON 直接数
 *   · 术语库已声明的译法                          —— 从 terms 里取
 *   · 原版语料覆盖不到的英文（必须靠判断的）        —— 用 ref_paired 差集
 *   · 本文件内的多译（R12 类）与跨文件多译（R19 类）—— 实测分歧
 *   · 其它仓库里同一英文的既有译法                  —— 可复用先例
 *
 * 「核心设定」这种推断不生成 —— 留空并由 `hd_prep` 显示「待补」，
 * 由当前会话 agent 或人写。**事实与推断分家**，档案就不会再骗人。
 */
import fs from 'node:fs'
import path from 'node:path'
                                    
                                       
import { projectRoot } from './paths.js'
import { createProposal } from './review.js'
import { getDoc } from './store.js'
import {
  listResultFiles, loadTerms, loadVanilla, walkEntries,            
} from './scan.js'

export class ModProfileError extends Error {
  code        
  constructor(code        , message        ) {
    super(message)
    this.code = code
  }
}

                               
                                     
            
                           
                
                                  
                 
                               
                
                 
                    
                      
                                             
                            
                                          
                                            
                       
                              
                                                     
                                        
                                                                                 
                           
                     
                     
                  
                                 
                                             
                                    
                                                                                       
 

/** 题材关键词表（只用于从**实际译文**判断类别，不生成剧情）。 */
const TYPE_RULES                                       = [
  { label: '枪械 / 弹药', re: /\b(guns?|rifles?|pistols?|shotguns?|revolvers?|ammo|bullets?|rounds?|magazines?|muzzle|scopes?|sights?|barrels?|receivers?|handguards?|stocks?|suppressou?rs?|caliber|cartridge|grenades?|weapons?|foregrips?|attachments?)\b/gi },
  { label: '车辆 / 房车', re: /\b(cars?|trucks?|rvs?|vehicles?|wheels?|engines?|trunks?|hoods?|bumpers?|trailers?|motors?|doors?)\b/gi },
  { label: '食物 / 烹饪', re: /\b(foods?|cook(ing)?|recipes?|ingredients?|meals?|coffee|drinks?|eat(ing)?|kitchen|farms?|crops?|water|flour|sugar|meat)\b/gi },
  { label: 'NPC / 同伴', re: /\b(npcs?|companions?|survivors?|humans?|moodles?|traits?|personality|talk|chat|friend|relationship|hunger|thirst|needs?)\b/gi },
  { label: '地图 / 建筑', re: /\b(maps?|buildings?|rooms?|doors?|walls?|floors?|houses?|bases?|cellars?|stairs?|ladders?)\b/gi },
  { label: '界面 / 系统', re: /\b(ui|menus?|buttons?|options?|sandbox|config|settings?|hud|panels?|tooltips?|mod|admin)\b/gi },
  { label: '服装 / 装备', re: /\b(cloth(ing|es)?|shirts?|pants?|jackets?|armou?r|helmets?|boots?|gloves?|bags?|backpacks?|masks?|caps?|hats?)\b/gi },
  { label: '医疗 / 生存', re: /\b(medic(al|ine)|bandages?|pills?|health|injuries?|infection|wounds?|thermometer|oxygen|gas|propane|fuel)\b/gi },
]

/** 按译文词频推断题材，返回类型与可核对依据。 */
export function classifyCore(entries         )                                    {
  const text = entries.map((e) => e.en || '').join('\n')
  const scores = TYPE_RULES.map((rule) => {
    rule.re.lastIndex = 0
    const m = text.match(rule.re)
    return { label: rule.label, n: m ? m.length : 0 }
  }).sort((a, b) => b.n - a.n)
  const top = scores[0]
  const second = scores[1]
  if (!top || top.n < 1) return { label: '综合 / 待细分', detail: '未见题材关键词' }
  if (second && top.n - second.n <= 2 && top.n < 8) {
    return {
      label: `${top.label}（混合 ${second.label}）`,
      detail: `${top.n} vs ${second.n} 次命中，题材边界不明显`,
    }
  }
  return { label: top.label, detail: `${top.n} 次关键词命中（第二 ${second?.n ?? 0}）` }
}

/** 每个界面域取几条代表译文。 */
function sampleByGroup(entries         )                          {
  const byGroup = new Map                 ()
  for (const e of entries) {
    const g = e.group || '（未分组）'
    const list = byGroup.get(g) ?? []
    list.push(e)
    byGroup.set(g, list)
  }
  return [...byGroup.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 6)
    .map(([group, list]) => {
      const rows                                    = []
      const seen = new Set        ()
      for (const e of list) {
        const en = e.en.trim()
        const zh = e.zh.trim()
        if (!en || !zh || en.length > 55 || zh.length > 55) continue
        const key = en + '\u0000' + zh
        if (seen.has(key)) continue
        seen.add(key)
        rows.push({ en, zh })
        if (rows.length >= 5) break
      }
      return { group, n: list.length, rows }
    })
    .filter((s) => s.rows.length > 0)
}

/** 读一个成果 JSON 的条目。 */
function readEntries(file        )          {
  let data         
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new ModProfileError('BAD_JSON', `读不了 ${path.basename(file)}：${(e         ).message}`)
  }
  const out          = []
  walkEntries(data, out, path.basename(file))
  return out
}

/** 顶层模组名（JSON 第一层 key）。 */
function topMods(file        )           {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))                           
    return Object.keys(data).filter((k) => data[k] && typeof data[k] === 'object')
  } catch {
    return []
  }
}

/**
 * 算一个成果文件的档案事实。**纯计算，不调模型、不写盘**。
 *
 * `others` 是「其它成果文件的条目」，用来算跨文件多译先例；
 * 传空数组就只算本文件内的事实。
 */
export function factsFor(
  p       ,
  file        ,
  others          = [],
)               {
  const abs = path.isAbsolute(file) ? file : path.join(projectRoot(p), file)
  if (!fs.existsSync(abs)) {
    throw new ModProfileError('FILE_NOT_FOUND', `没有这个成果文件：${path.basename(abs)}`)
  }
  const entries = readEntries(abs)
  if (!entries.length) {
    throw new ModProfileError('NO_ENTRIES', `${path.basename(abs)} 里没有可读条目`)
  }
  const termsMap = loadTerms(p)
  const vanilla = loadVanilla(p)

  const groupCount = new Map                ()
  for (const e of entries) {
    const g = e.group || '（未分组）'
    groupCount.set(g, (groupCount.get(g) ?? 0) + 1)
  }

  // 术语：本文件里出现的、术语库已声明的
  const termHits                                    = []
  const seenTerm = new Set        ()
  for (const e of entries) {
    const en = (e.en ?? '').trim()
    if (!en) continue
    const declared = termsMap.get(en.toLowerCase())
    if (!declared) continue
    for (const zh of declared) {
      const key = `${en}=${zh}`
      if (seenTerm.has(key)) continue
      seenTerm.add(key)
      termHits.push({ en, zh })
    }
  }

  // 原版语料覆盖不到的英文：只留有信息量的（长度 ≥3，去重）
  const gapSet = new Set        ()
  let vanillaHit = 0
  let termHit = 0
  for (const e of entries) {
    const en = (e.en ?? '').trim()
    if (!en) continue
    if (vanilla.has(en)) vanillaHit++
    if (termsMap.has(en.toLowerCase())) termHit++
    if (!vanilla.has(en) && !termsMap.has(en.toLowerCase()) && en.length >= 3) {
      // 只留有信息量、可当术语的短词；整句/长描述贴进档案只会变噪声。
      if (en.length <= 45 && !/[.!?;,]/.test(en) && en.split(/\s+/).length <= 4) gapSet.add(en)
    }
  }
  const vanillaGaps = [...gapSet]
    .sort((a, b) => b.length - a.length || a.localeCompare(b))
    .slice(0, 12)

  // 本文件内多译
  const byEn = new Map                     ()
  for (const e of entries) {
    const en = (e.en ?? '').trim()
    const zh = (e.zh ?? '').trim()
    if (!en || !zh) continue
    const s = byEn.get(en) ?? new Set        ()
    s.add(zh)
    byEn.set(en, s)
  }
  const localVariants = [...byEn.entries()]
    .filter(([, s]) => s.size > 1)
    .map(([en, s]) => ({ en, zhs: [...s].sort() }))
    .sort((a, b) => b.zhs.length - a.zhs.length)

  // 跨文件：其它文件的译法与本文件不同
  const ownZh = new Map                ()
  for (const [en, s] of byEn) ownZh.set(en, [...s][0] )
  const crossVariants                                                                   = []
  const seenCross = new Set        ()
  for (const o of others) {
    const en = (o.en ?? '').trim()
    const zh = (o.zh ?? '').trim()
    if (!en || !zh) continue
    const here = ownZh.get(en)
    if (!here || here === zh) continue
    const key = `${en}|${zh}`
    if (seenCross.has(key)) continue
    seenCross.add(key)
    crossVariants.push({ en, here, there: zh, from: o.file })
    if (crossVariants.length >= 30) break
  }

  const n = entries.length
  const rel = path.relative(projectRoot(p), abs).replace(/\\/g, '/')
  return {
    id: path.basename(abs).replace(/\.json$/i, ''),
    mods: topMods(abs),
    relFile: rel,
    folder: rel.split('/')[0] ?? '',
    entries: n,
    translated: entries.filter((e) => (e.zh ?? '').trim()).length,
    groups: [...groupCount.entries()]
      .map(([group, cnt]) => ({ group, n: cnt }))
      .sort((a, b) => b.n - a.n),
    terms: termHits.slice(0, 40),
    vanillaGaps,
    localVariants,
    crossVariants,
    vanillaRate: n ? vanillaHit / n : 0,
    termRate: n ? termHit / n : 0,
    coreType: classifyCore(entries),
    samples: sampleByGroup(entries),
  }
}

/** 把事实渲染成档案正文（**不含 frontmatter**）。 */
export function renderProfile(f              )         {
  const pct = (x        )         => `${(x * 100).toFixed(1)}%`
  const L           = []
  L.push(`# ${f.mods.join(' / ') || f.id} · ${f.id}`, '')
  L.push(`- 成果文件：\`${f.relFile}\`（${f.folder}）`)
  L.push(`- 条目数：${f.entries}（已译 ${f.translated}）`)
  L.push(`- 界面域：${f.groups.map((g) => `${g.group} ${g.n}`).join(' / ')}`)
  L.push(`- 依据覆盖：原版语料 ${pct(f.vanillaRate)}　术语库 ${pct(f.termRate)}`)
  L.push('')
  L.push('## 核心设定（译文实证）', '')
  L.push(`- **类型判断**：${f.coreType.label}（依据：${f.coreType.detail}）`)
  L.push(`- **条目规模**：${f.entries} 条（已译 ${f.translated}）`)
  if (f.mods.length) L.push(`- **包含模组**：${f.mods.join(' / ')}`)
  L.push('')
  L.push('> 下面的内容**全部来自本模组的实际译文**，只描述「字符串能证明有什么」，')
  L.push('> 不补剧情、不猜作者意图；更深的玩法/世界观由人补充。')
  L.push('')
  if (f.samples.length) {
    L.push('### 从译文可见的内容', '')
    L.push('| 界面域 | 代表条目（英文 → 中文） |')
    L.push('|---|---|')
    for (const s of f.samples) {
      L.push(`| ${s.group}（${s.n} 条） | ${s.rows.map((r) => `\`${r.en}\` → \`${r.zh}\``).join('<br>')} |`)
    }
    L.push('')
  }
  const notes           = []
  if (f.coreType.label.startsWith('枪械')) {
    notes.push('这是武器/弹药类内容：包含枪械部件、弹药或射击相关文本；译文需与枪械术语保持一致。')
  } else if (f.coreType.label.startsWith('车辆')) {
    notes.push('这是车辆/载具类内容：包含车辆部件与驾驶/车厢交互文本；注意「车厢/后备箱」等载具语境。')
  } else if (f.coreType.label.startsWith('食物')) {
    notes.push('这是食物/烹饪类内容：包含食材、菜名与烹饪动作；注意食物名与容器格式。')
  } else if (f.coreType.label.startsWith('NPC')) {
    notes.push('这是 NPC/同伴类内容：包含对话、状态、性格与互动选项；注意语气和人物称呼。')
  } else {
    notes.push('这是系统/综合类内容：以界面、配置或各类物品为主；具体玩法需按界面域判断。')
  }
  if (f.localVariants.length) {
    notes.push(`本文件内有 ${f.localVariants.length} 组同一英文多译，翻译前先按上下文统一（见下方「本文件内多译」）。`)
  }
  if (f.crossVariants.length) {
    notes.push(`有 ${f.crossVariants.length} 组跨文件译法差异，先确认语境再决定是否统一（见下方表格）。`)
  }
  L.push('### 翻译要点', '')
  for (const n of notes) L.push(`- ${n}`)
  L.push('')

  if (f.terms.length) {
    L.push('## 术语库已声明（本文件出现过的）', '')
    L.push('| 英文 | 中文 |', '|---|---|')
    for (const t of f.terms) L.push(`| ${t.en} | ${t.zh} |`)
    L.push('')
  }

  if (f.vanillaGaps.length) {
    L.push('## 原版语料查不到（只能靠判断）', '')
    L.push('这些英文既不在 `ref_paired` 也不在术语库——翻译时必须靠上下文与档案，')
    L.push('**不要**凭印象造词；能查到先例的写进 `terms_manual.csv`。')
    L.push('')
    for (const en of f.vanillaGaps) L.push(`- ${en}`)
    L.push('')
  }

  if (f.localVariants.length) {
    L.push('## 本文件内多译（需统一）', '')
    for (const v of f.localVariants.slice(0, 30)) {
      L.push(`- **${v.en}** → ${v.zhs.map((z) => `「${z}」`).join(' / ')}`)
    }
    L.push('')
  }

  if (f.crossVariants.length) {
    L.push('## 跨文件译法分歧（参考，未必是错）', '')
    L.push('同一英文在别的成果文件里是另一个译法。**先确认语境是否相同**：')
    L.push('同语境应统一，不同语境（界面域/物品类型）允许分化，分化要写进术语库 `domain` 列。')
    L.push('')
    L.push('| 英文 | 本文件 | 其它文件 | 来源 |', '|---|---|---|---|')
    for (const v of f.crossVariants.slice(0, 20)) {
      L.push(`| ${v.en} | ${v.here} | ${v.there} | ${v.from} |`)
    }
    L.push('')
  }

  L.push('## 维护说明', '')
  L.push('- 本档案由 `hd_modprofile` 按**事实**生成，补「核心设定」后再提交 `update` 候选。')
  L.push('- 译文改动后重跑 `hd_modprofile action=coverage` 可看覆盖率变化。')
  return L.join('\n')
}

                               
            
                
                 
                 
                
                                        
                                     
                     
 

/**
 * 覆盖检查：**每个在办模组有没有可用档案**。
 *
 * 判据与 `hd_prep` 一致（文件名或标题行含 id），这样「覆盖检查说 ok」
 * 就等于「`hd_prep` 真的能读到」。早先按文件名只匹配到 6/27，
 * 而 `模组清单.md` 里写「已维护 5 个」，两套口径对不上。
 */
export function coverage(p       )   
                       
     
              
    
                                                                
                                                        
     
                    
               
                 
               
  {
  const files = listResultFiles(p)
  const dir = path.join(p.kbRoot, '40_模组档案')
  const profiles                                                                       = []
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.md') || name.startsWith('_') || name === '模组清单.md') continue
      const full = path.join(dir, name)
      let text = ''
      try { text = fs.readFileSync(full, 'utf8') } catch { continue }
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
      const draft = Boolean(fm && /^\s*status:\s*draft\s*$/m.test(fm[1] ))
      const title = text.split('\n').find((l) => l.trim().startsWith('#')) ?? ''
      profiles.push({ name: name.replace(/\.md$/i, ''), file: name, draft, title })
    }
  }

  const byMod = new Map                      ()
  for (const f of files) {
    const id = path.basename(f.file).replace(/\.json$/i, '')
    const full = f.file
    let mods           = []
    let entries = 0
    try {
      const data = JSON.parse(fs.readFileSync(full, 'utf8'))                           
      mods = Object.keys(data).filter((k) => data[k] && typeof data[k] === 'object')
      const rows          = []
      walkEntries(data, rows, path.basename(full))
      entries = rows.length
    } catch { /* 坏文件仍列出来，entries 记 0 */ }
    const folder = path.relative(projectRoot(p), full).replace(/\\/g, '/').split('/')[0] ?? ''
    byMod.set(id, {
      id, mods, files: [path.relative(projectRoot(p), full).replace(/\\/g, '/')],
      entries, folder, profile: 'missing', profileFile: '',
    })
  }

  for (const item of byMod.values()) {
    for (const pr of profiles) {
      const hit = pr.name.includes(item.id) || pr.title.includes(item.id)
      if (!hit) continue
      item.profile = pr.draft ? 'draft' : 'ok'
      item.profileFile = pr.file
      if (item.profile === 'ok') break
    }
  }

  const items = [...byMod.values()].sort((a, b) => b.entries - a.entries)
  return {
    items,
    total: items.length,
    maintained: items.filter((x) => x.profile === 'ok').length,
    draft: items.filter((x) => x.profile === 'draft').length,
    missing: items.filter((x) => x.profile === 'missing').length,
  }
}

                               
                 
            
                
                 
                             
                   
                      
                   
                            
              
              
 

/**
 * 为一个成果文件生成档案候选（**只出候选，不写库**）。
 *
 * - 已有同 id 的顶层档案 → 走 `update` 候选（不覆盖，走审核）
 * - 没有 → 走 `create` 候选
 * - `dryRun` 只返回正文，不建候选
 */
export function draftProfile(
  db    ,
  p       ,
  file        ,
  opts                                                                                = {},
)               {
  const all = listResultFiles(p)
  const abs = path.isAbsolute(file) ? file : path.join(projectRoot(p), file)
  const self = all.find((f) => path.resolve(f.file) === path.resolve(abs))
  if (!self) {
    throw new ModProfileError('NOT_RESULT_FILE', `不是成果文件（待审查/待上传/已上传 之下）：${path.basename(abs)}`)
  }
  const id = path.basename(abs).replace(/\.json$/i, '')

  // 其它文件的条目，用来算跨文件分歧先例
  let others          = opts.otherEntries ?? []
  if (!opts.otherEntries) {
    for (const f of all) {
      if (path.resolve(f.file) === path.resolve(abs)) continue
      try {
        const data = JSON.parse(fs.readFileSync(f.file, 'utf8'))           
        walkEntries(data, others, path.basename(f.file))
      } catch { /* 坏文件跳过 */ }
    }
  }

  const facts = factsFor(p, abs, others)
  const body = renderProfile(facts)

  // 已有档案（按文件名或标题行含 id 判定，与 coverage / prep 一致）
  const dir = path.join(p.kbRoot, '40_模组档案')
  let existing = ''
  if (fs.existsSync(dir)) {
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.md') || name.startsWith('_') || name === '模组清单.md') continue
      const stem = name.replace(/\.md$/i, '')
      const first = fs.readFileSync(path.join(dir, name), 'utf8')
        .split('\n').find((l) => l.trim().startsWith('#')) ?? ''
      if (stem.includes(id) || first.includes(id)) { existing = name; break }
    }
  }

  if (opts.dryRun) {
    return { dryRun: true, id, mods: facts.mods, entries: facts.entries, action: existing ? 'update' : 'create', existing: existing || undefined, body }
  }

  /**
   * 标题必须短：`approve` 会按标题生成文件名，多模组合集（如 3800233932 有 18 个模组）
   * 把全部模组名拼进去会超过 Windows 260 字符路径上限（实测 ENOENT）。
   * 最多列前 2 个模组 + 数量，完整列表在正文首行。
   */
  const modLabel = facts.mods.length <= 2
    ? (facts.mods.join(' / ') || id)
    : `${facts.mods.slice(0, 2).join(' / ')} 等 ${facts.mods.length} 个模组`
  const title = `${modLabel} · ${id}`
  const payload = {
    title,
    body,
    kind: 'profile'         ,
    status: 'approved'         ,
    confidence: 'high'         ,
    tags: ['模组档案', '事实生成'],
    sources: [
      { kind: 'file'         , ref: facts.relFile, locator: `${facts.entries} 条 / ${facts.groups.length} 个界面域` },
    ],
  }

  if (existing) {
    const slug = existing.replace(/\.md$/i, '')
    const doc = getDoc(db, slug)
    if (!doc) {
      return { dryRun: false, id, mods: facts.mods, entries: facts.entries, action: 'create', body, why: `档案 ${existing} 未进索引（可先 hd_import mode=files 重建）` }
    }
    if (doc.body === body && !opts.force) {
      return { dryRun: false, id, mods: facts.mods, entries: facts.entries, action: 'update', existing, body, why: '正文与现状一致，未提交候选' }
    }
    const prop = createProposal(db, 'update', payload, {
      targetSlug: slug,
      origin: 'agent',
      reason: `模组档案事实刷新：${facts.relFile}`,
      actor: opts.actor ?? 'agent',
    })
    return { dryRun: false, id, mods: facts.mods, entries: facts.entries, action: 'update', existing, proposal: prop.id, body }
  }

  const prop = createProposal(db, 'create', payload, {
    origin: 'agent',
    reason: `模组档案（事实生成）：${facts.relFile}`,
    actor: opts.actor ?? 'agent',
  })
  return { dryRun: false, id, mods: facts.mods, entries: facts.entries, action: 'create', proposal: prop.id, body }
}

/** 列出所有在办模组（供工具列文件用）。 */
export function draftable(p       )                                                                        {
  return coverage(p).items.map((x) => ({
    id: x.id,
    file: x.files[0] ?? '',
    entries: x.entries,
    profile: x.profile,
  }))
}

/**
 * 批量补档案：对**所有缺档案/只有 draft 档案**的在办模组生成候选。
 *
 * 复用一次「全部条目」的解析结果，避免 N 个文件 × N 个文件重复读盘
 * （94 个在办文件实测会读 8000+ 次，太慢）。
 */
export function draftMissing(
  db    ,
  p       ,
  opts                                                        = {},
)                                           {
  const cov = coverage(p)
  const allEntries          = []
  for (const f of listResultFiles(p)) {
    try {
      const data = JSON.parse(fs.readFileSync(f.file, 'utf8'))           
      walkEntries(data, allEntries, path.basename(f.file))
    } catch { /* 坏文件跳过 */ }
  }
  const out                                           = []
  for (const item of cov.items) {
    if (item.profile === 'ok') continue
    try {
      out.push(draftProfile(db, p, item.files[0] , {
        dryRun: opts.dryRun, actor: opts.actor, force: opts.force,
        otherEntries: allEntries,
      }))
    } catch (e) {
      out.push({
        dryRun: opts.dryRun !== false, id: item.id, mods: item.mods,
        entries: item.entries, action: 'create', body: '',
        error: (e         ).message,
      })
    }
  }
  return out
}
