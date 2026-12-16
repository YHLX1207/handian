/**
 * patch —— 条目级补丁引擎：**模型永远不写文件，只产补丁**。
 *
 * 为什么要有这一层
 * ---------------
 * 让模型直接 `writeFile` 是这个项目最危险的错误设计：
 *   · 一次幻觉就能污染整批，且**无法归因**（不知道它改了哪几条、为什么改）
 *   · 模型重排 JSON 会把 key 顺序打乱、把空行删掉、把转义改坏
 *   · 改坏了要还原就只剩「重跑」，而重跑出来的又是另一个样本
 *
 * 所以流程固定为：
 *
 *   读文件 → 只读 → 模型产出 {key, old, new, reason} 列表
 *        → 本模块逐条校验（old 必须与当前值逐字相同、new 必须过不变量）
 *        → 应用 → 复检（check.py + 不变量）→ 变差就整体回滚
 *
 * 三条硬约束（都对应用户踩过的坑）
 * ------------------------------
 * 1. **定位必须是「当前值」**，不是行号也不是位置。原文一变，补丁自动失效，
 *    这正好对应项目里「用内容哈希判断变没变」的既有做法。
 * 2. **歧义即拒绝**。同一个 key 出现两次、old 匹配到多处，一律拒收，
 *    宁可让这条进人工，也不猜。
 * 3. **单调改进**。应用后若 error 数变多或出现新的拦截类违例，整批回滚。
 *    单条最多 2 轮，防止来回改。
 */

import fs from 'node:fs'
                                                      
import { checkInvariants } from './invariants.js'

/** 模型建议的一条改动。 */
                        
             
                                             
             
            
             
                            
                
                                               
                   
                      
                  
                
                                        
 

                       
                                        
                                  
                        
                        
                 // 润色（语气/流畅）

/** 逐个补丁的裁决结果。 */
                               
              
                                                     
                                              
                     
                 
                                
                         
 

/** 一个可打补丁的条目。 */
                       
             
            
            
 

/**
 * 依据校验：**没有依据的补丁不收**。
 *
 * 与项目既有原则 P6 同源（「没有来源的知识不进库」）。理由：
 * 模型很容易产出「改完更顺但说不出为什么」的建议。这种建议无法复核，
 * 一旦被采纳就变成不可解释的历史改动，下次没人敢动它。
 */
export function hasEvidence(p       )          {
  const ev = (p.evidence ?? '').trim()
  const reason = (p.reason ?? '').trim()
  // 依据可以是「规则号 / 术语 / 语料 key」，也可以是一句能复核的理由；
  // 但**纯空**或「优化表达」这类无信息量的话不算。
  if (!ev && !reason) return false
  const vague = /^(优化|润色|更自然|更通顺|改得更好|improve|better|polish|refine)$/i
  if (!ev && vague.test(reason)) return false
  return true
}

/** 差异规模（字符级的粗略行数，用于自动批准阈值）。 */
export function diffScale(a        , b        )         {
  if (a === b) return 0
  let i = 0
  while (i < a.length && i < b.length && a[i] === b[i]) i++
  let j = 0
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  return Math.max(a.length, b.length) - i - j
}

/**
 * 校验一条补丁**是否可应用**。
 *
 * 注意：这里只做静态校验。真正应用后的效果见 `applyPatches`。
 */
export function vetPatch(
  p       ,
  units                   ,
)               {
  const unit = units.get(p.key)
  if (!unit) {
    return { patch: p, status: 'rejected', reason: `文件里没有这个 key：${p.key}` }
  }
  if (unit.zh !== p.old) {
    // 基线变了：多半是文件被外部改过，或模型记错了当前值。
    // 两种都不该猜，直接冲突。
    return {
      patch: p, status: 'conflict',
      reason: `基线不符（磁盘上是 ${JSON.stringify(unit.zh.slice(0, 40))}，补丁以为是 ${JSON.stringify(p.old.slice(0, 40))}）`,
    }
  }
  if (p.new === p.old) {
    return { patch: p, status: 'rejected', reason: '新值与旧值相同' }
  }
  if (!p.new.trim()) {
    return { patch: p, status: 'rejected', reason: '新值为空（清空译文不是补丁该做的事）' }
  }
  if (!hasEvidence(p)) {
    return { patch: p, status: 'rejected', reason: '没有可复核的依据（fail-closed）' }
  }
  // 新值必须自己过不变量
  const after = checkInvariants(unit.en, p.new, { key: p.key })
  if (after.blocked) {
    const first = after.violations.find((v) => v.severity === 'error')
    return {
      patch: p, status: 'rejected',
      reason: `新值违反不变量：${first?.message ?? '未知'}`,
      after,
    }
  }
  return { patch: p, status: 'accepted', after }
}

/** 一批补丁的裁决。 */
                               
                   
                          
                           
 

/**
 * 批量裁决。
 *
 * 额外做两件 **vetPatch 单看一条看不出来** 的事：
 * ① 同一 key 出现多个补丁 → 全部拒收（顺序不明，猜就会错）
 * ② 补丁之间不能互相依赖（新值必须基于磁盘值，不能基于上一条的结果）
 */
