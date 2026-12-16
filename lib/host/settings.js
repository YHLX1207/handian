/**
 * 设置：集中定义、集中读写。
 *
 * 为什么需要这个模块
 * ----------------
 * `db.ts` 里早就有 `getSetting` / `setSetting` / `allSettings`，
 * 但**从来没有人调用** —— 那些设置项形同虚设：改了不生效、也读不到。
 * 这个模块把「有哪些设置」集中声明在一处，并提供读/写/校验，
 * 让上层（工具、路由、审核流、注入）从同一份来源取值。
 *
 * 与 KnowHub 的差异
 * ----------------
 * 它的设置键名带命名空间前缀（`knowhub.autoApprove`），因为它的存储是共享的
 * 全局库，需要防冲突。汉典的库就是本项目自己的，用短名即可读性更好，
 * 但保留 `hd.` 前缀以便将来多库共享同一张 settings 表时区分来源。
 */
import { allSettings, getSetting, setSetting, tx,         } from './db/db.js'

/** 设置项的类型与默认值。**改这里就是改「有哪些设置」**。 */
export const SCHEMA                  
                                       
             
              
              
              
   = {
  // ── 审核 ──
  autoApprove: {
    type: 'bool', def: 'false',
    desc: '自动批准：仅对「update + 基线未变 + 差异不超阈值」的候选生效',
  },
  autoApproveMaxDiffLines: {
    type: 'int', def: '10', min: 1, max: 200,
    desc: '自动批准允许的最大差异行数',
  },
  autoApproveKinds: {
    type: 'list', def: 'convention,issue',
    desc: '允许自动批准的知识类型（逗号分隔）',
  },
  bulkApproveLimit: {
    type: 'int', def: '50', min: 1, max: 500,
    desc: '一次批量审批的条数上限',
  },
  reviewerName: { type: 'str', def: '', desc: '审核日志里记录的操作者名' },

  // ── 注入 ──
  injectEnabled: { type: 'bool', def: 'true', desc: '是否向 agent 系统提示注入知识摘要' },
  injectMaxChars: {
    type: 'int', def: '900', min: 200, max: 4000,
    desc: '注入摘要的字符上限',
  },
  injectMaxTitles: {
    type: 'int', def: '6', min: 1, max: 20,
    desc: '注入摘要里列几个标题',
  },

  // ── 体检 / 回流 / 增量 ──
  learnMinCount: {
    type: 'int', def: '3', min: 2, max: 50,
    desc: '术语回流的最低出现次数',
  },
  incrementalMaxNew: {
    type: 'int', def: '20', min: 1, max: 200,
    desc: '一次增量最多新建几条候选',
  },
  scanDetailLimit: {
    type: 'int', def: '15', min: 1, max: 100,
    desc: '体检报告每项发现列几条明细',
  },

  // ── 导入导出 ──
  importMaxDocs: { type: 'int', def: '200', min: 1, max: 5000, desc: '一次导入的篇数上限' },
  importMaxBytes: {
    type: 'int', def: String(2 * 1024 * 1024), min: 1024, max: 100 * 1024 * 1024,
    desc: '一次导入的字节上限',
  },

  // ── 提炼 ──
  distillEnabled: { type: 'bool', def: 'false', desc: '自动提炼（默认关闭）' },
  distillBaseURL: {
    type: 'str', def: 'https://token.sensenova.cn/v1',
    desc: '提炼用的 OpenAI 兼容端点',
  },
  distillModel: { type: 'str', def: 'deepseek-flash', desc: '首选模型' },
  distillApiKeyEnv: {
    type: 'str', def: 'KNOWHUB_SENSENOVA_API_KEY',
    desc: '从哪个环境变量或凭据库取密钥',
  },
  distillMinChars: {
    type: 'int', def: '200', min: 50, max: 20000,
    desc: '低于此长度的文本不提炼',
  },
  distillMaxItems: { type: 'int', def: '5', min: 1, max: 20, desc: '一次最多提炼几条' },
}

/** 设置项名列表。 */
export function keys()           {
  return Object.keys(SCHEMA)
}

/** 默认值映射（供 `allSettings` 合并）。 */
export function defaults()                         {
  const out                         = {}
  for (const [k, v] of Object.entries(SCHEMA)) out[k] = v.def
  return out
}

/**
 * 读全部设置（默认值 + 库里的覆盖）。
 *
 * **类型安全**：bool 转 boolean、int 转 number、list 转数组 ——
 * 调用方不必自己 parse，也就不会因为忘了 parse 而出现
 * 「'false' 是真值」这类 bug。
 */
