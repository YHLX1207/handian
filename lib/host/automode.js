/**
 * automode —— 自动汉化流水线主编排。
 *
 * 这是「几乎全自动」的那一层。它把前面几个模块串成一条**有状态、可回滚**的链：
 *
 *   接单 → TM 复用 → 术语/档案取上下文 → LLM 起草 → 不变量门禁
 *        → 补丁裁决 → 应用(内存) → check.py 复检 → 单调改进 → 落盘 → 护照
 *
 * 三条不可协商的原则
 * ----------------
 * 1. **只写 `待审查`**。`已上传` 永不自动改，`待上传` 需显式 opt-in。
 *    这不是能力限制，是责任边界：发布要人点。
 * 2. **老爷复检**。落盘前必须跑 `check.py`（Python 工具链是上传门禁，
 *    TS 侧不能自己另立一套标准）。跑不动就**不写**，不降级为「跳过检查」。
 * 3. **失败要留痕**。每一条被拦的译文都带原因写进护照，不静默吞掉。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
                                       
import { projectRoot } from './paths.js'
import { walkEntries } from './scan.js'
import { checkInvariants, renderInvariants, summarize,                      } from './invariants.js'
import { checkStyle, renderStyle, summarizeStyle,                  } from './stylist.js'
import {
  vetPatches, applyPatches, renderPatches,
                        
} from './patch.js'
import {
  chunk, mergeBatches, translateBatch,
                                                   
} from './translator.js'

/** 一句「别做」的清单——写进护照，用户一眼知道自动流程动了什么、没动什么。 */
export const SAFETY = [
  '只读原文，不改 OriginalText',
  '只写 待审查，不动 待上传 / 已上传',
  '任何改动都不超过 key 级（不做文件级重排）',
  'check.py 跑不过就整批不写',
  '模型只产数据，不直接写文件',
]

/** 运行参数。 */
                           
                         
              
                                           
                  
                                          
                  
                               
                      
                                      
                  
                                           
                    
 

/** 单条在流水线里的去向。 */
                         
                                  
                           
                                    
                            
                                   
                    // 模型没给出这一条

                             
             
            
            
               
                          
                
               
 

/** 护照（产物之一，人读）。 */
                           
              
            
                 
                   
               
                
               
                 
                                          
                                          
          
                        
                            
                       
                          
                          
                       
                           
                     
   
                    
                                 
                         
                     
                  
                     
                 
                     
                         
                  
 

/** 结果包。 */
                             
             
                    
                                
                       
                 
              
                
 

/** 读文件为对象。 */
function readDoc(file        )          {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  return JSON.parse(raw)
}

/** 一条从文件里读出的条目（含空译文）。 */
                                 
                                  
                               
                    
               
 

/**
 * 遍历文件**所有**条目，包括译文为空的。
 *
 * ⚠️ 不能用 `scan.ts` 的 `walkEntries`（2026-12-09 实测踩到）：
 *   ① 它**只收非空译文**（`if (zh.trim())`），于是空译条目整条消失——
 *      对本模块正好相反，我们要处理的恰恰是空的那批。实测 40 条只返回 29。
 *   ② 它的 `key` 是**拼接路径**（`Theodore.Sandbox.Sandbox_Theodore`），
 *      不是 JSON 里的真实 key（`Sandbox_Theodore`），拿它当补丁定位必然对不上。
 * 那两处是既有契约（20+ 处调用依赖），**不改它**，这里独立实现。
 */
function readFileUnits(doc         )             {
  const out             = []
  const rec = (node         , group        , depth        , parentKey        )       => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return
    const o = node                           
    if (typeof o['OriginalText'] === 'string') {
      const zh = o['Translated_zh-CN']
      out.push({
        key: parentKey,
        en: o['OriginalText']          ,
        zh: typeof zh === 'string' ? zh : '',
        node: o,
        group,
      })
      return
    }
    for (const [k, v] of Object.entries(o)) {
      // depth 0 = 模组名；depth 1 = 界面域（Sandbox / ItemName …）
      rec(v, depth === 1 ? k : group, depth + 1, k)
    }
  }
  rec(doc, '', 0, '')
  return out
}

/**
 * 翻译记忆：从**本项目其它文件**里找原文完全相同的既有译法。
 *
 * 只做精确匹配（不做近似）——与 `_reuse.py` 的既定判据一致：
 * 近似匹配会把不同语境的东西硬套过来，比不译更糟。
 *
 * ⚠️ **管线阶段决定可信度**（2026-12-09 实测踩到的真实事故）：
 * 早先按目录顺序遍历、先到先得，于是 `待审查` 里**修好的**译文
 * 被别处（含待汉化里未修的旧译文）覆盖了 —— 同一批数据里
 * `T 菜单` 已被修正成 `T菜单`，却又被 TM 灌回 `T 菜单`，
 * 结果 check.py 从 0 error 退回 3 error。
 *
 * 所以：**越靠后的阶段越可信**，`已上传` > `待上传` > `待审查`。
 * 这是「已发布且经过人工校对」的流程事实，不是猜测。
 * 同阶段内仍先到先得（保持确定性，便于复现）。
 */