export function vetPatches(patches         , units                   )               {
  const seen = new Map                ()
  for (const p of patches) seen.set(p.key, (seen.get(p.key) ?? 0) + 1)

  const accepted          = []
  const rejected                 = []
  const conflicts                 = []

  for (const p of patches) {
    if ((seen.get(p.key) ?? 0) > 1) {
      rejected.push({
        patch: p, status: 'rejected',
        reason: `同一 key 有 ${seen.get(p.key)} 条补丁，顺序不明，全部转人工`,
      })
      continue
    }
    const v = vetPatch(p, units)
    if (v.status === 'accepted') accepted.push(p)
    else if (v.status === 'conflict') conflicts.push(v)
    else rejected.push(v)
  }
  return { accepted, rejected, conflicts }
}

/** 应用结果。 */
                              
                             
              
                  
                   
                        
                     
 

/**
 * 在内存对象上应用补丁，**不写文件**。
 *
 * 把「算」和「写」分开是刻意的：调用方可以拿 `doc` 去跑 check.py、
 * 跑 diff、跑人工预览，确认无误后再落盘。这样一次失败不会留下半成品文件。
 */
export function applyPatches(
  doc         ,
  patches         ,
  walk                                                                                  ,
)              {
  const nodes = new Map                                 ()
  walk(doc, (key, node) => {
    // 同 key 重复（不同域可能是合法的，但同文件里对同 key 打补丁不安全）
    if (!nodes.has(key)) nodes.set(key, node)
  })

  const changed           = []
  for (const p of patches) {
    const node = nodes.get(p.key)
    if (!node) continue
    if (String(node['Translated_zh-CN'] ?? '') !== p.old) continue
    node['Translated_zh-CN'] = p.new
    changed.push(p.key)
  }
  return { doc, changed }
}

/**
 * 单调改进判定。
 *
 * 比较「改前」与「改后」两组不变量报告，判断这一批改动是否让情况变差了。
 * 规则：**error 数不能增加**。warn 数允许持平或减少（warn 是提示，不是硬错）。
 *
 * 为什么不用「必须变好」：大部分格式修补既不增减 error 也不增减 warn，
 * 要求「必须变好」会把正常修补也回滚掉。
 */
export function isMonotonicImprovement(
  before                   ,
  after                   ,
)                                   {
  const errOf = (rs                   )         =>
    rs.reduce((n, r) => n + r.violations.filter((v) => v.severity === 'error').length, 0)
  const b = errOf(before)
  const a = errOf(after)
  if (a > b) return { ok: false, reason: `error 数从 ${b} 增至 ${a}` }
  return { ok: true }
}

/** 把补丁渲染成可复核的文本（审核/护照用）。 */
export function renderPatches(v              , limit = 30)         {
  const L           = [
    `补丁：采纳 ${v.accepted.length}　｜　拒收 ${v.rejected.length}　｜　冲突 ${v.conflicts.length}`,
  ]
  for (const p of v.accepted.slice(0, limit)) {
    L.push(`  ✓ [${p.kind ?? '?'}] ${p.key}`)
    L.push(`      - ${p.old}`)
    L.push(`      + ${p.new}`)
    L.push(`      依据：${p.evidence || p.reason}`)
  }
  for (const x of [...v.rejected, ...v.conflicts].slice(0, limit)) {
    L.push(`  ✗ ${x.patch.key}　${x.reason}`)
  }
  return L.join('\n')
}

/** 从 JSON 文本里安全解析（用于「模型返回了带围栏的 JSON」这类情况）。 */
export function parsePatchJson(text        )                                       {
  let s = String(text ?? '').trim()
  // 去掉 ```json … ``` 围栏
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(s)
  if (fence) s = fence[1].trim()
  // 有些模型会在前后加说明文字，取第一个 [ 到最后一个 ]
  if (!s.startsWith('[') && !s.startsWith('{')) {
    const a = s.indexOf('[')
    const b = s.lastIndexOf(']')
    if (a !== -1 && b > a) s = s.slice(a, b + 1)
  }
  let data         
  try {
    data = JSON.parse(s)
  } catch (e) {
    return { patches: [], error: `返回的不是合法 JSON：${(e         ).message.slice(0, 120)}` }
  }
  // 允许 {patches:[...]} 或直接数组
  const arr = Array.isArray(data)
    ? data
    : (data && typeof data === 'object' && Array.isArray((data                         ).patches)
      ? (data                          ).patches
      : null)
  if (!arr) return { patches: [], error: '返回的 JSON 里没有补丁数组' }

  const patches          = []
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue
    const o = raw                           
    const key = String(o.key ?? '').trim()
    const oldV = String(o.old ?? o.from ?? '')
    const newV = String(o.new ?? o.to ?? '')
    if (!key) continue
    patches.push({
      key,
      old: oldV,
      new: newV,
      reason: String(o.reason ?? o.why ?? '').slice(0, 300),
      evidence: o.evidence ? String(o.evidence).slice(0, 300) : undefined,
      kind: (['format', 'invariant', 'term', 'semantic', 'style'].includes(String(o.kind))
        ? String(o.kind)             
        : undefined),
      confidence: (['high', 'medium', 'low'].includes(String(o.confidence))
        ? String(o.confidence)                             
        : undefined),
    })
  }
  return { patches }
}
