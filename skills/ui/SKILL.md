---
name: ui
description: 实现画布、列表、表单、弹窗和交互；所有按钮必须有真实行为；不硬编码示例列表。
version: 1
when_to_use: 需要新增页面、列表、表单、批量选择或修复交互时。
---

# UI

## 输入

- store 的 CRUD 接口；
- product 验收；
- 现有 DOM / CSS；
- 文件白名单。

## 页面要求

- 默认空态，不塞假列表；
- 最多 1 条示例，标“示例 · 可删除”；
- 新增/编辑用同一表单；
- 必填错误就地显示；
- 提交成功后关闭弹窗并刷新；
- 单行删除 + 勾选批删；
- 弹窗必须有取消/关闭；
- 所有按钮绑定事件。

## 工作台规则

- 工具栏放当前工作流的高频动作。对象属性放右侧检查器。创建入口和对象内快捷入口可以共存，并共用保存与验证逻辑。
- 同一手势的触发、判定和结果出口集中配置。检查器只显示当前对象和模式适用的字段。常用项默认可见，低频项用可折叠分组，并在修改属性后保留展开状态。
- 样式参数复用现有控件、颜色和间距。空间参数优先通过预览直接编辑，同时保留可用键盘操作的精确输入。预览和 Demo 共用坐标与规则。
- 用可读标签说明动作。默认值、必填错误和保存反馈靠近操作点。界面状态应可用键盘访问，保留清晰焦点。
- 交付前核对入口、默认值、编辑和保存路径，验证依赖同一配置的竖屏试玩。没有实际行为的按钮不得出现在工具栏。

参考 [VS Code Views](https://code.visualstudio.com/api/ux-guidelines/views)、[Unreal Details Panel](https://dev.epicgames.com/documentation/unreal-engine/details-panel-in-the-blueprints-visual-scriting-editor-for-unreal-engine) 和 [Frontend App Builder](https://github.com/openai/plugins/blob/main/plugins/build-web-apps/skills/frontend-app-builder/SKILL.md)。

## 画布

- 双击空白添加节点；
- 节点右侧输出端口；
- IF：真/假；
- Switch：case + default；
- 章节下拉 + 章节框；
- 视频绑定节点，不做素材节点。

## 禁止

- `toast("原型")` 代替功能；
- 只读表格；
- 空按钮；
- 硬编码数组；
- 直接修改 store 数组后不刷新；
- 新增一个没有删除入口的列表。

## 交接

```json
{
  "role": "ui",
  "files": ["..."],
  "components": ["..."],
  "events": ["..."],
  "tests": ["..."],
  "open": ["..."],
  "next": "qa"
}
```
