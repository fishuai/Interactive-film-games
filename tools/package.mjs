#!/usr/bin/env node
/**
 * 打包「影游 Demo + 本地编辑器」为一个可部署的静态站点。
 *
 *   node tools/package.mjs
 *
 * 产出：
 *   dist/fmv-suite/       可直接上传的目录
 *   dist/fmv-suite.zip    store-only zip
 *
 * 目录结构：
 *   index.html            套件入口
 *   demo/                 之前的影游 Demo
 *   demo/editor/          现在的编辑器
 *   demo/assets/          Demo 素材，编辑器示例也复用这里
 */
import { cpSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip } from "./zip-store.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST = join(ROOT, "dist");
const SUITE = join(DIST, "fmv-suite");

function copyGame() {
  const target = join(SUITE, "demo");
  mkdirSync(target, { recursive: true });
  ["index.html", "css", "js", "data", "assets"].forEach((item) => {
    cpSync(join(ROOT, item), join(target, item), { recursive: true });
  });
}

function copyEditor() {
  const target = join(SUITE, "demo", "editor");
  mkdirSync(target, { recursive: true });
  ["index.html", "css", "js", "README.md"].forEach((item) => {
    cpSync(join(ROOT, "editor-prototype", item), join(target, item), { recursive: true });
  });
}

