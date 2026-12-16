/**
 * diffview —— 结构化差异：行级 + 词元级，供面板画绿增红删。
 *
 * 为什么需要它
 * ------------
 * Python 版有 `diffview.py`（135 行），TS 版重写时漏了。后果：
 * 服务端只有 `docvers.diffText()` 返回**纯文本** unified diff ——
 * 面板拿到 `+`/`-` 前缀的字符串，没法画成「绿增红删 + 词元高亮 + 并排」。
 *
 * 所以这里把差异算成**结构化数据**，前端只管画：
 *   { stats, hunks: [ {type:"equal"|"change", rows:[{type,left,right,leftTokens,rightTokens}]} ] }
 *
 * 词元怎么切（关键取舍）
 * --------------------
 * 不用正则分词器（中文没有空格）。用 SequenceMatcher 在**词元**上做 ——
 * 而词元的定义是：英文/数字串整体算一个，CJK 逐字，其余符号各自一个。
 *
 * 为什么不纯按字符比：`rounds` vs `case` 按字符比，结尾的 `s` 会被当成
 * 「共同字符」，把词拆成 `round` / `cae` —— 看起来像拼写错误而不是换词。
 * **实测踩过这个坑**。
 */
/**
 * 单行做词元比较的字符上限。超过就退化成「整行替换」——
 * 一行 2000 字还做 O(n²) 没有意义，整行标出来反而更清楚。
 *
 * **要导出**：测试与面板都要知道这个阈值（否则它们只能猜）。
 */
export const MAX_INLINE_CHARS = 300

/** 切词元：英文/数字串整体，CJK 逐字，其余符号各自一个。 */
const TOKEN_RE = /[A-Za-z0-9_.\-]+|[\u3400-\u4dbf\u4e00-\u9fff]|[^\s]/g

                                                       

                          
                             
                     
                      
                   
                    
 

                       
                                   
                    
                     
                  
                  
                  
 

                                 
                                                            
               
                                        
                                         
 

/**
 * 按行切。**空文本返回空数组**（不是 `['']`）——
 * 否则「空 → 一行」会被算成「修改」，而它其实是「新增」。
 */
