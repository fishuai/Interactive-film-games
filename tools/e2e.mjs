#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
    { id: "right", type: "scene", code: "C", chapter: "chapter", in: 0, out: 2, moneyDelta: 900 },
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
  await page.$eval('#quick-build [name="media"]', async (input) => {
    const canvas = document.createElement("canvas");
    canvas.width = 80;
    canvas.height = 160;
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(20);
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    const chunks = [];
    const stopped = new Promise(resolve => recorder.onstop = resolve);
    recorder.ondataavailable = event => chunks.push(event.data);
    recorder.start();
    for (let i = 0; i < 5; i++) {
      context.fillStyle = i % 2 ? "#808080" : "#111111";
      context.fillRect(0, 0, 80, 160);
      await new Promise(resolve => setTimeout(resolve, 65));
    }
    recorder.stop();
    await stopped;
    stream.getTracks().forEach(track => track.stop());
    const data = new DataTransfer();
    data.items.add(new File(chunks, "quick-upload.webm", { type: "video/webm" }));
    input.files = data.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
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
  await page.select('[data-qte="gesture"]', "right");
  await page.select('[data-field="trueNext"]', "right");
  await page.select('[data-field="falseNext"]', "left");
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem("fmv.editor.project.v1")).nodes.some(node =>
      node.type === "qte" && node.qte?.gesture === "right" && node.trueNext === "right" && node.falseNext === "left"));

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
  assert.equal(await page.$eval('[data-qte="gesture"]', input => input.value), "right");
  for (const [key, expected] of Object.entries({ x: "52.5", y: "71", size: "28", timeout: "4" })) {
    assert.equal(await page.$eval('[data-qte="' + key + '"]', input => input.value), expected);
  }
  assert.equal(await page.$eval('[data-qte="failOnMiss"]', input => input.checked), true);
  assert.equal(await page.$eval('[data-field="trueNext"]', input => input.value), "right");
  assert.equal(await page.$eval('[data-field="falseNext"]', input => input.value), "left");

  await page.$eval(".tree-node[data-node=select]", button => button.click());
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

  const interactionProject = structuredClone(project);
  interactionProject.meta.settings.entry = "select";
  const choice = interactionProject.nodes.find(node => node.id === "select").choice;
  choice.options[0].id = "long";
  choice.options[1].id = "short";
  choice.timerEnabled = true;
  choice.timeout = 0.4;
  interactionProject.nodes.find(node => node.id === "left").next = "qte";
  const qte = {
    id: "qte", type: "qte", qte: { gesture: "right", x: 58, y: 65, size: 22 },
    trueNext: "right", falseNext: "failed",
  };
  interactionProject.nodes.push(qte, { id: "failed", type: "scene" });
  assert.deepEqual(Logic.validateStory(DemoBuild.buildStory(interactionProject)).errors, []);

  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  async function startInteraction(snapshot) {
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
  await page.waitForSelector("#qte-target", { visible: true });
  await page.evaluate(() => window.__FMV__.engine().resolveQte(true));
  await page.waitForSelector("#deadend-root", { visible: true });

  choice.defaultOptionId = "long";
  choice.timeout = 0;
  await startInteraction(interactionProject);
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "left");
  await page.evaluate(() => window.__FMV__.engine().finishNode());
  await page.waitForSelector("#qte-target", { visible: true });
  assert.equal(await page.$eval("#qte-target span", label => label.textContent), "");
  const target = await page.$("#qte-target");
  const box = await target.boundingBox();
  await page.touchscreen.touchStart(box.x + box.width / 2, box.y + box.height / 2);
  await page.touchscreen.touchMove(box.x + box.width / 2 + 50, box.y + box.height / 2);
  await page.touchscreen.touchEnd();
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "right");

  await page.setViewport({ width: 1440, height: 900 });
  await openFreshEditor();
  await page.waitForSelector('[data-act="affection-characters"]');
  await page.click('[data-act="affection-characters"]');
  await page.type('#affection-characters [name="label"]', "测试角色");
  await page.click("#affection-characters button");
  await page.click(".modal-close");
  await page.click('[data-act="add-affection"]');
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
  const affectionProject = structuredClone(project);
  affectionProject.fields.push({ id: "aff_test", label: "测试角色", type: "number", default: 2 });
  affectionProject.nodes[0].affectionEvents = [
    { id: "heart", field: "aff_test", delta: 3, at: 0.15, x: 55, y: 40, size: 20 },
  ];
  affectionProject.nodes[1].choice.options[0].condition = { rules: [{ field: "aff_test", op: ">=", value: 5 }] };
  affectionProject.nodes[1].choice.options[1].condition = { rules: [{ field: "money", op: ">=", value: 100 }] };
  await startInteraction(affectionProject);
  await page.waitForSelector(".affection-heart", { visible: true });
  assert.equal(await page.$eval(".affection-heart", heart => heart.textContent), "♥测试角色");
  const savedAffection = await page.evaluate(() => window.__FMV__.engine().snapshot());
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
  await page.waitForSelector("#qte-target", { visible: true });
  assert.equal(await page.$eval("#qte-target span", label => label.textContent), "向右闪避");
  await page.waitForFunction(() => window.__FMV__.engine()?.state.nodeId === "failed");
  assert.deepEqual(errors, []);
  console.log("✓ 限时选项优先选择较早收束的分支或指定选项，手机手势与 QTE 超时分别触发成功与失败分支");
} finally {
  try { await browser?.close(); } finally { server?.kill(); }
}
