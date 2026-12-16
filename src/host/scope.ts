/**
 * 作用域解析：从**执行上下文**反查会话工作目录，而不是让调用方传参。
 *
 * 为什么必须这样（借 KnowHub 的铁律）
 * ----------------------------------
 * 如果工具接受调用方传入的「作用域/知识库」参数，那么一个被注入的、
 * 或行为异常的 agent 就能通过伪造参数读到别的项目知识。
 * 正确做法：作用域只由服务端从 `exec.agent.session.header.cwd` 推导。
 *
 * **fail-closed**（2026-10-27 改）
 * -------------------------------
 * 早期版本在「拿不到 cwd」时返回 `insideKb: true` —— 那是 **fail-open**：
 * 判定失败被当成「放行」。KnowHub 的 `scope.ts` 顶部写得很明确：
 *
 *   > 反查失败时只保留 user:* 作用域，绝不放宽到「所有工作区」。
 *
 * 现在照做：**判定不了就不许写**。读仍然允许（读错了顶多多看到点东西，
 * 写错了会污染知识库——两者风险不对等）。
 *
 * 单库单人的场景下这个风险本来很低，但默认姿态必须是收紧的：
 * 将来接第二个知识库时，这个默认值就是第一道防线。
 */
import fs from 'node:fs'
import { projectRoot, type Paths } from './paths.ts'

export interface ScopeInfo {
  /** 会话工作目录（realpath 后）；拿不到时为空串。 */
  cwd: string
  /** 该目录是否落在**本项目**（知识库根 或 项目根）覆盖范围内。**判定不了时为 false**。 */
  insideKb: boolean
  /** 是否允许写操作。与 `insideKb` 同值——作用域不明就不给写。 */
  writable: boolean
  /** 可访问的知识库根列表（当前只有本库）。 */
  scopeKeys: string[]
  /** 解析依据，用于诊断与错误信息。 */
  note: string
}

/** 从工具执行上下文里取 cwd。不同版本字段位置可能不同，都试一遍。 */
export function cwdFromExec(exec: unknown): string {
  const e = exec as Record<string, unknown> | undefined
  const candidates: unknown[] = [
    (e?.agent as Record<string, unknown> | undefined)?.session,
    (e?.session as Record<string, unknown> | undefined),
    e,
  ]
  for (const c of candidates) {
    const header = (c as Record<string, unknown> | undefined)?.header as
      | Record<string, unknown>
      | undefined
    const cwd = header?.cwd ?? (c as Record<string, unknown> | undefined)?.cwd
    if (typeof cwd === 'string' && cwd.trim()) return cwd.trim()
  }
  return ''
}

/**
 * 解析作用域。
 *
 * 三种情况：
 *   1. 拿不到 cwd → **不放行**（fail-closed），note 说明原因
 *   2. cwd 在库内 → 放行，可写
 *   3. cwd 在库外 → **不放行**（只读），note 说明越界
 *
 * 注意：调用方**不能**通过传参扩大范围——本函数只认执行上下文。
 */
export function resolveScope(exec: unknown, p: Paths): ScopeInfo {
  const raw = cwdFromExec(exec)
  if (!raw) {
    return {
      cwd: '',
      insideKb: false,
      writable: false,
      scopeKeys: [p.kbRoot],
      note: '宿主未提供执行上下文（拿不到会话 cwd），按 fail-closed 处理，只读不放行',
    }
  }
  let real = raw
  try {
    real = fs.realpathSync(raw)
  } catch {
    // 目录不存在：仍按原字符串比较，但结果同样不放行
  }
  const norm = (s: string): string => {
    const unified = String(s).replace(/\\/g, '/').replace(/\/+$/, '')
    try { return fs.realpathSync(unified).replace(/\\/g, '/').replace(/\/+$/, '') } catch { return unified }
  }
  const c = norm(real)

  /**
   * ⚠️ **必须同时认 `projectRoot`**（2026-10-29 修）。
   *
   * 数据搬到 `~/.dsh/handian` 后，`kbRoot`（C 盘）与项目根（D 盘）分处两地，
   * 只比 `kbRoot` 的话**正在做汉化的会话**也判成「库外」——
   * 于是 `hd_propose` 这类写工具在项目里反而被拒（实测被逼走 HTTP 接口）。
   *
   * 正确语义是「**本项目**的会话」：cwd 在知识库内（维护数据）**或**在项目内（做翻译）
   * 都算。判定仍然 fail-closed：两个根都比不上就不放行。
   */
  const roots = [p.kbRoot, projectRoot(p)].map(norm).filter(Boolean)
  const hit = roots.find((root) => c === root || c.startsWith(root + '/'))
  const inside = hit !== undefined
  return {
    cwd: real,
    insideKb: inside,
    writable: inside,
    scopeKeys: [p.kbRoot],
    note: inside
      ? '会话目录在本项目范围内'
      : `会话目录不在本项目范围内（${real}），按 fail-closed 处理，只读不放行`,
  }
}

/**
 * 拒绝写操作时抛的错。
 *
 * 错误信息**带可操作建议**（借 KnowHub 的 `truncationMessage` 写法）：
 * 不是干巴巴一句「不允许」，而是告诉调用方下一步该做什么。
 */
export class ScopeError extends Error {
  code = 'SCOPE_FORBIDDEN'
  status = 403
  constructor(scope: ScopeInfo, action: string) {
    super(
      `不能执行「${action}」：${scope.note}。\n` +
      '下一步：请在已注册的工作区内发起会话（会话 cwd 随会话头冻结，解析不出时不放行）；' +
      '或改用汉典自己的入口：侧栏「汉典」面板（审核/编辑都在里面），' +
      '或让 agent 调 hd_review（审批队列）/ hd_prep（动译文文件前的上下文包）。',
    )
  }
}

/** 写操作前调用；不可写就抛带建议的错。 */
export function assertWritable(scope: ScopeInfo, action: string): void {
  if (!scope.writable) throw new ScopeError(scope, action)
}
