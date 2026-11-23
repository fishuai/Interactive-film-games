# 路线图 / Roadmap

按依赖排序，不按“想做什么”排序。

## P0：先让数据可靠

目标：项目能长期保存、升级、构建，不会因为改结构报废。

- schema v2
- 迁移 v1 → v2
- 单一 compiler
- schema / compiler / migration 测试
- 默认空列表；示例最多 1 条
- 保存前校验
- 清掉两套 `demo-build.js`

完成标准：

- 旧工程能导入并升级；
- 同一工程多次编译结果一致；
- 没有 schema 校验失败的工程能进 Demo。

## P1：让编辑器真正可做产品

- 章节 / 结局 / 字段 / 素材完整 CRUD
- 批量删除
- 必填校验
- 素材编辑 / 删除
- 多条件组（如果需要）
- 场景「＋新建下一节点」已具备，补选择目标新建
- 试玩 / 本地 Demo 对齐
- 编辑器日志抽屉（内存 / 最近 100 条）
- 保存 / 导入 / 校验 / 构建事件记录
- 撤销 / 重做
- 项目列表 / 多项目
- 删除占位按钮

完成标准：

- 空态开始，能完成一整条流程；
- 每个列表都能增删改查；
- 关闭浏览器再打开，数据还在；
- 本地 Demo 和编辑器一致。

## P2：工程化与发布

- pnpm + Turborepo
- apps/packages 拆分
- GitHub Projects
- Issue Forms / PR 模板
- CODEOWNERS
- CI：lint / test / build / e2e
- Changesets / changelog
- `FMV_ACTIVITY_LOG` + 日志筛选 / 归档
- 发布预览与回滚
- Git LFS / 资产 manifest

完成标准：

- main 始终可构建；
- 每个 PR 有测试；
- 每个 release 有版本和 changelog；
- 构建可回滚。

## P3：协作与云端

- 账号 / 项目云存储
- 媒体对象存储
- 多端同步
- 评论 / 审批
- 线上 Demo 动态数据
- 权限

完成标准：

- 多人能打开同一工程；
- 冲突有明确策略；
- 线上 Demo 不需要重新部署才能更新。

## 不建议现在做

- 先拆微服务
- 先做多人实时
- 先做 AI 生成
- 先把所有 UI 重写
- 先做移动端编辑

## 里程碑

| 里程碑 | 包含 | 状态 |
|---|---|---|
| M0 可演示 | 当前画布 + 本地 Demo | 已有原型 |
| M1 数据可靠 | schema + compiler + migration | 未开始 |
| M2 产品闭环 | CRUD + 批删 + 校验 + undo | 未开始 |
| M3 可发布 | CI + release + 部署 | 未开始 |
| M4 可协作 | 云端 + 权限 | 未开始 |
