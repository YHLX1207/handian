/**
 * llm —— LLM 调用记账。
 *
 * 为什么需要它
 * -----------
 * 汉典有两处会调模型：`distill`（提炼会话）与 `moddraft`（档案起草 / 升级复核）。
 * 但之前**花了多少额度完全不知道** —— 只有「跑了 5 次」这种次数记录。
 * 没有 token 记账，就没法判断「这个功能值不值得继续开」。
 *
 * 与 KnowHub 的 `llm_calls` 表的差别
 * --------------------------------
 * 它记 `token` / 模型 / 耗时 / `finishKind`；这里多记两项：
 *   · `source` —— 哪条路径调的（distill / moddraft-draft / moddraft-recheck），
 *     否则分不清「是提炼花钱还是起草花钱」
 *   · `attempts` —— 多模型轮询时试过哪些（`"model=status,model=status"`），
 *     轮询失败是**设计里预期会发生的**（429 很常见），得能看出来
 *
 * 一条硬要求：**取不到 usage 也要记**。
 * 有些上游不返回 token 数，或请求直接失败（连 response 都没有）。
 * 那就记 0，但「调过一次、成没成、花了多久」必须留下 ——
 * 否则最难排查的那次（失败）反而没有记录。
 */
                                    

                          
            
            
                
               
             
                      
                          
                     
                                   
                        
                                
                         
                   
                      
                  
               
               
 

/** 记一次调用的输入。 */
                              
                
               
             
                       
                           
                      
     
                     
    
                                             
                                      
                                   
     
                         
                                       
                          
                    
                       
                                                     
                                        
                
                
 

/** 已知的调用来源（面板与统计按它分组）。 */
export const SOURCES = ['distill', 'moddraft-draft', 'moddraft-recheck']         
                                                 

