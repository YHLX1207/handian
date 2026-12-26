/**
 * 路径解析：知识库根、派生数据根、SQLite 位置。
 *
 * 设计原则
 * --------
 * - **知识正文永远是 `.md` 文件**（P1 唯一真相），SQLite 存索引 + 正文副本。
 * - 派生态放在 `.hd/` 下，**删掉能重建**（原则 P2）。
 * - 所有路径都可被 config 覆盖，**换机器不必改代码**。
 *
 * 位置解析的三级优先级
 * -------------------------------------------------
 *   1. `config.storageRoot`（`cordis.patch.yml` 里直配）—— 最高，便于换机器
 *   2. `hd-location.json` 指针（面板/CLI 迁移后写入）—— 无需改配置即可搬
 *   3. 默认 `<kbRoot>/.hd`
 *
 * **默认位置在项目内**：知识就是本项目的，且要满足
 * 「复制整个 `知识库/` 目录即迁移」（原则 P7）。
 */
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

/** 插件配置（来自 cordis.patch.yml 的 insert 项）。 */
                         
                                            
                 
     
                                                        
    
                                 
                                                
                                                          
                                        
                                           
                                                       
                                    
    
                                                                 
                                  
     
                      
     
                      
    
                                                    
                                     
     
                      
     
                                             
    
                                          
                                                  
                                                                  
     
                  
                              
               
                                          
                     
 

/**
 * 解析 Git 仓库根。
 *
 * 顺序：**显式配置 > 从 projectRoot 向上找 `.git`**。
 *
 * 为什么需要向上找：本项目的阶段目录在 `projectRoot`（`...\汉化`），
 * 而 git 仓库可能在子目录（`_系统\发布副本\...`），也可能在上一层。
 * 早先直接用 `projectRoot` 跑 `git rev-parse` → 永远 false，
 * `hd_changes` 的 git 加成等于没有。向上找 12 级足够覆盖常见布局，
 * 且**只读探测**（只看 `.git` 是否存在，不执行仓库内代码）。
 */
export function resolveGitRoot(config         = {}, projectRootDir = '')                {
  const cfg = typeof config.gitRoot === 'string' ? config.gitRoot.trim() : ''
  if (cfg) return fs.existsSync(cfg) ? cfg : null
  const env = typeof process.env['HD_GIT_ROOT'] === 'string'
    ? process.env['HD_GIT_ROOT'].trim() : ''
  if (env) return fs.existsSync(env) ? env : null
  if (!projectRootDir) return null

  // 先向上找：projectRoot 自身或其祖先里有 .git 时，它是最贴近的仓库。
  let cur = projectRootDir
  for (let i = 0; i < 12; i++) {
    if (fs.existsSync(path.join(cur, '.git'))) return cur
    const up = path.dirname(cur)
    if (up === cur) break
    cur = up
  }

  /**
   * 再向下找：本项目的目录结构是
   *   `汉化/_系统/发布副本/localization-projects/<repo>`（真正的译文仓库）
   *   `汉化/_系统/插件源码/handian`（插件仓库，不是译文仓库）
   * 两个都可能含 `.git`，所以**不能见一个就返回** —— 优先选根目录下
   * 有 `待审查`/`已上传`/`知识库` 的仓库，那才是 hd_changes 关心的译文快照。
   */
  const found           = []
  const walk = (dir        , depth        )       => {
    if (depth > 6) return
    let entries             
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    if (entries.some((e) => e.name === '.git')) found.push(dir)
    for (const e of entries) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name === '.git') continue
      walk(path.join(dir, e.name), depth + 1)
    }
  }
  walk(projectRootDir, 0)
  if (!found.length) return null
  const score = (root        )         => {
    let n = 0
    for (const marker of ['待审查', '已上传', '知识库', '待处理']) {
      if (fs.existsSync(path.join(root, marker))) n += 1
    }
    return n
  }
  const ranked = found.map((x) => ({ x, s: score(x) })).sort((a, b) => b.s - a.s)
  return ranked[0] .x
}

                        
                
                    
                                                               
                
                                  
                     
                      
                     
                    
                   
     
                       
    
                                               
     
                     
                                                                                    
                                                                                   
     
                                       
    
                                          
                                                         
     
                        
                       
                                          
 

