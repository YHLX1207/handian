/**
 * moddraft —— 两项 LLM 辅助能力（**只出候选，不写库**）。
 *
 * ① `draftProfile` —— 给空骨架的模组档案起草「核心设定」初稿
 * ② `reviewUpgrade` —— 模组升级后复核旧译文是否仍适用
 *
 * 安全底线（这三条是本模块存在的意义）
 * ------------------------------------
 * **S-1 不给 mod 名**：如果告诉模型「这模组叫 BloodlustOverwhelming」，
 *   它就会按名字编剧情（「玩家会陷入嗜血状态」），而 JSON 里可能只有几个
 *   Moodles 字符串。所以只喂 **key + 原文**，让它从字符串本身推断场景。
 *
 * **S-2 强制分栏**：输出必须是 `{context, glossary, unknown}` 三栏。
 *   `unknown` 栏**必须原样保留并显示** —— 那是提醒人「这里需要你补」的部分。
 *   让模型把所有话都说满，反而把「不知道」也伪装成「知道」。
 *
 * **S-3 来源可校验**：`glossary` 里的 `key` 必须在该模组 JSON 里真实存在，
 *   校验不过的直接丢掉（P6：没有来源的知识不进库）。
 *
 * 与 `distill.ts` 的分工
 * ---------------------
 * `distill` 提炼**会话/笔记**（自由文本 → 候选）。
 * 本模块提炼**结构化数据**（JSON → 档案初稿 / 升级复核），
 * 复用它的 `callModel`（多模型轮询 + 截断加倍重试）与密钥解析。
 */
import fs from 'node:fs'
import path from 'node:path'
                                    
                                       
import { createProposal } from './review.js'
import { read as readSettings } from './settings.js'
import { callModel } from './distill.js'
import { recordCall } from './llm.js'
import { sourceDir, sourceDirs, listSources, FIELD_EN, FIELD_ZH } from './modscan.js'
import { projectRoot } from './paths.js'

export class ModDraftError extends Error {
  code        
  constructor(code        , message        ) {
    super(message)
    this.code = code
  }
}

/**
 * 一条 key 的英文原文（**刻意不取 mod 名** —— 见 S-1）。
 *
 * `zh` 是**该 key 已有的译文**（若源文件已经是译好的成果）。
 * 2026-10-29 补：提示词里要求「已有译文则沿用」，但此前从没把译文喂给模型，
 * 模型只能自己编 —— 对已译的 42 个模组，术语建议会跟现译打架。
 */
                         
             
                
            
                      
             
 

/**
 * 从模组 JSON 里取「样本」（key + 域 + 原文）。
 *
 * **刻意不返回 mod 名** —— 见上面 S-1。
 * 抽样策略：按域分层各取几条（大域如 UI 有 5079 条，全喂不进去也没必要），
 * 每个域取前 N 条，总量封顶 —— 保证覆盖面而不是被某个大域撑满。
 */
export function samplesOf(
  file        ,
  opts                                            = {},
)                                                                              {
  const perDomain = opts.perDomain ?? 12
  const maxTotal = opts.maxTotal ?? 120
  let data         
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new ModDraftError('BAD_JSON', `读不了 ${path.basename(file)}：${(e         ).message}`)
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ModDraftError('BAD_SHAPE', '顶层不是对象')
  }

  // 按域汇总（跨模组合并：`2851584592.json` 里有 235 个模组共用 ItemName）
  const byDomain = new Map                  ()
  let total = 0
  for (const modVal of Object.values(data                           )) {
    if (!modVal || typeof modVal !== 'object') continue
    for (const [domainName, domVal] of Object.entries(modVal                           )) {
      if (!domVal || typeof domVal !== 'object') continue
      const norm = domainName.toLowerCase()
      if (!byDomain.has(norm)) byDomain.set(norm, [])
      const bucket = byDomain.get(norm) 
      for (const [key, leaf] of Object.entries(domVal                           )) {
        total++
        if (bucket.length >= perDomain) continue
        const o = (leaf ?? {})                           
        const en = typeof o[FIELD_EN] === 'string' ? o[FIELD_EN] : ''
        if (!en.trim()) continue
        // 已译成果里带着现译 —— 一并喂给模型，它才可能真的「沿用」
        const zh = typeof o[FIELD_ZH] === 'string' ? o[FIELD_ZH].trim() : ''
        bucket.push({ key, domain: domainName, en, ...(zh ? { zh } : {}) })
      }
    }
  }

  const samples           = []
  for (const [, bucket] of byDomain) {
    for (const s of bucket) {
      if (samples.length >= maxTotal) break
      samples.push(s)
    }
    if (samples.length >= maxTotal) break
  }
  return {
    samples,
    domains: [...byDomain.keys()].sort(),
    total,
    truncated: samples.length < total,
  }
}

