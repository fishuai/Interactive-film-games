/**
 * 把编辑器工程转换成 Demo 运行时的 FMV_STORY。
 *
 * 浏览器：<script src="js/demo-build.js"></script> -> window.FMVDemoBuild
 * Node：require("../js/demo-build.js")
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FMVDemoBuild = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function extOf(asset) {
    const name = (asset && (asset.fileName || asset.file || "")) || "";
    const clean = String(name).split("?")[0].split("#")[0];
    const ext = (clean.split(".").pop() || "").toLowerCase();
    if (["mp4", "webm", "mov", "m4v", "ogv", "ogg"].includes(ext)) return ext;
    const mime = String((asset && asset.mime) || "").toLowerCase();
    if (mime.includes("webm")) return "webm";
    if (mime.includes("quicktime")) return "mov";
    if (mime.includes("ogg")) return "ogv";
    return "mp4";
  }

  function mediaPath(asset) {
    return "assets/videos/" + asset.id + "." + extOf(asset);
  }

  function parseExpr(expr) {
    if (!expr) return null;
    const text = String(expr)
      .trim()
      .replace(/≥/g, ">=")
      .replace(/≤/g, "<=")
      .replace(/＝/g, "==");
    const m = /^([A-Za-z_][\w]*)\s*(>=|<=|==|!=|>|<)\s*(-?\d+(?:\.\d+)?)$/.exec(text);
    if (!m) return null;
    const flag = m[1];
    const op = m[2];
    const value = Number(m[3]);
    const cond = {};
    if (op === ">=") cond[flag] = { gte: value };
    else if (op === "<=") cond[flag] = { lte: value };
    else if (op === ">") cond[flag] = { gt: value };
    else if (op === "<") cond[flag] = { lt: value };
    else if (op === "==") cond[flag] = value;
    else if (op === "!=") cond[flag] = { ne: value };
    return cond;
  }

  function conditionFrom(require) {
    if (!require) return null;
    return parseExpr(require.expr) || parseExpr(require.label);
  }

  function conditionToRuntime(condition) {
    if (!condition) return null;
    const rules = condition.rules || [];
    if (!rules.length) return conditionFrom(condition);
    const parts = rules
      .filter((rule) => rule && rule.field)
      .map((rule) => {
        if (rule.field === "affection") return false;
        const op = rule.op || "==";
        const raw = rule.value;
        const value = raw === "true" ? true : raw === "false" ? false : raw !== "" && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
        if (op === "==") return { [rule.field]: value };
        if (op === "!=") return { [rule.field]: { ne: value } };
        if (op === ">") return { [rule.field]: { gt: value } };
        if (op === ">=") return { [rule.field]: { gte: value } };
        if (op === "<") return { [rule.field]: { lt: value } };
        if (op === "<=") return { [rule.field]: { lte: value } };
        if (op === "contains") return { [rule.field]: { contains: value } };
        return { [rule.field]: value };
      });
    if (!parts.length) return null;
    return condition.mode === "any" ? { any: parts } : { all: parts };
  }

  function buildStory(project) {
    const p = project || {};
    const meta = p.meta || {};
    const settings = meta.settings || {};
    const chapters = Array.isArray(p.chapters) ? p.chapters : [];
    const sourceNodes = Array.isArray(p.nodes) ? p.nodes : [];
    const assets = Object.create(null);
    (p.assets || []).forEach((asset) => {
      assets[asset.id] = asset;
    });

    const endings = (p.endings || []).map((ending) => ({
      id: ending.id,
      title: ending.title || ending.id,
      rank: ending.rank || "END",
      desc: ending.desc || "",
      image: ending.image || "",
    }));

    function ensureEnding(node) {
      const id = node.ending || "e_" + node.id;
      if (!endings.some((ending) => ending.id === id)) {
        endings.push({
          id,
          title: node.title && node.title !== "新结局" ? node.title : "结局",
          rank: "END",
          desc: node.note || "",
        });
      }
      return id;
    }

    const chapterMap = Object.create(null);
    chapters.forEach((chapter) => {
      chapterMap[chapter.id] = chapter;
    });

    const scenesById = new Map(sourceNodes.filter((node) => node.type === "scene").map((node) => [node.id, node]));
    const qtesByScene = new Map();
    for (const qte of sourceNodes.filter((node) => node.type === "qte")) {
      const scene = qte.qte?.hostSceneId ? scenesById.get(qte.qte.hostSceneId) :
        [...scenesById.values()].find((candidate) => candidate.next === qte.id);
      if (!scene) continue;
      if (!qtesByScene.has(scene.id)) qtesByScene.set(scene.id, []);
      qtesByScene.get(scene.id).push(qte);
    }

    const firstNodeByChapter = Object.create(null);
    sourceNodes.forEach((node) => {
      const id = node.chapter || (chapters[0] && chapters[0].id) || "ch1";
      if (!firstNodeByChapter[id]) firstNodeByChapter[id] = node.id;
    });

    const start =
      (settings.entry && sourceNodes.some((node) => node.id === settings.entry) && settings.entry) ||
      (sourceNodes[0] && sourceNodes[0].id) ||
      "";

    const storyChapters = [];

    const nodes = Object.create(null);
    sourceNodes.forEach((node) => {
      if (node.type === "if") {
        const routes = [];
        if (node.trueNext) routes.push({ if: conditionToRuntime(node.condition), to: node.trueNext });
        if (node.falseNext) routes.push({ to: node.falseNext });
        nodes[node.id] = {
          type: "branch",
          chapter: "",
          next: routes,
        };
        return;
      }
      if (node.type === "switch") {
        const routes = (node.cases || [])
          .filter((item) => item.next)
          .map((item) => ({ if: conditionToRuntime(item.condition), to: item.next }));
        if (node.defaultNext) routes.push({ to: node.defaultNext });
        nodes[node.id] = {
          type: "branch",
          chapter: "",
          next: routes,
        };
        return;
      }

      if (node.type === "branch_end") {
        nodes[node.id] = {
          type: "branch_end",
          chapter: "",
          sceneTitle: node.code || node.title || "分支结局",
          returnTo: node.returnTo || null,
        };
        return;
      }

      if (node.type === "qte") {
        nodes[node.id] = {
          type: "qte",
          chapter: "",
          sceneTitle: node.code || node.title || "QTE",
          qte: { gesture: "tap", x: 65, y: 68, size: 22, timeout: 0, ...node.qte },
          successNext: node.trueNext || null,
          failureNext: node.falseNext || null,
        };
        return;
      }

      const asset = node.type === "choice" ? null : node.clipId ? assets[node.clipId] : null;
      const startTime = Number(node.in) || 0;
      let duration = Number(node.out) || startTime + 8;
      if (node.type === "scene" && asset && startTime === 0 && Math.abs(duration - 8) < 0.02 && Number(asset.duration) > 8) {
        duration = Number(asset.duration);
      }
      if (duration <= startTime) duration = startTime + 8;
      if (!asset) duration = 2.5;
      const contentTitle =
        node.code
          ? node.code
          : node.title && node.title !== "新场景" && node.title !== "新选择"
          ? node.title
          : asset
          ? String(asset.name || asset.id).slice(0, 28)
          : node.type === "choice" && node.choice && node.choice.prompt
          ? node.choice.prompt
          : node.id;
      const sceneQtes = qtesByScene.get(node.id) || [];
      const durationLocal = asset ? Math.max(0.4, duration - startTime) : 2.5;
      const interactions = sceneQtes.map((qte) => ({
        id: qte.id, at: Math.max(0, Math.min(durationLocal, Number(qte.qte?.at ?? durationLocal) || 0)),
      })).sort((a, b) => a.at - b.at);
      const condition = conditionToRuntime(node.nextCondition);
      const next = node.next && !sceneQtes.some((qte) => qte.id === node.next)
        ? condition
          ? { to: node.next, if: condition }
          : node.next
        : null;

      const out = {
        type: node.type === "ending" ? "ending" : node.type === "choice" ? "choice" : "scene",
        chapter: "",
        sceneTitle: contentTitle,
        video: asset ? mediaPath(asset) : "",
        poster: asset && asset.poster && String(asset.poster).indexOf("data:") === 0 ? asset.poster : "",
        width: asset ? Number(asset.width) || 0 : 0,
        height: asset ? Number(asset.height) || 0 : 0,
        portrait: Boolean(asset && Number(asset.height) > 0 && Number(asset.height) > Number(asset.width)),
        duration: asset ? duration : 2.5,
        start: asset ? startTime : 0,
        next,
        ...(interactions.length ? { interactions } : {}),
        ...(node.type === "scene" && node.journalEvents?.length ? { journalEvents: node.journalEvents.filter((item) => item.title?.trim()) } : {}),
        ...(node.type === "scene" && node.affectionEvents?.length ? { affectionEvents: node.affectionEvents.filter((event) =>
          event.field?.startsWith("aff_") && (p.fields || []).some((field) => field.id === event.field)).map((event) => ({
          ...event, characterName: p.fields.find((field) => field.id === event.field).label || "",
        })) } : {}),
        ...(node.type === "scene" && Number(node.moneyDelta) ? { moneyDelta: Math.trunc(Number(node.moneyDelta)) } : {}),
      };

      if (out.type === "choice") {
        const choice = node.choice || {};
        out.choiceAt = Math.min(2.2, Math.max(0.8, out.duration * 0.18));
        out.prompt = choice.prompt && choice.prompt !== "选择……" ? choice.prompt : "选择";
        out.options = (choice.options || []).map((option) => {
          const item = { id: option.id, text: option.text || "选项", next: option.target || null, hint: option.hint || "" };
          if (option.position) item.position = option.position;
          const require = conditionToRuntime(option.condition || option.require);
          if (require) item.require = require;
          if (option.add && Object.keys(option.add).length) item.add = option.add;
          if (option.set && Object.keys(option.set).length) item.set = option.set;
          return item;
        });
        out.timeout = Math.max(0, Math.min(60, Number(choice.timeout) || 0));
        out.timerEnabled = choice.timerEnabled ?? out.timeout > 0;
        out.defaultOptionId = choice.defaultOptionId || null;
        out.timerTrack = choice.timerTrack || "";
        out.timerFill = choice.timerFill || "";
        out.sound = choice.sound || "";
        if (!asset) {
          out.duration = 0;
          out.start = 0;
          out.choiceAt = 0;
        }
        const style = choice.style || {};
        out.choiceStyle = {
          layout: ["bottom", "center", "top", "custom"].includes(style.layout) ? style.layout : "bottom",
          x: Number.isFinite(Number(style.x)) ? Number(style.x) : 50,
          y: Number.isFinite(Number(style.y)) ? Number(style.y) : 82,
          width: Number.isFinite(Number(style.width)) ? Number(style.width) : 780,
          textColor: typeof style.textColor === "string" ? style.textColor : "",
          fontSize: Number(style.fontSize) || 0,
          image: typeof style.image === "string" ? style.image : "",
          imageFit: style.imageFit === "contain" ? "contain" : "stretch",
        };
      }

      if (out.type === "ending") out.ending = ensureEnding(node);
      nodes[node.id] = out;
    });

    const firstVideo = sourceNodes
      .map((node) => (node.clipId ? assets[node.clipId] : null))
      .find((asset) => asset && asset.type === "video");
    const firstPoster = firstVideo && firstVideo.poster && String(firstVideo.poster).indexOf("data:") === 0
      ? firstVideo.poster
      : "";

    return {
      id: meta.id || "fmv-editor-project",
      title: meta.title || "未命名影游项目",
      titleEn: meta.titleEn || "INTERACTIVE FILM",
      subtitle: meta.subtitle || "由影游编辑器生成",
      version: meta.version || "0.1.0",
      start,
      ...(settings.wallet ? { wallet: settings.wallet } : {}),
      ...(settings.journalAppearance ? { journalAppearance: settings.journalAppearance } : {}),
      ...(settings.buttonLayout ? { buttonLayout: settings.buttonLayout } : {}),
      menu: {
        video: firstVideo ? mediaPath(firstVideo) : "",
        poster: firstPoster,
        bgm: "",
      },
      chapters: storyChapters,
      endings,
      nodes,
      fields: (p.fields || (p.variables || []).map((variable) => ({
        id: variable.name,
        label: variable.name,
        type: variable.type === "int" ? "number" : variable.type === "bool" ? "boolean" : variable.type === "enum" ? "enum" : "text",
        default: variable.default,
        options: variable.values || [],
      }))).map((field) => ({
        id: field.id,
        label: field.label || field.id,
        type: field.type || "text",
        default: field.default,
      })),
    };
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"]/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
    }[ch]));
  }

  function customizeHtml(html, story) {
    const title = escapeHtml(story.title || "影游 Demo");
    let out = String(html);
    out = out.replace(/<title>[\s\S]*?<\/title>/, "<title>" + title + " · 影游</title>");
    out = out.replace('<script src="js/demo-build.js"></script>', '<script src="data/story.js"></script>\n$&');
    out = out.replace(/(<p class="boot-title">)[^<]*(<\/p>)/, "$1" + title + "$2");
    out = out.replace(/(<p class="title-en">)[^<]*(<\/p>)/, "$1" + escapeHtml(story.titleEn || "") + "$2");
    out = out.replace(/(<h1 class="title-cn">)[^<]*(<\/h1>)/, "$1" + title + "$2");
    out = out.replace(/(<p class="title-sub" id="menu-subtitle">)[^<]*(<\/p>)/, "$1" + escapeHtml(story.subtitle || "") + "$2");
    return out;
  }

  function storyScript(story) {
    return "window.FMV_STORY = " + JSON.stringify(story, null, 2).replace(/<\//g, "<\\/") + ";\n";
  }

  return {
    buildStory,
    customizeHtml,
    storyScript,
    mediaPath,
    parseExpr,
    conditionFrom,
  };
});