export const TM_STAGE_PRIORITY = ['已上传', '待上传', '待审查']         

/** 递归列出某个阶段目录下的全部 JSON（`待审查/新译`、`待审查/回流`）。 */
function stageJsonFiles(dir        )           {
  const out           = []
  const walk = (d        )       => {
    for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, ent.name)
      if (ent.isDirectory()) walk(full)
      else if (ent.name.endsWith('.json')) out.push(full)
    }
  }
  walk(dir)
  return out
}

export function buildTm(p       , excludeFile        )                      {
  const tm = new Map                ()
  const root = projectRoot(p)
  for (const d of TM_STAGE_PRIORITY) {
    const dir = path.join(root, d)
    if (!fs.existsSync(dir)) continue
    for (const full of stageJsonFiles(dir)) {
      const f = path.basename(full)
      if (path.resolve(full) === path.resolve(excludeFile)) continue
      try {
        const doc = readDoc(full)
        const es                                                 = []
        walkEntries(doc, es, f)
        for (const e of es) {
          const en = e.en.trim()
          const zh = (e.zh ?? '').trim()
          if (!en || !zh) continue
          // 高优先级阶段先写，后续阶段不覆盖（Map 已有则跳过）
          if (!tm.has(en)) tm.set(en, zh)
        }
      } catch {
        // 单个文件坏了不该毁掉整个 TM 构建
      }
    }
  }
  return tm
}

/**
 * 输入文件属于哪条车道，产出就落到对应的 `待审查/<车道>`。
 *
 * 兼容旧路径 `待汉化/`、`待校正/`；`待审查/` 自身也按子目录判断，
 * 其它路径默认落到 `待审查/新译`。
 */
export function inferTargetDir(file        )         {
  const s = String(file).replace(/\\/g, '/')
  if (/(^|\/)待处理\/回流\//.test(s) || /(^|\/)待校正\//.test(s) || /(^|\/)待审查\/回流\//.test(s)) {
    return '待审查/回流'
  }
  return '待审查/新译'
}

/**
 * 定位 `check.py`。
 *
 * ⚠️ **工具链位置随部署变化**：
 *   · 当前默认：`kbRoot/90_工具`（`~/.dsh/handian/90_工具`，2026-12-16 起）
 *   · 旧布局：项目内 `知识库/90_工具` 或 `90_工具`
 * 早先只按 `projectRoot/知识库/90_工具` 找，插件数据目录布局下会找不到 →
 * check.py 静默跳过 → 「没有报错」被误当成「检查通过」。这类失败必须显式报出来。
 *
 * 探测顺序：kbRoot/90_工具 → 项目/知识库/90_工具（旧布局）→ 项目/90_工具 → 环境变量。
 */
