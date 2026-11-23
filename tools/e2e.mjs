#!/usr/bin/env node
/**
 * End-to-end acceptance test with the installed Chrome.
 * Requires the game server to be running on 127.0.0.1:5173.
 *
 *   node tools/e2e.mjs
 *
 * It drives the real UI: menu, video playback, subtitles, choices, flags,
 * save/load, ending unlock, gallery, settings and chapter select.
 */
import puppeteer from "puppeteer-core";
import { mkdirSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SHOTS = join(ROOT, "screenshots");
const URL = process.env.FMV_URL || "http://127.0.0.1:5173/";
const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

mkdirSync(SHOTS, { recursive: true });
if (!existsSync(CHROME)) {
  console.error("找不到 Chrome:", CHROME);
  process.exit(1);
}

const errors = [];
let step = 0;

function ok(label) {
  step += 1;
  console.log("  " + String(step).padStart(2, "0") + " ✓ " + label);
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function shot(page, name, fullPage) {
  await page.screenshot({ path: join(SHOTS, name + ".png"), fullPage: Boolean(fullPage) });
}

async function waitVideo(page) {
  await page.waitForFunction(
    () => {
      const v = document.querySelector("#video");
      return v && v.readyState >= 2;
    },
    { timeout: 20000 }
  );
}

async function seek(page, t) {
  await page.evaluate((time) => {
    const v = document.querySelector("#video");
    if (v) v.currentTime = time;
  }, t);
}

async function nodeId(page) {
  return page.evaluate(() => window.__FMV__.engine().state.nodeId);
}

async function flags(page) {
  return page.evaluate(() => window.__FMV__.engine().state.flags);
}

async function waitChoice(page) {
  await page.waitForFunction(
    () => {
      const el = document.querySelector("#choice-layer");
      return el && !el.hidden;
    },
    { timeout: 15000 }
  );
  await wait(600);
}

async function choose(page, index) {
  await page.evaluate((i) => {
    const btn = document.querySelectorAll("#choice-list .choice-card")[i];
    if (btn) btn.click();
  }, index);
}

let serverProc = null;

async function serverUp() {
  try {
    const res = await fetch(URL, { method: "HEAD" });
    return res.ok;
  } catch (_) {
    return false;
  }
}

async function ensureServer() {
  if (await serverUp()) return;
  console.log("本地服务器未启动，正在自动启动…");
  serverProc = spawn(process.execPath, [join(ROOT, "tools", "serve.mjs"), "--port", "5173"], {
    stdio: "ignore",
  });
  for (let i = 0; i < 40; i++) {
    await wait(200);
    if (await serverUp()) return;
  }
  throw new Error("无法启动本地服务器（端口 5173）");
}

process.on("exit", () => {
  if (serverProc) {
    try { serverProc.kill(); } catch (_) {}
  }
});

async function main() {
  await ensureServer();
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    defaultViewport: { width: 1440, height: 900 },
    args: [
      "--no-sandbox",
      "--disable-gpu",
      "--disable-breakpad",
      "--disable-crash-reporter",
      "--autoplay-policy=no-user-gesture-required",
      "--hide-scrollbars",
      "--mute-audio",
    ],
  });

  const page = await browser.newPage();
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push("console: " + msg.text());
  });
  page.on("pageerror", (err) => errors.push("pageerror: " + err.message));
  page.on("requestfailed", (req) => {
    if (req.url().includes("/assets/")) errors.push("requestfailed: " + req.url());
  });
  page.on("response", (res) => {
    if (res.status() >= 400) errors.push("http " + res.status() + ": " + res.url());
  });

  console.log("\nFMV E2E · " + URL + "\n");

  await page.goto(URL, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.querySelector("#boot"), { timeout: 20000 });
  await page.waitForSelector("#screen-menu.is-active");
  ok("主菜单加载，启动画面已退出");

  const menuTitle = await page.$eval(".title-cn", (e) => e.textContent.trim());
  assert(menuTitle === "雾港来信", "标题不正确: " + menuTitle);
  await wait(600);
  await shot(page, "01-menu");
  ok("主菜单标题与背景渲染正常");

  await page.click('#menu-nav [data-action="new"]');
  await page.waitForSelector("#screen-game.is-active");
  await waitVideo(page);
  await page.waitForFunction(
    () => {
      const v = document.querySelector("#video");
      return v && v.currentTime > 0.25;
    },
    { timeout: 15000 }
  );
  assert((await nodeId(page)) === "n_open", "新游戏应从 n_open 开始");
  ok("新游戏进入 n_open，视频开始播放");

  await wait(1000);
  const subText = await page.$eval("#sub-text", (e) => e.textContent.trim());
  assert(subText.length > 0, "字幕没有显示");
  const who = await page.$eval("#sub-who", (e) => e.textContent.trim());
  assert(who === "", "首句应为旁白");
  await shot(page, "02-game");
  ok("时间轴字幕显示：" + subText.slice(0, 18));

  const lineBefore = await page.evaluate(() => window.__FMV__.engine().lineIndex);
  await page.mouse.click(720, 460);
  await wait(120);
  await page.mouse.click(720, 460);
  await wait(400);
  const lineAfter = await page.evaluate(() => window.__FMV__.engine().lineIndex);
  assert(lineAfter > lineBefore, "点击画面没有推进对白 (" + lineBefore + " → " + lineAfter + ")");
  ok("点击画面推进对白（打字补全 + 下一句）");

  await page.evaluate(() => window.__FMV__.jump("n_letter"));
  await waitVideo(page);
  await seek(page, 6.4);
  await waitChoice(page);
  const optionCount = await page.$$eval("#choice-list .choice-card", (els) => els.length);
  assert(optionCount === 2, "n_letter 应有 2 个选项");
  await shot(page, "03-choice");
  ok("选项层在 choiceAt 自动弹出（2 个选项）");

  await choose(page, 0);
  await wait(700);
  assert((await nodeId(page)) === "n_read", "选择「拆开信封」后应进入 n_read");
  assert((await flags(page)).trust === 1, "trust 应为 1");
  ok("分支生效：拆开信封 → n_read，trust +1");

  await page.evaluate(() => window.__FMV__.jump("n_read"));
  await waitVideo(page);
  await seek(page, 6.85);
  await waitChoice(page);
  await choose(page, 0);
  await wait(700);
  assert((await nodeId(page)) === "n_lighthouse", "应进入 n_lighthouse");
  assert((await flags(page)).trust === 2, "trust 应为 2");
  ok("第二次选择：去灯塔 → n_lighthouse，trust 累计为 2");

  // locked option: no trust yet
  await page.evaluate(() => {
    const e = window.__FMV__.engine();
    e.state.flags = { trust: 0, doubt: 0 };
    e.playNode("n_pier");
  });
  await waitVideo(page);
  await seek(page, 4.7);
  await waitChoice(page);
  const lockedFirst = await page.$eval("#choice-list .choice-card", (el) => el.classList.contains("is-locked"));
  assert(lockedFirst, "trust=0 时「跟他上船」应锁定");
  await choose(page, 0);
  await wait(400);
  assert((await nodeId(page)) === "n_pier", "点击锁定选项不应推进剧情");
  await shot(page, "03b-locked");
  ok("条件不足时选项锁定，点击不推进");

  // unlock with trust=2 and choose
  await page.evaluate(() => {
    const e = window.__FMV__.engine();
    e.state.flags = { trust: 2, doubt: 0 };
    e.playNode("n_pier");
  });
  await waitVideo(page);
  await seek(page, 4.7);
  await waitChoice(page);
  const locked = await page.$eval("#choice-list .choice-card", (el) => el.classList.contains("is-locked"));
  assert(!locked, "trust=2 时「跟他上船」不应锁定");
  await choose(page, 0);
  await wait(800);
  assert((await nodeId(page)) === "n_boat", "上船后应进入 n_boat");
  ok("条件选项解锁：trust ≥ 2 → 跟他上船 → n_boat");

  // save to slot 1
  await page.click('.toolbar [data-action="save"]');
  await page.waitForSelector("#slot-grid");
  await wait(600);
  await shot(page, "04-save");
  await page.click('#slot-grid [data-slot="1"]');
  await wait(500);
  const saved = await page.evaluate(() => Boolean(window.__FMV__.storage.loadSlot(1)));
  assert(saved, "存档 1 没有写入");
  ok("手动存档写入槽位 1");
  await page.keyboard.press("Escape");
  await wait(300);

  // reload and continue
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !document.querySelector("#boot"), { timeout: 20000 });
  await page.waitForSelector("#screen-menu.is-active");
  const continueDisabled = await page.$eval("#btn-continue", (el) => el.disabled);
  assert(!continueDisabled, "刷新后「继续游戏」应可用");
  await page.click("#btn-continue");
  await page.waitForSelector("#screen-game.is-active");
  await waitVideo(page);
  await wait(600);
  assert((await nodeId(page)) === "n_boat", "继续游戏应回到 n_boat，实际 " + (await nodeId(page)));
  ok("刷新页面后「继续游戏」恢复到 n_boat");

  // chapter select from pause
  await page.keyboard.press("Escape");
  await page.waitForSelector(".modal-backdrop");
  const pauseVisible = await page.$eval(".pause-actions", (el) => Boolean(el));
  assert(pauseVisible, "暂停菜单没有出现");
  await page.keyboard.press("Escape");
  await wait(300);
  ok("Esc 打开 / 关闭暂停菜单");

  // load slot 1 from menu
  await page.keyboard.press("Escape");
  await page.waitForSelector(".pause-actions");
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll("[data-pause]")).find((b) => b.dataset.pause === "title");
    if (btn) btn.click();
  });
  await page.waitForSelector('[data-confirm="ok"]');
  await page.click('[data-confirm="ok"]');
  await page.waitForSelector("#screen-menu.is-active");
  ok("通过暂停菜单回到标题");

  await page.click('#menu-nav [data-action="load"]');
  await page.waitForSelector("#slot-grid");
  await page.click('#slot-grid [data-slot="1"]');
  await page.waitForSelector("#screen-game.is-active");
  await waitVideo(page);
  await wait(500);
  assert((await nodeId(page)) === "n_boat", "读取槽位 1 应回到 n_boat");
  ok("读取手动存档 1 成功");

  // final choice → ending
  await page.evaluate(() => window.__FMV__.jump("n_final"));
  await waitVideo(page);
  await seek(page, 6.9);
  await waitChoice(page);
  await choose(page, 0);
  await page.waitForFunction(
    () => {
      const el = document.querySelector("#ending-root");
      return el && !el.hidden;
    },
    { timeout: 15000 }
  );
  await wait(800);
  const endingTitle = await page.$eval(".ending-card h2", (e) => e.textContent.trim());
  assert(endingTitle === "潮汐尽头", "结局标题错误: " + endingTitle);
  const endingMeta = await page.evaluate(() => window.__FMV__.storage.getMeta().endings);
  assert(endingMeta.e1, "结局 e1 未解锁");
  await wait(500);
  await shot(page, "05-ending");
  ok("抵达 TRUE END「潮汐尽头」并解锁");

  // gallery from ending
  await page.evaluate(() => {
    const btn = document.querySelector('[data-ending-action="gallery"]');
    if (btn) btn.click();
  });
  await page.waitForSelector(".ending-grid");
  await wait(600);
  const unlockedEndings = await page.$$eval(".ending-item:not(.is-locked)", (els) => els.length);
  assert(unlockedEndings >= 1, "图鉴里没有已解锁结局");
  await shot(page, "06-gallery");
  await page.click('.tab[data-tab="videos"]');
  await page.waitForSelector(".gallery-card");
  await wait(500);
  const unlockedVideos = await page.$$eval(".gallery-card:not(.is-locked)", (els) => els.length);
  assert(unlockedVideos >= 1, "影像页没有已解锁条目");
  await shot(page, "06b-gallery-videos");
  await page.keyboard.press("Escape");
  await wait(250);
  ok("回忆图鉴显示已解锁结局与影像");

  // back to title, settings
  await page.evaluate(() => {
    const btn = document.querySelector('[data-ending-action="title"]');
    if (btn) btn.click();
  });
  await page.waitForSelector("#screen-menu.is-active");
  await page.click('#menu-nav [data-action="settings"]');
  await page.waitForSelector(".settings-grid");
  await wait(600);
  await shot(page, "07-settings");
  await page.evaluate(() => {
    const input = document.querySelector('[data-setting="master"]');
    input.value = "55";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await wait(300);
  const master = await page.evaluate(() => window.__FMV__.settings().master);
  assert(Math.abs(master - 0.55) < 0.001, "音量设置未保存: " + master);
  await page.keyboard.press("Escape");
  await wait(250);
  ok("设置即时生效并持久化（主音量 55%）");

  // chapter select
  await page.click('#menu-nav [data-action="chapters"]');
  await page.waitForSelector(".chapter-list");
  await wait(600);
  const chapterCount = await page.$$eval(".chapter-row", (els) => els.length);
  assert(chapterCount === 3, "章节数量应为 3");
  await shot(page, "08-chapters");
  await page.evaluate(() => document.querySelector('[data-chapter="ch2"]').click());
  await page.waitForSelector("#screen-game.is-active");
  await waitVideo(page);
  await wait(400);
  assert((await nodeId(page)) === "n_lighthouse", "章节选择应载入第二章章首");
  ok("章节选择载入第二章章首");

  // mobile layout (separate context so it cannot race the main page's autosave)
  const mobileContext = browser.createBrowserContext
    ? await browser.createBrowserContext()
    : await browser.createIncognitoBrowserContext();
  const mobile = await mobileContext.newPage();
  await mobile.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await mobile.goto(URL, { waitUntil: "domcontentloaded" });
  await mobile.waitForFunction(() => !document.querySelector("#boot"), { timeout: 20000 });
  await mobile.waitForSelector("#screen-menu.is-active");
  await wait(700);
  await shot(mobile, "09-mobile-menu");
  await mobile.click('#menu-nav [data-action="new"]');
  await mobile.waitForSelector("#screen-game.is-active");
  await waitVideo(mobile);
  await wait(1200);
  await shot(mobile, "10-mobile-game");
  ok("移动端 390×844 布局可运行");
  await mobileContext.close();

  // ---------------------------------------------------------- extra features
  const context = browser.createBrowserContext
    ? await browser.createBrowserContext()
    : await browser.createIncognitoBrowserContext();
  const extra = await context.newPage();
  await extra.setViewport({ width: 1440, height: 900 });
  await extra.goto(URL, { waitUntil: "domcontentloaded" });
  await extra.evaluate(() => localStorage.clear());
  await extra.reload({ waitUntil: "domcontentloaded" });
  await extra.waitForFunction(() => !document.querySelector("#boot"), { timeout: 20000 });
  await extra.waitForSelector("#screen-menu.is-active");
  await extra.click('#menu-nav [data-action="new"]');
  await extra.waitForSelector("#screen-game.is-active");
  await waitVideo(extra);
  await wait(1200);

  await extra.click("#btn-auto");
  assert(await extra.evaluate(() => window.__FMV__.engine().auto), "自动播放没有开启");
  await extra.click("#btn-auto");
  ok("自动播放开关生效");

  await extra.keyboard.press("b");
  await extra.waitForSelector(".backlog-list");
  const logRows = await extra.$$eval(".log-row", (els) => els.length);
  assert(logRows > 0, "回想列表为空");
  await extra.keyboard.press("Escape");
  await wait(300);
  ok("回想列表记录对白（" + logRows + " 条）");

  await extra.click("#btn-skip");
  await extra.waitForFunction(() => window.__FMV__.engine().state.nodeId === "n_letter", {
    timeout: 15000,
  });
  await wait(500);
  assert(!(await extra.evaluate(() => window.__FMV__.engine().skip)), "跳过未读节点时应自动停止");
  ok("跳过在未读节点前自动停止");

  // missing video -> fallback clock
  await extra.setRequestInterception(true);
  extra.on("request", (req) => {
    if (req.url().includes("05_lighthouse.mp4")) req.abort();
    else req.continue();
  });
  await extra.evaluate(() => window.__FMV__.jump("n_lighthouse"));
  await extra.waitForFunction(
    () => {
      const el = document.querySelector("#stage-fallback");
      return el && !el.hidden;
    },
    { timeout: 15000 }
  );
  assert(
    (await extra.evaluate(() => window.__FMV__.engine().mode)) === "fallback",
    "视频加载失败后没有进入占位模式"
  );
  await wait(1200);
  assert(!(await extra.$eval("#subtitle", (el) => el.hidden)), "占位模式下字幕没有出现");
  await shot(extra, "11-fallback");
  ok("视频缺失自动切占位时间轴，剧情继续");

  // timed choice -> police ending
  await extra.evaluate(() => {
    const story = window.__FMV__.story;
    story.nodes.n_pier.timeout = 2;
    story.nodes.n_end_police.duration = 1;
    story.nodes.n_end_police.lines = [];
    const e = window.__FMV__.engine();
    e.state.flags = { trust: 0 };
    e.playNode("n_pier");
  });
  await waitVideo(extra);
  await seek(extra, 4.7);
  await waitChoice(extra);
  await extra.waitForFunction(
    () => {
      const el = document.querySelector("#ending-root");
      return el && !el.hidden;
    },
    { timeout: 15000 }
  );
  const timedEnding = await extra.evaluate(() => window.__FMV__.storage.getMeta().endings.e2);
  assert(timedEnding, "超时选择没有进入 BAD END / 解锁 e2");
  await wait(1200);
  await shot(extra, "12-timeout-ending");
  ok("限时选项超时 → 无人签收 BAD END");
  await context.close();

  if (errors.length) {
    console.log("\n控制台错误 / 资源失败:");
    errors.forEach((e) => console.log("  - " + e));
    throw new Error("页面运行期间出现 " + errors.length + " 个错误");
  }

  await browser.close();
  if (serverProc) {
    try { serverProc.kill(); } catch (_) {}
    serverProc = null;
  }
  console.log("\n✓ 全部通过。截图已保存到 screenshots/\n");
  process.exit(0);
}

main().catch(async (err) => {
  console.error("\n✖ 测试失败:", err.message);
  console.error(err.stack);
  process.exit(1);
});