/**
 * 起草档案的提示词。
 *
 * 关键约束（每条都有理由）：
 *   ① **不提供模组名** —— 给了名字就会按名字编剧情
 *   ② 强制三栏，`unknown` 栏必须如实填写 —— 不许把猜的当知道的
 *   ③ `glossary[].key` 必须是给定 key 里的**原样字符串**（可校验）
 *   ④ 只描述「玩家在什么场景看到这些文字」，不写游戏剧情
 */
export const DRAFT_PROMPT = `你的任务：从下面这些 **Project Zomboid（僵尸毁灭工程）模组**的本地化字符串，推断这个模组是做什么的，产出档案初稿。

**已知前提（不必再问）**：游戏就是 Project Zomboid。你**不会**被告知模组名 —— 这是刻意的
（给了名字就会按名字编剧情）。因此**不要**输出「无法判断属于哪款游戏」这类条目。

**严格要求（违反即作废）：**
1. 只依据下面给出的字符串本身推断。**不要编造游戏剧情、世界观、角色故事**。
2. 无法从字符串判断的部分，**必须**写进 \`unknown\` 数组 —— 不要用猜测填满。
   宁可 unknown 长一些，也不要让 context 里出现没有依据的话。
3. \`glossary\` 的 \`key\` 必须是下面列表里**原样存在的 key**（逐字符一致，含大小写）。
   找不到对应的就**不要写这一条**。
4. \`glossary[].en\` 与 key 的英文原文一致。
   - 行尾带 \`| 现译: xxx\` 的，说明**该 key 已有译文**：\`glossary[].zh\` 必须与它**逐字一致**，不得改写；
   - 没有现译的，\`zh\` 才由你给建议译法。
5. 只输出一个 JSON 对象，不要解释、不要代码围栏以外的文字。

输出结构：
{"context":["有依据的推断，如：这是给推车添加承载与搬运功能的模组"],
 "glossary":[{"key":"UI_xxx","en":"Cart rolling sound","zh":"推车滚动音效"}],
 "unknown":["无法判断的部分，如：这些推车是否只能由玩家推动"]}

字符串列表（key + 界面域 + 英文原文[ + 现译]）：
`

/** 组装提示词（样本以纯文本列出行，便于模型逐字引用 key）。
 *
 * 已译条目在行尾带上 `| 现译: …` —— 这样「已有译文则沿用」才是可执行的，
 * 否则模型看不到译文，只能自己编，产出的术语建议会与现译冲突。
 */
export function buildDraftPrompt(samples          )         {
  const lines = samples.map((s) =>
    s.zh
      ? `- [${s.domain}] ${s.key} = ${s.en} | 现译: ${s.zh}`
      : `- [${s.domain}] ${s.key} = ${s.en}`,
  )
  return DRAFT_PROMPT + lines.join('\n')
}

