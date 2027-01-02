# 更新日志

本文件记录汉典（Handian）的**实质性变化**。格式按版本倒序，类型分组参考 Keep a Changelog。

## 2.6.13 — 2027-01-02

### 面板 UX 细节优化

- **切页不再带着旧页的错误条**：切标签时清掉内联 `err` 并把内容区滚回顶部（此前会停在上一页的滚动位置、错误条也挂着旧页面的失败）。
- **搜索点排序立刻用新排序重查**：`doSearch` 增加 `sortOverride` —— 同一事件里 `hitSort` 闭包还是旧值，此前点「最近更新」实际仍按相关度发请求。
- **搜索中有加载态**：新增 `searching` 状态，检索时显示骨架屏，不再把「还在查」误显示成「没有命中」。
- **新建知识表单取消保护**：填了内容点「取消新建」会先确认，与切页/编辑取消的保护一致。
- **排序/筛选/子页签按钮统一 `aria-pressed`**：知识分类胶囊与排序、审查/知识候选子页签与状态、diff 模式、体检子页签、设置/工具/对照子页签、版本对比与版本选择、合并逐行挑选。
- **跨页跳「界面域」自动补数据**：模组页「去体检看界面域」切过去后 `loadTabScan` 会按当前子页签加载 `modscan`/`rules`，不再空骨架或旧数据。
- 删掉早已无用的 `msg` 状态与其渲染分支。

### 验证

- **627 通过 / 0 失败 / 0 跳过**（新增 1 项 UI 回归断言）、**tsc 0 error**、**41 / 41 自检**、**0 lint error / 0 warn**、`parity:fixture` 一致。

## 2.6.12 — 2027-01-02

### 行尾统一 LF + .gitattributes

- **全仓文本统一 LF**：83 个源文件/脚本/测试此前是 CRLF（Windows 编辑器写入），任何改几行的提交都会产出整文件 diff（v2.6.10 的 `git show --stat` 因此显示 2000+ 行、实际功能改动仅 660 行）。现在全部转为 LF，`.gitattributes` 加 `* text=auto eol=lf` 固定规则，避免复发。
- 本次提交**不含任何语义改动**（`git diff -w` 只剩 `.gitattributes` 一行规则新增），测试/自检/parity 均未变化。

### 验证

- **626 通过 / 0 失败 / 0 跳过**、**tsc 0 error**、**41 / 41 自检**、**0 lint error / 0 warn**、`parity:fixture` 一致。

## 2.6.11 — 2027-01-02

### 修 v2.6.10 审计发现的四处问题

- **`NOTICE` 打进 npm 包**：`package.json` 的 `files` 补上 `LICENSE` / `NOTICE`（Apache-2.0 §4 要求分发物保留 NOTICE；此前 `pnpm pack` 只有 LICENSE）。`selfcheck.mjs` 增加对应断言（39 → 41 项）。
- **删掉 `searchBusy` 死状态**：`guard` 的 `quiet` 分支原来 set 了一个从未渲染的 `searchBusy`，现在只做「不占全局 busy、不清页面错误」这一件事，状态与代码一致。
- **批量部分失败后失败项勾选补齐**：用户未逐条勾选、直接对整表点批量时 `prev` 为空数组，此前过滤后仍是空，失败项不会勾上；现在保留已有勾选里的失败项，否则把失败项全部勾上，与「只保留失败项方便重试」的承诺一致。
- 新增 1 项回归测试（`ui-ux-v2610.test.mjs`），覆盖「未勾选直接批量失败」入口。

### 验证

- **626 通过 / 0 失败 / 0 跳过**（本机全量数据）、**tsc 0 error**、**41 / 41 自检**、**0 lint error / 0 warn**、`parity:fixture` 一致。
- `pnpm pack` 实测 tarball 含 `package/LICENSE` 与 `package/NOTICE`。

## 2.6.10 — 2027-01-02

### 面板 UX：连续审批、防误操作与错误可读性

- **连续审批**：知识候选 diff 详情新增「批准并看下一条 / 拒绝并看下一条」，确认后自动打开队列下一条候选的 diff，审完最后一条回列表并提示（原「批准 / 拒绝」保留原行为）。批量批准/拒绝部分失败时，错误提示列出前几条失败 ID 与原因，并**只保留失败项勾选**方便重试。
- **防连点与查询/写操作状态分离**：提交候选、新建提交、单条/批量审批、撤销拒绝、译文保存/通过/返回列表、导入/重建、真跑流水线、版本回退、存储迁移、备份清理等主要写操作在请求进行中 `disabled` 防连点。打字搜索与行内「查三源」改用独立 quiet 通道（不抢占全局 `busy`、不清除页面内联错误）。
- **错误提示可见且可读**：内联错误条移到固定 `pageHead`（滚动时始终可见并带 `role="alert"`）；`api`/`post` 统一读取后端返回的 `error`/`message`，补全 POST 404 提示与非 JSON 响应容错，断网/连不上后端显示中文说明，不再只抛 `HTTP 500` 或英文 `Failed to fetch`。
- **未保存修改保护与脏判定**：
  - 译文审查把输入改回原值时立即从改动记录移除（行高亮、「已改 N 条」计数与保存按钮同步复位）；
  - 未保存保护扩展到**知识页正文编辑**（点取消、打开另一篇知识、切主标签）与**新建知识表单**（切主标签）；
  - 存在未保存改动时挂载浏览器 `beforeunload` 刷新/关闭提醒，无改动时自动卸载监听。
- **二次确认条**：文案保留换行（`whiteSpace: pre-wrap`）；加 `role="alertdialog"`、自动聚焦「确定」按钮、支持 `Esc` 取消；已有确认条打开时忽略新的确认请求并提示，避免后一个顶掉前一个。
- 测试：`tests/ui-ux-v2610.test.mjs` 新增 6 项基于依赖感知迷你 React 的真实点击交互测试（覆盖上述全部行为与批量失败分支）。

### 验证

- **共 625 项：619 通过 / 6 跳过 / 0 失败**（无本机知识库/ASAR 环境实测）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`npm run parity:fixture` **18/18 一致**。License 沿用 Apache-2.0。

## 2.6.9 — 2027-01-01

### 把「排序」补齐到所有列表

- **知识候选队列**：新增「最近创建 / 标题 / 目标 / 动作」排序 + 升降序切换（默认最近创建在前）；排序在筛选之后、分页之前，全选与批量操作仍只作用于当前筛选结果。
- **术语回流候选**：新增「按出现次数 / 按英文」+ 升降序。
- **备份列表**：新增「按时间 / 按大小 / 按名称」+ 升降序（默认时间降序，与「清理旧备份保留最新 5 份」一致）。
- **模组档案覆盖**：新增「按状态（缺 → 草稿 → 可用）/ 按名称 / 按条目」+ 升降序，默认缺档案的排最前。
- **体检页**：发现列表支持「默认 / 按严重度 / 按数量」；规则对照支持「默认 / 按编号 / 按级别」；界面域支持「按次数 / 按英文」。
- **版本与变更**：版本历史支持「最新在前 / 最早在前」切换。
- **知识搜索结果**：新增「相关度 / 最近更新 / 标题」排序，由后端 `search(sort)` 真正排序（`/api/search?sort=`），不是前端伪排序。
- 所有排序按钮补 `aria-pressed`，与既有排序控件保持同一套交互。

### 验证

- **619 通过 / 0 失败 / 0 跳过**（本机全量数据）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`parity:fixture` 一致。
- 迷你 React 行为验证：知识候选队列的创建时间 / 标题 / 目标 / 动作排序与升降序切换均按预期生效。

## 2.6.8 — 2027-01-01

### 审查页用户体验（按真实流程重排）

