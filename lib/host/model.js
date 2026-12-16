/**
 * 知识模型与 Markdown/frontmatter 读写。
 *
 * **真相是 `.md` 文件**，SQLite 只是它的索引。这个模块负责两者之间的翻译。
 * frontmatter 用 YAML 子集（与旧 Python 版 `yamlite` 兼容的字段名）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { parseYaml } from './yamlite.js'

/** 知识类型。与旧版 8 种保持一致（面板与 check 都按它分组）。 */
export const KINDS = [
  'convention',
  'decision',
  'issue',
  'profile',
  'memory',
  'todo',
  'preference',
  'wiki',
]         
                                         

export const KIND_LABELS                       = {
  convention: '约定',
  decision: '决策',
  issue: '问题',
  profile: '模组档案',
  memory: '记忆',
  todo: '待办',
  preference: '偏好',
  wiki: 'Wiki',
}

export const STATUSES = ['draft', 'approved', 'rejected', 'conflict', 'stale']         
                                              

export const VERIFY_STATES = ['observed', 'inferred', 'assumed', 'unverified']         
export const CONFIDENCES = ['high', 'medium', 'low']         

                         
                                                      
             
                 
 

                      
            
              
               
            
                
                     
                    
                
                
              
              
                   
                   
                   
 

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

/** 从 Markdown 文本里切出 frontmatter 与正文。 */
export function splitFrontmatter(text        )                               {
  const m = FRONTMATTER_RE.exec(text)
  if (!m) return { fm: '', body: text }
  return { fm: m[1] ?? '', body: text.slice(m[0].length) }
}

/**
 * 极简 YAML 子集解析（只支持本项目的写法）。
 *
 * 实现在 `yamlite.ts`，这里只是别名——**单一实现**，避免清单与 frontmatter
 * 两处各写一份、行为漂移（早期版本就是两份正则，双双出错）。
 */
export function parseYamlSubset(text        )                          {
  return parseYaml(text)
}

/** slug 化：小写、空白转连字符、去非法字符。 */
export function slugify(text        , fallback = 'untitled')         {
  const s = (text || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^\p{L}\p{N}-]/gu, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  return s || fallback
}

/** 正文内容哈希（用于去重与变更检测）。 */
export function bodyHash(body        )         {
  const norm = (body || '').replace(/\s+/g, ' ').trim()
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16)
}

/** 从 Markdown 文件解析出 Doc。 */
export function parseDoc(text        , filePath        , declaredKind = '')      {
  const { fm, body } = splitFrontmatter(text)
  const meta = parseYamlSubset(fm)
  const base = path.basename(filePath).replace(/\.md$/i, '')
  const slug = String(meta.slug ?? base)
  const kindRaw = String(meta.kind ?? declaredKind ?? 'memory') || 'memory'
  const kind = (KINDS                     ).includes(kindRaw)
    ? (kindRaw        )
    : 'memory'
  const sourcesRaw = Array.isArray(meta.sources) ? (meta.sources             ) : []
  const sources           = []
  for (const s of sourcesRaw) {
    if (s && typeof s === 'object') {
      const o = s                           
      sources.push({
        kind: (String(o.kind ?? 'file')                  ),
        ref: String(o.ref ?? ''),
        locator: String(o.locator ?? ''),
      })
    }
  }
  return {
    id: String(meta.id ?? slug),
    slug,
    title: String(meta.title ?? slug),
    kind,
    status: (String(meta.status ?? 'draft')          ),
    verifyState: String(meta.verifyState ?? 'observed'),
    confidence: String(meta.confidence ?? 'medium'),
    tags: Array.isArray(meta.tags) ? (meta.tags             ).map(String) : [],
    parent: String(meta.parent ?? ''),
    path: filePath,
    body,
    sources,
    createdAt: String(meta.created ?? '') || new Date().toISOString(),
    updatedAt: String(meta.updated ?? '') || new Date().toISOString(),
  }
}

/** 把 Doc 序列化为 Markdown（frontmatter + 正文）。 */
export function serializeDoc(doc     )         {
  const lines           = ['---']
  lines.push(`id: ${doc.id}`)
  lines.push(`schema: 2`)
  lines.push(`title: ${doc.title}`)
  lines.push(`kind: ${doc.kind}`)
  lines.push(`status: ${doc.status}`)
  lines.push(`verifyState: ${doc.verifyState}`)
  lines.push(`confidence: ${doc.confidence}`)
  lines.push(`created: ${doc.createdAt}`)
  lines.push(`updated: ${doc.updatedAt}`)
  if (doc.parent) lines.push(`parent: ${doc.parent}`)
  if (doc.tags.length) lines.push(`tags: [${doc.tags.join(', ')}]`)
  if (doc.sources.length) {
    lines.push('sources:')
    for (const s of doc.sources) {
      lines.push(`  - kind: ${s.kind}`)
      lines.push(`    ref: ${s.ref}`)
      if (s.locator) lines.push(`    locator: ${s.locator}`)
    }
  }
  lines.push('---', '')
  return lines.join('\n') + doc.body.replace(/^\n+/, '')
}

/** 原子写文件（先写临时再改名）。 */
export function writeFileAtomic(filePath        , content        )       {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.tmp-${process.pid}`
  fs.writeFileSync(tmp, content, 'utf8')
  fs.renameSync(tmp, filePath)
}