/**
 * 默认知识库根：`~/.dsh/handian`（与 DSH 其它插件数据同处）。
 *
 * 2026-12-16：去掉写死的本机路径（`D:\Users\YHLX\...`）——
 * 插件要能公开发布，默认值必须是可移植的；真实位置由位置指针决定。
 */
const DEFAULT_KB_ROOT =
  path.join(os.homedir(), '.dsh', 'handian')

/** 位置来源与解析结果（`resolveLocation` 的返回值）。 */
                               
                     
                                          
                               
                     
                         
                             
                              
                            
 

/** 指针文件在**知识库根**下（不是 `.hd/` 里）——它必须在派生态搬走后仍找得到。 */
export function locationPointerFile(kbRoot        )         {
  return path.join(kbRoot, 'hd-location.json')
}

/**
 * 读指针。**容错**：文件不存在、读不了、JSON 坏了、路径不绝对——
 * 一律返回 null 让上层回退，绝不因为一个指针文件让知识库起不来。
 */
export function readLocationPointer(kbRoot        )                {
  const file = locationPointerFile(kbRoot)
  try {
    if (!fs.existsSync(file)) return null
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))                             
    const v = typeof data?.derivedRoot === 'string' ? data.derivedRoot.trim() : ''
    return v && path.isAbsolute(v) ? v : null
  } catch {
    return null
  }
}

/** 解析位置，带来源标记（三级优先级）。 */
export function resolveLocation(kbRoot        , config         = {})               {
  const pointerFile = locationPointerFile(kbRoot)
  const pointerValue = readLocationPointer(kbRoot)
  const configValue =
    typeof config.storageRoot === 'string' && config.storageRoot.trim()
      ? config.storageRoot.trim()
      : null

  if (configValue && path.isAbsolute(configValue)) {
    return {
      derivedRoot: configValue, source: 'config',
      pointerFile, pointerValue, configValue,
    }
  }
  if (pointerValue) {
    return {
      derivedRoot: pointerValue, source: 'pointer',
      pointerFile, pointerValue, configValue,
    }
  }
  return {
    derivedRoot: path.join(kbRoot, '.hd'), source: 'default',
    pointerFile, pointerValue, configValue,
  }
}

/**
 * 解析项目根（译文/待汉化所在的那一级）。
 *
 * 优先级：**显式配置 > 环境变量 > 位置指针 > 从 kbRoot 推导 > 当前工作目录**。
 *
 * 前三级是**解耦的关键** —— 有了它们，`kbRoot` 搬到任何地方都不会
 * 影响「项目在哪」。第四级是兼容旧行为（知识库在项目下时成立）；
 * 第五级是最后兜底，至少给出一个确定值而不是崩。
 *
 * 位置指针与 Python 侧 `_kbpath.py` **共用同一个文件**
 * （`<DSH_HOME>/handian-location.json`），这样两边解析结果一致。
 */
/**
 * 从 DSH 官方 `workspaceRegistry` 拿到的项目根（插件加载时探一次，之后同步读）。
 *
 * 为什么缓存而不是每次查：`registry.list()` 虽然是同步的，但**取服务需要 `ctx`**，
 * 而 `resolvePaths()` 是同步且不带 `ctx` 的（30+ 处调用）。所以在 `apply(ctx)` 里
 * 探一次、存成模块级变量，`resolvePaths` 直接读 —— 签名不变、没有异步传染。
 *
 * 实测（2026-10-27，本机 DSH 0.2.1-rc 系）：`ctx.get('workspaceRegistry')` **可用**，
 * `list()` 返回 2 个工作区（含本项目 `D:\...\汉化`），`resolveByPath` 也存在。
 */
let _wsProjectRoot                = null

/** 由 `apply(ctx)` 在插件加载时调用；传 null 表示不可用/不明确。 */
export function setWorkspaceProjectRoot(v               )       {
  _wsProjectRoot = v && v.trim() !== '' ? v.trim() : null
}

