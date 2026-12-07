# Godot 反馈动效

用 Godot 4 打开 project.godot。选中 Feedback 节点，在 Inspector 调整颜色、环数、线宽、帧率和帧数。运行项目查看预览，点击 Export .fmvfx 导出。

也可在机器上已安装 Godot 4 CLI 时导出：

```powershell
godot --headless --path tools/godot-feedback -- --out=C:/Temp/rings.fmvfx
```

在影游编辑器打开长按蓄力动效工作台。进入奖励反馈，选判定结果，添加效果并将类型设置为「Godot 透明动效」，导入 .fmvfx。可以沿用原有的位置、大小、延迟和音效配置，最后应用到节点。工作台和网页 Demo 使用同一张透明图集。
