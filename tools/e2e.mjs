#!/usr/bin/env node
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import ffmpeg from "@ffmpeg-installer/ffmpeg";
import { existsSync, readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import puppeteer from "puppeteer-core";
import DemoBuild from "../js/demo-build.js";
import Logic from "../js/logic.js";

const base = process.env.FMV_URL || "http://127.0.0.1:5173/";
const chrome = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const project = {
  meta: { id: "test-project", title: "互动流程测试", settings: { entry: "start", wallet: { initial: 100, position: "bottom-left", hold: 3000 } } },
  chapters: [{ id: "chapter", title: "测试章节" }],
  assets: ["引入片段", "路线甲", "路线乙"].map((name, index) => ({
    id: "quick-video-" + index, type: "video", name, duration: 4, width: 1080, height: 1920,
  })),
  fields: [{ id: "selected", label: "已选择", type: "number", default: 0 }],
  endings: [],
  nodes: [
    { id: "start", type: "scene", code: "A", chapter: "chapter", in: 0, out: 2, next: "select", moneyDelta: -25 },
    { id: "select", type: "choice", chapter: "chapter", choice: { options: [
      { text: "左侧路线", target: "left" },
      { text: "右侧路线", target: "right" },
    ] } },
    { id: "left", type: "scene", code: "B", chapter: "chapter", in: 0, out: 2 },
    { id: "right", type: "scene", code: "C", title: "【选项】制作标题", treeTitle: "出师未捷腰先闪", chapter: "chapter", in: 0, out: 2, moneyDelta: 900 },
  ],
};
const modelWindow = {};
runInNewContext(readFileSync(new URL("../editor-prototype/js/thumb-zones.js", import.meta.url), "utf8"), { window: modelWindow });
const { classify } = modelWindow.FMVThumbZones;
assert.equal(classify(.68, .77, "right"), 2);
assert.equal(classify(.32, .77, "left"), 2);
assert.equal(classify(.14, .18), 0);
assert.equal(classify(.83, .96), 0);

async function controlCenters(page, selector) {
  return page.$$eval(selector, (buttons) => {
    const frame = document.querySelector("#app").getBoundingClientRect();
    return buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return [(box.left - frame.left + box.width / 2) / frame.width,
        (box.top - frame.top + box.height / 2) / frame.height, box.height];
    });
  });
}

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

  async function openFreshEditor() {
    const reset = await page.evaluateOnNewDocument(() => localStorage.removeItem("fmv.editor.project.v1"));
    await page.goto(new URL("editor-prototype/", base).href);
    await page.removeScriptToEvaluateOnNewDocument(reset.identifier);
  }
  async function addCanvasEvent(type, sceneId) {
    await page.$eval("#canvas-viewport", canvas => canvas.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true, clientX: 380, clientY: 230,
    })));
    await page.waitForSelector('[data-add-type="' + type + '"]', { visible: true });
    await page.$eval('[data-add-type="' + type + '"]', button => button.click());
    await page.waitForSelector("[data-detached-event]");
    await page.$eval('.node-card[data-node="' + sceneId + '"]', card => {
      const source = document.querySelector("[data-detached-event]");
      const dataTransfer = new DataTransfer();
      source.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
      card.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer }));
    });
  }
  await openFreshEditor();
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
  await page.click("[data-thumb-map]");
  await page.waitForSelector(".layout-thumb-map", { visible: true });
  await page.select("[data-thumb-hand]", "left");
  assert.equal(await preview.$eval("#app", (app) => app.classList.contains("thumb-left")), true);
  await page.select("[data-thumb-age]", "adult");
  await page.select("[data-thumb-hand]", "right");
  await page.click("[data-thumb-map]");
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
  for (const [width, height] of [[360, 780], [390, 844], [430, 932]]) {
    await page.setViewport({ width, height, isMobile: true, hasTouch: true });
    const centers = await controlCenters(page, "#menu-nav button");
    assert.ok(centers.every(([x, y, size]) => classify(x, y) === 2 && size >= 48), JSON.stringify(centers));
  }
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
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
  assert.ok((await controlCenters(page, "#choice-list .choice-card")).every(([x, y, size]) => classify(x, y) === 2 && size >= 48));
  await page.tap("#choice-list .choice-card:nth-child(2)");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  assert.equal(await page.$eval("#deadend-root", root => root.hidden), true);
  assert.equal(await page.$eval("#wallet-gain", notice => notice.textContent), "+900");
  await page.waitForFunction(() => document.querySelector("#wallet-notice").textContent === "¥975");
  await page.waitForSelector("#deadend-root", { visible: true });
  assert.deepEqual(await page.$eval(".story-node.is-locked", node => [node.textContent, node.disabled, node.hasAttribute("data-story-jump")]), ["左侧路线", true, false]);
  const branchOrder = await page.$eval(".story-tree-canvas", canvas => {
    const firstOption = canvas.querySelector(".story-node.is-locked");
    const secondOption = canvas.querySelector('[data-story-jump="right"]');
    return firstOption.style.left === secondOption.style.left && firstOption.offsetTop < secondOption.offsetTop;
  });
  assert.equal(branchOrder, true, "剧情树的同级分支按编辑器选项顺序排列");
  await page.tap("[data-game-pause]");
  await page.waitForSelector('.modal [data-pause="resume"]', { visible: true });
  await page.tap('.modal [data-pause="resume"]');
  const toggle = "[data-story-toggle]";
  await page.waitForFunction(() => document.querySelector("[data-story-toggle]").style.opacity === "0.75");
  const bounds = await page.$eval(toggle, button => button.getBoundingClientRect().toJSON());
  assert.equal(await page.$eval("#story-tree-title", title => title.textContent), "江湖足迹");
  assert.equal(await page.$eval(".story-node.is-current", card => card.textContent), "出师未捷腰先闪");
  const panel = await page.$eval(".story-tree-card", card => card.getBoundingClientRect().toJSON());
  assert.ok(panel.height >= 844 * .65 && panel.height <= 844 * .75);
  assert.ok(Math.abs(panel.left - (390 - panel.right)) < 2);
  assert.ok(bounds.left >= panel.left && bounds.right <= panel.right && bounds.bottom <= panel.bottom);
  assert.equal(await page.$eval(toggle, button => getComputedStyle(button).opacity), "0.75");

  assert.equal(await page.$eval(toggle, button => button.textContent), "隐藏");
  await page.tap(toggle);
  assert.equal(await page.$eval("#deadend-root", root => root.hidden), true);
  assert.equal(await page.$eval(toggle, button => button.textContent), "显示");
  const showBounds = await page.$eval(toggle, button => button.getBoundingClientRect().toJSON());
  assert.ok(Math.abs(showBounds.width - 76) < 1);
  assert.ok(Math.abs(showBounds.left - (390 - 76) * .60) < 2);
  await page.focus(toggle);
  await page.keyboard.press("Enter");
  await page.waitForSelector("#deadend-root", { visible: true });
  await page.setViewport({ width: 1440, height: 900, isMobile: true, hasTouch: true });
  const frame = await page.$eval("#app", app => app.getBoundingClientRect().toJSON());
  const overlay = await page.$eval("#deadend-root", root => root.getBoundingClientRect().toJSON());
  assert.ok(Math.abs(frame.width / frame.height - 390 / 844) < 0.01);
  assert.ok(Math.abs(frame.left - (1440 - frame.width) / 2) < 2);
  assert.equal(overlay.width, frame.width);
  assert.equal(await page.evaluate(() => window.__FMV__.engine().snapshot().trail.includes("right")), true);
  const currentCard = await page.$eval(".story-node.is-current", card => card.getBoundingClientRect().toJSON());
  const touch = await page.touchscreen.touchStart(currentCard.left + currentCard.width / 2, currentCard.top + currentCard.height / 2);
  await touch.move(currentCard.left + currentCard.width / 2 - 24, currentCard.top + currentCard.height / 2);
  await touch.end();
  assert.equal(await page.$eval("#deadend-root", root => root.hidden), false, "拖动结束不应触发场景跳转");
  await page.focus('[data-story-jump="start"]');
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__FMV__.engine().state.nodeId === "start");
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.flags.money), 100);
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector("#choice-list .choice-card", { visible: true });
  await page.tap("#choice-list .choice-card:first-child");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector(".story-node.is-history", { visible: true });
  assert.deepEqual(await page.$eval(".story-node.is-history", card => [card.textContent, card.disabled, card.hasAttribute("data-story-jump")]), ["出师未捷腰先闪", true, false]);
  assert.equal(await page.$(".story-node.is-locked"), null);
  assert.deepEqual(errors, []);
  console.log("✓ 手机竖屏试玩从当前工程启动，可选择分支并在无后继场景结束");
  await openFreshEditor();
  await page.waitForSelector('.node-card[data-node="left"]');
  await page.click('[data-action="quick-build"]');
  await page.select('#quick-build [name="mode"]', "branch");
  assert.equal(await page.$eval('#quick-build [value="build"]', button => button.disabled), true);
  assert.equal(await page.$('#quick-build [name="attach"] option[value="start"]'), null);
  await page.select('#quick-build [name="attach"]', "left");
  for (const id of ["quick-video-0", "quick-video-2", "quick-video-1"]) {
    await page.click('[data-quick-clip="' + id + '"]');
  }
  await page.click('#quick-build [value="build"]');
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.length === 8);
  const built = await page.evaluate(() => JSON.parse(localStorage.getItem("fmv.editor.project.v1")));
  const generated = Object.fromEntries(built.nodes.map(node => [node.id, node]));
  const lead = generated[generated.left.next];
  const junction = generated[lead.next];
  assert.equal(generated.start.next, "select");
  assert.equal(built.meta.settings.entry, "start");
  assert.equal(lead.clipId, "quick-video-0");
  assert.deepEqual(junction.choice.options.map(option => generated[option.target].clipId), ["quick-video-2", "quick-video-1"]);
  assert.deepEqual(Logic.validateStory(DemoBuild.buildStory(built)).errors, []);
  await page.click('[data-action="quick-build"]');
  await page.select('#quick-build [name="attach"]', "right");
  await page.click('[data-quick-clip="quick-video-1"]');
  await page.click('[data-quick-clip="quick-video-0"]');
  await page.click('#quick-build [value="play"]');
  await page.waitForSelector(".playtest-overlay");
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.length === 10);
  const linear = await page.evaluate(() => JSON.parse(localStorage.getItem("fmv.editor.project.v1")));
  const byId = Object.fromEntries(linear.nodes.map(node => [node.id, node]));
  const first = byId[byId.right.next];
  assert.equal(first.clipId, "quick-video-1");
  assert.equal(byId[first.next].clipId, "quick-video-0");
  assert.deepEqual(errors, []);
  await openFreshEditor();
  await page.waitForSelector('.node-card[data-node="start"]');
  await page.click('[data-action="quick-build"]');
  const verticalClip = execFileSync(ffmpeg.path, ["-hide_banner", "-loglevel", "error", "-f", "lavfi",
    "-i", "testsrc=size=80x160:rate=20", "-t", "1", "-c:v", "libvpx", "-pix_fmt", "yuv420p", "-f", "webm", "pipe:1"]);
  const sought = await page.evaluate(async (src) => {
    const video = document.createElement("video");
    document.body.appendChild(video);
    try {
      const frames = [];
      for (const time of [.65, .17]) {
        const ready = await window.FMVDemoBuild.prepareVideoFrame(video, src, time);
        frames.push([ready, video.seeking, video.paused, video.currentTime]);
      }
      return frames;
    } finally { video.remove(); }
  }, "data:video/webm;base64," + verticalClip.toString("base64"));
  for (const [index, time] of [.65, .17].entries()) {
    assert.deepEqual(sought[index].slice(0, 3), [true, false, true]);
    assert.ok(Math.abs(sought[index][3] - time) < .025);
  }
  await page.$eval('#quick-build [name="media"]', (input, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], "quick-upload.webm", { type: "video/webm" }));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  }, [...verticalClip]);
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll(".quick-video-row")).some(row =>
      row.textContent.includes("quick-upload") && row.querySelector("input").checked));
  await page.click('#quick-build [value="build"]');
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.length === 5);
  const imported = await page.evaluate(() => JSON.parse(localStorage.getItem("fmv.editor.project.v1")));
  const uploaded = imported.assets.find(asset => asset.name === "quick-upload");
  assert.ok(uploaded.local);
  assert.equal(imported.nodes.at(-1).clipId, uploaded.id);
  assert.equal(imported.nodes.find(node => node.id === "start").clipId ?? null, null);
  await page.$eval('.tree-node[data-node="' + imported.nodes.at(-1).id + '"]', button => button.click());
  await addCanvasEvent("affection-event", imported.nodes.at(-1).id);
  await page.waitForSelector(".affection-preview video");
  await page.$eval("[data-affection-position]", slider => {
    slider.value = Math.min(0.08, Number(slider.max) / 2);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.waitForFunction(() => {
    const clip = document.querySelector(".affection-preview video");
    const slider = document.querySelector("[data-affection-position]");
    return clip.readyState >= 2 && Math.abs(clip.currentTime - Number(slider.value)) < 0.025;
  }, { timeout: 5000 }).catch(async error => {
    const details = await page.$eval(".affection-preview video", clip => ({
      currentTime: clip.currentTime, duration: clip.duration, readyState: clip.readyState, source: clip.getAttribute("src")?.slice(0, 35), error: clip.error?.message,
      input: document.querySelector("[data-affection-position]").value,
    }));
    throw new Error(JSON.stringify(details), { cause: error });
  });
  assert.match(await page.$eval('[data-affection-editor] output', output => output.textContent), /秒$/);
  assert.equal(await page.$eval(".affection-preview video", video => getComputedStyle(video).objectFit), "cover");
  assert.deepEqual(errors, []);
  console.log("✓ 快速编排生成顺播和二选一分支，可直接导入视频、接入已有剧情并打开试玩");

  await openFreshEditor();
  await page.waitForSelector(".node-card[data-node=start]");
  await page.$eval(".tree-node[data-node=select]", button => button.click());
  await page.click('[data-choice-timer="timerEnabled"]');
  assert.equal(await page.$eval('[data-choice-timer="timeout"]', input => input.value), "5");
  await page.$eval('[data-side-action="add-node"]', button => button.click());
  await page.$eval('[data-add-type="qte"]', button => button.click());
  await page.waitForSelector("[data-qte-preview]", { visible: true });
  assert.deepEqual(await page.$$eval('[data-qte="gesture"] option', items => items.map(item => item.value)),
    ["tap", "charge", "timing", "paint", "rail"]);
  await page.click('[data-act="add-interaction-target"]');
  assert.equal(await page.$$eval('[data-interaction-coordinate="delay"]', items => items.length), 2);
  await page.click('[data-act="reset-interaction-targets"]');
  for (const [mode, rendered] of [["tap", ".workbench-circle"], ["timing", ".interaction-needle"], ["rail", ".interaction-knob"]]) {
    await page.select('[data-qte="gesture"]', mode);
    await page.click('[data-act="interaction-workbench"]');
    await page.waitForSelector(".interaction-workbench " + rendered, { visible: true });
    await page.click(".interaction-workbench [data-touch-test]");
    const testFrame = await (await page.waitForSelector(".interaction-workbench-test-frame")).contentFrame();
    const control = mode === "tap" ? ".interaction-circle[data-qte-generated]" :
      mode === "timing" ? ".timing-target" : ".interaction-rail .interaction-knob";
    await testFrame.waitForSelector(control, { visible: true });
    if (mode === "tap") {
      await testFrame.click(control);
      await page.waitForFunction(() => document.querySelector("[data-test-result]")?.value === "成功");
    }
    await page.click(".interaction-workbench [data-touch-test]");
    await page.waitForSelector(".interaction-workbench-test-frame", { hidden: true });
    if (mode === "rail") {
      await page.click('.interaction-workbench [data-panel-index="2"]');
      await page.waitForSelector('.interaction-workbench [data-workbench-field="track.knobSize"]', { visible: true });
    }
    await page.click(".interaction-workbench [data-close]");
    await page.waitForSelector(".interaction-workbench", { hidden: true });
  }
  const selectLegacyGesture = async (mode) => {
    await page.$eval('[data-qte="gesture"]', (select, value) => select.add(new Option(value, value)), mode);
    await page.select('[data-qte="gesture"]', mode);
  };
  await selectLegacyGesture("repeat");
  await page.select('[data-field="trueNext"]', "right");
  await page.select('[data-field="falseNext"]', "left");
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.some(node =>
      node.type === "qte" && node.qte?.gesture === "repeat" && node.trueNext === "right" && node.falseNext === "left"));

  for (const [key, value] of Object.entries({ x: 52.5, y: 71, size: 28, timeout: 4 })) {
    await page.$eval('[data-qte="' + key + '"]', (input, next) => {
      input.value = next;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
  }
  await page.click('[data-qte="failOnMiss"]');
  await page.$eval('[data-qte="text"]', input => {
    input.value = "滑动确认";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.reload();
  const qteCard = await page.waitForSelector(".node-card.type-qte");
  const qteId = await qteCard.evaluate(card => card.dataset.node);
  await page.$eval('.tree-node[data-node="' + qteId + '"]', button => button.click());
  assert.equal(await page.$eval('[data-qte="text"]', input => input.value), "滑动确认");
  assert.equal(await page.$eval('[data-qte="gesture"]', input => input.value), "repeat");
  for (const [key, expected] of Object.entries({ x: "52.5", y: "71", size: "28", timeout: "4" })) {
    assert.equal(await page.$eval('[data-qte="' + key + '"]', input => input.value), expected);
  }
  assert.equal(await page.$eval('[data-qte="failOnMiss"]', input => input.checked), true);
  assert.equal(await page.$eval('[data-field="trueNext"]', input => input.value), "right");
  assert.equal(await page.$eval('[data-field="falseNext"]', input => input.value), "left");

  await selectLegacyGesture("drag");
  for (const [handle, coordinate] of [["1", '[data-qte-source="1"][data-source-field="x"]'], ["drop", '[data-qte="dropX"]']]) {
    const marker = await page.$('[data-qte-preview-handle="' + handle + '"]');
    await marker.scrollIntoView();
    const before = Number(await page.$eval(coordinate, input => input.value));
    const box = await marker.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 18, y - 12, { steps: 4 });
    await page.mouse.up();
    assert.ok(Number(await page.$eval(coordinate, input => input.value)) > before);
  }
  await page.waitForFunction((id) => {
    const qte = JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.find(node => node.id === id)?.qte;
    return qte?.sources?.[1]?.x > 30 && qte.dropX > 35;
  }, {}, qteId);

  await page.select('[data-qte="gesture"]', "charge");
  assert.equal(await page.$$eval('[data-charge-track] input[type="range"]', items => items.length), 2);
  await page.click('[data-charge-track] [data-phase="pass"]');
  assert.equal(await page.$('[data-qte-charge="green"]'), null);
  const track = await page.$eval("[data-charge-track]", element => {
    const rect = element.getBoundingClientRect();
    const parent = element.parentElement.getBoundingClientRect();
    const style = getComputedStyle(element);
    return {
      aligned: Math.abs(rect.left - parent.left) < 1 && Math.abs(rect.right - parent.right) < 1,
      pass: style.getPropertyValue("--charge-good").trim(),
      low: style.getPropertyValue("--charge-low").trim(),
    };
  });
  assert.deepEqual(track, { aligned: true, pass: "#61d990", low: "#f4cb58" });
  await page.click('[data-charge-track] [data-phase="high"]');
  await page.select('[data-qte-charge="overNext"]', "left");
  await page.$eval('[data-qte-charge="yellowPercent"]', slider => {
    slider.value = "40";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    slider.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.match(await page.$eval("[data-charge-summary]", output => output.textContent), /0.80/);
  const redPercent = await page.$eval('[data-qte-charge="redPercent"]', slider => slider.value);
  await page.$eval('[data-qte-charge="scale"]', input => {
    input.value = "4";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  assert.equal(await page.$eval('[data-qte-charge="yellowPercent"]', slider => slider.value), "40");
  assert.equal(await page.$eval('[data-qte-charge="redPercent"]', slider => slider.value), redPercent);
  assert.match(await page.$eval("[data-charge-summary]", output => output.textContent), /1.60/);
  await page.click('[data-act="charge-workbench"]');
  await page.waitForSelector(".charge-workbench[open]");
  const chargeFrame = await page.$eval(".charge-workbench-stage", stage => {
    const { width, height } = stage.getBoundingClientRect();
    return { width, height };
  });
  assert.ok(chargeFrame.width > 0 && Math.abs(chargeFrame.height / chargeFrame.width - 19.5 / 9) < 0.015);

  await page.click('.charge-workbench [data-layer="meter"]');
  await page.waitForSelector('.charge-workbench [data-charge-panel="meter"]:not([hidden])');
  await page.$eval('.charge-workbench [data-transform="meter.shakeAcceleration"]', input => {
    input.value = "1.5";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.$eval('.charge-workbench [data-meter-color="green"]', input => {
    input.value = "#227744";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.$eval('.charge-workbench [data-transform="meter.angle"]', input => {
    input.value = "45";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(await page.$eval(".charge-workbench [data-meter]", meter => meter.style.getPropertyValue("--charge-angle")), "45deg");
  await page.click('.charge-workbench [data-layer="plate"]');
  await page.$eval(".charge-workbench [data-image]", async input => {
    const canvas = document.createElement("canvas");
    canvas.width = 30;
    canvas.height = 15;
    canvas.getContext("2d").fillRect(0, 0, 30, 15);
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const files = new DataTransfer();
    files.items.add(new File([blob], "plate.png", { type: "image/png" }));
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForSelector(".charge-workbench [data-image-transform]", { visible: true });
  await page.select('.charge-workbench [data-image-value="fit"]', "stretch");
  await page.$eval('.charge-workbench [data-image-value="width"]', input => {
    input.value = "140";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.click('.charge-workbench [data-layer="reward"]');
  await page.click('.charge-workbench [data-add-reward]');
  await page.click('.charge-workbench [data-add-reward]');
  await page.select('.charge-workbench [data-reward-step="0"] [data-reward-field="type"]', "shape");
  await page.select('.charge-workbench [data-reward-step="0"] [data-reward-field="anchor"]', "custom");
  await page.$eval('.charge-workbench [data-reward-step="0"] [data-reward-field="x"]', input => {
    input.value = "37";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  for (const [x, y] of [[.2, .2], [.8, .3], [.6, .8]]) {
    const pad = await page.waitForSelector(".charge-workbench [data-reward-shape-pad]", { visible: true });
    await pad.scrollIntoView();
    const box = await pad.boundingBox();
    await page.mouse.click(box.x + box.width * x, box.y + box.height * y);
  }
  assert.equal(await page.$$eval(".reward-shape-pad i", points => points.length), 3);
  await page.click('.charge-workbench [data-reward-step="0"] [data-open-button-sound]');
  await page.waitForSelector('.sound-library [data-sound-source="preset"]');
  await page.$eval('.sound-library [data-sound-source="preset"]', row =>
    [...row.querySelectorAll("button")].find(button => button.textContent === "选用").click());
  await page.waitForSelector('.charge-workbench [data-reward-step="0"] [data-reward-audition]:not([disabled])');
  await page.select('.charge-workbench [data-reward-step="1"] [data-reward-field="type"]', "sparks");
  await page.click('.charge-workbench [data-preview-reward]');
  await page.waitForSelector(".charge-workbench .interaction-reward .reward-sparks");
  await page.select(".charge-workbench [data-reward-state]", "low");
  await page.click(".charge-workbench [data-add-reward]");
  await page.select('.charge-workbench [data-reward-step="0"] [data-reward-field="type"]', "wave");
  await page.select('.charge-workbench [data-reward-step="0"] [data-reward-field="anchor"]', "meter");
  await page.click(".charge-workbench [data-preview-reward]");
  const wave = await page.waitForSelector('.charge-workbench .reward-wave[data-reward-area="meter"]');
  assert.ok(await wave.evaluate(effect => {
    const meter = effect.closest("[data-stage]").querySelector("[data-meter]");
    const frames = effect.getAnimations()[0].effect.getKeyframes();
    return parseFloat(effect.style.width) === meter.offsetWidth && parseFloat(effect.style.height) === meter.offsetHeight &&
      frames[0].transform.includes("rotate(45deg)") && frames.at(-1).maskPosition !== frames[0].maskPosition;
  }));
  await page.select(".charge-workbench [data-reward-state]", "high");
  await page.click(".charge-workbench [data-add-reward]");
  await page.select('.charge-workbench [data-reward-step="0"] [data-reward-field="type"]', "shake");
  await page.click(".charge-workbench [data-preview-reward]");
  await page.waitForSelector('.charge-workbench .reward-shake[data-reward-area="button"]');
  assert.ok(await page.$eval(".charge-workbench [data-target]", button =>
    button.getAnimations().some(animation => animation.effect.getKeyframes().some(frame => frame.translate))));
  await page.click(".charge-workbench [data-test]");
  const chargeTest = await (await page.waitForSelector(".charge-workbench .interaction-workbench-test-frame")).contentFrame();
  await chargeTest.waitForSelector("#qte-target.charge-target:not([hidden])", { visible: true });
  await chargeTest.click("#qte-target");
  await chargeTest.waitForSelector('.reward-wave[data-reward-area="meter"]');
  await page.waitForFunction(() => document.querySelector(".charge-workbench output")?.value === "蓄力不足");
  await page.waitForSelector(".charge-workbench [data-retry-charge]", { visible: true });
  assert.equal(await page.evaluate(id => !!JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes
    .find(node => node.id === id)?.qte.charge.rewards?.low?.length, qteId), false);
  await page.click(".charge-workbench [data-test]");
  await page.waitForSelector(".charge-workbench .interaction-workbench-test-frame", { hidden: true });
  await page.click('.charge-workbench [data-layer="audio"]');
  assert.equal(await page.$('.charge-workbench [data-charge-sound="hoverSound"]'), null);
  await page.$eval('.charge-workbench [data-charge-sound="pressSound"]', input => {
    const files = new DataTransfer();
    files.items.add(new File(["sound"], "press.wav", { type: "audio/wav" }));
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForSelector('.charge-workbench [data-audition="pressSound"]:not([disabled])');

  await page.click('.charge-workbench [data-layer="glow"]');
  await page.$eval(".charge-workbench [data-color]", input => {
    input.value = "#2060ff";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.$eval(".charge-workbench [data-progress]", slider => {
    slider.value = "50";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.match(await page.$eval(".charge-workbench output", output => output.value), /50%.*通过/);
  await page.$eval(".charge-workbench [data-progress]", slider => {
    slider.value = "40";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.match(await page.$eval(".charge-workbench output", output => output.value), /40%.*通过/);
  await page.click(".charge-workbench [data-save]");
  await page.waitForFunction(id => {
    const charge = JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.find(node => node.id === id)?.qte.charge;
    return charge?.appearance?.glow?.color === "#2060ff" && charge.scale === 4 && charge.yellowPercent === 40 &&
      charge.angle === 45 && charge.green === "#227744" && charge.rewards.low[0].type === "wave" && charge.rewards.high[0].type === "shake" &&
      charge.rewards.pass.length === 2 && charge.rewards.pass[0].points.length === 3 &&
      charge.rewards.pass[0].x === 37 && charge.rewards.pass[0].sound.startsWith("data:audio/wav;base64,") && charge.shakeAcceleration === 1.5 &&
      charge.appearance.plate.transform.width === 140 && charge.appearance.plate.transform.fit === "stretch" &&
      charge.pressSound?.startsWith("data:audio/wav;base64,");
  }, {}, qteId);

  await page.select('[data-qte="gesture"]', "paint");
  assert.equal(await page.$('[data-qte-advanced="paint"]'), null);
  await page.click('[data-act="interaction-workbench"]');
  await page.waitForSelector(".interaction-workbench[open] canvas", { visible: true });
  await page.click(".interaction-workbench [data-touch-test]");
  const paintTest = await (await page.waitForSelector(".interaction-workbench-test-frame")).contentFrame();
  await paintTest.waitForSelector(".qte-paint canvas", { visible: true });
  await page.click(".interaction-workbench [data-touch-test]");
  await page.click('.interaction-workbench [data-panel-index="2"]');
  await page.click('.interaction-workbench [data-open-button-sound]');
  await page.waitForFunction(() => document.querySelectorAll('.sound-library [data-sound-source="preset"]').length === 36);
  await page.select('.sound-library [data-filter="source"]', "preset");
  await page.select('.sound-library [data-filter="category"]', "warning");
  await page.select('.sound-library [data-filter="duration"]', "medium");
  assert.ok(await page.$$eval(".sound-library li", rows => rows.length > 0 && rows.length < 7));
  await page.select('.sound-library [data-filter="source"]', "");
  await page.select('.sound-library [data-filter="category"]', "");
  await page.select('.sound-library [data-filter="duration"]', "");
  await page.$eval('.sound-library [data-generator="duration"]', input => { input.value = ".3"; });
  await page.click('.sound-library [data-generate]');
  await page.waitForSelector('.sound-library li[data-sound-source="local"]');
  await page.$eval('.sound-library li[data-sound-source="local"]', row => [...row.querySelectorAll("button")].find(button => button.textContent === "选用").click());
  await page.waitForSelector(".sound-library", { hidden: true });
  await page.click(".interaction-workbench [data-save]");
  await page.waitForFunction(id => JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes
    .find(node => node.id === id)?.qte.sound?.startsWith("data:audio/wav;base64,"), {}, qteId);
  assert.equal(await page.$eval('[data-qte-paint="timeoutNext"]', field => field.closest("fieldset").querySelector("legend").textContent), "触发结果");
  await page.click('[data-act="paint-mode"][data-mode="range"]');
  const maskCanvas = await page.waitForSelector("[data-paint-canvas]", { visible: true });
  await maskCanvas.scrollIntoView();
  const maskBox = await maskCanvas.boundingBox();
  await page.mouse.move(maskBox.x + maskBox.width * .23, maskBox.y + maskBox.height * .27);
  await page.mouse.down();
  await page.mouse.move(maskBox.x + maskBox.width * .75, maskBox.y + maskBox.height * .27, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction((id) => JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes
    .find(node => node.id === id)?.qte.paint?.mask?.startsWith("data:image/png;base64,"), {}, qteId);
  await page.click('[data-act="paint-mode"][data-mode="trial"]');
  assert.equal(await page.$eval('[data-act="paint-mode"][data-mode="trial"]', button => button.getAttribute("aria-pressed")), "true");

  await page.$eval(".tree-node[data-node=select]", button => button.click());
  const movableOption = await page.waitForSelector('[data-choice-preview-handle="1"]', { visible: true });
  await movableOption.scrollIntoView();
  const optionBox = await movableOption.boundingBox();
  const optionX = optionBox.x + optionBox.width / 2;
  const optionY = optionBox.y + optionBox.height / 2;
  await page.mouse.move(optionX, optionY);
  await page.mouse.down();
  await page.mouse.move(optionX + 20, optionY - 24, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes
    .find(node => node.id === "select")?.choice.options[1].position?.x > 50);
  await page.$eval("[data-interaction-sound]", input => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["sound"], "feedback.wav", { type: "audio/wav" }));
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForSelector('[data-act="clear-interaction-sound"]');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes
    .find(node => node.id === "select")?.choice.sound?.startsWith("data:audio/wav;base64,"));
  assert.equal(await page.$$eval('.node-card[data-node="select"] [data-port^="option-"]', ports => ports.length), 2);
  assert.ok(await page.$('.node-card[data-node="select"] [data-port="choice-timeout"]'));
  await page.select('[data-choice-timer="timeoutNext"]', "right");
  assert.ok(await page.$$eval("#edge-layer .edge-label text", items => items.some(item => item.textContent === "超时")));
  const playtestUrl = await page.evaluate(() => {
    const originalOpen = window.open;
    let target;
    try {
      window.open = (url) => { target = url; };
      document.querySelector('[data-action="playtest"]').click();
    } finally {
      window.open = originalOpen;
    }
    return target;
  });
  assert.equal(new URL(playtestUrl).searchParams.get("playtestNode"), "select");
  await page.goto(playtestUrl);
  await page.waitForSelector("#choice-timer", { visible: true });
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "select");
  const placement = await page.$eval('#choice-list.is-positioned [data-index="1"]', button => ({
    x: parseFloat(button.style.left), y: parseFloat(button.style.top),
  }));
  assert.ok(placement.x > 50 && placement.y < 84);

  const interactionProject = structuredClone(project);
  interactionProject.meta.settings.entry = "select";
  const choice = interactionProject.nodes.find(node => node.id === "select").choice;
  choice.options[0].id = "long";
  choice.options[1].id = "short";
  choice.timerEnabled = true;
  choice.timeout = 0.4;
  interactionProject.nodes.find(node => node.id === "left").next = "qte";
  const qte = {
    id: "qte", type: "qte", qte: { gesture: "tap", x: 58, y: 65, size: 22 },
    trueNext: "right", falseNext: "failed",
  };
  interactionProject.nodes.push(qte, { id: "failed", type: "scene" });
  assert.deepEqual(Logic.validateStory(DemoBuild.buildStory(interactionProject)).errors, []);

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  async function startInteraction(snapshot) {
    snapshot = structuredClone(snapshot);
    for (const node of snapshot.nodes) node.chapter ||= snapshot.chapters[0].id;
    const preload = await page.evaluateOnNewDocument(project => {
      localStorage.clear();
      localStorage.setItem("fmv.editor.project.v1", JSON.stringify(project));
    }, snapshot);
    await page.goto(new URL("?local=1&snapshot=1", base).href);
    await page.removeScriptToEvaluateOnNewDocument(preload.identifier);
    await page.waitForSelector("#screen-menu.is-active");
    await page.tap('#menu-nav [data-action="new"]');
  }

  await startInteraction(interactionProject);
  await page.waitForSelector("#choice-timer", { visible: true, timeout: 3000 }).catch(async error => {
    throw new Error(JSON.stringify(await page.evaluate(() => ({
      active: document.querySelector(".screen.is-active")?.id,
      start: window.__FMV__?.engine()?.story.start,
      node: window.__FMV__?.engine()?.state.nodeId,
      modal: document.querySelector(".modal")?.textContent.slice(0, 100),
      timer: document.querySelector("#choice-timer")?.hidden,
    }))) + " " + errors.join(", "), { cause: error });
  });
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  const earlyEnding = structuredClone(interactionProject);
  earlyEnding.nodes.find(node => node.id === "left").next = "split";
  earlyEnding.nodes.find(node => node.id === "right").next = "qte";
  const reviewQte = earlyEnding.nodes.find(node => node.id === "qte");
  reviewQte.trueNext = "review";
  earlyEnding.nodes.push(
    { id: "split", type: "choice", choice: { options: [
      { text: "直接回顾", target: "review" },
      { text: "继续主线", target: "more" },
    ] } },
    { id: "more", type: "scene", next: "review" },
    { id: "review", type: "branch_end" },
  );
  await startInteraction(earlyEnding);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector(".interaction-circle[data-qte-generated]", { visible: true });
  await page.evaluate(() => window.__FMV__.engine().resolveQte(true));
  await page.waitForSelector("#deadend-root", { visible: true });

  const manualTimeout = structuredClone(interactionProject);
  const manualChoice = manualTimeout.nodes.find(node => node.id === "select").choice;
  manualChoice.timeoutNext = "failed";
  manualChoice.timeout = 1.2;
  manualChoice.options[0].position = { x: 35, y: 65 };
  await startInteraction(manualTimeout);
  const positionedButton = await page.waitForSelector(".choice-list.is-positioned .choice-card", { visible: true });
  assert.deepEqual(await positionedButton.evaluate(button => [button.style.left, button.style.top]), ["35%", "65%"]);
  assert.equal(await positionedButton.evaluate(button => button === document.activeElement), false);
  assert.equal(await page.$(".choice-eyebrow"), null);
  await page.tap("[data-game-pause]");
  await page.waitForSelector('[data-pause="resume"]', { visible: true });
  const pausedTimer = await page.$eval("#timer-fill", fill => fill.style.clipPath);
  await new Promise(resolve => setTimeout(resolve, 1350));
  assert.equal(await page.$eval("#timer-fill", fill => fill.style.clipPath), pausedTimer);
  await page.tap('[data-pause="resume"]');
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "failed");

  choice.defaultOptionId = "long";
  choice.timeout = 0;
  await startInteraction(interactionProject);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector(".interaction-circle[data-qte-generated]", { visible: true });
  assert.equal(await page.$eval(".interaction-circle[data-qte-generated] span", label => label.textContent), "");
  const target = await page.$(".interaction-circle[data-qte-generated]");
  const box = await target.boundingBox();
  await page.waitForSelector(".interaction-circle[data-qte-generated] i:not([hidden])");
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  await page.setViewport({ width: 1440, height: 900 });
  await openFreshEditor();
  assert.equal(await page.$('[data-action="journal-editor"]'), null);
  assert.equal(await page.$('.node-card[data-node="start"] [data-scene-qte-add]'), null);
  await addCanvasEvent("journal-event", "start");
  await page.waitForSelector("[data-journal-editor]");
  await page.$eval('[data-journal-field="title"]', input => {
    input.value = "入场线索";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.$eval('[data-journal-field="detail"]', input => {
    input.value = "桌上的纸条";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.$eval("[data-journal-preview]", preview => {
    const rect = preview.getBoundingClientRect();
    preview.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: rect.left + rect.width * .65, clientY: rect.top + rect.height * .3 }));
  });
  await page.waitForFunction(() => {
    const item = JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes[0].journalEvents?.[0];
    return item?.title === "入场线索" && item.detail === "桌上的纸条" && item.x === 65 && item.y === 30;
  });
  assert.equal(await page.$(".is-panning"), null);
  assert.equal(await page.$("[data-journal-editor] button:not([data-act=delete-journal])"), null);
  assert.equal(await page.$("[data-affection-editor]"), null);
  await page.$eval('[data-journal-field="titleColor"]', input => {
    input.value = "#ffaa44";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.click('[data-action="journal-panel"]');
  await page.click("[data-journal-catalog]");
  assert.equal(await page.$eval(".journal-panel-frame figcaption", node => node.textContent), "桌上的纸条");
  await page.select('[data-journal-appearance="fit"]', "cover");
  assert.equal(await page.$eval(".journal-panel-frame", frame => frame.style.getPropertyValue("--journal-image-fit")), "cover");
  assert.equal(await page.$("[data-journal-catalog-back]"), null);
  await page.click(".journal-panel-frame figcaption");
  assert.equal(await page.$eval("#journal-panel", panel => panel.hidden), false);
  await page.waitForSelector("[data-journal-catalog]", { visible: true });
  assert.equal(await page.$("[data-journal-catalog] img"), null);
  await page.click('[data-action="journal-panel"]');
  await page.click('#wb-rail [data-action="project-settings"]');
  await page.$eval("#editor-background", input => {
    input.value = "#233044";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(await page.$eval("#canvas-viewport", canvas => getComputedStyle(canvas).backgroundColor), "rgb(35, 48, 68)");
  assert.equal(await page.evaluate(() => localStorage.getItem("fmv.editor.background")), "#233044");
  await page.click(".modal-close");
  const journalMarker = await page.$("[data-journal-preview-handle]");
  await journalMarker.scrollIntoView();
  const markerBox = await journalMarker.boundingBox();
  const markerX = markerBox.x + markerBox.width / 2;
  const markerY = markerBox.y + markerBox.height / 2;
  await page.mouse.move(markerX, markerY);
  await page.mouse.down();
  await page.mouse.move(markerX - 16, markerY + 12, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const entry = JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes[0].journalEvents[0];
    return entry.x < 65 && entry.y > 30 && window.getSelection().isCollapsed;
  });
  await page.click('[data-act="close-journal-inspector"]');
  await page.waitForSelector('[data-act="affection-characters"]');
  await page.click('[data-act="affection-characters"]');
  await page.type('#affection-characters [name="label"]', "测试角色");
  await page.click("#affection-characters button");
  await page.click(".modal-close");
  await addCanvasEvent("affection-event", "start");
  await page.waitForSelector("[data-affection-event]");
  await page.waitForSelector("[data-affection-event] .affection-name-warning");
  const characterSelect = '[data-affection-field="field"]';
  const characterId = await page.$eval(characterSelect, select => select.options[1].value);
  await page.select(characterSelect, characterId);
  await page.evaluate(() => {
    const badge = document.querySelector("[data-affection-event]");
    const target = document.querySelector(".node-card[data-node=left]");
    const dataTransfer = new DataTransfer();
    badge.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
    target.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer, clientY: target.getBoundingClientRect().top }));
  });
  await page.waitForFunction(() => {
    const snapshot = JSON.parse(localStorage.getItem("fmv.editor.project.v1"));
    const character = snapshot.fields.find(field => field.label === "测试角色");
    return character && snapshot.nodes.find(node => node.id === "left").affectionEvents?.some(event =>
      event.field === character.id && event.side === "top") && !snapshot.nodes[0].affectionEvents?.length;
  });
  await page.$eval(".tree-node[data-node=select]", button => button.click());
  await page.$eval('[data-cond-editor="option:0"] [data-act="add-rule"]', button => button.click());
  await page.select('[data-cond-editor="option:0"] [data-rule-part="field"]', "affection");
  await page.waitForSelector('[data-cond-editor="option:0"] [data-rule-part="character"]');

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const embeddedQte = structuredClone(project);
  embeddedQte.nodes[0].next = "right";
  embeddedQte.nodes.push(
    { id: "first-in-scene", type: "qte", falseNext: "left", qte: { hostSceneId: "start", at: 0.12, text: "第一段互动", timeout: 0.3 } },
    { id: "second-in-scene", type: "qte", qte: { hostSceneId: "start", at: 0.38, text: "第二段互动" } },
  );
  assert.deepEqual(Logic.validateStory(DemoBuild.buildStory(embeddedQte)).errors, []);
  await startInteraction(embeddedQte);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "start");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector(".interaction-circle[data-qte-generated]", { visible: true });
  assert.equal(await page.$eval(".interaction-circle[data-qte-generated] span", item => item.textContent), "");
  const firstQte = await page.evaluate(() => {
    const engine = window.__FMV__.engine();
    return { id: engine.state.nodeId, time: engine.localTime(), active: engine.activeSceneQte?.id };
  });
  assert.deepEqual(firstQte, { id: "start", time: 0.12, active: "first-in-scene" });
  await page.waitForFunction(() => {
    const engine = window.__FMV__.engine();
    return engine.state.nodeId === "start" && engine.sceneQteNext === "left";
  });
  await page.waitForFunction(() => window.__FMV__.engine().activeSceneQte?.id === "second-in-scene");
  assert.equal(await page.evaluate(() => window.__FMV__.engine().localTime()), 0.38);
  await page.tap(".interaction-circle[data-qte-generated]");
  await page.waitForFunction(() => !window.__FMV__.engine().activeSceneQte);
  const savedScene = await page.evaluate(() => window.__FMV__.engine().snapshot());
  assert.equal(savedScene.nodeId, "start");
  assert.equal(Object.hasOwn(savedScene, "sceneQteNext"), false);
  assert.equal(Object.hasOwn(savedScene, "qteCompleted"), false);
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector("#deadend-root", { visible: true });
  assert.equal(await page.$eval(".story-node.is-current", item => item.dataset.storyJump), "left");
  await page.evaluate(saved => {
    const engine = window.__FMV__.engine();
    engine.restore({ ...saved, time: 0.5 });
    engine.finishNode();
  }, savedScene);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  const affectionProject = structuredClone(project);
  affectionProject.fields.push({ id: "aff_test", label: "测试角色", type: "number", default: 2 });
  affectionProject.nodes[0].affectionEvents = [
    { id: "heart", field: "aff_test", delta: 3, at: 0.15, x: 55, y: 40, size: 20, duration: 1.8 },
  ];
  affectionProject.nodes[1].choice.options[0].condition = { rules: [{ field: "aff_test", op: ">=", value: 5 }] };
  affectionProject.nodes[1].choice.options[1].condition = { rules: [{ field: "money", op: ">=", value: 100 }] };
  affectionProject.meta.settings.journalAppearance = { fit: "cover", width: 80, opacity: 75 };
  affectionProject.nodes[0].journalEvents = [{
    id: "clue", title: "入场线索", titleColor: "#ffaa44", titleSize: 24, detail: "桌上的纸条", at: 0.2, x: 65, y: 30,
    image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=",
  }];
  await startInteraction(affectionProject);
  await page.waitForSelector(".affection-heart", { visible: true });
  assert.equal(await page.$eval(".affection-heart", heart => heart.textContent), "♥测试角色");
  assert.equal(await page.$eval(".affection-heart", heart => heart.getAnimations()[0].effect.getTiming().duration), 1800);
  await page.waitForFunction(() => window.__FMV__.engine()?.journalUnlocked.has("clue"));
  assert.equal(await page.$eval('[data-action="journal"]', button => button.hidden), true);
  assert.equal(await page.$(".journal-unlock"), null);
  const savedAffection = await page.evaluate(() => window.__FMV__.engine().snapshot());
  assert.deepEqual(savedAffection.journalUnlocked, ["clue"]);
  assert.equal(savedAffection.flags.aff_test, 5);
  await page.evaluate(saved => window.__FMV__.engine().restore(saved), savedAffection);
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector(".choice-card", { visible: true });
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.flags.aff_test), 5);
  assert.deepEqual(await page.$$eval(".choice-card", cards => cards.map(card => card.getAttribute("aria-disabled"))), ["false", "true"]);

  interactionProject.meta.settings.entry = "qte";
  qte.qte.timeout = 0.5;
  qte.qte.text = "向右闪避";
  await startInteraction(interactionProject);
  await page.waitForSelector(".interaction-circle[data-qte-generated]", { visible: true });
  assert.equal(await page.$eval(".interaction-circle[data-qte-generated] span", label => label.textContent), "");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "failed");

  qte.qte = { gesture: "tap", targets: [{ x: 35, y: 60, delay: 0 }, { x: 65, y: 73, delay: 0.2 }] };
  await startInteraction(interactionProject);
  const circles = ".interaction-circle[data-qte-generated]";
  await page.waitForSelector(circles + ":not([hidden])", { visible: true });
  await page.tap(circles + ":not([hidden])");
  await page.waitForSelector(circles + '[data-result="success"]');
  await page.waitForSelector(circles + ":not([hidden]):not([data-result])", { visible: true });
  await page.tap(circles + ":not([hidden]):not([data-result])");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  qte.qte = { gesture: "tap", timeoutNext: "left", targets: [
    { x: 35, y: 60, wait: .25, shrink: .1, states: { timeout: { color: "#ff0088" } } },
    { x: 65, y: 73, delay: .35, wait: 2 },
  ] };
  await startInteraction(interactionProject);
  const expired = await page.waitForSelector('.interaction-circle[data-tap-state="timeout"]');
  assert.equal(await expired.evaluate(button => getComputedStyle(button).backgroundColor), "rgb(255, 0, 136)");
  await page.waitForSelector('.interaction-circle[data-tap-state="waiting"]:not([hidden])', { visible: true });
  await page.tap('.interaction-circle[data-tap-state="waiting"]:not([hidden])');
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");

  qte.qte = { gesture: "timing", track: { speed: 40, center: 25, range: 30 } };
  await startInteraction(interactionProject);
  await page.waitForFunction(() => {
    const track = document.querySelector(".interaction-timing");
    return parseFloat(track?.style.getPropertyValue("--interaction-progress")) >= 12;
  });
  await page.tap(".timing-target");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  qte.qte = { gesture: "timing", timeout: 0.25, timeoutNext: "left" };
  await startInteraction(interactionProject);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");

  qte.qte = { gesture: "rail", x: 50, y: 70, rail: { angle: -90, length: 46, successHold: 0.8 } };
  await startInteraction(interactionProject);
  const knob = await page.waitForSelector(".interaction-rail .interaction-knob", { visible: true });
  const railBox = await knob.boundingBox();
  const length = await page.$eval(".interaction-rail", track => track.offsetWidth);
  const railX = railBox.x + railBox.width / 2;
  const railY = railBox.y + railBox.height / 2;
  await page.touchscreen.touchStart(railX, railY);
  await page.touchscreen.touchMove(railX, railY - length * 0.5);
  await page.waitForFunction(() => parseFloat(document.querySelector(".interaction-rail")?.style.getPropertyValue("--interaction-progress")) > 40);
  await page.touchscreen.touchMove(railX, railY - length);
  await page.touchscreen.touchEnd();
  await page.waitForSelector('.interaction-rail[data-result="success"]');
  await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "qte");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  for (const gesture of ["hold", "repeat", "drag"]) {
    qte.qte = { gesture, x: 62, y: 67, size: 22, holdSeconds: 0.65, timeout: 0.45, tapCount: 2, dropX: 35, dropY: 40 };
    await startInteraction(interactionProject);
    const button = await page.waitForSelector("#qte-target", { visible: true });
    assert.equal(await button.$eval("i", ring => ring.hidden), false);
    const box = await button.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    async function verifyFrozenRing() {
      await page.waitForFunction(() => Number(document.querySelector("#qte-target i").dataset.freezeUntil) <= performance.now());
      assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "qte");
      assert.equal(await button.$eval("i", ring => ring.style.transform === ring.dataset.frozenTransform), true);
    }
    async function recordRing() {
      await button.$eval("i", ring => {
        ring.dataset.frozenTransform = ring.style.transform;
        ring.dataset.freezeUntil = performance.now() + 500;
      });
    }
    if (gesture === "repeat") {
      await page.touchscreen.tap(x, y);
      await recordRing();
      await verifyFrozenRing();
      await page.touchscreen.tap(x, y);
    } else {
      await page.touchscreen.touchStart(x, y);
      await recordRing();
      await verifyFrozenRing();
      if (gesture === "drag") {
        const drop = await (await page.$("#qte-drop")).boundingBox();
        await page.touchscreen.touchMove(drop.x + drop.width / 2, drop.y + drop.height / 2);
        await page.touchscreen.touchEnd();
      }
    }
    await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
    if (gesture === "hold") await page.touchscreen.touchEnd();
  }
  qte.qte = { gesture: "drag", size: 22, dropX: 48, dropY: 38, sources: [
    { label: "目标 A", x: 25, y: 67, next: "right" },
    { label: "目标 B", x: 53, y: 67, next: "failed" },
    { label: "目标 C", x: 79, y: 67, next: "left" },
  ] };
  await startInteraction(interactionProject);
  const targetB = await page.waitForSelector('[data-qte-index="1"]', { visible: true });
  assert.equal(await targetB.evaluate(element => getComputedStyle(element).borderTopStyle), "dashed");
  assert.equal(await page.$$eval(".qte-source i", rings => rings.filter(ring => !ring.hidden).length), 3);
  const boxB = await targetB.boundingBox();
  const drop = await page.waitForSelector("#qte-drop", { visible: true });
  assert.equal(await drop.$("i"), null);
  const boxDrop = await drop.boundingBox();
  await page.touchscreen.tap(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2);
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "qte");
  await page.touchscreen.touchStart(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2);
  await page.touchscreen.touchMove(boxDrop.x + boxDrop.width / 2, boxDrop.y + boxDrop.height / 2);
  await page.touchscreen.touchEnd();
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "failed");
  qte.qte = { gesture: "paint", timeout: 3, paint: {
    mask: "data:image/png;base64,AAAA", restricted: true, x: 20, y: 20, w: 60, h: 50, brush: 30, variation: 0, fade: 0, coverage: 15,
    opacity: 70, color: "#cb3050", animation: "none",
  } };
  await startInteraction(interactionProject);
  const paintCanvas = await page.waitForSelector(".qte-paint canvas", { visible: true });
  const paintBox = await paintCanvas.boundingBox();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("fmv.activity.demo.v1") || "[]")
    .some(entry => entry.level === "warn" && entry.detail.endsWith("unreadable")));
  await page.touchscreen.tap(paintBox.x + 2, paintBox.y + 2);
  assert.equal(await paintCanvas.evaluate((canvas) => canvas.getContext("2d").getImageData(1, 1, 1, 1).data[3]), 0);
  await page.touchscreen.touchStart(paintBox.x + paintBox.width * .29, paintBox.y + paintBox.height * .42);
  await page.touchscreen.touchMove(paintBox.x + paintBox.width * .67, paintBox.y + paintBox.height * .42);
  await page.touchscreen.touchEnd();
  await page.waitForFunction(() => Number(document.querySelector(".qte-paint-hud")?.textContent.split("%")[0]) >= 15);
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "qte");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  qte.qte = { gesture: "paint", timeout: 1, paint: { brush: 4, coverage: 90, failureCoverage: 20, timeoutNext: "left", animation: "fade", resultTime: 0.3, failureText: "颜料用完" } };
  await startInteraction(interactionProject);
  const failedPaint = await page.waitForSelector(".qte-paint canvas", { visible: true });
  await failedPaint.tap();
  await page.waitForSelector('.qte-paint-result[data-result="failure"]', { visible: true });
  assert.equal(await page.$eval(".qte-paint-result", result => result.textContent), "");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "failed");

  await startInteraction(interactionProject);
  await page.waitForSelector('.qte-paint-result[data-result="timeout"]', { visible: true });
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");
  qte.qte.timeout = 4;
  qte.qte.paint.idleTimeout = 0.35;
  qte.qte.paint.idleNext = "right";
  await startInteraction(interactionProject);
  await page.waitForSelector('.qte-paint-result[data-result="idle"]', { visible: true });
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
  await page.setViewport({ width: 1440, height: 900 });
  await openFreshEditor();
  await page.waitForSelector('[data-chapter-frame="chapter_0"]');
  await page.click('.canvas-toolbar [data-action="add-chapter"]');
  await page.$eval("#chapter-name", input => { input.value = "第二章"; });
  await page.click("#create-chapter");
  await page.$eval(".tree-node[data-node=right]", button => button.click());
  const secondChapter = await page.$eval('[data-node-chapter]', select =>
    [...select.options].find(option => option.textContent === "第二章").value);
  await page.select("[data-node-chapter]", secondChapter);
  await page.$eval('[data-chapter-name="' + secondChapter + '"]', input => {
    input.value = "第二章改名";
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction((id) => {
    const project = JSON.parse(localStorage.getItem("fmv.editor.project.v1"));
    return project.chapters.some(chapter => chapter.id === id && chapter.title === "第二章改名") &&
      project.nodes.find(node => node.id === "right").chapter === id;
  }, {}, secondChapter);
  const overlap = await page.evaluate((id) => {
    const first = document.querySelector('[data-chapter-frame="chapter"]');
    const second = document.querySelector('[data-chapter-frame="' + id + '"]');
    const previous = second.previousElementSibling;
    return [second.style.top, previous.style.top, previous.style.height, second.offsetTop, previous.offsetTop, previous.offsetHeight];
  }, secondChapter);
  assert.ok(parseFloat(overlap[0]) >= parseFloat(overlap[1]) + parseFloat(overlap[2]), JSON.stringify(overlap));
  await page.goto(new URL("?local=1&snapshot=1", base).href);
  await page.waitForSelector("#screen-menu.is-active");
  await page.click('#menu-nav [data-action="chapters"]');
  await page.click('button[data-chapter="' + secondChapter + '"]');
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");
  assert.equal(await page.evaluate(() => window.__FMV__.story.nodes.select.options[1].next), "right");

  interactionProject.meta.settings.entry = "qte";
  qte.qte = { gesture: "charge", charge: { yellow: 0.35, red: 0.75, scale: 1.2, x: 42, y: 45, shake: 12, shakeAcceleration: 1.5, shakeFrequency: 9, variant: "flat", overNext: "left",
    rewards: { pass: [{ type: "shape", anchor: "custom", x: 37, y: 44, duration: .35,
      points: [{ x: 20, y: 20 }, { x: 80, y: 30 }, { x: 60, y: 80 }] }] } } };
  for (const [percent, destination] of [[0, "failed"], [42, "right"], [75, "left"]]) {
    await startInteraction(interactionProject);
    const chargeButton = await page.waitForSelector("#qte-target", { visible: true });
    const box = await chargeButton.boundingBox();
    await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForFunction(value => Number(document.querySelector(".qte-charge-meter")?.getAttribute("aria-valuenow")) >= value, {}, percent);
    assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "qte");
    assert.equal(await page.$eval(".qte-charge-meter", element => element.style.left), "42%");
    if (percent > 0) {
      assert.ok(await page.$eval(".qte-charge-meter", meter =>
        Math.hypot(...["x", "y"].map(axis => parseFloat(meter.style.getPropertyValue("--charge-shake-" + axis)))) > .1));
    }
    await page.touchscreen.touchEnd();
    if (percent === 42) {
      const shape = await page.waitForSelector(".interaction-reward .reward-shape");
      assert.equal(await shape.evaluate(element => element.style.clipPath), "polygon(20% 20%, 80% 30%, 60% 80%)");
      assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "qte");
    }
    await page.waitForFunction(id => window.__FMV__.engine()?.state.nodeId === id, {}, destination);
  }

  const spliceProject = structuredClone(interactionProject);
  spliceProject.meta.settings.entry = "start";
  const spliceScene = spliceProject.nodes.find(node => node.id === "start");
  const spliceQte = spliceProject.nodes.find(node => node.id === "qte");
  spliceQte.qte = { gesture: "charge", hostSceneId: "start", at: .2, charge: { cutOnSuccess: true } };
  spliceQte.trueNext = "right";
  spliceScene.next = "left";
  await startInteraction(spliceProject);
  await page.waitForSelector("#qte-target.charge-target:not([hidden])", { visible: true });
  assert.equal(await page.evaluate(() => window.__FMV__.engine().state.nodeId), "start");
  const cutAt = await page.evaluate(() => {
    const engine = window.__FMV__.engine();
    const at = engine.localTime();
    engine.resolveQte(true);
    if (engine.state.nodeId !== "right") throw new Error("Successful QTE replayed the host tail");
    return at;
  });
  assert.ok(cutAt < 1);

  qte.qte = { gesture: "charge", charge: { background: { enabled: true, tail: .5, speed: .5, loop: true, period: .4 } } };
  await startInteraction(interactionProject);
  await page.waitForSelector("#qte-target.charge-target:not([hidden])");
  await page.evaluate(video => {
    const { story, engine } = window.__FMV__;
    Object.assign(story.nodes.start, { video, duration: .95, next: "qte" });
    engine().playNode("qte");
  }, "data:video/webm;base64," + verticalClip.toString("base64"));
  assert.equal(await page.$(".choice-backdrop"), null);
  assert.equal(await page.evaluate(() => window.__FMV__.story.nodes.qte.qte.charge.background.enabled), true);
  assert.equal(await page.$eval(".game-bottom", menu => getComputedStyle(menu).display), "none");

  const choiceHandoff = structuredClone(project);
  choiceHandoff.meta.settings.entry = "select";
  await startInteraction(choiceHandoff);
  await page.evaluate((src) => {
    const { story, engine } = window.__FMV__;
    Object.assign(story.nodes.start, { video: src, duration: .95 });
    Object.assign(story.nodes.right, { video: src, duration: .95 });
    engine().playNode("select");
  }, "data:video/webm;base64," + verticalClip.toString("base64"));
  await page.waitForFunction(() => document.querySelector(".choice-backdrop")?.readyState >= 2);
  assert.ok(await page.evaluate(() => {
    const backdrop = document.querySelector(".choice-backdrop");
    const reference = document.createElement("canvas");
    reference.width = backdrop.videoWidth;
    reference.height = backdrop.videoHeight;
    reference.getContext("2d").drawImage(backdrop, 0, 0);
    const handoff = window.__FMV__.engine().choose(1);
    const hold = document.querySelector(".stage-frame-hold");
    const vignette = document.querySelector(".stage-vignette");
    return handoff && hold && hold.width === reference.width &&
      Number(getComputedStyle(vignette).zIndex) > Number(getComputedStyle(hold).zIndex) &&
      Boolean(hold.compareDocumentPosition(vignette) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      hold.getContext("2d").getImageData(2, 2, 1, 1).data.every((value, index) =>
        value === reference.getContext("2d").getImageData(2, 2, 1, 1).data[index]);
  }));
  await page.waitForSelector(".stage-frame-hold", { hidden: true });

  for (const [success, outcome, destination] of [[false, "", "left"], [true, "", "right"], [false, "overcharge", "failed"]]) {
    await startInteraction(interactionProject);
    await page.evaluate(async (src) => {
      const { story, engine } = window.__FMV__;
      Object.assign(story.nodes.start, { video: src, start: 0, duration: .85, interactions: [{ id: "qte", at: .24 }] });
      Object.assign(story.nodes.qte, { successNext: "right", failureNext: "left", qte: {
        gesture: "charge", charge: { overNext: "failed" },
      } });
      await engine().playNode("start");
      engine().finishNode();
    }, "data:video/webm;base64," + verticalClip.toString("base64"));
    await page.waitForSelector("#qte-target.charge-target:not([hidden])", { visible: true });
    const resumed = await page.evaluate((success, outcome) => {
      const engine = window.__FMV__.engine();
      const time = engine.video.currentTime;
      const seeking = engine.video.seeking;
      engine.resolveQte(success, undefined, outcome || undefined);
      return { time, seeking, id: engine.state.nodeId };
    }, success, outcome);
    assert.equal(resumed.id, "start");
    assert.equal(resumed.seeking, false);
    assert.ok(Math.abs(resumed.time - .24) < .025);
    await page.waitForFunction(() => {
      const engine = window.__FMV__.engine();
      return engine.state.nodeId === "start" && engine.video.currentTime > .36;
    });
    await page.waitForFunction(id => window.__FMV__.engine().state.nodeId === id, {}, destination);
  }



  assert.deepEqual(errors, []);
  console.log("✓ 限时选项优先选择较早收束的分支或指定选项，手机手势与 QTE 超时分别触发成功与失败分支");
} finally {
  try { await browser?.close(); } finally { server?.kill(); }
}
