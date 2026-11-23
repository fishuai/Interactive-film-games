# Interactive-film-games · 影游编辑器与播放器

一个可以直接跑起来的网页版影游框架：**视频节点 + 时间轴字幕 + 分支选项 + 条件变量 + 存读档 + 主菜单 + 图鉴 + 设置**。
示例剧本《港风枪战》包含 3 章、9 个剧情节点、4 个结局，所有影像都是程序生成的**占位素材**，替换成你的成片即可。

当前仓库同时包含两套东西：

- **影游 Demo**：直接可玩的播放器；
- **本地编辑器**：画布工作台，场景 / 选项 / 结局 / IF / Switch，自定义条件字段，选项按钮位置与透明底图，工程可导出 `.fmvproj.zip`。

### 编辑器与本地 Demo 统一

编辑器顶部「本地 Demo」会用当前工程打开：

```text
http://127.0.0.1:5173/?local=1
```

它读取同一个同源 localStorage 工程和 IndexedDB 视频，实时转成 Demo 剧情。  
本地地址（`127.0.0.1` / `localhost`）会自动使用本地工程；线上公开 Demo 使用打包快照，加 `?local=1` 才会尝试读本地工程。

### AI 开发约束

仓库根目录的 [`AGENTS.md`](AGENTS.md) 是 AI 开发总约束；`skills/` 下是 7 个按部门拆分的精简 skill：

```text
orchestrator / product / architect / store / ui / qa / reviewer
```

它们用于多角色协作、文件白名单、token 预算和不合格实现打回。

### 产品文档

产品级范围、功能清单、决策和路线图在：

```text
docs/product/
```

- `01-feature-inventory.md`：现在能做什么、哪些是缺口
- `02-product-spec.md`：产品定义和验收
- `03-decisions.md`：已确认 / 提议 / 待定决策
- `04-roadmap.md`：P0–P3 路线
- `05-data-model.md`：目标数据模型和迁移

### Oracle 本地数据库

本地 Oracle 使用 Docker，不依赖 Navicat：

```text
start-db.bat     启动数据库容器
db-setup.bat     创建 FMV_* 表（会重建）
db-import.bat    导入 .fmvproj.zip / project.json
db-tables.bat    列出表
db-console.bat   进入 SQL*Plus
```

数据库浏览器（不需要 Navicat）：

```text
http://127.0.0.1:5173/db-viewer/
```

也可以双击 `数据库浏览器.bat`，用独立窗口打开。

编辑器启动会优先读取 Oracle 工程；在浏览器里改完表后，回到编辑器按 `Ctrl + F5`。

`启动编辑器.bat` 会先启动本地 Oracle，再启动编辑器服务；数据库启动失败时仍会以 local-only 模式打开编辑器。

详细说明见 [`db/README.md`](db/README.md)。

> 程序部分可以做到。这个 Demo 就是可运行的答案：先用它验证「节点怎么排、选项怎么触发、存档怎么存」，再决定打包成网页、Steam 桌面端还是移动端。

![主菜单](screenshots/01-menu.png)

![对白与占位视频](screenshots/02-game.png)

![分支选项](screenshots/03-choice.png)

---

## 1. 30 秒跑起来

**Windows：双击 `play.cmd`**（需要 Node.js 18+），浏览器会自动打开：

```
http://127.0.0.1:5173/
```

或者命令行：

```bash
npm install          # 只有第一次需要；已装可跳过
npm start            # 启动本地服务器并打开浏览器
```

手机 / 平板同 Wi-Fi 测试：

```bash
npm run serve:lan    # 监听 0.0.0.0，终端会打印局域网地址
```

> 必须通过 HTTP 访问，不要直接双击 `index.html`。视频拖动进度依赖服务器的 HTTP Range 支持，`file://` 下会失败。

### 编辑器界面原型

同一个服务下可以直接打开：

```
http://127.0.0.1:5173/editor-prototype/
```

