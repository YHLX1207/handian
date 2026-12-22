/**
 * command —— `/hd`：用路径唤醒汉典工作模式。
 *
 * 设计（2026-12-16 按用户最终意图重写）
 * -----------------------------------
 * 用户要的是：
 *   **`/hd <路径>` 让当前会话的 agent 自动使用并维护汉典**，处理该路径上的
 *   全部工作（翻译 / 润色 / 校对 / 维护），且**不影响其他会话**。
 *
 * 所以命令只做三件事：
 *   1. 解析路径（活种由路径决定）并写入会话日志 → 工具可见、协议注入；
 *   2. 把「工作指令」steer 给当前会话的 agent，让它开始干活；
 *   3. 提供 off / status / 快速 控制。
 *
 * 注意：这里**不启动任何后台任务**。执行者永远是当前会话的 agent；
 * 汉典提供工具、协议、门禁与记账。
 *
 * 隔离：命令只在汉化项目内的会话注册（`agent.ctx`），别的项目看不到 `/hd`。
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
                                       
import {
  COMMAND_ALIAS, renderActivationState,
  classifyTarget, getActivation, parseScope, resolveScope, resolveUserPath,
                 
} from './activation.js'
import { runAuto } from './automode.js'

                              
                    
                           
 

/** 「快速」子命令的关键字（中英都收，都小写比较）。 */
const QUICK_WORDS = new Set(['快速', '快', 'quick', 'auto'])

/** 命令帮助文本。**刻意简短**：命令输出不进模型，但也不该刷屏。 */
export function helpText()         {
  return [
    '汉典工作模式：/hd <路径> [说明]',
    '',
    '路径支持绝对路径、相对路径（相对项目根或会话 cwd）、~ 与引号：',
    `  /${COMMAND_ALIAS} 待处理/新译/3830500541.json`,
    `  /${COMMAND_ALIAS} 待处理/回流/3830500541.json   （旧翻译回流）`,
    `  /${COMMAND_ALIAS} "D:/项目/汉化/待处理/新译/3830500541.json"`,
    `  /${COMMAND_ALIAS} 待审查/新译/2459400130.json 重点看直译腔`,
    `  /${COMMAND_ALIAS} "待处理/新译/a.json" "待处理/新译/b.json" "待处理/新译/c.json"`,
    '  （多个路径 → 按顺序建立任务列表，一次处理一个）',
    `  /${COMMAND_ALIAS} 待处理`,
    `  /${COMMAND_ALIAS} 待审查`,
    `  /${COMMAND_ALIAS} 维护`,
    '',
    `控制：/${COMMAND_ALIAS} off 关闭　｜　/${COMMAND_ALIAS} status 状态`,
    `零 token 快路：/${COMMAND_ALIAS} 快速 <文件>`,
    '',
    '未唤醒时 hd_* 工具不存在，也不注入工作协议；其他会话不受影响。',
  ].join('\n')
}

/** 把 `"路径"` 去掉引号。 */
export function cleanPath(raw        )         {
  let s = String(raw ?? '').trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1)
  }
  return s.trim()
}

/** `/hd` 输入解析结果。 */
                                
                                                    
                                  
               
                      
               
                 
                        
                   
                
 

export function parseCommandInput(rawInput        , projectRoot = '', cwd = '')                {
  const raw = String(rawInput ?? '').trim()
  if (!raw) return { kind: 'help' }
  const first = raw.split(/\s+/)[0] ?? ''
  const rest = raw.slice(first.length).trim()
  const word = first.toLowerCase()

  if (word === 'off') return { kind: 'off' }
  if (word === 'status') return { kind: 'status' }
  if (word === 'help' || word === '?' || word === '？') return { kind: 'help' }

  if (QUICK_WORDS.has(word)) {
    // 快速模式：只做确定性修正，不调模型。
    const write = /\s(写入|write)\s*$/.test(rest)
    const trimmed = write ? rest.replace(/\s(写入|write)\s*$/, '').trim() : rest
    const file = cleanPath(trimmed)
    if (!file) return { kind: 'quick', error: '「快速」要跟一个文件路径' }
    return { kind: 'quick', file, write }
  }

  // 其余当任务：若开头是路径/维护词，记录范围；否则是自然语言任务。
  const scope = parseScope(raw, projectRoot, cwd)
  return { kind: 'task', text: raw, scope }
}

