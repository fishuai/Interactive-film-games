# 功能清单 / Feature Inventory

状态：

- `DONE` 可用
- `PARTIAL` 部分可用 / 依赖占位
- `MISSING` 还没有
- `CONFLICT` 与产品规则冲突

> 这是一份真实状态清单，不是发布宣传。可以直接删除行、改状态、改优先级。

## A. 项目与数据

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| A-01 | 默认空白项目 | DONE：0 章节、0 节点、0 结局、0 字段、0 素材 | `createBlankProject()` | P0 |
| A-02 | 项目标题 / 副标题 / 起始节点 | DONE | 项目设置 | P0 |
| A-03 | 本地自动保存 | DONE：约 350ms 防抖；`Ctrl/Cmd+S` 立即保存 | `saveProject()` | P0 |
| A-04 | 刷新后恢复 | DONE：localStorage + IndexedDB | `fmv.editor.project.v1` / `fmv.editor.media` | P0 |
| A-05 | 工程导出 `.fmvproj.zip` | DONE：project.json + media + README | `exportProject()` | P0 |
| A-06 | 工程导入 `.fmvproj.zip` | DONE：媒体写回 IndexedDB | `importProjectFile()` | P0 |
| A-07 | 多项目管理 | MISSING：一个 origin 只有一份工程 | — | P1 |
| A-08 | 真文件读写 | MISSING：没有 File System Access / Tauri | — | P1 |
| A-09 | Schema 版本迁移 | MISSING：只有 `schemaVersion: 1`，无迁移器 | — | P0 |
| A-10 | 工程级校验 | PARTIAL：有 UI 校验，无保存前 schema 校验 | `getIssues()` | P0 |
| A-11 | 保存冲突 / 多标签页 | MISSING | — | P2 |
| A-12 | 示例数据规则 | CONFLICT：可载入整套 9 节点示例工程；规则要求最多 1 条可删除示例 | `data.js` / 示例按钮 | P0 |

## B. 画布与工作台

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| B-01 | 画布作为默认入口 | DONE | 打开工程直接进画布 | P0 |
| B-02 | 左侧工具条 | DONE：画布 / 素材 / 发布 / 设置 | `#wb-rail` | P0 |
| B-03 | 章节下拉 + 画布章节框 | DONE | `#chapter-select` / `.chapter-frame` | P0 |
| B-04 | 永久章节树 | REMOVED | — | — |
| B-05 | 双击空白添加节点 | PARTIAL：依赖原生 dblclick；工具栏 `＋节点` 稳定可用 | `openNodeMenuAt()` | P1 |
| B-06 | 节点拖动 / 画布平移 / 缩放 / 适应 | DONE | `onNodePointerDown` / `onWheel` | P0 |
| B-07 | 从输出端口拉线 | DONE | `startConnection()` / `connectNodes()` | P0 |
| B-08 | 拖到空白创建节点 | PARTIAL：现在会弹类型菜单，不再默认场景 | `openNextTypeMenuAt()` | P1 |
| B-09 | 自动布局 | MISSING：仍是 toast 占位 | `data-action="layout"` | P2 |
| B-10 | 小地图 | MISSING | — | P2 |
| B-11 | 框选 / 多选 / 复制粘贴 | MISSING | — | P2 |
| B-12 | 撤销 / 重做 | MISSING | — | P1 |
| B-13 | 时间轴常驻 | REMOVED：改为抽屉，默认隐藏 | `data-action="toggle-timeline"` | P0 |
| B-14 | 移动端编辑 | PARTIAL：有基础响应式，未做编辑级适配 | CSS | P2 |

