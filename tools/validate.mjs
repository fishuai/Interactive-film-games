#!/usr/bin/env node
/**
 * Story validator: catches broken links, missing media, bad timings and
 * unreachable endings before you record/encode anything.
 *
 *   node tools/validate.mjs
 */
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import vm from "node:vm";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const bundle = process.argv[2] && resolve(process.argv[2]);
const logicPath = join(ROOT, "js", "logic.js");

const logicSandbox = { window: {}, module: { exports: {} }, console };
vm.createContext(logicSandbox);
vm.runInContext(readFileSync(logicPath, "utf8"), logicSandbox, { filename: logicPath });
const L = logicSandbox.module.exports;

let story;
let checks = {};
if (bundle) {
  const storyPath = join(bundle, "data", "story.js");
  const sandbox = { window: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(storyPath, "utf8"), sandbox, { filename: storyPath });
  story = sandbox.window.FMV_STORY;
  checks = {
    fileExists: (path) => existsSync(resolve(bundle, path)),
    posterExists: (path) => path.startsWith("data:") || existsSync(resolve(bundle, path)),
  };
} else {
  const origin = process.env.FMV_URL || "http://127.0.0.1:5173/";
  const response = await fetch(new URL("/api/story", origin)).catch(() => null);
  if (!response?.ok) {
    console.error("无法读取本地剧情。请启动编辑器与 Oracle，或传入已解压的试玩目录。");
    process.exit(1);
  }
  story = await response.json();
}
if (!story) {
  console.error("未找到可校验的剧情。");
  process.exit(1);
}

const result = L.validateStory(story, checks);

const nodeEntries = Object.entries(story.nodes);
const types = nodeEntries.reduce((acc, [, n]) => {
  acc[n.type] = (acc[n.type] || 0) + 1;
  return acc;
}, {});

const endingNodes = nodeEntries.filter(([, n]) => n.type === "ending");
const reachable = new Set(result.reachable);
const reachableEndings = endingNodes.filter(([id]) => reachable.has(id));

const choiceCount = nodeEntries.filter(([, n]) => n.type === "choice").length;
const lineCount = nodeEntries.reduce((acc, [, n]) => acc + (n.lines ? n.lines.length : 0), 0);
const totalDuration = nodeEntries.reduce((acc, [, n]) => {
  if (!n.video) return acc;
  return acc + (Number(n.duration) || 8) - (Number(n.start) || 0);
}, 0);

console.log("");
console.log("《" + story.title + "》 · " + (story.version || ""));
console.log("─".repeat(58));
console.log("节点      " + nodeEntries.length + "  " + JSON.stringify(types));
console.log("选项节点  " + choiceCount);
console.log("台词      " + lineCount + " 条");
console.log("影像时长  " + totalDuration.toFixed(1) + " 秒（含重复片段）");
console.log("结局      " + story.endings.length + " 个，剧情中可达 " + reachableEndings.length + " 个");
console.log("章节      " + story.chapters.length + " 章");
console.log("可达节点  " + result.reachable.length + " / " + nodeEntries.length);
console.log("");

if (result.warnings.length) {
  console.log("⚠ 警告 (" + result.warnings.length + ")");
  result.warnings.forEach((w) => console.log("  - " + w));
  console.log("");
}

if (result.errors.length) {
  console.log("✖ 错误 (" + result.errors.length + ")");
  result.errors.forEach((e) => console.log("  - " + e));
  console.log("");
  process.exit(1);
}

const missingEndings = story.endings.filter(
  (e) => !reachableEndings.some(([, n]) => n.ending === e.id)
);
if (missingEndings.length) {
  console.log("⚠ 从起点不可达的结局：" + missingEndings.map((e) => e.id + " " + e.title).join("、"));
}

if (story.endings.length !== reachableEndings.length) {
  console.log("提示：有条件分支的结局，静态检查按「忽略条件」计算，实际可达性请用游戏内调试跳转验证。");
}

console.log(bundle ? "✓ 剧情和发布包媒体校验通过。" : "✓ 本地剧情结构校验通过。媒体文件请通过独立试玩包校验。");
console.log("");
