# 日志 / Logging

状态：**待实现，先记录需求，避免后面忘记。**

## 目标

日志不是调试控制台，而是产品的一部分：

- 用户能看到“刚才发生了什么”；
- 出错时能定位是哪一步；
- 保存、导入、构建、发布有可追溯记录；
- 后续小团队可以按项目/人筛选。

## 事件

### 编辑器

- 打开工程 / 从 Oracle 加载；
- 保存到 Oracle；
- 导入 `.fmvproj.zip`；
- 新建/删除章节、节点、素材；
- 校验失败；
- 构建 Demo；
- 删除/覆盖工程。

### 数据库

- 连接成功 / 失败；
- 事务开始/提交/回滚；
- 导入成功/失败；
- 迁移执行；
- 记录数异常。

### Demo

- 启动；
- 进入章节；
- 存档 / 读档；
- 结局达成；
- 资源缺失。

## 级别

```text
debug
info
warn
error
```

## 建议表

```sql
FMV_ACTIVITY_LOG
  LOG_ID          VARCHAR2(36)
  PROJECT_ID      VARCHAR2(36)
  ACTOR_NAME      VARCHAR2(200)
  ACTION_CODE     VARCHAR2(64)
  LOG_LEVEL       VARCHAR2(8)
  MESSAGE_TEXT    VARCHAR2(2000)
  DETAIL_TEXT     CLOB
  CREATED_AT      TIMESTAMP
```

不把日志塞进 `FMV_PROJECTS`，保持一表一职责。

## UI

- 编辑器右下角「日志」抽屉；
- 只显示最近 100 条；
- 错误红色，警告黄色；
- 点击可跳到相关节点/工程；
- 支持清空本地视图，不删数据库审计记录。

## 保留

- 本地开发：保留最近 7 天；
- 团队：按项目保留 90 天；
- 审计/错误日志可更长；
- 定期归档，不让主库无限膨胀。

## 实施顺序

1. 先做内存日志 + 编辑器抽屉；
2. 再接 `FMV_ACTIVITY_LOG`；
3. 最后做筛选/导出/归档。

**当前未实现。**
