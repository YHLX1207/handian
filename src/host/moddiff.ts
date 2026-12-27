/**
 * moddiff —— 模组版本升级的**纯事实**对比。
 *
 * 不调用任何模型：只算「同名 key 的英文原文有没有变、哪些 key 新增/删除」。
 * 判断旧译文是否仍适用交给当前会话 agent 或人。
 */
import fs from 'node:fs'
import { FIELD_EN, FIELD_ZH } from './modscan.ts'

// ------------------------------------------------------------------ 升级复核

/** 一个 key 的「英文变了」记录。 */
export interface ChangedKey {
  key: string
  domain: string
  oldEn: string
  newEn: string
  oldZh: string
}

/**
 * 对比同一模组的两个版本，找出**同名 key 英文变了**的条目。
 *
 * 这是纯确定性的（不需要模型）—— 先把「哪些 key 的英文变了」算出来，
 * 再让模型判断「旧译文是否还适用」。分开做的理由：
 *   ① 判断「变没变」是事实，不该交给模型
 *   ② 变了不等于译错（可能只是标点/大小写微调）
 */
/** 新增 key（新版本里有、旧版本没有）。`en` / `zh` 取新版本的原文与当前译文。 */
export interface AddedKey { key: string; domain: string; en: string; zh: string }
/** 删除 key（旧版本里有、新版本没有）。`en` / `zh` 取旧版本的原文与旧译文。 */
export interface RemovedKey { key: string; domain: string; en: string; zh: string }

export function diffVersions(oldFile: string, newFile: string): {
  changed: ChangedKey[]
  added: AddedKey[]
  removed: RemovedKey[]
  unchanged: number
  unchangedKeys: string[]
} {
  const index = (file: string): Map<string, { domain: string; en: string; zh: string }> => {
    const out = new Map<string, { domain: string; en: string; zh: string }>()
    let data: unknown
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return out }
    if (!data || typeof data !== 'object') return out
    for (const modVal of Object.values(data as Record<string, unknown>)) {
      if (!modVal || typeof modVal !== 'object') continue
      for (const [domainName, domVal] of Object.entries(modVal as Record<string, unknown>)) {
        if (!domVal || typeof domVal !== 'object') continue
        for (const [key, leaf] of Object.entries(domVal as Record<string, unknown>)) {
          const o = (leaf ?? {}) as Record<string, unknown>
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
  const changed: ChangedKey[] = []
  let unchanged = 0
  const unchangedKeys: string[] = []
  for (const [key, nv] of newIdx.entries()) {
    const ov = oldIdx.get(key)
    if (!ov) continue
    if (ov.en === nv.en) { unchanged++; unchangedKeys.push(key); continue }
    changed.push({ key, domain: nv.domain, oldEn: ov.en, newEn: nv.en, oldZh: nv.zh })
  }
  const added: AddedKey[] = []
  for (const [key, nv] of newIdx.entries()) {
    if (oldIdx.has(key)) continue
    added.push({ key, domain: nv.domain, en: nv.en, zh: nv.zh })
  }
  const removed: RemovedKey[] = []
  for (const [key, ov] of oldIdx.entries()) {
    if (newIdx.has(key)) continue
    removed.push({ key, domain: ov.domain, en: ov.en, zh: ov.zh })
  }
  return { changed, added, removed, unchanged, unchangedKeys }
}