export function findCheckScript(p       )                {
  const candidates = [
    path.join(p.kbRoot, '90_工具', 'check.py'),
    path.join(projectRoot(p), '知识库', '90_工具', 'check.py'),
    // 有些部署把工具链放在项目根旁边
    path.join(projectRoot(p), '90_工具', 'check.py'),
    ...(process.env['HD_TOOLS_DIR']
      ? [path.join(process.env['HD_TOOLS_DIR'], 'check.py')]
      : []),
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  return null
}

/**
 * 跑 `check.py` 做老爷复检。
 *
 * 为什么必须调 Python：`check.py` 是上传门禁，TS 侧另写一套必然漂移
 * （项目里 `parity.mjs` 的教训：两套实现会分不清「代码漂」和「数据变了」）。
 *
 * 找不到 python 或脚本时报 `null`，**调用方必须把 null 当失败**。
 */
export function runCheck(
  p       ,
  file        ,
)                                         {
  const script = findCheckScript(p)
  if (!script) {
    return {
      ok: null,
      detail: '找不到 check.py（试过 kbRoot/90_工具、项目/知识库/90_工具、项目/90_工具、$HD_TOOLS_DIR）',
    }
  }
  const candidates = ['python', 'python3', 'py']
  for (const exe of candidates) {
    try {
      const out = execFileSync(exe, [script, file, '--json'], {
        cwd: path.dirname(script),
        timeout: 60_000,
        encoding: 'utf8',
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      })
      const data = JSON.parse(out)                                                         
      const errs = Number(data.summary?.error ?? 0)
      return {
        ok: errs === 0,
        detail: errs === 0 ? '全部规则通过' : `check.py 报 ${errs} 个 error`,
      }
    } catch (e) {
      const err = e                                                          
      // check.py 在有 error 时 exit 1，但 stdout 仍是完整 JSON
      if (err.stdout) {
        try {
          const data = JSON.parse(String(err.stdout))                                    
          const errs = Number(data.summary?.error ?? 0)
          return {
            ok: errs === 0,
            detail: errs === 0 ? '全部规则通过' : `check.py 报 ${errs} 个 error`,
          }
        } catch { /* 落到下面 */ }
      }
      // `python` 不存在时换下一个候选
      if (/ENOENT|not found|不是内部或外部命令/i.test(String(err.message ?? ''))) continue
      return { ok: null, detail: `check.py 执行失败：${String(err.message ?? '').slice(0, 160)}` }
    }
  }
  return { ok: null, detail: '找不到可用的 python 解释器（试过 python / python3 / py）' }
}

/**
 * 粗判英文是否为专名式的模组标题（而非选项名）。
 *
 * **逐条对齐 `check.py` 的 `_title_like`** —— 这是同一判据的第二实现，
 * 一旦漂移就会「自动改了 check.py 认为不该改的条目」。项目里
 * `parity.mjs` 的教训（两套实现分不清代码漂与数据变）在这里同样适用。
 * 所以下面每条注释都标明对应 check.py 的哪一行行为。
 */
export function isTitleLike(en        )          {
  const s = en.trim()
  if (!s) return false
  // 分页标记 (1/8) / (2/8) 是沙盒分区标题，不是模组名。
  if (/\(\d+\s*\/\s*\d+\)/.test(s)) return false
  // 祈使动词开头的多为选项名（Disable / Enable / Allow ...）
  const first = s.split(/[\s:]+/)[0].toLowerCase()
  if (['disable', 'enable', 'allow', 'set', 'use', 'show', 'hide',
       'spawn', 'add', 'remove', 'toggle', 'make', 'give', 'keep',
       'max', 'min', 'start', 'stop', 'turn', 'let', 'do', 'no'].includes(first)) {
    return false
  }
  const words = s.split(/[\s:]+/).filter(Boolean)
  if (!words.length) return false
  // 单个词：整词大写或首字母大写
  if (words.length === 1) {
    const w = words[0]
    return w === w.toUpperCase() || w[0] === w[0].toUpperCase()
  }
  // 多词：首字母大写词数 ≥ 词数-1
  const caps = words.filter((w) => w[0] === w[0].toUpperCase()).length
  return caps >= Math.max(1, words.length - 1)
}

/** 全角 → 半角映射。**与 `fix.py` 的 `FW` 逐条对齐**，不要各写一套。 */
const FW_MAP                         = {
  '，': ',', '。': '.', '！': '!', '？': '?', '；': ';', '：': ':',
  '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'",
  '「': '', '」': '', '『': '', '』': '',
  // 2026-12-16：`check.py` R05 把下面这些也算全角；旧表漏了，导致
  // `——` 永远修不掉、check.py 永远报错（3807707103 实测 28 条）。
  '—': ' - ', '～': '~', '【': '[', '】': ']',
}

/** 允许保留的中文标点（`、…《》`）。 */
const ALLOWED_CJK_PUNCT = new Set(['、', '…', '《', '》'])

/** 缩写 / URL：R06 不往这些点的后面补空格。 */
const ACRO_RE = /(?:[A-Za-z]\.){2,}/g
const URL_RE = /(?:https?:\/\/|www\.)\S+|(?<![A-Za-z0-9_.-])[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-])+/g

function isAsciiAlnum(ch        )          {
  return /^[0-9A-Za-z]$/.test(ch)
}

/**
 * 这个标点是否属于「不该补空格」的引擎 token / 数字 / 标签。
 *
 * 与 `fix.py` 的 `scan_space_after`、`check.py` 的 R06 逐条对齐：
 *   · Base.Pills / trader:item:price / $1,000 —— ASCII 字符包住标点
 *   · <RGB:1,1,1> —— 富文本标签内部
 *   · (M16,AK47) —— 纯 ASCII 括号内部
 *   · 3.5 / 1,000 —— 数字内部
 */
