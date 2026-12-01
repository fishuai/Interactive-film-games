# Interactive-film-games AI Development Contract

本文件是这个仓库的 AI 开发总约束。任何子部门、子 agent、代码生成任务都必须先读本文件，再加载对应 `skills/<role>/SKILL.md`。

## 1. 项目目标

- 本地影游编辑器 + 本地 Demo 播放器；
- 编辑器与本地 Demo 共用同一份工程数据；
- 没有后端也能完整演示；
- 页面是真实可交互的前端闭环，不是只读展示。

## 2. 不可协商的规则

1. 页面默认列表为空。
2. 最多允许 1 条示例数据，必须带 `isExample: true` 和「示例 · 可删除」标记。
3. 禁止在页面或常量里写死一批虚假列表冒充业务数据。
4. 每个列表必须有：新增、编辑、单行删除、批量删除。
5. 所有表单必须有必填校验。
6. 提交成功后必须刷新列表，不要求用户手动刷新。
7. 所有按钮必须绑定真实事件；禁止只弹 toast 的占位按钮。
8. 弹窗必须能关闭；表单必须能提交。
9. 数据操作只改数组，再由统一 `commit()` 刷新视图。
10. 编辑器与本地 Demo 必须读取同一份工程快照，不允许各自维护一份示例 story。

## 编辑器 UI

修改编辑器 UI 或功能入口时，按 [UI 技能的工作台规则](skills/ui/SKILL.md#工作台规则)实现和验收。新增入口前先检查现有面板、控件和命令是否能复用。

## 3. 数据源

编辑器内存数组是唯一运行时数据源：

```js
project = {
  meta, chapters, nodes, endings, fields, assets
}
```

- 数组是 source of truth；
- `localStorage` 只是同源快照，不是第二份业务数据；
- 本地上传视频存 IndexedDB：`fmv.editor.media / files`；
- Demo 只在 `?local=1` 时读取同源快照，并通过 `FMVDemoBuild.buildStory()` 转换；
- 非 `?local=1` 的公开 Demo 继续使用构建快照。

## 4. 角色路由

| 角色 | 只负责 | 不负责 |
|---|---|---|
| `orchestrator` | 拆任务、文件白名单、预算、交接 | 写业务代码 |
| `product` | 用户流程、验收标准 | 技术选型 |
| `architect` | 数据模型、store 契约、本地桥 | UI 细节 |
| `store` | 数组 CRUD、校验、批量删除 | 画布样式 |
| `ui` | 画布、表单、列表、交互 | 修改数据模型 |
| `qa` | 空态、必填、增删改查、批删、刷新 | 改需求 |
| `reviewer` | 按规则打回不合格实现 | 重写功能 |

完整说明见 `skills/<role>/SKILL.md`。

## 5. Token 预算

- 常驻上下文只加载本文件 + 一个角色 skill；
- 每个 `SKILL.md` 不超过 150 行；
- 每次任务最多读 6 个文件；
- 大文件只读相关区间；
- 子 agent 最多 2 轮；
- 交接 JSON 不超过 300 tokens；
- 不重复粘贴验收标准，引用本文件；
- 不用全仓库扫描代替定位。

## 6. 交接格式

每个角色只返回：

```json
{
  "role": "store",
  "task": "章节列表 CRUD",
  "files": ["src/store/chapters.js"],
  "changed": ["..."],
  "decisions": ["..."],
  "tests": ["..."],
  "open": ["..."],
  "next": "qa"
}
```

不要返回思考过程、完整日志或重复需求。

## 7. 本地 Demo 统一

```text
编辑器 P 数组
  → commit() + localStorage 快照
  → Demo ?local=1
  → FMVDemoBuild.buildStory(project)
  → 同一份 Demo 播放器
```

- 编辑器按钮「本地 Demo」打开 `../?local=1`；
- 本地视频从 IndexedDB 取 Blob URL；
- 编辑器和 Demo 必须同源；
- 线上公开 Demo 不读本地快照，只使用构建结果。

## 8. 完成定义

- 空态可见；
- 新增/编辑/删除/批删全部可操作；
- 必填校验有错误提示；
- 提交后列表自动刷新；
- 弹窗可关闭；
- 所有按钮有行为；
- 无硬编码列表；
- 本地 Demo 与编辑器数据一致；
- `node --check` 通过；
- 关键路径有无头浏览器测试。

## 9. 命令

```bash
node tools/serve.mjs
node --check editor-prototype/js/app.js
npm test
npm run package
```
