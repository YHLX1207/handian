/**
 * prep —— 单文件上下文包：动某个译文文件之前，一次拿全它需要的上下文。
 *
 * 为什么需要它
 * -----------
 * 翻译一个文件要同时知道：它是哪个模组的、这个模组有什么已知坑、
 * 有哪些硬规则、英文在原版语料里怎么译过、我们以前怎么译的。
 * 这些散在四个地方，逐个查既慢又容易漏。
 *
 * 修掉的四个旧缺陷（旧 `query.py context`）
 * ----------------------------------------
 * 1. **排除自指**：旧版把「本文件自己的译文」当成可复用先例——
 *    那是自己确认自己，等于没查。
 * 2. **并入模组档案的关键术语**：旧版术语段是空的（模组档案里有术语却没读）。
 * 3. **规则压缩**：旧版把 260 行规则全文塞进去，占满上下文；这里只取硬规则。
 * 4. **补原版实证**：旧版没有「这个英文在原版里怎么译」这一段。
 */
import fs from 'node:fs'
import path from 'node:path'
                                       
import { projectRoot } from './paths.js'
import { listResultFiles, loadVanilla, loadTerms, walkEntries,            } from './scan.js'

                           
         
                
                
                  
                   
   
                
                                                       
                   
               
                
                                            
                  
                                           
                     
                                          
                      
    
                 
                                            
          
                 
                                                            
   
                                          
 

/** 从路径推断模组名（成果目录里通常以模组 id 命名）。 */
function modFromPath(file        )         {
  const base = path.basename(file).replace(/\.json$/i, '')
  // 形如 `3820971639` 的纯数字是 workshop id；用档案里的映射反查更准，
  // 这里先返回 basename，后续用档案匹配补正。
  return base
}

/**
 * 读模组档案，抽出关键术语与已知坑。
 *
 * **可能匹配到多个档案**：同一 workshop id 常对应「主包 + 扩展包」
 * （实测 `3820971639` 同时命中 `XannyArmsCore` 与 `XannyArmsGunPack`）。
 * Python 版会合并两者的术语与坑，这里保持一致——只取一个会漏掉一半上下文。
 *
 * 匹配顺序：文件名相等 → 标题行含 id。
 *
 * 不再扫描正文：档案正文里只是**举例提到**别的 workshop id 时，不能
 * 因此把整个档案错配给那个模组。2026-12-22 实测：`3782393792`
 * （The MRE Chronicles）被错配到 Adaptive Wear System 档案——后者只是
 * 在「已知坑」里拿 3782393792 当完整性一词的反例。现在只认文件名与
 * 标题行，避免这类正文误命中。
 */