包含剧情地图、节点连线、章节管理、素材库、本地视频导入、项目/章节/结局设置、条件标注、校验、试玩和 Netlify 打包流程的**本地 UI 原型**。项目数据保存在浏览器 localStorage，导入的视频保存在 IndexedDB；默认空白项目，可在项目设置里载入示例。说明见 [`editor-prototype/README.md`](editor-prototype/README.md)。

### 本地编辑器启动器

Windows 双击：

```text
启动编辑器.bat
```

它会：

- 检查 Node.js；
- 固定使用 `127.0.0.1:5173`，避免换端口导致读不到原工程；
- 自动打开 `http://127.0.0.1:5173/editor-prototype/`；
- 关闭窗口即停止服务。

如果 5173 已被其他程序占用，它会提示并停止，不会自动换到 5174。

### 打开「Demo + 编辑器」套件

**Windows 双击 `open-suite.cmd`**，会自动启动服务并打开：

```
http://127.0.0.1:5173/dist/fmv-suite/
```

或者命令行：

```bash
npm run open:suite
```

也可以先启动服务，再手动打开：

```bash
npm start
```

```
http://127.0.0.1:5173/dist/fmv-suite/
```

> 不要直接双击 `dist/fmv-suite/index.html`。那是文件，不是网页；视频和编辑器需要 HTTP 服务。

### 打包「Demo + 编辑器」

```bash
node tools/package.mjs
```

产出：

- `dist/fmv-suite/`：可直接上传静态托管的目录
- `dist/fmv-suite.zip`：约 16 MB，包含两个入口

```
fmv-suite/
├─ index.html          两个入口的套件首页
├─ DEPLOY.md           部署说明
└─ demo/
   ├─ index.html       影游 Demo
   ├─ assets/          共用素材
   └─ editor/          本地编辑器
```

上传后首页链接到 `/demo/` 和 `/demo/editor/`。编辑器工程可在「项目设置 → 工程文件」导出/导入 `.fmvproj.zip`。

### 从编辑器生成可玩 Demo

编辑器里：`导出 → 导出可玩 Demo`，会下载一个独立 Demo 包（Demo 外壳 + 转换后的 `story.js` + 视频）。

也可以用命令行从导出的工程包构建：

```bash
npm run build:demo -- "C:\path\项目.fmvproj.zip"
```

产出 `dist/<项目 id>-demo/` 和 `dist/<项目 id>-demo.zip`。目前是“改完重新导出、重新部署”，不是实时同步。

生成的 Demo 里：选项会在片段开始约 2 秒内出现；点“跳过”直接结束当前片段，选项节点会立即显示选项。

大视频可以加 `--web` 转 720p 压缩版：

```bash
npm run build:demo -- "C:\path\项目.fmvproj.zip" --web
```

停止服务：`Ctrl+C`。换端口：

```bash
node tools/serve.mjs --port 5174 --open
```

### 常见问题

**双击 `play.cmd` 出现 `'1' 不是内部或外部命令` / `'?' 不是内部或外部命令` / 一堆乱码？**
这是 `.cmd` 文件被保存成了 LF 换行或 UTF-8 中文导致的（Windows 批处理需要 CRLF）。当前仓库里的 `play.cmd` 已改成 **CRLF + 纯 ASCII**；如果拷贝/解压后再次出现，直接用命令行绕过：

```bat
cd /d 你的目录\fog-harbor
node tools\serve.mjs --open
```

**提示端口 5173 被占用？**
新版脚本会先检测该端口是不是本游戏：
- 是：直接打开已有实例，不会重复启动；
- 不是：自动尝试 5174、5175……并在终端打印实际地址。

也可以手动指定端口：`node tools/serve.mjs --port 8080 --open`。

**页面黑屏 / 视频不动？**
先确认地址是 `http://127.0.0.1:5173/` 而不是双击 `index.html`；再检查视频编码是否为 H.264 + AAC、`faststart` 是否加上。视频报错时页面会切「占位模式」，剧情仍可走。