/** 构造模型可见的用户消息（等价 createUserMessage：补 id/role）。 */
export function buildUserMessage(text        )                          {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'user' },
  }
}

const KIND_ACTION                                    = {
  translate: '翻译这个文件（空缺条目补译，已译的按规范校对）',
  proofread: '校对并润色这个成果文件（不要新增无关内容）',
  batch: '处理这个目录下的全部文件',
  queue: '按任务列表依次处理这些文件（一次一个，不并行）',
  maintain: '维护汉典本身（体检、补档案含核心设定、术语回流、知识沉淀）',
  auto: '按路径内容判断该做什么',
}

const TARGET_LABEL                         = {
  translate: '翻译',
  proofread: '校对/润色',
  auto: '自动判断',
  batch: '目录',
}

/**
 * 交给当前会话 agent 的工作指令。
 *
 * **刻意短**：流程细节在注入的工作协议里，这里只给目标、活种和说明。
 * 不把规则堆进消息，避免推高缓存未命中的代价。
 */
export function buildWorkMessage(scope                       , text        , p       )         {
  const lines           = ['【汉典工作模式】']
  if (scope?.targets?.length) {
    lines.push(`工作范围：${scope.targets.length} 个文件（任务队列）`)
    lines.push(`活种：${KIND_ACTION.queue}`)
    lines.push('')
    lines.push(`任务列表（按顺序逐个处理）：`)
    scope.targets.forEach((t, i) => {
      lines.push(`  ${i + 1}. [${TARGET_LABEL[classifyTarget(t)] ?? '自动判断'}] ${t}`)
    })
    lines.push('')
    lines.push('执行要求：**一次只处理一个文件**；当前文件走完 `hd_prep` → 翻译/校对 → 门禁 → 写 `待审查` → 自检，')
    lines.push('并确认 `check.py` 零 error 后，才进入下一个。**不要并行、不要跳步、不要为赶进度降低质量**。')
    lines.push('某个文件门禁不过：不要写盘，记录原因并继续下一个；最后统一报告失败项与待人工项。')
  } else if (scope && scope.target) {
    lines.push(`工作范围：${scope.target}`)
    lines.push(`活种：${KIND_ACTION[scope.kind]}`)
  } else {
    lines.push(`任务：${text}`)
  }
  if (scope?.note) lines.push(`说明：${scope.note}`)
  lines.push('')
  lines.push(`按注入的「汉典工作协议」执行：先 hd_prep 取上下文，处理完做门禁与维护，最后报告。`)
  lines.push(`（项目根：${p.projectRoot}。产出只写 待审查，不要动 已上传。）`)
  return lines.join('\n')
}

/**
 * 校验路径是否存在。
 *
 * 支持绝对路径、相对路径（相对 projectRoot 或会话 cwd）、`~` 展开、引号。
 */
function listJsonFiles(dir        )           {
  return fs.readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.json'))
    .sort()
    .map((f) => path.join(dir, f))
}

/**
 * 展开目录为文件列表。
 *
 * `待处理/` 是统一入口，内部按 `新译` → `回流` 的顺序展开；
 * 其它目录（含旧路径兼容 junction）只读自己这一层。
 */
function expandDirectory(abs        )           {
  if (path.basename(abs) === '待处理' || path.basename(abs) === '待审查') {
    const out           = []
    for (const lane of ['新译', '回流']) {
      const laneDir = path.join(abs, lane)
      if (fs.existsSync(laneDir) && fs.statSync(laneDir).isDirectory()) {
        out.push(...listJsonFiles(laneDir))
      }
    }
    return out.length ? out : listJsonFiles(abs)
  }
  return listJsonFiles(abs)
}

