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

  const chargeArtBase = globalThis.document?.currentScript?.src;
  const chargeArt = name => chargeArtBase ? `url("${new URL("../css/jh-charge/" + name + ".webp", chargeArtBase)}")` : "none";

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
    return asset.releaseVideoPath || "assets/videos/" + asset.id + "." + extOf(asset);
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

  function restoreChapterAssignments(project) {
    const index = project.nodes?.findIndex((node) => [node.code, node.title, node.id].includes("1-N1"));
    if (!(index >= 0) || project.meta?.chapterOneRestored) return;
    project.chapters ||= [];
    const chapter = project.chapters.find((item) => item.id === "chapter_1" || Number(item.order) === 1);
    const id = chapter?.id || "chapter_1";
    if (!chapter) project.chapters.push({ id, title: "章节 1", order: 1 });
    const known = new Set(project.chapters.map((item) => item.id));
    for (const node of project.nodes.slice(index)) {
      if (!known.has(node.chapter) || node.chapter === "chapter_0") node.chapter = id;
    }
    (project.meta ||= {}).chapterOneRestored = true;
  }

  function releaseProject(project) {
    const copy = JSON.parse(JSON.stringify(project));
    restoreChapterAssignments(copy);
    copy.chapters = (copy.chapters || []).filter((chapter) => chapter.id !== "chapter_0");
    copy.chapters.sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0));
    const chapters = new Set(copy.chapters.map((chapter) => chapter.id));
    copy.nodes = (copy.nodes || []).filter((node) => chapters.has(node.chapter));
    const ids = new Set(copy.nodes.map((node) => node.id));
    const keep = (id) => ids.has(id) ? id : null;
    for (const node of copy.nodes) {
      for (const key of ["next", "trueNext", "falseNext", "defaultNext", "returnTo"]) node[key] = keep(node[key]);
      if (node.choice?.timeoutNext) node.choice.timeoutNext = keep(node.choice.timeoutNext) || "";
      for (const option of node.choice?.options || []) option.target = keep(option.target);
      for (const item of node.cases || []) item.next = keep(item.next);
      if (!node.qte) continue;
      node.qte.timeoutNext = keep(node.qte.timeoutNext);
      if (node.qte.charge) node.qte.charge.overNext = keep(node.qte.charge.overNext);
      if (node.qte.paint) {
        node.qte.paint.timeoutNext = keep(node.qte.paint.timeoutNext);
        node.qte.paint.idleNext = keep(node.qte.paint.idleNext);
      }
      for (const source of node.qte.sources || []) source.next = keep(source.next);
    }
    const used = new Set(copy.nodes.flatMap((node) => [node.clipId, node.qte?.paint?.backgroundId]));
    used.add(copy.meta?.settings?.buttonLayout?.$menu?.backgroundId);
    copy.assets = (copy.assets || []).filter((asset) => used.has(asset.id));
    const endings = new Set(copy.nodes.map((node) => node.ending).filter(Boolean));
    copy.endings = (copy.endings || []).filter((ending) => endings.has(ending.id));
    const settings = (copy.meta ||= {}).settings ||= {};
    const firstChapter = copy.chapters.find((chapter) => copy.nodes.some((node) => node.chapter === chapter.id && node.type === "scene"));
    const scenes = copy.nodes.filter((node) => node.chapter === firstChapter?.id && node.type === "scene");
    settings.entry = (scenes.find((node) => [node.code, node.title, node.id].includes("1-N1")) ||
      copy.nodes.find((node) => node.id === settings.entry && node.chapter === firstChapter?.id) || scenes[0])?.id || "";
    return copy;
  }

  function prepareVideoFrame(video, src, seconds, signal) {
    return new Promise((resolve) => {
      let target;
      let timer;
      const done = (ok) => {
        clearTimeout(timer);
        for (const event of ["loadedmetadata", "loadeddata", "seeked", "canplay"]) video.removeEventListener(event, check);
        video.removeEventListener("error", fail);
        signal?.removeEventListener("abort", fail);
        resolve(ok);
      };
      const fail = () => done(false);
      function check() {
        if (video.readyState < 1) return;
        if (target == null) {
          const max = Number.isFinite(video.duration) ? Math.max(0, video.duration - .001) : Infinity;
          target = Math.min(max, Math.max(0, Number(seconds) || 0));
          try {
            if (Math.abs(video.currentTime - target) > .001) video.currentTime = target;
          } catch (_) { fail(); return; }
        }
        if (video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - target) < .025) done(true);
      }
      if (signal?.aborted) { fail(); return; }
      video.pause();
      for (const event of ["loadedmetadata", "loadeddata", "seeked", "canplay"]) video.addEventListener(event, check);
      video.addEventListener("error", fail);
      signal?.addEventListener("abort", fail);
      timer = setTimeout(fail, 8000);
      if (video.dataset.src === src && video.readyState >= 1) check();
      else {
        video.dataset.src = src;
        video.src = src;
        video.load();
      }
    });
  }

  function restoreN35Playback(project) {
    const nodes = project?.nodes || [];
    const node = nodes.find((entry) => entry.id === "n_new_35" && entry.code?.trim() === "N35" &&
      entry.title === "蓄力抬起磨盘" && entry.trueNext === "n_new_36");
    const charge = node?.qte?.charge;
    // Undo the temporary direct cut on this scene, including already saved browser snapshots.
    if (charge?.cutOnSuccess !== true || charge.cutOnSuccessConfirmed) return false;
    charge.cutOnSuccess = false;
    return true;
  }

  function coverButtonLayout(project) {
    const layout = project?.meta?.settings?.buttonLayout || {};
    const menu = layout.$menu;
    const background = project?.assets?.find((asset) => asset.id === menu?.backgroundId);
    if (!menu || Object.hasOwn(menu, "coverStyle") || project.meta.title !== "莞城往事" || background?.name !== "封面") return layout;
    const result = { ...layout, $menu: { ...menu, coverStyle: "poster",
      title: { ...menu.title, x: 50, y: 14.5, width: 88 },
      text: {
        cn: { text: "莞城往事", font: "brush", size: 72, color: "#f1cd96", align: "center", spacing: -3, lineHeight: 1.02 },
        sub: { text: "姐姐带我闯江湖", font: "poster", size: 25, color: "#281207", align: "center", spacing: 0, lineHeight: 1.12 },
        en: { text: "1998", font: "song", size: 20, color: "#ed9854", align: "center", spacing: 20, lineHeight: 1.1 },
      },
    } };
    for (const [action, x, y, width, height, fontSize] of [
      ["data-action=new", 92, 44.5, 195, 54, 30], ["btn-continue", 89, 52.2, 150, 45, 23],
      ["data-action=chapters", 89, 58.8, 150, 45, 23], ["data-action=gallery", 89, 65.4, 150, 45, 23],
      ["data-action=settings", 89, 72, 150, 45, 23], ["data-action=load", 89, 78.6, 150, 43, 20],
    ]) {
      const key = "screen-menu/" + action;
      result[key] = { ...result[key], x, y, width, height, fontSize, font: "poster" };
    }
    return result;
  }

  function buildStory(project) {
    let p = project || {};
    const previous = p.nodes?.find((node) => node.id === "n_new_35")?.qte?.charge;
    if (previous?.cutOnSuccess === true && !previous.cutOnSuccessConfirmed) {
      p = JSON.parse(JSON.stringify(p));
      restoreN35Playback(p);
    }
    const meta = p.meta || {};
    const settings = meta.settings || {};
    const chapters = Array.isArray(p.chapters) ? [...p.chapters] : [];
    if (!chapters.some((chapter) => chapter.id === "chapter_0")) chapters.unshift({ id: "chapter_0", title: "章节 0 · 测试" });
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

    const chapterOf = (node) => chapterMap[node.chapter] ? node.chapter : "chapter_0";
    const start =
      (settings.entry && sourceNodes.some((node) => node.id === settings.entry) && settings.entry) ||
      (sourceNodes[0] && sourceNodes[0].id) ||
      "";
    const storyChapters = chapters.map((chapter) => {
      const scenes = sourceNodes.filter((node) => node.type === "scene" && chapterOf(node) === chapter.id);
      const entry = scenes.find((node) => node.id === start) || scenes[0];
      return { id: chapter.id, title: chapter.title, desc: chapter.desc || "", node: entry?.id || null };
    }).filter((chapter) => chapter.node);

    const nodes = Object.create(null);
    sourceNodes.forEach((node) => {
      if (node.type === "if") {
        const routes = [];
        if (node.trueNext) routes.push({ if: conditionToRuntime(node.condition), to: node.trueNext });
        if (node.falseNext) routes.push({ to: node.falseNext });
        nodes[node.id] = {
          type: "branch",
          chapter: chapterOf(node),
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
          chapter: chapterOf(node),
          next: routes,
        };
        return;
      }

      if (node.type === "branch_end") {
        nodes[node.id] = {
          type: "branch_end",
          chapter: chapterOf(node),
          sceneTitle: node.title?.trim() || "分支结局",
          returnTo: node.returnTo || null,
        };
        return;
      }

      if (node.type === "qte") {
        const qte = { gesture: "tap", x: 65, y: 68, size: 22, timeout: 0, ...node.qte };
        if (qte.gesture === "paint") {
          const background = assets[qte.paint?.backgroundId];
          qte.timeout = Math.max(1, Math.min(60, Number(qte.timeout) || 8));
          qte.paint = { ...qte.paint, background: background?.type === "video" ? mediaPath(background) : "",
            backgroundPortrait: Boolean(background && Number(background.height) > Number(background.width)) };
        }
        nodes[node.id] = {
          type: "qte",
          chapter: chapterOf(node),
          sceneTitle: node.title?.trim() || "互动节点",
          qte,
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
        node.title?.trim()
          ? node.title.trim()
          : asset
          ? String(asset.name || asset.id).slice(0, 28)
          : node.type === "choice" && node.choice && node.choice.prompt
          ? node.choice.prompt
          : "剧情节点";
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
        chapter: chapterOf(node),
        sceneTitle: contentTitle,
        treeTitle: node.treeTitle?.trim() || "",
        ...(Number.isFinite(node.x) && Number.isFinite(node.y) ? { canvasPosition: { x: node.x, y: node.y } } : {}),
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
        out.prompt = choice.prompt !== "选择……" ? (choice.prompt || "").trim() : "";
        out.options = (choice.options || []).map((option) => {
          const item = { id: option.id, text: option.text || "选项", treeTitle: option.treeTitle?.trim() || "", next: option.target || null, hint: option.hint || "" };
          if (option.position) item.position = option.position;
          const require = conditionToRuntime(option.condition || option.require);
          if (require) item.require = require;
          if (option.add && Object.keys(option.add).length) item.add = option.add;
          if (option.set && Object.keys(option.set).length) item.set = option.set;
          return item;
        });
        out.timeout = Math.max(0, Math.min(60, Number(choice.timeout) || 0));
        out.timerEnabled = choice.timerEnabled ?? out.timeout > 0;
        const timeoutNext = choice.timeoutNext ?? choice.options?.find((option) => option.id === choice.defaultOptionId)?.target;
        out.timeoutNext = sourceNodes.some((target) => target.id === timeoutNext && target.type === "scene") ? timeoutNext : "";
        if (choice.timeoutNext == null && !out.timeoutNext) out.defaultOptionId = choice.defaultOptionId || null;
        if (choice.timeoutNext != null && !out.timeoutNext) out.timerEnabled = false;
        out.timerTrack = choice.timerTrack || "";
        out.timerFill = choice.timerFill || "";
        out.zoom = Math.max(100, Math.min(200, Number(choice.zoom ?? 112) || 112));
        out.music = choice.music;
        out.musicVolume = choice.musicVolume;
        for (const key of ["timerX", "timerY", "timerWidth", "timerHeight", "fadeIn", "fadeOut"]) out[key] = choice[key];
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
    const buttonLayout = coverButtonLayout(p);
    const backgroundId = buttonLayout.$menu?.backgroundId;
    const menuVideo = backgroundId === "" ? null : (assets[backgroundId]?.type === "video" ? assets[backgroundId] : firstVideo);
    const firstPoster = menuVideo && menuVideo.poster && String(menuVideo.poster).indexOf("data:") === 0
      ? menuVideo.poster
      : "";

    return {
      id: meta.id || "fmv-editor-project",
      title: meta.title || "未命名影游项目",
      titleEn: meta.titleEn || "INTERACTIVE FILM",
      subtitle: meta.subtitle || "由影游编辑器生成",
      version: meta.version || "0.1.0",
      start,
      ...(settings.wallet ? { wallet: settings.wallet } : {}),
      ...(settings.gameplayDemo ? { gameplayDemo: settings.gameplayDemo } : {}),
      ...(settings.journalAppearance ? { journalAppearance: settings.journalAppearance } : {}),
      ...(Object.keys(buttonLayout).length ? { buttonLayout } : {}),
      menu: {
        video: menuVideo ? mediaPath(menuVideo) : "",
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

  function fitGameFrame(frame, host) {
    frame.classList.add("game-frame-iframe");
    const resize = () => {
      if (!host.isConnected) { observer.disconnect(); return; }
      frame.style.transform = "scale(" + host.clientWidth / 390 + ")";
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    return () => observer.disconnect();
  }

  const snapshotKey = "fmv.editor.project.v1";
  const snapshotPointer = "indexeddb";
  const diskPointer = "disk";
  const snapshotEndpoint = "/api/project/snapshot";
  let diskUnavailableUntil = 0;
  let snapshotWrite;

  function editorSnapshotDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("fmv.editor.snapshots", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("projects");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function editorSnapshotData(payload, key = snapshotKey) {
    const db = await editorSnapshotDB();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("projects", payload === undefined ? "readonly" : "readwrite");
        const store = tx.objectStore("projects");
        const request = store.get(key);
        if (payload !== undefined) request.onsuccess = () => {
          if (request.result) store.put(request.result, snapshotKey + ".previous");
          store.put(payload, snapshotKey);
        };
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = tx.onerror = () => reject(tx.error || request.error);
      });
    } finally { db.close(); }
  }

  function localSnapshotEndpoint() {
    return ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) ? snapshotEndpoint : null;
  }

  function snapshotMediaUrl(id) {
    const endpoint = localSnapshotEndpoint();
    return endpoint && endpoint + "/media?" + new URLSearchParams({ id });
  }

  async function readSnapshotMedia(id) {
    const url = snapshotMediaUrl(id);
    if (!url) return null;
    const result = await fetch(url, { signal: AbortSignal.timeout(15000) });
    return result.ok ? result.blob() : null;
  }

  function markSnapshotLocation(value) {
    try { localStorage.setItem(snapshotKey, value); } catch (_) {}
  }

  async function readEditorSnapshot() {
    let local;
    let legacy;
    try {
      local = localStorage.getItem(snapshotKey);
      if (local && local !== snapshotPointer && local !== diskPointer) legacy = JSON.parse(local);
    } catch (_) {}
    if (legacy) {
      try {
        await editorSnapshotData(JSON.stringify(legacy));
        markSnapshotLocation(snapshotPointer);
      } catch (_) {}
      return legacy;
    }
    try {
      let data = await editorSnapshotData();
      try { if (data) JSON.parse(data); } catch (_) { data = await editorSnapshotData(undefined, snapshotKey + ".previous"); }
      if (data && local !== diskPointer) return JSON.parse(data);
      const endpoint = localSnapshotEndpoint();
      if (endpoint) {
        try {
          const result = await fetch(endpoint, { signal: AbortSignal.timeout(1800) });
          if (result.ok) return await result.json();
        } catch (_) {}
      }
      return data ? JSON.parse(data) : null;
    } catch (_) {
      const endpoint = localSnapshotEndpoint();
      if (!endpoint) return null;
      try {
        const result = await fetch(endpoint, { signal: AbortSignal.timeout(1800) });
        return result.ok ? await result.json() : null;
      } catch (_) { return null; }
    }
  }

  async function backupEditorSnapshot(snapshot, payload, readMedia) {
    const endpoint = localSnapshotEndpoint();
    if (!endpoint || Date.now() < diskUnavailableUntil) throw new Error("LOCAL_BACKUP_UNAVAILABLE");
    try {
      for (const asset of snapshot.assets || []) {
        if (!asset.local) continue;
        const url = snapshotMediaUrl(asset.id);
        const existing = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(2000) });
        if (existing.ok) continue;
        if (existing.status !== 404) throw new Error("LOCAL_BACKUP_UNAVAILABLE");
        const blob = await readMedia?.(asset.id);
        if (!blob?.size) throw new Error("LOCAL_MEDIA_UNAVAILABLE");
        const upload = await fetch(url, { method: "PUT", body: blob,
          headers: { "Content-Type": "application/octet-stream" }, signal: AbortSignal.timeout(180000) });
        if (!upload.ok) throw new Error("LOCAL_MEDIA_BACKUP_FAILED");
      }
      const result = await fetch(endpoint, { method: "PUT", body: payload,
        headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000) });
      if (!result.ok) throw new Error("LOCAL_BACKUP_WRITE_FAILED");
    } catch (error) {
      diskUnavailableUntil = Date.now() + 10000;
      throw error;
    }
  }

  function writeEditorSnapshot(snapshot, readMedia) {
    const payload = JSON.stringify(snapshot);
    async function write() {
      const size = new Blob([payload]).size;
      let estimate;
      try { estimate = await navigator.storage?.estimate?.(); } catch (_) {}
      const { usage, quota } = estimate || {};
      const ratio = quota > 0 ? (usage + size) / quota : 0;
      const shouldBackup = ratio >= 0.75 || quota > 0 && quota - usage < size * 2;
      let onDisk = false;
      if (shouldBackup) {
        try {
          await backupEditorSnapshot(snapshot, payload, readMedia);
          onDisk = true;
          if (ratio >= 0.85) {
            markSnapshotLocation(diskPointer);
            return diskPointer;
          }
        } catch (_) {}
      }
      try {
        await editorSnapshotData(payload);
        markSnapshotLocation(snapshotPointer);
        return onDisk ? "both" : snapshotPointer;
      } catch (error) {
        if (!onDisk && !shouldBackup && localSnapshotEndpoint()) {
          await backupEditorSnapshot(snapshot, payload, readMedia);
        } else if (!onDisk) throw error;
        markSnapshotLocation(diskPointer);
        return diskPointer;
      }
    }
    const task = snapshotWrite ? snapshotWrite.catch(() => {}).then(write) : write();
    snapshotWrite = task;
    const clear = () => { if (snapshotWrite === task) snapshotWrite = null; };
    task.then(clear, clear);
    return task;
  }

  function railBars(config) {
    return config.railBars?.length ? config.railBars : [config];
  }

  function railGroupDelay(config) {
    return config?.gesture === "rail" ? Math.max(0, ...railBars(config).map((bar) => Number(bar.delay) || 0)) : 0;
  }

  function interactionLayout(config = {}) {
    const track = (config.gesture === "rail" ? config.rail : config.track) || {};
    const length = Number(track.length ?? 62);
    const angle = Number(track.angle ?? (config.gesture === "rail" ? -90 : 0));
    const range = Number(track.range ?? 24);
    const start = Math.max(0, Math.min(100 - range, Number(track.center ?? 55) - range / 2));
    const x = Number(config.x ?? 65);
    const y = Number(config.y ?? 68);
    const size = Number(config.size ?? 22);
    const targets = config.targets?.length ? config.targets : [{ x, y, delay: 0 }];
    const colors = Object.entries(config.visual || {}).filter(([key, value]) =>
      ["idle", "hit", "edge", "track", "knob", "knobHit", "knobEdge", "zone", "needle"].includes(key) && /^#[a-f0-9]{6}$/i.test(value));
    const appearance = colors.map(([key, value]) => ";--interaction-" + key + ":" + value).join("");
    const targetStyles = (target) => Object.entries(target.states || {}).flatMap(([state, style]) => {
      if (!["waiting", "pressed", "timeout"].includes(state) || !style) return [];
      const base = ";--tap-" + state;
      return [
        /^#[a-f0-9]{6}$/i.test(style.color || "") ? base + "-color:" + style.color : "",
        /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(style.image || "")
          ? base + '-image:url("' + style.image + '")' : "",
      ];
    }).join("");
    return {
      targets, start, range,
      timingButtonStyle: "left:" + Number(track.tapX ?? 73) + "%;top:" + Number(track.tapY ?? 80) +
        "%;width:" + Number(track.tapSize ?? 16) + "%" + appearance,
      speed: Number(track.speed ?? 65),
      trackStyle: "left:" + x + "%;top:" + y + "%;width:" + length + "%;--track-angle:" + angle +
        "deg;--track-design-thickness:" + Number(track.thickness ?? (config.gesture === "rail" ? 32 : 24)) +
        ";--track-thickness:" + Number(track.thickness ?? (config.gesture === "rail" ? 32 : 24)) +
        "px;--knob-design-size:" + Math.min(96, Math.max(24, Number(track.knobSize) || 44)) + ";" + (track.knobSize == null ? "" : "--interaction-knob-size:" +
          Math.min(96, Math.max(24, Number(track.knobSize) || 44)) + "px;") + "--range-left:" + start + "%;--range-width:" + range + "%" + appearance,
      circleStyle: (target) => "left:" + Number(target.x) + "%;top:" + Number(target.y) + "%;width:" + size + "%" + appearance + targetStyles(target),
      trackContent: config.gesture === "rail"
        ? '<span class="interaction-remaining"></span><span class="interaction-knob"></span>'
        : '<span class="interaction-window"></span><span class="interaction-needle"></span>',
    };
  }

  const chargeLayers = {
    plate: { title: "背板", color: "#252c4a", image: true },
    frame: { title: "边框", color: "#d6e2f1" },
    glow: { title: "光圈", color: "#94e7ff" },
    shadow: { title: "阴影", color: "#030920" },
    fill: { title: "蓄力填充", color: "#ffffff" },
    needle: { title: "游标", color: "#ffffff" },
  };

  function paintChargeShake(meter, config, percent, heldMs) {
    const maximum = Math.min(14, Math.max(0, Number(config?.shake) || 0));
    const acceleration = Math.min(3, Math.max(0, Number(config?.shakeAcceleration) || 0));
    const progress = Math.min(1, Math.max(0, percent / 100));
    const amount = heldMs > 0 ? maximum * progress ** (1 + acceleration) : 0;
    const frequency = Math.max(1, Math.min(24, Number(config?.shakeFrequency) || 7));
    const phase = heldMs / 1000 * frequency * 2 * Math.PI;
    meter.style.setProperty("--charge-shake-x", (Math.sin(phase) * amount).toFixed(2) + "px");
    meter.style.setProperty("--charge-shake-y", (Math.sin(phase * .74) * amount * .45).toFixed(2) + "px");
  }

  function paintChargeAppearance(button, meter, appearance = {}, percent = 0, phase = "idle") {
    for (const [key, definition] of Object.entries(chargeLayers)) {
      const value = appearance[key] || {};
      const color = /^#[0-9a-f]{6}$/i.test(value.color || "") ? value.color : definition.color;
      const opacity = value.hidden ? 0 : Math.max(0, Math.min(100, Number(value.opacity ?? 100)));
      const alpha = Math.round((Number.isFinite(opacity) ? opacity : 100) * 2.55);
      const element = key === "fill" || key === "needle" ? meter : button;
      element.style.setProperty("--charge-" + key, color + alpha.toString(16).padStart(2, "0"));
    }
    const image = appearance.plate?.image || "";
    button.style.setProperty("--charge-plate-image", !appearance.plate?.hidden && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(image)
      ? 'url("' + image + '")' : "none");
    const fit = appearance.plate?.transform?.fit;
    const dimensions = (element, settings, fields) => {
      for (const [name, fallback, min, max, unit] of fields) {
        const value = Number(settings?.[name] ?? fallback);
        element.style.setProperty("--charge-" + unit + "-" + name,
          Math.max(min, Math.min(max, Number.isFinite(value) ? value : fallback)) + (unit === "image" || name === "height" ? "%" : "px"));
      }
    };
    dimensions(button, appearance.plate?.transform, [
      ["x", 0, -100, 100, "image"], ["y", 0, -100, 100, "image"],
      ["width", 100, 10, 300, "image"], ["height", 100, 10, 300, "image"],
    ]);
    dimensions(meter, appearance.needle, [
      ["width", 3, 1, 24, "needle"], ["height", 140, 20, 240, "needle"], ["radius", 2, 0, 20, "needle"],
    ]);
    button.style.setProperty("--charge-image-fit", fit === "stretch" ? "100% 100%" : fit === "cover" ? "cover" : "contain");
    button.dataset.chargePhase = phase;
    button.style.setProperty("--charge-plate-held", appearance.plate?.hidden ? "transparent" :
      "color-mix(in srgb, var(--charge-plate), #00becd 45%)");
    meter.style.setProperty("--charge-fill-width", percent + "%");
    const fillOpacity = Math.max(0, Math.min(100, Number(appearance.fill?.opacity ?? 100)));
    meter.style.setProperty("--charge-fill-visible", appearance.fill?.hidden ? "0" : String(fillOpacity / 100));
  }

  const rewardEffects = {
    pulse: "光晕", ring: "扩散环", sparks: "星屑", flash: "闪光", shape: "自定义形状",
    shake: "剧烈抖动", wave: "波浪纹", godot: "Godot 透明动效",
  };

  function rewardShapePath(points) {
    const valid = Array.isArray(points) ? points.filter((point) =>
      point && Number.isFinite(point.x) && Number.isFinite(point.y)).slice(0, 24) : [];
    return valid.length < 3 ? "polygon(50% 0%,100% 50%,50% 100%,0% 50%)" :
      "polygon(" + valid.map((point) => [point.x, point.y].map((value) =>
        Math.max(0, Math.min(100, value)) + "%").join(" ")).join(",") + ")";
  }

  function godotEffectPack(pack) {
    const { format, image, columns, rows, frames, fps } = pack || {};
    if (format !== "fmv.godot-atlas.v1" ||
        typeof image !== "string" || image.length > 2_800_000 ||
        !/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(image) ||
        ![columns, rows, frames].every(Number.isInteger) ||
        columns < 1 || columns > 16 || rows < 1 || rows > 16 ||
        frames < 1 || frames > Math.min(96, columns * rows) ||
        !Number.isFinite(fps) || fps < 1 || fps > 60) return null;
    return { format, image, columns, rows, frames, fps };
  }

  function playInteractionReward(container, anchors, steps) {
    if (!Array.isArray(steps) || !steps.length) return null;
    const bounds = container.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return null;
    const overlay = container.ownerDocument.createElement("div");
    overlay.className = "interaction-reward";
    overlay.dataset.qteGenerated = "";
    overlay.setAttribute("aria-hidden", "true");
    container.append(overlay);
    const animations = [];
    const sounds = [];
    const view = container.ownerDocument.defaultView;
    let soundFrame;
    let paused = false;
    let duration = 0;
    let previousStart = 0;
    const bounded = (value, fallback, min, max) => Math.max(min, Math.min(max, Number(value ?? fallback) || 0));
    for (const step of steps.slice(0, 12)) {
      if (!step || !Object.hasOwn(rewardEffects, step.type)) continue;
      const atlas = step.type === "godot" ? godotEffectPack(step.atlas) : null;
      if (step.type === "godot" && !atlas) continue;
      const length = bounded(step.duration, .35, .1, 3) * 1000;
      const delay = (step.together ? previousStart : duration) + bounded(step.delay, 0, 0, 3) * 1000;
      previousStart = delay;
      duration = Math.max(duration, delay + length);
      const control = Object.hasOwn(anchors, step.anchor) ? anchors[step.anchor] : null;
      const anchor = control?.getBoundingClientRect();
      const x = step.anchor === "custom" ? bounds.width * bounded(step.x, 50, 0, 100) / 100 :
        anchor ? anchor.left + anchor.width / 2 - bounds.left : bounds.width / 2;
      const y = step.anchor === "custom" ? bounds.height * bounded(step.y, 50, 0, 100) / 100 :
        anchor ? anchor.top + anchor.height / 2 - bounds.top : bounds.height / 2;
      const scale = bounded(step.size, control ? 100 : 28, 5, 140) / 100;
      const size = (control?.offsetWidth || bounds.width) * scale;
      const height = control ? control.offsetHeight * scale : size;
      const style = control && view.getComputedStyle(control);
      const matrix = style?.transform && style.transform !== "none" ? new view.DOMMatrixReadOnly(style.transform) : null;
      const rotation = matrix ? Math.atan2(matrix.b, matrix.a) * 180 / Math.PI : 0;
      const color = /^#[0-9a-f]{6}$/i.test(step.color || "") ? step.color : "#89e7ff";
      const opacity = bounded(step.opacity, 80, 10, 100) / 100;
      const reduced = view.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const count = step.type === "sparks" && !reduced ? Math.round(bounded(step.count, 10, 4, 24)) : 1;
      const amplitude = bounded(step.amplitude, 14, 2, 40);
      const offsets = [[0, 0], [-1, .36], [.92, -.45], [-.78, -.28], [.68, .34], [-.4, .18], [.32, -.16], [0, 0]];
      if (step.type === "shake" && control && !reduced) {
        animations.push(control.animate(offsets.map(([dx, dy]) => ({ translate: dx * amplitude + "px " + dy * amplitude + "px" })),
          { duration: length, delay, composite: "add" }));
      }
      for (let index = 0; index < count; index++) {
        const element = container.ownerDocument.createElement("i");
        element.className = "reward-" + step.type;
        element.style.cssText = "left:" + x + "px;top:" + y + "px;width:" + size + "px;height:" + height + "px;--reward-color:" + color;
        if (control) element.dataset.rewardArea = step.anchor;
        if (style && !["shape", "sparks"].includes(step.type)) element.style.borderRadius = style.borderRadius;
        if (step.type === "shape") {
          const image = step.image || "";
          if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(image)) {
            element.style.backgroundImage = 'url("' + image + '")';
          } else {
            element.style.backgroundColor = color;
          }
          if (!image || (Array.isArray(step.points) && step.points.length >= 3)) {
            element.style.clipPath = rewardShapePath(step.points);
          }
        }
        overlay.append(element);
        if (atlas) {
          element.style.borderRadius = "0";
          element.style.width = element.style.height = size + "px";
          element.style.backgroundImage = 'url("' + atlas.image + '")';
          element.style.backgroundRepeat = "no-repeat";
          element.style.backgroundSize = (atlas.columns * 100) + "% " + (atlas.rows * 100) + "%";
          const positions = Array.from({ length: atlas.frames }, (_, frame) => ({
            backgroundPosition: (atlas.columns === 1 ? 0 : (frame % atlas.columns) * 100 / (atlas.columns - 1)) +
              "% " + (atlas.rows === 1 ? 0 : Math.floor(frame / atlas.columns) * 100 / (atlas.rows - 1)) + "%",
            offset: frame / atlas.frames, easing: "steps(1,end)",
          }));
          const sprite = reduced ? [positions[Math.floor(atlas.frames / 2)], positions[Math.floor(atlas.frames / 2)]]
            .map(({ backgroundPosition }) => ({ backgroundPosition })) : [...positions, { ...positions.at(-1), offset: 1 }];
          animations.push(element.animate(sprite, { duration: length, delay }));
          const transform = "translate(-50%, -50%)";
          const visible = element.animate([{ opacity: 0, transform }, { opacity, transform, offset: .12 },
            { opacity, transform, offset: .75 }, { opacity: 0, transform }], { duration: length, delay });
          animations.push(visible);
          if (/^data:audio\/(mpeg|wav|ogg|mp4|aac|webm|x-wav);base64,/i.test(step.sound || "")) {
            sounds.push({ animation: visible, delay, audio: new view.Audio(step.sound), started: false });
          }
          continue;
        }
        const angle = index * 2 * Math.PI / count;
        const dx = Math.cos(angle) * size;
        const dy = Math.sin(angle) * height;
        const center = "translate(-50%, -50%) rotate(" + rotation + "deg)";
        const fixed = reduced || ["flash", "wave", "shake"].includes(step.type);
        const start = fixed ? center : center + " scale(.4)";
        const end = fixed ? center : step.type === "sparks"
          ? center + " translate(" + dx + "px," + dy + "px) scale(.7)" : center + " scale(1.45)";
        let frames = [{ opacity: 0, transform: start }, { opacity, offset: .22 }, { opacity: 0, transform: end }];
        if (step.type === "wave" && !reduced) {
          frames = [{ ...frames[0], maskPosition: "0px center" },
            { ...frames[1], maskPosition: "12px center" }, { ...frames[2], maskPosition: "54px center" }];
        } else if (step.type === "shake" && !reduced) {
          frames = offsets.map(([xOffset, yOffset], index) => ({
            opacity: index === 0 || index === offsets.length - 1 ? 0 : opacity * (1 - index / offsets.length),
            transform: center + " translate(" + xOffset * amplitude + "px," + yOffset * amplitude + "px)",
          }));
        }
        const animation = element.animate(frames, { duration: length, delay, easing: "ease-out" });
        animations.push(animation);
        if (!index && /^data:audio\/(mpeg|wav|ogg|mp4|aac|webm|x-wav);base64,/i.test(step.sound || "")) {
          sounds.push({ animation, delay, audio: new view.Audio(step.sound), started: false });
        }
      }
    }
    if (!animations.length) { overlay.remove(); return null; }
    function stop() {
      view.cancelAnimationFrame(soundFrame);
      sounds.forEach(({ audio }) => audio.pause());
      overlay.remove();
    }
    function tickSound() {
      if (!overlay.isConnected) { stop(); return; }
      if (!paused) for (const item of sounds) {
        if (item.started || item.animation.currentTime == null || item.animation.currentTime < item.delay) continue;
        item.started = true;
        item.audio.play().catch(() => {});
      }
      if (sounds.some((item) => !item.started)) soundFrame = view.requestAnimationFrame(tickSound);
    }
    if (sounds.length) tickSound();
    Promise.allSettled(animations.map((animation) => animation.finished)).then(stop);
    return {
      duration,
      cancel() { animations.forEach((animation) => animation.cancel()); stop(); },
      setPaused(next) {
        if (paused === next) return;
        paused = next;
        sounds.forEach(({ audio, started }) => {
          if (!started || audio.ended) return;
          if (paused) audio.pause();
          else audio.play().catch(() => {});
        });
        for (const animation of animations) {
          if (paused && animation.playState === "running") animation.pause();
          else if (!paused && animation.playState === "paused") animation.play();
        }
      },
    };
  }

  function gameplayChargeConfig(input = {}) {
    const limit = (key, fallback, min, max) => Math.max(min, Math.min(max,
      Number.isFinite(Number(input[key] ?? fallback)) ? Number(input[key] ?? fallback) : fallback));
    const low = limit("low", 35, 0, 100);
    return { curve: ["linear", "ease-in", "ease-out"].includes(input.curve) ? input.curve : "linear",
      speed: limit("speed", 25, 0, 300), acceleration: limit("acceleration", 25, 0, 300),
      low, high: limit("high", 72, low, 100),
      secondEnabled: input.secondEnabled === true || input.secondEnabled === "on",
      secondSpeed: limit("secondSpeed", 45, 0, 300),
      secondAcceleration: limit("secondAcceleration", 40, 0, 300),
      secondLow: limit("secondLow", 35, 1, 98),
      secondHigh: limit("secondHigh", 72, limit("secondLow", 35, 1, 98) + 1, 99),
      band: input.band, feedbackCuts:input.feedbackCuts, vertical: Boolean(input.vertical), reverse: Boolean(input.reverse),
      meterX: limit("meterX", 50, 0, 100), meterY: limit("meterY", 42, 0, 100),
      meterWidth: limit("meterWidth", 72, 5, 100), meterHeight: limit("meterHeight", 16, 4, 80),
      buttonX: limit("buttonX", 50, 0, 100), buttonY: limit("buttonY", 68, 0, 100),
      buttonSize: limit("buttonSize", 76, 24, 200),
      trackColor: /^#[0-9a-f]{6}$/i.test(input.trackColor) ? input.trackColor : "#64748b",
      buttonColor: /^#[0-9a-f]{6}$/i.test(input.buttonColor) ? input.buttonColor : "#20364f",
      needleColor: /^#[0-9a-f]{6}$/i.test(input.needleColor) ? input.needleColor : "#ffffff",
      lowColor: /^#[0-9a-f]{6}$/i.test(input.lowColor) ? input.lowColor : "#dcb149",
      passColor: /^#[0-9a-f]{6}$/i.test(input.passColor) ? input.passColor : "#56bd78",
      highColor: /^#[0-9a-f]{6}$/i.test(input.highColor) ? input.highColor : "#dd6457" };
  }

  const feedbackCutDefaults = { lowFirst:20,lowLast:70,passFirst:40,passLast:60,highFirst:20,highLast:80 };
  function chargeFeedbackTier(stage, progress, grade) {
    const cut = { ...feedbackCutDefaults, ...stage.feedbackCuts };
    if (grade === "low") {
      const ratio = stage.low ? 100*progress/stage.low : 100;
      return ratio < cut.lowFirst ? "lowWorst" : ratio < cut.lowLast ? "low" : "lowNear";
    }
    if (grade === "pass") {
      const ratio = 100*(progress-stage.low)/(stage.high-stage.low);
      return ratio >= cut.passFirst && ratio <= cut.passLast ? "passCenter" : "pass";
    }
    const ratio = stage.high < 100 ? 100*(progress-stage.high)/(100-stage.high) : 0;
    return ratio < cut.highFirst ? "highNear" : ratio < cut.highLast ? "high" : "highFar";
  }
  function chargeFeedbackPreviewLanding(stage, tier) {
    const c = { ...feedbackCutDefaults, ...stage.feedbackCuts };
    const ratios = { lowWorst:c.lowFirst/2,low:(c.lowFirst+c.lowLast)/2,lowNear:(c.lowLast+100)/2,
      pass:c.passFirst/2,passCenter:(c.passFirst+c.passLast)/2,highNear:c.highFirst/2,
      high:(c.highFirst+c.highLast)/2,highFar:(c.highLast+100)/2 };
    const [start,end] = tier.startsWith("low") ? [0,stage.low] :
      tier.startsWith("high") ? [stage.high,100] : [stage.low,stage.high];
    return start+(end-start)*(ratios[tier] ?? 50)/100;
  }
  function chargeFeedbackTracks(config, item, phase, channel, scope = 3) {
    const api = globalThis.FMVGameplayCharge;
    const fallback = channel.startsWith("low") ? "low" : channel.startsWith("pass") ? "pass" : channel.startsWith("high") ? "high" : channel;
    return [config.feedback, api.presetOf(config, item).feedback, api.stageOf(config, phase, item)?.feedback]
      .slice(0,scope).reduce((tracks, layer) => layer?.[channel] ?? layer?.[fallback] ?? tracks, []);
  }

  function chargeFeedbackBoundary(boundary, view) {
    const base = { absolute: 100, low: view.low, high: view.high }[boundary.ref] ?? 100;
    return Math.min(100, Math.max(0, base * boundary.value / 100));
  }

  function chargeLightBackground(frame) {
    for (let element = frame; element; element = element.parentElement) {
      const color = element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor;
      const components = color.match(/[\d.]+/g)?.map(Number) || [];
      if (components.length >= 3 && (components[3] ?? 1) > .5)
        return .2126*components[0] + .7152*components[1] + .0722*components[2] > 175;
    }
    return false;
  }

  const chargeFeedbackAdapters = {
    builtin({ track, target, frame, view, meter, landing, drag }) {
      let element = target;
      let zone;
      const generated = ["text", "ring", "overlay"].includes(track.effect);
      const bounds = { low:[0,view.low], pass:[view.low,view.high], high:[view.high,100] }[track.target];
      const frameRect = frame.getBoundingClientRect();
      if (bounds && !generated) {
        const [start,end] = bounds;
        if (start === end) return { update() {}, release() {} };
        zone = frame.ownerDocument.createElement("span");
        Object.assign(zone.style, { position:"absolute", pointerEvents:"none", top:0, bottom:0, overflow:"hidden",
          left:(view.reverse ? 100-end : start)+"%", width:(end-start)+"%" });
        target.append(zone);
        target = element = zone;
      }
      if (generated) {
        element = frame.ownerDocument.createElement("span");
        Object.assign(element.style, { position:"absolute", pointerEvents:"none", left:track.x + "%", top:track.y + "%",
          translate:"-50% -50%", color:track.color, zIndex:track.layer, fontFamily:track.font, fontSize:track.size + "px",
          textShadow:track.shadow, WebkitTextStroke:track.stroke + "px " + track.strokeColor, whiteSpace:"nowrap" });
        if (track.effect === "text") {
          element.textContent = track.text;
          if (chargeLightBackground(frame) && /^#[\da-f]{6}$/i.test(track.color)) {
            const [r,g,b] = track.color.slice(1).match(/../g).map(value => parseInt(value,16));
            if (.2126*r + .7152*g + .0722*b > 150) element.style.color = "#20242b";
          }
        }
        if (track.effect === "ring") Object.assign(element.style, { width:track.size + "px", aspectRatio:"1",
          border:"2px solid currentColor", borderRadius:"50%" });
        if (track.effect === "overlay") Object.assign(element.style, { inset:0, translate:"none", background:track.color });
        const rect = (track.effect === "text" ? meter : target).getBoundingClientRect();
        const x = track.effect === "text" ? (rect.left - frameRect.left + rect.width * (landing ?? 50) / 100) / frameRect.width * 100 + track.x - 50 :
          (rect.left - frameRect.left + rect.width * track.x / 100) / frameRect.width * 100;
        const y = track.effect === "text" ? (rect.top - frameRect.top + rect.height / 2) / frameRect.height * 100 + track.y - 36 :
          (rect.top - frameRect.top + rect.height * track.y / 100) / frameRect.height * 100;
        if (track.effect !== "overlay") { element.style.left = x + "%"; element.style.top = y + "%"; }
        frame.append(element);
      }
      if (drag) {
        const handle = frame.ownerDocument.createElement("button");
        handle.type = "button";
        handle.textContent = "↕";
        handle.setAttribute("aria-label","拖动反馈位置");
        const rect = target.getBoundingClientRect();
        Object.assign(handle.style,{position:"absolute",zIndex:9999,touchAction:"none",cursor:"grab",
          left:generated && track.effect !== "overlay" ? element.style.left : ((rect.left-frameRect.left+rect.width/2)/frameRect.width*100 + track.x-50)+"%",
          top:generated && track.effect !== "overlay" ? element.style.top : ((rect.top-frameRect.top+rect.height/2)/frameRect.height*100 + track.y-36)+"%",
          transform:"translate(-50%,-50%)"});
        frame.append(handle);
        handle.onpointerdown = event => {
          event.preventDefault();
          handle.setPointerCapture(event.pointerId);
          const x=event.clientX,y=event.clientY;
          handle.onpointermove = e => {
            const dx=(e.clientX-x)/frameRect.width*100,dy=(e.clientY-y)/frameRect.height*100;
            handle.style.translate=e.clientX-x+"px "+(e.clientY-y)+"px";
            element.style.translate=generated ? "calc(-50% + "+(e.clientX-x)+"px) calc(-50% + "+(e.clientY-y)+"px)" : (e.clientX-x)+"px "+(e.clientY-y)+"px";
            handle.onpointerup=()=>drag(track.x+dx,track.y+dy);
          };
          handle.onlostpointercapture=()=>{ handle.onpointermove=null; };
        };
        element.chargeFeedbackHandle=handle;
      }
      const value = (n) => {
        switch (track.effect) {
          case "move": return { translate:n + "px" };
          case "shake": return { translate:n + "px" };
          case "scale": case "ring": return { scale:String(n) };
          case "rotate": return { rotate:n + "deg" };
          case "glow": return { filter:"drop-shadow(0 0 " + Math.max(0,n) + "px " + track.color + ")" };
          case "color": return { backgroundColor:"color-mix(in srgb, transparent, " + track.color + " " + n + "%)" };
          default: return { opacity:String(n) };
        }
      };
      let animation;
      return {
        update(ratio, seconds, envelope = 1) {
          let n = track.from + (track.to - track.from) * ratio;
          if (track.effect === "shake") n *= Math.sin(seconds * 55);
          animation?.cancel();
          const style = value(n);
          if (!generated && track.x != null && track.y != null) {
            const shiftX = frameRect.width * (track.x-50)/100, shiftY = frameRect.height * (track.y-36)/100;
            style.translate = (shiftX + (parseFloat(style.translate) || 0)) + "px " + shiftY + "px";
          }
          if ("opacity" in style) style.opacity = Number(style.opacity) * envelope;
          else if (envelope < 1) style.opacity = envelope;
          animation = element.animate([style, style], { duration:1, fill:"both" });
          animation.pause();
          animation.currentTime = 0;
        },
        release() { animation?.cancel(); element.chargeFeedbackHandle?.remove(); if (drag && !generated) element.style.removeProperty("translate"); if (generated) element.remove(); zone?.remove(); },
      };
    },
  };

  function createChargeFeedback(frame, meters, button) {
    const instances = new Map();
    function draw(tracks, meterIndex, view, position, seconds, channel, landing, inspect = false, move) {
      const meter = meters[meterIndex];
      if (!meter) return;
      const active = new Set();
      tracks.forEach((track, index) => {
        const process = channel === "process";
        const start = process ? chargeFeedbackBoundary(track.start,view) : track.at;
        const end = process ? chargeFeedbackBoundary(track.end,view) : start + track.duration;
        if (!inspect && (position < start || position > end || end <= start)) return;
        const key = channel + ":" + meterIndex + ":" + index;
        const adapter = chargeFeedbackAdapters[track.resource?.type || "builtin"];
        if (!adapter) return;
        active.add(key);
        let entry = instances.get(key);
        if (!entry || entry.track !== track || (inspect && entry.landing !== landing) || entry.draggable !== Boolean(move)) {
          entry?.player.release();
          const targets = { meter, fill:meter.children[1], cursor:meter.children[2], button, screen:frame };
          const target = targets[track.target] || (["low","pass","high"].includes(track.target) ? meter : frame);
          entry = { track, landing, draggable:Boolean(move), started:seconds, player:adapter({ track, target, frame, view, meter, landing, drag:move ? (x,y) => move(index,x,y) : null }) };
          instances.set(key,entry);
        }
        const fraction = inspect ? .5 : (position-start)/(end-start);
        const localTime = process ? seconds-entry.started : position-start;
        const fadeIn = Math.max(0,Number(track.fadeIn) || 0);
        const fadeOut = Math.max(0,Number(track.fadeOut) || 0);
        const envelope = inspect ? 1 : Math.min(1, fadeIn ? localTime/fadeIn : 1,
          !process && fadeOut ? (end-position)/fadeOut : 1);
        entry.exited = null;
        entry.ratio = track.ease === "smooth" ? fraction*fraction*(3-2*fraction) : fraction;
        entry.envelope = Math.max(0,envelope);
        entry.player.update(entry.ratio,process ? seconds : localTime,entry.envelope);
      });
      for (const [key, entry] of instances) if (key.startsWith(channel + ":") && !active.has(key)) {
        const fadeOut = !inspect && channel === "process" ? Number(entry.track.fadeOut) || 0 : 0;
        if (fadeOut > 0) {
          entry.exited ??= seconds;
          const remaining = 1 - (seconds-entry.exited)/fadeOut;
          if (remaining > 0) {
            entry.player.update(entry.ratio,seconds,entry.envelope*remaining);
            continue;
          }
        }
        entry.player.release(); instances.delete(key);
      }
    }
    return { draw, active:() => instances.size > 0, clear() { for (const entry of instances.values()) entry.player.release(); instances.clear(); } };
  }

  function mountGameplayCharge(container, readConfig, edit = {}) {
    container.innerHTML = '<div role="meter" aria-label="蓄力" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" ' +
      'style="height:16px;border:1px solid #64748b;border-radius:12px;position:relative;overflow:hidden;width:min(80%,380px)">' +
      '<span style="position:absolute;inset:0"></span><b style="position:absolute;inset:0"></b><i style="position:absolute;inset:0 auto 0 0;width:3px;background:#fff"></i></div>' +
      '<button type="button" aria-label="按住蓄力，松手判定" style="touch-action:none;user-select:none;width:76px;height:76px;' +
      'border:2px solid #c5d8e4;border-radius:50%;background:#20364f;color:#fff;font:inherit">按住</button>';
    Object.assign(container.style, { position: "relative", width: "min(100%, 390px)", aspectRatio: "9 / 16",
      margin: "auto", overflow: "hidden", containerType: "inline-size" });
    const [meter, button] = container.children;
    const meters = Array.from({ length: edit.itemCount || 1 }, (_, index) => {
      const element = index ? meter.cloneNode(true) : meter;
      if (index) button.before(element);
      element.setAttribute("aria-label", "蓄力条 " + (index + 1));
      return element;
    });
    const rowNumbers = meters.length > 1 ? meters.map((_, index) => {
      const label = container.ownerDocument.createElement("span");
      label.textContent = String(index + 1).padStart(2, "0");
      label.setAttribute("aria-hidden", "true");
      Object.assign(label.style, { pointerEvents: "none", color: "#d2dde7", textShadow:"0 1px 2px #000, 0 0 4px #000", font: "600 12px monospace" });
      container.append(label);
      return label;
    }) : [];
    const feedback = createChargeFeedback(container, meters, button);
    let feedbackFrame;
    let outcome;
    let lastState;
    let lastResult;
    let inspecting = false;
    function animateFeedback(now) {
      if (!container.isConnected) { feedback.clear(); return; }
      const index = lastState?.current;
      const current = lastState?.items[index];
      if (current?.pressAt != null && !current.result) feedback.draw(edit.tracks?.(index,current.stageIndex,"process") || [],
        index, readConfig(current.stageIndex,index), current.progress, now/1000, "process", current.position);
      else feedback.draw([], 0, {}, 0, now/1000, "process");
      if (outcome) {
        const elapsed = (now-outcome.time)/1000;
        feedback.draw(outcome.tracks,outcome.index,readConfig(outcome.phase,outcome.index),elapsed,elapsed,"result",outcome.landing);
        if (elapsed >= outcome.duration) {
          feedback.draw([],0,{},0,0,"result");
          outcome = null;
        }
      }
      if (lastState?.running || outcome || feedback.active()) feedbackFrame = requestAnimationFrame(animateFeedback);
    }
    let hold;
    let frame;
    const place = (element, x, y) => Object.assign(element.style, {
      position: "absolute", left: x + "%", top: y + "%", transform: "translate(-50%, -50%)",
    });
    function paint(meter, config, progress, status) {
      const [bar, fill, cursor] = meter.children;
      let strip = meter.children[3];
      if (!strip) {
        strip = meter.ownerDocument.createElement("span");
        Object.assign(strip.style, { position: "absolute", pointerEvents: "none",
          background: "repeating-linear-gradient(135deg, transparent 0 4px, #fff7 4px 6px)",
          border: "1px dashed #fff" });
        meter.append(strip);
      }
      strip.hidden = !config.band;
      if (config.band) {
        const { start, end } = config.band;
        const flip = config.vertical ? !config.reverse : config.reverse;
        const offset = (flip ? 100 - end : start) + "%";
        const size = (end - start) + "%";
        strip.style.inset = config.vertical ? offset + " 0 auto" : "0 auto 0 " + offset;
        strip.style.width = config.vertical ? "100%" : size;
        strip.style.height = config.vertical ? size : "100%";
      }
      meter.dataset.chargeStatus = status;
      meter.style.opacity = status === "waiting" ? ".48" : "1";
      meter.style.outline = status === "current" && meters.length > 1 ? "2px solid #9bc7dc" : "";
      const scaled = (number) => "calc(" + number + " * 100cqw / 390)";
      place(meter, config.meterX, config.meterY);
      meter.style.width = config.vertical ? scaled(config.meterHeight) : config.meterWidth + "%";
      meter.style.height = config.vertical ? config.meterWidth + "%" : scaled(config.meterHeight);
      meter.style.borderColor = config.trackColor;
      meter.style.background = config.vertical ? "" : chargeArt("track") + " center / 100% 100% no-repeat";
      if (rowNumbers.length) {
        const label = rowNumbers[meters.indexOf(meter)];
        place(label, Math.max(3, config.meterX - config.meterWidth / 2 - 4), config.meterY);
        label.style.opacity = meter.style.opacity;
      }
      place(button, config.buttonX, config.buttonY);
      button.style.width = button.style.height = scaled(config.buttonSize);
      button.style.background = chargeArt(hold ? "round-active" : "round") + " center / contain no-repeat, " + config.buttonColor;
      button.style.textShadow = "0 1px 3px #111, 0 0 4px #111";
      cursor.style.background = config.needleColor;
      const direction = config.vertical ? (config.reverse ? "to bottom" : "to top") : (config.reverse ? "to left" : "to right");
      const stops = [
        config.low > 0 && config.lowColor + " 0% " + config.low + "%",
        config.passColor + " " + config.low + "% " + config.high + "%",
        config.high < 100 && config.highColor + " " + config.high + "% 100%",
      ].filter(Boolean);
      bar.style.background = stops.length === 1 ? config.passColor : "linear-gradient(" + direction + "," + stops.join(",") + ")";
      bar.style.filter = "brightness(.48)";
      bar.style.opacity = config.vertical ? "1" : ".52";
      const position = config.reverse ? 100 - progress : progress;
      fill.style.background = config.vertical ? bar.style.background : chargeArt("charge-red") + " center / 100% 100% no-repeat, " + bar.style.background;
      fill.style.clipPath = config.vertical ? "inset(" + (100 - position) + "% 0 0 0)" : "inset(0 " + (100 - position) + "% 0 0)";
      Object.assign(cursor.style, config.vertical ? {
        inset: "auto 0 min(calc(100% - 3px), " + position + "%) 0", width: "100%", height: "3px",
      } : { inset: "0 auto 0 min(calc(100% - 3px), " + position + "%)", width: "3px", height: "auto" });
      meter.setAttribute("aria-valuenow", String(Math.round(progress)));
    }
    function paintAll(state) {
      if (state && edit.tracks) {
        lastState = state;
        const index = state.items.findLastIndex(item => item.result);
        const item = state.items[index];
        if (item && item.result !== lastResult) {
          lastResult = item.result;
          const tracks = item.result.grade ? edit.tracks(index,item.stageIndex,chargeFeedbackTier(readConfig(item.stageIndex,index),item.progress,item.result.grade)) : [];
          outcome = { index, tracks, phase:item.stageIndex, landing:item.position, time:item.atMs, duration:Math.max(0,...tracks.map(t=>t.at+t.duration)) };
        }
        cancelAnimationFrame(feedbackFrame);
        animateFeedback(performance.now());
      }
      meters.forEach((meter, index) => {
        const item = state?.items[index];
        const view = gameplayChargeConfig(readConfig(item?.stageIndex, index));
        paint(meter, view, item?.progress || 0, item?.status || (index === (edit.itemIndex?.() || 0) ? "current" : "waiting"));
      });
    }
    const update = () => { if (!hold) paintAll(); };
    function tick(now) {
      if (!button.isConnected) return;
      const state = edit.runtime.update(now);
      paintAll(state);
      if (state.running) frame = requestAnimationFrame(tick);
      else button.textContent = "按住";
    }
    function begin(id) {
      if (hold || edit.active?.()) return;
      edit.onTrialStart?.();
      hold = { id };
      if (inspecting) { feedback.clear(); inspecting = false; }
      cancelAnimationFrame(frame);
      paintAll(edit.runtime.input("press", performance.now()));
      button.textContent = "松手";
      frame = requestAnimationFrame(tick);
    }
    function end(id, cancelled = false) {
      if (hold?.id !== id) return;
      cancelAnimationFrame(frame);
      const state = edit.runtime.input(cancelled ? "cancel" : "release", performance.now());
      hold = null;
      paintAll(state);
      if (state.running) frame = requestAnimationFrame(tick);
      button.textContent = "按住";
    }
    let drag;
    for (const [element, key, index] of [...meters.map((element, index) => [element, "meter", index]), [button, "button", 0]]) {
      element.style.touchAction = "none";
      element.addEventListener("pointerdown", (event) => {
        if (!edit.active?.() || !event.isPrimary || event.button !== 0) return;
        event.stopImmediatePropagation();
        const config = gameplayChargeConfig(readConfig(undefined, index));
        const rect = container.getBoundingClientRect();
        drag = { id: event.pointerId, element, key, index, rect, x: config[key + "X"], y: config[key + "Y"],
          startX: event.clientX, startY: event.clientY };
        element.setPointerCapture(event.pointerId);
        if (key === "meter") edit.selectItem?.(index);
        edit.select(key);
      }, true);
      element.addEventListener("pointermove", (event) => {
        if (drag?.id !== event.pointerId) return;
        edit.move(drag.key, drag.x + (event.clientX - drag.startX) * 100 / drag.rect.width,
          drag.y + (event.clientY - drag.startY) * 100 / drag.rect.height, drag.index);
        update();
      });
      element.addEventListener("lostpointercapture", () => { drag = null; });
    }
    button.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      button.setPointerCapture(event.pointerId);
      begin(event.pointerId);
    };
    button.onpointerup = (event) => end(event.pointerId);
    button.onpointercancel = button.onlostpointercapture = (event) => end(event.pointerId, true);
    button.onkeydown = (event) => {
      if (![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      if (!event.repeat) begin("key");
    };
    button.onkeyup = (event) => {
      if (![" ", "Enter"].includes(event.key)) return;
      event.preventDefault();
      end("key");
    };
    button.onblur = () => { if (hold?.id === "key") end("key", true); };
    update();
    update.previewFeedback = (index, phase, channel, value, tracks, inspect = false, move, previewLanding) => {
      inspecting = true;
      cancelAnimationFrame(feedbackFrame);
      const view = gameplayChargeConfig(readConfig(phase,index));
      if (channel === "process") paint(meters[index],view,value,"current");
      const center = previewLanding ?? (view.low + view.high) / 2;
      feedback.draw(tracks,index,view,value,performance.now()/1000,channel === "process" ? "process" : "result", view.reverse ? 100 - center : center, inspect, move);
    };
    update.clearInput = () => {
      cancelAnimationFrame(feedbackFrame);
      feedback.clear();
      lastState = lastResult = outcome = null;
      inspecting = false;
      cancelAnimationFrame(frame);
      const pointer = hold?.id;
      hold = null;
      const activeDrag = drag;
      drag = null;
      if (typeof pointer === "number" && button.hasPointerCapture(pointer)) button.releasePointerCapture(pointer);
      if (activeDrag?.element.hasPointerCapture(activeDrag.id)) activeDrag.element.releasePointerCapture(activeDrag.id);
      button.textContent = "按住";
    };
    return update;
  }

  function gameplaySamples(settings = {}) {
    const saved = Array.isArray(settings.samples) ? settings.samples.filter((sample) =>
      typeof sample?.id === "string" && typeof sample.name === "string" && sample.config?.version === 2) : [];
    if (saved.length || settings.v2?.version !== 2) return JSON.parse(JSON.stringify(saved));
    return [{ id: "existing-charge", name: "已有蓄力样例", config: JSON.parse(JSON.stringify(settings.v2)) }];
  }

  function storeGameplaySample(settings, sample) {
    const samples = gameplaySamples(settings);
    const copy = JSON.parse(JSON.stringify(sample));
    const index = samples.findIndex(({ id }) => id === copy.id);
    if (index === -1) samples.push(copy);
    else samples[index] = copy;
    return { ...settings, activeSampleId: copy.id, samples };
  }

  function removeGameplaySample(settings = {}, id) {
    const samples = gameplaySamples(settings).filter(sample => sample.id !== id);
    const { v2, ...rest } = settings;
    return { ...rest, samples, activeSampleId: samples.find(sample => sample.id === settings.activeSampleId)?.id || samples[0]?.id || "" };
  }

  function mountSingleCharge(stage, readConfig, layout = {}) {
    const api = globalThis.FMVGameplayCharge;
    let config = readConfig();
    const difficulty = layout.difficultySession || api.createDifficulty();
    const start = (time) => api.createChallenge(config, time, layout.sampleId, difficulty);
    let run = start(performance.now());
    let feedbackConfig = structuredClone(config);
    const redraw = (stageIndex, itemIndex = 0) => api.viewOf(config,
      stageIndex ?? (itemIndex === (layout.itemIndex?.() || 0) ? layout.stageIndex?.() || 0 : 0), itemIndex);
    let displayed = null;
    const notify = (state) => {
      const current = state.items[state.current];
      if (layout.debug && current) {
        const modes = { normal: "长按推进", band: "点按突破", grace: "出口宽松期", after: "正常结算" };
        const info = run.readout();
        const offset = info.offset ? (info.offset > 0 ? "+" : "") + (info.offset*100).toFixed(1) + "%" : "基础";
        debug.textContent = "实时难度  " + (info.enabled ? offset : "未启用") +
          (info.window == null ? "" : " · 刚好区 " + Math.round(info.window*1000) + " ms") +
          (info.reason ? "\n" + info.reason : "") + "\n速度公式  v(t) = " + info.formula +
          "\nt = " + info.elapsed.toFixed(3) + " 秒（累计曲线时间） · " + (current.pressAt == null ? "等待按下" : modes[current.mode]) +
          "\n曲线 " + current.speed.toFixed(2) + " · 实际 " + current.actualSpeed.toFixed(2) + " %/秒" +
          "\n当前量 " + current.quantity.toFixed(2) + " / " + current.capacity + " · 储存量 " + current.storage.toFixed(2);
      }
      const settled = state.items.findLast(item => item.result)?.result;
      if (settled && settled !== displayed) {
        displayed = settled;
        const last = run.data().results.at(-1);
        layout.difficultyReport?.({ landing: settled.landing,
          report: last?.adjustments[last.state.stageIndex],
          average: last?.state.average, correction:last?.state.correction });
      }
      if (state.result) {
        const result = state.result;
        const labels = { low: "未达到", pass: "刚好", high: "超过" };
        const details = run.data().results.map(({ state }, index) =>
          (result.total > 1 ? (index + 1) + ". " : "") +
          (labels[state.result.grade] || "操作中止") + " · " + state.result.progress.toFixed(1) + "%" + (state.result.landing ? " · " + state.result.landing.score + " 分" : ""));
        outcome.textContent = result.reason === "cancelled" ? "操作中止" : result.total === 1 ? details[0] :
          (result.passed ? "整体成功" : "整体失败") + " · 刚好 " + result.passes + "/" + result.total + "\n" + run.data().results.map(({ state }, index) => (index + 1) + ". " + labels[state.result.grade] + " " + (state.result.landing?.score ?? "—")).join("　");
      }
      return state;
    };
    const runtime = {
      update: (time) => notify(run.update(time)),
      input(type, time) {
        if (type === "press" && (run.data().records[0].state.pressAt == null || (api.activeItems(config).length === 1 && run.data().state.result))) {
          config = readConfig();
          feedbackConfig = structuredClone(config);
          run = start(time);
          outcome.textContent = "";
        }
        return notify(run.input(type, time));
      },
    };
    const wrapper = stage.ownerDocument.createElement("div");
    const outcome = stage.ownerDocument.createElement("output");
    outcome.className = "gameplay-charge-result";
    if (api.activeItems(config).length > 1) {
      outcome.style.height = "3.4em";
      outcome.style.whiteSpace = "pre-line";
    }
    outcome.setAttribute("aria-live", "polite");
    const debug = stage.ownerDocument.createElement("output");
    const idleDebug = () => {
      const selected = api.stageOf(config, layout.stageIndex?.() || 0, layout.itemIndex?.() || 0);
      debug.textContent = "实时难度  " + (selected.difficulty?.enabled ? "待开始" : "未启用") + "\n速度公式  v(t) = " + api.speedFormula(selected.curve) + "\n等待按下";
    };
    debug.style.cssText = "display:block;min-height:4em;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere;padding:4px 6px;background:#151c24;font-size:.82em;line-height:1.25";
    if (layout.debug) idleDebug();
    stage.replaceChildren(wrapper, outcome, ...(layout.debug ? [debug] : []));
    const repaint = mountGameplayCharge(wrapper, redraw, { ...layout, runtime, tracks: (item, phase, channel) => chargeFeedbackTracks(feedbackConfig,item,phase,channel), itemCount: api.activeItems(config).length });
    return { repaint, previewFeedback: repaint.previewFeedback, resetDifficulty: () => difficulty.reset(layout.sampleId ?? null), reset() {
      repaint.clearInput();
      config = readConfig();
      run = start(performance.now());
      outcome.textContent = "";
      if (layout.debug) idleDebug();
      repaint();
    }, data: () => run.data() };
  }

  function chargeOutcome(model, heldSeconds) {
    return heldSeconds < model.yellow ? "low" : heldSeconds < model.red ? "pass" : "high";
  }

  function chargeMeter(config = {}) {
    const number = (key, fallback, min, max) => {
      const value = Number(config[key] ?? fallback);
      return Math.min(max, Math.max(min, Number.isFinite(value) ? value : fallback));
    };
    const scale = number("scale", 2, 0.4, 15);
    const legacyYellow = number("yellow", 0.65, 0.1, scale - 0.2);
    const legacyRed = number("red", 1.25, legacyYellow + 0.1, scale - 0.1);
    const yellowPercent = number("yellowPercent", legacyYellow / scale * 100, 1, 98);
    const redPercent = number("redPercent", legacyRed / scale * 100, yellowPercent + 1, 99);
    const yellow = scale * (yellowPercent / 100);
    const red = scale * (redPercent / 100);
    const color = (key, fallback) => /^#[a-f0-9]{6}$/i.test(config[key] || "") ? config[key] : fallback;
    const trackStyle = [
      "--charge-width:" + number("width", 64, 20, 96) + "%",
      "--charge-dark:" + number("darkBrightness", 28, 0, 100) + "%",
      "--charge-bright:" + number("brightBrightness", 100, 0, 100) + "%",
      "--charge-height:" + number("height", 14, 6, 36) + "px",
      "--charge-design-height:" + number("height", 14, 6, 36),
      "--charge-yellow:" + yellowPercent + "%",
      "--charge-red:" + redPercent + "%",
      "--charge-low:" + color("yellowColor", "#f4cb58"),
      "--charge-good:" + color("green", "#61d990"),
      "--charge-high:" + color("redColor", "#f36b73"),
    ].join(";");
    const style = "left:" + number("x", 50, 0, 100) + "%;top:" + number("y", 52, 0, 100) + "%;--charge-angle:" + number("angle", 0, 0, 360) + "deg;" + trackStyle;
    return { scale, yellow, red, yellowPercent, redPercent, style, trackStyle, variant: config.variant === "flat" ? "flat" : "rounded" };
  }

  function paintSurface(canvas, options = {}) {
    const limit = (value, fallback, min, max) => Math.max(min, Math.min(max, Number.isFinite(Number(value)) && value != null ? Number(value) : fallback));
    const rect = canvas.getBoundingClientRect();
    const width = canvas.width = 320;
    const height = canvas.height = Math.max(1, Math.round(width * (rect.height / rect.width || 16 / 9)));
    const ctx = canvas.getContext("2d");
    const mask = canvas.ownerDocument.createElement("canvas");
    mask.width = width;
    mask.height = height;
    const region = mask.getContext("2d", { willReadFrequently: true });
    const columns = Math.ceil(width / 4);
    const rows = Math.ceil(height / 4);
    const eligible = new Uint8Array(columns * rows);
    const touched = new Uint8Array(eligible.length);
    let covered = 0;
    let area = 0;
    let ready = !options.mask;
    const pending = [];
    const brush = width * limit(options.brush, 12, 2, 50) / 200;
    const variation = limit(options.variation, 25, 0, 75) / 100;
    const color = /^#[a-f0-9]{6}$/i.test(options.color || "") ? options.color : "#df446e";
    const fade = limit(options.fade, 2, 0, 30);
    canvas.style.opacity = limit(options.opacity, 85, 5, 100) / 100;
    const loadImage = (value, onLoad, onError) => {
      if (!/^data:image\/(png|webp|jpeg);base64,/i.test(value || "")) {
        onError?.();
        return;
      }
      const img = new Image();
      img.onload = () => onLoad(img);
      img.onerror = () => onError?.();
      img.src = value;
    };
    const refreshMask = () => {
      area = 0;
      const pixels = region.getImageData(0, 0, width, height).data;
      for (let row = 0; row < rows; row++) for (let col = 0; col < columns; col++) {
        const px = Math.min(width - 1, col * 4 + 2);
        const py = Math.min(height - 1, row * 4 + 2);
        const index = row * columns + col;
        eligible[index] = pixels[(py * width + px) * 4 + 3] >= 48 ? 1 : 0;
        area += eligible[index];
      }
    };
    const fillRegion = () => {
      const x = options.restricted ? width * limit(options.x, 15, 0, 95) / 100 : 0;
      const y = options.restricted ? height * limit(options.y, 20, 0, 95) / 100 : 0;
      const w = options.restricted ? width * limit(options.w, 70, 5, 100) / 100 : width;
      const h = options.restricted ? height * limit(options.h, 60, 5, 100) / 100 : height;
      region.clearRect(0, 0, width, height);
      region.fillRect(x, y, w, h);
      refreshMask();
    };

    let brushImage;
    let brushPixels;
    let textureReady = !options.texture;
    loadImage(options.texture, (image) => {
      const sample = canvas.ownerDocument.createElement("canvas");
      sample.width = sample.height = 32;
      const brushContext = sample.getContext("2d", { willReadFrequently: true });
      brushContext.drawImage(image, 0, 0, 32, 32);
      brushPixels = brushContext.getImageData(0, 0, 32, 32).data;
      brushImage = image;
      textureReady = true;
    }, () => { textureReady = true; });
    function stamp(x, y, radius) {
      if (brushImage) ctx.drawImage(brushImage, x - radius, y - radius, radius * 2, radius * 2);
      else {
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let row = Math.max(0, Math.floor((y - radius) / 4)); row < rows && row * 4 < y + radius; row++) {
        for (let col = Math.max(0, Math.floor((x - radius) / 4)); col < columns && col * 4 < x + radius; col++) {
          const index = row * columns + col;
          const dx = col * 4 + 2 - x;
          const dy = row * 4 + 2 - y;
          if (!eligible[index] || touched[index] || Math.abs(dx) >= radius || Math.abs(dy) >= radius) continue;
          if (brushPixels) {
            const u = Math.floor((dx / radius + 1) * 16);
            const v = Math.floor((dy / radius + 1) * 16);
            if (brushPixels[(v * 32 + u) * 4 + 3] < 48) continue;
          } else if (dx * dx + dy * dy > radius * radius) continue;
          touched[index] = 1;
          covered++;
        }
      }
    }
    function draw(from, to) {
        if (!ready) {
          if (pending.length < 256) pending.push([from, to]);
          return;
        }
        const count = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, brush * 0.27)));
        for (let i = 1; i <= count; i++) {
          stamp(from.x + (to.x - from.x) * i / count, from.y + (to.y - from.y) * i / count,
            brush * (1 + (Math.random() * 2 - 1) * variation));
        }
        ctx.save();
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask, 0, 0);
        ctx.restore();
    }

    const splashes = [];
    function splash(point) {
      if (!ready || !textureReady) return false;
      const { x, y } = point;
      const px = Math.floor(x), py = Math.floor(y);
      if (px < 0 || px >= width || py < 0 || py >= height || region.getImageData(px, py, 1, 1).data[3] < 48) return false;
      const radius = brush * (1 + (Math.random() * 2 - 1) * variation);
      const extent = Math.ceil(radius * 1.85);
      const left = Math.floor(x) - extent, top = Math.floor(y) - extent;
      const image = canvas.ownerDocument.createElement("canvas");
      image.width = image.height = extent * 2 + 2;
      const ink = image.getContext("2d", { willReadFrequently: true });
      const cx = x - left, cy = y - top;
      const rotation = (Math.random() * 2 - 1) * limit(options.angleVariation, 30, 0, 180) * Math.PI / 180;
      ink.save();
      ink.translate(cx, cy);
      ink.rotate(rotation);
      const points = Array.from({ length: 16 }, (_, i) => {
        const angle = i * Math.PI / 8;
        const r = radius * (.65 + Math.random() * .54);
        return [Math.cos(angle) * r * 1.12, Math.sin(angle) * r * .83];
      });
      ink.fillStyle = color;
      ink.beginPath();
      const previous = points.at(-1);
      ink.moveTo((previous[0] + points[0][0]) / 2, (previous[1] + points[0][1]) / 2);
      for (const [index, [sx, sy]] of points.entries()) {
        const next = points[(index + 1) % points.length];
        ink.quadraticCurveTo(sx, sy, (sx + next[0]) / 2, (sy + next[1]) / 2);
      }
      ink.closePath();
      ink.fill();
      for (let i = 0; i < 7; i++) {
        const angle = (i + Math.random()) * Math.PI * 2 / 7;
        const distance = radius * (1.05 + Math.random() * .52);
        const droplet = radius * (.055 + Math.random() * .14);
        ink.beginPath();
        ink.ellipse(Math.cos(angle) * distance, Math.sin(angle) * distance, droplet * 1.35, droplet, angle, 0, Math.PI * 2);
        ink.fill();
      }
      if (brushImage) {
        ink.globalCompositeOperation = "source-in";
        ink.drawImage(brushImage, -extent, -extent, extent * 2, extent * 2);
      }
      ink.restore();
      ink.globalCompositeOperation = "destination-in";
      ink.drawImage(mask, -left, -top);
      const pixels = ink.getImageData(0, 0, image.width, image.height).data;
      for (let row = Math.max(0, Math.floor(top / 4)); row < rows && row * 4 + 2 < top + image.height; row++) {
        for (let col = Math.max(0, Math.floor(left / 4)); col < columns && col * 4 + 2 < left + image.width; col++) {
          const index = row * columns + col, sx = col * 4 + 2 - left, sy = row * 4 + 2 - top;
          if (!eligible[index] || touched[index] || sx < 0 || sy < 0 || pixels[(sy * image.width + sx) * 4 + 3] < 48) continue;
          touched[index] = 1;
          covered++;
        }
      }
      if (fade) {
        if (splashes.length >= 160) splashes.shift();
        splashes.push({ image, left, top, age: 0 });
      }
      ctx.drawImage(image, left, top);
      return true;
    }

    function prepare(image) {
      if (image) {
        region.drawImage(image, 0, 0, width, height);
        refreshMask();
      }
      if (!area) {
        if (options.mask) options.onMaskFallback?.(image ? "empty" : "unreadable");
        fillRegion();
      }
      ready = true;
      for (const [from, to] of pending) draw(from, to);
      pending.length = 0;
    }
    if (options.mask) loadImage(options.mask, prepare, () => prepare());
    else prepare();

    return {
      isReady: () => ready && textureReady,
      point(event) {
        const bounds = canvas.getBoundingClientRect();
        return { x: (event.clientX - bounds.left) * width / bounds.width, y: (event.clientY - bounds.top) * height / bounds.height };
      },
      draw,
      splash,
      tickSplashes(dt) {
        if (!fade || !splashes.length) return;
        ctx.clearRect(0, 0, width, height);
        ctx.save();
        for (let i = 0; i < splashes.length; i++) {
          const splat = splashes[i];
          splat.age += dt;
          if (splat.age >= fade) continue;
          ctx.globalAlpha = 1 - splat.age / fade;
          ctx.drawImage(splat.image, splat.left, splat.top);
        }
        ctx.restore();
        while (splashes[0]?.age >= fade) splashes.shift();
      },
      tick(dt) {
        if (!fade) return;
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.globalAlpha = 1 - Math.exp(-4.6 * dt / fade);
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      },
      progress: () => area ? 100 * covered / area : 0,
    };
  }

  function paintPrompt(settings = {}) {
    const text = settings.markerText?.trim() || "";
    const hasImage = /^data:image\/(png|webp|jpeg);base64,/i.test(settings.markerImage || "");
    if (!text && !hasImage && !settings.markerOutline) return null;
    const number = (key, fallback, min, max) => {
      const value = Number(settings[key] ?? fallback);
      return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
    };
    const px = (value) => "calc(" + value + " * 100cqw / 390)";
    const prompt = document.createElement("div");
    prompt.style.display = "contents";
    const root = document.createElement("div");
    root.dataset.paintPromptLabel = "";
    root.className = "qte-paint-marker paint-preview-marker";
    root.style.cssText = "position:absolute;transform:translate(-50%,-50%);text-align:center;pointer-events:none;z-index:3;overflow:visible";
    root.style.left = number("markerX", 50, 0, 100) + "%";
    root.style.top = number("markerY", 42, 0, 100) + "%";
    root.style.width = number("markerSize", 20, 5, 60) + "%";
    if (settings.markerOutline) {
      const outline = document.createElement("span");
      outline.setAttribute("aria-hidden", "true");
      outline.dataset.paintPromptOutline = "";
      outline.style.cssText = "position:absolute;transform:translate(-50%,-50%);box-sizing:border-box;pointer-events:none;z-index:2";
      outline.style.left = number("markerOutlineX", number("markerX", 50, 0, 100), 0, 100) + "%";
      outline.style.top = number("markerOutlineY", number("markerY", 42, 0, 100), 0, 100) + "%";
      outline.style.width = number("markerOutlineWidth", 26, 5, 100) + "cqw";
      outline.style.height = "min(100%, " + px(number("markerOutlineHeight", 60, 12, 1600)) + ")";
      outline.style.borderStyle = "dashed";
      outline.style.borderWidth = px(number("markerOutlineStroke", 2, 1, 12));
      outline.style.borderColor = settings.markerOutlineColor || "#ffffff";
      outline.style.borderRadius = px(number("markerOutlineRadius", 10, 0, 60));
      prompt.append(outline);
    }
    if (hasImage) {
      const image = document.createElement("img");
      image.src = settings.markerImage;
      image.alt = "";
      image.style.cssText = "position:relative;display:block;width:100%;height:auto";
      root.append(image);
    }
    if (text) {
      const label = document.createElement("span");
      label.textContent = text;
      label.style.cssText = "position:relative;display:inline-block;max-width:100%;overflow-wrap:anywhere;box-sizing:border-box";
      label.style.fontSize = px(number("markerFontSize", 16, 8, 64));
      label.style.color = settings.markerTextColor || "#ffffff";
      label.style.fontFamily = { system: "system-ui, sans-serif", serif: "serif", rounded: '"Microsoft YaHei", sans-serif', mono: "monospace" }[settings.markerFont] || "";
      if (["solid", "dashed"].includes(settings.markerTextFrame)) {
        label.style.padding = px(5) + " " + px(8);
        label.style.borderStyle = settings.markerTextFrame;
        label.style.borderColor = settings.markerTextFrameColor || "#ffffff";
        label.style.borderWidth = px(number("markerTextFrameStroke", 1, 1, 8));
        label.style.borderRadius = px(number("markerTextFrameRadius", 6, 0, 40));
      }
      root.append(label);
      const sway = number("markerSway", 0, 0, 15);
      if (sway && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        label.animate([0, -sway, 0, sway, 0].map((angle) => ({ transform: "rotate(" + angle + "deg)" })),
          { duration: 1600, iterations: Infinity, easing: "ease-in-out" });
      }
    }
    if (hasImage || text) prompt.append(root);
    return prompt;
  }

  function paintTimer(settings = {}) {
    const bound = (value, fallback, min, max) => {
      const number = Number(value ?? fallback);
      return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    const track = document.createElement("div");
    const fill = document.createElement("div");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "涂抹剩余时间");
    track.style.cssText = "position:absolute;left:50%;transform:translateX(-50%);overflow:hidden;pointer-events:none;z-index:2";
    track.style.left = bound(settings.timerX, 50, 0, 100) + "%";
    track.style.bottom = bound(settings.timerBottom, 10, 0, 92) + "%";
    track.style.width = bound(settings.timerWidth, 70, 10, 100) + "%";
    track.style.height = bound(settings.timerHeight, 1.2, 0.4, 8) + "%";
    track.style.borderRadius = bound(settings.timerRadius, 50, 0, 50) + "px";
    fill.style.cssText = "width:100%;height:100%;border-radius:inherit";
    for (const [element, color, image] of [
      [track, settings.timerTrackColor || "#292536", settings.timerTrackImage],
      [fill, settings.timerFillColor || "#ed9e16", settings.timerFillImage],
    ]) {
      element.style.backgroundColor = color;
      if (/^data:image\/(png|webp|jpeg);base64,[a-z0-9+/=]+$/i.test(image || "")) {
        element.style.backgroundImage = 'url("' + image + '")';
        element.style.backgroundSize = "100% 100%";
      }
    }
    track.append(fill);
    function update(fraction) {
      const percent = Math.round(bound(fraction, 1, 0, 1) * 1000) / 10;
      fill.style.clipPath = "inset(0 " + (100 - percent) + "% 0 0)";
      track.setAttribute("aria-valuenow", String(Math.round(percent)));
    }
    update(1);
    return { track, update };
  }

  return {
    paintPrompt,
    paintTimer,
    paintSurface,
    chargeMeter,
    prepareVideoFrame,
    chargeTailBackgroundEnabled: false,
    gameplaySamples,
    storeGameplaySample, removeGameplaySample,
    chargeFeedbackTracks, chargeFeedbackBoundary, chargeFeedbackTier, chargeFeedbackPreviewLanding, feedbackCutDefaults, mountSingleCharge,
    chargeOutcome,
    chargeLayers,
    paintChargeAppearance,
    paintChargeShake,
    rewardEffects,
    godotEffectPack,
    rewardShapePath,
    playInteractionReward,
    interactionLayout,
    railBars,
    readEditorSnapshot,
    readSnapshotMedia,
    writeEditorSnapshot,
    fitGameFrame,
    railGroupDelay,
    buildStory,
    coverButtonLayout,
    releaseProject,
    restoreChapterAssignments,
    restoreN35Playback,
    customizeHtml,
    storyScript,
    mediaPath,
    parseExpr,
    conditionFrom,
  };
});