**刷新后存档没了？**
检查浏览器是否处于无痕模式，或清站点数据会连 localStorage 一起清掉。重要进度用「设置 → 存档管理 → 导出存档」备份。

---

## 2. 现在能玩到什么

| 模块 | 已实现 |
| --- | --- |
| 主菜单 | 继续游戏（最近存档）、新游戏、读档、章节选择、回忆图鉴、设置；背景循环视频；结局/影像收集进度 |
| 视频节点 | 每个节点一段视频；支持 `start` / `duration` 截取同一素材的不同片段，避免重复转码 |
| 字幕 | 按时间轴自动出现，打字机效果，`Space` / `Enter` 可补全当前句；可选语音文件 |
| 推进 | `Space` / `Enter` 推进对白；点击画面只显示/隐藏右下角播放控制，不再跳过 |
| 播放控制 | 点击画面，右下角出现 `暂停 / 继续 / 跳过` 三个符号按钮；暂停后常驻，播放中 4 秒后自动隐藏 |
| 分支 | 选项在指定秒数暂停视频弹出；支持限时选择（超时走指定节点） |
| 条件 | 变量 `trust` / `doubt` / 自定义；选项可 `require` 条件，条件不足显示锁定原因；纯逻辑 `branch` 节点按条件跳转 |
| 自动 / 跳过 | 自动播放（间隔可调）；按住 `Ctrl` 快进；点「跳过」直接结束当前片段，选项节点立即显示选项 |
| 存读档 | 自动存档（每个节点）+ 6 个手动槽位 + 章节快照；刷新/关浏览器不丢；导出/导入 JSON |
| 回想 | 对白历史、选择记录、语音重播（有语音时） |
| 图鉴 | 结局 / 影像 / 数据三页；未解锁显示剪影；影像可回看 |
| 设置 | 主音量 / 音乐 / 音效 / 语音四路；文本速度；自动间隔；字幕大小；跳过未读；减少动效；全屏 |
| 结局 | 结局卡、TRUE/NORMAL/BAD END、解锁持久化、本周目统计 |
| 多端 | 键盘、鼠标、触屏；手机竖屏 / 横屏适配 |
| 容错 | 视频缺失或解码失败自动切换「占位时间轴」，剧情仍可完整走通 |
| 调试 | URL 加 `?debug=1`：显示节点与变量，按 `D` 打开节点跳转面板 |

### 操作

| 按键 | 功能 |
| --- | --- |
| `Space` / `Enter` | 补全当前句 → 下一句 → 下一节点 |
| 点击画面 | 显示/隐藏右下角 暂停 / 继续 / 跳过（不会跳过） |
| 跳过 | 直接结束当前片段；如果当前是选项节点，立即显示选项 |
| `Ctrl`（按住） | 快进 |
| `A` | 自动播放 |
| `B` | 回想 |
| `S` / `L` | 存档 / 读档 |
| `1` – `9` | 选择选项 |
| `Esc` | 暂停菜单 / 关闭弹窗 |
| `F` | 全屏 |
| `D` | 节点调试（需 `?debug=1`） |

---

## 3. 目录结构