export function resolveTarget(
  target        ,
  projectRoot        ,
  cwd = '',
)                                   {
  const bases = [projectRoot, cwd].filter((d) => typeof d === 'string' && d.trim() !== '')
  if (bases.length === 0) bases.push(process.cwd())
  for (const base of bases) {
    const abs = resolveUserPath(target, base)
    if (abs && fs.existsSync(abs)) return { abs, exists: true }
  }
  return { abs: resolveUserPath(target, bases[0]), exists: false }
}

/**
 * 旧注册的注销函数挂在 `agent.ctx` 上（`Symbol.for`，跨模块重载可找回）。
 *
 * 为什么需要它（2026-12-16 踩到的真实 bug）：
 * `/hd` 注册在 `agent.ctx`（会话作用域），而 DSH 的规则是「插件卸载不会清理
 * agent 作用域注册」。于是插件 HMR 重载后：
 *   · 旧一代 `/hd` 处理器仍留在已存在的会话里（跑的是旧代码）；
 *   · 新一代又不会对已存在的 agent 重发 `agent/created` → 永远不补注册；
 *   · 同名命令再次注册会抛 "already registered"。
 * 结果：用户看到的是**旧版路径解析**（带引号的绝对路径被拼到项目根后面）。
 * 修法：每次注册前先注销旧注册，并让插件加载时对已存在 agent 补注册。
 */
const CMD_DISPOSE = Symbol.for('handian.command.dispose')

/** 注销上一次挂在这个 ctx 上的 `/hd`（没有就什么也不做）。 */
function disposePreviousCommand(ctx         )       {
  try {
    const prev = (ctx                           )[CMD_DISPOSE]
    if (typeof prev === 'function') (prev              )()
    else if (Array.isArray(prev)) for (const f of prev) if (typeof f === 'function') f()
    delete (ctx                           )[CMD_DISPOSE]
  } catch { /* 旧注册清不掉不阻塞新注册 */ }
}

/**
 * 注册命令。
 *
 * 生产路径传 `agent.ctx`（会话作用域），见 `index.ts`；这样别的项目看不到 `/hd`。
 * 重复调用是安全的：会先注销上一次的注册（见 `CMD_DISPOSE` 注释）。
 */