function protectedPunct(zh        , i        , ch        )          {
  const prev = zh[i - 1] ?? ''
  const next = zh[i + 1] ?? ''
  // 富文本标签内部
  const lt = zh.lastIndexOf('<', i)
  const gt = zh.indexOf('>', i)
  if (lt !== -1 && gt !== -1 && lt < i && i < gt) return true
  // 纯 ASCII 括号内部
  const lp = zh.lastIndexOf('(', i)
  const rp = zh.indexOf(')', i)
  if (lp !== -1 && rp !== -1 && lp < i && i < rp) {
    const inner = zh.slice(lp + 1, rp)
    if (/^[\x20-\x7e]*$/.test(inner)) return true
  }
  // 纯 ASCII 方括号内部（item:value[:rate[:cap]]）
  const lsq = zh.lastIndexOf('[', i)
  const rsq = zh.indexOf(']', i)
  if (lsq !== -1 && rsq !== -1 && lsq < i && i < rsq) {
    const inner = zh.slice(lsq + 1, rsq)
    if (/^[\x20-\x7e]*$/.test(inner)) return true
  }
  // ASCII 标识符 / 数字 token 内部（Base.Pills、trader:item、$1,000）
  if (isAsciiAlnum(prev) && isAsciiAlnum(next)) return true
  // 数字内部（3.5 / 1,000 / 1-2）
  if (/\d/.test(prev) && (/\d/.test(next) || next === '-')) return true
  // 缩写 / URL 内部的点
  if (ch === '.') {
    for (const re of [ACRO_RE, URL_RE]) {
      re.lastIndex = 0
      for (const m of zh.matchAll(re)) {
        const start = m.index ?? 0
        if (i >= start && i < start + m[0].length) return true
      }
    }
  }
  return false
}

/**
 * 机械格式修正——**零语义改动的部分才在这里做**。
 *
 * 与 `fix.py` 的 `fix_one` 对齐，顺序也必须一致（先删空格再改标点，
 * 否则下标会位移）。这不是重复实现：`fix.py` 是批处理工具，
 * 这里要的是「单条可判定 + 可产补丁」的形式。
 *
 * 只做五件确定不会改坏语义的事：
 *   1. R10 汉字与英文/数字之间的空格
 *   2. R05 全角标点 → 半角
 *   3. R07 标点前的空格
 *   4. R06 半角标点后补一个空格
 *   5. R20 等号两侧不留空格
 * 另外把 `……` 收敛成 `…`（项目语料实测 512:0）。
 *
 * **不做**：术语替换、语义改写、断句调整 —— 那些需要判断。
 */
export function mechanicalFix(_en        , zh        )                {
  let t = zh
  const before = t

  // ── R10：汉字 ↔ 英文/数字 之间的空格 ──
  // 例外：`(` `)` 前后按 R06/R07 走，不在这里删
  t = t.replace(/(?<=[\u4e00-\u9fff])[ \t]+(?=[0-9A-Za-z%])/g, '')
  t = t.replace(/(?<=[0-9A-Za-z%])[ \t]+(?=[\u4e00-\u9fff])/g, '')

  // ── R05：全角 → 半角 ──
  // 中文双破折号 `——` 是一个标点单位，先收成一个 `-`，避免变成 `--`
  t = t.replace(/——/g, ' - ')
  let out = ''
  for (const ch of t) {
    out += (ch in FW_MAP && !ALLOWED_CJK_PUNCT.has(ch)) ? FW_MAP[ch] : ch
  }
  t = out

  // ── R07：标点前的空格 ──
  t = t.replace(/[ \t]+([,.;:!?])/g, '$1')

  // ── R20：等号两侧不留空格（`0 = 不会上升` → `0=不会上升`）──
  t = t.replace(/[ \t]*=[ \t]*/g, (m, offset) => {
    const lt = t.lastIndexOf('<', offset          )
    const gt = t.indexOf('>', offset          )
    return lt !== -1 && gt !== -1 && lt < (offset          ) && (offset          ) < gt ? m : '='
  })

  // ── R06：半角标点后补空格 ──
  // 只补「标点紧跟汉字/字母/数字」的情况，且避开小数、缩写、数字区间、
  // 引擎 token（Base.Pills / trader:item:price / $1,000）与富文本标签。
  t = t.replace(/([,;:!?])(?=[\u4e00-\u9fffA-Za-z0-9])/g, (m, ch, offset) =>
    protectedPunct(t, offset          , ch          ) ? m : `${ch} `)
  // 句点单独处理：`3.5`、`U.S.`、`e.g.` 后面不补
  t = t.replace(/(\.)(?=[\u4e00-\u9fffA-Za-z])/g, (m, ch, offset) =>
    protectedPunct(t, offset          , ch          ) ? m : `${ch} `)

  // ⚠️ 括号也有空格规则（R05 把全角括号转成半角之后必须补，否则产出 `基地(主楼)`）：
  //   · 左括号前补空格：`基地 (主楼)`
  //   · 右括号后补空格（若后面还有字符）：`(污染) 的`
  // 项目规范与 `fix.py` 都按这个走，`check.py` 的 R06 会拦。
  // 注意：先判断「前面不是空格也不是行首」，避免已有空格时补成两个。
  t = t.replace(/(?<=[\u4e00-\u9fffA-Za-z0-9%])(\()/g, ' $1')
  t = t.replace(/(\))(?=[\u4e00-\u9fffA-Za-z0-9%])/g, '$1 ')

  // ── 省略号收敛：…… → …（项目语料 512:0）──
  t = t.replace(/…{2,}/g, '…').replace(/\.{3,}/g, '…')

  // ── 收尾：折叠多余空格（但保留行首缩进与换行结构）──
  t = t.replace(/ {2,}/g, ' ')

  return t === before ? null : t
}