- **吸顶操作条**：单文件视图把「← 返回列表 / 文件名与状态 / 重新读取 / 保存修改 / 审查通过 → 待上传」固定在顶部，滚到 1322 条中间也能随时保存或通过。
- **未保存修改保护**：返回列表、重新读取、切换页签前都有确认，避免一天编辑的改动静默丢失；重新读取保留当前筛选/搜索/排序。
- **默认「问题优先」**：打开文件先看 error → warn → 空译 → 其它（稳定排序，不丢原顺序）；顶部提供切换原顺序 / 按 key / 按英文与升降序。
- **check 规则可点即筛**：规则药丸变成按钮（aria-pressed），点击只显示被该规则命中的条目，再点或按「取消规则筛选」恢复；空结果提供「清空筛选」。
- **已改条目高亮**：修改过的条目左侧加强调色竖线并保持紧凑；顶部显示「已改 N 条」。
- **待审查文件新增「按问题」排序**：按 error 数、warn 数优先排列。
- **可访问性**：筛选/排序按钮补 aria-pressed，图标与状态不靠颜色单一表达。

### 验证

- **618 通过 / 0 失败 / 0 跳过**（本机全量数据）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`parity:fixture` 一致。
- 迷你 React 行为验证：规则药丸筛选、取消筛选、条目搜索、脏行高亮、切页保护均按预期工作。

## 2.6.7 — 2027-01-01

### 审查页继续优化（搜索 + 紧凑化）

- **待审查文件可直接搜**：清单顶部加搜索框，按文件名 / 通道（新译 / 回流）实时过滤；显示「共 N 个（筛出 M）」，无匹配时有空态提示与「清空」按钮。
- **单文件审查的条目可搜**：在筛选 chips 下方加搜索框，按 key / 英文 / 当前译文（含未保存的改动）实时筛。
- **check 规则命中压缩成药丸行**：原来每条规则占一行，现在挤成一行药丸（R12 · 1），悬停看规则名与命中数；error / warn / info 用颜色区分。
- **更紧凑**：待审查文件行改为「标题 + 统计 + 更新时间 + 状态」同行布局，行 padding 6×9、行间距 2px；条目卡片 padding 6×9、gap 3px；审查面板 padding 8×10；条目译文输入框高度收到 28px。

### 验证

- **618 通过 / 0 跳过 / 0 失败**（本机全量数据）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、parity:fixture 一致。

## 2.6.6 — 2027-01-01

### 审查页排序 + 列表紧凑化（用户反馈）

- **待审查文件清单可排序**：新增「按时间 / 按名称 / 按条目」三个排序按钮与升降序切换（默认时间降序=最新在前；切名称默认升序；切条目默认降序）。名称用 `localeCompare(..., 'zh')` 按中文习惯排。
- **单文件审查的条目可排序**：在筛选 chips 下新增「条目排序」——原顺序 / 按 key / 按英文 / 问题优先（error → warn → empty → 其它），并带升降序切换。
- **列表更紧凑**：待审查文件行与审查条目行的 padding 从 14×16 降到 8×10，行间距收紧（文件行 marginBottom 4px、条目间距 3px），一屏能看更多条。
- **测试**：`panel-p2.test.mjs` 新增 1 项，断言排序控件存在、localeCompare 使用、紧凑 padding 与状态初始化。

### 验证

- **618 通过 / 0 跳过 / 0 失败**（本机全量数据）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`parity:fixture` 一致。

## 2.6.5 — 2026-12-31

### 修工具全局泄露 / 提示词激活失效

- **修工具可见性失效（严重）**：旧代码用 `tools.register(def, { when })` 按会话隐藏工具，但当前 DSH `register` 只有一个参数，第二个参数被忽略，导致 23 个 `hd_*` 工具全局常驻——未执行 `/hd` 的会话（含其他项目）也能看到并调用。改为 `ctx.tools.include(按 agent 过滤的 registry)`：公开 `getAll(scope)` 按「该 agent 是否已 `/hd` 唤醒」现算，未唤醒返回 `[]`（不进声明、不分派），`/hd` / `/hd off` 立即生效。
- **修会话激活读取**：真实 DSH 的 `Session` 不暴露 `events` 数组（只有 `snapshotEvents()` / `ownEvents()`），早先 `getActivation` 永远读不到日志 → `isHandianActive` 恒为 false。现在依次兼容 `events` / `snapshotEvents()` / `ownEvents()`，并改为 WeakMap 缓存 + 增量折叠。
- **执行期兜底**：`guard` 在工具执行时再做一次「本会话已唤醒」校验（拒绝返回 `NOT_ACTIVATED`），未拿 cwd 的旧调用保持兼容；`cwdFromExec` 作用域判定维持 fail-closed。
- **测试**：`wiring.test.mjs` 改为断言「未唤醒 agent 的 getAll 为空 / `/hd` 后有全部工具 / `/hd off` 后清空 / 真实 DSH 形态（`snapshotEvents`、无 events 数组）也能激活」。

### 验证

- **617 通过 / 0 跳过 / 0 失败**（本机全量数据）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`parity:fixture` 与真实语料指纹一致。

## 2.6.4 — 2026-12-31

### 删掉七处低使用/重复功能 + 修 lint 失效 + 清理残留

- **删除自动批准链路**：`autoApproveEligible` / `diffLineCount`、`POST /api/review {action:'auto'}`、旧设置项与文档说明全部移除（这些入口早已永远失败，且客户端从未调用）。
- **删除多知识库**：`kbs.ts`、`hd_kb` 工具、`GET/POST /api/kbs`、设置页整块 UI、`KbEntry` 类型与 `kbs` 表全部移除（真实数据 0 行、无注册表文件）。
- **删除反馈**：`feedback.ts`、`hd_feedback` 工具、`GET/POST /api/feedback`、知识页「有用/没用」按钮与 `feedback` 表全部移除（历史仅 6 条、无决策产出）。
- **清理面板死代码**：删除拆页后遗留的 15 个死状态/函数（约 180 行）、`TAB_ICONS` 中 8 个无页签对应的图标、`loadTabAuto`。
- **合并重复入口**：模组页「界面域」子页签移除，统一走「体检 → 界面域」；工具页保留跳转入口。
- **删除两条死路由**：`GET /api/prep`、`GET /api/review/one`（客户端零引用、文档零提及）。
- **文案与行为对齐**：`hd_settings` / `hd_backup` 描述改为当前功能；知识页「只看草稿」改为「只看未批准」；术语回流确认框去掉过时的 `build.py` 提示。
- **修 lint 失效规则**：`scripts/lint.mjs` 的 `stripNoise` 改为词法顺序扫描（字符串里的 `/**` 不再吞掉后续代码），未使用 import 检查恢复生效并扫出 1 处；`tests/lint.test.mjs` 递归扫 `src/host` 子目录。
- **清未使用 import 与内部导出**：删除 `patch.ts`/`scan.ts`/`tools/kb.ts`/`tools/mod.ts` 的 8 处未使用 import；10 个纯内部导出收回 `export`。
- **构建清理孤儿产物**：`scripts/build.mjs` 构建后删除 `lib/` 中源码已删除的 `.js`（本次清掉 `kbs.js`、`feedback.js`）。
- **数据库迁移**：启动时 `DROP TABLE IF EXISTS kbs / feedback`，并删除旧 `autoApprove*` 设置行（下一版清理）。

### 验证

- **616 通过 / 0 跳过 / 0 失败**（本机全量数据）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`npm run parity:fixture` **18/18 一致**。
- 工具 25 → **23**，HTTP 路由 48 → **42**，源码 74 → **72** 个文件。

## 2.6.3 — 2026-12-30

### 核验后补的三处边界修复 + 跨平台 parity 稳定