/** 解析模型输出（容忍代码围栏与前后废话）。 */
export function parseDraft(text        )   
                   
                                                          
                   
  {
  const empty = { context: [], glossary: [], unknown: [] }
  if (!text) return empty
  let s = text.trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s)
  if (fence && fence[1]) s = fence[1].trim()
  const a = s.indexOf('{')
  const b = s.lastIndexOf('}')
  if (a >= 0 && b > a) s = s.slice(a, b + 1)
  let obj         
  try { obj = JSON.parse(s) } catch { return empty }
  const o = (obj ?? {})                           
  const arr = (v         )           =>
    Array.isArray(v) ? v.map(String).map((x) => x.trim()).filter(Boolean) : []
  const glossary = Array.isArray(o.glossary)
    ? (o.glossary                                  )
      .map((g) => ({
        key: String(g?.key ?? '').trim(),
        en: String(g?.en ?? '').trim(),
        zh: String(g?.zh ?? '').trim(),
      }))
      .filter((g) => g.key && g.en && g.zh)
    : []
  return {
    context: arr(o.context).slice(0, 20),
    glossary: glossary.slice(0, 200),
    unknown: arr(o.unknown).slice(0, 30),
  }
}

/** 校验 glossary 的 key 是否真实存在（S-3）。 */
export function verifyKeys(
  glossary                                                ,
  valid             ,
)                                                                            {
  const ok                                                 = []
  const dropped           = []
  for (const g of glossary) {
    if (valid.has(g.key)) ok.push(g)
    else dropped.push(g.key)
  }
  return { ok, dropped }
}

/** 起草结果。 */
                              
                  
                            
                   
              
                 
               
                    
                  
                
                    
                                                           
                    
                    
                   
                
 

/**
 * 给某个待汉化起草档案初稿。
 *
 * `dryRun` 或提炼未启用 → 只返回将要用的提示词，**不调模型**。
 * 成功 → 产出**审核候选**（草稿 + `verifyState: unverified`），
 * 正文里 `unknown` 栏**必须保留**（那是要人补的部分）。
 */
/**
 * 找同标题的**待审或已批准**起草候选（已拒的不算）。
 *
 * 幂等键用**标题**而不是 slug：`approve()` 对 `create` 候选是按标题派 slug 的
 * （`slugFrom(payload.title)`），所以标题才是天然的去重键。
 *
 * 为什么必须有这个检查（2026-10-29）：
 * `opts.force` 此前只是个**从未被读取的死参数**，同一文件跑两次就会产生两条
 * 一模一样的 create 候选；批量起草 48 个文件时，重试一次就会污染审核队列。
 *
 * **已拒的不拦**：拒绝意味着「这份不行」，理应允许直接重做，不必非加 force。
 */
function findExistingDraft(db    , title        )                {
  const rows = db.prepare(
    `SELECT id, payload FROM proposals
     WHERE action = 'create' AND origin = 'moddraft' AND status IN ('pending','approved')`,
  ).all()                                          
  for (const r of rows) {
    try {
      const p = JSON.parse(r.payload)                      
      if (p.title === title) return r.id
    } catch { /* 坏 JSON 跳过，不影响其余 */ }
  }
  return null
}

/**
 * 源文件在项目内的相对路径，用于草稿的「来源」行与 `sources.ref`。
 *
 * 2026-10-29 修：之前硬编码成 `待汉化/<basename>`，但起草的源文件常常在
 * `待审查/` 里（已译成果），于是来源标注指向一个不存在的路径。
 */
function relOfSource(p       , abs        )         {
  const root = projectRoot(p)
  const rel = path.relative(root, abs).replace(/\\/g, '/')
  return rel && !rel.startsWith('..') ? rel : abs.replace(/\\/g, '/')
}

/** 相对文件名在两条输入车道里查找；找不到时回退到主车道。 */
function resolveSource(p       , file        )         {
  if (path.isAbsolute(file)) return file
  for (const dir of sourceDirs(p)) {
    const full = path.join(dir, file)
    if (fs.existsSync(full)) return full
  }
  return path.join(sourceDir(p), file)
}