/**
 * 读出当前缓存的工作区项目根。
 *
 * **生产路径不直接调它**（`resolveProjectRoot` 内部直接读 `_wsProjectRoot`）——
 * 它的用途是**测试**：先 `get` 存下旧值，改完再 `set` 回去，
 * 避免测试之间全局状态串味。所以看上去「宿主里没人调」，也别删。
 */
export function getWorkspaceProjectRoot()                {
  return _wsProjectRoot
}

/**
 * 从工作区列表里挑「最可能是本项目」的那一个。
 *
 * 判据（按可靠度）：
 *   1. 路径是**当前进程 cwd 的前缀**（会话在哪个工作区里跑）
 *   2. 路径下**确实有 `待处理/` 或 `待汉化/`**（是汉化项目而不是别的工作区）
 *   3. 只有一个候选时就用它
 *
 * 都不满足就返回 null —— **宁可回退到指针/推导，也不要瞎猜**。
 */
export function pickWorkspaceRoot(
  list                           ,
  cwd         = process.cwd(),
)                {
  const paths = list
    .map((w) => (typeof w?.path === 'string' ? w.path.trim() : ''))
    .filter((p) => p !== '')
  if (!paths.length) return null
  const norm = (s        )         => s.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const c = norm(cwd)
  // ① cwd 前缀匹配
  const byCwd = paths.filter((p) => c === norm(p) || c.startsWith(norm(p) + '/'))
  const cands = byCwd.length ? byCwd : paths
  // ② 看是不是汉化项目
  const looksProject = cands.filter((p) =>
    fs.existsSync(path.join(p, '汉化成果')) || fs.existsSync(path.join(p, '待汉化')) ||
    fs.existsSync(path.join(p, '待处理')) ||
    fs.existsSync(path.join(p, '待校正')) ||
    fs.existsSync(path.join(p, '原始文件')) || fs.existsSync(path.join(p, '待审查')) ||
    fs.existsSync(path.join(p, '已上传')))
  if (looksProject.length === 1) return looksProject[0] 
  if (looksProject.length > 1) return looksProject.sort((a, b) => b.length - a.length)[0] 
  // ③ 只有一个候选
  if (cands.length === 1) return cands[0] 
  return null
}

/**
 * 解析项目根（译文/待汉化所在的那一级）。
 *
 * 优先级：**显式配置 > 环境变量 > 位置指针 > DSH 工作区 > 从 kbRoot 推导 > 当前工作目录**。
 *
 * 为什么指针排在「工作区」前面：**数据放哪是刻意的选择**（可能搬到 `~/.dsh/handian`），
 * 而「项目在哪」是事实。指针同时记着这两个，所以它更权威；
 * 工作区只在**没有指针**（新装、指针丢了）时兜底 —— 那时靠 DSH 告诉我们项目在哪。
 */