- **`targetDir` 归一化后再判边界**：`automode.assertSafeTargetDir()` 统一把反斜杠当分隔符、`path.resolve` 后再看 `path.relative`，同时拦 `..` 越界（`PATH_FORBIDDEN`）与归一化后落在 `已上传` 的写法（`REFUSED_UPLOADED`）。早先 `tools/mod.ts` 与 `routes/mod.ts` 的原始字符串前缀判断可被 `待审查/../已上传` 绕过；现在三处入口共用同一道闸，旧的重复判断已删除。
- **`writeDoc` / `removeDoc` 事务失败时把磁盘一起回滚**：`writeDoc` 在事务抛错后恢复旧 `.md` 并清掉 `write_intents`（不再留“文件已是新正文、索引回滚成旧值”的意图，避免下次恢复把新正文复活）；`removeDoc` 接受 `inTx` 钩子，`approve(delete)` 与 `resolveConflict(use_proposed/merge)` 也把审核单状态并入同一事务；失败时文件放回、索引与审核单一起回滚。`resolveConflict(keep_current)` 与其它只改状态的操作不变。
- **parity 指纹对文本做 CRLF→LF 归一**：Windows 默认 `core.autocrlf=true` 检出会把 fixture 的 LF 变成 CRLF，按原始字节哈希会 18 项全对但指纹假红。现在 `.md/.csv/.json/.jsonl/.txt/.yml/.yaml` 先归一换行再哈希，并新增 `.gitattributes` 固定 `tests/fixtures/parity-data/** text eol=lf`；`tests/parity-eol.test.mjs` 用全 CRLF 副本跑 `--fixture` 守住这条。`tests/parity.golden.json` 的真实语料指纹同步刷新为 `efc450bfac190bb9`（18 项数值不变）。
- **无项目数据的环境不再误报**：`tests/scan.test.mjs` 的 R19 真实数据对照增加阶段目录存在性判断（有知识库但无 `待处理/待审查/待上传/已上传` 时跳过），与其它依赖本机数据的用例口径一致。
- **文档数字更新**：README / PORTFOLIO 的版本与测试数更新为 636（本机全量数据 636 通过；无数据环境 630 通过 / 6 跳过），PORTFOLIO 讲述稿残留的 569 改为当前值。

### 验证

- **636 通过 / 0 跳过 / 0 失败**（本机全量数据）、无数据环境 **630 通过 / 6 跳过 / 0 失败**、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`npm run parity:fixture` **18/18 一致**、真实语料 parity 指纹一致。

## 2.6.2 — 2026-12-30

### parity 进 CI 真正生效 + 审核事务原子性 + bodyHash 去重

- **parity CI 不再空转**：新增 `npm run parity:fixture`（`node tests/parity.mjs --fixture`），用仓库内置的合成小数据集（`tests/fixtures/parity-data/`，9 个文件覆盖规范/术语/语料/模组档案/待审/已上传）复制到临时目录运行，比对 18 项指标与数据指纹。**指纹或数值任一变化即 `exit 1`**（原 `parity.mjs` 在无本机语料的 CI 上永远 `exit 0`）；CI `Parity baseline` 步骤改用该模式，本机真实语料仍可用 `node tests/parity.mjs`。
- **`approve()` 审核状态并入 `writeDoc` 同一事务**：`writeDoc` 新增 `opts.inTx` 回调，与 `upsertDoc`、清理 `write_intents` 在同一 SQLite 事务内执行；`approve()` 的 create / update 分支通过该回调调用 `decide()`，避免“正文与索引已提交、审核单仍 pending”的中间态（delete 分支涉及文件删除，保持原流程）。配合 2.6.1 的 `ALREADY_DECIDED` 守卫，并发重复审批也不会二次写入。
- **`bodyHash` 去重（不改算法）**：删除 `transfer.ts` 重复的私有 `bodyHash`（及仅它使用的 `crypto` 导入），统一复用 `model.ts` 导出；哈希算法与值不变，在途候选基线零影响。

### 测试与验证

- 新增 2 项事务测试：`writeDoc` `inTx` 抛错时 `docs` 索引与审核单状态回滚并由 `recoverWriteIntents` 对齐、`approve` 一次落齐正文/索引/状态；fixture parity 另经“只变输入”“只变结果”两组负例验证均 `exit 1`。
- **626 通过 / 6 跳过 / 0 失败**（共 632 项）、**tsc 0 error**、**39 / 39 自检**、**0 lint error / 0 warn**、`npm run parity:fixture` **18/18 一致**。

## 2.6.1 — 2026-12-30

### 修复 2.1.0 拆分遗留的运行时回归 + CI 接入类型检查

- **修复 6 个运行时失效入口**（拆 `tools` / `route` 时漏 import、动态 import 相对路径写错、`ctx` 未透传导致）：
  - `hd_propose`：`tools/kb.ts` 补 `assertWritable` 导入（此前报 `assertWritable is not defined` 并包成 `SCOPE_FORBIDDEN`）；
  - `hd_auto`：`tools/mod.ts` 补 `assertWritable` / `resolveScope` 导入，动态导入改为 `../automode.ts`（此前 `ERR_MODULE_NOT_FOUND`）；
  - `POST /api/auto`：`routes/mod.ts` 动态导入改为 `../automode.ts`；
  - `hd_export`（指定 slug + `out`）：`tools/ops.ts` 补 `fsWrite`（`fs.mkdirSync` + `fs.writeFileSync`）；
  - `hd_import`（`file`）：`tools/ops.ts` 补 `fsRead`（`fs.readFileSync`）；
  - `/api/diagnose` workspace 分区：`route.ts` 将 `ctx` 传入 `routes_panel`，`routes_panel` 增加 `ctx` 参数（此前 catch 后报 `ctx is not defined`）。
- **CI 增加 `tsc --noEmit`**：`tsconfig.json` 排除非完整模块的 `src/client/parts` 片段，`tsc` 全量检查 `src/`（host + client 入口）**0 error**。
- **补齐审核状态守卫**：`review.ts` 的 `decide()` 校验候选存在（`NOT_FOUND`）且只能由 `pending` / `conflict` 流转（否则抛 `ALREADY_DECIDED`），已批准候选不再能被 `reject` 翻成 rejected，也不对不存在的 id 写日志。
- **`targetDir` 边界**：`automode.ts` 用 `path.resolve` + `path.relative` 限制在项目根内，拒绝 `../` 越界（`PATH_FORBIDDEN`）。
- **其余类型修正**：`automode.ts` TM 构建数组类型对齐 `Entry[]`、`routes/mod.ts` 修复 `ok` 重复展开覆盖、`store.ts` 消除 `kind !== ''` 字面量类型报错。
- **新增 `tests/handlers-smoke.test.mjs`（6 项）**：在临时库 + 桩 `check.py` 下真实调用上述工具处理器与路由（此前相关测试只匹配源码字符串，无数据环境下 `runAuto` 测试跳过）。
- 同步 README / PORTFOLIO / ARCHITECTURE 过期数字（路由 41→48、测试 609/611/569→624 通过·6 跳过、修正“未拆分”表述）。

### 验证

- **624 通过 / 6 跳过 / 0 失败**（共 630 项）、**tsc 0 error**、39 / 39 自检、0 lint error；parity 需本机真实语料数据才能判定，本次无数据环境未作为通过依据。

## 2.6.0 — 2026-12-29

### 面板 UI 打磨（交互反馈 / Markdown 表格 / 文案清理）

- **按钮反馈补齐**：子页签（对照 / 设置 / 工具 / 知识候选队列状态 / 冲突逐行挑选）与 toast 关闭按钮
  统一加 `hd-btn` 类 —— hover / focus-visible / 按压反馈都在这个类上，之前这些按钮没有。
- **知识搜索防抖 + 竞态丢弃**（`08_panel.ts` + `tab_kb.ts`）：停 250ms 再查；快速输入时过期响应按序号丢弃；
  回车立即查；清空时作废在途请求。
- **Markdown 渲染器支持表格**（`04_markdown.ts` + `02_ui.ts`）：知识正文实测有 200+ 行表格，
  之前按段落原样吐出竖线。列数按表头对齐、支持单元格内行内格式；没有分隔行的孤立竖线行仍按段落。
- **界面文案清理**：9 处纯文本里的字面 `**` 去掉（纯文本节点不渲染 Markdown，用户会看到星号）；
  新建知识的 `list="hd-kinds"` 补上真正的 `<datalist>`；toast 的 `hd-toast-in` 补上 keyframes；
  根节点加 `hd-page` 类（checkbox `accent-color` 规则不再悬空）。
