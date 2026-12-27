# 汉典架构

汉典（Handian）是 Project Zomboid B42 模组汉化项目的**知识库 + 确定性门禁 + 审核流**，以 DSH 宿主插件形式运行。
它**不内置 LLM**：翻译与语义判断由当前会话的 agent（或人）负责，汉典提供上下文、规则、检查与不可绕过的审核边界。

## 1. 运行时形态

```
DSH 宿主进程
├── 宿主侧 src/host/          ← TypeScript，构建为 lib/host/*.js
│   ├── 25 个 hd_* 工具      注册到 DSH tools（when 按会话激活）
│   ├── 41 条 /handian/api/* 路由（内嵌面板用）
│   └── 斜杠命令 /hd          按会话注册（agent.ctx），不常驻
└── 客户端 src/client/         ← 内嵌面板（单入口 bundle），通过 HTTP 取数
```

- **按需唤醒**：未执行 `/hd` 的会话里工具不进声明、不注入提示、命令不可见；别的项目完全隔离。
- **零第三方运行时依赖**：构建用 Node 24 内置 `stripTypeScriptTypes`，SQLite 用 `node:sqlite`。
- **数据与代码分离**：知识库在 `~/.dsh/handian/`（或配置的 `kbRoot`），插件仓库只含代码与文档。

## 2. 模块分层（`src/host/`）

| 层 | 模块 | 职责 |
|---|---|---|
| 基础设施 | `paths` `settings` `db/db` `db/schema` `store` `search` `scope` `yamlite` `changes` | 路径解析、设置校验、SQLite schema 与迁移、`.md`↔SQLite 双存、检索、作用域 |
| 知识库 | `review` `docvers` `transfer` `kbs` `feedback` `invariants` | 审核队列与冲突合并、版本快照、导入导出、多库、反馈、不变量 |
| 体检与回流 | `scan` `incremental` `learn` `rules` `modscan` | R19 跨文件多译、coverage、内容哈希指纹、术语回流、规则对照、界面域分析 |
| 上下文与档案 | `prep` `look` `modprofile` `moddiff` | 单文件上下文包、三源对照、模组档案事实生成/覆盖检查、版本纯事实对比 |
| 流水线 | `automode` `patch` `stylist` | TM 复用 + 机械格式修正 + 不变量门禁 + `check.py` 复检（纯确定性） |
| 交互层 | `tools` `route` `command` `inject` `activation` `index` | 工具注册、HTTP 路由、`/hd` 命令、提示注入、会话激活状态、装配 |

## 3. 数据流

### 3.1 写入（唯一入口：审核候选）

```
agent / 面板 / 导入 / 增量体检
        └─ createProposal(...) ──► proposals 表 (pending)
                                       │ approve()
                                       ▼
                          store.writeDoc()  ──► write_intents 意图（两阶段提交）
                                            ├─ 原子写 .md
                                            └─ 同事务 upsert docs/tags/sources + 删除意图
```

- `已批准的知识绝不被静默覆盖`（S1）：update 候选基于 `contentHash`，目标被改过就转 `conflict`，必须人合并。
- `.md` 是正文源头，SQLite 存副本供快速检索；`syncFromDisk` 启动时核对磁盘与索引。

### 3.2 读路径

- `hd_ask` / 面板搜索 → `search.ts`（权重排序在 LIMIT 之前）
- `hd_prep` → `scan.ts` 读成果与术语/原版语料 + `40_模组档案`（仅 approved）→ 压缩上下文包
- `hd_scan` → 读 待审查/待上传/已上传 全部条目 → R19 / coverage
- `hd_modprofile` → 按成果文件计算事实（类型词频、界面域样本、术语、缺口、多译）→ 档案候选

### 3.3 自动流水线（`hd_auto`）

```
接单 → TM 精确复用 → 机械格式修正 → 不变量门禁 → check.py 复检 → 写 待审查 + 体检护照
```

只写 `待审查`；`已上传` 拒收；`check.py` 不过整批不写；空缺条目如实记入护照，不生成语义译文。

## 4. 关键机制

- **TM 阶段优先级**：`已上传 > 待上传 > 待审查`，防旧译文覆盖新译文。
- **增量指纹**：`findings` 表存稳定 identity（`r19:en=...`、`coverage:vanilla|term:file=...`），
  与译文变体列表解耦；超配额的项不标记，下次仍会报。
- **备份**：`hd_backup create` 自动写入、按 `backupKeep` 修剪；恢复前自动安全备份；失败回滚。
- **路径安全**：`hd_export`/`hd_import` 的路径限制在 KB/项目根/临时目录内。
- **gitRoot 自动发现**：优先含阶段目录的译文仓库，`hd_changes` 的 git 加成真正生效。

## 5. 仓库布局

```
handian/
├── src/host/      宿主侧源码（.ts，唯一真实来源）
├── src/client/    面板源码：client.ts 入口 + parts/ 片段（01_core…08_panel + tab_* 各标签页）
├── tests/         按被测模块命名的测试 + _helpers.mjs
├── scripts/       build / lint / selfcheck / reload
├── docs/          架构、设计决策、作品集说明
├── lib/           构建产物（gitignore）
└── package.json   CHANGELOG.md   README.md   tsconfig.json
```