```
fog-harbor/
├─ index.html              界面骨架
├─ css/style.css           视觉样式（电影感深色 / 金色点缀 / 响应式）
├─ js/
│  ├─ logic.js             纯逻辑：条件、变量、下一节点、剧情校验（可在 Node 里单测）
│  ├─ storage.js           localStorage：存档槽、设置、解锁、章节快照、导入导出
│  ├─ audio.js             背景音乐交叉淡入 + WebAudio 合成 UI 音效
│  ├─ engine.js            核心播放器：视频时间轴、字幕、选项、跳过、存档快照
│  └─ app.js               界面与交互：菜单、弹窗、图鉴、设置、键盘
├─ data/story.js           ★ 剧情图（改这个文件就能换剧情）
├─ assets/
│  ├─ videos/*.mp4         占位视频（替换成你的成片）
│  ├─ posters/*.jpg        视频封面 / 图鉴缩略图
│  └─ bgm/*.m4a            占位环境音乐
├─ tools/
│  ├─ serve.mjs            零依赖静态服务器（支持 Range）
│  ├─ validate.mjs         剧情图校验（断链、缺素材、时间越界、不可达节点）
│  ├─ e2e.mjs              无头 Chrome 端到端验收（自动点完整流程）
│  ├─ make_assets.py       生成占位背景（仅做 Demo 用）
│  └─ make_videos.mjs      背景 → 占位视频 + BGM
└─ screenshots/            验收截图
```

---

## 4. 接入你自己的视频

### 4.1 最省事的方式：保持文件名

把成片按下面命名覆盖 `assets/videos/` 里的文件，剧情不用改：

```
menu.mp4          主菜单循环背景（12s 左右）
01_harbor.mp4     开场：雾港
02_letter.mp4     来信
03_read.mp4       读信
04_postmark.mp4   邮戳
05_lighthouse.mp4 灯塔
06_postoffice.mp4 旧邮局
07_boat.mp4       码头 / 离岸（Demo 里被两个节点复用）
08_police.mp4     警笛
09_stay.mp4       值班室
10_dawn.mp4       潮汐 / 结局
```

替换后**必须改时长**：每个节点里的 `duration` 是素材总时长，`lines[].t` 是相对节点 `start` 的秒数。校验器会提示超时：

```bash
npm run validate
```

封面图：从成片抽一张 16:9 图覆盖 `assets/posters/同名.jpg`，或改 `poster` 路径：

```bash
ffmpeg -ss 2 -i assets/videos/01_harbor.mp4 -frames:v 1 -q:v 3 assets/posters/01_harbor.jpg
```

### 4.2 推荐编码规格

| 项目 | 建议 |
| --- | --- |
| 容器 / 编码 | MP4（H.264 High / yuv420p）+ AAC |
| 分辨率 | 1080p（1920×1080）；手机端可另出 720p |
| 帧率 | 24 / 25 / 30，全片统一 |
| 码率 | 1080p 6–10 Mbps；短剧可 4–6 Mbps |
| 音频 | AAC-LC 44.1/48 kHz，立体声，128–192 kbps |
| 关键帧 | 2 秒一个（拖动、跳转更快） |
| 优化 | `-movflags +faststart`（moov 前置，边下边播） |

转码示例：

```bash
ffmpeg -i input.mov \
  -vf "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2" \
  -c:v libx264 -profile:v high -pix_fmt yuv420p -crf 20 -preset slow \
  -g 48 -keyint_min 48 -sc_threshold 0 \
  -c:a aac -b:a 160k -ar 48000 \
  -movflags +faststart \
  assets/videos/01_harbor.mp4
```

> 不要用 HEVC/H.265 作为唯一片源：Chrome/Edge 支持不稳定，Safari 与 Windows 解码也依赖硬件。H.264 最稳。

### 4.3 一段长视频拆成多个节点

同一段长镜头可以在多个节点复用，只写不同的 `start` / `duration`：

```js
n_pier:  { video: "assets/videos/07_boat.mp4", start: 0,   duration: 8, ... },
n_boat:  { video: "assets/videos/07_boat.mp4", start: 4.6, duration: 8, ... },
```

`duration` 是文件总时长，`start` 是入点，节点实际播放 `[start, duration]`。`lines[].t` 从入点开始算 0。

### 4.4 你的工作流建议

1. 先写**节点表**（Excel / 飞书表格都行）：节点 id、剧情、视频文件名、入点、出点、选项、跳转。
2. 视频生成后按节点表命名、转码。
3. 把节点表落成 `data/story.js`（或让我按表生成）。
4. `npm run validate` 查断链 / 缺文件 / 时间越界。
5. `?debug=1` 逐节点跳转，检查每个视频的入点和分支。
6. `npm test` 跑自动化回归。

