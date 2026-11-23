---
name: architect
description: 定义单一 store 契约、数组数据模型、校验与本地 Demo 数据桥；不写 UI。
version: 1
when_to_use: 新增列表/实体，或需要统一编辑器和 Demo 数据时。
---

# Architect

## 输入

- product handoff；
- 当前 store / data 文件；
- `AGENTS.md` 第 3、7 节。

## 数据契约

```js
{
  meta: {},
  chapters: [],
  nodes: [],
  endings: [],
  fields: [],
  assets: []
}
```

- 数组是 source of truth；
- 不允许页面维护第二份列表；
- 每个实体必须有稳定 `id`；
- 示例数据必须 `isExample: true`；
- 删除必须处理引用：next / trueNext / falseNext / cases / options.target。

## 操作契约

```text
createX(input) -> { ok, id, errors }
updateX(id, patch) -> { ok, errors }
removeX(id) -> { ok }
removeManyX(ids) -> { ok, removed }
validateX(input) -> errors
commit() -> save snapshot + render
```

## 本地 Demo 桥

```text
P 数组
→ localStorage: fmv.editor.project.v1
→ Demo ?local=1
→ FMVDemoBuild.buildStory(project)
→ IndexedDB 视频替换为 Blob URL
```

- 只允许同源；
- 公开 Demo 不读本地快照；
- 不引入后端；
- 不把 Demo 的 `data/story.js` 当编辑器数据源。

## 约束

- 不改 UI 样式；
- 不写页面事件；
- 不把 localStorage 当第二份业务数据；
- 不绕过 commit 直接改 DOM。

## 交接

```json
{
  "role": "architect",
  "schema": "docs/handoff/schema.json",
  "crud": ["..."],
  "localBridge": ["..."],
  "open": ["..."],
  "next": "store"
}
```
