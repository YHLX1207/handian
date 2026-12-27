/**
 * 库外会话的工具策略（2026-10-29）。
 *
 * 背景：DSH 的工具是**全局注册**的，别的项目的会话也会看到这 25 个 `hd_*`。
 * 只做注入隔离不够 —— agent 可能因为「工具列表里有 hd_ask」去调用、读到汉化知识。
 *
 * 两档：
 *   - `empty`：读类。库外返回**空结果 + 一行说明**，不报错。
 *   - `deny` ：指名访问 / 有副作用。库外抛 `SCOPE_FORBIDDEN`。
 *
 * **默认 deny**：没列出的工具一律收紧（新增工具不会被默默放行）。
 */
export const OUTSIDE_POLICY: Record<string, 'empty' | 'deny'> = {
  // 检索/体检/统计 —— 库外返回空
  hd_ask: 'empty',
  hd_look: 'empty',
  hd_scan: 'empty',
  hd_list: 'empty',
  hd_stats: 'empty',
  hd_rules: 'empty',
  hd_modscan: 'empty',
  hd_modprofile: 'empty',
  hd_changes: 'empty',
  hd_versions: 'empty',
  hd_review: 'empty',
  hd_export: 'empty',
  // 其余一律 deny（hd_get / hd_prep / hd_propose / hd_incremental /
  // hd_learn / hd_moddiff / hd_feedback / hd_conflict /
  // hd_kb / hd_settings / hd_backup / hd_import …）
}