## C. 节点与分支

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| C-01 | 场景节点 | DONE | `scene` | P0 |
| C-02 | 选项节点 | DONE | `choice` | P0 |
| C-03 | 结局节点 | DONE | `ending` | P0 |
| C-04 | IF 节点 | PARTIAL：当前是 true/false 编程式分支；目标语义是“条件通过”门，需要改 | `if` | P0 |
| C-05 | Switch 节点 | PARTIAL：当前是 case/default；目标语义是“条件分流”，第一个匹配优先 | `switch` | P0 |
| C-06 | 场景下一节点选择 | DONE：已有节点下拉 | 检查器 | P0 |
| C-07 | 场景「＋新建下一节点」 | DONE：场景 / 选择 / 结局 / IF / Switch 菜单 | `openNextTypeMenu()` | P0 |
| C-08 | 角色/状态/负责人 | PARTIAL：高级折叠里有，完整流程未接 | 节点高级 | P2 |
| C-09 | 节点批量删除 | MISSING | — | P1 |
| C-10 | 节点冲突 / 引用清理 | PARTIAL：删除会清 next/option/IF/Switch 引用 | `confirmDeleteNode()` | P0 |
| C-11 | 节点模板 | MISSING | — | P2 |

## D. 条件与字段

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| D-01 | 自定义字段库 | DONE：数字 / 文本 / 布尔 / 枚举 | 项目设置 / 条件编辑器 | P0 |
| D-02 | 规则行 `字段 / 运算符 / 值` | DONE | `conditionEditor()` | P0 |
| D-03 | AND / OR | DONE：单层 `all / any` | `condition.mode` | P0 |
| D-04 | 多条件组嵌套 | MISSING | — | P2 |
| D-05 | 字段编辑 | PARTIAL：可新增 / 删除，不能改 label/type/default | 项目设置 | P1 |
| D-06 | 枚举值下拉 | PARTIAL：规则值仍是文本输入 | 条件编辑器 | P1 |
| D-07 | 场景推进条件 | DONE | `nextCondition` | P0 |
| D-08 | 选项条件 | DONE | `option.condition` | P0 |
| D-09 | IF / Switch 条件 | DONE | `if.condition` / `case.condition` | P0 |
| D-10 | 旧条件迁移 | MISSING：旧 `require.label/expr` 不自动转规则 | — | P1 |
| D-11 | 条件运行时 | PARTIAL：编辑器试玩 + Demo builder 支持；复杂表达式未覆盖 | `conditionMatches` / `conditionToRuntime` | P0 |

## E. 素材与视频

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| E-01 | 本地视频上传 | DONE | `importVideos()` | P0 |
| E-02 | 视频元数据 + 封面 | DONE | `readVideoMeta()` | P0 |
| E-03 | 视频绑定节点 | DONE | 节点 `clipId` | P0 |
| E-04 | 从节点内上传视频 | DONE：选择视频弹窗 → 导入本地视频 | `openClipPicker()` | P0 |
| E-05 | 视频持久化 | DONE：IndexedDB | `putMediaBlob()` | P0 |
| E-06 | 本地 Demo 使用视频 | DONE：Blob URL 替换 | `local-project.js` | P0 |
| E-07 | 素材编辑 | MISSING：名称/标签/状态不可改 | 素材详情 | P1 |
| E-08 | 素材单删 / 批删 | MISSING | — | P1 |
| E-09 | 图片 / 音频 / 字体上传 | PARTIAL：素材库有类型，但上传入口只做视频 | — | P1 |
| E-10 | 素材重复 / 内容 hash | MISSING | — | P2 |
| E-11 | 代理片 / 缩略图策略 | MISSING | — | P2 |
| E-12 | 素材引用关系自动维护 | PARTIAL：`usedBy` 存在但可能过期 | 数据模型 | P1 |

## F. 校验 / 试玩

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| F-01 | 节点级校验 | DONE：缺素材 / 出点越界 / 断链 / IF/Switch 输出 / 结局 | `getIssues()` | P0 |
| F-02 | 不可达节点 | DONE | `getIssues()` | P1 |
| F-03 | 条件字段引用校验 | MISSING | — | P1 |
| F-04 | 一键修复 | MISSING：占位 toast | `validate-fix` | P2 |
| F-05 | 从当前节点试玩 | DONE | `openPlaytest()` | P0 |
| F-06 | 试玩 IF / Switch 路由 | DONE | `renderPlaytest()` | P0 |
| F-07 | 试玩自定义字段 | DONE：字段 +1 | `data-pt-flag` | P0 |
| F-08 | 试玩与 Demo 像素级一致 | MISSING：试玩是简化层，不是实际播放器 | — | P2 |