/** 解释这次机械修正改了什么（写进护照，可复核）。 */
export function explainFix(oldZh        , newZh        )         {
  const why           = []
  if (/[\u4e00-\u9fff][ \t]+[0-9A-Za-z%]|[0-9A-Za-z%][ \t]+[\u4e00-\u9fff]/.test(oldZh)) {
    why.push('R10 汉字与英文/数字间不留空格')
  }
  if (/[，。！？；：（）“”]/.test(oldZh)) why.push('R05 全角改半角')
  if (/[—～【】]/.test(oldZh)) why.push('R05 全角改半角')
  if (/[ \t]+[,.;:!?]/.test(oldZh)) why.push('R07 标点前不留空格')
  if (/[ \t]=|=[ \t]/.test(oldZh)) why.push('R20 等号两侧不留空格')
  if (/[,;:!?][\u4e00-\u9fffA-Za-z0-9]/.test(oldZh)) why.push('R06 半角标点后补空格')
  if (/…{2,}|\.{3,}/.test(oldZh)) why.push('省略号用单个 …')
  if (/ {2,}/.test(oldZh)) why.push('折叠多余空格')
  return why.length ? why.join('；') : '格式规整'
}
export function renderPassport(pass          )         {
  const L           = [
    `# 体检护照 · ${path.basename(pass.file)}`,
    '',
    `**结论：${pass.written ? '已写入' : '未写入（预演）'}**　｜　${pass.at}`,
    '',
    '| 项 | 结果 |',
    '|---|---|',
    `| 条目 / 原本为空 | ${pass.entries} / ${pass.empty} |`,
    `| 本次填入 | ${pass.filled} |`,
    `| 本次修正 | ${pass.fixed} |`,
    `| 转人工（拦截） | ${pass.blocked} |`,
    `| 不变量 | 拦截 ${pass.invariants.blocked} ｜ 告警 ${pass.invariants.warned} ｜ 干净 ${pass.invariants.clean} |`,
    `| 语感 | 有疑点 ${pass.style.flagged} / ${pass.style.total} |`,
    `| check.py | ${pass.checkOk === null ? '⚠ 未跑成' : pass.checkOk ? '通过' : '未通过'}（${pass.checkDetail}） |`,
    `| 模型调用 | ${pass.modelCalls} 次 ｜ ${pass.usage.totalTokens} token ｜ ${(pass.usage.elapsedMs / 1000).toFixed(1)}s |`,
    `| 缓存 | 命中 ${pass.usage.cacheHitTokens} / 未命中 ${pass.usage.cacheMissTokens}` +
      (pass.usage.cacheHitTokens + pass.usage.cacheMissTokens > 0
        ? `（命中率 ${(pass.usage.cacheHitTokens / (pass.usage.cacheHitTokens + pass.usage.cacheMissTokens) * 100).toFixed(1)}%）`
        : '（上游未返回缓存数据）') + ' |',
    '',
    '## 安全边界（本次运行遵守）',
    '',
    ...pass.safety.map((s) => `- ${s}`),
    '',
  ]

  if (pass.patches) {
    L.push('## 补丁', '', '```', pass.patches, '```', '')
  }
  if (pass.invariantDetail) {
    L.push('## 不变量明细', '', '```', pass.invariantDetail, '```', '')
  }
  if (pass.styleDetail) {
    L.push('## 语感明细', '', '```', pass.styleDetail, '```', '')
  }

  const blocked = pass.units.filter((u) => u.disposition === 'blocked' || u.disposition === 'llm-failed')
  if (blocked.length) {
    L.push('## 转人工', '', '| key | 原因 |', '|---|---|')
    for (const u of blocked.slice(0, 60)) {
      L.push(`| ${u.key} | ${(u.note ?? '').replace(/\|/g, '/')} |`)
    }
    L.push('')
  }

  const byDisp = new Map                ()
  for (const u of pass.units) byDisp.set(u.disposition, (byDisp.get(u.disposition) ?? 0) + 1)
  L.push('## 条目去向', '')
  for (const [k, v] of [...byDisp.entries()].sort((a, b) => b[1] - a[1])) {
    L.push(`- ${k}：${v}`)
  }
  L.push('')
  return L.join('\n')
}

/**
 * 主流程。
 *
 * 注意签名：**同步函数里不允许有 await 之外的东西**。LLM 调用是异步的，
 * 所以这里返回 Promise。但「不调 LLM」的路径（dryRun 且 useLlm=false）
 * 是纯同步计算，可以快速跑完全库。
 */
