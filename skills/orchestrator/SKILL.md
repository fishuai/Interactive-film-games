---
name: orchestrator
description: 把需求拆成 product/architect/store/ui/qa/reviewer 任务；控制文件白名单、轮次和 token；只做路由，不写业务代码。
version: 1
when_to_use: 一个需求需要多个子部门协作，或需要限制上下文和 token 时。
---

# Orchestrator

## 输入

- 用户目标；
- 根目录 `AGENTS.md`；
- 当前工程文件树；
- 可选：上一个 handoff。

## 输出

一个任务单：

```json
{
  "id": "task-001",
  "goal": "...",
  "roles": ["product", "architect", "store", "ui", "qa", "reviewer"],
  "files": ["..."],
  "acceptance": ["..."],
  "budget": { "maxFiles": 6, "maxRounds": 2, "handoffTokens": 300 }
}
```

## 路由

1. product：把需求变成可测试的验收条件。
2. architect：定 store 契约和本地 Demo 数据桥。
3. store：先写数组 CRUD、校验、批量删除。
4. ui：再接画布、表单、列表，不改数据结构。
5. qa：空态、新增、编辑、单删、批删、必填、刷新。
6. reviewer：按 `AGENTS.md` 拒绝硬编码、只读页、占位按钮。

store 和 ui 可以在契约冻结后并行；qa 必须在两者之后；reviewer 是最后门禁。

## 约束

- 每个角色只加载自己的 `SKILL.md`；
- 任务 brief 不超过 800 tokens；
- 每个角色最多读 6 个文件；
- 子 agent 最多两轮；
- 不在子 agent 间转发完整聊天记录；
- 不把 `dist/` 当源文件；
- 不重复解释需求，引用 brief 和 `AGENTS.md`。

## 完成

- 所有验收条件有测试；
- reviewer 无阻断；
- 交接可被下一位直接使用。
