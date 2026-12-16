/**
 * translator —— LLM 起草层。
 *
 * 职责边界（这个模块**只做一件事**）
 * ---------------------------------
 * 输入：一批待译条目（key / en / 域 / 模组档案摘要 / 术语约束）
 * 输出：**结构化译文数组**，不含任何写盘动作。
 *
 * 为什么不让模型「顺手写文件」
 * --------------------------
 * 见 `patch.ts` 顶部注释。简单说：模型只产数据，写入由确定性代码做，
 * 这样每次改动都有 diff、可回滚、可归因。
 *
 * 分批与重试
 * ---------
 * 按 `BATCH_SIZE` 分批，**单批失败不影响其它批**（返回 partial）。
 * 截断重试由 `callModel` 内部处理（它已经有 `TRUNCATED` 重试逻辑），
 * 这里只负责把「这一批没拿到」记录下来，让上层决定是否补跑。
 */
import { callModel } from './distill.js'
                                       

/** 待译条目。 */
                            
             
            
                                                      
                
 

/** 译文结果。 */
                             
             
            
            
 

/** 一批的调用结果。 */
                              
                    
                          
                                   
                  
                
          
                        
                            
                       
                                    
                          
                                 
                           
                     
   
               
 

/** 模型配置（从 settings 读，由调用方传入，本模块不读全局状态）。 */
                            
                 
               
                   
 

/** 分批大小。**不要调太大**：一批 40 条时模型开始漏条目、开始偷懒概括。 */
export const BATCH_SIZE = 12

/**
 * 组装系统提示。
 *
 * 关键设计：把**项目硬规则**写进提示，而不是指望模型知道。
 * 这些规则来自 AGENTS.md 与 `10_规范/统一汉化翻译规范.md`，
 * 是实测过的、每一条都对应过真实错误。
 */
export function buildSystemPrompt(opts   
                  
                 
                   
                  
 )         {
  const parts           = [
    '你是 Project Zomboid B42 模组汉化的资深译者。把英文界面文本译成简体中文。',
    '',
    '## 硬规则（违反即不可用）',
    '1. 只用半角标点：`, . : ? ! ; ( )` 与 `-`。**禁用**全角 `，。！？；：（）`。',
    '2. 允许保留的中文标点：顿号 `、`、省略号 `…`（单个）、书名号 `《》`。',
    '3. 半角标点后**补一个空格**（若后面还有字符）：`好, 走吧.`；顿号与 `…` 后**不补**。',
    '4. 汉字与数字/英文之间**不留空格**：`20格内`、`A-Life的动画`、`T恤`。',
    '5. `=` 两侧不留空格：`0=仅同层`。',
    '6. 占位符 `%1 %2 …` 与 `%%`：原文有几个就是几个，可以调序，**不能增删改号**。',
    '7. 数字：原文的数字必须在译文里体现（可写成汉字，如 3 → 三）。',
    '8. 保留原文结构：`A: … B: …` 就译成并列标签，不要改写成「如果…就…」。',
    '9. 中文句末用半角句点 `.`，不用 `。`。',
    '',
    '## 语感',
    '- 英文习语意译成中文习语，不逐字直译。',
    '- 省略的主语该补就补。',
    '- 避免直译腔：不要写「将会」「进行」「使得」「位于」「有着」。',
    '- UI 按钮/菜单 2–6 字；tooltip 用完整句子、说明口吻。',
    '- 不要用「几率」，用「概率」；不要用「丧尸」，用「僵尸」。',
  ]

  if (opts.modName) {
    parts.push('', `## 本模组：${opts.modName}`)
  }
  if (opts.domain) {
    parts.push('', `## 当前界面域：${opts.domain}`, domainHint(opts.domain))
  }
  if (opts.profile) {
    parts.push('', '## 模组档案（领域上下文，术语以此为准）', opts.profile.slice(0, 3000))
  }
  if (opts.glossary) {
    parts.push('', '## 术语约束（必须一致）', opts.glossary.slice(0, 3000))
  }

  parts.push(
    '',
    '## 输出格式（**严格遵守**）',
    '只输出 JSON 数组，不要任何解释、不要 Markdown 围栏。格式：',
    '[{"key":"<原样复制>","zh":"<译文>"}]',
    '',
    '- 每个输入 key 都必须出现，不得遗漏、不得合并、不得新增。',
    '- 只输出这一批的 key，不要输出别的内容。',
  )
  return parts.join('\n')
}

/** 各域的措辞提示。 */
export function domainHint(domain        )         {
  const d = domain.toLowerCase()
  if (/^(ig_ui|ui|contextmenu)$/.test(d)) {
    return '本域是界面按钮/菜单：**极简**，2–6 字，不用句号。'
  }
  if (/^itemname$/.test(d)) {
    return '本域是物品名：名词短语，不带句号；有括号分类时括号前留一个空格。'
  }
  if (/^tooltip$/.test(d)) {
    return '本域是悬浮提示：完整句子，说明口吻，可用「你/你的」。'
  }
  if (/^sandbox$/.test(d)) {
    return '本域是沙盒设置：选项名简短；tooltip 是完整说明句，`_optionN` 是档位词，要同词根、单调。'
  }
  if (/^recipes$/.test(d)) {
    return '本域是配方：动作名用「制作/拆解/装盒/拆开」这套措辞，动词开头。'
  }
  if (/^(print|recorded_media|radiodata)$/.test(d)) {
    return '本域是出版物/录音正文：书面但自然，保留原段落结构。'
  }
  return ''
}