export function read(db    )   
                      
                                 
                            
                          
                      
                        
                        
                         
                       
                           
                         
                       
                        
                         
                        
                      
                          
                         
                         
  {
  const raw = allSettings(db, defaults())
  const bool = (k        )          => String(raw[k]).toLowerCase() === 'true'
  const int = (k        )         => {
    const n = Number(raw[k])
    const meta = SCHEMA[k]
    if (!Number.isFinite(n)) return Number(meta?.def ?? 0)
    let v = Math.trunc(n)
    if (meta?.min !== undefined) v = Math.max(meta.min, v)
    if (meta?.max !== undefined) v = Math.min(meta.max, v)
    return v
  }
  const list = (k        )           =>
    String(raw[k] ?? '').split(',').map((x) => x.trim()).filter(Boolean)
  const str = (k        )         => String(raw[k] ?? '')

  return {
    autoApprove: bool('autoApprove'),
    autoApproveMaxDiffLines: int('autoApproveMaxDiffLines'),
    autoApproveKinds: list('autoApproveKinds'),
    bulkApproveLimit: int('bulkApproveLimit'),
    reviewerName: str('reviewerName'),
    injectEnabled: bool('injectEnabled'),
    injectMaxChars: int('injectMaxChars'),
    injectMaxTitles: int('injectMaxTitles'),
    learnMinCount: int('learnMinCount'),
    incrementalMaxNew: int('incrementalMaxNew'),
    scanDetailLimit: int('scanDetailLimit'),
    importMaxDocs: int('importMaxDocs'),
    importMaxBytes: int('importMaxBytes'),
    distillEnabled: bool('distillEnabled'),
    distillBaseURL: str('distillBaseURL'),
    distillModel: str('distillModel'),
    distillApiKeyEnv: str('distillApiKeyEnv'),
    distillMinChars: int('distillMinChars'),
    distillMaxItems: int('distillMaxItems'),
  }
}

/** 读单个原始值（诊断用）。 */
export function raw(db    , key        )         {
  return getSetting(db, key, SCHEMA[key]?.def ?? '')
}

export class SettingsError extends Error {
  code = 'SETTINGS_INVALID'
}

/**
 * 写设置（可批量）。**校验类型与范围**，不合格就整批拒绝。
 *
 * 为什么整批拒绝而不是「跳过坏的写好的」：
 * 设置项之间有时是配套的（比如 autoApprove 与其阈值），
 * 写一半会让状态含义不明。宁可让用户改对再一次写完。
 */
export function write(db    , patch                         )                         {
  const clean                          = []
  for (const [k, v] of Object.entries(patch)) {
    const meta = SCHEMA[k]
    if (!meta) throw new SettingsError(`未知设置项：${k}（可用：${keys().join(', ')}）`)
    let s        
    if (meta.type === 'bool') {
      if (typeof v === 'boolean') s = String(v)
      else if (typeof v === 'string') s = String(v.toLowerCase() === 'true')
      else throw new SettingsError(`${k} 需要布尔值`)
    } else if (meta.type === 'int') {
      const n = Number(v)
      if (!Number.isFinite(n)) throw new SettingsError(`${k} 需要整数，收到 ${String(v)}`)
      const i = Math.trunc(n)
      if (meta.min !== undefined && i < meta.min) {
        throw new SettingsError(`${k} 最小 ${meta.min}，收到 ${i}`)
      }
      if (meta.max !== undefined && i > meta.max) {
        throw new SettingsError(`${k} 最大 ${meta.max}，收到 ${i}`)
      }
      s = String(i)
    } else if (meta.type === 'list') {
      s = Array.isArray(v) ? v.map(String).join(',') : String(v)
    } else {
      s = String(v)
    }
    clean.push([k, s])
  }
  tx(db, () => {
    for (const [k, s] of clean) setSetting(db, k, s)
  })
  return Object.fromEntries(clean)
}

/** 全部设置及其元数据（面板渲染用）。 */
export function describe(db    )         
             
               
                   
             
              
              
              
              
                  
   {
  const rawAll = allSettings(db, defaults())
  return keys().map((k) => {
    const meta = SCHEMA[k] 
    const value = raw(db, k)
    return {
      key: k, value, effective: rawAll[k] , def: meta.def,
      type: meta.type, desc: meta.desc,
      ...(meta.min !== undefined ? { min: meta.min } : {}),
      ...(meta.max !== undefined ? { max: meta.max } : {}),
      changed: value !== meta.def,
    }
  })
}

/** 重置为默认（全量或指定项）。 */
export function reset(db    , only           = [])         {
  const targets = only.length ? only : keys()
  let n = 0
  tx(db, () => {
    for (const k of targets) {
      if (!SCHEMA[k]) continue
      setSetting(db, k, SCHEMA[k] .def)
      n++
    }
  })
  return n
}
