# 决策记录 / Decision Log

状态：

- `accepted` 已确认
- `proposed` 有建议，未最终确认
- `open` 待定
- `rejected` 明确不做

> 改数据模型、存储、编译器、部署方式前，先在这里加一条。  
> 每条决策都要写 Context / Decision / Consequences / Revisit。

## 摘要

| ID | 决策 | 状态 | 影响 |
|---|---|---|---|
| D-001 | 打开项目直接进画布 | accepted | 产品入口 |
| D-002 | 章节用顶部下拉 + 画布框，不做常驻章节树 | accepted | 导航 |
| D-003 | 条件节点是剧情门 / 分流，不是编程 if/else | accepted | 数据模型 / 运行时 |
| D-004 | 视频绑定节点，不做独立素材节点 | accepted | 画布语义 |
| D-005 | 不做 AI 助手 | accepted | 范围 |
| D-006 | 本地编辑器与本地 Demo 同源统一；公开 Demo 用构建快照 | accepted | 数据 / 部署 |
| D-007 | 默认空列表；最多 1 条示例，可删除 | accepted | 产品规则 |
| D-008 | 条件 = 字段库 + 单层 AND/OR 规则组 | accepted | 条件 |
| D-009 | 本地优先：localStorage + IndexedDB，先不做后端 | accepted（临时） | 存储 |
| D-010 | 一个 origin 一个工程 | open | 多项目 |
| D-011 | Project → Story 只由一个 compiler 生成 | proposed | 工程化 |
| D-012 | schema v2 + 迁移器 | proposed | 数据 |
| D-013 | 所有列表必须有 CRUD + 批删 + 必填校验 | accepted | 验收 |
| D-014 | 编辑器引入 undo / redo | proposed | 编辑体验 |
| D-015 | 媒体内容 hash / Git LFS / 对象存储 | proposed | 资产 |
| D-016 | monorepo：apps + packages | proposed | 工程结构 |
| D-017 | GitHub 管理：Projects + Issue Forms + PR 模板 + CODEOWNERS | proposed | 流程 |
| D-018 | 云端协作 / 线上实时同步 | open | 长期 |
| D-019 | 条件不满足时的行为 | open | 运行时 / 校验 |
| D-020 | 长期存储：本地 Oracle（Docker）+ 对象存储预留 | accepted（本地）/ proposed（团队） | 数据 |
| D-021 | 本地实时预览 / 发布版实时 Demo | proposed | 发布 |

---

## D-001 打开项目直接进画布

- Status: accepted
- Context: 早期有故事板/首页方案；用户明确要工作台。
- Decision: 项目打开即画布；不做故事板首页。
- Consequences:
  - 首屏必须是可用画布；
  - 空项目要有明确空态；
  - 以后加项目列表，是“进入项目之前”，不是项目内部首页。
- Revisit: 当项目数量 > 10，考虑项目首页/最近项目。

## D-002 章节用顶部下拉 + 画布框

- Status: accepted
- Context: 左侧常驻章节树占空间，且与画布工作台冲突。
- Decision: 顶部章节下拉；画布章节框；需要大纲时用可收起抽屉。
- Consequences:
  - 章节不是永久侧栏；
  - 拖入章节框/改章节归属需要明确交互；
  - 章节数量多时需要搜索/折叠。
- Revisit: 章节超过 20 个时，增加大纲抽屉。

## D-003 条件节点是剧情门 / 分流

- Status: accepted（语义方向）；condition false 的具体行为 open
- Context: 用户明确 IF 不是编程 if/else，而是“如果满足某个条件则进行”的剧情条件。
- Decision:
  - `IF` 的 UI 改为 **条件通过 / Condition Gate**：一个输入，一个“通过”输出；可选“否则/fallback”输出。
  - `Switch` 的 UI 改为 **条件分流 / Condition Router**：一个输入，按顺序匹配条件，第一个满足的路由；可选 default。
  - 条件尽量放在边/选项上；条件节点只是可视化门。