/** 组装某一批的用户提示。 */
export function buildBatchPrompt(units             )         {
  const list = units.map((u) => `- key: ${u.key}\n  EN: ${u.en}`).join('\n')
  return [
    `翻译下面 ${units.length} 条。逐条给出译文，key 原样复制。`,
    '',
    list,
    '',
    `只输出 JSON 数组，恰好 ${units.length} 个元素。`,
  ].join('\n')
}

/**
 * 解析模型返回。
 *
 * 容错要点（都是实测踩过的）：
 *   · 带 ```json 围栏
 *   · 前后有「以下是译文：」这类说明
 *   · 返回 `{items:[...]}` 而不是数组
 *   · 模型把 key 写错大小写 / 加了空格
 */
export function parseTranslations(
  text        ,
  expected             ,
)                                                                 {
  let s = String(text ?? '').trim()
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(s)
  if (fence) s = fence[1].trim()
  if (!s.startsWith('[') && !s.startsWith('{')) {
    const a = s.indexOf('[')
    const b = s.lastIndexOf(']')
    if (a !== -1 && b > a) s = s.slice(a, b + 1)
  }

  let data         
  try {
    data = JSON.parse(s)
  } catch (e) {
    return {
      translated: [],
      failed: expected.map((u) => u.key),
      error: `返回的不是合法 JSON：${(e         ).message.slice(0, 100)}`,
    }
  }

  const arr = Array.isArray(data)
    ? data
    : (data && typeof data === 'object' && Array.isArray((data                       ).items)
      ? (data                        ).items
      : null)
  if (!arr) {
    return {
      translated: [],
      failed: expected.map((u) => u.key),
      error: '返回的 JSON 里没有条目数组',
    }
  }

  // key 归一：去空格、按小写匹配（模型常把 key 的大小写写错）
  const byKey = new Map                    ()
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue
    const o = raw                           
    const key = String(o.key ?? '').trim()
    const zh = String(o.zh ?? o.text ?? o.translation ?? '').trim()
    if (!key || !zh) continue
    byKey.set(key.toLowerCase(), { key, en: '', zh })
  }

  const translated               = []
  const failed           = []
  for (const u of expected) {
    const hit = byKey.get(u.key.toLowerCase())
    if (hit) translated.push({ key: u.key, en: u.en, zh: hit.zh })
    else failed.push(u.key)
  }
  return { translated, failed }
}

/** 调用一次模型译一批。 */
export async function translateBatch(
  units             ,
  cfg           ,
  opts   
                    
                   
                     
                    
                            
    = {},
)                       {
  const empty = {
    promptTokens: 0, completionTokens: 0, totalTokens: 0,
    cacheHitTokens: 0, cacheMissTokens: 0, elapsedMs: 0,
  }
  const system = buildSystemPrompt(opts)
  const user = buildBatchPrompt(units)
  // 走 chat/completions 时没有独立 system 角色（callModel 只发一条 user），
  // 所以直接拼起来。这样也避免某些上游对 system 角色支持不一致。
  const prompt = `${system}\n\n---\n\n${user}`

  try {
    const r = await callModel(prompt, cfg, { fetchImpl: opts.fetchImpl })
    const parsed = parseTranslations(r.text, units)
    return {
      units,
      translated: parsed.translated,
      failed: parsed.failed,
      error: parsed.error,
      usage: {
        promptTokens: r.usage.promptTokens,
        completionTokens: r.usage.completionTokens,
        totalTokens: r.usage.totalTokens,
        cacheHitTokens: r.usage.cacheHitTokens,
        cacheMissTokens: r.usage.cacheMissTokens,
        elapsedMs: r.usage.elapsedMs,
      },
      model: r.model,
    }
  } catch (e) {
    return {
      units,
      translated: [],
      failed: units.map((u) => u.key),
      error: String((e         ).message).slice(0, 200),
      usage: empty,
      model: cfg.model,
    }
  }
}

/** 分片。 */
export function chunk   (items     , size = BATCH_SIZE)        {
  const out        = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** 汇总多批结果。 */
export function mergeBatches(results               )   
                          
                  
                  
          
                        
                            
                       
                          
                           
                     
   
  {
  const translated               = []
  const failed           = []
  const errors           = []
  const usage = {
    promptTokens: 0, completionTokens: 0, totalTokens: 0,
    cacheHitTokens: 0, cacheMissTokens: 0, elapsedMs: 0,
  }
  for (const r of results) {
    translated.push(...r.translated)
    failed.push(...r.failed)
    if (r.error) errors.push(r.error)
    usage.promptTokens += r.usage.promptTokens
    usage.completionTokens += r.usage.completionTokens
    usage.totalTokens += r.usage.totalTokens
    usage.cacheHitTokens += r.usage.cacheHitTokens
    usage.cacheMissTokens += r.usage.cacheMissTokens
    usage.elapsedMs += r.usage.elapsedMs
  }
  return { translated, failed, errors, usage }
}