export function resolveProjectRoot(
  kbRoot        ,
  config         = {},
  /**
   * `kbRoot` 是否是**调用方显式给的**（而不是从指针/默认来的）。
   *
   * 为什么需要：指针是**全局**的（`~/.dsh/handian-location.json`）。
   * 如果调用方明确传了 `kbRoot`（测试、迁移预检、多库切换），
   * 那 `projectRoot` 就该从**它**推导 —— 否则全局指针会把项目根指到别处，
   * 测试就会读到真实项目的数据（实测踩过：`modscan` 期望 2 个文件却拿到 12 个）。
   */
  explicitKb = false,
)                                                       {
  const cfg = typeof config.projectRoot === 'string' ? config.projectRoot.trim() : ''
  if (cfg) return { root: cfg, source: 'config' }
  const env = typeof process.env['HD_PROJECT_ROOT'] === 'string'
    ? process.env['HD_PROJECT_ROOT'].trim() : ''
  if (env) return { root: env, source: 'env' }
  // 指针 / 工作区只在**没显式指定 kbRoot** 时才作数
  if (!explicitKb) {
    const ptr = readProjectRootPointer()
    if (ptr) return { root: ptr, source: 'pointer' }
    // 没有指针 → 问 DSH 的工作区（插件加载时缓存下来的）
    if (_wsProjectRoot && fs.existsSync(_wsProjectRoot)) {
      return { root: _wsProjectRoot, source: 'workspace' }
    }
  }
  // 旧行为：知识库在项目下 → 上一级就是项目根。
  // 只在**推导结果确实像个项目**（含待汉化/知识库 之一）时才用，
  // 否则说明 kbRoot 已被配到别处，推导会指错。
  const derived = path.dirname(kbRoot)
  const looksLikeProject =
    fs.existsSync(path.join(derived, '汉化成果')) ||
    fs.existsSync(path.join(derived, '待汉化')) ||
    fs.existsSync(path.join(derived, '待处理')) ||
    fs.existsSync(path.join(derived, '待校正')) ||
    fs.existsSync(path.join(derived, '原始文件')) ||
    fs.existsSync(path.join(derived, '待审查')) ||
    fs.existsSync(path.join(derived, '已上传')) ||
    fs.existsSync(path.join(derived, '知识库'))
  if (looksLikeProject) return { root: derived, source: 'derived' }
  // 兜底：会话/进程的当前目录
  return { root: process.cwd(), source: 'cwd' }
}

/**
 * 读位置指针里的 `projectRoot`。
 *
 * 与 Python 侧 `_kbpath.py` 读的是**同一个文件**，有两个字段：
 *   `kbRoot`      —— 知识库在哪（Python 侧用）
 *   `projectRoot` —— 项目在哪（两边都用；TS 侧这里是主用途）
 *
 * 容错：文件不存在/坏 JSON/字段为空 → 一律 null，让上层回退。
 */
export function readProjectRootPointer()                {
  try {
    const file = path.join(dshHome(), 'handian-location.json')
    if (!fs.existsSync(file)) return null
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))                             
    const v = typeof data?.projectRoot === 'string' ? data.projectRoot.trim() : ''
    return v === '' ? null : v
  } catch {
    return null
  }
}

/** DSH 数据根（与 Python 侧 `_kbpath.DSH_HOME` 同规则）。 */
export function dshHome()         {
  const env = typeof process.env['DSH_HOME'] === 'string' ? process.env['DSH_HOME'].trim() : ''
  return env !== '' ? env : path.join(os.homedir(), '.dsh')
}

/**
 * 读位置指针里的 `kbRoot`（知识库数据在哪）。
 *
 * 与 Python 侧 `_kbpath.py` 读的是**同一个文件**。
 * 容错：文件不存在 / 坏 JSON / 字段为空 / 路径不存在 → 一律 null 让上层回退。
 *
 * ⚠️ 必须校验**路径真的存在**：指针里写了个不存在的路径时，
 * 若照用会「打开一个空库」——审核队列、版本、指纹全部看不见，
 * 而且看起来像数据丢了。宁可回退到默认，也不要静默开空库。
 */
export function readKbRootPointer()                {
  try {
    const file = path.join(dshHome(), 'handian-location.json')
    if (!fs.existsSync(file)) return null
    const data = JSON.parse(fs.readFileSync(file, 'utf8'))                        
    const v = typeof data?.kbRoot === 'string' ? data.kbRoot.trim() : ''
    if (v === '') return null
    return fs.existsSync(v) ? v : null
  } catch {
    return null
  }
}

/**
 * 解析全部路径。
 */