export function registerHandianCommand(hostCtx         , deps             )       {
  const ctx = hostCtx     
                                                                  
                                                         
   
  const log = deps.log ?? (() => {})
  disposePreviousCommand(ctx)
  if (typeof ctx.inject !== 'function') return

  ctx.inject(['commands'], (sub) => {
    const commands = (sub                                                             ).commands
      ?? ctx.commands
    if (!commands || typeof commands.register !== 'function') {
      log('commands 服务不可用，/hd 未注册')
      return
    }

    const disposers                    = []
    const register = (name        , description        )       => {
      const dispose = commands.register({
        name,
        description,
        input: { hint: '<路径> [说明] ｜ 维护 ｜ off ｜ status ｜ 快速 <文件>' },
        handler: async ({ agent, rawInput }                                       ) => {
          const a = agent                                                                              
          try {
            const p = deps.paths()
            const cwdRaw = a?.session?.header?.cwd
            const cwd = typeof cwdRaw === 'string' ? cwdRaw : ''
            const parsed = parseCommandInput(String(rawInput ?? ''), p.projectRoot, cwd)
            switch (parsed.kind) {
              case 'off':
                return { kind: 'success', text: '汉典已关闭（本会话）。hd_* 工具已移除。' }

              case 'status': {
                const state = getActivation(agent)
                const resolved = resolveScope(state, p.projectRoot, cwd)
                return {
                  kind: 'success',
                  text: renderActivationState({ ...state, scope: resolved ?? state.scope }, p),
                }
              }

              case 'help':
                return { kind: 'success', text: helpText() }

              case 'quick': {
                if (parsed.error) return { kind: 'error', text: parsed.error }
                // 快速模式同样支持绝对/相对/~/引号路径
                const { abs, exists } = resolveTarget(parsed.file , p.projectRoot, cwd)
                if (!exists) return { kind: 'error', text: `路径不存在：${abs}` }
                const out = await runAuto(
                  p,
                  { file: abs, dryRun: !parsed.write },
                )
                const body = out.text.length > 6000
                  ? out.text.slice(0, 6000) + '\n…（已截断）'
                  : out.text
                return {
                  kind: 'success',
                  text: (parsed.write ? '已写入 待审查。\n\n' : '预演，未写盘。\n\n') + body,
                }
              }

              case 'task': {
                // 路径校验 + 批量任务展开。
                // 多个文件 / 一个目录 → 有序任务列表；不要只取第一个路径。
                let scope = parsed.scope
                if (scope && (scope.targets?.length || scope.target)) {
                  const rawTargets = scope.targets?.length ? scope.targets : [scope.target]
                  const resolved           = []
                  const seen = new Set        ()
                  for (const rawTarget of rawTargets) {
                    const { abs, exists } = resolveTarget(rawTarget, p.projectRoot, cwd)
                    if (!exists) {
                      return { kind: 'error', text: `路径不存在：${abs}` }
                    }
                    let files          
                    try {
                      files = fs.statSync(abs).isDirectory()
                        ? expandDirectory(abs)
                        : [abs]
                    } catch {
                      return { kind: 'error', text: `无法读取路径：${abs}` }
                    }
                    if (!files.length) {
                      return { kind: 'error', text: `目录里没有可处理的 .json：${abs}` }
                    }
                    for (const f of files) {
                      const key = f.replace(/\\/g, '/').toLowerCase()
                      if (seen.has(key)) continue
                      seen.add(key)
                      resolved.push(f)
                    }
                  }
                  if (resolved.length > 200) {
                    return {
                      kind: 'error',
                      text: `任务列表过长（${resolved.length} 个）。请分批处理，每批不超过 200 个。`,
                    }
                  }
                  scope = resolved.length > 1
                    ? { ...scope, target: resolved[0] , targets: resolved, kind: 'queue' }
                    : { ...scope, target: resolved[0] , targets: undefined, kind: classifyTarget(resolved[0] ) }
                }
                const message = buildWorkMessage(scope, parsed.text ?? '', p)
                if (typeof a?.steer !== 'function') {
                  return {
                    kind: 'success',
                    text: '汉典已唤醒。宿主没有 steer 接口，请把工作指令直接发给我。',
                  }
                }
                a.steer(buildUserMessage(message))
                const label = scope?.targets?.length
                  ? `任务列表：${scope.targets.length} 个文件`
                  : scope?.target
                    ? `工作范围：${scope.target}`
                    : '自然语言任务'
                return {
                  kind: 'success',
                  text: `汉典已唤醒（本会话），已把工作指令交给 agent。\n${label}`,
                }
              }
            }
          } catch (e) {
            return { kind: 'error', text: String((e         ).message ?? e).slice(0, 300) }
          }
        },
      })
      if (typeof dispose === 'function') disposers.push(dispose)
    }

    const safeRegister = (name        , description        )       => {
      try {
        register(name, description)
      } catch (e) {
        // 重名：多半是该会话挂着**旧一代**注册（旧代码没存 disposer，清不掉）。
        // 不静默吞掉——明确告诉日志，便于判断「需新开会话 / 重启 DSH」。
        log(`/${name} 注册失败（${String((e         ).message ?? e).slice(0, 120)}）；` +
          '该会话可能仍挂着旧版处理器，新开会话或重启 DSH 后生效')
      }
    }
    safeRegister(COMMAND_ALIAS, '用路径唤醒汉典工作模式（按需启用；不唤醒时不加载工具、不注入协议）')
    // 只注册 /hd：用户明确要求只用短命令名（/handian 已移除，不再注册）
    ;(ctx                           )[CMD_DISPOSE] = disposers
    log(`已注册 /${COMMAND_ALIAS}`)
  })
}