function readProfiles(p       , modName        )                       {
  const dir = path.join(p.kbRoot, '40_模组档案')
  if (!fs.existsSync(dir)) return []
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_') && f !== '模组清单.md')

  const byName           = []
  const byTitle           = []
  for (const f of files) {
    const full = path.join(dir, f)
    const text = fs.readFileSync(full, 'utf8')
    // 2026-10-30：草稿档案（status: draft）不是权威上下文，**不进 prep**。
    // 起因：48 篇历史初稿曾被当档案注入，且草稿里的「NPC Crew=NPC班组」与已批准知识冲突。
    // 草稿只有转正（status: approved）后才参与上下文；未核对的内容不该影响翻译。
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
    if (fm && /^\s*status:\s*draft\s*$/m.test(fm[1] )) continue
    if (f.replace(/\.md$/i, '') === modName) { byName.push(f); continue }
    if (!text.includes(modName)) continue
    const firstLine = text.split('\n').find((l) => l.trim().startsWith('#')) ?? ''
    if (firstLine.includes(modName)) byTitle.push(f)
  }
  // 只认文件名与标题行；正文偶然提到 mod 名不能作为档案归属依据
  const picked = byName.length ? byName : byTitle

  return picked.map((f) => {
    const text = fs.readFileSync(path.join(dir, f), 'utf8')
    const terms                                    = []
    const pits           = []

    // 只从「关键术语」小节里取，避免把正文里的 `a=b` 误当术语
    const termSection = (text.split(/^##\s*关键术语.*$/m)[1] ?? '').split(/^##\s/m)[0] ?? ''
    for (const line of termSection.split('\n')) {
      // 形如 `- Volatile=夜魔｜**沿用…**`：`=` 之后取到 `｜`/`|` 之前
      const m = /^\s*[-*]\s*`?([A-Za-z][A-Za-z0-9 .'\-/&]*?)`?\s*[=＝]\s*(.+)$/.exec(line)
      if (!m) continue
      const en = m[1] .trim()
      let zh = m[2] .trim()
      zh = zh.split(/[｜|]/)[0] .trim()
      zh = zh.replace(/^\*\*|\*\*$/g, '').replace(/`/g, '').trim()
      if (en && zh && zh.length <= 40) terms.push({ en, zh })
    }

    // 已知坑：`## 已知坑` 之后的小节标题与列表项
    const pitSection = (text.split(/^##\s*已知坑.*$/m)[1] ?? '').split(/^##\s(?!#)/m)[0] ?? ''
    for (const line of pitSection.split('\n')) {
      const h = /^###\s+(.{4,})/.exec(line)
      if (h) { pits.push(h[1] .trim()); continue }
      const li = /^\s*(?:[-*]|\d+\.)\s+(.{6,})/.exec(line)
      if (li) pits.push(li[1] .trim())
    }

    // 2026-10-29：初稿档案的术语是**表格**，核心设定/待确认是独立小节。
    // 之前只认 `- en=zh` 行和「已知坑」，于是起草稿写进档案后在 prep 里是**空的**。
    const context           = []
    const unknowns           = []
    const ctxSection = (text.split(/^##\s*核心设定.*$/m)[1] ?? '').split(/^##\s/m)[0] ?? ''
    for (const line of ctxSection.split('\n')) {
      const li = /^\s*(?:[-*]|\d+\.)\s+(.{8,})/.exec(line)
      if (li) context.push(li[1] .trim())
    }
    const unkSection = (text.split(/^##\s*待确认.*$/m)[1] ?? '').split(/^##\s/m)[0] ?? ''
    for (const line of unkSection.split('\n')) {
      const li = /^\s*(?:[-*]|\d+\.)\s+(.{6,})/.exec(line)
      if (li) unknowns.push(li[1] .trim())
    }
    // 表格行：| `key` | 英文 | 建议译法 |
    for (const line of termSection.split('\n')) {
      const m = /^\|\s*`([^`]+)`\s*\|\s*(.*?)\s*\|\s*(.*?)\s*\|\s*$/.exec(line)
      if (!m) continue
      const en = m[2] .trim()
      const zh = m[3] .trim()
      // 2026-10-29：起草稿里会混进整句 tooltip，那不是「术语」——按长度挡掉
      if (en && zh && en.length <= 60 && zh.length <= 40) terms.push({ en, zh })
    }

    return {
      mod: f.replace(/\.md$/i, ''),
      path: path.join(dir, f),
      terms: terms.slice(0, 20),
      // 2026-10-28：8 条只覆盖档案前半（RealVehicleInteriors 17 条坑被截到第 8 条），提到 12
      pits: pits.slice(0, 12),
      context: context.slice(0, 12),
      unknowns: unknowns.slice(0, 8),
    }
  })
}

/** 硬规则：只取规范里带「必须/不要/禁止/一律」的条目，压缩到 30 行内。 */
function readRules(p       )           {
  const f = path.join(p.kbRoot, '10_规范', '统一汉化翻译规范.md')
  if (!fs.existsSync(f)) return []
  const out           = []
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!/(必须|不要|禁止|一律|不得|应译|不留空格)/.test(line)) continue
    const t = line.replace(/^\s*[-*]?\s*/, '').trim()
    if (t.length < 6 || t.length > 160) continue
    out.push(t)
    if (out.length >= 30) break
  }
  return out
}

/** 读某文件自己的译文（用于排除自指）。 */
function ownPairs(file        )                                    {
  const out                                    = []
  try {
    const obj = JSON.parse(fs.readFileSync(file, 'utf8'))           
    const walk = (o         )       => {
      if (!o || typeof o !== 'object') return
      const rec = o                           
      if (typeof rec.OriginalText === 'string') {
        const zh = rec['Translated_zh-CN']
        if (typeof zh === 'string') out.push({ en: rec.OriginalText, zh })
        return
      }
      for (const v of Object.values(rec)) if (v && typeof v === 'object') walk(v)
    }
    walk(obj)
  } catch { /* 文件读不了就返回空 */ }
  return out
}

/**
 * 解析 prep 目标文件。
 *
 * 支持三种写法：
 *   ① 绝对路径；
 *   ② 相对项目根的路径（`待审查/新译/xxx.json`）；
 *   ③ **裸文件名**（`xxx.json`）—— 在待处理/待审查/待上传/已上传 各阶段中查找。
 *     同一个文件可能同时存在于多个阶段（历史归档），按管线阶段从新到旧取第一个：
 *     `待处理/新译 > 待处理/回流 > 待审查 > 待上传 > 已上传`。
 *
 * 为什么需要裸文件名：用户和 agent 经常只记得 workshop id，不想拼阶段目录；
 * 早先会拼成 `项目根/xxxx.json` 然后报「不存在」，体验很差。
 */
export function resolvePrepFile(p       , file        )         {
  if (path.isAbsolute(file)) return file
  const direct = path.join(projectRoot(p), file)
  if (fs.existsSync(direct)) return direct
  const name = path.basename(file)
  if (name !== file.replace(/[\\/]/g, '')) return direct // 确实给了相对子路径，不猜
  const stages = ['待处理/新译', '待处理/回流', '待审查', '待上传', '已上传']
  for (const stage of stages) {
    const dir = path.join(projectRoot(p), stage)
    if (!fs.existsSync(dir)) continue
    const hits           = []
    const walk = (d        )       => {
      for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
        const full = path.join(d, ent.name)
        if (ent.isDirectory()) walk(full)
        else if (ent.name === name) hits.push(full)
      }
    }
    walk(dir)
    if (hits.length) return hits[0] 
  }
  return direct
}

/** 生成上下文包。 */
export function buildPrep(p       , file        , opts                         = {})           {
  const abs = resolvePrepFile(p, file)
  const name = path.basename(abs)
  const folder = path.basename(path.dirname(abs))
  const own = ownPairs(abs)
  const mods = [modFromPath(abs)]
  const profiles = readProfiles(p, mods[0] )

  /**
   * 原版实证：列出**原版语料里查不到**的英文（这些只能靠档案与规则判断）。
   *
   * ⚠️ 2026-10-31 修：这段早先**永远是空的** —— 循环里只有 `continue` 与 `break`，
   * 一次 `push` 都没有（注释写着「只用是否出现过做提示」，但连提示都没产出）。
   * 实测 89 个成果文件的 `vanilla` 全为 0，而 `renderPrep()` 里那段
   * 「原版语料里查不到的英文」标题因此从来没出现过。
   *
   * 现在真的产出：去重后最多 10 条，只列**原版里没有的**（那才是需要判断的）；
   * 具体译名仍交给 `hd_look`，这里不重复造一份 en→zh 映射。
   */
  const vanillaSet = loadVanilla(p)
  const vanilla                                    = []
  const seen = new Set        ()
  for (const e of own) {
    if (vanilla.length >= 10) break
    const en = (e.en ?? '').trim()
    if (!en || seen.has(en)) continue
    seen.add(en)
    if (vanillaSet.has(en)) continue // 原版有 → 交给 look，不占篇幅
    vanilla.push({ en, zh: '' })
  }

  // 术语：术语库 + 模组档案
  const termMap = loadTerms(p)
  const terms                                    = []
  for (const e of own) {
    const declared = termMap.get(e.en.trim().toLowerCase())
    if (declared) for (const zh of declared) {
      if (!terms.some((x) => x.en === e.en && x.zh === zh)) terms.push({ en: e.en, zh })
    }
    if (terms.length >= 20) break
  }
  if (profiles.length) {
    for (const prof of profiles) {
      for (const t of prof.terms) {
        if (!terms.some((x) => x.en === t.en && x.zh === t.zh)) terms.push(t)
      }
    }
  }

  /**
   * 可复用：**其它**成果文件里同一个英文的既有译法（默认排除本文件自指）。
   *
   * ⚠️ 2026-10-31 修：这段早先只在 `keepSelf === true` 时才有值，
   * 而**没有任何调用方传它** → 恒为 0 条。于是 `hd_prep` 的工具描述
   * （「以及可复用的既有译法（已排除本文件自指）」）在说一件没发生的事，
   * `renderPrep()` 的「可复用」段落也从来没出现过。
   *
   * 现在默认就去找：扫其它成果文件，取与本文件**不同的**译法来源，最多 8 条。
   * `keepSelf: true` 时把本文件自己的也算进来（默认 false = 排除自指）。
   */
  const reuseSamples                                                  = []
  {
    /**
     * 取**本文件里出现的全部英文**做匹配集合（不只前 40 条）。
     *
     * 早先这里为了「限量」只取前 40 个 —— 而成果文件里排在前面的往往是
     * 一整个系列的书名/物品名（实测 `2851584592.json` 前 40 条全是
     * `That Time I Got Reincarnated as a Slime Vol.N`），于是一个都匹配不上，
     * `reuse` 仍然是 0。Set 查几千个 key 是常数级开销，没必要省。
     */
    const want = new Set        ()
    for (const e of own) {
      const en = (e.en ?? '').trim()
      if (en) want.add(en)
    }
    const have = new Set        ()
    // 只扫前若干个文件：凑够 8 条就停，避免每次 prep 都解析全部 89 个成果文件
    const files = listResultFiles(p).slice(0, 24)
    for (const f of files) {
      if (reuseSamples.length >= 8) break
      if (!opts.keepSelf && path.resolve(f.file) === path.resolve(abs)) continue
      let obj         
      try { obj = JSON.parse(fs.readFileSync(f.file, 'utf8')) } catch { continue }
      const rows          = []
      walkEntries(obj, rows, path.basename(f.file))
      for (const r of rows) {
        if (reuseSamples.length >= 8) break
        const en = (r.en ?? '').trim()
        const zh = (r.zh ?? '').trim()
        if (!en || !zh || !want.has(en) || have.has(en)) continue
        have.add(en)
        reuseSamples.push({ en, zh, from: path.basename(f.file) })
      }
    }
    if (opts.keepSelf) {
      for (const e of own.slice(0, 5)) {
        const en = (e.en ?? '').trim()
        if (!en || have.has(en)) continue
        have.add(en)
        reuseSamples.push({ en, zh: e.zh, from: name })
      }
    }
  }

  return {
    file: { name, path: abs, folder, entries: own.length },
    mods,
    profiles,
    rules: readRules(p),
    vanilla,
    reuse: { count: reuseSamples.length, samples: reuseSamples },
    terms: terms.slice(0, 20),
  }
}

/** 渲染成可读文本（CLI / 工具输出用）。 */
export function renderPrep(pack          )         {
  const L           = []
  L.push(`# 上下文包：${pack.file.name}`)
  L.push('')
  L.push(`目录 ${pack.file.folder}　条目 ${pack.file.entries}　模组 ${pack.mods.join(', ') || '（未识别）'}`)
  L.push('')
  for (const prof of pack.profiles) {
    L.push(`## 模组档案（${path.basename(prof.path)}）`)
    if (prof.context.length) {
      L.push('核心设定：')
      for (const x of prof.context) L.push(`  - ${x}`)
    }
    if (prof.terms.length) {
      L.push('关键术语：')
      for (const t of prof.terms) L.push(`  ${t.en} = ${t.zh}`)
    }
    if (prof.pits.length) {
      L.push('已知坑：')
      for (const x of prof.pits) L.push(`  - ${x}`)
    }
    if (prof.unknowns.length) {
      L.push('待确认（档案自述不确定，翻译时留意）：')
      for (const x of prof.unknowns) L.push(`  ? ${x}`)
    }
    L.push('')
  }
  if (pack.rules.length) {
    L.push('## 硬规则（压缩）')
    for (const r of pack.rules) L.push(`  - ${r}`)
    L.push('')
  }
  if (pack.terms.length) {
    L.push('## 术语库命中')
    for (const t of pack.terms) L.push(`  ${t.en} = ${t.zh}`)
    L.push('')
  }
  if (pack.vanilla.length) {
    L.push('## 原版语料里查不到的英文（这些要靠档案与规则判断）')
    for (const v of pack.vanilla) L.push(`  - ${v.en}`)
    L.push('')
  }
  if (pack.reuse.count) {
    L.push(`## 可复用（${pack.reuse.count} 条，已排除本文件自指）`)
    for (const s of pack.reuse.samples) L.push(`  ${s.en} = ${s.zh}　← ${s.from}`)
    L.push('')
  }
  L.push(`（共 ${L.join('').length} 字符）`)
  return L.join('\n')
}