export function resolvePaths(config         = {})        {
  // kbRoot 优先级：配置 > 环境变量 > **位置指针** > 内置默认。
  // 指针这一级是 C 步（数据搬到 ~/.dsh/handian）的关键 —— 没有它，
  // 指针写了也不会生效，数据看着搬了其实还开旧库（实测踩过）。
  const cfgKb = typeof config.kbRoot === 'string' ? config.kbRoot.trim() : ''
  const envKb = typeof process.env['HD_KB_ROOT'] === 'string' ? process.env['HD_KB_ROOT'].trim() : ''
  const explicitKb = cfgKb !== '' || envKb !== ''
  const kbRoot = cfgKb || envKb || readKbRootPointer() || DEFAULT_KB_ROOT
  const loc = resolveLocation(kbRoot, config)
  const derivedDir = loc.derivedRoot
  // SQLite 落在 `database/` 子目录：
  // 根目录留给清单与设置，数据文件集中一处，备份/迁移时边界更清楚。
  const databaseDir = path.join(derivedDir, 'database')
  const pr = resolveProjectRoot(kbRoot, config, explicitKb)

  return {
    kbRoot,
    projectRoot: pr.root,
    projectRootSource: pr.source,
    gitRoot: resolveGitRoot(config, pr.root),
    derivedDir,
    databaseDir,
    dbPath: path.join(databaseDir, 'handian.db'),
    manifestPath: path.join(derivedDir, 'sources.yml'),
    versionsDir: path.join(derivedDir, 'versions'),
    backupsDir: path.join(derivedDir, 'backups'),
    reviewDir: path.join(derivedDir, 'review'),
    source: loc.source,
  }
}

/** 确保派生目录存在。 */
export function ensureDirs(p       )       {
  for (const dir of [
    p.derivedDir, p.databaseDir, p.versionsDir, p.backupsDir, p.reviewDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true })
  }
}

/**
 * 旧布局迁移：`<derivedDir>/handian.db` → `<derivedDir>/database/handian.db`。
 *
 * **为什么需要它**：v0.3 之前 DB 直接放在派生态根下。改成子目录后，
 * 若不搬，老用户（也就是本项目）会「打开一个空库」——**全部审核队列、
 * 增量指纹、版本快照、任务记录都会看不见**，而它们看起来像丢了。
 *
 * **安全要求**（搬库不能丢数据）：
 *   1. 只在**新位置不存在**时才搬
 *   2. 先复制再核对（用 SQLite 自己读，比文件大小可靠）
 *   3. 核对不过就删掉新文件、保留旧的，并报错
 *   4. 旧的 **不删**（改名留档），确认无问题后可手工清理
 */
export function migrateDbLayout(p       )   
                
              
            
                                 
                 
  {
  const from = path.join(p.derivedDir, 'handian.db')
  const to = p.dbPath
  const out = { moved: false, from, to, reason: '' }

  if (!fs.existsSync(from)) return { ...out, reason: '旧位置没有数据库，无需迁移' }
  if (fs.existsSync(to)) return { ...out, reason: '新位置已有数据库，跳过（不会覆盖）' }

  try {
    fs.mkdirSync(p.databaseDir, { recursive: true })
    // WAL 模式下的两个旁挂文件也要一起搬，否则新库可能看到旧内容
    for (const suffix of ['', '-wal', '-shm']) {
      const s = from + suffix
      if (fs.existsSync(s)) fs.copyFileSync(s, to + suffix)
    }
  } catch (e) {
    return { ...out, reason: `复制失败：${(e         ).message}` }
  }
  return { ...out, moved: true, reason: '已复制到新位置（旧文件保留，未删除）' }
}

/**
 * 项目根（译文/待汉化所在的那一级）。
 *
 * **首选已解析的值**（`resolvePaths()` 时确定，见 `resolveProjectRoot`）。
 *
 * ⚠️ 为什么要带降级：测试与调用方可能**手工构造 `Paths` 对象**
 * （只给 `kbRoot`/`dbPath` 几个字段），那时 `projectRoot` 是 undefined。
 * 直接返回 undefined 会让 `path.join(undefined, '待审查')` 抛错，
 * 或更糟 —— 静默拼出 `汉化成果` 这样的相对路径。
 * 所以缺字段时退回旧行为推导，保证「老用法仍工作」。
 */
export function projectRoot(p       )         {
  if (typeof p.projectRoot === 'string' && p.projectRoot !== '') return p.projectRoot
  return path.dirname(p.kbRoot)
}

/** 当前时间 ISO 串。 */
export function nowIso()         {
  return new Date().toISOString()
}

export { os, path, fs }
