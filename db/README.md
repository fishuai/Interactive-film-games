# Oracle 本地数据库

本项目使用 **Oracle Database Free** 作为长期数据源；本地用 Docker 运行，不依赖 Navicat。

## 为什么不用 Navicat

没有 Navicat 不影响开发。仓库提供三种入口：

1. `start-db.bat`：启动 Oracle 容器；
2. `db-tables.bat` / `node tools/db.mjs ...`：在终端看表、字段、行；
3. `db-console.bat`：进入容器里的 SQL*Plus。

需要 GUI 时再装 DBeaver / SQL Developer 也可以，但不是必需。

## 可视化数据库浏览器

服务启动后打开：

```text
http://127.0.0.1:5173/db-viewer/
```

也可以双击 `数据库浏览器.bat`，用独立窗口打开。

可以：

- 左侧查看 21 张 `FMV_*` 表；
- 点击表查看字段和行；
- 双击有主键的单元格直接修改；
- 在底部执行 SELECT，或执行 INSERT / UPDATE / DELETE（会二次确认并提交）；
- 不依赖 Navicat / DBeaver。

> 修改数据库后，回到编辑器按 `Ctrl + F5` 刷新；编辑器启动会优先读取 Oracle 工程。

编辑器左侧工具条的「数据库」图标也会打开它。

## 启动

先确保 Docker Desktop 正在运行，然后双击：

```text
start-db.bat
```

首次启动会创建容器和持久化 volume，通常需要几分钟。

也可以直接双击 `启动编辑器.bat`：它会先尝试启动 Oracle，再启动编辑器。  
Oracle 启动失败时编辑器仍会以 local-only 模式打开，不会阻塞。

然后初始化表结构：

```text
db-setup.bat
```

> `db-setup.bat` 会 DROP 并重建所有 `FMV_*` 表。只在第一次或明确要重置时运行。

## 连接信息

```text
Host:       127.0.0.1
Port:       1521
Service:    FREEPDB1

App user:   fmv_editor
Password:   FMV_DB_PASSWORD (environment or the ignored .env file)
```

这些是本地开发默认值，可用环境变量覆盖：

```text
FMV_DB_USER
FMV_DB_PASSWORD
FMV_DB_CONNECT
FMV_ORACLE_IMAGE
```

## 查看表

```powershell
node tools\db.mjs tables
node tools\db.mjs counts
node tools\db.mjs describe FMV_NODES
node tools\db.mjs query "SELECT * FROM FMV_PROJECTS"
```

或双击 `db-tables.bat`。

## 导入当前工程

把编辑器导出的工程包（`.fmvproj.zip`）或 `project.json` 拖到：

```text
db-import.bat
```

或：

```powershell
node tools\db-import.mjs "C:\path\project.fmvproj.zip"
```

导入会按子功能写入各表；zip 里的 `media/` 会写入 `FMV_ASSET_CONTENTS` BLOB。

## 表设计

每张表只负责一个子功能，所有值都是列，不使用 JSON 大字段保存业务数据。

| 表 | 负责 |
|---|---|
| `FMV_PROJECTS` | 项目身份、标题、修订 |
| `FMV_PROJECT_SETTINGS` | 分辨率、FPS、入口节点 |
| `FMV_FIELDS` | 自定义条件字段 |
| `FMV_FIELD_OPTIONS` | 枚举字段选项 |
| `FMV_CONDITIONS` | 条件组 |
| `FMV_CONDITION_RULES` | 条件规则 |
| `FMV_ASSETS` | 素材元数据 |
| `FMV_ASSET_TAGS` | 素材标签 |
| `FMV_ASSET_CONTENTS` | 素材字节（BLOB） |
| `FMV_NODES` | 节点身份 / 类型 / 编号 / 标题 |
| `FMV_NODE_MEDIA` | 节点视频绑定 / 入出点 |
| `FMV_NODE_LAYOUT` | 节点画布位置 |
| `FMV_NODE_LOGIC` | IF / 条件门逻辑 |
| `FMV_NODE_CHOICE` | 选项提示 / 倒计时 / 按钮布局 / 透明底图 |
| `FMV_BRANCH_RETURNS` | 分支结局回连目标 |
| `FMV_CHOICES` | 选项 |
| `FMV_CHOICE_EFFECTS` | 选项变量效果 |
| `FMV_EDGES` | 图连线 / 端口 |
| `FMV_ENDINGS` | 结局 |
| `FMV_BUILDS` | 打包 / 构建记录 |
| `FMV_SCHEMA_MIGRATIONS` | schema 版本 |

## 当前阶段

- 表结构和表管理工具已建立；
- 编辑器启动优先读取 Oracle；
- 编辑器修改后：localStorage 约 350ms 保存，随后约 1.2s 自动写 Oracle；
- 也可以手动「保存到数据库」；
- 媒体字节存 `FMV_ASSET_CONTENTS`，大视频会显著增大数据库，后续可切换对象存储；
- 日志功能见 `docs/product/08-logging.md`，尚未实现。