- **确认条 sticky** 固定在滚动视口顶部（在列表底部点破坏性操作也能看到确认条）。
- **入口补充**：概览加「去体检 / 去审查」；模组 → 界面域给出域分布摘要 + 「看完整界面域分析」。
- **设置页加载态**：设置项未取到且无错误时显示骨架屏，不再显示「显示 0 / 0 项」。
- **changes 哈希缓存修正**：同尺寸文件在同一毫秒内改了又改回，mtime/size 不变会命中旧缓存；
  现在文件未稳定 2 秒时一律重算。
- 新增 `tests/ui-polish.test.mjs`（13 项）。

### 验证

- **618 通过 / 6 跳过 / 0 失败**（共 624 项）、39 / 39 自检、0 lint error、parity 18/18；构建产物已同步安装副本。

## 2.5.3 — 2026-12-29

### 继续优化：changes 哈希缓存 + gitState 缓存 + 收敛内部导出

- **`changes.ts`**：
  - 文件哈希缓存（按 mtime/size）：版本页每次打开不再对 ~90 个成果文件重算 sha256；
  - `gitAvailable` 5 秒缓存 + `gitState` 3 秒 TTL 缓存（子进程 cost ~230ms）；
  - 实测 `/api/changes` 首次 305 ms → 之后 **2 ms**。
- **收敛 13 个零引用导出**（改为模块内部函数，避免误当对外 API）：
  `audit` 的 runCheckJson/readLeaves/applyEditsToFile、`modprofile.draftMissing`、
  `rules.checkScript`、`scan.checkCoverage/loadPolysemy`、`search.splitTerms`、`transfer.checkLimits`、
  `automode.inferTargetDir`、`modscan.sourceDirs/scanVariantsAll`、`review.contentHash`。
- 同步发布副本 `AGENTS.md` 过期数字（8 标签页、7 项设置）。

### 验证

- **611 / 611** 测试、39 / 39 自检、0 lint error、parity 18/18；构建产物已同步安装副本。

## 2.5.2 — 2026-12-29

### 优化：look 缓存、审查条分页、死代码清理

- **`look` 查询缓存**（`src/host/look.ts`）：ref_paired 解析、三个阶段目录叶子、50_知识/10_规范 .md
  全部按文件 mtime/size 指纹缓存（文件变动自动失效）；并把 `oursFor` 改成两遍扫描
  （有精确命中就不跑模糊 LCS）。重复查询从 ~400 ms 降到 **~60–200 ms**（Battery 61ms / Raider Canteen 74ms）。
- **审查条目分页**（`tab_review.ts` + `08_panel.ts`）：原先静默 `slice(0, 400)`，现在默认显示 200 条 +
  「加载更多 / 全部展开」；切换筛选时重置。
- 删除已并入其他页的 `tab_changes.ts`、`tab_stats.ts` 及其 `@@PART` 标记（不再进入 bundle）。
- 删除 `modprofile.ts` 的两个零引用导出（`draftable` / `draftMissing`）；删掉 `tab_review.ts` 的
  死分支 `flag === 'check'`。
- `hd_settings` 描述示例修正（`injectEnabled`）。
- 优化后的 `check.py` 同步到 `_系统/发布副本/.../知识库/90_工具/check.py`（此前只在 `~/.dsh/handian` 的运行时副本里）。
- 新增 `look` 缓存失效测试（改语料 / 改阶段文件后结果更新）。

### 验证

- **611 / 611** 测试、39 / 39 自检、0 lint error、parity 18/18；构建产物已同步安装副本。

## 2.5.1 — 2026-12-29

### 审查页「仅对比差异项」+ 设置精简（15 → 7 项）

- **仅对比差异项**：
  - `auditFile` / `listAuditFiles` 增加 `baseline`：同名基准取 `已上传` > `待上传` > `待处理/新译|回流`。
  - 每条条目带 `baseEn` / `baseZh`，新增标记 `diffBase`（基准里没有该 key，或英文/译文不同）。
  - 页面新增筛选 chip「仅对比差异项 N」；差异行显示「基准：旧英文 → 旧译文」，摘要显示「对比基准：待处理/新译」。
  - 实测 `待审查/新译/3812414022.json`：基准 `待处理/新译`，513 条全部 diffBase（基准译文为空 = 新译）。
- **设置精简到 7 项**（`src/host/settings.ts`）：
  - 保留：`injectEnabled`、`injectMaxChars`、`learnMinCount`、`incrementalMaxNew`、`importMaxDocs`、`importMaxBytes`、`backupKeep`。
  - 移除：`autoApprove` / `autoApproveMaxDiffLines` / `autoApproveKinds` / `bulkApproveLimit` / `reviewerName` / `injectMaxTitles` / `scanDetailLimit` / `findingsKeepDays`；
    对应用法改为常量（自动批准默认关、批量上限 50、注入标题数 6、findings 保留 30 天）。
  - 面板设置分组相应去掉「审查」分组；写入已移除的键会明确报「未知设置项」。

### 验证

- **610 / 610** 测试、39 / 39 自检、0 lint error、parity 18/18；构建产物已同步安装副本。

## 2.5.0 — 2026-12-29

### 「审核」更名「审查」+ 面板标签页合并（12 → 8）

- **更名**：一级标签「审核」→「**审查**」；界面文案（译文审查 / 审查通过 → 待上传 / 审查队列 / 审查日志）
  与宿主提示同步更名。
- **合并一级标签页 12 → 8**：
  | 一级标签 | 内含子视图 |
  |---|---|
  | 概览 / 知识 / 审查 / 体检 / 版本与变更 | 各自不变（审查页含 译文审查 / 知识候选队列） |
  | 对照 | 三源对照 + **术语回流**（原「回流」页） |
  | 设置 | 设置与存储 + **导入导出**（原「导入导出」页） |
  | 工具 | **自动流水线** / **模组档案** / **诊断**（原「自动」「模组」「诊断」页） |
- 新增 `tab_tools.ts`；`tab_look.ts` / `tab_settings.ts` 增加子视图切换条；`tab_bar.ts` 图标与分隔线随新结构更新。
- 测试随新结构更新（标签数 8、子视图点击路径、审查/工具文案）。

### 验证

- **609 / 609** 测试、39 / 39 自检、0 lint error、parity 18/18；构建产物已同步安装副本。

## 2.4.3 — 2026-12-28

### 审核界面与对比提速

- **R11 术语一致性检查从 O(术语×条目) 正则降到词级倒排**（`90_工具/check.py`）：
  每个术语的每个词必须出现在条目原文里才可能命中 WORD 边界正则；未命中词的术语跳过。
  94 个在办文件全量检查从 **161 s → 3 s**；逐文件逐规则结果与优化前**逐字节一致**。
- **`proofread.advise` 空变更快路径**：没有「英文变了」的 key 时不再读 ref_paired / 扫三个阶段目录，
  审核页「对比」从 ~460 ms → **<10 ms**（最常见的英文未变场景）。
- **`runCheckJson` 结果缓存**（按文件 mtime/size + check.py/rules/terms 指纹）：
  审核页列表重复刷新、打开单文件复检不再重跑 Python；`audit/list` 首次 570 ms、再次 6 ms。
- 审核页单文件 `audit` 从 ~2 s → **~0.13 s**。

### 验证

- **609 / 609** 测试、39 / 39 自检、0 lint error、parity 18/18；构建产物已同步安装副本并重载宿主。

## 2.4.2 — 2026-12-28

### 三源对照（look）：模糊匹配不再乱认亲 + 多词查询给「组成词的原版对照」

- **问题**：`Raider Canteen` 整句在原版语料没有精确配对，`look` 退到「模糊」兜底时只算整串字符相似度
  （LCS），于是 `Raider vehicle chance` / `provider count` / `Trader: RANGER` 这类毫不相干的条目
  都挤进「我们以前的译法」，还拿 `Bark Canteen`（树皮水壶）当了结论（相似 77%，仅因共享 `Canteen`）。
