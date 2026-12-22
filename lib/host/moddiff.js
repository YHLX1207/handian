/**
 * moddiff —— 模组版本升级的**纯事实**对比。
 *
 * 不调用任何模型：只算「同名 key 的英文原文有没有变、哪些 key 新增/删除」。
 * 判断旧译文是否仍适用交给当前会话 agent 或人。
 */
import fs from 'node:fs'
import { FIELD_EN, FIELD_ZH } from './modscan.js'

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