function splitLines(text        )           {
  const t = (text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return t === '' ? [] : t.split('\n')
}

function tokenize(s        )           {
  return (s ?? '').match(TOKEN_RE) ?? []
}

/** 用 difflib 的 SequenceMatcher 做「最长公共子序列」式的比对。 */
function matcher(a          , b          )                                                  {
  return lcsOpcodes(a, b)
}

/**
 * 生成 opcodes（`equal` / `replace` / `delete` / `insert`）。
 *
 * 用**动态规划求 LCS**，再从 LCS 反推编辑操作。
 *
 * 为什么不用朴素字符级 LCS：词元级的序列更短（一行几十个词），
 * DP 的 O(n·m) 完全够用，**且结果可证明正确** —— 我先前手写了一个
 * Ratcliff-Obershelp 变体，里面有 `used1`/`used2` 两个集合其实什么也没做，
 * 那种「看起来对」的算法不能留。
 *
 * 规模保护：序列超过 `cap` 就直接判为「整体替换」——
 * 2000×2000 的 DP 要 4M 格，没有意义（那种情况整段标出来更清楚）。
 */
function lcsOpcodes(
  a          ,
  b          ,
  cap = 1500,
)                                                  {
  const n = a.length
  const m = b.length
  if (n === 0 && m === 0) return []
  if (n === 0) return [['insert', 0, 0, 0, m]]
  if (m === 0) return [['delete', 0, n, 0, 0]]
  if (n > cap || m > cap) return [['replace', 0, n, 0, m]]

  // dp[i][j] = a[i..] 与 b[j..] 的 LCS 长度
  // 只用两行太麻烦（要回溯），这里直接开二维 —— cap 限制下内存可控。
  const dp               = new Array(n + 1)
  for (let i = 0; i <= n; i++) dp[i] = new Int32Array(m + 1)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i] [j] = a[i] === b[j]
        ? dp[i + 1] [j + 1]  + 1
        : Math.max(dp[i + 1] [j] , dp[i] [j + 1] )
    }
  }

  // 回溯，产出 opcodes
  const out                                                  = []
  let i = 0
  let j = 0
  let eqStartI = -1
  let eqStartJ = -1

  while (i < n && j < m) {
    if (a[i] === b[j]) {
      if (eqStartI < 0) { eqStartI = i; eqStartJ = j }
      i++; j++
      continue
    }
    // 相等段结束：把它作为一个 equal 记下来
    if (eqStartI >= 0) {
      out.push(['equal', eqStartI, i, eqStartJ, j])
      eqStartI = -1
    }
    if (dp[i + 1] [j]  >= dp[i] [j + 1] ) {
      const s = i
      while (i < n && (j >= m || a[i] !== b[j]) && dp[i + 1] [j]  >= dp[i] [j + 1] ) i++
      out.push(['delete', s, i, j, j])
    } else {
      const s = j
      while (j < m && (i >= n || a[i] !== b[j]) && dp[i] [j + 1]  > dp[i + 1] [j] ) j++
      out.push(['insert', i, i, s, j])
    }
  }
  if (eqStartI >= 0 && (i > eqStartI || j > eqStartJ)) {
    out.push(['equal', eqStartI, i, eqStartJ, j])
  }
  if (i < n) out.push(['delete', i, n, j, j])
  if (j < m) out.push(['insert', i, i, j, m])

  // 把紧邻的 `delete` + `insert` 合成 `replace`（人读起来更自然）。
  //
  // ⚠️ 判据必须**两种顺序都认**：
  //    · delete(i1,i2) 后紧跟 insert(j1,j2)   —— 回溯先走删除侧时产生
  //    · insert(j1,j2) 后紧跟 delete(i1,i2)   —— 反过来时产生
  //    早先我只按一种顺序写，结果「一行改一行」被拆成两个独立块
  //    （显示成「删了 b」「又加了 B」而不是「b 改成 B」）。
  const merged                                                  = []
  for (const op of out) {
    const last = merged[merged.length - 1]
    if (last) {
      const pair =
        (last[0] === 'delete' && op[0] === 'insert') ||
        (last[0] === 'insert' && op[0] === 'delete')
      if (pair) {
        // 取并集：a 的区间来自 delete，b 的区间来自 insert
        const del = last[0] === 'delete' ? last : op
        const ins = last[0] === 'insert' ? last : op
        merged.pop()
        merged.push(['replace', del[1], del[2], ins[3], ins[4]])
        continue
      }
    }
    merged.push(op)
  }
  return merged
}

/** 行内词元级差异。 */
export function wordDiff(a        , b        )                 {
  const as = a ?? ''
  const bs = b ?? ''
  if (as.length > MAX_INLINE_CHARS || bs.length > MAX_INLINE_CHARS) {
    return [[{ text: as, changed: true }], [{ text: bs, changed: true }]]
  }
  const ta = tokenize(as)
  const tb = tokenize(bs)
  const ops = matcher(ta, tb)
  const left        = []
  const right        = []
  for (const [tag, i1, i2, j1, j2] of ops) {
    if (tag === 'equal') {
      const seg = ta.slice(i1, i2).join('')
      if (seg) {
        left.push({ text: seg, changed: false })
        right.push({ text: seg, changed: false })
      }
    } else {
      if (i1 !== i2) left.push({ text: ta.slice(i1, i2).join(''), changed: true })
      if (j1 !== j2) right.push({ text: tb.slice(j1, j2).join(''), changed: true })
    }
  }
  return [mergeSegs(left), mergeSegs(right)]
}

/** 合并相邻同状态的小段，减少前端节点数。 */
function mergeSegs(segs       )        {
  const out        = []
  for (const s of segs) {
    const last = out[out.length - 1]
    if (last && last.changed === s.changed) last.text += s.text
    else out.push({ ...s })
  }
  return out
}

/**
 * 算结构化差异。
 *
 * `context` 是变更点前后保留的行数；中间大段未变会**折叠**成一条
 * `{type:'fold', skipped:N}` —— 不然界面滚不动。
 */