export async function runAuto(
  p       ,
  opts          ,
  llm                  ,
  deps   
                
                            
                            
                       
                      
    = {},
)                      {
  const dryRun = opts.dryRun !== false
  const requestedDir = opts.targetDir?.trim()
  const targetDir = requestedDir && requestedDir !== '待审查'
    ? requestedDir
    : inferTargetDir(opts.file)
  if (targetDir === '已上传' || targetDir.startsWith('已上传/')) {
    throw Object.assign(new Error('不允许自动写入「已上传」'), { code: 'REFUSED_UPLOADED' })
  }
  const now = deps.now ?? (() => new Date().toISOString())

  // ── 接单 ──────────────────────────────────────────────────
  const abs = path.isAbsolute(opts.file)
    ? opts.file
    : path.join(projectRoot(p), opts.file)
  if (!fs.existsSync(abs)) {
    throw Object.assign(new Error(`文件不存在：${abs}`), { code: 'NOT_FOUND' })
  }

  let doc         
  try {
    doc = readDoc(abs)
  } catch (e) {
    throw Object.assign(
      new Error(`JSON 解析失败（可能是文件损坏）：${(e         ).message.slice(0, 120)}`),
      { code: 'BAD_JSON' },
    )
  }

  const fileUnits = readFileUnits(doc)
  const units         = fileUnits.map((u) => ({ key: u.key, en: u.en, zh: u.zh }))
  const unitMap = new Map(units.map((u) => [u.key, u]))
  const groups = new Map(fileUnits.map((u) => [u.key, u.group]))
  const results = new Map                    ()
  for (const u of fileUnits) {
    const has = (u.zh ?? '').trim().length > 0
    results.set(u.key, {
      key: u.key, en: u.en, zh: u.zh,
      group: u.group,
      disposition: has ? 'kept' : 'blocked',
      note: has ? undefined : '原本为空',
    })
  }

  // ── 立术语：TM 复用 ────────────────────────────────────────
  const tm = buildTm(p, abs)
  let filled = 0
  const stillEmpty         = []
  for (const u of units) {
    if ((u.zh ?? '').trim()) continue
    const hit = tm.get(u.en.trim())
    if (hit) {
      // TM 命中也必须过不变量——记忆里的译文可能是旧版本的
      const inv = checkInvariants(u.en, hit, { key: u.key })
      if (!inv.blocked) {
        const r = results.get(u.key) 
        r.zh = hit
        r.disposition = 'tm-hit'
        r.note = '翻译记忆精确命中'
        filled++
        continue
      }
      r_note(results, u.key, `TM 命中但不变量不过：${inv.violations[0]?.message ?? ''}`)
    }
    stillEmpty.push(u)
  }

  // ── 起草：LLM ─────────────────────────────────────────────
  const usage = {
    promptTokens: 0, completionTokens: 0, totalTokens: 0,
    cacheHitTokens: 0, cacheMissTokens: 0, elapsedMs: 0,
  }
  let modelCalls = 0
  let patchesText = ''

  /**
   * ⚠️ **已译但违规的条目也要修**（2026-12-09 补）。
   *
   * 早先这里只处理「空译文」，于是「已译但不合规」的条目被原样 `kept` ——
   * 实测待汉化源自带 3 条 R10/R16 错误，流水线跑完仍是 3 条，却报告
   * 「转人工 0」。那是最糟的形态：**看起来全绿，其实一条没修**。
   *
   * 修法分两档：
   *  · **可机械修正**（格式类：R05/R06/R07/R10 空格、全半角、省略号）
   *    → 直接产补丁。这类改动语义为零，不需要模型。
   *  · **需要判断**（语义/术语）→ 只报，不自动改，进转人工。
   */
  const mechanical          = []
  for (const u of fileUnits) {
    const zh = (u.zh ?? '').trim()
    if (!zh) continue
    const fixed = mechanicalFix(u.en, zh)
    if (fixed && fixed !== zh) {
      mechanical.push({
        key: u.key,
        old: u.zh,
        new: fixed,
        reason: explainFix(zh, fixed),
        evidence: '格式规则：R05 全半角 / R06 标点后空格 / R07 标点前空格 / R10 汉字与英文数字间不留空格',
        kind: 'format',
        confidence: 'high',
      })
    }
  }

  /**
   * 模组标题（R16 / §16）：`Sandbox_<ModName>` 的译文必须是「中文译名 (英文原名)」。
   *
   * 为什么这条**可以**自动改：规范 §16 是明文规定，不是审美判断。
   * 判据完全确定：key 形如 `Sandbox_XXX` + 原文是专名式标题 + 译文没带英文原名。
   *
   * ⚠️ 三条一律不碰（都涉及判断，交人）：
   *   ① 译文已带括号 —— 可能是作者副标题（`唯一解药+ (战地外科)`），
   *      括号里该译还是该留需要判断
   *   ② 纯拉丁缩写（`L-NPC` / `H.E.C.U.`）—— §19 规定只写拉丁名
   *   ③ 句子式选项名 —— 根本不是标题
   */
  for (const u of fileUnits) {
    const zh = (u.zh ?? '').trim()
    const en = (u.en ?? '').trim()
    if (!zh || !en) continue
    if (!/^Sandbox_[A-Za-z0-9]+$/.test(u.key)) continue
    if (/^[-=_\s]*$/.test(en) || /^[-=_\s]*$/.test(zh)) continue
    if (en.startsWith('--') || en.startsWith('==')) continue
    if (!isTitleLike(en)) continue
    if (/[()（）]/.test(zh)) continue          // ①
    if (zh.includes(en)) continue              // 已合规
    if (zh === en && /[.\-]/.test(en)) continue // ②
    mechanical.push({
      key: u.key,
      old: u.zh,
      new: `${zh} (${en})`,
      reason: '规范 §16：Sandbox 模组标题必须带英文原名',
      evidence: '§16 / R16：模组标题 = 中文译名 (英文原名)',
      kind: 'format',
      confidence: 'high',
    })
  }

  if (opts.useLlm && llm && stillEmpty.length) {
    const budget = opts.tokenBudget ?? 200_000
    const batches = chunk(stillEmpty.map((u) => ({
      key: u.key, en: u.en, group: groups.get(u.key),
    }             )))
    const batchResults                = []
    for (const b of batches) {
      if (usage.totalTokens >= budget) {
        for (const u of b) r_note(results, u.key, '超出 token 预算，未翻译')
        continue
      }
      const r = await translateBatch(b, llm, { fetchImpl: deps.fetchImpl })
      modelCalls++
      batchResults.push(r)
      usage.promptTokens += r.usage.promptTokens
      usage.completionTokens += r.usage.completionTokens
      usage.totalTokens += r.usage.totalTokens
      usage.cacheHitTokens += r.usage.cacheHitTokens
      usage.cacheMissTokens += r.usage.cacheMissTokens
      usage.elapsedMs += r.usage.elapsedMs
    }
    const merged = mergeBatches(batchResults)
    const byKey = new Map(merged.translated.map((t) => [t.key, t.zh]))
    for (const u of stillEmpty) {
      const zh = byKey.get(u.key)
      if (!zh) {
        r_note(results, u.key, merged.errors[0] ?? '模型未返回该条')
        continue
      }
      const inv = checkInvariants(u.en, zh, { key: u.key })
      const r = results.get(u.key) 
      if (inv.blocked) {
        r.disposition = 'blocked'
        r.note = `模型译文违反不变量：${inv.violations.find((v) => v.severity === 'error')?.message ?? ''}`
        continue
      }
      r.zh = zh
      r.disposition = 'llm-drafted'
      filled++
    }
  } else if (stillEmpty.length) {
    for (const u of stillEmpty) {
      r_note(results, u.key, opts.useLlm ? '未配置 LLM' : '未启用 LLM（确定性模式）')
    }
  }

  // ── 应用（内存）────────────────────────────────────────────
  // 把 LLM/TM 得到的译文、以及机械格式修正，统一走 patch 引擎——
  // 这样「怎么改」只有一条路径，审计与回滚也只需要守一处。
  const proposed          = [...mechanical]
  for (const u of units) {
    const r = results.get(u.key) 
    if (!(u.zh ?? '').trim() && r.zh && r.zh !== u.zh) {
      proposed.push({
        key: u.key, old: u.zh ?? '', new: r.zh,
        reason: r.disposition === 'tm-hit' ? '翻译记忆精确命中' : '模型起草',
        evidence: r.disposition === 'tm-hit' ? '本项目既有译文（精确匹配）' : 'LLM 起草 + 不变量通过',
        kind: 'semantic',
        confidence: r.disposition === 'tm-hit' ? 'high' : 'medium',
      })
    }
  }

  const verdict = vetPatches(proposed, unitMap)
  patchesText = renderPatches(verdict)

  const applied = applyPatches(doc, verdict.accepted, (obj, cb) => {
    const rec = (node         , pathArr          )       => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return
      const o = node                           
      if (typeof o['OriginalText'] === 'string') {
        cb(pathArr[pathArr.length - 1] ?? '', o)
        return
      }
      for (const [k, v] of Object.entries(o)) rec(v, [...pathArr, k])
    }
    rec(obj, [])
  })

  // 被 patch 引擎拒收/冲突的，一律退回人工，并**保留原因**（不静默吞掉）
  for (const v of [...verdict.rejected, ...verdict.conflicts]) {
    const r = results.get(v.patch.key)
    if (!r) continue
    r.disposition = 'blocked'
    r.note = v.reason
  }
  for (const k of applied.changed) {
    const r = results.get(k)
    if (r) {
      // 原本有译文、只是被机械修正的，标 fixed；原本为空的标 fixed 也行，
      // 但保留 tm-hit / llm-drafted 的来历更有信息量。
      if (r.disposition === 'kept') {
        r.disposition = 'fixed'
        r.note = '机械格式修正'
      }
    }
  }

  // ── 复检 ──────────────────────────────────────────────────
  // 从**改过之后的 doc** 重新抽一遍，所以看到的是最终状态而不是计划值。
  const after = readFileUnits(doc)
  const finalUnits         = after.map((u) => ({ key: u.key, en: u.en, zh: u.zh }))
  const invReports                    = after.map((u) =>
    checkInvariants(u.en, u.zh ?? '', { key: u.key }))
  const invSum = summarize(invReports)

  const styleReports                = opts.polish === false
    ? []
    : after
      .map((u) => checkStyle(u.en, u.zh ?? '', { key: u.key, domain: u.group }))
      .filter((r) => (r.zh ?? '').trim())
  const styleSum = summarizeStyle(styleReports)

  // check.py 只能在**落盘后**跑（它读文件）。
  // 所以这里先把结果写临时文件再检查——绝不先写目标文件再回滚。
  let checkOk                 = null
  let checkDetail = ''
  let written = false
  let output                = null

  if (!deps.skipCheck) {
    const tmp = path.join(p.kbRoot, '工作区', 'studio', `.preview-${path.basename(abs)}`)
    fs.mkdirSync(path.dirname(tmp), { recursive: true })
    fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    try {
      const c = runCheck(p, tmp)
      checkOk = c.ok
      checkDetail = c.detail
    } finally {
      try { fs.unlinkSync(tmp) } catch { /* 清不掉无妨 */ }
    }
  } else {
    checkOk = true
    checkDetail = '预检已跳过（测试模式）'
  }

  // ── 落盘 ──────────────────────────────────────────────────
  const canWrite = dryRun === false && checkOk === true
  if (canWrite) {
    const dir = path.join(projectRoot(p), targetDir)
    fs.mkdirSync(dir, { recursive: true })
    output = path.join(dir, path.basename(abs))
    // 备份旧文件（若已存在）
    if (fs.existsSync(output)) {
      const bkDir = path.join(p.kbRoot, '99_体检', `_备份_${stamp(now())}`)
      fs.mkdirSync(bkDir, { recursive: true })
      fs.copyFileSync(output, path.join(bkDir, path.basename(output)))
    }
    fs.writeFileSync(output, JSON.stringify(doc, null, 2) + '\n', 'utf8')
    written = true
  }

  const unitResults = finalUnits.map((u) => {
    const r = results.get(u.key) 
    return { ...r, zh: u.zh ?? '' }
  })

  const pass           = {
    file: abs,
    at: now(),
    entries: finalUnits.length,
    empty: units.filter((u) => !(u.zh ?? '').trim()).length,
    filled,
    fixed: applied.changed.length,
    blocked: unitResults.filter((u) => u.disposition === 'blocked' || u.disposition === 'llm-failed').length,
    invariants: invSum,
    style: styleSum,
    usage,
    modelCalls,
    checkOk,
    checkDetail,
    written,
    units: unitResults,
    patches: patchesText,
    styleDetail: renderStyle(styleReports, 20),
    invariantDetail: renderInvariants(invReports, 20),
    safety: SAFETY,
  }

  return {
    ok: invSum.blocked === 0 && (checkOk === true),
    passport: pass,
    output,
    text: renderPassport(pass),
  }
}