---

## 5. 剧情格式（`data/story.js`）

顶层：

```js
window.FMV_STORY = {
  id: "fog-harbor",          // 存档命名空间，换项目要换
  title: "雾港来信",
  start: "n_open",           // 起始节点
  menu: { video, poster, bgm },
  chapters: [ { id, title, node, desc } ],
  endings:  [ { id, title, rank, desc } ],
  nodes:    { ... },
};
```

### 节点类型

| type | 用途 | 关键字段 |
| --- | --- | --- |
| `scene` | 一段视频，结束后去下一节点 | `video`, `duration`, `start`, `next` |
| `choice` | 视频播到 `choiceAt` 暂停，弹选项 | 同上 + `prompt`, `options`, `timeout`, `timeoutNext` |
| `branch` | 无视频，按变量条件跳转 | `next: [{ if, to }, { to }]` |
| `ending` | 结局视频 + 结局卡 | `ending: "e1"`, `lines` |

公共字段：

```js
{
  type: "scene",
  chapter: "ch1",                 // 所属章节（章节选择 / 顶部章节名）
  sceneTitle: "雾港",             // 图鉴里的影像名
  video: "assets/videos/01_harbor.mp4",
  poster: "assets/posters/01_harbor.jpg",
  bgm: "assets/bgm/fog.m4a",      // 可省略；切换时自动交叉淡入
  start: 0,                       // 视频入点（秒）
  duration: 8,                    // 视频总时长（秒）
  lines: [
    { t: 0.8, who: "",      text: "雾港的雾，一年有三百天。" },
    { t: 3.0, who: "林夏",  text: "收件人是我。邮戳是七年前。",
      voice: "assets/voice/linxia_01.mp3" },   // 可选
  ],
  next: "n_letter",
}
```

### 选项

```js
{
  type: "choice",
  choiceAt: 6.6,                 // 第 6.6 秒暂停并弹出
  prompt: "信封的边缘已经磨毛了。",
  timeout: 10,                   // 可选：10 秒不选
  timeoutNext: "n_end_police",   // 超时跳转
  options: [
    {
      text: "拆开信封",
      hint: "先看看他写了什么",
      add: { trust: 1 },         // 数值累加
      set: { route: "read" },    // 直接赋值
      next: "n_read",
    },
    {
      text: "跟他上船",
      require: { trust: { gte: 2 } },   // 条件不足 → 锁定
      lockText: "信任不足：你还不敢把命交给一个消失了七年的人。",
      next: "n_boat",
    },
  ],
}
```

### 条件语法

```js
require: { trust: { gte: 2 } }          // 大于等于
require: { route: "lighthouse" }        // 等于
require: { doubt: { lt: 2 } }           // 小于
require: { flag: true }                 // 布尔
require: { all: [ ... ] }               // 全部满足
require: { any: [ ... ] }               // 任一满足
require: { not: { trust: { gte: 2 } } } // 取反
```

可用比较：`eq` `ne` `gt` `gte` `lt` `lte` `in` `nin`。数值变量不存在时按 `0` 处理。

条件跳转：

```js
n_gate: {
  type: "branch",
  next: [
    { if: { doubt: { gte: 2 } }, to: "n_shadow" },
    { to: "n_keeper" },
  ],
}
```

### 结局与章节

```js
endings: [{ id: "e1", title: "潮汐尽头", rank: "TRUE END", desc: "..." }],
// ending 节点：
n_end_true: { type: "ending", ending: "e1", video: "...", lines: [...] }

chapters: [{ id: "ch1", title: "第一章 · 来信", node: "n_open", desc: "..." }],
// 第一次进入某章时，自动保存一份「章首快照」，章节选择从这里开始
```

---

## 6. 存档设计

