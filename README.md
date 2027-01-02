# 汉典（Handian）

[![CI](https://github.com/YHLX1207/handian/actions/workflows/ci.yml/badge.svg)](https://github.com/YHLX1207/handian/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/YHLX1207/handian?label=release)](https://github.com/YHLX1207/handian/releases)
[![License](https://img.shields.io/github/license/YHLX1207/handian)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A522-339933)

Project Zomboid B42 模组汉化的**知识库 + 确定性门禁 + 审核流**，以 DSH 宿主插件形式运行。

它把「查原版实证 → 立术语 → 翻译 → 自检 → 审核」这套流程固化下来。
汉典本身**不内置任何 LLM / API Key / 模型调用**：翻译与语义判断由当前会话的 agent 负责，
汉典只提供知识、上下文、确定性检查（`check.py` 门禁、占位符/数字/标签不变量）与审核边界。

## 项目状态

| 项 | 当前 |
|---|---|
| 版本 | **2.6.3** |
| 测试 | **636 通过 / 0 跳过 / 0 失败**（本机全量数据；无知识库/ASAR 数据环境 630 通过 / 6 跳过 / 0 失败） |
| 自检 / 静态检查 / 对照 | 39 / 39 · 0 error · 18 / 18 |
| CI | Node **22 & 24** 双矩阵，`build → lint → typecheck → selfcheck → tests → parity (fixture)` |
| 规模 | 25 个 agent 工具 · 48 条 HTTP 路由 · 8 个面板标签页 |
| 运行时依赖 | **零第三方依赖**（Node 内置 `stripTypeScriptTypes` + `node:sqlite`） |

## 按需唤醒：`/hd <路径…>`

汉典**默认不存在**：未唤醒时不加载工具、不注入提示词、不在命令面板出现
（命令只在汉化项目内的会话注册）。输入 `/hd <路径…>` 让**当前会话的 agent**
进入汉典工作模式，自动完成该路径上的汉化 / 润色 / 校对 / 维护：

```text
/hd <路径…> [说明]           唤醒 + 把工作指令交给当前会话 agent（主路径）
/hd 维护                      维护汉典本身（体检 / 补档案 / 术语回流 / 知识沉淀）
/hd status                    查询状态与当前工作范围
/hd off                       关闭
/hd 快速 <文件> [写入]        零 token 确定性修正（不点亮工具）
```

输入统一放在 `待处理/` 下：`新译/`（新模组）与 `回流/`（旧翻译回流）**同流程**，
都按翻译处理（空译补全、已译校对），产物只写 `待审查/新译` 或 `待审查/回流`（按输入车道自动分）。
旧路径 `待汉化/`、`待校正/` 的兼容链接已移除，请统一使用 `待处理/新译`、`待处理/回流`。

多个路径或一个目录会建立**有序任务队列**：

```text
/hd "待处理/新译/a.json" "待处理/新译/b.json" "待处理/新译/c.json"
/hd 待审查
```

agent 按列表**一次处理一个文件**：每个都走 `hd_prep` → 翻译/校对 → 门禁 → 写 `待审查` → 自检，
前一个通过后才进入下一个。**不并行、不跳步、不降低质量**；某个文件门禁不过就不写盘并记录失败项。

> 命令名必须是 `[a-z][a-z0-9_-]*`（DSH 协议约束），所以没有 `/汉典`。
> 隔离：唤醒只影响当前会话；别的项目的命令面板看不到 `/hd`。
> 执行者是**当前会话的 agent**；汉典提供工具、工作协议、门禁与记账，不是后台任务系统。

### 缓存友好（降低成本）

汉化是长会话、大前缀的负载，提示缓存命中率直接决定成本量级：

- `/hd` 作为会话**第一个动作** → 全程前缀不变，零击穿；
- 一个任务不要反复 `off`/`on`；
- `快速` 不点亮工具，前缀不动；
- 易变数字只放工具结果，不注入系统提示；
- 任务消息刻意短，规则细节在 `hd_prep` 产物里。

## 能力

| 能力 | 入口 |
|---|---|
| 单文件上下文包（模组档案 + 硬规则 + 原版实证 + 可复用） | `hd_prep` |
| 三源对照：原版 / 术语库 / 我们的译法 | `hd_look` |
| 知识检索（多词 AND，中文 2 字词也查得到） | `hd_ask` |
| 自动汉化：TM 复用 → 机械修正 → 门禁 → 护照（不调模型） | `hd_auto` / `/hd 快速` |
| 全库体检 / 增量 / 术语回流 | `hd_scan` `hd_incremental` `hd_learn` |
| 审核队列 / 冲突合并 / 版本对比 | `hd_review` `hd_conflict` `hd_versions` |
| 导入导出 / 备份 / 多知识库 / 设置 | `hd_export` `hd_import` `hd_backup` `hd_kb` `hd_settings` |
| 界面域分析 / 规则对照 / 版本纯事实对比 | `hd_modscan` `hd_rules` `hd_moddiff` |
| 模组档案事实生成 / 覆盖检查 | `hd_modprofile` |

面板：DSH 输入框附近的「汉典」，含 8 个标签页（概览 / 知识 / 审查 / 体检 / 对照 / 版本与变更 / 设置 / 工具；对照含术语回流、设置含导入导出、工具含自动流水线·模组档案·诊断）。

> `hd_auto` 是**确定性预处理**：TM 精确复用 + 机械格式修正 + `check.py` 门禁。
> 空缺译文与语义判断由当前会话 agent 或人工负责，汉典不会自动生成译文。

## 安全边界

| 边界 | 行为 |
|---|---|
| 写哪里 | 只写 `待审查/新译` 或 `待审查/回流` |
| `已上传` | 直接拒收（`REFUSED_UPLOADED`） |
| 门禁 | `check.py` 不过就整批不写 |
| 基线 | `old` 必须与磁盘逐字相同，不符就转人工 |
| 依据 | 没有可复核依据的补丁直接拒收 |
| 知识写入 | 一律走审核候选（`hd_propose` → `hd_review`），批准才落盘；冲突必须人合并 |

## 工作协议（唤醒后注入）

`/hd` 唤醒后，系统提示里会多一段**稳定**的工作协议，告诉 agent：

- 流程：`hd_prep` 取上下文 → 分诊 → 处理 → 门禁（`check.py` + 不变量）→ 写 `待审查` → 收尾维护 → 报告；
- 判据优先级：**原版实证 > 规范示例 > 推理**；
- 边界：不写 `已上传`、不绕过 `check.py`、术语源头与知识改动走候选；
- 收尾维护清单：`hd_moddiff` / `hd_learn` / `hd_propose` / `hd_scan` / `hd_feedback`；
- 停止条件：清单清空 / 连续无进展 / 预算到顶 / 用户打断。

协议是静态文本（不含篇数、路径等易变内容），按会话钉住，不击穿提示缓存。

## 模块结构

```
src/host/            宿主侧：知识库、体检、审核、上下文包、档案、自动流水线
  tools/             25 个 agent 工具，按领域拆（ui / kb / mod / ops）
  routes/            48 条 HTTP 路由，按领域拆（panel / review / kb / mod）
src/client/          内嵌面板（单入口 bundle）
  client.ts          入口：window.__ModuleLoader__.load
  parts/             构建期内联的片段
    01_core … 07_icon  类型 / 样式 / 取数 / Markdown / diff / toast / 图标
    08_panel           面板骨架：状态、动作、页头、输出
    tab_*              8 个一级标签页 + 子视图渲染（知识 / 审查 / 体检 / 对照 /
                       版本 / 变更 / 设置 / 导入导出 / 统计）
tests/               按被测模块命名的测试 + _helpers.mjs 共享夹具
scripts/             build.mjs · lint.mjs · selfcheck.mjs · reload.mjs
docs/                ARCHITECTURE.md · DESIGN_DECISIONS.md · PORTFOLIO.md
lib/                 构建产物（gitignore，由 scripts/build.mjs 生成）
```

客户端源码拆成 `parts/*.ts`，由 `scripts/build.mjs` 按 `@@PART` 标记**内联成单文件**
`lib/client/client.js`——`__ModuleLoader__` 只加载一个入口，这是平台约束，不是没拆干净。

## 知识库结构

目录职责、不可移动清单与硬编码引用表见 `00_索引/知识库结构说明.md`。
整理时按该文件执行，**不要**随意移动 `10_规范` / `30_语料` 下的 `.md`。

`40_模组档案/` 顶层档案统一命名 `<可读slug>-<workshopId>.md`（标题行仍含 workshop id）；
`90_工具/` 根目录是 CLI（`build.py` / `check.py` / `query.py` …），私有模块在 `90_工具/lib/`。

## 配置

数据位置由 `~/.dsh/handian-location.json` 决定：

```json
{ "kbRoot": "~/.dsh/handian", "projectRoot": "/path/to/your/localization-project" }
```

> 示例是占位值：真实值由安装位置决定，不要把本机路径写进仓库。

设置方式：`hd_settings` 工具、面板「设置」页，或 `POST /handian/api/settings`。
当前设置只剩注入 / 体检回流 / 导入导出 / 备份保留等 7 项确定性配置；**没有任何模型或密钥配置**。

## 安装与升级

仓库只提交 `src/`（`lib/` 是构建产物，不入库）。clone 后先构建再安装：

```powershell
node scripts/build.mjs                                # .ts → lib/*.js（零第三方依赖）
dsh plugin --profile desktop add file:<本包目录或 .tgz>
```

安装或升级后可用 `node scripts/reload.mjs` 重载；只有组件新增/删除才需要重启 DSH。

如自行打包分发：先构建，再 `pnpm pack` 生成 `handian-<版本>.tgz`，然后
`dsh plugin --profile desktop add file:<绝对路径>\handian-<版本>.tgz`。
打包前必须先 `node scripts/build.mjs`（`build-info.js` 带构建时刻）。

## 开发与 CI

```powershell
node scripts/build.mjs               # 构建 src/ → lib/
node scripts/lint.mjs                # 零依赖静态检查
node --test "tests/**/*.test.mjs"    # 636 项（本机全量数据全部通过；无数据环境 6 项自动跳过）
node scripts/selfcheck.mjs           # 39 项插件清单审计
npm run parity:fixture              # CI 固定小数据集 18 项对照（漂移必 exit 1）
node tests/parity.mjs                # 本机真实语料的 18 项对照基线
node tests/parity.mjs --save         # 数据确认变了才刷新基线
npm run typecheck                   # tsc --noEmit（CI 必跑，0 error）
```

CI：`.github/workflows/ci.yml`，Node 22 / 24 矩阵，步骤为
`build → lint → typecheck → selfcheck → tests → parity (fixture)`（CI 用 `tests/fixtures/parity-data` 固定小数据集对照，本机全量数据用 `node tests/parity.mjs`）。
无知识库数据的机器（CI/新装）上，依赖本机数据的少数用例会自动跳过（3 项主题令牌核对依赖 DSH asar，3 项端到端自动汉化依赖本机项目文件）。

## 文档

- [架构](docs/ARCHITECTURE.md)
- [设计决策（ADR）](docs/DESIGN_DECISIONS.md)
- [作品集说明](docs/PORTFOLIO.md)
- [更新日志](CHANGELOG.md)

## 许可

Apache License 2.0；详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