- **改法**（`src/host/look.ts`）：
  - 多词查询的模糊匹配**必须有内容词交集**（去停用词后），共享词只覆盖一半时阈值抬到 0.65；
    单字查询保持 0.62。
  - 模糊条目按**相似度**降序（原先按次数），并带出 `exampleEn` / `ratio`：显示「对应英文：Bark Canteen　相似 77%」，
    让「为什么命中的是它」可核对。
  - 原版语料部分新增 `components`：整句无精确命中时，按内容词在 `ref_paired` 里取**exact 英文**的对照
    （如 `canteen → 军用水壶 ×3 / 水壶 ×1`），渲染为「组成词的原版对照（词级参考，不是整句译法）」。
  - 结论优先级：整句原版精确 → 术语 → 旧精确 → **组成词的原版对照** → 相关知识（规范/裁决）→ 模糊旧译。
  - `oursFor` 的精确比较改为大小写不敏感（原先 `Raider Canteen` 与 `raider canteen` 判不等）。
- 新增 `tests/look.test.mjs` 两项：多词模糊需内容词交集；组成词原版对照。

### 验证

- **609 / 609** 测试、39 / 39 自检、0 lint error、parity 18/18 一致；构建产物已同步安装副本。

## 2.4.1 — 2026-12-28

### 三源对照（look）：排除自指 + 补上「相关知识（规范/裁决）」证据

- **根因**：审核页点「查三源」时，`look` 会把**当前审核文件自己**的译文算进「我们以前的译法」，
  于是出现「沿用我们以前的精确译法：弹药装盒 (7.62子弹, 20发)（1 次）」——这份译文正是被审核的那一份，
  构成自指循环；同时 50_知识/10_规范 里的《弹药容器动作统一格式》等裁决**完全没被检索到**，
  导致结论变成「三源都没有依据」。
- **排除自指**：`look(p, kw, { excludeFile })` 新增该选项；`GET /api/look` 接受 `exclude` 参数
  （绝对或相对项目根路径均可）；`hd_look` 工具加 `excludeFile` 参数；审核页「查三源」自动传入当前审核文件。
  返回 `excludedFiles`，渲染时注明「已排除自指文件」。
- **知识文档层证据**：`look` 新增 `kb` 字段，按英文关键词（≥3 字符、去停用词）在 `50_知识` / `10_规范`
  的标题与正文里取命中 ≥2 词的条目，渲染出「相关知识（规范 / 裁决）」段（标题 + 命中词 + 摘录）。
  结论优先级改为：原版精确 → 原版相关 → 术语 → 我们以前的**精确**译法 → 相关规范/裁决（模糊旧译仅作参照）→ 都没有。
- 新增 `tests/look.test.mjs` 两项：排除自指、三源无依据时给出相关知识。

### 验证

- **607 / 607** 测试、39 / 39 自检、0 lint error、parity 基线一致；构建产物已同步安装副本。
- 实测 `Put 7.62 Ammo in a Box (20)`：自查三源时不再拿 `3813655486.json` 自己当先例；
  命中《弹药容器动作统一格式》《弹药容器物品名三层》两篇规范。

## 2.4.0 — 2026-12-28

### 审核模块按真实工作流重做

- **现状**：`待审查/新译` 是待审核的译文（4 个文件全部已译），`已上传` 是旧版，`待上传` 为空。
  所以审核的核心是「逐条审译文 + check.py 门禁」，不是「英文变了没」。
- 新增 `src/host/audit.ts`：
  - `listAuditFiles`：列出待审查文件（条目数 / 已译 / 空译 / check.py 的 error·warn 摘要 / 是否有已上传同名）
  - `auditFile`：逐条带**标记** —— `error` / `warn`（来自 check.py 命中）、`empty` 空译、`sameEn` 与英文相同、
    `noCJK` 无中文、`diffUploaded` 与已上传不同；每条附规则命中说明
  - `saveAuditFile`：只把改过的译文写回待审查文件并复检
  - `passAuditFile`：保存 → `check.py` 0 error → 移到 `待上传`（不覆盖同名不同内容；门禁不过原地不动）
- 新增路由：`GET /api/audit/list`、`GET /api/audit?file=`、`POST /api/audit {action:'save'|'pass', file, edits}`
- **审核页重写**（`tab_review.ts`，独立审核页，不再借审计 diff）：
  - 默认「译文审核」子视图：待审查文件列表（点一个进入）
  - 单文件审核：摘要条（条目/空译/check 结果/已上传同名/已改 N 条）、筛选 chips
    （全部 / 有问题 / warn / 空译 / 与英文相同 / 无中文 / 与已上传不同）、逐条输入框改译文 + 查三源、
    「保存修改」「审核通过 → 待上传」
  - 「知识候选队列」子视图：原有候选批准/拒绝/撤销/批量/冲突合并移到 `tab_knowledge_review.ts`
  - 旧的 `tab_proofread.ts` 删除；校对已并入审核
- 新增 `tests/audit.test.mjs`（5 项：list 摘要 / 标记 / 保存回写 / 门禁通过移动 / 门禁不过不动+拒绝非待审查路径）。

### 验证

- **605 / 605** 测试、39 / 39 自检、0 lint error；构建产物已同步安装副本。真实数据 dry-run：4 个待审查文件
  list/audit 正常；`3836434826.json` 的 3 条 R21 warn 正确命中；通过后成功移动到 `待上传`（临时副本验证，未动真实文件）。

## 2.3.1 — 2026-12-28

### 审核页：修复「比对内容为空」（数据语义修正 + 文本审核）

- **根因**：审核页自动填入的是 `待处理/新译` 与 `待审查/新译` 两份同名文件，它们**英文完全相同**
  （待处理 是该文件的空译原文、待审查 是已翻好的译文）；`moddiff` 只比「英文变了」的 key →
  `changed` 为空 → 页面看起来「什么都没比出来」。真正待审核的应是 `待审查` 文件，基准是 `待处理`（原文）或 `已上传`（上一版）。
- **配对语义改正**（`GET /api/moddiff/pairs`）：`new` = 待审查里的待审核文件；`old` = 同名基准
  （优先 `待处理/新译|回流`，其次 `已上传`、`待上传`）；无同名基准时 `old=''`。
  审核页打开即自动填入「待审核 = 待审查」「基准 = 同名待处理/已上传」并**自动跑第一组对比**。
- **新增文本审核**（`proofread.diffTexts`，`GET /api/moddiff` 返回 `texts`）：按译文差异列条目 ——
  `filled` 新译（待审）/ `changed` 译文不同 / `empty` 仍为空 / `removed` 新版本无此条；
  英文没变也能审译文。审核页新增「译文审核」区：每行显示领域、key、原文、旧译、当前译文输入框、「查三源」。
- **空态说明**：英文未变时显示「英文没有变化（0 个 key 的原文变了）」+ 译文差异统计，
  不再只有一句「没有英文变了」。
- **审核通过 → 待上传** 支持 `consume`：待审核原件（待审查）与写出的 `待上传` 内容一致时删除原件，避免 `待审查` 留旧版；
  写出后自动刷新「待审查文件 → 待上传」列表。
- 测试：`stage-promote` 的 pairs 用例按新语义重写（待审查 → 配待处理基准）；全部 **600 / 600** 通过。

## 2.3.0 — 2026-12-28

### 审核合并校对 + 审核通过自动进入待上传

- **「校对」改名「审核」**：原「校对」页（模组升级审核）成为唯一的「审核」页；
  页面说明、按钮文案统一为「审核通过 → 待上传」。
- **审核页两个子视图**（顶部切换）：
  - **译文审核（模组升级）**（默认）：原校对页全部能力 —— 自动抓取现有文件 / 同名文件对、
    旧/新英文对照、智能建议、三源对照、复制待校对清单、审核通过 → 待上传。
  - **知识候选队列**：原「审核」页的候选批准/拒绝/批量/冲突合并（`tab_review.ts` 改为 `renderKnowledgeReview`）。
- **审核通过自动进入待上传**：`审核通过 → 待上传` 与「待审查文件 → 待上传」都会
  以 `check.py` 为门禁（0 error 才移动）；不覆盖同名不同内容，同名相同去重。
- 标签页 13 → **12 个**（概览 / 知识 / 审核 / 体检 / 对照 / 回流 / 版本与变更 / 设置 / 导入导出 / 自动 / 模组 / 诊断）。

### 验证

- **600 / 600** 测试、39 / 39 自检、0 lint error；构建产物已同步安装副本。