| 槽位 | 说明 |
| --- | --- |
| `auto` | 每个节点自动覆盖；弹出选项时也会存一次（读档会回到选项） |
| `1` – `6` | 手动存档，可覆盖、可删除 |
| 章节快照 | 第一次抵达每章章首时自动保存，供「章节选择」使用 |

存档快照包含：`nodeId`、视频时间、变量、本周目时长、章节、缩略图。
存储位置：浏览器 `localStorage`，命名空间 `fmv.<story.id>.v1.*`。

- 换浏览器/换设备不会自动同步：到「设置 → 存档管理 → 导出存档」，在另一端导入 JSON。
- localStorage 通常上限 5 MB。当前 7 个槽位 + 缩略图约 200–400 KB，足够；如果要做云存档，替换 `js/storage.js` 的实现即可。
- 正式上线建议接账号 + 云存档（服务端只存 JSON 快照，不存视频）。

---

## 7. 测试与验收

```bash
npm run validate   # 剧情图静态检查：断链、缺视频、时间越界、不可达节点
npm test           # 剧情校验 + 无头 Chrome 端到端（服务器没开会自动拉起）
```

`npm test` 会自动验证：

1. 主菜单与启动画面；
2. 新游戏、视频播放、时间轴字幕；
3. 点击推进（先补全打字，再下一句）；
4. `choiceAt` 自动弹选项；
5. 两个分支的变量累加；
6. 条件选项解锁（trust ≥ 2）；
7. 手动存档写入；
8. 刷新页面后「继续游戏」恢复节点；
9. 暂停菜单、回标题、读档；
10. 走到 TRUE END、结局解锁；
11. 图鉴显示已解锁结局；
12. 设置修改并持久化；
13. 章节选择；
14. 手机 390×844 布局；
15. 自动播放 / 回想 / 跳过未读自动停；
16. 视频缺失自动切占位时间轴；
17. 限时选项超时进入 BAD END。

截图会写到 `screenshots/`。当前仓库里的截图就是这套测试跑出来的。

> 如果 `npm test` 报「找不到 Chrome」，设置环境变量 `CHROME_PATH` 指向你的 Chrome/Edge 可执行文件。

### 手工验收清单

- [ ] 4 个结局都能走到：`trust ≥ 2` 上船 → 最终三选一；码头报警 / 超时 → 无人签收。
- [ ] 信任不足时「跟他上船」是灰色，并显示原因。
- [ ] 在选项弹出时存档，读档后仍停在选项。
- [ ] 跳过在选项处停下；自动播放能正常续到下一节点。
- [ ] 手机横屏 / 竖屏、全屏、刷新后存档都在。
- [ ] 把某个视频改名，确认进入占位模式且剧情仍能走完。

---

## 8. 部署

### 8.1 局域网 / 现场演示

```bash
node tools/serve.mjs --host 0.0.0.0 --open
```

同一 Wi-Fi 下用手机访问终端打印的局域网地址。Windows 防火墙需允许 Node.js。

### 8.2 静态站点（推荐先这样给客户看）

整个目录就是静态站点，上传到任意支持 HTTP Range 的静态服务器：

- Nginx / Apache
- 阿里云 OSS / 腾讯云 COS / AWS S3 + CDN
- Vercel / Netlify / Cloudflare Pages（注意单文件 25 MB 限制）
- itch.io（HTML5 项目，打包 zip 上传）

Nginx 参考：

```nginx
server {
  listen 80;
  server_name demo.example.com;
  root /var/www/fog-harbor;
  index index.html;

  location / {
    try_files $uri $uri/ =404;
  }

  location ~* \.(mp4|m4a)$ {
    add_header Accept-Ranges bytes;
    add_header Cache-Control "public, max-age=31536000, immutable";
  }

  location ~* \.(js|css|html)$ {
    add_header Cache-Control "no-cache";
  }
}
```

要点：

