# 汉典（Handian）

Project Zomboid B42 模组汉化的**知识库 + 半自动流水线**，以 DSH 宿主插件形式运行。

它把「查原版实证 → 立术语 → 翻译 → 自检 → 审核」这套流程固化下来，
并把确定性检查（`check.py` 门禁、占位符/数字/标签不变量）与模型判断分开：
**模型只产数据，写入由确定性代码完成。**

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

命中率用 `hd_llm` 查看（已适配 DeepSeek / OpenAI / Anthropic 三种缓存字段）。

## 能力

| 能力 | 入口 |
|---|---|
| 单文件上下文包（模组档案 + 硬规则 + 原版实证 + 可复用） | `hd_prep` |
| 三源对照：原版 / 术语库 / 我们的译法 | `hd_look` |
| 知识检索（多词 AND，中文 2 字词也查得到） | `hd_ask` |
| 自动汉化：TM 复用 → 机械修正 →（可选）LLM 起草 → 门禁 → 护照 | `hd_auto` / `/hd 快速` |
| 全库体检 / 增量 / 术语回流 | `hd_scan` `hd_incremental` `hd_learn` |
| 审核队列 / 冲突合并 / 版本对比 | `hd_review` `hd_conflict` `hd_versions` |
| 导入导出 / 备份 / 多知识库 / 设置 | `hd_export` `hd_import` `hd_backup` `hd_kb` `hd_settings` |
| 界面域分析 / 规则对照 / 档案起草 | `hd_modscan` `hd_rules` `hd_moddraft` |

面板：DSH 输入框附近的「汉典」，含 10 个标签页（知识 / 审核 / 体检 / 对照 / 回流 / 版本 / 变更 / 设置 / 导入导出 / 统计）。

> `hd_auto` 的默认路径是**确定性预处理**：TM 精确复用 + 机械格式修正 + `check.py` 门禁。
> `useLlm=true` 只适合低风险草稿，**正式翻译与语义判断由当前会话 agent 负责**。

## 安全边界

| 边界 | 行为 |
|---|---|
| 写哪里 | 只写 `待审查/新译` 或 `待审查/回流` |
| `已上传` | 直接拒收（`REFUSED_UPLOADED`） |
| 门禁 | `check.py` 不过就整批不写 |
| 模型 | 只产 `{key, old, new, evidence}`，不碰文件 |
| 基线 | `old` 必须与磁盘逐字相同，不符就转人工 |
| 依据 | 没有可复核依据的补丁直接拒收 |

## 工作协议（唤醒后注入）

`/hd` 唤醒后，系统提示里会多一段**稳定**的工作协议，告诉 agent：

- 流程：`hd_prep` 取上下文 → 分诊 → 处理 → 门禁（`check.py` + 不变量）→ 写 `待审查` → 收尾维护 → 报告；
- 判据优先级：**原版实证 > 规范示例 > 推理**；
- 边界：不写 `已上传`、不绕过 `check.py`、术语源头与知识改动走候选；
- 收尾维护清单：`hd_moddraft` / `hd_learn` / `hd_propose` / `hd_scan` / `hd_feedback`；
- 停止条件：清单清空 / 连续无进展 / 预算到顶 / 用户打断。

协议是静态文本（不含篇数、路径等易变内容），按会话钉住，不击穿提示缓存。

## 配置

数据位置由 `~/.dsh/handian-location.json` 决定：

```json
{ "kbRoot": "~/.dsh/handian", "projectRoot": "/path/to/your/localization-project" }
```

> 示例是占位值：真实值由安装位置决定，不要把本机路径写进仓库。

LLM（模式 A 与知识提炼需要）三个设置键：

| 键 | 默认 |
|---|---|
| `distillBaseURL` | `https://token.sensenova.cn/v1` |
| `distillModel` | `deepseek-flash` |
| `distillApiKeyEnv` | `KNOWHUB_SENSENOVA_API_KEY`（环境变量名，不是密钥） |

设置方式：`hd_settings` 工具、面板「设置」页，或 `POST /handian/api/settings`。

## 安装

```powershell
dsh plugin --profile desktop add file:<本包目录或 .tgz>
```

安装或升级后可用 `node reload.mjs` 重载；只有组件新增/删除才需要重启 DSH。

## 开发

```powershell
node build.mjs                       # .ts → lib/*.js（Node 内置类型剥离，零第三方依赖）
node --test "tests/**/*.test.mjs"    # 656 项
node selfcheck.mjs                   # 39 项插件清单审计
node tests/parity.mjs                # 18 项对照基线
```

## 许可

Apache License 2.0；详见 [LICENSE](LICENSE) 与 [NOTICE](NOTICE)。
