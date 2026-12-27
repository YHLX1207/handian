# 更新日志

本文件记录汉典（Handian）的**实质性变化**。格式按版本倒序，类型分组参考 Keep a Changelog。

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