- 必须支持 **Range**（拖进度、恢复播放依赖 206）；
- 视频加长缓存，`index.html` / `story.js` 不缓存；
- 全站 HTTPS（浏览器自动播放策略更友好）；
- 视频与页面同域，避免 CORS；跨域 CDN 要给 `<video>` 配 `crossorigin` 并允许 Range。

### 8.3 打包成 Windows / Steam 桌面端

两个方向：

**Tauri 2（推荐，安装包 ~10 MB，系统 WebView2）**
- 把整个目录作为前端资源；
- 开 `asset` 协议读取本地视频；
- 窗口全屏、隐藏菜单栏、禁用右键；
- 成就 / 云存档通过 Rust 侧接 Steamworks SDK（`steamworks-rs`）。

**Electron（最稳，包体 ~150 MB）**
- `BrowserWindow` + `loadFile('index.html')`；
- 视频走本地文件协议，Chromium 自带 H.264；
- Steam 成就用 `greenworks` 或 `steamworks.js`。

> 如果目标是 Steam 且需要手柄、成就、云存档、创意工坊，Web 壳可以胜任；如果要上主机，建议把 `data/story.js` 的剧情图导出，接到 Unity / Unreal 的播放器上。数据层与表现层是分开的。

### 8.4 移动端

- **Capacitor**：把静态目录塞进 iOS/Android 壳，视频放 `public/`；
- 或直接 H5 + 微信内嵌浏览器（注意 iOS 低电量模式会阻止自动播放，需点击触发）；
- 竖屏体验建议单独做一版 UI（当前已适配 390×844，但影游通常建议横屏）。
- 当前竖屏是 16:9 的 `cover` 裁切；如果移动端是重点，建议单独输出 9:16 竖版素材，并在 `story.js` 里按 `matchMedia` 切换视频路径，或直接锁定横屏。

### 8.5 上线前的性能建议

- 每个节点独立 MP4，按需加载；当前实现切节点时加载，下一节点可加 `<link rel=preload>` 或隐藏 `<video preload="auto">` 预取。
- 长片（>20 分钟）或大量分支建议上 HLS（`hls.js`），按切片加载；但 HLS 的起播延迟和 DRM 成本要一起评估。
- 1080p 6–10 Mbps 下，10 分钟素材约 450–750 MB；网页首屏只加载第一段，没问题。
- 图鉴缩略图用 JPG（当前 30–40 KB/张），不要用视频当缩略图。
- 移动端可另出 720p 片源，通过 `matchMedia` 切换 `story` 里的路径。
- 音乐/语音分轨，音量滑杆才有意义；当前视频自带声轨走「语音/影片音量」，BGM 独立。

---

## 9. 这个 Demo 的边界

- 没有账号、云存档、排行榜、成就（接口已留好，需要后端 / Steamworks）。
- 没有手柄映射、没有多语言；当前版本不提供台词和字幕编辑。
- 视频是单文件 MP4，不做 DRM / 防盗链。
- localStorage 5 MB 左右；超长历史 / 大量缩略图需要换 IndexedDB。
- 没有做「视频预加载下一节点」的优化，正式项目建议补。
- Unity / Unreal 工程不在本次范围内；但剧情图、存档结构、条件语法可以直接复用。

---

## 10. 下一步可以怎么合作

1. 你给我**节点表 + 视频规格**，我把 `story.js` 按你的剧本生成，并加上章节、结局、图鉴。
2. 你给我一段真实成片，我接入并校准时间轴 / 字幕 / 选项点。
3. 确定发行平台（Web / Steam / 移动），我补打包脚本、图标、全屏、Steam 成就与云存档。
4. 需要多人协作写剧本时，可以把 `story.js` 换成 Excel/CSV → JSON 的构建流程。

---

## 附：清空演示数据

浏览器控制台执行：

```js
localStorage.clear();
location.reload();
```

或「设置 → 存档管理 → 清除全部数据」。
