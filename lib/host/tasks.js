/**
 * 任务：长操作的状态、进度、日志、取消、重试。
 *
 * 为什么进程内也要任务系统
 * ------------------------
 * 体检要扫 2 万条目，面板需要「进度条 + 日志 + 可取消」。
 * 即使跑在同一个进程里，也要有可查询的状态——否则面板只能干等。
 *
 * 崩溃恢复：任务状态落 SQLite，进程重启后 `recoverStale()` 把
 * 遗留的 running 标成 interrupted，而不是永远卡在「进行中」。
 */
import crypto from 'node:crypto'
                                    

export class TaskError extends Error {}

                       
            
              
                                                                                     
                  
               
               
                                
                
                                              
                 
                 
                   
                   
 

function nowIso()         {
  return new Date().toISOString()
}

function rowToTask(row                         )       {
  return {
    id: String(row.id),
    kind: String(row.kind),
    status: String(row.status)                  ,
    progress: Number(row.progress ?? 0),
    stage: String(row.stage ?? ''),
    error: String(row.error ?? ''),
    input: JSON.parse(String(row.input ?? '{}'))                           ,
    result: String(row.result ?? ''),
    logs: JSON.parse(String(row.logs ?? '[]'))                ,
    retryOf: String(row.retry_of ?? ''),
    attempt: Number(row.attempt ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

/** 建任务。 */
export function createTask(
  db    ,
  kind        ,
  input                          = {},
)       {
  const id = 'task_' + crypto.randomBytes(5).toString('hex')
  const at = nowIso()
  db.prepare(
    `INSERT INTO tasks (id, kind, status, progress, stage, error, input, result, logs,
                        retry_of, attempt, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(id, kind, 'queued', 0, '', '', JSON.stringify(input), '', '[]', '', 1, at, at)
  return getTask(db, id)        
}

/** 取任务。 */
export function getTask(db    , id        )              {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id)   
                             
               
  return row ? rowToTask(row) : null
}

/** 列任务。 */
export function listTasks(db    , limit = 20)         {
  return (db
    .prepare('SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?')
    .all(limit)                                  ).map(rowToTask)
}

function update(db    , id        , patch                         )       {
  const keys = Object.keys(patch)
  if (!keys.length) return
  const sets = keys.map((k) => `${k} = ?`).join(', ')
  db.prepare(`UPDATE tasks SET ${sets}, updated_at = ? WHERE id = ?`).run(
    ...keys.map((k) => patch[k]                   ),
    nowIso(),
    id,
  )
}

/** 记日志（同时更新进度）。 */
export function logTask(db    , id        , message        , progress         )       {
  const t = getTask(db, id)
  if (!t) return
  const logs = [...t.logs, { at: nowIso(), message }].slice(-200)
  const patch                          = { logs: JSON.stringify(logs), stage: message }
  if (typeof progress === 'number') patch.progress = Math.max(0, Math.min(100, progress))
  update(db, id, patch)
}

/** 标为运行中。 */
export function startTask(db    , id        )       {
  update(db, id, { status: 'running', progress: 0 })
}

/** 标为成功。 */
export function finishTask(db    , id        , result         )       {
  update(db, id, {
    status: 'succeeded', progress: 100, result: JSON.stringify(result ?? null),
  })
}

/** 标为失败。 */
export function failTask(db    , id        , error        )       {
  update(db, id, { status: 'failed', error })
}

/** 请求取消（置标记，由执行体自己检查）。 */
export function cancelTask(db    , id        )          {
  const t = getTask(db, id)
  if (!t) return false
  if (t.status === 'queued' || t.status === 'running') {
    update(db, id, { status: 'cancelled', error: '用户取消' })
    return true
  }
  return false
}

/** 执行体应定期调用；返回 true 表示已被取消，应当中止。 */
export function isCancelled(db    , id        )          {
  const t = getTask(db, id)
  return !t || t.status === 'cancelled'
}

/**
 * 重试：**另起新任务**并记谱系，不覆盖历史。
 * 这样能看出「重试过几次」，也保住原来失败的原因。
 */
export function retryTask(db    , id        )       {
  const old = getTask(db, id)
  if (!old) throw new TaskError(`没有任务 ${id}`)
  if (old.status === 'queued' || old.status === 'running') {
    throw new TaskError(`任务 ${id} 正在运行，不能重试`)
  }
  const next = createTask(db, old.kind, old.input)
  update(db, next.id, { retry_of: id, attempt: old.attempt + 1 })
  logTask(db, next.id, `重试自 ${id}（第 ${old.attempt + 1} 次尝试）`)
  return getTask(db, next.id)        
}

/**
 * 崩溃恢复：把遗留的 running 标成 interrupted。
 *
 * 只该在进程启动时跑一次——否则会把刚建、还没来得及起跑的 queued
 * 任务也误判成中断。
 */
export function recoverStale(db    )         {
  const rows = db
    .prepare("SELECT id FROM tasks WHERE status = 'running'")
    .all()                         
  for (const r of rows) {
    update(db, r.id, { status: 'interrupted', error: '进程重启，任务中断' })
  }
  return rows.length
}

/**
 * 任务句柄：给执行体上报进度、查取消、收尾。
 *
 * 为什么要这层封装：直接调 `logTask(db, id, ...)` 要求执行体自己记住 `db` 与 `id`，
 * 而且要自己保证「成功必须 finish、异常必须 fail」—— 漏一个就会留下
 * 永远 `running` 的假任务（正是 `recoverStale` 要收拾的那种烂摊子）。
 */
                             
            
                             
                                                   
                                     
                          
              
                                   
                      
                               
 

/** 建任务并立即标为运行中，返回句柄。 */
export function beginTask(
  db    ,
  kind        ,
  input                          = {},
)             {
  const t = createTask(db, kind, input)
  startTask(db, t.id)
  return {
    id: t.id,
    log: (message, progress) => logTask(db, t.id, message, progress),
    cancelled: () => isCancelled(db, t.id),
    finish: (result) => finishTask(db, t.id, result),
    fail: (error) => failTask(db, t.id, String(error).slice(0, 400)),
  }
}

/**
 * 包住一个异步执行体，自动 start / finish / fail，并**保证收尾**。
 *
 * `fn` 收到句柄，应：
 *   · 分阶段 `h.log('...', 百分比)` —— 面板靠它画进度
 *   · 循环里查 `h.cancelled()` —— 用户取消时尽快 `return`
 *
 * 返回 `{ taskId, ok, value?, error? }`；**异常不外抛**，
 * 因为调用方多半是「后台跑」，抛了没人接。
 */
/**
 * ⚠️ 目前**只有测试在用**，生产路径还没接。
 * 留着是为**批量翻译**（2.01 MB / 14,912 条目）准备的：它需要
 * 「成功必 finish、异常必 fail、被取消不覆盖成成功」这三条保证，
 * 而 `beginTask` 要调用方自己记得收尾（漏一次就留下假 running 任务）。
 * 接线前先别删。
 */
export async function runTask   (
  db    ,
  kind        ,
  input                         ,
  fn                               ,
)                                                                      {
  const h = beginTask(db, kind, input)
  try {
    const value = await fn(h)
    // 被取消的执行体通常直接 return —— 此时状态已是 cancelled，不要覆盖成成功
    const cur = getTask(db, h.id)
    if (cur?.status === 'cancelled') return { taskId: h.id, ok: false, error: '用户取消' }
    h.finish(value ?? null)
    return { taskId: h.id, ok: true, value }
  } catch (e) {
    const msg = String((e         )?.message ?? e)
    h.fail(msg)
    return { taskId: h.id, ok: false, error: msg }
  }
}

/** 统计（面板与诊断用）。 */
export function stats(db    )                         {
  const out                         = {}
  try {
    const rows = db.prepare('SELECT status, COUNT(*) AS n FROM tasks GROUP BY status')
      .all()                                        
    for (const r of rows) out[String(r.status)] = Number(r.n)
  } catch { /* 表坏了就空统计 */ }
  return out
}