export async function draftProfile(
  db    ,
  p       ,
  file        ,
  opts                                                                            = {},
)                       {
  const s = readSettings(db)
  const full = resolveSource(p, file)
  if (!fs.existsSync(full)) {
    throw new ModDraftError('FILE_NOT_FOUND', `没有这个待处理文件：${path.basename(full)}`)
  }
  const { samples, domains, total, truncated } = samplesOf(full, {
    ...(opts.perDomain !== undefined ? { perDomain: opts.perDomain } : {}),
  })
  if (!samples.length) {
    throw new ModDraftError('NO_SAMPLES', '这个文件里没有带英文原文的条目')
  }
  const prompt = buildDraftPrompt(samples)

  if (opts.dryRun || !s.distillEnabled) {
    return {
      dryRun: true,
      why: opts.dryRun ? 'dry-run' : '提炼未启用（设置里 distillEnabled 为 false）',
      prompt,
      file: path.basename(full),
      domains,
      samples: samples.length,
      total,
    }
  }

  // 幂等（2026-10-29）：同一文件已起草过就不再调模型，省 token 也防重复候选。
  // dryRun 不受影响（上面已提前返回），所以想重看提示词随时可以。
  const title = `模组档案初稿：${path.basename(full)}`
  if (!opts.force) {
    const dup = findExistingDraft(db, title)
    if (dup) {
      return {
        skipped: true,
        why: `已经起草过（候选 ${dup} 仍在队列或已入库）。要重做请传 force=true。`,
        file: path.basename(full),
        proposal: dup,
        domains,
        samples: samples.length,
        total,
      }
    }
  }

  let r
  try {
    r = await callModel(prompt, {
      baseURL: s.distillBaseURL,
      model: s.distillModel,
      apiKeyEnv: s.distillApiKeyEnv,
      reasoningEffort: 'none',   // 起草＝从字符串提取归纳，不需要思考
    })
  } catch (e) {
    // 失败也要记账 —— 最难排查的那次反而不能没有记录
    recordCall(db, {
      source: 'moddraft-draft', model: s.distillModel, ok: false,
      chars: prompt.length, error: String((e         ).message).slice(0, 400),
    })
    throw e
  }
  recordCall(db, {
    source: 'moddraft-draft', model: r.model, ok: true,
    ...r.usage, attempts: r.attempts, chars: prompt.length,
  })
  const parsed = parseDraft(r.text)

  // 模型有时会把样本行里的 `[域]` 前缀当成 key 的一部分（`[UI] UI_CHB_Mode_Hardcore`），
  // 而校验用的是裸 key → 整批被丢弃、术语表变空（实测 48 篇里 2 篇中招，各丢 39/34 条）。
  // 这是纯机械问题，不该靠提示词自觉，直接剥掉前缀（2026-10-29）。
  const normKey = (k        )         => k.replace(/^\s*\[[^\]]*\]\s*/, '').trim()
  if (parsed.glossary.length) {
    parsed.glossary = parsed.glossary.map((g) => ({ ...g, key: normKey(g.key) }))
    // 整句 tooltip 不是术语：英文过长的一律剔掉（实测会混进「Balanced heating with…」这类句子）
    parsed.glossary = parsed.glossary.filter((g) => String(g.en ?? '').length <= 80)
  }

  // S-3：key 必须真实存在
  const valid = new Set(samples.map((x) => x.key))
  // 现译兜底（2026-10-29）：模型偶尔会「顺手改写」——实测 14 条里有 1 条
  // 把现译「坐着瞄准和射击」写成「坐着瞄准射击」（吃掉一个「和」）。
  // 「沿用现译」是**机械约束**，不该靠模型自觉：有现译就直接覆盖，保证 100% 一致。
  const curZh = new Map(
    samples.filter((x) => x.zh).map((x) => [x.key, x.zh          ]         ),
  )
  const { ok: verifiedOk, dropped } = verifyKeys(parsed.glossary, valid)
  const ok = verifiedOk.map((g) =>
    curZh.has(g.key) ? { ...g, zh: curZh.get(g.key)           } : g,
  )

  // 正文：三栏都写进去，**unknown 必须显眼**（那是要人补的）
  const lines           = [
    `# 档案初稿（LLM 起草，**未核对**）`,
    '',
    `> 来源：\`${relOfSource(p, full)}\`　域：${domains.join(' / ')}`,
    `> 抽样 ${samples.length}/${total} 条${truncated ? '（已截断）' : ''}　模型：${r.model}`,
    '> ⚠️ **本稿由模型从字符串推断，未经人核对**。下面「待确认」栏是模型自己说不知道的部分。',
    '',
    '## 核心设定（有依据的推断）',
    '',
    ...(parsed.context.length ? parsed.context.map((x) => `- ${x}`) : ['（模型没给出推断）']),
    '',
    '## 待确认（模型明确说不知道的）',
    '',
    ...(parsed.unknown.length ? parsed.unknown.map((x) => `- ${x}`) : ['（模型没说不知道——这本身值得怀疑，请人工复核）']),
    '',
    `## 关键术语（${ok.length} 条，key 已校验；**表格仅供对照 —— check.py 只认「英文=中文」行**）`,
    '',
  ]
  if (ok.length) {
    lines.push('| key | 英文 | 建议译法 |', '|---|---|---|')
    // 单元格里的换行会把 markdown 表格撑断（现译常以 \n 结尾），一律压成空格
    const cell = (s        )         => String(s ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim()
    for (const g of ok.slice(0, 100)) {
      lines.push(`| \`${cell(g.key)}\` | ${cell(g.en)} | ${cell(g.zh)} |`)
    }
  } else {
    lines.push('（模型没给出可用的术语建议）')
  }
  if (dropped.length) {
    lines.push('', `> ⚠️ 丢弃了 ${dropped.length} 条 key 不存在于原文的术语建议：${dropped.slice(0, 10).join('、')}`)
  }

  const prop = createProposal(db, 'create', {
    title,
    body: lines.join('\n'),
    kind: 'profile',
    status: 'draft',
    verifyState: 'unverified',
    confidence: 'low',
    tags: ['LLM起草', '待核对'],
    sources: samples.slice(0, 10).map((x) => ({
      kind: 'file'         ,
      ref: relOfSource(p, full),
      locator: x.key,
    })),
  }, {
    origin: 'moddraft',
    reason: `档案起草（抽样 ${samples.length}/${total} 条）`,
    actor: opts.actor ?? 'agent',
  })

  return {
    file: path.basename(full),
    domains,
    samples: samples.length,
    total,
    context: parsed.context,
    glossary: ok,
    unknown: parsed.unknown,
    dropped,
    proposal: prop.id,
    model: r.model,
  }
}