- Consequences:
  - 不再强制 true/false 两个端口；
  - 条件不满足时必须有明确策略：停止 / fallback / 跳过 / 回退；
  - 校验要提示“可能无路可走”的条件；
  - 运行时不能把条件节点当成普通 if 节点。
- Revisit: 确认 false 行为后再冻结 schema。

## D-019 条件不满足时的行为

- Status: open
- Context: 条件门必须有失败路径，否则会卡死。
- Decision: 待定。
- 候选:
  1. 停止并显示“条件不满足”；
  2. 走 fallback 节点；
  3. 跳过该节点继续；
  4. 回到上一个选择。
- 建议: 默认停止 + 可选 fallback；校验强制提示。
- Consequences: 直接影响运行时、校验和编辑器端口。

## D-020 长期存储

- Status: accepted（本地 Oracle）/ proposed（团队云端）
- Context: localStorage + IndexedDB 只适合单机原型；项目需要 Oracle 表结构。
- Decision:
  - 单人阶段：本地 Oracle Database Free（Docker），专用 `FMV_EDITOR` schema；23 张 `FMV_*` 表，一表一子功能；媒体字节存 BLOB。
  - 编辑器当前用 localStorage 做运行时缓存；通过 `db-import` 导入工程，后续接 `ProjectRepository`/API。
  - 小团队阶段：同一 Oracle schema + API + 对象存储；API 负责权限/版本/发布。
  - Git/LFS 只适合技术团队的小体量项目，不作为默认产品方案。
- Consequences:
  - 需要 `ProjectRepository` 适配器；
  - 需要 revision / contentHash；
  - 需要迁移和备份策略；
  - localStorage 不再是长期主存；
  - BLOB 会放大数据库，后续大媒体转对象存储。

## D-021 Demo 实时更新

- Status: proposed
- Context: 本地预览和公开 Demo 是两种不同实时性。
- Decision:
  - 单人本地：同源工程 + compiler + BroadcastChannel，实时预览，不需要后端。
  - 小团队/线上：后端保存 revision，worker 编译，Demo 读取已发布 revision；用 SSE/WebSocket 通知新版本。
  - 公开 Demo 默认只读“已发布版本”，不读半编辑的 draft。
- Consequences:
  - 需要 draft / published 两个状态；
  - 需要发布按钮和回滚；
  - 不能把每次击键都广播给观众；
  - 纯静态托管无法做到线上实时。


## D-004 视频绑定节点

- Status: accepted
- Context: 类似生成式画布可能把素材做成独立节点。
- Decision: 场景/选择/结局节点直接绑定视频；IF/Switch 不绑定。
- Consequences:
  - 画布连线只表达剧情流，不表达素材流；
  - 素材库是资源面板，不是图的一部分；
  - 一个素材可被多个节点引用。
- Revisit: 如果出现复杂素材加工链，再引入资产节点。

## D-005 不做 AI 助手

- Status: accepted
- Context: 用户明确不需要助手；LibTV/TapNow 的 agent 不是当前目标。
- Decision: 不加入对话式生成、自动写剧情、生成分镜。
- Consequences:
  - 范围更窄；
  - 不引入模型/额度/审核；
  - 保持工作台可预测。
- Revisit: 只有用户明确要求时再评估。

## D-006 本地统一，公开快照

- Status: accepted
- Context: 静态托管不能读编辑器 localStorage。
- Decision:
  - 本地 `127.0.0.1` / `localhost` 自动读同源工程；
  - 其他域名用构建快照；
  - `?local=1` 强制本地，`?local=0` 强制静态。
- Consequences:
  - 本地编辑器和 Demo 同一份数据；
  - 线上不会实时更新；
  - 跨设备必须导出/导入或后端。
- Revisit: 需要线上协作时，考虑后端。

## D-007 默认空列表 + 最多一条示例

- Status: accepted
- Context: 原型里示例数据太多，掩盖真实状态。
- Decision: 默认空；最多 1 条 `isExample: true` 的可删除示例。
- Consequences:
  - 首次打开必须能完成新增；
  - 示例不能混进真实列表；
  - QA 必须从空态开始测。
