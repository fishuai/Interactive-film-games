#!/usr/bin/env node
/**
 * 从编辑器导出的 .fmvproj.zip 生成一个可玩的静态 Demo。
 *
 *   node tools/project-to-demo.mjs "C:\path\project.fmvproj.zip"
 *
 * 产出：
 *   dist/<项目名>-demo/       可直接上传的目录
 *   dist/<项目名>-demo.zip
 *
 * 说明：
 * - 只使用工程里 type=videos 的素材；
 * - 视频按 assets/videos/<assetId>.<ext> 输出；
 * - Demo 的菜单背景使用项目第一个视频；
 * - 没有台词的节点就是纯视频节点；选项在片段末尾出现。
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createZip, readZip } from "./zip-store.mjs";

const require = createRequire(import.meta.url);
const DemoBuild = require("../js/demo-build.js");

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const input = args.find((arg) => !arg.startsWith("--"));
const compress = args.includes("--web");
let ffmpegPath = null;
try {
  ffmpegPath = require("@ffmpeg-installer/ffmpeg").path;
} catch (_) {
  ffmpegPath = null;
}
if (!input) {
  console.error("用法: node tools/project-to-demo.mjs <项目.fmvproj.zip> [--web]");
  process.exit(1);
}
if (!existsSync(input)) {
  console.error("找不到文件: " + input);
  process.exit(1);
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "fmv-demo";
}

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = readZip(readFileSync(input));
const projectBytes = files["project.json"];
if (!projectBytes) {
  console.error("工程包里没有 project.json");
  process.exit(1);
}
const project = JSON.parse(projectBytes.toString("utf8"));
if (!project.meta || !Array.isArray(project.nodes)) {
  console.error("不是合法的编辑器工程");
  process.exit(1);
}

const slug = slugify(project.meta.id || project.meta.title) + (compress ? "-demo-web" : "-demo");
const outDir = join(ROOT, "dist", slug);
const zipPath = join(ROOT, "dist", slug + ".zip");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

// Demo 外壳
for (const item of ["index.html", "css", "js"]) {
  cpSync(join(ROOT, item), join(outDir, item), { recursive: true });
}
mkdirSync(join(outDir, "data"), { recursive: true });
mkdirSync(join(outDir, "assets", "videos"), { recursive: true });

const release = DemoBuild.releaseProject(project);
if (!release.meta.settings.entry) throw new Error("工程没有可打包的正式章节场景");

// 工程媒体
let copied = 0;
for (const asset of release.assets) {
  if (asset.type !== "video") continue;
  const prefix = "media/" + asset.id + ".";
  const key = Object.keys(files).find((name) => name.indexOf(prefix) === 0);
  if (!key) {
    console.warn("  缺少视频，跳过: " + asset.id + " (" + (asset.name || "") + ")");
    continue;
  }
  const ext = (key.split(".").pop() || "mp4").toLowerCase();
  let outputExt = compress && ffmpegPath ? "mp4" : ext;
  let target = join(outDir, "assets", "videos", asset.id + "." + outputExt);
  const data = Buffer.from(files[key]);
  if (compress && ffmpegPath) {
    const temp = join(outDir, "assets", "videos", "_source_" + asset.id + "." + ext);
    writeFileSync(temp, data);
    const result = spawnSync(
      ffmpegPath,
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        temp,
        "-vf",
        "scale=w='trunc(iw*min(1,min(if(gte(iw,ih),1280,720)/iw,if(gte(iw,ih),720,1280)/ih))/2)*2':h='trunc(ih*min(1,min(if(gte(iw,ih),1280,720)/iw,if(gte(iw,ih),720,1280)/ih))/2)*2',setsar=1",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "25",
        "-maxrate", "2500k",
        "-bufsize", "5000k",
        "-pix_fmt", "yuv420p",
        "-force_key_frames", "expr:gte(t,n_forced*2)",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-movflags",
        "+faststart",
        target,
      ],
      { stdio: "inherit" }
    );
    rmSync(temp, { force: true });
    if (result.status !== 0) {
      rmSync(target, { force: true });
      outputExt = ext;
      target = join(outDir, "assets", "videos", asset.id + "." + outputExt);
      writeFileSync(target, data);
      console.warn("  压缩失败，保留原视频: " + asset.id);
    }
  } else {
    writeFileSync(target, data);
  }
  asset.releaseVideoPath = "assets/videos/" + asset.id + "." + outputExt;
  if (compress && statSync(target).size > 10_000_000) {
    console.warn("  发布视频超过 10 MB: " + (asset.name || asset.id));
  }
  copied += 1;
}

const story = DemoBuild.buildStory(release);
writeFileSync(join(outDir, "data", "story.js"), DemoBuild.storyScript(story), "utf8");
const demoIndex = DemoBuild.customizeHtml(readFileSync(join(ROOT, "index.html"), "utf8"), story);
writeFileSync(join(outDir, "index.html"), demoIndex, "utf8");

writeFileSync(
  join(outDir, "README.txt"),
  [
    "这是由影游编辑器工程生成的可玩 Demo。",
    "",
    "部署：把整个目录上传到静态托管（Netlify / Cloudflare Pages / Nginx）。",
    "不要只上传 index.html，也不要直接双击本地 index.html。",
    "",
    "项目：" + (project.meta.title || "未命名"),
    "节点：" + (project.nodes.length || 0),
    "视频：" + copied,
    "",
  ].join("\n"),
  "utf8"
);

const outputFiles = walk(outDir).map((file) => ({
  name: relative(outDir, file).split(sep).join("/"),
  data: readFileSync(file),
}));
writeFileSync(zipPath, createZip(outputFiles));

const total = outputFiles.reduce((sum, file) => sum + file.data.length, 0);
console.log("");
console.log("  demo:", outDir);
console.log("  zip :", zipPath, "(" + (total / 1024 / 1024).toFixed(1) + " MB)");
console.log("  nodes:", project.nodes.length, "videos:", copied);
if (total > 25 * 1024 * 1024) {
  console.log("");
  console.log("  注意：超过 25 MB。部分免费静态托管对单文件/整站有大小限制，建议先压缩视频。");
}
console.log("");