export function structured(
  leftText        ,
  rightText        ,
  opts                                                                = {},
)                 {
  const context = opts.context ?? 2
  const L = splitLines(leftText)
  const R = splitLines(rightText)
  const ops = matcher(L, R)
  const hunks         = []
  let added = 0
  let removed = 0
  let changed = 0

  for (const [tag, i1, i2, j1, j2] of ops) {
    if (tag === 'equal') {
      const seg = L.slice(i1, i2)
      if (!context || seg.length <= context * 2 + 1) {
        if (seg.length) {
          hunks.push({ type: 'equal', leftStart: i1 + 1, rightStart: j1 + 1, lines: seg })
        }
      } else {
        const head = seg.slice(0, context)
        const tail = seg.slice(-context)
        hunks.push({ type: 'equal', leftStart: i1 + 1, rightStart: j1 + 1, lines: head })
        hunks.push({ type: 'fold', skipped: seg.length - head.length - tail.length, lines: [] })
        hunks.push({
          type: 'equal',
          leftStart: i2 - tail.length + 1,
          rightStart: j2 - tail.length + 1,
          lines: tail,
        })
      }
      continue
    }

    const rows            = []
    const lefts = L.slice(i1, i2)
    const rights = R.slice(j1, j2)
    if (tag === 'replace') {
      const n = Math.max(lefts.length, rights.length)
      for (let k = 0; k < n; k++) {
        const lv = k < lefts.length ? lefts[k]  : null
        const rv = k < rights.length ? rights[k]  : null
        if (lv !== null && rv !== null) {
          const [lt, rt] = wordDiff(lv, rv)
          rows.push({ type: 'mod', left: lv, right: rv, leftTokens: lt, rightTokens: rt })
          changed++
        } else if (lv !== null) {
          rows.push({
            type: 'del', left: lv, right: null,
            leftTokens: [{ text: lv, changed: true }], rightTokens: [],
          })
          removed++
        } else {
          rows.push({
            type: 'add', left: null, right: rv,
            leftTokens: [], rightTokens: [{ text: rv , changed: true }],
          })
          added++
        }
      }
    } else if (tag === 'delete') {
      for (const lv of lefts) {
        rows.push({
          type: 'del', left: lv, right: null,
          leftTokens: [{ text: lv, changed: true }], rightTokens: [],
        })
        removed++
      }
    } else {
      for (const rv of rights) {
        rows.push({
          type: 'add', left: null, right: rv,
          leftTokens: [], rightTokens: [{ text: rv, changed: true }],
        })
        added++
      }
    }
    if (rows.length) {
      hunks.push({ type: 'change', leftStart: i1 + 1, rightStart: j1 + 1, rows })
    }
  }

  return {
    stats: { added, removed, changed },
    hunks,
    left: { label: opts.leftLabel ?? '原', total: L.length },
    right: { label: opts.rightLabel ?? '新', total: R.length },
  }
}

/** 文本版（命令行与日志用）。与结构化版本信息一致，只是给人看。 */
export function renderText(
  leftText        ,
  rightText        ,
  leftLabel = '原',
  rightLabel = '新',
  context = 2,
)         {
  const d = structured(leftText, rightText, { leftLabel, rightLabel, context })
  const out           = [`--- ${leftLabel}`, `+++ ${rightLabel}`]
  for (const h of d.hunks) {
    if (h.type === 'fold') { out.push(`@@ … 折叠 ${h.skipped} 行未变 @@`); continue }
    if (h.type === 'equal') {
      for (const l of h.lines ?? []) out.push(' ' + l)
      continue
    }
    for (const r of h.rows ?? []) {
      if (r.type === 'del' || r.type === 'mod') out.push('-' + (r.left ?? ''))
      if (r.type === 'add' || r.type === 'mod') out.push('+' + (r.right ?? ''))
    }
  }
  return out.join('\n')
}

/** 只要统计（比整份结构轻）。 */
export function stats(leftText        , rightText        )                          {
  return structured(leftText, rightText).stats
}