// ------------------------------------------------------------------ 升级复核

/** 一个 key 的「英文变了」记录。 */
                             
             
                
               
               
               
 

/**
 * 对比同一模组的两个版本，找出**同名 key 英文变了**的条目。
 *
 * 这是纯确定性的（不需要模型）—— 先把「哪些 key 的英文变了」算出来，
 * 再让模型判断「旧译文是否还适用」。分开做的理由：
 *   ① 判断「变没变」是事实，不该交给模型
 *   ② 变了不等于译错（可能只是标点/大小写微调）
 */
export function diffVersions(oldFile        , newFile        )   
                       
                 
                   
                   
  {
  const index = (file        )                                                          => {
    const out = new Map                                                    ()
    let data         
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return out }
    if (!data || typeof data !== 'object') return out
    for (const modVal of Object.values(data                           )) {
      if (!modVal || typeof modVal !== 'object') continue
      for (const [domainName, domVal] of Object.entries(modVal                           )) {
        if (!domVal || typeof domVal !== 'object') continue
        for (const [key, leaf] of Object.entries(domVal                           )) {
          const o = (leaf ?? {})                           
          out.set(key, {
            domain: domainName,
            en: typeof o[FIELD_EN] === 'string' ? o[FIELD_EN] : '',
            zh: typeof o[FIELD_ZH] === 'string' ? o[FIELD_ZH] : '',
          })
        }
      }
    }
    return out
  }

  const oldIdx = index(oldFile)
  const newIdx = index(newFile)
  const changed               = []
  let unchanged = 0
  for (const [key, nv] of newIdx.entries()) {
    const ov = oldIdx.get(key)
    if (!ov) continue
    if (ov.en === nv.en) { unchanged++; continue }
    changed.push({ key, domain: nv.domain, oldEn: ov.en, newEn: nv.en, oldZh: nv.zh })
  }
  const added = [...newIdx.keys()].filter((k) => !oldIdx.has(k))
  const removed = [...oldIdx.keys()].filter((k) => !newIdx.has(k))
  return { changed, added, removed, unchanged }
}

