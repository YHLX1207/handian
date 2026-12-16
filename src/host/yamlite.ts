/**
 * YAML 受限子集解析器（只覆盖本项目清单与 frontmatter 用到的写法）。
 *
 * 为什么自己写而不装 `yaml`
 * ------------------------
 * 项目原则是零第三方依赖（P3）。而清单格式是**我们自己控制的**，
 * 只需要支持这几种形态：
 *
 *   key: value
 *   key: "带引号的值"
 *   key:
 *     - 列表项
 *     - {内联: 映射, a: b}
 *   key:
 *     nested: 值
 *
 * 早期版本用正则抓 `path:` 行，结果**丢了 kind 与 exclude**——
 * 表现为 40_模组档案 枚举出 264 个文件（把 `_空骨架` 也算进来了），
 * 篇数从 49 错成 296。教训：清单这种结构化数据不能靠正则硬猜。
 */

export interface YLine {
  indent: number
  text: string
}

/** 切成 (缩进, 内容) 行，跳过空行与整行注释。 */
export function tokenize(text: string): YLine[] {
  const out: YLine[] = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const indent = raw.length - raw.trimStart().length
    out.push({ indent, text: trimmed })
  }
  return out
}

/** 解析为对象。 */
export function parseYaml(text: string): Record<string, unknown> {
  const lines = tokenize(text)
  if (!lines.length) return {}
  const [value] = parseNode(lines, 0, lines[0]!.indent)
  return (value as Record<string, unknown>) ?? {}
}

function parseNode(lines: YLine[], start: number, indent: number): [unknown, number] {
  if (start >= lines.length) return [null, start]
  return lines[start]!.text.startsWith('- ')
    ? parseSeq(lines, start, indent)
    : parseMap(lines, start, indent)
}

/** 序列：`- item` / `- {a: b}` / `- key: v`（后续行是同级的键）。 */
function parseSeq(lines: YLine[], start: number, indent: number): [unknown[], number] {
  const arr: unknown[] = []
  let i = start
  while (i < lines.length) {
    const ln = lines[i]!
    if (ln.indent !== indent || !ln.text.startsWith('- ')) break
    const content = ln.text.slice(2).trim()
    i++

    if (content.startsWith('{') && content.endsWith('}')) {
      arr.push(parseInlineMap(content))
      continue
    }
    const kv = splitKV(content)
    if (!kv) {
      arr.push(parseScalar(content))
      continue
    }
    const obj: Record<string, unknown> = {}
    const [k, v] = kv
    if (v !== '') {
      obj[k] = parseScalar(v)
    } else if (i < lines.length && lines[i]!.indent > indent) {
      const [child, ni] = parseNode(lines, i, lines[i]!.indent)
      obj[k] = child
      i = ni
    } else {
      obj[k] = null
    }
    // 同一项的其余键：缩进比 `- ` 行更深，且不是新的 `- ` 行
    while (i < lines.length && lines[i]!.indent > indent && !lines[i]!.text.startsWith('- ')) {
      const sub = lines[i]!
      const subKv = splitKV(sub.text)
      i++
      if (!subKv) continue
      const [k2, v2] = subKv
      if (v2 !== '') {
        obj[k2] = parseScalar(v2)
      } else if (i < lines.length && lines[i]!.indent > sub.indent) {
        const [child, ni] = parseNode(lines, i, lines[i]!.indent)
        obj[k2] = child
        i = ni
      } else if (i < lines.length && isSeqItemAt(lines[i]!, sub.indent)) {
        /**
         * 同上：`include:` 与它的 `- *.md` **同缩进**的写法。
         *
         * ```yaml
         *   - path: 30_语料
         *     include:
         *     - *.md
         * ```
         *
         * 早先这里也是 `obj[k2] = null`，`include` 变 null 后回落到默认 `['*.md']`
         * ——看起来正常，实际是「碰巧一样」；换个 include 模式就会静默失效。
         */
        const [child, ni] = parseSeq(lines, i, sub.indent)
        obj[k2] = child
        i = ni
      } else {
        obj[k2] = null
      }
    }
    arr.push(obj)
  }
  return [arr, i]
}

