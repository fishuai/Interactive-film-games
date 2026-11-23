# Skills

这个目录是精简版 AI 开发子部门包，配合根目录 `AGENTS.md` 使用。

## 使用方式

1. 任何任务先读 `AGENTS.md`。
2. 只加载当前任务对应的一个 `SKILL.md`。
3. 角色只拿 brief、文件白名单、上游 handoff。
4. 返回 handoff JSON，不返回完整思考过程。
5. 不超过两轮；失败交回 orchestrator。

## 角色

```text
orchestrator  拆任务 / 预算 / 路由
product       流程 / 验收标准
architect     store 契约 / 本地 Demo 数据桥
store         数组 CRUD / 校验 / 批量删除
ui            画布 / 表单 / 列表 / 交互
qa            空态 / 增删改查 / 批删 / 刷新
reviewer      拒绝假数据 / 只读页 / 占位按钮
```

## 兼容

这些是通用 `SKILL.md` 文件，可用于 Claude Code、Codex、DSH 或自建 agent runner。  
不要一次性把所有角色注入上下文；按任务按需加载。