/** 复核提示词：只问「旧译文还适用吗」。 */
export const RECHECK_PROMPT = `下面是游戏本地化条目，**英文原文变了**（旧版 → 新版），中文译文是照旧版译的。

请逐条判断：**旧译文对新版英文是否仍然适用？**

判断依据只有英文的变化本身。三种结论：
- \`keep\`：译文仍准确（只是标点/大小写/词序微调等不影响含义的变化）
- \`edit\`：需要改，给出新的中文译文
- \`unknown\`：从这两句英文看不出来，需要人看游戏内实际效果

**严格要求：**
1. 不要输出解释文字，只输出 JSON。
2. 每条必须给出 \`reason\`，说明为什么这么判断（要具体到词的差别）。
3. 拿不准就写 \`unknown\` —— **不要为了让结果好看而猜**。
4. \`new\` 只在 \`verdict\` 为 \`edit\` 时给出。

输出结构：
{"items":[{"key":"...","verdict":"keep|edit|unknown","reason":"...","new":"改后的中文（仅 edit 时给）"}]}

待判断条目：
`

                              
             
                                      
                
              
 

/** 组装复核提示词。 */
export function buildRecheckPrompt(changed              )         {
  const lines = changed.map((c) =>
    `- key: ${c.key}\n  旧英文: ${c.oldEn}\n  新英文: ${c.newEn}\n  现译文: ${c.oldZh || '（空）'}`)
  return RECHECK_PROMPT + lines.join('\n')
}

/** 解析复核输出。 */
export function parseRecheck(text        , max = 50)                {
  if (!text) return []
  let s = text.trim()
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(s)
  if (fence && fence[1]) s = fence[1].trim()
  const a = s.indexOf('{')
  const b = s.lastIndexOf('}')
  if (a >= 0 && b > a) s = s.slice(a, b + 1)
  let obj         
  try { obj = JSON.parse(s) } catch { return [] }
  const items = (obj                       )?.items
  if (!Array.isArray(items)) return []
  const out                = []
  for (const it of items.slice(0, max)) {
    if (!it || typeof it !== 'object') continue
    const o = it                           
    const key = String(o.key ?? '').trim()
    const verdict = String(o.verdict ?? '').trim()
    const reason = String(o.reason ?? '').trim()
    if (!key || !['keep', 'edit', 'unknown'].includes(verdict)) continue
    if (!reason) continue                       // 没理由的不收
    const rec              = { key, verdict: verdict                          , reason }
    if (verdict === 'edit') {
      const nv = String(o.new ?? '').trim()
      if (!nv) continue                          // edit 必须给新译文
      rec.new = nv
    }
    out.push(rec)
  }
  return out
}

/**
 * 复核一个模组的版本升级。
 *
 * `dryRun` → 只给提示词与「哪些 key 变了」。
 * 真跑 → 产出**审核候选**（正文列出每条判断与理由）。
 */
