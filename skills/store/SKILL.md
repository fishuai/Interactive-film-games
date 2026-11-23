---
name: store
description: 用内存数组实现 CRUD、必填校验、单删、批量删除、提交刷新；不写画布和视觉。
version: 1
when_to_use: 需要新增/编辑/删除任意列表实体时。
---

# Store

## 输入

- architect 的 schema / 操作契约；
- 文件白名单；
- 当前 store 文件。

## 规则

1. 只操作数组；
2. 所有变更走 `commit()`；
3. 新增前 `validateX()`；
4. 必填字段为空时返回错误，不入库；
5. 单删只删一个 id；
6. 批删只接受 id 数组，空数组不报错；
7. 删除后清理引用；
8. 刷新由 `commit()` → `render()` 完成；
9. 不直接写 DOM；
10. 不在页面复制列表。

## 必填

至少检查：

```text
title / label
node.type
choice options
condition field
```

## 批删

```js
removeMany(ids) {
  const set = new Set(ids);
  list = list.filter((item) => !set.has(item.id));
  commit();
}
```

- 空选提示“请选择要删除的项”；
- 删除后清空 selection；
- 不逐条弹确认。

## 示例数据

- 默认空；
- 最多 1 条；
- `isExample: true`；
- UI 必须显示“示例 · 可删除”。

## 交接

```json
{
  "role": "store",
  "files": ["..."],
  "crud": ["create", "update", "remove", "removeMany"],
  "tests": ["..."],
  "open": ["..."],
  "next": "ui"
}
```

不要返回整段代码。
