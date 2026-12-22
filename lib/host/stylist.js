/**
 * stylist —— 润色/语感检查。
 *
 * 为什么单独一层
 * -------------
 * `check.py` 的 21 条规则**没有一条在管文笔**（全是格式、术语、占位符），
 * `polish.py` 的 8 条也全是缺陷检测（英文残留、数字缺失、长句无标点）。
 * 结果：一条读起来像机翻的译文，只要标点没乱就全绿。
 *
 * 项目里其实**已经有**语感资产，只是没接进流水线：
 *   · `30_语料/原版口语语感.md` —— 13,166 对 RadioData 提炼的四条范式
 *   · `30_语料/风格审计-第二节裁决.md` —— 11 类既定语境的裁决
 *   · `工作区/翻译须知.md` §4「语气与语境」—— 按域分语气
 *
 * 本模块把那些**文字规范**变成**可执行的检查项**。
 *
 * 重要前提：这里的判据刻意保守
 * ----------------------------
 * 语感是主观的，误报会直接毁掉信任（用户开始无视告警 = 这一层不存在）。
 * 所以只收「几乎不可能有异议」的模式，且全部标 warn，**永不阻断**。
 * 需要判断力的情况留给 LLM 复核 + 人工，不在这里假装能判。
 */

/** 一条风格疑点。 */
                             
       
                                                       
                                                         
                                       
                                          
                                            
                                          
                                  
                                
                                                   
                           
                 
             
                   
 

                              
             
            
            
                      
                       
                 
 

/**
 * 生硬直译腔词表。
 *
 * 判据：这些词在中文原生表达里**极少**出现，几乎是英文逐字搬过来的产物。
 * 每一条都对应一种常见机翻模式：
 *   「将会」← will、「进行」← perform/make、「使得」← make、
 *   「位于」← located（物件名里常该说「在」）、「有着」← has、
 *   「显示出」← shows、「用于」← used for（UI 里常可省）。
 *
 * ⚠️ 不收「的」「是」「和」这类正常词 —— 收了就是灾难。
 */
const STIFF_WORDS = [
  '将会', '进行', '使得', '位于', '有着', '显示出', '用于进行',
  '进行一个', '给予了', '做出了', '提供了', '具有着',
]

/**
 * 常见英文习语 → 必须意译的清单。
 *
 * 来源：`原版口语语感.md` 第三节 + 常见错误。
 * 只要译文里出现**这些习语的逐字直译**，就提示。
 */
const IDIOM_TRAPS                                                                = [
  {
    en: /\bI'll say\b/i, bad: /我会说/, good: '那当然',
    why: 'Pip pip / I\'ll say 这类固定口语必须意译（语感 §二）',
  },
  {
    en: /\bPip pip\b/i, bad: /皮普|噼啪/, good: '好久不见',
    why: '英式俚语意译成中文口语（语感 §二）',
  },
  {
    en: /\bGiving (you )?grief\b/i, bad: /给.*悲伤|给予悲伤/, good: '刁难',
    why: 'giving grief = 刁难（语感 §二对照表）',
  },
  {
    en: /\bTough day\?/i, bad: /^艰难的一天[?？]?$/, good: '今天遇上烦心事了?',
    why: '省略主语要补出来（语感 §二 范式 2）',
  },
  {
    en: /\bOf course\b/i, bad: /^当然$/, good: '按句意，不固定译「当然」',
    why: 'Of course 含义随句变（语感 §三 警告）',
  },
  {
    en: /\bI see\b/i, bad: /^我明白了$/, good: '看语境，可能是「我看到」',
    why: 'I see 一词多义，先看整句（语感 §三 警告）',
  },
  {
    en: /\bGood luck\b/i, bad: /^好运气$/, good: '祝好运.',
    why: 'Good luck 译「祝好运」（语感 §三）',
  },
  {
    en: /\bListen\b/i, bad: /^听着$/, good: '请注意, ',
    why: 'Listen 在广播里作「请注意」（语感 §三）',
  },
]

/** 「的」字连用的判据：一句话里三个以上「的」多半是直译腔。 */
const DE_RUN = /的[^。.!?；;]{0,6}的[^。.!?；;]{0,6}的/

/** 被动句堆叠：两个以上「被…」。 */
const PASSIVE_2 = /被[^。.!?]{0,10}被/

/** 纯英文照抄（一个汉字都没有但有英文单词）。 */
const HAS_CJK = /[\u4e00-\u9fff]/
const HAS_LATIN_WORD = /[A-Za-z]{2,}/