/** 映射：同级 `key: value`，空值则下一层缩进是它的子节点。 */
function parseMap(lines: YLine[], start: number, indent: number): [Record<string, unknown>, number] {
  const obj: Record<string, unknown> = {}
  let i = start
  while (i < lines.length) {
    const ln = lines[i]!
    if (ln.indent !== indent || ln.text.startsWith('- ')) break
    const kv = splitKV(ln.text)
    i++
    if (!kv) continue
    const [k, v] = kv
    if (v !== '') {
      obj[k] = parseScalar(v)
    } else if (i < lines.length && lines[i]!.indent > indent) {
      const [child, ni] = parseNode(lines, i, lines[i]!.indent)
      obj[k] = child
      i = ni
    } else if (i < lines.length && isSeqItemAt(lines[i]!, indent)) {
      /**
       * **与键同缩进的块序列**（合法 YAML，很多生成器这么写）：
       *
       * ```yaml
       * tags:
       * - 容器
       * - 易错
       * status: approved
       * ```
       *
       * ⚠️ 2026-10-31 修。早先这里落到 `else { obj[k] = null }`，
       * 而 `parseSeq` 只认「缩进严格大于 `- ` 行」的续行，于是
       * **从 `tags:` 之后整段文档被丢弃**（`parseYaml` 只取第一个节点、
       * 不处理游标，`break` 掉的行不是留给上层，而是直接消失）。
       *
       * 实测：上面那 6 行解析成 `{"title":"测试","tags":null}` ——
       * `status`/`kind` 全丢 → `parseDoc` 用默认值 → **一篇 approved 的知识
       * 静默变回 draft**。清单里这样写则整个知识根消失，
       * 进而被 `store.ts` 的清理循环删掉索引行（表现为「知识没了」）。
       *
       * 注意：序列项的**内容**缩进与键相同，所以把 `indent` 传给 `parseSeq` 是对的；
       * 项内部的续行（如 `  - path: x` 后跟 `    kind: y`）由 `parseSeq` 的
       * 「缩进更深」判断处理。
       */
      const [child, ni] = parseSeq(lines, i, indent)
      obj[k] = child
      i = ni
    } else {
      obj[k] = null
    }
  }
  return [obj, i]
}

/** 该行是不是「与给定缩进相同」的序列项（`- ` 开头）。 */
function isSeqItemAt(ln: YLine, indent: number): boolean {
  return ln.indent === indent && ln.text.startsWith('- ')
}

/** 切 `key: value`；值里含 `:`（如 URL）时只切第一个。 */
function splitKV(text: string): [string, string] | null {
  const idx = text.indexOf(':')
  if (idx < 0) return null
  const key = text.slice(0, idx).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) return null
  return [key, text.slice(idx + 1).trim()]
}

/** 内联映射 `{a: b, c: "d"}`。 */
function parseInlineMap(text: string): Record<string, unknown> {
  const inner = text.trim().replace(/^\{/, '').replace(/\}$/, '')
  const obj: Record<string, unknown> = {}
  for (const part of splitTopLevel(inner)) {
    const kv = splitKV(part.trim())
    if (!kv) continue
    obj[kv[0]] = parseScalar(kv[1])
  }
  return obj
}

/** 按顶层逗号切（忽略引号与括号内的）。 */
function splitTopLevel(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let quote = ''
  let cur = ''
  for (const ch of s) {
    if (quote) {
      cur += ch
      if (ch === quote) quote = ''
      continue
    }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue }
    if (ch === '{' || ch === '[') depth++
    else if (ch === '}' || ch === ']') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue }
    cur += ch
  }
  if (cur.trim()) out.push(cur)
  return out
}

/** 标量：布尔、数字、null、引号串、内联数组/映射、普通字符串。 */
export function parseScalar(v: string): unknown {
  const s = v.trim()
  if (s === '') return ''
  if (s === 'true') return true
  if (s === 'false') return false
  if (s === 'null' || s === '~') return null
  if (/^-?\d+$/.test(s)) return Number(s)
  if (s.startsWith('{') && s.endsWith('}')) return parseInlineMap(s)
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim()
    if (!inner) return []
    return splitTopLevel(inner).map((x) => parseScalar(x.trim()))
  }
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1)
  }
  return s
}
