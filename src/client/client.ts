/**
 * 汉典 · 客户端半边（内嵌面板）——**入口文件**。
 *
 * `__ModuleLoader__` 只加载一个入口、factory(require) 里的 require 是宿主模块表，
 * 所以客户端源码拆成 `parts/*.ts` 片段，由 scripts/build.mjs 在构建时按顺序内联成
 * 单文件 `lib/client/client.js`。改逻辑请改对应 part，本文件只负责串起来。
 *
 * 形态遵循 DSH 官方模板：
 *   - 注册 lazy factory，id 等于包名
 *   - React 从浏览器模块表 `require('react')`，不重复安装
 *   - 通过 `ctx.slots.inject(ownerKey, () => ctx.slots.register(...))` 挂进 slot
 *   - **不 serve HTML、不 iframe**
 *
 * 模块顺序（`parts/`）：
 *   01_core    类型与 factory 开头
 *   02_ui      常量、分页、骨架、样式表
 *   03_api     GET/POST/自诊断上报
 *   04_markdown Markdown 渲染（零依赖，不用 dangerouslySetInnerHTML）
 *   05_diff    diff 视图与合并辅助
 *   06_toast   toast 浮层
 *   07_icon    侧栏图标
 *   08_panel   主面板与槽位注册
 */
// @@PART:01_core
// @@PART:02_ui
// @@PART:03_api
// @@PART:04_markdown
// @@PART:05_diff
// @@PART:06_toast
// @@PART:07_icon
// @@PART:tab_bar
// @@PART:08_panel
