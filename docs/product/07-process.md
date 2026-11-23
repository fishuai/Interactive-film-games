# 产品规划流程 / Planning Process

目标：一个人能跑，小团队能接，不被重型流程拖死。

## 1. 原则

1. **Now / Next / Later**，不做 300 项大 roadmap。
2. **先纵向切片**：一条可玩的流程打通，再加功能。
3. **不可逆决策写 ADR**，普通功能写 Spec。
4. **每个功能可独立发布**。
5. **质量门禁先于功能数量**。
6. **路线图每 4 周校准一次**，不接受长期漂移。
7. **一个事实来源**：GitHub Issue + docs，不用聊天记录当需求库。

## 2. 角色

单人时一人全兼；小团队时明确：

| 角色 | 负责 |
|---|---|
| Product | 范围、优先级、验收 |
| Tech Lead | schema、compiler、架构、review |
| Content / Design | 节点、台词、交互、视觉 |
| QA | 空态、CRUD、迁移、Demo |
| AI agents | 按 `skills/` 分工，产出 handoff |

## 3. 节奏

```text
每周：Backlog triage
每两周：可发布版本
每四周：路线图校准
每季度：架构/数据模型 review
```

小团队不需要 Sprint 仪式；需要的是固定发布节奏和明确验收。

## 4. 一个需求怎么走

```text
Idea
  → Issue
  → Spec
  → ADR（仅数据/架构/部署）
  → Tasks
  → PR
  → CI
  → QA
  → Review
  → Release
  → Retro
```

### Spec 必须包含

```md
# 功能名

## 问题
## 用户
## 范围
## 不做什么
## 数据影响
## 交互流程
## 验收标准
## 测试计划
## 迁移/回滚
```

### ADR 必须包含

```md
# D-XXX 标题

Status: proposed / accepted / rejected / open
Context:
Decision:
Consequences:
Revisit:
```

### PR 必须包含

```text
What / Why
Screenshots / recording
Tests
Schema impact
Migration
Risk / rollback
```

## 5. GitHub 设置

### Projects

```text
Backlog
Ready
In Progress
Review
QA
Blocked
Done
```

字段：

```text
Area: schema / compiler / editor / player / assets / infra
Type: feature / bug / migration / docs
Risk: low / medium / high
Spec: link
ADR: link
```

### Labels

```text
area:schema
area:compiler
area:editor
area:player
area:assets
type:bug
type:feature
type:migration
risk:data
needs:adr
needs:test
```

### Issue Forms

- Feature request
- Bug report
- Schema change
- Migration / compatibility

### Branch protection

- `main` 必须通过 CI；
- 至少 1 个 review；
- schema/compiler 需要 Tech Lead；
- 禁止直接 push main。

### CODEOWNERS

```text
packages/schema/    @tech-lead
packages/compiler/  @tech-lead
packages/runtime/   @tech-lead
```

## 6. 质量门禁

### Definition of Ready

- 有 Spec；
- 有验收；
- 数据影响明确；
- 依赖已识别；
- 不需要“以后再补”的关键决策。

### Definition of Done

- 功能可用，不是只读；
- 空态 / 新增 / 编辑 / 删除 / 批删 / 必填；
- 错误处理；
- 自动测试；
- 文档/决策更新；
- 迁移（如果 schema 变了）；
- 没有占位按钮；
- 本地 Demo 与编辑器一致。

## 7. 路线图格式

只维护三段：

```text
Now    当前 2–4 周
Next   下一个里程碑
Later  方向，不承诺日期
```

每个条目：

```text
问题 / 用户价值 / 验收 / 依赖 / 风险
```

不要维护“302 个功能”的清单。  
OpenCut 的 roadmap 很值得看，但它也暴露了功能膨胀和路线图失真的问题。

## 8. 发布

- Changesets / changelog；
- semver；
- schema 单独版本；
- 发布前 migration test；
- 构建产物带 `projectRevision` + `contentHash`；
- 保留最近 2–3 个可回滚版本。

## 9. 指标

- 新建项目到第一次本地 Demo 的时间；
- 工程导入成功率；
- 断链/缺素材发布数；
- 编辑器与 Demo 不一致 bug 数；
- CI 通过率；
- 每个版本迁移失败数；
- 关键 CRUD 自动化覆盖。

## 10. AI 协作

- 先读 `AGENTS.md`；
- 只加载一个角色 skill；
- Spec/ADR 作为输入；
- 子 agent 返回 handoff JSON；
- 人负责验收和不可逆决策；
- Reviewer 按固定阻断项打回。

## 11. 反模式

- 用聊天记录当需求库；
- 先写 100 个功能再补测试；
- 数据模型边写边改，没有迁移；
- 用“原型”解释占位按钮；
- Roadmap 半年不校准；
- 用 AI 生成大量代码但没有验收。