## 2.2.1 — 2026-12-28

### 校对页：自动抓取现有文件

- 进入「校对」页即自动读取六个阶段目录（`待处理/新译|回流`、`待审查/新译|回流`、`待上传`、`已上传`）的 JSON 文件；
- 顶部新增「现有文件（自动抓取）」卡片：两个下拉框直接选旧/新版本，不用手输路径；
- 自动填入：新版本默认取 `待处理/新译` 的最新文件，旧版本自动找**同名文件**（待审查 > 待上传 > 已上传），找不到再回退到已上传第一个；
- 原「可对比的文件对」保留，点「填入」快速切换；
- `GET /api/stage/list` 允许只读列出全部六个阶段（此前只允许三条），并有越界阶段校验；
- 新增 `tests/stage-promote` 的 `moddiff/pairs` 用例；`panel-p2` 补「现有文件（自动抓取）」断言。

### 验证

- **600 / 600** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.2.0 — 2026-12-28

### 校对智能化（纯确定性，不调模型）

- 新增 `src/host/proofread.ts`：对「英文变了」的每个 key 生成**校对建议**
  - 变更分类：`case-punct`（仅大小写/标点）/ `extend`（扩写）/ `trim`（截短）/ `minor`（少量改动）/ `rewrite`（重写）
  - 译法建议来源：**原版配对**（ref_paired 精确英文）/ **术语库** / **历史译法**（已上传·待上传·待审查）/ **参考译文**（ref_official）/ **相似英文**（无精确依据时）
  - 置信度：high（有精确依据或可复用旧译）/ medium（仅相似参照或旧译可参照）/ low（无依据）
  - 扩写时给出「可复用的旧译片段 + 新增英文片段」
- `GET /api/moddiff` 返回 `advice`（items + stats）；`GET /api/moddiff/pairs` 自动发现同名旧/新文件对。
- 校对页 UI：
  - 每条变更下展示**建议块**：置信度、变更类型、为什么、依据来源、建议译文、「采用建议」按钮
  - 工具栏：**采用全部高置信建议**；建议统计（高/中/低/可复用旧译）+ 筛选（全部/高置信/中置信/无依据/可复用旧译）
  - **可对比的文件对（自动发现）**：同名文件同时出现在旧/新目录时列出，点「填入」自动填旧/新路径
- 新增 `tests/proofread.test.mjs`（4 项：分类 / 精确配对 / 扩写复用 / 无依据低置信）。

### 验证

- **599 / 599** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.12 — 2026-12-28

### 修复

- **校对页黑屏**：从「模组」抽出独立页时，残留了一行对 `subBar` 的引用（该变量只存在于 `tab_mod`），
  切到校对页抛 `ReferenceError: subBar is not defined` → 整个面板渲染失败。
  已删除该行，校对页正常渲染（含「待审查文件 → 待上传」区块）。
- **渲染冒烟测试补齐**：`client-render` 的「逐个标签页点进去」从 9 个扩到 **全部 13 个**
  （新增 校对 / 自动 / 模组 / 诊断），今后任何标签页渲染抛错都会在测试里暴露。

### 验证

- **595 / 595** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.11 — 2026-12-28

### 校对通过 → 待上传（不再手动搬文件）

- **校对页写出结果时可选目标**：
  - 「存到 待审查/新译」（原行为，先存草稿）
  - **「校对通过 → 待上传」**：先生成新版本完整副本，跑 `check.py`；**0 error 才移入 待上传**，否则不写盘并回报门禁详情。
- **待审查文件列表**：校对页底部列出 `待审查/新译` 与 `待审查/回流` 的 JSON，
  每行一个 **「通过 → 待上传」**：跑 `check.py` → 移动，不再需要手动拖文件。
- 新增 `GET /api/stage/list`（只允许 待审查/新译、待审查/回流、待上传）与
  `POST /api/stage/promote`：
  - 只接受待审查两条车道的 `.json`；
  - `check.py` 非 0 error → 不移动，原文件留在原地；
  - 目标同名不同内容 → 拒绝覆盖；内容相同 → 去重（删源）；
  - 成功是**移动**，待审查里不再保留。
- 新增 `tests/stage-promote.test.mjs`（4 项：list / 通过移动 / 门禁失败不动 / 不覆盖同名）。

### 验证

- **595 / 595** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.10 — 2026-12-28

### UI：校对独立成页

- **「校对」成为一级标签页**（排在「审核」之后）：原「模组 → 升级复核」的全部能力迁移到
  `src/client/parts/tab_proofread.ts`，日常校对不用再先进「模组」找子页签。
- 「模组」页只保留 **档案覆盖 / 界面域** 两个子页签，定位回到「在办模组的档案与界面域」。
- 校对页保留：旧/新英文对照、旧译文、新译文输入、待重译/保留旧译标记、行内三源对照、
  新增/删除 key、复制待校对清单、下载 JSON、写到 `待审查/新译`。
- 标签页 12 → **13 个**：概览 / 知识 / 审核 / **校对** / 体检 / 对照 / 回流 / 版本与变更 / 设置 / 导入导出 / 自动 / 模组 / 诊断。

### 验证

- **591 / 591** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.9 — 2026-12-28

### 模组页 · 升级复核改为人工校对辅助工具

- 子页签「升级对比」更名 **「升级复核」**；定位写明：人工校对辅助，不调模型、不自动改旧译文。
- **逐条对照**：旧英文（红）→ 新英文（绿）、旧译文、新译文输入框；
  每条可标 **「待重译 / 保留旧译」**（可一键全标），也可直接填写新译文。
- **行内三源对照**：「查三源」调 `/api/look` 在当前行展开依据；「到对照页」把新英文带到对照页。
- **新增 key** 也列出（带当前译文，可填新译文）；**删除 key** 列出旧英文与旧译。
- **复制待校对清单**：生成纯文本（key + 旧/新英文 + 旧译文 + 标记 + 已填新译）。
- **写出校对结果**：下载 JSON，或 **「写到 待审查/新译」** —— 后端 `POST /api/moddiff`
  以新版本结构生成完整副本、只替换填写的 key，不覆盖旧文件（同名已存在则加 `_校对` 后缀），
  不写 `已上传`；返回 `applied / unknown / diff`。
- `moddiff.ts`：`added` / `removed` 由字符串数组改为对象数组（`key/domain/en/zh`），新增 `unchangedKeys`；
  GET/POST `/api/moddiff` 的相对路径先按项目根解析（`已上传/…`、`待处理/新译/…`），再退回源目录（裸文件名）。
- 新增 `tests/moddiff-write.test.mjs`（3 项：写出副本 / 不覆盖同名 / 忽略未知 key）；`panel-p2` 补充校对断言。

### 验证

- **590 / 590** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.8 — 2026-12-28

### UI（P2：新增三个页签 + 知识页优化）

- **自动页**：输入文件路径 → 「预演」（默认不写盘）/「真跑并写入待审查」，
  展示体检护照 KPI（条目 / TM 填充 / 机械修正 / 空译）、`check.py` 结论与护照全文。
  走 `POST /api/auto`；`已上传` 由后端拒收，`check.py` 不过整批不写。
- **模组页**：三个子页签 —— 档案覆盖（`/api/modprofile`：已维护 / 缺 / 草稿 / 在办模组清单）、
  升级对比（`/api/moddiff`：英文变了 / 新增 / 删除）、界面域（`/api/modscan`）。
- **诊断页**：构建时刻与 Node/pid/uptime（`/api/build`）、运行时、存储位置与目录存在性、
  SQLite schema 版本与各表行数（`/api/diagnose`）、最近 60 条客户端上报（`/api/client-report`）。
- **知识页**：新增排序（最近更新 / 标题）、「只看草稿」筛选、卡片摘要行、
  搜索无结果提示改用 `hd_ask`。
- 标签页从 9 个增到 **12 个**：概览 / 知识 / 审核 / 体检 / 对照 / 回流 / 版本与变更 / 设置 / 导入导出 / 自动 / 模组 / 诊断。
- 新增 `tests/panel-p2.test.mjs`（5 项）。

### 验证