const LANDING = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>影游套件 · Demo + 编辑器</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' fill='%23060b0d'/%3E%3Ctext x='32' y='45' font-size='34' fill='%23c9a86a' text-anchor='middle' font-family='serif'%3E%E5%BD%B1%3C/text%3E%3C/svg%3E">
<style>
  :root { color-scheme: dark; --bg:#060b0d; --paper:#ece6d8; --gold:#c9a86a; --fog:#8fa5a2; --line:rgba(236,230,216,.14); }
  * { box-sizing: border-box; }
  html, body { margin:0; min-height:100%; background:var(--bg); color:var(--paper); font-family:"Microsoft YaHei","PingFang SC","Noto Sans SC",sans-serif; }
  body {
    min-height:100vh; display:grid; place-items:center; padding:40px 22px;
    background:
      radial-gradient(ellipse at 15% 10%, rgba(42,82,82,.32), transparent 55%),
      radial-gradient(ellipse at 85% 90%, rgba(201,168,106,.10), transparent 55%),
      #060b0d;
  }
  .wrap { width:min(1080px, 100%); }
  .kicker { margin:0 0 18px; font-size:10px; letter-spacing:.42em; color:var(--gold); text-transform:uppercase; }
  h1 { margin:0; font-family:"Songti SC","STSong","SimSun",serif; font-weight:400; font-size:clamp(44px,7vw,86px); letter-spacing:.14em; line-height:1; }
  .sub { margin:20px 0 34px; max-width:38em; color:var(--fog); font-size:13px; line-height:2; letter-spacing:.05em; }
  .cards { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
  .card {
    display:block; padding:26px; min-height:210px; text-decoration:none; color:inherit;
    border:1px solid var(--line); background:linear-gradient(180deg, rgba(15,27,31,.9), rgba(8,14,17,.95));
    transition:border-color .25s, transform .25s, background .25s;
  }
  .card:hover { border-color:rgba(201,168,106,.65); transform:translateY(-2px); background:linear-gradient(180deg, rgba(22,38,42,.95), rgba(9,16,19,.98)); }
  .card small { display:block; font-family:Consolas,monospace; font-size:9px; letter-spacing:.2em; color:var(--gold); }
  .card h2 { margin:16px 0 8px; font-family:"Songti SC","STSong","SimSun",serif; font-weight:400; font-size:26px; letter-spacing:.1em; }
  .card p { margin:0; color:var(--fog); font-size:12px; line-height:1.9; }
  .card .go { display:inline-block; margin-top:22px; color:var(--gold); font-size:10px; letter-spacing:.18em; }
  footer { margin-top:30px; padding-top:16px; border-top:1px solid var(--line); color:#617472; font-size:10px; line-height:1.9; letter-spacing:.05em; }
  @media (max-width:760px) { .cards { grid-template-columns:1fr; } }
</style>
</head>
<body>
  <main class="wrap">
    <p class="kicker">INTERACTIVE FILM TOOLKIT</p>
    <h1>影游套件</h1>
    <p class="sub">两个入口：一个是可直接游玩的影游 Demo，一个是本地可视化编辑器。编辑器默认空白，数据存在你的浏览器里，也可以导出工程发给别人。</p>
    <div class="cards">
      <a class="card" href="demo/">
        <small>01 / PLAY</small>
        <h2>影游 Demo</h2>
        <p>视频节点、分支选项、存读档、主菜单、图鉴、设置。直接打开就能玩。</p>
        <span class="go">进入 Demo →</span>
      </a>
      <a class="card" href="demo/editor/">
        <small>02 / AUTHOR</small>
        <h2>影游编辑器</h2>
        <p>剧情图、拖拽连线、章节/结局/条件、素材库、本地视频导入、工程导出与导入。</p>
        <span class="go">进入编辑器 →</span>
      </a>
    </div>
    <footer>
      影游套件 · 本地原型 &nbsp;|&nbsp; 编辑器工程数据保存在当前浏览器；换设备请使用「项目设置 → 导出工程」。<br>
      请通过 HTTP(S) 访问；直接双击 index.html 时视频可能无法播放。
    </footer>
  </main>
</body>
</html>
`;

const DEPLOY = `影游套件 · 部署说明
================

一、这个目录是什么
- demo/            之前的影游 Demo
- demo/editor/     现在的编辑器
- demo/assets/     Demo 素材；编辑器的示例工程也复用这里的素材

二、怎么发给别人看
1. 把整个目录上传到任意静态托管（Netlify / Cloudflare Pages / OSS / Nginx）。
2. 打开站点根地址，会看到两个入口。
3. 不要只发 zip 让客户解压本地打开；视频需要通过 HTTP 访问。

三、编辑器数据
- 数据保存在浏览器 localStorage；本地视频保存在 IndexedDB。
- 数据绑定在访问地址（域名/端口）上，换地址会看不到旧工程。
- 换设备或协作：编辑器 → 项目设置 → 导出工程 .zip，对方导入。
- 导出的 .zip 包含 project.json 和 media/ 里的本地视频。

四、Netlify 提示 Password protected site
Netlify 新项目可能是 Private 或开启了站点密码，这不是工程密码。

处理：
1. 登录 https://app.netlify.com/ ，找到对应项目（没有就 Claim）。
2. 项目总览点 Make public，或：
   Project configuration → Access & security
   - Project visibility 改成 Public
   - Visitor access / Password protection 关闭
3. 用无痕窗口重新打开网址。

如果找不到关闭入口，最省事是改用 Cloudflare Pages：
1. https://pages.cloudflare.com/ 登录
2. Create a project → Upload assets / Direct Upload
3. 把 fmv-suite 整个文件夹拖进去，Build command 留空
4. 得到 https://项目名.pages.dev

五、本地预览
在项目根目录执行：
  node tools/serve.mjs --open
然后访问 /dist/fmv-suite/

六、注意
- 编辑器默认空白项目；项目设置里可以载入示例项目。
- Demo 与编辑器共用 demo/assets；不要把 demo/assets 单独删掉。
`;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function main() {
  rmSync(SUITE, { recursive: true, force: true });
  mkdirSync(SUITE, { recursive: true });
  copyGame();
  copyEditor();
  writeFileSync(join(SUITE, "index.html"), LANDING, "utf8");
  writeFileSync(join(SUITE, "DEPLOY.md"), DEPLOY, "utf8");

  const files = walk(SUITE).map((file) => ({
    name: relative(SUITE, file).split(sep).join("/"),
    data: readFileSync(file),
  }));
  const zip = createZip(files);
  const zipPath = join(DIST, "fmv-suite.zip");
  writeFileSync(zipPath, zip);

  const size = files.reduce((sum, file) => sum + file.data.length, 0);
  console.log("");
  console.log("  suite:", SUITE);
  console.log("  files:", files.length);
  console.log("  size :", (size / 1024 / 1024).toFixed(2), "MB");
  console.log("  zip  :", zipPath, "(" + (zip.length / 1024 / 1024).toFixed(2) + " MB)");
  console.log("");
}

main();
