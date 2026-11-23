#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import puppeteer from "puppeteer-core";
import DemoBuild from "../js/demo-build.js";
import Logic from "../js/logic.js";

const base = process.env.FMV_URL || "http://127.0.0.1:5173/";
const chrome = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const project = {
  meta: { id: "test-project", title: "互动流程测试", settings: { entry: "start" } },
  chapters: [{ id: "chapter", title: "测试章节" }],
  assets: [],
  fields: [{ id: "selected", label: "已选择", type: "number", default: 0 }],
  endings: [],
  nodes: [
    { id: "start", type: "scene", code: "A", chapter: "chapter", in: 0, out: 2, next: "select" },
    { id: "select", type: "choice", chapter: "chapter", choice: { options: [
      { text: "左侧路线", target: "left" },
      { text: "右侧路线", target: "right" },
    ] } },
    { id: "left", type: "scene", code: "B", chapter: "chapter", in: 0, out: 2 },
    { id: "right", type: "scene", code: "C", chapter: "chapter", in: 0, out: 2 },
  ],
};
const story = DemoBuild.buildStory(project);
assert.deepEqual(Logic.validateStory(story).errors, []);

async function serving() {
  try { return (await fetch(base)).ok; } catch { return false; }
}

let server;
let browser;
try {
  if (!(await serving()) && !process.env.FMV_URL) {
    server = spawn(process.execPath, ["tools/serve.mjs", "--port", "5173"], { stdio: "ignore" });
    for (let i = 0; i < 30 && !(await serving()); i++) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
  }
  assert.ok(await serving(), "本地测试服务不可用");
  assert.ok(existsSync(chrome), "找不到 Chrome，请设置 CHROME_PATH");
  browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.setRequestInterception(true);
  page.on("request", request => {
    if (new URL(request.url()).pathname !== "/api/project") return request.continue();
    if (request.method() !== "GET") return request.abort();
    return request.respond({ status: 200, contentType: "application/json", body: JSON.stringify(project) });
  });

  await page.goto(new URL("editor-prototype/", base).href);
  await page.waitForSelector('.node-card[data-node="start"]');
  await page.click('.wb-brand[data-action="project-settings"]');
  await page.waitForSelector('[data-project-act="blank"]');
  assert.equal(await page.$('[data-project-act="sample"]'), null);
  console.log("✓ 编辑器加载测试工程，项目设置保留新建空白入口");

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(new URL("?local=1", base).href);
  await page.waitForSelector("#screen-menu.is-active");
  assert.equal(await page.$eval(".title-cn", el => el.textContent), project.meta.title);
  await page.tap('#menu-nav [data-action="new"]');
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "start");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector("#choice-list .choice-card", { visible: true });
  await page.tap("#choice-list .choice-card:nth-child(2)");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector("#deadend-root", { visible: true });
  assert.deepEqual(errors, []);
  console.log("✓ 手机竖屏试玩从当前工程启动，可选择分支并在无后继场景结束");
} finally {
  try { await browser?.close(); } finally { server?.kill(); }
}