/** 记一行。**只追加**，不更新不删除。 */
export function recordCall(db    , input             )         {
  const attempts = (input.attempts ?? [])
    .map((a) => `${a.model}=${a.status}`)
    .join(',')
  try {
    db.prepare(
      `INSERT INTO llm_calls
         (at, source, model, ok, prompt_tokens, completion_tokens, total_tokens,
          cache_hit_tokens, cache_miss_tokens,
          elapsed_ms, finish_reason, attempts, chars, error)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      new Date().toISOString(),
      String(input.source ?? ''),
      String(input.model ?? ''),
      input.ok ? 1 : 0,
      Math.max(0, Math.trunc(input.promptTokens ?? 0)),
      Math.max(0, Math.trunc(input.completionTokens ?? 0)),
      Math.max(0, Math.trunc(input.totalTokens ?? 0)),
      Math.max(0, Math.trunc(input.cacheHitTokens ?? 0)),
      Math.max(0, Math.trunc(input.cacheMissTokens ?? 0)),
      Math.max(0, Math.trunc(input.elapsedMs ?? 0)),
      String(input.finishReason ?? '').slice(0, 40),
      attempts.slice(0, 300),
      Math.max(0, Math.trunc(input.chars ?? 0)),
      String(input.error ?? '').slice(0, 400),
    )
    const r = db.prepare('SELECT MAX(id) AS n FROM llm_calls').get()   
                      
                 
    return Number(r?.n ?? 0)
  } catch {
    // 记账失败**绝不影响业务**（S12 精神）：调模型已经成功了，
    // 不能因为记不上账就把成功当失败。
    return 0
  }
}

/** 最近调用（最新在前）。 */
export function listCalls(db    , limit = 50)            {
  try {
    const rows = db
      .prepare('SELECT * FROM llm_calls ORDER BY id DESC LIMIT ?')
      .all(limit)                                  
    return rows.map(mapRow)
  } catch {
    return []
  }
}

function mapRow(r                         )          {
  return {
    id: Number(r.id),
    at: String(r.at),
    source: String(r.source),
    model: String(r.model),
    ok: Number(r.ok) === 1,
    promptTokens: Number(r.prompt_tokens),
    completionTokens: Number(r.completion_tokens),
    totalTokens: Number(r.total_tokens),
    cacheHitTokens: Number(r.cache_hit_tokens ?? 0),
    cacheMissTokens: Number(r.cache_miss_tokens ?? 0),
    elapsedMs: Number(r.elapsed_ms),
    finishReason: String(r.finish_reason ?? ''),
    attempts: String(r.attempts ?? ''),
    chars: Number(r.chars),
    error: String(r.error ?? ''),
  }
}

                             
               
            
                
                                           
                      
                          
                     
                           
                        
                        
                         
     
                                 
                                             
                      
     
                      
                            
                     
                              
                 
                    
                   
               
                  
                
                                                                                  
                                                                                    
 

/** 用量统计。 */
export function usageStats(db    )             {
  const empty             = {
    total: 0, ok: 0, failed: 0,
    promptTokens: 0, completionTokens: 0, totalTokens: 0,
    cacheHitTokens: 0, cacheMissTokens: 0, cacheHitRate: 0, noCacheData: 0,
    noUsage: 0,
    elapsedMs: 0, avgMs: 0, lastAt: '',
    byModel: [], bySource: [],
  }
  try {
    const agg = db.prepare(
      `SELECT COUNT(*) AS n,
              SUM(ok) AS okn,
              SUM(prompt_tokens) AS pt,
              SUM(completion_tokens) AS ct,
              SUM(total_tokens) AS tt,
              SUM(cache_hit_tokens) AS cht,
              SUM(cache_miss_tokens) AS cmt,
              SUM(CASE WHEN cache_hit_tokens = 0 AND cache_miss_tokens = 0 THEN 1 ELSE 0 END) AS nocache,
              SUM(CASE WHEN total_tokens = 0 THEN 1 ELSE 0 END) AS nousage,
              SUM(elapsed_ms) AS ms,
              MAX(at) AS last
         FROM llm_calls`,
    ).get()                                       
    const total = Number(agg?.n ?? 0)
    if (!total) return empty
    const okn = Number(agg?.okn ?? 0)
    const elapsed = Number(agg?.ms ?? 0)
    const byModel = (db.prepare(
      `SELECT model, COUNT(*) AS calls, SUM(total_tokens) AS tokens,
              SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failed
         FROM llm_calls GROUP BY model ORDER BY calls DESC`,
    ).all()                                  ).map((r) => ({
      model: String(r.model || '(空)'),
      calls: Number(r.calls),
      tokens: Number(r.tokens ?? 0),
      failed: Number(r.failed ?? 0),
    }))
    const bySource = (db.prepare(
      `SELECT source, COUNT(*) AS calls, SUM(total_tokens) AS tokens,
              SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END) AS failed
         FROM llm_calls GROUP BY source ORDER BY calls DESC`,
    ).all()                                  ).map((r) => ({
      source: String(r.source || '(空)'),
      calls: Number(r.calls),
      tokens: Number(r.tokens ?? 0),
      failed: Number(r.failed ?? 0),
    }))
    const cacheHit = Number(agg?.cht ?? 0)
    const cacheMiss = Number(agg?.cmt ?? 0)
    const cacheBase = cacheHit + cacheMiss
    return {
      total,
      ok: okn,
      failed: total - okn,
      promptTokens: Number(agg?.pt ?? 0),
      completionTokens: Number(agg?.ct ?? 0),
      totalTokens: Number(agg?.tt ?? 0),
      cacheHitTokens: cacheHit,
      cacheMissTokens: cacheMiss,
      cacheHitRate: cacheBase > 0 ? cacheHit / cacheBase : 0,
      noCacheData: Number(agg?.nocache ?? 0),
      noUsage: Number(agg?.nousage ?? 0),
      elapsedMs: elapsed,
      avgMs: total ? Math.round(elapsed / total) : 0,
      lastAt: String(agg?.last ?? ''),
      byModel,
      bySource,
    }
  } catch {
    return empty
  }
}

/**
 * 清空记账（**慎用**）。
 *
 * 为什么提供：这是**统计**数据，不是知识。额度统计偶尔需要从某天重新起算
 * （比如换了计费方式）。但默认不给一键清 —— 得显式传 `confirm: true`。
 */
export function resetUsage(db    , confirm = false)                                     {
  if (!confirm) return { cleared: false, rows: 0 }
  try {
    const n = Number((db.prepare('SELECT COUNT(*) AS n FROM llm_calls').get()   
                                  )?.n ?? 0)
    db.prepare('DELETE FROM llm_calls').run()
    return { cleared: true, rows: n }
  } catch {
    return { cleared: false, rows: 0 }
  }
}

/** 渲染成可读文本（工具输出用）。 */
export function renderUsage(db    )         {
  const s = usageStats(db)
  if (!s.total) return '还没有任何 LLM 调用记录。'
  const lines = [
    `LLM 调用：${s.total} 次（成功 ${s.ok} / 失败 ${s.failed}）`,
    `Token：总计 ${s.totalTokens}（输入 ${s.promptTokens} / 输出 ${s.completionTokens}）` +
      (s.noUsage ? `　⚠️ 其中 ${s.noUsage} 次上游未返回 token 数` : ''),
    /**
     * 缓存命中率要单独一行。
     * 汉化是长会话、大前缀的负载，命中率直接决定成本量级；
     * 只报 total token 等于把最重要的成本信号藏起来。
     */
    s.noCacheData === s.total
      ? '缓存：上游未返回缓存字段（无法计算命中率）'
      : `缓存：命中 ${s.cacheHitTokens} / 未命中 ${s.cacheMissTokens}` +
        `　→ 命中率 ${(s.cacheHitRate * 100).toFixed(1)}%` +
        (s.noCacheData ? `　（${s.noCacheData} 次无缓存数据）` : ''),
    `耗时：合计 ${(s.elapsedMs / 1000).toFixed(1)} 秒，平均 ${s.avgMs} ms`,
    `最近一次：${s.lastAt}`,
    '',
    '按来源：',
    ...s.bySource.map((x) => `  ${x.source}：${x.calls} 次 / ${x.tokens} token` +
      (x.failed ? `（失败 ${x.failed}）` : '')),
    '',
    '按模型：',
    ...s.byModel.map((x) => `  ${x.model}：${x.calls} 次 / ${x.tokens} token` +
      (x.failed ? `（失败 ${x.failed}）` : '')),
  ]
  return lines.join('\n')
}