- **587 / 587** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.7 — 2026-12-27

### UI（P1：信息架构）

- **「统计」→「概览」并前移为第一个标签页**：知识条目 / 正文体积 / 知识类型 KPI，
  加**体检摘要**（发现数、R19 条数、覆盖率、error/warn、体检时间）、类型分布、
  备份数、库与索引路径。进入概览同时取 stats / scan / backups / storage。
- **「变更」并入「版本与变更」**：版本历史 + 回退 + 内容哈希变更（记录基线 / 重置）同页，
  删掉独立「变更」页签与 `tab_changes` 渲染入口（`tab_changes.ts` 文件保留但不再注册）。
- **审核页**：新增关键词筛选（标题 / 目标 / 来源 / 理由）与动作类型下拉（全部 / create / update / delete），
  显示「显示 N / M 条」；新增**全选 / 取消全选**、每行勾选框，批量批准/拒绝按勾选项执行
  （未勾选时回退为全部待审）。
- **设置页**：按「审核 / 注入 / 体检与回流 / 导入导出与备份」分组并可折叠；
  顶部搜索框（键名或说明），显示「显示 N / M 项」。
- 标签从 10 个减为 **9 个**：概览 / 知识 / 审核 / 体检 / 对照 / 回流 / 版本与变更 / 设置 / 导入导出。
- 新增 `tests/panel-p1.test.mjs`（5 项）；`client-render` / `client` 测试适配新标签集与概览页。

### 验证

- **582 / 582** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.6 — 2026-12-27

### UI（P0：文案修正 + 已具备后端的按钮）

- **过期文案**：设置页存储/备份说明去掉已删除的「任务」；
  知识页新建来源占位符改为 `待处理/新译/…`；注释里写死的「49 篇」「18 条规则」修正；
  「统计（含任务）」改为「统计」。
- **备份修剪**：设置 → 备份与恢复新增「清理旧备份（保留 5 份）」，
  走 `POST /api/backups {action:'prune', keep:5}`（带二次确认）。
- **增量指纹重置**：体检 → 增量新增「重置指纹」，走 `POST /api/incremental {reset:true}`。
- **按磁盘 .md 重建索引**：导入导出页新增「按磁盘 .md 重建索引」卡片（预演 / 按磁盘导入），
  走 `POST /api/import {mode:'files'}`。
- **单篇导出**：知识详情加「导出」按钮；导入导出页加 slug 输入框 + 「导出这篇」，
  走 `GET /api/export?slug=…`。
- 新增 `tests/panel-p0.test.mjs`（4 项）：过期文案、prune、reset、files/单篇导出。

### 验证

- **577 / 577** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.5 — 2026-12-27

### UI（面板内容区）

- **每页标题 + 一句说明**：内容区顶部统一渲染 `标签名 + desc`，
  不再只有页面顶部的「汉典」；
  说明写在 `TAB_LIST` 元数据里，改一处即可。
- **知识列表改卡片网格**：搜索命中 / 分类浏览都从单行列表改成
  `repeat(auto-fill, minmax(280px, 1fr))` 卡片；标题、类型/日期、草稿标记分层；
  悬停有品牌色描边，键盘焦点环保留；窄槽位限制高度并内部滚动。
- **统计页改 KPI 卡片**：知识条目 / 正文体积 / 知识类型三张指标卡，
  类型分布与库路径放独立卡片。
- `clickRow` 支持可选附加 class（卡片用 `hd-doc-card`），不改变原有拖选保护与键盘行为。

### 验证

- **573 / 573** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.4 — 2026-12-27

### UI（面板标签页）

- 页签从「药丸按钮」改为**下划线式页签**：38px 高、选中 2px 主题色下划线 +
  8% 品牌色底，悬停有背景反馈，键盘焦点环用 `focus-visible`。
- 每个页签加 **16px 线性图标**（知识 / 审核 / 体检 / 对照 / 回流 / 版本 / 变更 / 设置 / 导入导出 / 统计）。
- 「回流」与「版本」之间加**细分组线**：日常页签 / 维护页签分开。
- **紧凑槽位**（侧栏 560px）加左右渐隐遮罩 + 横向滚动；当前页签自动
  `scrollIntoView` 滚进可视区。
- 新增 CSS：`.hd-tabbtn` 悬停/焦点、`.hd-tabbar-compact` 遮罩、`prefers-reduced-motion` 关闭动效。
- 行为不变：`role=tablist/tab`、`aria-selected`、`aria-controls`、roving `tabIndex`、方向键/Home/End 仍保留。

### 验证

- **573 / 573** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.3 — 2026-12-27

### 重构（标签页）

- **单一注册表**：标签元数据收敛到 `TAB_LIST` / `TAB_META`；
  面板内 `TABS` 把「元数据 + 取数 `load` + 渲染 `render`」合成一份，
  删掉分别维护的 `TAB_VIEWS` 与 `loaders` 两张表。
- **取数下沉**：每个 `tab_*.ts` 自带 `loadTabX()`，切页时由
  `TABS.find(t => t.id === tab)?.load?.()` 调用；新增页签只改注册表一行。
- **可访问标签栏**：新增 `tab_bar.ts`，`role="tablist"` / `role="tab"`、
  `aria-selected`、`aria-controls`、roving `tabIndex`，支持
  `←` / `→` / `Home` / `End` 切换；内容区加 `role="tabpanel"`
  （`display: contents`，不改变布局）。
- 新增 `tests/tabbar.test.mjs`（4 项）：语义、roving tabIndex、键盘导航、元数据单一来源。

### 验证

- **573 / 573** 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.2 — 2026-12-27

### 重构（标签页）

- 标签页从「一条 `if / else if` 链 + 每段自己给 `content` 赋值」改为
  **渲染函数 + 注册表**：`tab_*.ts` 各自导出 `renderTabX(): any`，
  `08_panel.ts` 用 `TAB_VIEWS` 按 `tab` 分发，`content = open ? TAB_VIEWS[tab]?.() ?? null : null`。
- 切页取数同样收敛为 `loaders` 表：新增页签 = 一个渲染函数 + `TAB_VIEWS` 一行 + `loaders` 一行。
- 「加载失败 / 加载中」兜底抽成 `renderFallback()`，数据未就绪的页签（审核/体检/回流/统计）
  统一 `if (!data) return renderFallback()`，不再依赖链尾的 `else if (open)`。
- 行为与视觉不变；`08_panel.ts` 结构更接近「页签 = 函数」。

### 验证

- 569 / 569 测试、39 / 39 自检、0 lint error、18 / 18 parity；构建产物已同步安装副本。

## 2.1.1 — 2026-12-27

### 重构

- **面板各标签页渲染拆分**：`src/client/parts/08_panel.ts` 从 2079 行降到约 780 行，
  10 个标签页分支移到独立片段：
  `tab_kb` / `tab_review` / `tab_scan` / `tab_look` / `tab_learn` /
  `tab_versions` / `tab_changes` / `tab_settings` / `tab_transfer` / `tab_stats`。
- `scripts/build.mjs` 的 `@@PART` 内联支持缩进标记与嵌套片段（`08_panel` → `tab_*`），
  构建产物仍是单文件 `lib/client/client.js`，`__ModuleLoader__` 单入口约束不变。

### 验证

- 测试 569 / 569、自检 39 / 39、lint 0 error、parity 18 / 18；构建产物已同步到安装副本。

## 2.1.0 — 2026-12-27

### 重构（不改变对外行为）

- **仓库布局**：`build/lint/reload/selfcheck` 移入 `scripts/`；`lib/` 构建产物不再入库（`.gitignore`）。
  clone 后先 `node scripts/build.mjs` 再安装/测试。
- **`tools.ts` 拆分**：25 个工具按领域拆到 `src/host/tools/{ui,kb,mod,ops}.ts`，
  `tools.ts` 只保留作用域守卫、`when` 与会话可见性调度；共享类型与路径闸在 `tools/shared.ts`，库外策略在 `tools/policy.ts`。
- **`route.ts` 拆分**：41 条 HTTP 路由按领域拆到 `src/host/routes/{panel,review,kb,mod}.ts`，
  `route.ts` 只保留 `RouteSpec` 与 `buildRoutes` 调度。