/**
 * 判断是否属于「长句」：中文超过 N 字且中间没有任何标点。
 *
 * 阈值取 40：原始 `原版口语语感.md` 实测 RadioData 平均中文长度 16，
 * 41–60 字符区间是英文的分布，中文 40 字无标点基本可以确定是没断句。
 *
 * 顿号 `、` 与省略号 `…` **不算断句**：顿号连接的是并列项，
 * 省略号说明后面还有话没说完，两者都不能让长句变得可读。
 */
function isLongRun(zh        , limit = 40)          {
  const stripped = zh.replace(/[\s"'“”'']/g, '').replace(/…/g, '')
  if (stripped.length <= limit) return false
  // ⚠️ 顿号 `、` **不在**这个类里：它连接并列项，不构成断句。
  // 早先把 `\u3001` 写进来，于是「面粉、糖、盐、油…然后做成蛋糕」这种
  // 一长串并列被误判为「已断句」，长句检查形同失效。
  return !/[,.!?:;\u3002\uFF0C\uFF01\uFF1F\uFF1B\uFF1A]/.test(stripped)
}

/**
 * 主检查。
 *
 * `domain` 可选：不同域语气不同（见 `翻译须知.md` §4）。
 *   - `IG_UI` / `UI` / `ContextMenu`：按钮文案，要短
 *   - `Tooltip` / `Sandbox` tooltip：完整句子、说明口吻
 *   - `Recorded_Media` / `Print`：书面但自然
 */
export function checkStyle(
  en        ,
  zh        ,
  opts                                    = {},
)              {
  const issues               = []
  const key = opts.key ?? ''
  const domain = opts.domain ?? ''
  const enTrim = (en ?? '').trim()
  const zhTrim = (zh ?? '').trim()

  // 空译文交给不变量层，这里不重复报
  if (!zhTrim || !enTrim) return { key, en, zh, issues, domain }

  // ── 1. 整句照抄英文（一个汉字都没有，但有英文单词）──
  if (!HAS_CJK.test(zhTrim) && HAS_LATIN_WORD.test(zhTrim)) {
    issues.push({
      kind: 'verbatim-latin', severity: 'warn',
      message: '译文没有任何中文，疑似照抄英文未译',
      evidence: zhTrim.slice(0, 40),
    })
  }

  // ── 2. 习语逐字直译 ──
  for (const t of IDIOM_TRAPS) {
    if (t.en.test(enTrim) && t.bad.test(zhTrim)) {
      issues.push({
        kind: 'literal-idiom', severity: 'warn',
        message: `习语疑似直译，建议「${t.good}」——${t.why}`,
        evidence: zhTrim.slice(0, 40),
      })
    }
  }

  // ── 3. 生硬直译腔词 ──
  const stiff = STIFF_WORDS.filter((w) => zhTrim.includes(w))
  if (stiff.length) {
    issues.push({
      kind: 'stiff', severity: 'info',
      message: `含直译腔词：${stiff.join('、')}——中文原生表达里通常可省或用更自然的说法`,
      evidence: stiff.join('、'),
    })
  }

  // ── 4. 「的」字连用 ──
  if (DE_RUN.test(zhTrim)) {
    issues.push({
      kind: 'de-chain', severity: 'warn',
      message: '「的」字连用（三个以上），多为英文定语从句的直译残留，建议拆分或改写',
      evidence: zhTrim.slice(0, 60),
    })
  }

  // ── 5. 被动句堆叠 ──
  if (PASSIVE_2.test(zhTrim)) {
    issues.push({
      kind: 'de-passive', severity: 'warn',
      message: '连续两处「被…」，中文更常用主动句',
      evidence: zhTrim.slice(0, 60),
    })
  }

  // ── 6. 长句无断句 ──
  // tooltip 类允许长；UI 类一律从严
  // 阈值依据：`原版口语语感.md` 实测 RadioData 中文平均 16 字、
  // 41–60 区间是**英文**的分布。中文一口气 40 字不断句基本可判为难读，
  // 故非 UI 域取 40（与 isLongRun 默认一致），UI 域取 20。
  const isUiDomain = /^(ig_ui|ui|contextmenu|itemname)$/i.test(domain)
  if (isLongRun(zhTrim, isUiDomain ? 20 : 40)) {
    issues.push({
      kind: 'long-sentence', severity: 'warn',
      message: `中文 ${zhTrim.length} 字且无标点，建议按语义断句`,
      evidence: zhTrim.slice(0, 50),
    })
  }

  // ── 7. UI 文案过长 ──
  // 项目规范：按钮/菜单项 2–6 字。这里放宽到 12 字（含括号注释），
  // 超过才报——严格按 6 字会在大批合法长标签上误报。
  if (isUiDomain && zhTrim.length > 12 && !/[,.!?:;]/.test(zhTrim)) {
    issues.push({
      kind: 'ui-too-long', severity: 'info',
      message: `UI 文案 ${zhTrim.length} 字，按钮/菜单建议 2–6 字`,
      evidence: zhTrim,
    })
  }

  // ── 8. 省略主语（启发式，只对问句/省略句）──
  // 判据刻意收窄：英文是省略主语的短问句，译文也短且无主语代词 → 提示。
  // 这条最容易误报，所以只在「英文确实不完整」时触发。
  if (/^[A-Z][a-z]+.*\?$/.test(enTrim) && enTrim.split(/\s+/).length <= 4
      && !/(你|我|他|她|它|您|咱)/.test(zhTrim) && zhTrim.length <= 12) {
    issues.push({
      kind: 'missing-subject', severity: 'info',
      message: '英文是省略主语的短问句，中文建议补出主语（语感 §二 范式 2）',
      evidence: `${enTrim} → ${zhTrim}`,
    })
  }

  return { key, en, zh, issues, domain }
}

/** 批量检查。 */
export function checkAllStyle(
  rows                                                                 ,
)                {
  return rows.map((r) => checkStyle(r.en, r.zh, { key: r.key, domain: r.domain }))
}

/** 汇总。 */
export function summarizeStyle(reports               )   
               
                 
                                                
  {
  const counter = new Map                ()
  let flagged = 0
  for (const r of reports) {
    if (r.issues.length) flagged++
    for (const x of r.issues) counter.set(x.kind, (counter.get(x.kind) ?? 0) + 1)
  }
  return {
    total: reports.length,
    flagged,
    byKind: [...counter.entries()]
      .map(([kind, count]) => ({ kind, count }))
      .sort((a, b) => b.count - a.count),
  }
}

export function renderStyle(reports               , limit = 20)         {
  const s = summarizeStyle(reports)
  const L = [
    `语感：${s.total} 条　｜　有疑点 ${s.flagged}` +
      (s.byKind.length ? '　｜　' + s.byKind.map((x) => `${x.kind}=${x.count}`).join('　') : ''),
  ]
  const bad = reports.filter((r) => r.issues.length)
  for (const r of bad.slice(0, limit)) {
    for (const x of r.issues) {
      L.push(`  ${x.severity === 'warn' ? '!' : '·'} ${r.key}　${x.kind}　${x.message}` +
        (x.evidence ? `　(${x.evidence})` : ''))
    }
  }
  if (bad.length > limit) L.push(`  …还有 ${bad.length - limit} 条`)
  return L.join('\n')
}

/**
 * 润色提示词（给 LLM 复核用）。
 *
 * 关键设计：**只让模型指出问题并给最小补丁，不让它重写整条**。
 * 与 `patch.ts` 的契约一致。
 */
export function buildStylePrompt(
  rows                                                                 ,
)         {
  const list = rows.map((r) =>
    `- key: ${r.key}\n  EN: ${r.en}\n  ZH: ${r.zh}${r.domain ? `\n  域: ${r.domain}` : ''}`,
  ).join('\n')

  return [
    '你是 Project Zomboid 模组汉化项目的资深校对。任务是**润色**下列已有译文。',
    '',
    '## 判断标准（按优先级）',
    '1. 忠实：不得增删事实、数字、条件。译文可以更顺，但不能改变意思。',
    '2. 术语：专名与术语必须与原文一致，不得自创译法。',
    '3. 语感：',
    '   - 英文习语必须意译成中文习语（Pip pip → 好久不见，不是「皮普皮普」）',
    '   - 省略的主语该补就补（Tough day? → 今天遇上烦心事了?）',
    '   - 中文原生表达，避免「将会」「进行」「使得」这类直译腔',
    '   - UI 按钮/菜单 2–6 字；tooltip 用完整句子、说明口吻',
    '   - 中文只用半角标点 + 半角标点后补一个空格；省略号用单个 …',
    '',
    '## 输出格式（**严格遵守**）',
    '只输出 JSON 数组，不要任何解释文字、不要 Markdown 围栏。',
    '每个元素：',
    '{"key":"<原 key>","old":"<当前译文逐字>","new":"<改后>","reason":"<一句话理由>","kind":"style|semantic|term|format","confidence":"high|medium|low"}',
    '',
    '## 硬性要求',
    '- 只列**确实需要改**的条目；不需要改的不要出现在数组里。',
    '- `old` 必须与下面给出的 ZH **一字不差**，否则整条会被系统拒收。',
    '- `new` 不得丢失 %1 %2 这类占位符，不得丢失数字。',
    '- 拿不准就不要列。宁缺勿滥——错误改动比不改更糟。',
    '',
    '## 待检查条目',
    list,
  ].join('\n')
}