## G. 本地 Demo / 导出 / 发布

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| G-01 | 本地 Demo 同源读取工程 | DONE：127.0.0.1 / localhost 自动；其他域名需 `?local=1` | `local-project.js` | P0 |
| G-02 | 本地视频进入 Demo | DONE：IndexedDB → Blob URL | `hydrateVideos()` | P0 |
| G-03 | 公开 Demo 静态快照 | DONE | `data/story.js` / build | P0 |
| G-04 | 线上实时统一 | MISSING：需要后端 | — | P3 |
| G-05 | 导出可玩 Demo zip | DONE | `exportDemo()` | P0 |
| G-06 | CLI 从工程构建 Demo | DONE | `tools/project-to-demo.mjs` | P1 |
| G-07 | 视频压缩构建 | PARTIAL：`--web` 可选，未进 UI | project-to-demo | P1 |
| G-08 | 发布页真实构建 | PARTIAL：构建流程是模拟 | `renderBuild()` | P1 |
| G-09 | 部署 / 回滚 | MISSING：手工部署 | — | P2 |
| G-10 | 版本 / 构建 hash | MISSING | — | P2 |

## H. Demo 播放器

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| H-01 | 视频节点 / 字幕 / 选项 | DONE | player | P0 |
| H-02 | 存读档 / 设置 / 图鉴 / 结局 | DONE | player | P0 |
| H-03 | 条件选项 / 锁定 | DONE | `require` | P0 |
| H-04 | IF / Switch 运行时 | DONE：branch 立即路由 | `engine.js` | P0 |
| H-05 | 点击显示 暂停/继续/跳过 | DONE | `player-controls` | P0 |
| H-06 | 跳过直接结束片段 | DONE | `skipCurrentNode` | P0 |
| H-07 | 选项提前出现 | DONE：生成器约 0.8–2.2s | `demo-build.js` | P0 |
| H-08 | 移动端播放 | PARTIAL | CSS | P1 |
| H-09 | 无障碍 / 键盘完整 | PARTIAL | player | P2 |
| H-10 | 多语言 | MISSING | — | P3 |

## I. 工程化 / 管理

| ID | 功能 | 现状 | 证据 / 位置 | 优先级 |
|---|---|---|---|---|
| I-01 | AGENTS 约束 | DONE | `AGENTS.md` | P0 |
| I-02 | 部门 skills | DONE | `skills/` | P0 |
| I-03 | 单一 compiler | CONFLICT：`editor-prototype/js/demo-build.js` 和根 `js/demo-build.js` 两份 | — | P0 |
| I-04 | Schema 单一来源 | MISSING | — | P0 |
| I-05 | 自动测试 | PARTIAL：有 e2e/validate，覆盖不完整 | `tools/` | P0 |
| I-06 | CI | MISSING | — | P1 |
| I-07 | Issue / PR 模板 | MISSING | — | P1 |
| I-08 | ADR | MISSING | 本文档 `03-decisions` 可先承担 | P1 |
| I-09 | 版本 / changelog | MISSING | — | P2 |
| I-10 | Git LFS / 大资产策略 | MISSING | — | P1 |
| I-11 | 多环境部署 | MISSING | — | P2 |

## J. 明确的占位 / 冲突

- 自动布局：只 toast。
- 一键修复：只 toast。
- 发布构建：模拟流程，不写盘。
- `undo/redo`：没有。
- `data/story.js` 与编辑器工程是两套内容源；本地 Demo 已桥接，但公开 Demo 仍是快照。
- 示例工程是整套 9 节点，不符合“最多 1 条示例”。
- 素材页部分字段只读。
- `usedBy` 是冗余数据，可能过期。
- `variables` 与 `fields` 仍可能同时存在。

## K. 建议删除 / 收敛

可以直接删掉或隐藏：

- 自动布局占位按钮，直到真正实现。
- 发布页的假构建历史 / 假进度。
- 素材详情里无编辑入口的只读字段。
- 旧 `conditionTab` 死代码。
- 两套 `demo-build.js` 合并成一份。
- 整套示例工程 → 最多 1 条“示例 · 可删除”。

## L. 你可以在这一节写决定

```text
保留：
删除：
改成：
优先级变化：
```