- Revisit: 无。

## D-008 条件 = 字段库 + 单层规则组

- Status: accepted
- Context: 固定 label/note/status 无法表达自定义条件。
- Decision:
  - 项目字段库：number/text/boolean/enum；
  - 规则：field/op/value；
  - 单层 all/any。
- Consequences:
  - 运行时编译为 flag 条件；
  - 旧 `expr` 需要迁移；
  - 多组嵌套尚未支持。
- Revisit: 需要复杂条件时，增加 group / condition node。

## D-009 本地优先存储

- Status: accepted（临时）
- Context: 没有后端也要完整演示。
- Decision: 数组是运行时源；localStorage 快照；IndexedDB 视频。
- Consequences:
  - 清站点数据会丢；
  - 一个 origin 一份工程；
  - 不适合多人。
- Revisit: v2 引入文件系统/云端。

## D-010 一个 origin 一个工程

- Status: open
- Context: 当前 key 固定 `fmv.editor.project.v1`。
- Decision: 暂时单工程。
- Consequences: 无法并列管理多个项目。
- Revisit: 需要项目列表时，改成 `projects/{id}` + index。

## D-011 单一 compiler

- Status: proposed
- Context: 目前 `demo-build.js` 有两份。
- Decision: `packages/compiler` 唯一实现 Project → Story。
- Consequences:
  - 删除两份复制；
  - 所有输出走同一编译器；
  - 需要 golden tests。
- Revisit: 无。

## D-012 Schema v2 + 迁移器

- Status: proposed
- Context: `schemaVersion: 1` 没有迁移。
- Decision: schema 包 + 迁移函数 + fixtures。
- Consequences:
  - 旧工程能升级；
  - 改模型必须写迁移；
  - 导入前校验。
- Revisit: 每次 breaking change。

## D-013 列表 CRUD 验收

- Status: accepted
- Context: 原型有只读/占位。
- Decision: 每个列表新增/编辑/单删/批删/必填/刷新；没有就视为未完成。
- Consequences:
  - Reviewer 可直接打回；
  - QA 必须覆盖空态。
- Revisit: 无。

## D-014 Undo / Redo

- Status: proposed
- Context: 编辑器没有撤销，误删风险高。
- Decision: command log + snapshot；至少节点/章节/条件可撤销。
- Consequences:
  - 数据层必须可序列化；
  - 需要事务边界；
  - 局部撤销比全量复杂。
- Revisit: v1 前完成。

## D-015 媒体存储

- Status: proposed
- Context: 150MB 工程不能进普通 Git。
- Decision:
  - 内容 hash；
  - Git LFS 仅用于小样；
  - 大视频对象存储/R2/S3；
  - 工程只引用 manifest。
- Consequences:
  - 离线导出需打包媒体；
  - 需要清理孤儿资源。
- Revisit: 云端阶段。

## D-016 Monorepo

- Status: proposed
- Context: 单文件原型难长期维护。
- Decision: pnpm + Turborepo：
  - apps/studio
  - apps/player
  - packages/schema/compiler/runtime/editor-core/cli
- Consequences:
  - 初期迁移成本；
  - 共享类型和测试更容易。
- Revisit: schema v2 稳定后。

## D-017 GitHub 管理

- Status: proposed
- Context: 目前只有聊天和文档。
- Decision:
  - Projects 看板；
  - Issue Forms；
  - PR 模板；
  - CODEOWNERS；
  - branch protection；
  - Actions。
- Consequences:
  - 需要持续维护；
  - 小团队也值得。
- Revisit: 无。

## D-018 云端协作

- Status: open
- Context: 长期可能需要多人、线上项目、权限。
- Decision: 暂不做。
- Consequences: 目前仅本地/快照。
- Revisit: 当出现真实多人需求。

---

## 新增决策模板

```md
## D-XXX 标题

- Status: proposed
- Context:
- Decision:
- Consequences:
- Revisit:
```
