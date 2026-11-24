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
  meta: { id: "test-project", title: "互动流程测试", settings: { entry: "start", wallet: { initial: 100, position: "bottom-left", hold: 3000 } } },
  chapters: [{ id: "chapter", title: "测试章节" }],
  assets: [],
  fields: [{ id: "selected", label: "已选择", type: "number", default: 0 }],
  endings: [],
  nodes: [
    { id: "start", type: "scene", code: "A", chapter: "chapter", in: 0, out: 2, next: "select", moneyDelta: -25 },
    { id: "select", type: "choice", chapter: "chapter", choice: { options: [
      { text: "左侧路线", target: "left" },
      { text: "右侧路线", target: "right" },
    ] } },
    { id: "left", type: "scene", code: "B", chapter: "chapter", in: 0, out: 2 },
    { id: "right", type: "scene", code: "C", chapter: "chapter", in: 0, out: 2, moneyDelta: 900 },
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
  await page.setViewport({ width: 1440, height: 900, isMobile: true, hasTouch: true });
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
  assert.equal(await page.$eval("[data-money-delta]", field => field.value), "-25");
  assert.equal(await page.$('[data-action="wallet-settings"]'), null);
  await page.click('[data-action="button-layout"]');
  await page.select(".layout-editor [data-page]", "wallet");
  await page.waitForSelector(".wallet-preview-badge", { visible: true });
  assert.equal(await page.$eval(".wallet-preview-badge", badge => badge.style.left), "4%");
  await page.focus(".wallet-preview-badge");
  await page.keyboard.press("ArrowRight");
  await page.click('[form="wallet-settings"]');
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).meta.settings.wallet.lines.balance.x === 5);
  assert.ok(await page.$(".layout-editor[open]"));
  assert.equal(await page.$eval(".layout-editor [data-page]", select => select.value), "wallet");
  await page.select(".layout-editor [data-page]", "tree");
  await page.waitForFunction(() => document.querySelector(".layout-editor [data-control]")?.value.includes("data-story-toggle"));
  const preview = await (await page.$(".layout-editor iframe")).contentFrame();
  for (const height of [900, 600]) {
    await page.setViewport({ width: 1440, height, isMobile: true, hasTouch: true });
    await page.waitForFunction(() => {
      const dialog = document.querySelector(".layout-editor");
      const phone = dialog.querySelector(".layout-phone").getBoundingClientRect();
      const iframe = dialog.querySelector("iframe").getBoundingClientRect();
      const settings = dialog.querySelector(".layout-editor-controls");
      return phone.width > 0 && phone.right < settings.getBoundingClientRect().left &&
        Math.abs(iframe.height - phone.height) < 2 &&
        iframe.top >= 0 && iframe.bottom <= innerHeight &&
        dialog.scrollHeight <= dialog.clientHeight + 1 &&
        settings.scrollHeight <= settings.clientHeight + 1;
    }, { timeout: 5000 });
  }

  assert.ok(await preview.$("#deadend-root:not([hidden])"));
  await page.locator('.layout-editor [name="x"]').fill("60");
  await page.locator('.layout-editor [name="y"]').fill("20");
  await page.locator('.layout-editor [name="width"]').fill("76");
  await page.locator('.layout-editor [name="opacity"]').fill("75");
  await page.$eval(".layout-editor [data-border]", async (input) => {
    const canvas = document.createElement("canvas");
    canvas.width = 216;
    canvas.height = 120;
    canvas.getContext("2d").strokeRect(1, 1, 28, 28);
    const png = await new Promise((resolve) => canvas.toBlob(resolve));
    const data = new DataTransfer();
    data.items.add(new File([png], "border.png", { type: "image/png" }));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await preview.waitForFunction(() => getComputedStyle(document.querySelector("[data-story-toggle]")).backgroundImage.startsWith("url("));
  assert.deepEqual(await preview.$eval("[data-story-toggle]", (button) => {
    const style = getComputedStyle(button);
    return [style.backgroundSize, style.backgroundColor, style.borderTopColor];
  }), ["contain", "rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)"]);
  assert.deepEqual(await preview.evaluate(() => [innerWidth, innerHeight]), [390, 844]);
  await page.click(".layout-editor [data-undo]");
  assert.equal(await preview.$eval("[data-story-toggle]", button => button.style.backgroundImage), "");
  await page.locator('.layout-editor [name="opacity"]').fill("70");
  await page.click(".layout-editor [data-undo]");
  assert.equal(await page.$eval('.layout-editor [name="opacity"]', field => field.value), "75");

  await page.click(".layout-editor [data-save]");
  assert.ok(await page.$(".layout-editor[open]"));
  assert.equal(await page.$eval(".layout-editor [data-page]", page => page.value), "tree");
  await page.click(".layout-editor [data-close]");
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).meta.settings.buttonLayout?.["app/data-story-toggle="]?.x === 60);
  await page.click('.wb-brand[data-action="project-settings"]');
  await page.waitForSelector('[data-project-act="blank"]');
  assert.equal(await page.$('[data-project-act="sample"]'), null);
  console.log("✓ 编辑器加载测试工程，项目设置保留新建空白入口");

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.goto(new URL("?local=1&snapshot=1", base).href);
  await page.waitForSelector("#screen-menu.is-active");
  assert.equal(await page.$eval(".title-cn", el => el.textContent), project.meta.title);
  await page.tap('#menu-nav [data-action="new"]');
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "start");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector("#wallet-notice", { visible: true });
  assert.equal(await page.$eval("#wallet-loss", notice => notice.textContent), "−25");
  await page.waitForFunction(() => document.querySelector("#wallet-notice").textContent === "¥75");
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.flags.money), 75);
  assert.equal(await page.$eval("#wallet-notice", notice => notice.style.left), "5%");
  assert.equal(await page.$("[data-open-activity]"), null);
  await page.waitForSelector("#choice-list .choice-card", { visible: true });
  await page.tap("#choice-list .choice-card:nth-child(2)");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  assert.equal(await page.$eval("#deadend-root", root => root.hidden), true);
  assert.equal(await page.$eval("#wallet-gain", notice => notice.textContent), "+900");
  await page.waitForFunction(() => document.querySelector("#wallet-notice").textContent === "¥975");
  await page.waitForSelector("#deadend-root", { visible: true });
  assert.deepEqual(await page.$eval(".story-node.is-locked", node => [node.textContent, node.disabled, node.hasAttribute("data-story-jump")]), ["左侧路线", true, false]);
  await page.tap("[data-game-pause]");
  await page.waitForSelector('.modal [data-pause="resume"]', { visible: true });
  await page.tap('.modal [data-pause="resume"]');
  const toggle = "[data-story-toggle]";
  await page.waitForFunction(() => document.querySelector("[data-story-toggle]").style.opacity === "0.75");
  const bounds = await page.$eval(toggle, button => button.getBoundingClientRect().toJSON());
  assert.ok(Math.abs(bounds.width - 76) < 1);
  assert.ok(Math.abs(bounds.left - (390 - 76) * .60) < 2);
  assert.equal(await page.$eval(toggle, button => getComputedStyle(button).opacity), "0.75");

  assert.equal(await page.$eval(toggle, button => button.textContent), "隐藏");
  await page.tap(toggle);
  assert.equal(await page.$eval("#deadend-root", root => root.hidden), true);
  assert.equal(await page.$eval(toggle, button => button.textContent), "显示");
  assert.deepEqual(await page.$eval(toggle, button => button.getBoundingClientRect().toJSON()), bounds);
  await page.focus(toggle);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#deadend-root", { visible: true });
  await page.setViewport({ width: 1440, height: 900, isMobile: true, hasTouch: true });
  const frame = await page.$eval("#app", app => app.getBoundingClientRect().toJSON());
  const overlay = await page.$eval("#deadend-root", root => root.getBoundingClientRect().toJSON());
  assert.ok(Math.abs(frame.width / frame.height - 9 / 16) < 0.01);
  assert.ok(Math.abs(frame.left - (1440 - frame.width) / 2) < 2);
  assert.equal(overlay.width, frame.width);
  assert.equal(await page.evaluate(() => window.__FMV__.engine().snapshot().trail.includes("right")), true);
  await page.click('[data-story-jump="start"]');
  await page.waitForFunction(() => window.__FMV__.engine().state.nodeId === "start");
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.flags.money), 100);
  assert.deepEqual(errors, []);
  console.log("✓ 手机竖屏试玩从当前工程启动，可选择分支并在无后继场景结束");
} finally {
  try { await browser?.close(); } finally { server?.kill(); }
}
