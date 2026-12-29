/**
 * 汉典 · 客户端半边（内嵌面板）。
 *
 * 形态遵循 DSH 官方模板 `templates/decoration/client.js`：
 *   - 注册 lazy factory，id 等于包名
 *   - React 从浏览器模块表 `require('react')`，不重复安装
 *   - 通过 `ctx.slots.inject(ownerKey, () => ctx.slots.register(...))` 挂进 slot
 *   - **不 serve HTML、不 iframe**（官方明令：iframe 拿不到主题 token / locale）
 *
 * 数据来源：宿主注册的 `/handian/api/*`（见 host/route.ts）。
 * 取不到时明确显示原因，不假装有数据。
 *
 * ── 第二轮拓展（2026-10-27）：从「只读阅读器」变成「可操作界面」 ──
 *   ① Markdown 渲染（零依赖，**不用 dangerouslySetInnerHTML**）
 *   ② 审查操作：批准 / 拒绝 / 批量 / 自动批准判定
 *   ③ 结构化 diff 视图（行级 + 词元高亮 + 并排/统一切换）
 *   ④ 版本历史：列表 / 对比 / 回退（回退也是追加）
 *   ⑤ 存储迁移：预检 → 确认 → 迁移
 *   ⑥ 设置：按类型渲染，改完即时生效
 *   ⑦ 导入导出：预演 → 导入；导出可下载
 *   ⑧ 冲突合并：并排看两边 + 填合并正文（空值拒绝）
 *
 * 为什么全写在一个文件：`__ModuleLoader__` 只加载**一个入口**，
 * `factory(require)` 里的 `require` 是宿主模块表（react 等），
 * 不是我的相对路径 —— 拆文件引不进来。
 */

interface Hit {
  slug: string
  title: string
  kind: string
  status: string
  confidence?: string
  snippet?: string
  updatedAt?: string
}

interface DocView {
  slug?: string
  title: string
  body: string
  kind: string
  status: string
  sources?: Array<{ kind: string; ref: string; locator?: string }>
}

interface Proposal {
  id: string
  action: string
  targetSlug: string
  status: string
  origin: string
  reason: string
  baseVersion?: string
  payload: Record<string, unknown>
}

interface Finding {
  check: string
  severity: string
  title: string
  count: number
  items: Array<Record<string, unknown>>
}

interface Candidate {
  en: string
  zh: string
  count: number
  strong: boolean
}

/** diffview 输出的词元片段。 */
interface Seg {
  text: string
  changed: boolean
}

interface DiffRow {
  type: 'add' | 'del' | 'mod'
  left: string | null
  right: string | null
  leftTokens: Seg[]
  rightTokens: Seg[]
}

interface DiffHunk {
  type: 'equal' | 'change' | 'fold'
  leftStart?: number
  rightStart?: number
  lines?: string[]
  rows?: DiffRow[]
  skipped?: number
}

interface StructuredDiff {
  stats: { added: number; removed: number; changed: number }
  hunks: DiffHunk[]
  left: { label: string; total: number }
  right: { label: string; total: number }
}

interface VersionRow {
  stamp: string
  at: string
  note: string
}

/** `/api/changes` 的返回。判据是**内容哈希**，不是修改时间。 */
interface ChangesResult {
  mode: 'git' | 'hash'
  added: string[]
  changed: string[]
  removed: string[]
  total: number
  dirty: number
  since: string
  stats?: { at: string; files: number; mode: string; gitAvailable: boolean; statePath: string }
}

/** `/api/kbs` 里的一个库。 */
interface KbEntry {
  id: string
  name: string
  root: string
  scope: 'user' | 'project'
  exists: boolean
  docs: number
  isDefault: boolean
  isCurrent: boolean
}

interface SettingItem {
  key: string
  value: string
  effective: string
  def: string
  type: 'bool' | 'int' | 'str' | 'list'
  desc: string
  min?: number
  max?: number
  changed: boolean
}

window.__ModuleLoader__.load({
  id: 'handian',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useCallback, useEffect, useMemo } = React