- **`client.ts` 拆分**：3281 行入口拆成 `src/client/parts/01_core … 08_panel` 片段，
  `scripts/build.mjs` 构建时按 `@@PART` 标记内联成单文件 `lib/client/client.js`（`__ModuleLoader__` 单入口约束不变）。
- **测试按被测模块归位**：删除 `audit*.test.mjs` / `maintenance*.test.mjs` 批次文件，
  用例并入 `changes/incremental/learn/prep/modprofile/look/search/yamlite/paths/scope/lint` 等模块测试；
  新增 `tests/_helpers.mjs` 共享临时知识库夹具。**测试总数仍为 569。**
- **文档与 CI**：新增 `docs/ARCHITECTURE.md`、`docs/DESIGN_DECISIONS.md`（8 条 ADR）、`docs/PORTFOLIO.md`；
  CI 工作流在 `.github/workflows/ci.yml`（Node 22/24 矩阵：build → lint → selfcheck → tests → parity）。

### 验证

- `node --test "tests/**/*.test.mjs"`：569 / 569 通过
- `node scripts/selfcheck.mjs`：39 / 39
- `node scripts/lint.mjs`：0 error
- `node tests/parity.mjs`：18 / 18

## 2.0.1 — 2026-12-23

### 新增

- `hd_modprofile` 现在直接生成**「核心设定（译文实证）」**，不再留「待补」占位：
  按实际译文词频判断题材（枪械/车辆/食物/NPC/服装/医疗…），
  按界面域列代表条目（英文 → 中文），并给出翻译要点；**不编剧情、不猜作者意图**。
- 85 篇存量档案已按此补全（94/94 在办模组档案 100% 有核心设定）。

### 修复

- `walkEntries` 的 `group` 之前误取了第一层模组名（如 `LivingNPC`），
  现在正确取第二层界面域（`UI` / `ItemName` / `Recipes` …），`mod` 字段保留模组名。
  受影响的能力：`hd_modscan`、`hd_prep`、`hd_modprofile`、R19 跨文件判定。

## 2.0.0 — 2026-12-23

这一版是**破坏性**的：删掉了汉典自带的 LLM 与长任务系统，工具从 27 个降到 25 个，
设置从 19 项降到 15 项，数据库 schema 升到 v5。升级后需要重新加载插件。

### 移除

- **内置 LLM**（`llm.ts` / `distill.ts` / `translator.ts` / `moddraft.ts` 的模型部分）。
  依据：累计只产生 4 条知识点候选、**0 条被采纳**；50 篇 LLM 草稿档案从未参与翻译
  （`hd_prep` 过滤 `status: draft`），其中 203 条是模型自述「不知道」。
- 工具 `hd_llm`（模型用量记账）、`hd_distill`（会话提炼）。
- 路由 `GET/POST /api/distill`、`GET/POST /api/llm`，以及 `/api/moddraft` 的 draft/recheck。
- 6 个设置项：`distillEnabled` / `distillBaseURL` / `distillModel` / `distillApiKeyEnv` /
  `distillMinChars` / `distillMaxItems`。
- 数据库 `llm_calls` 表、`.hd/distill` 运行记录。
- **长任务系统**（`tasks.ts`、`hd_tasks`、`/api/tasks`、面板「任务」区、`tasks` 表）。
  依据：移除 LLM 后 `beginTask` 已无任何生产者，是纯死代码。
- 面板的「提炼」与「LLM 用量」两个区块。
- `hd_auto` 的 `useLlm` / `tokenBudget` 参数（它现在是纯确定性流水线）。

### 新增

- **`hd_modprofile`**：模组档案的**事实生成 + 覆盖检查**，把档案维护变成可度量的日常工作。
  - `action=coverage` 列出所有在办模组，按 `hd_prep` 同一判据（文件名或标题行含 workshop id）
    报 `maintained / draft / missing`；
  - `action=draft` 生成档案候选：条目数、界面域分布、术语库已声明译法、
    原版语料查不到的英文、本文件内多译、跨文件分歧 —— **全部是算出来的事实**；
    「核心设定」留空待人补，不再让模型编玩法；
  - 批量入口 `draftMissing()` 一次补齐所有缺档案的模组（复用一次解析结果）。
- **`hd_moddiff`**：模组升级的纯事实对比（原 `hd_moddraft action=diff`）。
- 路由 `GET/POST /api/modprofile`。
- 设置 `backupKeep`（备份保留份数，create 后自动清理）与 `findingsKeepDays`
  （增量指纹「已消失」记录保留天数）。
- `lint.mjs`：零依赖静态检查（未使用 import / 导入路径不存在 / 死导出 / `any` 与空 catch 计数 /
  超大文件）。`pnpm run lint`。
- `gitRoot` 配置与自动发现：`hd_changes` 的 git 加成现在真的生效
  （本项目译文仓库在 `_系统/发布副本/…`，早先永远 `gitAvailable=false`）。

### 修复

- **R19 跨文件多译噪声**（合并 `已上传` 后曾从 20 组涨到 214 组）：
  - 纯颜色词与连接词（`Red`/`Blue`/`and`/`other` 等）不再纳入；
  - 跨模组同词、且各模组内部译法唯一时不再报（那是不同模组的语境差异）；
  - 只有**同一模组内部**出现多译才作为可裁决问题。
  实测：214 组 → **7 组**。
- **`hd_incremental` 指纹漂移**：
  - coverage 的两个发现（原版语料 / 术语库）早先 identity 都是 `coverage:file=xxx`，
    同一文件的两个问题撞成一条（skipped 里能看到同一文件两次）。现在带 `vanilla` / `term` 前缀。
  - R19 的 identity 早先拼入了当前译文变体列表 → 改一处译法就变成「新问题」。
    现在只用 `r19:en=英文`，变体变化视为内容更新。
  - 新增长期消失指纹的自动清理，避免污染 known/active 统计。
- **`hd_learn` 噪声**：预演曾给出 200 个候选，其中 `Tools`/`Unassigned`/`Edit`/`Cook` 这类
  通用词与整句 `An innate activity preference` 会被直接写进术语库。现在过滤：
  单字普通词、通用 UI/属性词、颜色词、整句、动作/配方串（`Open Box (20 Rounds)`）、
  以及译文与原文相同的条目。实测 215 → **132**，且全部是多词术语或型号。
- **备份无限增长**：`.hd/backups` 曾累积 9 份 / 27 MB，`pruneBackups` 只能手动调。
  现在 `create` 后按 `backupKeep` 自动清理。
- **`hd_export` / `hd_import` 的任意路径**：`out` 与 `file` 现在限制在知识库根、
  项目根或系统临时目录内，越界返回 `PATH_FORBIDDEN`。
- **档案标题过长**：多模组合集文件（18 个模组）拼接全部模组名会超过 Windows 路径上限
  （实测 `ENOENT`）。标题最多列 2 个模组 + 数量，完整列表在正文。

### 变更

- `hd_auto` 的空缺条目现在记为 `unfilled` 并以「无翻译记忆可用，交由人工或 agent 补译」
  写进护照；不再有 `llm-drafted` / `llm-failed` 状态。
- 工作协议（`/hd` 唤醒后注入）的收尾清单：模组档案改为
  `hd_modprofile action=coverage` → `draft`，并要求**覆盖率回到 100%**。
- 版本号 1.11.0 → 2.0.0（破坏性变更）。

## 1.11.0 — 2026-12-22

- `hd_prep` 不再按档案正文里的 workshop id 匹配档案（`3782393792` 曾被错配到
  Adaptive Wear System 的档案）。
- 审核队列清理：37 条通过、7 条拒绝，知识 134 → 171 篇。
- `Farming` 术语按用户裁定由「农业」改为「耕作」。

## 1.10.0 — 2026-12-16

- `/hd <路径…>` 工作模式与三处隔离（命令 / 工具 / 注入）。
- 批量任务改为有序队列（一次一个文件，前一个零 error 才进下一个）。

更早的版本见仓库提交历史。
