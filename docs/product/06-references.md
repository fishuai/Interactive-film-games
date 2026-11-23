# 参考项目 / References

调研时间：2026-10。  
目标不是照抄，而是找**边界、数据流、测试方式和产品流程**。

## 1. 最接近：OpenFMV

https://github.com/Comedian1926/OpenFMV

- MIT，TypeScript / Next.js / Electron / React Flow / Zustand / Zod / Vitest；
- 本地优先：项目 JSON + 本地素材目录；
- 两个编辑面：
  - `/editor`：Blueprint 剧情图；
  - `/nodes`：节点级时间轴（媒体轨 + 交互轨）；
- `shared/runtimeCore.mjs`：预览、播放器、导出共用运行时；
- 本地项目管理、资产路径、项目持久化都有单元测试；
- `AGENTS.md` 写清了架构边界和禁止项。

### 值得直接参考

1. **剧情图与节点时间轴分开**  
   图负责“怎么连”，节点时间轴负责“这一场怎么播”。不要把所有东西塞进一个节点表单。

2. **共享 runtime**  
   `shared/runtimeCore.mjs` 是纯函数运行时，不读 DOM；预览、播放器、导出都用它。  
   我们现在的 `demo-build.js` 应该收敛成这种单一 compiler/runtime。

3. **本地工程 + 浏览器缓存**  
   `localProjects.ts`：
   - 本地工程列表；
   - 原生保存/打开；
   - 浏览器 localStorage 作为索引；
   - 素材路径分类、复制、相对路径；
   - 导出时重写路径。

4. **测试方式**  
   `__tests__/unit` 覆盖：
   - graph runtime；
   - project persistence；
   - local projects；
   - node timeline；
   - asset paths；
   - project session。

5. **AGENTS.md 的边界写法**  
   明确“不要重新引入旧字段”“媒体必须走 timeline”“runtime 不读 node data”。

### 不要照搬

- 它的 AI 层（用户明确不需要）；
- Electron 依赖（我们是 Web 优先）；
- 0.0.4 的早期 schema（`schemaVersion: 1` 还没有迁移）；
- 它的本地单机边界（小团队阶段需要后端）。

## 2. 视频编辑器参考：OpenCut

https://github.com/OpenCut-app/OpenCut

不是 FMV，但工程化很强。

- 大规模功能路线图：Wave、依赖、风险登记、成功指标；
- “Never break what works”“Incremental migration”；
- 大量测试和模块拆分。

### 值得参考

- 用 Wave / 里程碑而不是无边界的 backlog；
- 每个 Wave 可独立发布；
- 风险登记和成功指标；
- 清晰的 `AGENTS.md` / 贡献规则。

### 不要照搬

- 302 个功能的超大 roadmap；
- 过度扩张导致路线图与真实代码脱节；
- 不要为了“功能多”牺牲质量和可维护性。

## 3. 叙事工具：Twine

https://github.com/klembot/twinejs

- 成熟的开源互动小说编辑器；
- 浏览器 + Electron；
- Story Format 插件化；
- 单文件 HTML 导出，便携性极强；
- 有完整的发布/自动更新流程。

### 值得参考

- 编辑器与故事格式分离；
- 导出物可以独立运行；
- 插件化格式；
- 桌面/浏览器双端。

### 不适合直接套用

- 它是文字为主，不是视频节点；
- 没有媒体时间轴；
- 交互模型比影游简单。

## 4. Ink / Inky

https://github.com/inkle/ink  
https://github.com/inkle/inky

- inkle 是商业工作室，Ink 用于商业游戏；
- **编译器 / 运行时 / 编辑器**职责非常清楚；
- Inky 支持边写边玩、错误高亮、跳转、多文件、导出 JSON；
- 运行时可以嵌到 Unity/Web。

### 值得参考

- `ink` 编译器 → JSON → runtime 的三段式；
- 编辑时持续校验，不等发布才报错；
- 文本工程可以多文件；
- 编辑器和运行时解耦。

## 5. Yarn Spinner

https://github.com/YarnSpinnerTool/YarnSpinner

- 商业游戏里广泛使用的对话系统；
- 编剧友好的脚本语言；
- 编译器 + 运行时 + 引擎集成；
- 明确的 writer / programmer 分工。

### 值得参考

- 编剧不需要理解图数据结构；
- 编译产物稳定；
- 运行时只消费 line / option / command；
- 文档和示例非常完整。

## 6. Ren'Py

https://github.com/renpy/renpy

- 成熟开源视觉小说引擎；
- 存档、读档、构建、跨平台；
- 大量商业作品使用。

### 值得参考

- 存档格式和兼容性；
- 构建/发布流程；
- 运行时和编辑器分离；
- 长期维护的版本策略。

## 7. H5P / FMVMachine

https://h5p.org/  
https://github.com/MidnightRoachMedia/FMVMachine

- H5P：交互视频、分支场景、内容类型；
- FMVMachine：Electron + H5P 的轻量交互视频编辑器。

### 值得参考

- 交互视频的简单用户模型：视频 + 热点 + 跳转；
- 导出为可运行包；
- 非技术用户的操作路径。

### 不适合

- 节点/条件能力较弱；
- 不适合复杂剧情图。

## 8. 商业产品（闭源，做 UX 参考）

- Stornaway：交互视频分支、托管、协作；
- Arcweave：叙事设计、变量、分支、团队协作；
- articy:draft：游戏叙事数据库、剧情、角色、流程；
- Articulate Storyline：分支场景、电子学习。

这些看不到源码，但可以看：

- 新建项目流程；
- 素材导入；
- 预览/发布；
- 版本/协作；
- 条件与变量的表达方式；
- 非技术作者的上手成本。

## 9. 流程参考

- GitHub Spec Kit：  
  https://github.github.io/spec-kit/
- ADR：  
  https://github.com/architecture-decision-record/architecture-decision-record
- Sourcegraph RFC：  
  https://handbook.sourcegraph.com/communication/rfcs/
- OpenCut Roadmap：  
  https://github.com/OpenCut-app/OpenCut
- GitHub Issue Forms / Projects：  
  https://docs.github.com/en/communities/using-templates-to-encourage-useful-issues-and-pull-requests

## 10. 结论

最值得参考的组合：

```text
OpenFMV     → 编辑器/运行时/本地工程边界
Ink / Inky  → 编译器 + 运行时 + 编辑器分离
Yarn        → 编剧友好
Twine       → 导出物独立运行
OpenCut     → 路线图/质量门禁（但不要学它的功能膨胀）
Spec Kit    → 规格流程
ADR / RFC   → 决策流程
```

对我们最重要的三条：

1. **图和时间轴分开**；
2. **Project → Compiler → Runtime 单一链路**；
3. **本地工程文件 + 可替换存储适配器**。