export async function reviewUpgrade(
  db    ,
  p       ,
  oldFile        ,
  newFile        ,
  opts                                                     = {},
)                                   {
  const s = readSettings(db)
  const resolve = (f        )         => resolveSource(p, f)
  const of = resolve(oldFile)
  const nf = resolve(newFile)
  for (const f of [of, nf]) {
    if (!fs.existsSync(f)) throw new ModDraftError('FILE_NOT_FOUND', `没有这个文件：${path.basename(f)}`)
  }
  const d = diffVersions(of, nf)
  const max = opts.max ?? 40
  const changed = d.changed.slice(0, max)

  const base = {
    oldFile: path.basename(of),
    newFile: path.basename(nf),
    newRel: path.relative(projectRoot(p), nf).replace(/\\/g, '/'),
    stats: {
      changed: d.changed.length,
      added: d.added.length,
      removed: d.removed.length,
      unchanged: d.unchanged,
    },
  }

  if (!changed.length) {
    return { ...base, note: '英文原文没有任何变化，不需要复核', items: [] }
  }
  const prompt = buildRecheckPrompt(changed)

  if (opts.dryRun || !s.distillEnabled) {
    return {
      ...base,
      dryRun: true,
      why: opts.dryRun ? 'dry-run' : '提炼未启用',
      prompt,
      changed: changed.slice(0, 20),
    }
  }

  let r
  try {
    r = await callModel(prompt, {
      baseURL: s.distillBaseURL,
      model: s.distillModel,
      apiKeyEnv: s.distillApiKeyEnv,
      reasoningEffort: 'low',   // 升级复核要判断「旧译是否仍适用」，给一档思考
    })
  } catch (e) {
    recordCall(db, {
      source: 'moddraft-recheck', model: s.distillModel, ok: false,
      chars: prompt.length, error: String((e         ).message).slice(0, 400),
    })
    throw e
  }
  recordCall(db, {
    source: 'moddraft-recheck', model: r.model, ok: true,
    ...r.usage, attempts: r.attempts, chars: prompt.length,
  })
  const items = parseRecheck(r.text, max)

  // 只把需要人看的（edit / unknown）落成候选 —— keep 的不用打扰人
  const needReview = items.filter((x) => x.verdict !== 'keep')
  const lines           = [
    `# 升级复核（LLM 判断，**未核对**）`,
    '',
    `> \`${base.oldFile}\` → \`${base.newFile}\``,
    `> 英文变化 ${d.changed.length} 条（另新增 ${d.added.length} / 删除 ${d.removed.length}）`,
    `> 模型认为需要人看的 ${needReview.length} 条（keep ${items.length - needReview.length} 条未列出）`,
    '',
    '## 需要改的',
    '',
  ]
  const edits = items.filter((x) => x.verdict === 'edit')
  if (edits.length) {
    lines.push('| key | 现译文 | 建议新译文 | 理由 |', '|---|---|---|---|')
    const byKey = new Map(changed.map((c) => [c.key, c]))
    for (const e of edits) {
      const c = byKey.get(e.key)
      lines.push(`| \`${e.key}\` | ${(c?.oldZh || '（空）').replace(/\|/g, '\\|')} | ${String(e.new).replace(/\|/g, '\\|')} | ${e.reason.replace(/\|/g, '\\|')} |`)
    }
  } else {
    lines.push('（无）')
  }
  const unknowns = items.filter((x) => x.verdict === 'unknown')
  lines.push('', '## 看不出来、需要人看游戏内的', '')
  if (unknowns.length) {
    for (const u of unknowns) lines.push(`- \`${u.key}\`：${u.reason}`)
  } else {
    lines.push('（无）')
  }

  let proposal                = null
  if (needReview.length) {
    const prop = createProposal(db, 'create', {
      title: `升级复核：${base.newFile}（${needReview.length} 条待看）`,
      body: lines.join('\n'),
      kind: 'issue',
      status: 'draft',
      verifyState: 'unverified',
      confidence: 'low',
      tags: ['LLM复核', '升级'],
      sources: needReview.slice(0, 10).map((x) => ({
        kind: 'file'         ,
        ref: base.newRel,
        locator: x.key,
      })),
    }, {
      origin: 'moddraft',
      reason: `升级复核（英文变化 ${d.changed.length} 条）`,
      actor: opts.actor ?? 'agent',
    })
    proposal = prop.id
  }

  return {
    ...base,
    items,
    needReview: needReview.length,
    proposal,
    model: r.model,
  }
}

/** 供 API 列出可起草的文件。 */
export function draftable(p       )                                               {
  return listSources(p).map((f) => {
    let ok = false
    try {
      ok = samplesOf(f, { perDomain: 1, maxTotal: 1 }).samples.length > 0
    } catch { /* 坏文件 */ }
    return { file: path.basename(f), hasSamples: ok }
  })
}