function r_note(results                         , key        , note        )       {
  const r = results.get(key)
  if (!r) return
  r.note = note
  if (r.disposition === 'kept' && !(r.zh ?? '').trim()) r.disposition = 'blocked'
  if (!(r.zh ?? '').trim()) r.disposition = 'llm-failed'
}

/**
 * 备份目录名的时间戳。
 *
 * ⚠️ 必须带**秒与毫秒**，且要处理同秒内多次备份（2026-12-09 实测踩到）：
 * 早先只精确到分钟（`YYYYMMDD_HHMM`），同一分钟内跑两次自动化，
 * 第二次的备份会**覆盖第一次的**——而第一次那份可能才是真正的「改坏之前」。
 * 备份互相覆盖等于没有备份。
 */
function stamp(iso        )         {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso.replace(/[-:T.]/g, '').slice(0, 20)
  const pad = (n        , w = 2)         => String(n).padStart(w, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}` +
    `_${pad(d.getMilliseconds(), 3)}`
}

/** 从设置里取 LLM 配置（供工具层用）。 */
export function llmFromSettings(get                       )                   {
  const baseURL = get('distillBaseURL').trim()
  const model = get('distillModel').trim()
  const apiKeyEnv = get('distillApiKeyEnv').trim()
  if (!baseURL || !model) return null
  return { baseURL, model, apiKeyEnv }
}
