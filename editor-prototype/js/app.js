/**
 * 通用影游编辑器 · 本地界面原型
 * 数据保存在 localStorage；本地导入的视频 Blob 存在 IndexedDB。
 * 没有后端，也不会写工程目录。
 */
(function () {
  "use strict";

  const activity = window.FMVActivity.create("editor");
  let P = null;

  const MEDIA_DB = "fmv.editor.media";
  const MEDIA_STORE = "files";
  let mediaDbPromise = null;

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const NODE_W = 236;
  const NODE_H = 108;

  const QTE_GESTURES = { tap: "点击", charge: "长按", timing: "游标判定", paint: "涂抹", rail: "拖动" };
  const LEGACY_GESTURES = { repeat: "连点（旧版）", hold: "长按（旧版）", drag: "拖放（旧版）" };
  const TYPE_LABEL = { scene: "SCENE", choice: "CHOICE", qte: "互动节点", ending: "ENDING", if: "IF", switch: "SWITCH", branch_end: "BRANCH END" };
  const PLAYTEST_VISITED_KEY = "fmv.visited.sceneIds.v2";
  let playtestVisited = new Set();
  try {
    const saved = JSON.parse(localStorage.getItem(PLAYTEST_VISITED_KEY) || "[]");
    if (Array.isArray(saved)) playtestVisited = new Set(saved);
  } catch (_) {}

  function savePlaytestVisited() {
    try {
      localStorage.setItem(PLAYTEST_VISITED_KEY, JSON.stringify([...playtestVisited]));
    } catch (_) {}
  }

  function markPlaytestVisited(id) {
    const node = getNode(id);
    if (!node || node.type !== "scene" || playtestVisited.has(id)) return;
    playtestVisited.add(id);
    savePlaytestVisited();
  }
  const STATUS_LABEL = { approved: "已通过", review: "待审", draft: "草稿", blocked: "阻塞", todo: "待补" };
  const ASSET_LABEL = { video: "视频", image: "图片", font: "字体", audio: "音频", ui: "UI" };

  const state = {
    view: "story",
    selectedNode: null,
    selectedAsset: null,
    activeChapter: null,
    inspectorTab: "node",
    menuOpenedAt: 0,
    zoom: 0.72,
    pan: { x: 40, y: 100 },
    sideQuery: "",
    assetType: "all",
    assetQuery: "",
    playtest: null,
    playtestAdvancing: false,
    connect: null,
    newNodeChapter: null,
    newNodePosition: null,
    choiceSkinNode: null,
    inspectorNodeId: null,
    dbTimer: 0,
    dbSaving: false,
    assetDeleting: false,
    dbDirty: false,
    pendingSave: null,
    nextSourceId: null,
    nextPort: null,
    nextPosition: null,
    nextMenuOpenedAt: 0,
    addCounter: 1,
    chapterCounter: 1,
    importCounter: 1,
    builds: [],
    dirtyTimer: 0,
  };

  const drag = { node: null, pan: null };

  // ------------------------------------------------------------- bootstrap

  document.addEventListener("DOMContentLoaded", init);

  const EDITOR_FONT_SCALE_KEY = "fmv.editor.font-scale";

  function editorFontScale() {
    try {
      const value = Number(localStorage.getItem(EDITOR_FONT_SCALE_KEY) || 100);
      return Number.isFinite(value) ? Math.max(85, Math.min(150, value)) : 100;
    } catch (_) { return 100; }
  }

  function applyEditorFontScale(percent) {
    document.documentElement.style.setProperty("--editor-font-scale", percent / 100);
  }

  const EDITOR_BACKGROUND_KEY = "fmv.editor.background";

  function editorBackground() {
    try {
      const value = localStorage.getItem(EDITOR_BACKGROUND_KEY);
      if (/^#[0-9a-f]{6}$/i.test(value || "")) return value;
    } catch (_) {}
    return "#181818";
  }

  function applyEditorBackground(color) {
    document.documentElement.style.setProperty("--editor-background", color);
  }

  async function init() {
    applyEditorBackground(editorBackground());
    applyEditorFontScale(editorFontScale());
    let loaded = null;
    let fromDatabase = false;
    try {
      const response = await fetch("/api/project", { cache: "no-store" });
      if (response.ok) {
        const remote = await response.json();
        if (remote && remote.meta && Array.isArray(remote.nodes)) {
          loaded = remote;
          fromDatabase = true;
        }
      } else if (response.status !== 404) {
        activity.record("warn", "读取 Oracle 工程失败", "HTTP " + response.status);
      }
    } catch (_) {
      activity.record("warn", "Oracle 请求失败，尝试读取浏览器快照");
    }
    const local = await loadProject();
    if (local?.pendingSave && (!loaded || local.meta.id === loaded.meta.id)) {
      state.pendingSave = local.pendingSave;
      loaded = local;
      fromDatabase = false;
    }
    if (!loaded) loaded = local;
    P = loaded || createBlankProject();
    const hadChapterRecovery = P.meta.chapterOneRestored;
    arrangeChapters();
    const restoredN35 = window.FMVDemoBuild.restoreN35Playback(P);
    activity.record("info", "打开工程", fromDatabase ? "Oracle" : loaded ? "浏览器快照" : "空白工程");
    normalizeLegacySceneDurations();
    await hydrateLocalAssets();
    const cached = await saveProject();
    state.selectedNode =
      (P.nodes.find((n) => n.id === P.meta.settings.entry) || P.nodes[0] || {}).id || null;
    state.activeChapter =
      (selectedNode() && selectedNode().chapter) || (P.chapters[0] && P.chapters[0].id) || null;
    const firstAsset = P.assets.find((a) => a.type === "video");
    state.selectedAsset = firstAsset ? firstAsset.id : null;
    $("#project-title").textContent = P.meta.title;
    document.title = P.meta.title + " · 影游编辑器";
    bindGlobal();
    getMediaBlob("video-directory:" + P.meta.id).then((directory) => {
      if (directory?.kind === "directory" && !boundVideoFolder) watchVideoFolder(directory);
    });
    switchView("story", true);
    if (cached) setSaveStatus(fromDatabase ? "已从 Oracle 加载" : "已保存到本地", false);
    requestAnimationFrame(() => {
      if (P.nodes.length) fitView();
      else applyTransform();
    });
    if (restoredN35 || (!hadChapterRecovery && P.meta.chapterOneRestored)) markDirty();
    if (state.pendingSave) scheduleDbSave(0);
    else syncLocalToDatabase();
  }

  async function syncLocalToDatabase() {
    try {
      const current = await fetch("/api/project");
      if (current.status === 404 && P.nodes.length) {
        const saved = await fetch("/api/project", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(serializeProject()),
        });
        if (saved.ok) toast("当前工程已写入 Oracle 测试数据");
      }
    } catch (_) {
      /* API unavailable: local editor still works */
    }
  }

  // ------------------------------------------------------------- persistence

  function createBlankProject() {
    return {
      meta: {
        id: "untitled",
        title: "未命名影游项目",
        subtitle: "",
        version: "0.1.0",
        updatedAt: new Date().toISOString(),
        schemaVersion: 1,
        settings: { resolution: "1920 × 1080", fps: 24, entry: "", aspect: "16:9" },
      },
      chapters: [],
      variables: [],
      fields: [],
      endings: [],
      assets: [],
      nodes: [],
    };
  }

  async function loadProject() {
    try {
      const data = await window.FMVDemoBuild.readEditorSnapshot();
      if (!data || !data.meta || !Array.isArray(data.nodes)) return null;
      data.chapters = data.chapters || [];
      data.assets = data.assets || [];
      data.endings = data.endings || [];
      data.variables = data.variables || [];
      data.fields = data.fields || [];
      if (!data.fields.length && data.variables.length) {
        data.fields = data.variables.map((variable) => ({
          id: variable.name,
          label: variable.name,
          type: variable.type === "int" ? "number" : variable.type === "bool" ? "boolean" : variable.type === "enum" ? "enum" : "text",
          default: variable.default,
          options: variable.values || [],
        }));
      }
      data.meta.settings = data.meta.settings || {};
      return data;
    } catch (_) {
      return null;
    }
  }

  function serializeProject() {
    const clone = JSON.parse(JSON.stringify(P));
    delete clone.pendingSave;
    clone.meta.updatedAt = new Date().toISOString();
    clone.assets = (clone.assets || []).map((asset) => {
      if (asset.local) {
        delete asset.file;
      }
      return asset;
    });
    return clone;
  }

  async function saveProject() {
    try {
      const snapshot = serializeProject();
      if (state.pendingSave) snapshot.pendingSave = state.pendingSave;
      const location = await window.FMVDemoBuild.writeEditorSnapshot(snapshot, getMediaBlob);
      setSaveStatus(location === "disk" ? "已保存到本地磁盘" :
        location === "both" ? "已保存并备份到磁盘" : "已保存到浏览器", false);
      return true;
    } catch (err) {
      setSaveStatus("保存未完成，可导出工程包", true);
      toast("保存未完成。当前编辑仍保留，请使用「导出工程包」备份。");
      return false;
    }
  }

  function setSaveStatus(text, dirty) {
    const el = $("#save-state");
    if (!el) return;
    el.classList.toggle("is-dirty", Boolean(dirty));
    el.querySelector("span").textContent = text;
  }

  async function saveToDatabase() {
    const pending = state.pendingSave;
    saveProject();
    clearTimeout(state.dbTimer);
    setSaveStatus("正在保存到 Oracle…", true);
    try {
      const res = await fetch("/api/project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(serializeProject()),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      acknowledgeSave(pending);
      setSaveStatus("已保存到 Oracle", false);
      activity.record("info", "手动保存到 Oracle");
      toast("已保存到 Oracle 数据库");
    } catch (error) {
      setSaveStatus("Oracle 保存失败", true);
      activity.record("error", "手动保存 Oracle 失败", oracleErrorCode(error.message));
      toast("Oracle 保存失败：" + (error.message || error));
    }
  }

  async function loadFromDatabase() {
    setSaveStatus("正在读取 Oracle…", true);
    try {
      const res = await fetch("/api/project");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "数据库中没有工程");
      P = data;
      P.fields = P.fields || [];
      P.assets = P.assets || [];
      P.endings = P.endings || [];
      P.chapters = P.chapters || [];
      P.nodes = P.nodes || [];
      state.pendingSave = null;
      if (!await saveProject()) return;
      closeModal();
      toast("已从 Oracle 加载工程");
      location.reload();
    } catch (error) {
      setSaveStatus("Oracle 读取失败", true);
      toast("Oracle 读取失败：" + (error.message || error));
    }
  }

  function openMediaDB() {
    if (mediaDbPromise) return mediaDbPromise;
    mediaDbPromise = new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("no indexeddb"));
      const req = indexedDB.open(MEDIA_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error("indexeddb error"));
    });
    return mediaDbPromise;
  }

  async function putMediaBlob(id, file) {
    try {
      const db = await openMediaDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE, "readwrite");
        tx.objectStore(MEDIA_STORE).put(file, id);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function deleteMediaBlob(id) {
    const db = await openMediaDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      tx.objectStore(MEDIA_STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onabort = tx.onerror = () => reject(tx.error);
    });
  }

  async function getMediaBlob(id) {
    try {
      const db = await openMediaDB();
      const blob = await new Promise((resolve, reject) => {
        const tx = db.transaction(MEDIA_STORE, "readonly");
        const req = tx.objectStore(MEDIA_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
      if (blob) return blob;
    } catch (_) {}
    return window.FMVDemoBuild.readSnapshotMedia(id).catch(() => null);
  }

  async function hydrateLocalAssets() {
    for (const asset of P.assets || []) {
      if (!asset.local) continue;
      if (asset.file && asset.file.indexOf("blob:") === 0) continue;
      const blob = await getMediaBlob(asset.id);
      if (blob) {
        asset.file = URL.createObjectURL(blob);
      } else {
        asset.missing = true;
      }
    }
  }

  function bindGlobal() {
    document.addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-button-sound]");
      if (!button) return;
      event.preventDefault();
      openButtonSoundLibrary(button.closest("label")?.querySelector("input[type=file]"));
    });
    document.addEventListener("click", onGlobalClick);
    document.addEventListener("keydown", onKeyDown);

    $("#sidebar").addEventListener("click", onSidebarClick);
    $("#sidebar").addEventListener("input", onSidebarInput);
    $("#journal-panel").addEventListener("click", (event) => {
      const entry = event.target.closest("[data-journal-catalog]");
      if (entry) {
        state.journalCatalog = entry.dataset.journalCatalog;
        renderJournalPanel();
      } else if (state.journalCatalog && !event.target.closest("button, input, select, textarea, label")) {
        state.journalCatalog = null;
        renderJournalPanel();
      }
    });
    $("#journal-panel").addEventListener("input", (event) => {
      const input = event.target;
      const key = input.dataset.journalAppearance;
      if (!key) return;
      const style = P.meta.settings.journalAppearance ||= {};
      style[key] = key === "fit" ? input.value : Number(input.value);
      const frame = $("#journal-panel .journal-panel-frame");
      if (!frame) { markDirty(); return; }
      frame.style.setProperty("--journal-image-fit", style.fit || "contain");
      frame.style.setProperty("--journal-image-opacity", (style.opacity ?? 100) / 100);
      frame.style.setProperty("--journal-image-width", (style.width ?? 100) + "%");
      markDirty();
    });

    const chapterSelect = $("#chapter-select");
    if (chapterSelect) {
      chapterSelect.addEventListener("change", () => centerChapter(chapterSelect.value));
    }

    const openPalette = (e) => {
      if (e.target.closest(".node-card") || e.target.closest(".canvas-toolbar") ||
          e.target.closest(".canvas-hint") ||
          e.target.closest(".chapter-frame-head")) return;
      onPointerUp(e);
      const point = clientToWorld(e.clientX, e.clientY);
      openNodeMenuAt(e.clientX, e.clientY, point.x, point.y, state.activeChapter);
    };

    $("#canvas-viewport").addEventListener("dblclick", openPalette);
    $("#canvas-viewport").addEventListener("click", (e) => {
      if (e.detail === 2) openPalette(e);
    });

    const chapterLayer = $("#chapter-layer");
    if (chapterLayer) {
      chapterLayer.addEventListener("change", (event) => {
        const input = event.target;
        const chapter = P.chapters.find((item) => item.id === input.dataset.chapterName);
        if (!chapter) return;
        chapter.title = input.value.trim() || chapter.title;
        input.value = chapter.title;
        markDirty();
        renderTop();
        renderInspector();
      });
      chapterLayer.addEventListener("click", (e) => {
        const head = e.target.closest(".chapter-frame-head");
        const frame = head ? head.closest("[data-chapter-frame]") : null;
        if (!frame) return;
        e.stopPropagation();
        closeNodeMenu();
        state.activeChapter = frame.dataset.chapterFrame;
        renderTop();
      });
    }

    const nodeLayer = $("#node-layer");
    nodeLayer.addEventListener("pointerdown", onNodePointerDown);
    nodeLayer.addEventListener("dragstart", (event) => {
      const card = event.target.closest("[data-affection-event], [data-scene-journal], [data-detached-event]");
      const id = card?.dataset.affectionEvent || card?.dataset.sceneJournal || card?.dataset.detachedEvent;
      if (!id) return;
      onPointerUp(event);
      event.dataTransfer.setData("application/x-fmv-event", id);
    });
    const canvas = $("#canvas-viewport");
    canvas.addEventListener("dragover", (event) => {
      if (event.dataTransfer.types.includes("application/x-fmv-event")) event.preventDefault();
    });
    canvas.addEventListener("drop", (event) => {
      const id = event.dataTransfer.getData("application/x-fmv-event");
      if (!id) return;
      const card = event.target.closest(".node-card");
      const target = card && getNode(card.dataset.node);
      if (card && target?.type !== "scene") return;
      event.preventDefault();
      const detached = P.meta.settings.detachedEvents ||= [];
      const loose = detached.find((item) => item.id === id);
      const owner = P.nodes.find((node) => node.affectionEvents?.some((item) => item.id === id) ||
        node.journalEvents?.some((item) => item.id === id));
      const type = loose?.type || (owner?.affectionEvents?.some((item) => item.id === id) ? "affection" : "journal");
      const collection = type === "affection" ? "affectionEvents" : "journalEvents";
      const source = loose ? detached : owner?.[collection];
      if (!source) return;
      const [item] = source.splice(source.findIndex((entry) => entry.id === id), 1);
      if (target) {
        delete item.type;
        delete item.xOnCanvas;
        delete item.yOnCanvas;
        item.at = Math.min(item.at, durationOf(target));
        (target[collection] ||= []).push(item);
        state.selectedNode = target.id;
        state.journalSelection = type === "journal" ? item.id : null;
      } else {
        const point = clientToWorld(event.clientX, event.clientY);
        detached.push({ ...item, type, xOnCanvas: point.x, yOnCanvas: point.y });
      }
      markDirty();
      renderAll();
      if (target && type === "journal") document.getElementById("journal-" + item.id)?.scrollIntoView({ block: "nearest" });
    });
    nodeLayer.addEventListener("click", (event) => {
      const remove = event.target.closest("[data-remove-detached]");
      if (remove) {
        P.meta.settings.detachedEvents = (P.meta.settings.detachedEvents || []).filter((item) => item.id !== remove.dataset.removeDetached);
        markDirty();
        renderCanvas();
        return;
      }
      const journal = event.target.closest("[data-scene-journal]");
      if (journal) {
        openJournalInspector(journal.closest(".node-card").dataset.node, journal.dataset.sceneJournal);
        return;
      }
      const openQte = event.target.closest("[data-scene-qte]");
      if (openQte) {
        selectNode(openQte.dataset.sceneQte, true);
        return;
      }
      const addQte = event.target.closest("[data-scene-qte-add]");
      if (addQte) {
        const scene = getNode(addQte.closest(".node-card").dataset.node);
        const qte = createNodeAt("qte", scene.x + 286, scene.y + 160 + 110 *
          P.nodes.filter((node) => node.type === "qte" && qteHost(node)?.id === scene.id).length);
        qte.qte = { hostSceneId: scene.id, at: 0 };
        markDirty();
        selectNode(qte.id, true);
        renderCanvas();
        return;
      }
      const card = event.target.closest("[data-affection-event]");
      if (!card) return;
      selectNode(card.closest(".node-card").dataset.node, false);
      document.getElementById("affection-" + card.dataset.affectionEvent)?.scrollIntoView({ block: "nearest" });
    });
    $("#canvas-viewport").addEventListener("pointerdown", onCanvasPointerDown);
    $("#canvas-viewport").addEventListener("wheel", onWheel, { passive: false });

    const nodeContextMenu = $("#node-context-menu");
    const copyNodeButton = nodeContextMenu.querySelector("[data-copy-node]");
    $("#node-layer").addEventListener("contextmenu", (event) => {
      const card = event.target.closest(".node-card");
      if (!card) return;
      event.preventDefault();
      closeNodeMenu();
      closeNextTypeMenu();
      copyNodeButton.dataset.copyNode = card.dataset.node;
      nodeContextMenu.hidden = false;
      const rect = nodeContextMenu.getBoundingClientRect();
      nodeContextMenu.style.left = Math.max(0, Math.min(event.clientX, window.innerWidth - rect.width)) + "px";
      nodeContextMenu.style.top = Math.max(0, Math.min(event.clientY, window.innerHeight - rect.height)) + "px";
      copyNodeButton.focus({ preventScroll: true });
    });
    copyNodeButton.addEventListener("click", () => {
      nodeContextMenu.hidden = true;
      const node = getNode(copyNodeButton.dataset.copyNode);
      if (node) duplicateNode(node);
    });
    document.addEventListener("pointerdown", (event) => {
      if (!nodeContextMenu.contains(event.target)) nodeContextMenu.hidden = true;
    });

    document.addEventListener("pointermove", onPointerMove);
    document.addEventListener("pointerup", onPointerUp);

    $("#inspector").addEventListener("pointerdown", startInteractionPreviewDrag);
    $("#inspector").addEventListener("pointerdown", startRotationDial);
    $("#inspector").addEventListener("click", onInspectorClick);
    $("#inspector").addEventListener("input", onInspectorInput);
    $("#inspector").addEventListener("change", onInspectorChange);

    $("#modal-root").addEventListener("click", onModalClick);

    const upload = $("#video-upload");
    upload.addEventListener("change", () => {
      const files = Array.from(upload.files || []);
      upload.value = "";
      importVideos(files);
    });

    const folderUpload = $("#video-folder-upload");
    folderUpload.addEventListener("change", () => {
      const files = Array.from(folderUpload.files || []);
      folderUpload.value = "";
      const entries = files.filter(isVideoFile).map((file) => ({ file, path: file.webkitRelativePath }));
      if (files.length) refreshVideoFolder(files[0].webkitRelativePath.split("/")[0], entries);
    });

    const projectUpload = $("#project-upload");
    projectUpload.addEventListener("change", () => {
      const file = projectUpload.files && projectUpload.files[0];
      projectUpload.value = "";
      if (file) importProjectFile(file);
    });

    const skinUpload = $("#choice-skin-upload");
    if (skinUpload) {
      skinUpload.addEventListener("change", () => {
        const file = skinUpload.files && skinUpload.files[0];
        skinUpload.value = "";
        if (file) importChoiceSkin(file);
      });
    }

    $("#view-assets").addEventListener("input", (e) => {
      if (e.target.id === "asset-search") {
        state.assetQuery = e.target.value;
        renderAssets();
        const input = $("#asset-search");
        if (input) {
          input.focus();
          input.setSelectionRange(input.value.length, input.value.length);
        }
      }
    });

    $("#view-assets").addEventListener("click", (e) => {
      const remove = e.target.closest("[data-delete-video]");
      if (remove) {
        const asset = getAsset(remove.dataset.deleteVideo);
        if (asset && asset.type === "video" && !videoReferences(asset.id).length) confirmDeleteVideo(asset);
        return;
      }
      const chip = e.target.closest("[data-asset-type]");
      if (chip) {
        state.assetType = chip.dataset.assetType;
        renderAssets();
        renderSidebar();
      }
    });

    window.addEventListener("resize", () => {
      if (state.view === "story") applyTransform();
    });
    window.addEventListener("pagehide", saveProject);
    window.addEventListener("beforeunload", saveProject);
  }

  // ------------------------------------------------------------- helpers

  const esc = (value) =>
    String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));

  const fmt = (n, digits) => Number(n || 0).toFixed(digits == null ? 1 : digits);
  const getNode = (id) => P.nodes.find((n) => n.id === id) || null;
  const getAsset = (id) => P.assets.find((a) => a.id === id) || null;
  const getChapter = (id) => P.chapters.find((c) => c.id === id) || null;
  const getClip = (node) => (node && node.clipId ? getAsset(node.clipId) : null);

  function isPortraitMedia(asset) {
    if (!asset) return false;
    const width = Number(asset.width);
    const height = Number(asset.height);
    if (width > 0 && height > 0) return height > width;
    const match = String(asset.resolution || "").match(/(\d+)\s*[×x]\s*(\d+)/);
    return Boolean(match && Number(match[2]) > Number(match[1]));
  }

  function assetThumbnailAttrs(asset, poster) {
    const portrait = asset.type === "video" && isPortraitMedia(asset);
    const width = Number(asset.width);
    const height = Number(asset.height);
    const ratio = portrait && width > 0 && height > 0 ? "--asset-ratio:" + width + "/" + height + ";" : "";
    const background = poster ? "background-image:url(&quot;" + esc(poster) + "&quot;)" : "";
    const style = ratio || background ? ' style="' + ratio + background + '"' : "";
    return ' class="asset-thumb' + (portrait ? " is-portrait" : "") + '"' + style;
  }

  function pointsToNode(node, targetId) {
    if (!node || !targetId) return false;
    return node.next === targetId ||
      node.trueNext === targetId || node.qte?.charge?.overNext === targetId || node.qte?.timeoutNext === targetId || node.qte?.paint?.timeoutNext === targetId || node.qte?.paint?.idleNext === targetId || node.qte?.sources?.some((source) => source.next === targetId) ||
      node.falseNext === targetId ||
      node.defaultNext === targetId ||
      ((node.choice && node.choice.options) || []).some((option) => option.target === targetId) ||
      (node.cases || []).some((item) => item.next === targetId);
  }

  function previousNodeFor(targetId) {
    let id = targetId;
    for (let guard = 0; guard < 30; guard++) {
      const node = P.nodes.find((item) => pointsToNode(item, id));
      if (!node) return null;
      if (getClip(node) || node.type === "scene" || node.type === "ending") return node;
      id = node.id;
    }
    return null;
  }

  function pathFromEntry(targetId) {
    const start = P.meta.settings.entry || (P.nodes[0] && P.nodes[0].id);
    if (!start || !targetId) return [];
    const visited = new Set();
    const walk = (id, path) => {
      if (visited.has(id)) return null;
      visited.add(id);
      const nextPath = path.concat(id);
      if (id === targetId) return nextPath;
      const node = getNode(id);
      if (!node) return null;
      const targets = [];
      if (node.next) targets.push(node.next);
      if (node.trueNext) targets.push(node.trueNext);
      if (node.qte?.timeoutNext) targets.push(node.qte.timeoutNext);
      if (node.qte?.charge?.overNext) targets.push(node.qte.charge.overNext);
      for (const source of node.qte?.sources || []) if (source.next) targets.push(source.next);
      if (node.falseNext) targets.push(node.falseNext);
      if (node.defaultNext) targets.push(node.defaultNext);
      ((node.choice && node.choice.options) || []).forEach((opt) => opt.target && targets.push(opt.target));
      (node.cases || []).forEach((item) => item.next && targets.push(item.next));
      if (node.returnTo) targets.push(node.returnTo);
      for (const next of targets) {
        const result = walk(next, nextPath);
        if (result) return result;
      }
      return null;
    };
    return walk(start, []) || [];
  }

  function playtestTrailFor(targetId) {
    const path = pathFromEntry(targetId);
    const trail = path.length ? path : [targetId];
    const lastChoice = [...trail].reverse().find((id) => {
      const node = getNode(id);
      return node && node.type === "choice";
    }) || null;
    return { trail, lastChoice };
  }
  const statusLabel = (s) => STATUS_LABEL[s] || s || "—";
  const selectedNode = () => getNode(state.selectedNode);

  function nextId(prefix, values) {
    let i = 1;
    const set = new Set(values);
    while (set.has(prefix + i)) i += 1;
    return prefix + i;
  }

  const nextNodeId = () => nextId("n_new_", P.nodes.map((n) => n.id));
  const nextChapterId = () => nextId("ch_", P.chapters.map((c) => c.id));
  const nextEndingId = () => nextId("e_", P.endings.map((e) => e.id));
  const nextClipId = () => nextId("clip_local_", P.assets.map((a) => a.id));

  function nodeCountByChapter(chapterId) {
    return P.nodes.filter((n) => n.chapter === chapterId).length;
  }

  function normalizeLegacySceneDurations() {
    P.nodes.forEach((node) => {
      if (!node.code) node.code = node.id;
      delete node.owner;
      delete node.note;
      delete node.lines;
      if (node.type === "choice") {
        node.in = 0;
        node.out = 0;
        node.clipId = null;
        return;
      }
      if (node.type !== "scene" || !node.clipId) return;
      const asset = P.assets.find((item) => item.id === node.clipId);
      const full = Number(asset && asset.duration) || 0;
      if (full > 8 && Number(node.in) === 0 && Math.abs(Number(node.out) - 8) < 0.02) {
        node.out = full;
      }
    });
  }

  function durationOf(node) {
    if (node && ["choice", "qte"].includes(node.type)) return 0;
    return Math.max(0.1, Number(node.out) - Number(node.in));
  }

  function totalDuration() {
    return P.nodes.reduce((sum, n) => sum + durationOf(n), 0);
  }

  function acknowledgeSave(pending) {
    if (pending && state.pendingSave === pending) {
      state.pendingSave = null;
      saveProject();
    }
  }

  async function saveProjectSetting(key, value) {
    const settings = P.meta.settings;
    const previous = settings[key];
    const priorPending = state.pendingSave;
    const pending = state.pendingSave = String(Date.now()) + ":" + Math.random();
    settings[key] = value;
    if (await saveProject()) {
      scheduleDbSave(0);
      return true;
    }
    if (state.pendingSave === pending) {
      settings[key] = previous;
      state.pendingSave = priorPending;
    }
    return false;
  }

  function markDirty(immediate = false) {
    state.pendingSave = String(Date.now()) + ":" + Math.random();
    setSaveStatus("保存中…", true);
    clearTimeout(state.dirtyTimer);
    if (immediate) {
      saveProject();
      scheduleDbSave(0);
    } else {
      state.dirtyTimer = setTimeout(() => {
        saveProject();
        scheduleDbSave();
      }, 350);
    }
  }

  function scheduleDbSave(delay) {
    state.dbDirty = true;
    clearTimeout(state.dbTimer);
    state.dbTimer = setTimeout(pushProjectToDatabase, delay == null ? 1200 : delay);
  }

  async function pushProjectToDatabase() {
    if (state.dbSaving || state.assetDeleting) return;
    state.dbSaving = true;
    state.dbDirty = false;
    const pending = state.pendingSave;
    try {
      const response = await fetch("/api/project", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(serializeProject()),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Oracle 同步失败");
      acknowledgeSave(pending);
      setSaveStatus("已自动保存到 Oracle", false);
      activity.record("info", "自动保存到 Oracle");
    } catch (error) {
      setSaveStatus("本地已保存 · Oracle 同步失败", true);
      activity.record("error", "自动同步 Oracle 失败", oracleErrorCode(error.message));
    } finally {
      state.dbSaving = false;
      if (state.dbDirty) scheduleDbSave(500);
    }
  }

  function oracleErrorCode(message) {
    return String(message || "").match(/\b(?:ORA|NJS|DPI)-\d+\b/)?.[0] || "";
  }

  function toast(text) {
    const el = $("#toast");
    el.textContent = text;
    if (/失败|出错|无法|缺少/.test(text) && !/Oracle|数据库/.test(text)) activity.record("error", text);
    el.classList.add("is-on");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove("is-on"), 1900);
  }

  // ------------------------------------------------------------- validation

  function getIssues() {
    const issues = [];
    const nodeIds = new Set(P.nodes.map((n) => n.id));

    P.nodes.forEach((node) => {
      const clip = getClip(node);
      const dur = durationOf(node);
      const isLogic = node.type === "if" || node.type === "switch";
      const isChoice = node.type === "choice" || node.type === "qte";
      if (node.type === "choice" && (node.choice?.timerEnabled ?? Number(node.choice?.timeout) > 0) &&
          !node.choice?.timeoutNext && !node.choice?.defaultOptionId) {
        issues.push({ severity: "warn", nodeId: node.id, title: "限时选择未设置超时去向", detail: "超时后会按现有规则自动选择选项" });
      }
      if (!isLogic && !isChoice && !clip) {
        issues.push({
          severity: "error",
          nodeId: node.id,
          title: "节点没有绑定视频素材",
          detail: node.id + " · 请从素材库选择一个 clip",
        });
      } else if (!isLogic && !isChoice && clip && clip.duration + 0.05 < dur) {
        issues.push({
          severity: "error",
          nodeId: node.id,
          title: "出点超过素材实际时长",
          detail: node.id + " · 节点 " + fmt(dur) + "s / 素材 " + fmt(clip.duration) + "s",
        });
      } else if (!isLogic && clip && clip.duration - dur > 5) {
        issues.push({
          severity: "warn",
          nodeId: node.id,
          title: "素材比节点时长多 " + fmt(clip.duration - dur) + "s",
          detail: node.id + " · 确认是否只使用前 " + fmt(dur) + "s",
        });
      }

      if (node.type === "qte") {
        if (!qteHost(node)) issues.push({ severity: "warn", nodeId: node.id, title: "互动节点未绑定场景", detail: node.id });
        for (const port of nodePorts(node)) {
          if (port.next && !nodeIds.has(port.next)) issues.push({ severity: "error", nodeId: node.id, title: "互动节点未连接" + port.label + "分支", detail: node.id });
        }
      }
      if (node.type === "choice") {
        const options = (node.choice && node.choice.options) || [];
        if (!options.length) {
          issues.push({ severity: "error", nodeId: node.id, title: "选项节点没有任何选项", detail: node.id });
        }
        options.forEach((opt) => {
          if (!opt.target || !nodeIds.has(opt.target)) {
            issues.push({
              severity: "error",
              nodeId: node.id,
              title: "选项没有指向有效节点",
              detail: node.id + " · " + (opt.text || "未命名选项"),
            });
          }
          if (opt.require && opt.require.status === "todo") {
            issues.push({
              severity: "warn",
              nodeId: node.id,
              title: "条件仅标注，尚未接入逻辑",
              detail: node.id + " · " + (opt.require.label || "未命名条件"),
            });
          }
        });
      }

      if (node.type === "scene" && node.next && !nodeIds.has(node.next)) {
        issues.push({ severity: "error", nodeId: node.id, title: "场景指向的下一节点不存在", detail: node.id + " → " + node.next });
      }

      if (node.type === "if") {
        if (!node.condition || !(node.condition.rules || []).length) {
          issues.push({ severity: "warn", nodeId: node.id, title: "IF 节点没有条件规则", detail: node.id });
        }
        if (!node.trueNext || !nodeIds.has(node.trueNext)) {
          issues.push({ severity: "error", nodeId: node.id, title: "IF 的真分支没有连接", detail: node.id });
        }
        if (!node.falseNext || !nodeIds.has(node.falseNext)) {
          issues.push({ severity: "error", nodeId: node.id, title: "IF 的假分支没有连接", detail: node.id });
        }
      }

      if (node.type === "switch") {
        const cases = node.cases || [];
        if (!cases.length) {
          issues.push({ severity: "warn", nodeId: node.id, title: "Switch 没有任何 case", detail: node.id });
        }
        cases.forEach((item, index) => {
          if (!item.next || !nodeIds.has(item.next)) {
            issues.push({ severity: "error", nodeId: node.id, title: "Switch 第 " + (index + 1) + " 路没有连接", detail: item.label || "" });
          }
        });
        if (!node.defaultNext || !nodeIds.has(node.defaultNext)) {
          issues.push({ severity: "warn", nodeId: node.id, title: "Switch 没有 default 分支", detail: node.id });
        }
      }

      if (node.type === "ending") {
        const ending = P.endings.find((e) => e.id === node.ending);
        if (!ending) {
          issues.push({ severity: "error", nodeId: node.id, title: "结局节点没有有效结局 ID", detail: node.id });
        } else if (!ending.image) {
          issues.push({
            severity: "warn",
            nodeId: node.id,
            title: "结局「" + ending.title + "」缺少解锁插画",
            detail: node.id + " · 图鉴里会显示占位图",
          });
        }
      }
    });

    // reachability
    const seen = new Set();
    const queue = [P.meta.settings.entry];
    while (queue.length) {
      const id = queue.shift();
      if (!id || seen.has(id)) continue;
      const node = getNode(id);
      if (!node) continue;
      seen.add(id);
      if (node.next) queue.push(node.next);
      if (node.trueNext) queue.push(node.trueNext);
      if (node.qte?.timeoutNext) queue.push(node.qte.timeoutNext);
      if (node.qte?.charge?.overNext) queue.push(node.qte.charge.overNext);
      for (const source of node.qte?.sources || []) if (source.next) queue.push(source.next);
      if (node.falseNext) queue.push(node.falseNext);
      if (node.defaultNext) queue.push(node.defaultNext);
      (node.cases || []).forEach((item) => {
        if (item.next) queue.push(item.next);
      });
      ((node.choice && node.choice.options) || []).forEach((opt) => {
        if (opt.target) queue.push(opt.target);
      });
    }
    P.nodes.forEach((node) => {
      if (!seen.has(node.id)) {
        issues.push({
          severity: "warn",
          nodeId: node.id,
          title: "节点从入口不可达",
          detail: node.id + " · 没有任何连线指向它",
        });
      }
    });

    // unreferenced endings
    P.endings.forEach((ending) => {
      if (!P.nodes.some((n) => n.type === "ending" && n.ending === ending.id)) {
        issues.push({
          severity: "warn",
          nodeId: null,
          title: "结局「" + ending.title + "」没有被任何节点使用",
          detail: ending.id,
        });
      }
    });

    return issues;
  }

  function issuesForNode(nodeId) {
    return getIssues().filter((i) => i.nodeId === nodeId);
  }

  // ------------------------------------------------------------- top / view

  function renderTop() {
    const issues = getIssues();
    const badge = $("#issue-count");
    badge.textContent = String(issues.length);
    badge.style.display = issues.length ? "" : "none";
    $("#project-title").textContent = P.meta.title;
    const select = $("#chapter-select");
    if (select) {
      const current = state.activeChapter || (P.chapters[0] && P.chapters[0].id) || "";
      select.innerHTML =
        (P.chapters.length ? "" : '<option value="">未分章</option>') +
        P.chapters
          .map((chapter) => {
            const count = P.nodes.filter((node) => node.chapter === chapter.id).length;
            return '<option value="' + esc(chapter.id) + '">' + esc(chapter.title) + " · " + count + "</option>";
          })
          .join("");
      if (current) select.value = current;
    }
  }

  function switchView(view, silent) {
    state.view = view;
    $$("#wb-rail .rail-btn[data-view]").forEach((tab) => {
      tab.classList.toggle("is-active", tab.dataset.view === view);
    });
    if (view === "assets" && !state.selectedAsset) {
      state.selectedAsset = "clip_rooftop";
    }
    renderAll();
    if (!silent && view === "story") {
      requestAnimationFrame(() => applyTransform());
    }
  }

  function renderAll() {
    arrangeChapters();
    renderTop();
    renderSidebar();
    renderJournalPanel();
    renderMain();
    renderInspector();
  }

  function renderMain() {
    const views = { story: $("#view-story"), assets: $("#view-assets"), build: $("#view-build") };
    Object.keys(views).forEach((key) => {
      views[key].hidden = state.view !== key;
    });
    if (state.view === "story") {
      renderCanvas();
    } else if (state.view === "assets") {
      renderAssets();
    } else if (state.view === "build") {
      renderBuild();
    }
  }

  // ------------------------------------------------------------- sidebar

  function renderSidebar() {
    const sidebar = $("#sidebar");
    if (state.view === "story") renderStorySidebar(sidebar);
    else if (state.view === "assets") renderAssetSidebar(sidebar);
    else renderBuildSidebar(sidebar);
  }

  function renderStorySidebar(sidebar) {
    const query = state.sideQuery.trim().toLowerCase();
    const nodes = P.nodes.filter((n) => !query || n.title.toLowerCase().includes(query) || n.id.toLowerCase().includes(query));
    sidebar.innerHTML =
      '<div class="side-head"><div><h2>项目结构</h2><span class="sub">' +
      P.nodes.length + " 节点</span></div>" +
      '<div class="side-actions">' +
      '<button class="side-btn primary" data-side-action="add-node" title="新建节点">＋节点</button>' +
      "</div></div>" +
      '<div class="side-search"><input id="side-search" placeholder="搜索节点 / ID" value="' + esc(state.sideQuery) + '"></div>' +
      '<div class="side-scroll"><div class="chapter-block">' +
      (nodes.length
        ? nodes.map((node) => {
            const issue = issuesForNode(node.id).length > 0;
            return (
              '<button class="tree-node' + (node.id === state.selectedNode ? " is-active" : "") +
              '" data-node="' + esc(node.id) + '" data-type="' + esc(node.type) + '">' +
              '<span class="tree-icon">' + (node.type === "choice" ? "◇" : node.type === "ending" || node.type === "branch_end" ? "■" : "▤") + "</span>" +
              '<span class="tree-body"><span class="tree-title">' + esc(node.title?.trim() || "未命名节点") + "</span>" +
              '<span class="tree-code">' + esc(node.id) + "</span></span>" +
              '<span class="status-dot ' + esc(node.status) + '" title="' + esc(statusLabel(node.status)) + '"></span>' +
              "</button>"
            );
          }).join("")
        : '<div class="empty-chapter">没有匹配的节点</div>') +
      "</div></div>";
  }

  function renderAssetSidebar(sidebar) {
    const counts = { all: P.assets.length, video: 0, image: 0, font: 0, audio: 0, ui: 0 };
    P.assets.forEach((a) => { counts[a.type] = (counts[a.type] || 0) + 1; });
    const cats = [
      ["all", "全部素材"],
      ["video", "视频"],
      ["image", "图片 / UI 图"],
      ["font", "字体"],
      ["audio", "音频"],
      ["ui", "界面组件"],
    ];
    sidebar.innerHTML =
      '<div class="side-head"><div><h2>素材库</h2><span class="sub">' + P.assets.length + " 个资产 · 本地引用</span></div></div>" +
      '<div class="cat-list">' +
      cats
        .map(
          ([id, label]) =>
            '<button class="cat-item' + (state.assetType === id ? " is-active" : "") +
            '" data-asset-type="' + id + '"><span style="font-family:var(--ui);font-size: calc(11px * var(--editor-font-scale, 1))">' + label + "</span><span>" +
            (counts[id] || 0) + "</span></button>"
        )
        .join("") +
      "</div>" +
      '<div class="side-note"><b>原型说明</b><br>导入视频会复制到当前浏览器；Oracle 保存素材记录。</div>' +
      '<div class="side-stats"><div><span>视频</span><b>' + counts.video + "</b></div><div><span>图片</span><b>" +
      counts.image + "</b></div><div><span>其他</span><b>" + (counts.font + counts.audio + counts.ui) + "</b></div></div>";
  }

  function renderBuildSidebar(sidebar) {
    const issues = getIssues();
    sidebar.innerHTML =
      '<div class="side-head"><div><h2>打包</h2><span class="sub">Netlify 静态站</span></div></div>' +
      '<div class="cat-list">' +
      '<button class="cat-item is-active"><span style="font-family:var(--ui);font-size: calc(11px * var(--editor-font-scale, 1))">打包概览</span><span>' + issues.length + "</span></button>" +
      '<button class="cat-item"><span style="font-family:var(--ui);font-size: calc(11px * var(--editor-font-scale, 1))">目标</span><span>Netlify</span></button>' +
      '<button class="cat-item"><span style="font-family:var(--ui);font-size: calc(11px * var(--editor-font-scale, 1))">历史</span><span>' + state.builds.length + "</span></button>" +
      "</div>" +
      '<div class="side-note"><b>拖拽发布</b><br>点击“打包”会在本地生成 zip，可直接拖到 https://app.netlify.com/drop。</div>' +
      '<div class="side-stats"><div><span>版本</span><b>0.1.0</b></div><div><span>节点</span><b>' + P.nodes.length +
      "</b></div><div><span>问题</span><b>" + issues.length + "</b></div></div>";
  }

  // ------------------------------------------------------------- canvas

  function interactionHasTimeout(qte) {
    return Number(qte?.timeout) > 0 || (qte?.gesture === "tap" && qte.targets?.some((target) => Number(target.wait) > 0));
  }

  function nodePorts(node) {
    if (node.type === "qte" && node.qte?.gesture === "drag") return qteDragSources(node).map((source, index) => ({
      id: "source-" + index, label: source.label, short: source.label, next: source.next, conditional: true,
    })).concat([{ id: "false", label: "失败", short: "失败", next: node.falseNext, conditional: true }]);
    if (node.type === "qte" && node.qte?.gesture === "charge") return [
      { id: "false", label: "蓄力不足", short: "不足", next: node.falseNext, conditional: true },
      { id: "true", label: "蓄力通过", short: "通过", next: node.trueNext, conditional: true },
      { id: "overNext", label: "蓄力过度", short: "过度", next: node.qte.charge?.overNext, conditional: true },
    ];
    if (node.type === "qte" && node.qte?.gesture === "paint") return [
      { id: "true", label: "成功", short: "成功", next: node.trueNext, conditional: true },
      { id: "false", label: "覆盖不足", short: "失败", next: node.falseNext, conditional: true },
      { id: "timeoutNext", label: "操作到时", short: "到时", next: node.qte.paint?.timeoutNext, conditional: true },
      { id: "idleNext", label: "无操作", short: "无操作", next: node.qte.paint?.idleNext, conditional: true },
    ];
    if (node.type === "qte") return [
      { id: "true", label: "成功", short: "成功", next: node.trueNext, conditional: true },
      { id: "false", label: "失败", short: "失败", next: node.falseNext, conditional: true },
      ...(["tap", "timing", "rail"].includes(node.qte?.gesture) && interactionHasTimeout(node.qte)
        ? [{ id: "interactionTimeout", label: "超时", short: "超时", next: node.qte.timeoutNext, conditional: true }] : []),
    ];
    if (node.type === "if") {
      return [
        { id: "true", label: "真 / TRUE", short: "真", next: node.trueNext, conditional: true },
        { id: "false", label: "假 / FALSE", short: "假", next: node.falseNext, conditional: true },
      ];
    }
    if (node.type === "switch") {
      const cases = (node.cases || []).map((item, index) => ({
        id: item.id || "case_" + (index + 1),
        label: item.label || "Case " + (index + 1),
        short: String(index + 1),
        next: item.next,
        conditional: true,
      }));
      return cases.concat([{ id: "default", label: "默认 / DEFAULT", short: "默认", next: node.defaultNext, conditional: true }]);
    }
    if (node.type === "choice") {
      const choice = node.choice || {};
      return [
        ...(choice.options || []).map((option, index) => ({
          id: "option-" + index, label: option.text || "选项 " + (index + 1),
          short: option.text?.slice(0, 8) || "选项 " + (index + 1), next: option.target, conditional: true,
        })),
        ...((choice.timerEnabled ?? Number(choice.timeout) > 0)
          ? [{ id: "choice-timeout", label: "超时", next: choice.timeoutNext, conditional: true }] : []),
        { id: "out", label: "新增选项", short: "＋" },
      ];
    }
    return [{ id: "out", label: "下一节点", short: "", next: node.next, conditional: false }];
  }

  function conditionRuleCount(condition) {
    return (condition && condition.rules ? condition.rules.length : 0) + (condition && condition.groups ? condition.groups.reduce((sum, group) => sum + ((group.rules || []).length), 0) : 0);
  }

  function conditionSummary(condition) {
    if (!condition) return "";
    const count = conditionRuleCount(condition);
    if (count) return count + " 条条件";
    if (condition.expr) return condition.expr;
    return "未配置条件";
  }

  function arrangeChapters() {
    window.FMVDemoBuild.restoreChapterAssignments(P);
    P.chapters ||= [];
    if (!P.chapters.some((chapter) => chapter.id === "chapter_0")) {
      P.chapters.unshift({ id: "chapter_0", title: "章节 0 · 测试", order: 0 });
    }
    const ids = new Set(P.chapters.map((chapter) => chapter.id));
    P.nodes.forEach((node, index) => {
      if (!ids.has(node.chapter)) node.chapter = "chapter_0";
      if (!Number.isFinite(node.x)) node.x = 60 + (index % 4) * 280;
      if (!Number.isFinite(node.y)) node.y = 80 + Math.floor(index / 4) * 230;
    });
    let bottom = null;
    for (const chapter of P.chapters) {
      const nodes = P.nodes.filter((node) => node.chapter === chapter.id);
      if (!nodes.length) {
        bottom = (bottom ?? -70) + 222;
        continue;
      }
      const top = Math.min(...nodes.map((node) => node.y));
      const shift = bottom == null ? 0 : Math.max(0, bottom + 100 - top);
      if (shift) for (const node of nodes) node.y += shift;
      bottom = Math.max(...nodes.map((node) => node.y)) + 220;
    }
  }

  function chapterPlaybackTimes(nodes, entryId) {
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const playable = (node) => ["scene", "ending"].includes(node.type);
    const length = (node) => playable(node) ? Math.max(0, Number(node.out) - Number(node.in) || 0) : 0;
    const hosted = new Map();
    for (const node of nodes) {
      const host = node.qte?.hostSceneId;
      if (node.type === "qte" && host) {
        if (!hosted.has(host)) hosted.set(host, []);
        hosted.get(host).push(node.id);
      }
    }
    const memo = new Map();
    const path = new Set();
    function longest(id) {
      if (path.has(id)) return { seconds: 0, cycle: true };
      if (memo.has(id)) return memo.get(id);
      const node = byId.get(id);
      if (!node) return { seconds: 0, cycle: false };
      path.add(id);
      const targets = node.type === "ending" || node.type === "branch_end" ? [] : [
        ...playtestNodeTargets(node), ...(hosted.get(id) || []),
        ...(node.choice && (node.choice.timerEnabled ?? Number(node.choice.timeout) > 0) ? [node.choice.timeoutNext] : []),
        node.qte?.timeoutNext, node.qte?.charge?.overNext, node.qte?.paint?.timeoutNext, node.qte?.paint?.idleNext,
        ...(node.qte?.sources || []).map((source) => source.next),
      ];
      let tail = 0;
      let cycle = false;
      for (const target of new Set(targets.filter(Boolean))) {
        const next = longest(target);
        tail = Math.max(tail, next.seconds);
        cycle ||= next.cycle;
      }
      path.delete(id);
      const result = { seconds: length(node) + tail, cycle };
      if (!cycle) memo.set(id, result);
      return result;
    }
    const entry = nodes.find((node) => node.type === "scene" && node.id === entryId) ||
      nodes.find((node) => node.type === "scene") || nodes.find(playable);
    return { ...longest(entry?.id), total: nodes.reduce((sum, node) => sum + length(node), 0) };
  }

  function chapterTimeLabel(seconds) {
    const whole = Math.max(0, Math.round(seconds));
    return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
  }

  function renderChapterFrames() {
    const layer = $("#chapter-layer");
    if (!layer) return;
    const minX = Math.min(0, ...P.nodes.map((node) => node.x)) - 42;
    const width = Math.max(480, ...P.nodes.map((node) => node.x + NODE_W + 42)) - minX;
    let bottom = null;
    layer.innerHTML = P.chapters.map((chapter, index) => {
      const nodes = P.nodes.filter((node) => node.chapter === chapter.id);
      const times = chapterPlaybackTimes(nodes, P.meta.settings.entry);
      const top = nodes.length ? Math.min(...nodes.map((node) => node.y)) - 72 : (bottom ?? -70) + 32;
      const end = nodes.length ? Math.max(...nodes.map((node) => node.y)) + 220 : top + 190;
      bottom = end;
      return '<div class="chapter-frame' + (chapter.id === state.activeChapter ? " is-active" : "") +
        '" data-chapter-frame="' + esc(chapter.id) + '" style="left:' + minX + 'px;top:' + top +
        'px;width:' + width + 'px;height:' + (end - top) + 'px;--chapter-color:' +
        ["#387cbb", "#9765ba", "#438f71", "#b78c43"][index % 4] + '">' +
        '<label class="chapter-frame-head"><input class="input" aria-label="章节名称" data-chapter-name="' + esc(chapter.id) +
        '" value="' + esc(chapter.title) + '"><small>' + nodes.length + ' 节点</small>' +
        '<small title="只计算本章内的媒体时长；循环节点只计一次">最长路线 ' + chapterTimeLabel(times.seconds) +
        (times.cycle ? '（不重复计循环）' : '') + '</small><small title="本章各场景与结局片段各计一次">全支线合计 ' +
        chapterTimeLabel(times.total) + '</small></label></div>';
    }).join("");
  }

  function centerChapter(chapterId) {
    state.activeChapter = chapterId || null;
    const node = P.nodes.find((item) => item.chapter === state.activeChapter);
    renderTop();
    renderChapterFrames();
    if (node) centerNode(node.id, true);
  }

  function qteHost(node) {
    return node.qte?.hostSceneId
      ? P.nodes.find((scene) => scene.type === "scene" && scene.id === node.qte.hostSceneId)
      : P.nodes.find((scene) => scene.type === "scene" && scene.next === node.id);
  }

  function sceneQteToolbar(scene) {
    if (scene.type !== "scene") return "";
    const items = P.nodes.filter((node) => node.type === "qte" && qteHost(node)?.id === scene.id)
      .sort((a, b) => (a.qte?.at ?? durationOf(scene)) - (b.qte?.at ?? durationOf(scene)));
    if (!items.length) return "";
    return '<div class="scene-qte-toolbar"><button type="button" data-scene-qte-add title="添加片内互动">＋ 互动</button>' +
      items.map((item) => '<button type="button" data-scene-qte="' + esc(item.id) + '" title="' + esc(item.title || item.code) + '">' +
        fmt(item.qte?.at ?? durationOf(scene), 2) + 's · ' + esc(item.title?.trim() || "互动节点") + '</button>').join("") + '</div>';
  }

  function interactionPreviewClip(node) {
    const host = node.type === "qte" ? qteHost(node) : null;
    if (host) return getClip(host);
    const seen = new Set([node.id]);
    let previous = previousNodeFor(node.id);
    while (previous && !seen.has(previous.id)) {
      const clip = getClip(previous);
      if (clip) return clip;
      seen.add(previous.id);
      previous = previousNodeFor(previous.id);
    }
    return null;
  }

  function renderCanvas() {
    const layer = $("#node-layer");
    renderChapterFrames();
    const detached = P.meta.settings.detachedEvents || [];
    if (!P.nodes.length && !detached.length) {
      const vp = $("#canvas-viewport").getBoundingClientRect();
      const cx = (vp.width / 2 - state.pan.x) / state.zoom;
      const cy = (vp.height / 2 - state.pan.y) / state.zoom;
      layer.innerHTML =
        '<div class="empty-canvas" style="left:' + cx + "px;top:" + cy + 'px"><b>还没有剧情节点</b><span>点左上角「＋节点」开始；也可以先导入视频。</span></div>';
      renderEdges();
      applyTransform();
      return;
    }
    layer.innerHTML = P.nodes
      .map((node) => {
        const clip = getClip(node) || (["choice", "qte"].includes(node.type) ? interactionPreviewClip(node) : null);
        const portrait = isPortraitMedia(clip);
        const issues = issuesForNode(node.id);
        const issueHint = issues.map((issue) =>
          (issue.severity === "error" ? "错误：" : "警告：") + issue.title + " — " + issue.detail
        ).join("\n");
        const selected = node.id === state.selectedNode;
        const thumb = clip && (clip.poster || (!["choice", "qte"].includes(node.type) && clip.file))
          ? ' style="background-image:url(&quot;' + esc(clip.poster || clip.file) + '&quot;)"'
          : "";
        const ports = nodePorts(node);
        const outPorts = ports
          .map((port, index) => {
            const top = 32 + index * (ports.length > 2 ? 20 : 30);
            return '<span class="port out' + (port.conditional ? " is-conditional" : "") +
              '" data-port="' + esc(port.id) + '" title="' + esc(port.label) + '" style="top:' + top + 'px"></span>' +
              '<span class="port-label" style="top:' + (top - 6) + 'px">' + esc(port.short || port.label) + "</span>";
          })
          .join("");
        return (
          '<article class="node-card type-' + esc(node.type) + (selected ? " is-selected" : "") + (portrait ? " is-portrait" : "") +
          '" data-node="' + esc(node.id) + '" data-chapter="' + esc(node.chapter || "") +
          '" data-type="' + esc(node.type) + '" style="left:' + node.x + "px;top:" + node.y + 'px">' +
          '<span class="port in" data-port="in" title="输入"></span>' + outPorts +
          '<div class="node-thumb' + (thumb ? "" : " no-thumb") + (portrait ? " is-portrait" : "") + (node.type === "if" || node.type === "switch" ? " is-logic" : "") + '">' + (thumb ? '<span class="node-media-frame"' + interactionPreviewRatio(clip) + thumb + '></span>' : '') +
          '<span class="node-type">' + TYPE_LABEL[node.type] + "</span>" +
          '<span class="node-logic-mark">' + (node.type === "if" ? "IF" : node.type === "switch" ? "⇄" : "") + "</span>" +
          "</div>" +
          '<div class="node-body">' +
          '<div class="node-title-row"><span class="node-title">' + esc(node.title?.trim() || "未命名节点") + "</span>" +
          '<span class="node-indicators"><span class="status-dot ' + esc(node.status) + '"></span>' +
          (issueHint ? '<span class="node-warning" title="' + esc(issueHint) + '" aria-label="' + esc(issueHint) + '">!</span>' : "") +
          '</span></div>' +
          '<div class="node-meta"><span class="node-code">' + esc(node.id) + "</span><span class=\"node-dur\">" +
          (node.type === "if" || node.type === "switch" || node.type === "branch_end" ? "logic" : fmt(durationOf(node)) + "s") + "</span></div>" +
          '<div class="node-sub">' + nodeSub(node, clip) + "</div>" +
          "</div>" + sceneQteToolbar(node) + affectionBadges(node) + sceneJournalToolbar(node) + "</article>"
        );
      })
      .join("") + detached.map((item) =>
        '<div class="detached-event ' + esc(item.type) + '" style="left:' + Number(item.xOnCanvas) + 'px;top:' + Number(item.yOnCanvas) +
        'px"><button type="button" draggable="true" data-detached-event="' + esc(item.id) + '" title="拖到场景吸附">' +
        esc(item.type === "affection" ? "♥ 好感度" : item.title || "▤ 日志") + '</button>' +
        '<button type="button" data-remove-detached="' + esc(item.id) + '" aria-label="删除未吸附事件">×</button></div>').join("");
    renderEdges();
    applyTransform();
  }

  function nodeSub(node, clip) {
    if (node.type === "qte") return '<span class="node-clip-name">' + (QTE_GESTURES[node.qte?.gesture] || LEGACY_GESTURES[node.qte?.gesture] || QTE_GESTURES.tap) + '</span>';
    if (node.type === "if") {
      const cond = node.condition ? conditionSummary(node.condition) : "未配置条件";
      return esc(cond + " · 真/假");
    }
    if (node.type === "switch") {
      const cases = (node.cases || []).length;
      return esc(cases + " 个 case + 默认");
    }
    if (node.type === "choice") {
      const options = (node.choice && node.choice.options) || [];
      const cond = options.filter((o) => o.require || o.condition).length;
      return esc(options.length + " 个选项" + (cond ? " · 条件 " + cond : ""));
    }
    if (node.type === "ending") {
      const ending = P.endings.find((e) => e.id === node.ending);
      return esc(ending ? ending.rank : "未配置结局");
    }
    if (node.type === "branch_end") {
      return esc(node.returnTo ? "回连 · " + node.returnTo : "选择回连节点");
    }
    if (!clip) return '<span class="warn">未绑定素材</span>';
    if (clip.duration + 0.05 < durationOf(node)) {
      return '<span class="warn">出点超界</span>';
    }
    return '<span class="node-clip-name" title="' + esc(clip.name) + '">' + esc(clip.name) + '</span>' +
      '<span class="node-clip-duration">' + fmt(clip.duration) + "s</span>";
  }

  function getEdges() {
    const edges = [];
    P.nodes.forEach((node) => {
      if (node.type === "qte") {
        const host = qteHost(node);
        if (host && host.next !== node.id) edges.push({ from: host.id, port: "out", to: node.id, label: "片内互动", conditional: true });
        for (const port of nodePorts(node)) {
          if (port.next) edges.push({ from: node.id, port: port.id, to: port.next, label: port.label, conditional: true });
        }
        return;
      }
      if (node.type === "if") {
        if (node.trueNext) {
          edges.push({ from: node.id, port: "true", to: node.trueNext, label: "真", conditional: true, logic: true });
        }
        if (node.falseNext) {
          edges.push({ from: node.id, port: "false", to: node.falseNext, label: "假", conditional: true, logic: true });
        }
        return;
      }
      if (node.type === "switch") {
        (node.cases || []).forEach((item, index) => {
          if (item.next) {
            edges.push({
              from: node.id,
              port: item.id || "case_" + (index + 1),
              to: item.next,
              label: item.label || "Case " + (index + 1),
              conditional: true,
              logic: true,
            });
          }
        });
        if (node.defaultNext) {
          edges.push({ from: node.id, port: "default", to: node.defaultNext, label: "默认", conditional: true, logic: true });
        }
        return;
      }
      if (node.choice?.timeoutNext && (node.choice.timerEnabled ?? Number(node.choice.timeout) > 0)) {
        edges.push({ from: node.id, port: "choice-timeout", to: node.choice.timeoutNext, label: "超时", conditional: true, dashed: true });
      }
      if (node.type === "branch_end" && node.returnTo) {
        edges.push({ from: node.id, port: "return", to: node.returnTo, label: "分支回连", dashed: true });
      }
      if (node.next) {
        edges.push({
          from: node.id,
          port: "out",
          to: node.next,
          label: conditionSummary(node.nextCondition),
          conditional: Boolean(node.nextCondition),
          status: node.nextCondition ? node.nextCondition.status : null,
        });
      }
      ((node.choice && node.choice.options) || []).forEach((opt, index) => {
        if (opt.target) {
          edges.push({
            from: node.id,
            port: "option-" + index,
            to: opt.target,
            label: opt.text,
            conditional: Boolean(opt.require || opt.condition),
            status: opt.require ? opt.require.status : null,
          });
        }
      });
    });
    return edges;
  }

  function portY(node, portId) {
    const ports = nodePorts(node);
    const index = Math.max(0, ports.findIndex((port) => port.id === portId));
    return 32 + index * (ports.length > 2 ? 20 : 30);
  }

  function renderEdges() {
    const svg = $("#edge-layer");
    let html =
      '<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">' +
      '<path d="M0,0 L7,3.5 L0,7" fill="#3a5057"></path></marker>' +
      '<marker id="arrow-true" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7" fill="#6fb99a"></path></marker>' +
      '<marker id="arrow-false" markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto"><path d="M0,0 L7,3.5 L0,7" fill="#b86e66"></path></marker>' +
      "</defs>";
    getEdges().forEach((edge) => {
      const from = getNode(edge.from);
      const to = getNode(edge.to);
      if (!from || !to) return;
      const sx = from.x + NODE_W;
      const sy = from.y + (edge.port ? portY(from, edge.port) : 54);
      const ex = to.x;
      const ey = to.y + 54;
      const curve = Math.max(55, Math.abs(ex - sx) * 0.45);
      const d = "M " + sx + " " + sy + " C " + (sx + curve) + " " + sy + ", " + (ex - curve) + " " + ey + ", " + ex + " " + ey;
      const active = edge.from === state.selectedNode || edge.to === state.selectedNode;
      const marker = edge.port === "true" ? "arrow-true" : edge.port === "false" ? "arrow-false" : "arrow";
      html += '<path class="edge-path' + (active ? " is-active" : "") + (edge.conditional ? " is-conditional" : "") +
        (edge.logic ? " is-logic" : "") + (edge.dashed ? " is-dashed" : "") +
        '" d="' + d + '" marker-end="url(#' + marker + ')"></path>';

      if (edge.label) {
        const mx = (sx + ex) / 2;
        const my = (sy + ey) / 2 - 7;
        const text = edge.label.length > 14 ? edge.label.slice(0, 13) + "…" : edge.label;
        const width = Math.min(150, 14 + text.length * 7.2);
        html +=
          '<g class="edge-label' + (edge.conditional ? " is-conditional" : "") + '">' +
          '<rect x="' + (mx - width / 2) + '" y="' + (my - 8) + '" width="' + width + '" height="16" rx="2"></rect>' +
          (edge.conditional ? '<circle class="cond-dot" cx="' + (mx - width / 2 + 6) + '" cy="' + my + '" r="2"></circle>' : "") +
          '<text x="' + (mx + (edge.conditional ? 4 : 0)) + '" y="' + (my + 3) + '" text-anchor="middle">' + esc(text) + "</text></g>";
      }
    });
    svg.innerHTML = html;
  }

  function applyTransform() {
    const world = $("#canvas-world");
    if (!world) return;
    world.style.transform = "translate(" + state.pan.x + "px," + state.pan.y + "px) scale(" + state.zoom + ")";
    $("#zoom-label").textContent = Math.round(state.zoom * 100) + "%";
  }

  function centerNode(id, smooth) {
    const node = getNode(id);
    const viewport = $("#canvas-viewport");
    if (!node || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    state.pan.x = rect.width / 2 - (node.x + NODE_W / 2) * state.zoom;
    state.pan.y = rect.height / 2 - (node.y + NODE_H / 2) * state.zoom;
    applyTransform();
  }

  function zoomBy(factor) {
    const viewport = $("#canvas-viewport");
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    const mx = rect.width / 2;
    const my = rect.height / 2;
    const wx = (mx - state.pan.x) / state.zoom;
    const wy = (my - state.pan.y) / state.zoom;
    state.zoom = Math.max(0.35, Math.min(1.6, state.zoom * factor));
    state.pan.x = mx - wx * state.zoom;
    state.pan.y = my - wy * state.zoom;
    applyTransform();
  }

  function fitView() {
    const viewport = $("#canvas-viewport");
    if (!viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (!P.nodes.length) return;
    const minX = Math.min(...P.nodes.map((n) => n.x)) - 40;
    const maxX = Math.max(...P.nodes.map((n) => n.x + NODE_W)) + 40;
    const minY = Math.min(...P.nodes.map((n) => n.y)) - 40;
    const maxY = Math.max(...P.nodes.map((n) => n.y + NODE_H)) + 40;
    const z = Math.max(0.35, Math.min(1.2, Math.min((rect.width - 50) / (maxX - minX), (rect.height - 60) / (maxY - minY))));
    state.zoom = z;
    state.pan.x = (rect.width - (maxX - minX) * z) / 2 - minX * z;
    state.pan.y = (rect.height - (maxY - minY) * z) / 2 - minY * z;
    applyTransform();
  }

  // ------------------------------------------------------------- canvas input

  function onNodePointerDown(e) {
    const card = e.target.closest(".node-card");
    if (!card || e.button !== 0) return;
    e.stopPropagation();
    const node = getNode(card.dataset.node);
    if (!node) return;
    const portEl = e.target.closest(".port.out");
    if (portEl) {
      startConnection(node, e, portEl.dataset.port);
      return;
    }
    if (e.target.closest(".port.in, [data-affection-event], [data-scene-qte], [data-scene-qte-add], [data-scene-journal]")) return;
    selectNode(node.id, false, true);
    $$("#node-layer .node-card").forEach((el) => {
      el.classList.toggle("is-selected", el.dataset.node === node.id);
    });
    renderEdges();
    drag.node = {
      id: node.id,
      card: card,
      startX: e.clientX,
      startY: e.clientY,
      nodeX: node.x,
      nodeY: node.y,
      moved: false,
    };
    card.classList.add("is-dragging");
    try { card.setPointerCapture(e.pointerId); } catch (_) {}
  }

  function startConnection(node, e, portId) {
    if (node.type === "ending") {
      toast("结局节点没有输出，不能再连线");
      return;
    }
    state.connect = { from: node.id, port: portId || "out", startX: e.clientX, startY: e.clientY };
    const layer = $("#edge-layer");
    const old = layer.querySelector("#temp-edge");
    if (old) old.remove();
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("id", "temp-edge");
    path.setAttribute("class", "edge-path temp");
    layer.appendChild(path);
    $("#canvas-viewport").classList.add("is-connecting");
    updateTempConnection(e.clientX, e.clientY);
  }

  function clientToWorld(clientX, clientY) {
    const rect = $("#canvas-viewport").getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.pan.x) / state.zoom,
      y: (clientY - rect.top - state.pan.y) / state.zoom,
    };
  }

  function updateTempConnection(clientX, clientY) {
    if (!state.connect) return;
    const from = getNode(state.connect.from);
    const path = $("#temp-edge");
    if (!from || !path) return;
    const point = clientToWorld(clientX, clientY);
    const sx = from.x + NODE_W;
    const sy = from.y + portY(from, state.connect.port);
    const curve = Math.max(50, Math.abs(point.x - sx) * 0.4);
    path.setAttribute(
      "d",
      "M " + sx + " " + sy + " C " + (sx + curve) + " " + sy + ", " + (point.x - curve) + " " + point.y + ", " + point.x + " " + point.y
    );
    const targetEl = document.elementFromPoint(clientX, clientY);
    const card = targetEl ? targetEl.closest(".node-card") : null;
    $$("#node-layer .node-card").forEach((el) => {
      el.classList.toggle("is-connect-target", Boolean(card) && el === card && el.dataset.node !== from.id);
    });
  }

  function finishConnection(clientX, clientY) {
    if (!state.connect) return;
    const from = getNode(state.connect.from);
    const targetEl = document.elementFromPoint(clientX, clientY);
    const card = targetEl ? targetEl.closest(".node-card") : null;
    const targetId = card ? card.dataset.node : null;
    if (from && targetId && targetId !== from.id) {
      connectNodes(from.id, targetId, state.connect.port);
    } else if (!card) {
      const rect = $("#canvas-viewport").getBoundingClientRect();
      const inside =
        clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom &&
        (!targetEl || (!targetEl.closest(".canvas-toolbar") && !targetEl.closest(".canvas-legend")));
      if (inside) {
        const point = clientToWorld(clientX, clientY);
        openNextTypeMenuAt(
          clientX,
          clientY,
          from,
          state.connect.port,
          point.x - NODE_W / 2,
          point.y - NODE_H / 2
        );
      }
    } else {
      toast("不能连接到节点自身");
    }
    clearConnection();
  }

  function clearConnection() {
    state.connect = null;
    const path = $("#temp-edge");
    if (path) path.remove();
    $("#canvas-viewport").classList.remove("is-connecting");
    $$("#node-layer .node-card").forEach((el) => el.classList.remove("is-connect-target"));
  }

  function connectNodes(fromId, toId, portId) {
    const from = getNode(fromId);
    const to = getNode(toId);
    if (!from || !to) return;
    if (from.type === "ending") {
      toast("结局节点没有输出");
      return;
    }
    if (from.type === "scene" && to.type === "qte") {
      (to.qte ||= {}).hostSceneId = fromId;
      to.qte.at = Math.min(durationOf(from), to.qte.at ?? durationOf(from));
    } else if (from.type === "qte") {
      if (portId === "overNext") (from.qte.charge ||= {}).overNext = toId;
      else if (portId === "interactionTimeout") from.qte.timeoutNext = toId;
      else if (portId === "timeoutNext" || portId === "idleNext") (from.qte.paint ||= {})[portId] = toId;
      else if (portId?.startsWith("source-")) {
        const source = (from.qte.sources ||= qteDragSources(from))[Number(portId.slice(7))];
        if (source) source.next = toId;
      } else from[portId === "false" ? "falseNext" : "trueNext"] = toId;
    } else if (from.type === "if") {
      if (portId === "false") from.falseNext = toId;
      else from.trueNext = toId;
      toast("IF " + (portId === "false" ? "假" : "真") + " → " + to.title);
    } else if (from.type === "switch") {
      if (portId === "default") from.defaultNext = toId;
      else {
        const item = (from.cases || []).find((entry) => entry.id === portId);
        if (item) item.next = toId;
      }
      toast("Switch 输出 → " + to.title);
    } else if (from.type === "choice" && portId === "choice-timeout") {
      if (to.type !== "scene") {
        toast("超时去向请选择场景节点");
        return;
      }
      from.choice.timeoutNext = toId;
      delete from.choice.defaultOptionId;
    } else if (from.type === "choice" && portId?.startsWith("option-")) {
      const option = from.choice?.options?.[Number(portId.slice(7))];
      if (option) option.target = toId;
    } else if (from.type === "choice") {
      if (!from.choice) from.choice = { prompt: "选择……", timeout: 0, options: [] };
      const empty = from.choice.options.find((opt) => !opt.target);
      if (empty) {
        empty.target = toId;
      } else {
        from.choice.options.push({
          id: "opt_" + Date.now(),
          text: "选项 " + (from.choice.options.length + 1),
          hint: "",
          target: toId,
          add: {},
          set: {},
          require: null,
          condition: null,
        });
      }
      toast("已新增一个选项并连接到「" + to.title + "」");
    } else {
      const replaced = Boolean(from.next && from.next !== toId);
      from.next = toId;
      from.nextCondition = null;
      toast(replaced ? "已替换下一节点：" + from.title + " → " + to.title : "已连接：" + from.title + " → " + to.title);
    }
    markDirty(true);
    state.selectedNode = from.id;
    state.inspectorTab = "node";
    renderAll();
  }

  function createNodeAt(type, x, y) {
    const id = nextNodeId();
    const chapter = state.activeChapter || "chapter_0";
    const node = {
      id,
      type,
      code: "N" + (P.nodes.length + 1),
      title: "",
      chapter,
      x: Math.round(x),
      y: Math.round(y),
      clipId: null,
      in: 0,
      out: type === "choice" ? 0 : 8,
      status: "draft",
      next: null,
      nextCondition: null,
      trueNext: type === "if" ? null : undefined,
      falseNext: type === "if" ? null : undefined,
      condition: type === "if" ? { mode: "all", rules: [] } : null,
      cases: type === "switch"
        ? [{ id: "case_1", label: "Case 1", mode: "all", rules: [], next: null }]
        : undefined,
      defaultNext: type === "switch" ? null : undefined,
      choice: type === "choice" ? { prompt: "选择……", timeout: 0, options: [] } : null,
      ending: type === "ending" ? (P.endings[0] && P.endings[0].id) : undefined,
      returnTo: type === "branch_end" ? null : undefined,
    };
    P.nodes.push(node);
    activity.record("info", "新建节点", node.code || node.id);
    if (!P.meta.settings.entry) P.meta.settings.entry = id;
    return node;
  }

  function onCanvasPointerDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest(".node-card, .detached-event") || e.target.closest(".canvas-toolbar") ||
        e.target.closest(".canvas-legend") || e.target.closest(".canvas-hint") ||
        e.target.closest(".chapter-frame-head")) return;
    drag.pan = { startX: e.clientX, startY: e.clientY, panX: state.pan.x, panY: state.pan.y };
    $("#canvas-viewport").classList.add("is-panning");
  }

  function onPointerMove(e) {
    if (e.buttons === 0 && (drag.node || drag.pan)) onPointerUp(e);
    if (state.connect) {
      updateTempConnection(e.clientX, e.clientY);
      return;
    }
    if (drag.node) {
      const dx = (e.clientX - drag.node.startX) / state.zoom;
      const dy = (e.clientY - drag.node.startY) / state.zoom;
      if (Math.abs(dx) + Math.abs(dy) > 2) drag.node.moved = true;
      const node = getNode(drag.node.id);
      if (!node) return;
      node.x = Math.round(drag.node.nodeX + dx);
      node.y = Math.round(drag.node.nodeY + dy);
      drag.node.card.style.left = node.x + "px";
      drag.node.card.style.top = node.y + "px";
      renderEdges();
    } else if (drag.pan) {
      state.pan.x = drag.pan.panX + (e.clientX - drag.pan.startX);
      state.pan.y = drag.pan.panY + (e.clientY - drag.pan.startY);
      applyTransform();
    }
  }

  function onPointerUp(e) {
    if (state.connect) {
      finishConnection(e.clientX, e.clientY);
      return;
    }
    if (drag.node) {
      drag.node.card.classList.remove("is-dragging");
      const moved = drag.node.moved;
      drag.node = null;
      if (moved) {
        arrangeChapters();
        markDirty();
        renderCanvas();
      }
    }
    if (drag.pan) {
      drag.pan = null;
      $("#canvas-viewport").classList.remove("is-panning");
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const viewport = $("#canvas-viewport");
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - state.pan.x) / state.zoom;
    const wy = (my - state.pan.y) / state.zoom;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    state.zoom = Math.max(0.35, Math.min(1.6, state.zoom * factor));
    state.pan.x = mx - wx * state.zoom;
    state.pan.y = my - wy * state.zoom;
    applyTransform();
  }

  // ------------------------------------------------------------- inspector

  function renderInspector() {
    const node = selectedNode();
    const current = $("#inspector .insp-scroll");
    const sameNode = node && state.inspectorNodeId === node.id;
    const scrollTop = sameNode && current ? current.scrollTop : 0;
    state.inspectorNodeId = node ? node.id : null;
    state.qteAdvanced = new Set(sameNode ? $$("#inspector [data-qte-advanced][open]").map((section) => section.dataset.qteAdvanced) : []);
    renderInspectorInner();
    mountPaintPreview();
    mountChoicePreview(node);
    $$("#inspector [data-affection-position], #inspector [data-qte-time], #inspector [data-journal-time]").forEach(updateAffectionFrame);
    requestAnimationFrame(() => {
      const next = $("#inspector .insp-scroll");
      if (next && scrollTop > 0) next.scrollTop = scrollTop;
    });
  }

  function renderInspectorInner() {
    const insp = $("#inspector");
    if (state.view === "story") {
      const node = selectedNode();
      if (!node) {
        insp.innerHTML = '<div class="empty-hint">从左侧或画布选择一个节点</div>';
        return;
      }
      const journal = node.journalEvents?.find((item) => item.id === state.journalSelection);
      if (journal) {
        insp.innerHTML = '<div class="insp-scroll journal-only"><button class="mini-btn" type="button" data-act="close-journal-inspector">返回场景</button>' +
          journalSection(node, journal.id) + '</div>';
        return;
      }
      renderNodeInspector(insp, node);
    } else if (state.view === "assets") {
      const asset = state.selectedAsset ? getAsset(state.selectedAsset) : null;
      if (!asset) {
        insp.innerHTML = '<div class="empty-hint">选择一个素材查看详情</div>';
        return;
      }
      renderAssetInspector(insp, asset);
    } else {
      renderBuildInspector(insp);
    }
  }

  function renderNodeInspector(insp, node) {
    const clip = getClip(node);
    const isChoice = node.type === "choice";
    const isLogic = node.type === "if" || node.type === "switch" || node.type === "qte";
    const nodeOptions = (selected) =>
      '<option value="">（未连接）</option>' +
      P.nodes
        .filter((item) => item.id !== node.id && item.type !== "if" && item.type !== "switch")
        .map((item) => '<option value="' + item.id + '"' + (item.id === selected ? " selected" : "") + ">" + esc((item.code || item.id) + (item.title ? " · " + item.title : "") + " · " + item.id) + "</option>")
        .join("");
    const allNodeOptions = (selected) =>
      '<option value="">（未连接）</option>' +
      P.nodes
        .filter((item) => item.id !== node.id)
        .map((item) => '<option value="' + item.id + '"' + (item.id === selected ? " selected" : "") + ">" + esc((item.code || item.id) + (item.title ? " · " + item.title : "") + " · " + item.id) + "</option>")
        .join("");

    const content = isLogic
      ? '<div class="field"><label>节点编号</label><input class="input" data-field="code" value="' + esc(node.code || "") + '"></div>' +
        '<div class="field"><label>节点标题</label><input class="input" data-field="title" value="' + esc(node.title || "") + '"></div>'
      : '<div class="field"><label>节点编号</label><input class="input" data-field="code" value="' + esc(node.code || "") + '"></div>' +
        '<div class="field"><label>节点标题</label><input class="input" data-field="title" value="' + esc(node.title || "") + '"></div>' +
        (node.type === "scene" ? '<div class="field"><label>江湖足迹短标题</label><input class="input" data-field="treeTitle" value="' + esc(node.treeTitle || "") + '" placeholder="沿用节点标题"></div>' : "") +
        (isChoice || node.type === "branch_end"
          ? '<div class="empty-hint" style="margin-top:8px">' + (node.type === "branch_end" ? "分支结局不绑定视频；选择回连节点后，用虚线连接。" : "选项节点是场景之间的过渡节点，不绑定视频；选项按钮会显示在前一个场景结束之后。") + "</div>"
          : '<div class="section"><div class="section-head"><h3>关联素材</h3><button class="mini-btn" data-act="pick-clip">' +
            (clip ? "更换" : "选择视频") + '</button><button class="mini-btn" data-act="replace-node-video">上传替换</button></div>' +
            (clip
              ? '<div class="clip-card"><div class="clip-thumb" style="background-image:url(&quot;' + esc(clip.poster || clip.file) + '&quot;)"></div>' +
                '<div class="clip-info"><b>' + esc(clip.name) + "</b><span>" + esc(clip.id) + "</span><span>" + fmt(clip.duration) + "s</span></div>" +
                '<button class="mini-btn danger" data-act="clear-clip">移除</button></div>'
              : '<div class="empty-hint">未绑定视频</div>') +
            "</div>" +
            '<div class="field-row"><div class="field"><label>IN</label><input class="input" type="number" step="0.1" data-field="in" value="' + Number(node.in) + '"></div>' +
            '<div class="field"><label>OUT</label><input class="input" type="number" step="0.1" data-field="out" value="' + Number(node.out) + '"></div></div>');

    const money = node.type === "scene"
      ? '<details class="insp-section" open><summary>金额结算</summary><div class="field"><label for="scene-money-delta">播放结束时增减金额</label><input id="scene-money-delta" class="input" type="number" step="1" data-money-delta value="' +
        (Number(node.moneyDelta) || 0) + '"></div><p class="setting-hint">正数到账，负数扣款，0 不结算。</p></details>'
      : "";

    const outputs =
      node.type === "scene"
        ? '<details class="insp-section" open><summary>下一节点 <button class="mini-btn" data-act="new-next">＋ 新建</button></summary>' +
          '<select class="select" data-field="next">' + nodeOptions(node.next) +
          '<option value="__branch_end__">＋ 新建分支结局</option></select>' +
          '<div class="sub-label">推进条件</div>' + conditionEditor(node.nextCondition, "next") + "</details>"
        : "";

    const branchEnd =
      node.type === "branch_end"
        ? '<details class="insp-section" open><summary>分支结局</summary>' +
          '<div class="field"><label>回连到节点</label><select class="select" data-field="returnTo">' + allNodeOptions(node.returnTo) + "</select></div>" +
          '<p class="setting-hint">分支剧情结束后，展示从起点到该节点、且已经抵达过的剧情树；点击树上的节点即可回到那里。</p></details>'
        : "";

    const ending =
      node.type === "ending"
        ? '<details class="insp-section" open><summary>结局</summary><select class="select" data-field="ending">' +
          '<option value="">（未配置）</option>' +
          P.endings.map((item) => '<option value="' + item.id + '"' + (item.id === node.ending ? " selected" : "") + ">" + esc(item.title + " · " + item.rank) + "</option>").join("") +
          "</select></details>"
        : "";

    const logic =
      node.type === "if"
        ? '<details class="insp-section" open><summary>IF 条件</summary>' +
          conditionEditor(node.condition, "if") +
          '<div class="sub-label">输出</div>' +
          '<div class="field"><label>真 →</label><select class="select" data-field="trueNext">' + nodeOptions(node.trueNext) + "</select></div>" +
          '<div class="field"><label>假 →</label><select class="select" data-field="falseNext">' + nodeOptions(node.falseNext) + "</select></div></details>"
        : node.type === "switch"
        ? '<details class="insp-section" open><summary>Switch 分支 <span>' + ((node.cases || []).length) + "</span>" +
          '<button class="mini-btn" data-act="add-case">＋ case</button></summary>' +
          (node.cases || []).map((item, index) =>
            '<div class="case-card"><div class="case-head"><b>CASE ' + (index + 1) + "</b>" +
            '<input class="input" data-case="' + index + '" data-case-field="label" value="' + esc(item.label || "") + '">' +
            '<button class="line-remove" data-act="del-case" data-case="' + index + '">×</button></div>' +
            conditionEditor(item.condition, "case:" + index) +
            '<select class="select" data-case="' + index + '" data-case-field="next">' + nodeOptions(item.next) + "</select></div>"
          ).join("") +
          '<div class="sub-label">DEFAULT</div><select class="select" data-field="defaultNext">' + nodeOptions(node.defaultNext) + "</select></details>"
        : "";

    insp.innerHTML =
      '<div class="insp-head"><div class="insp-head-left"><span class="type-pill ' + esc(node.type) + '">' + TYPE_LABEL[node.type] + "</span>" +
      "<code>" + esc(node.id) + "</code></div>" +
      '<button class="mini-btn danger" data-act="delete-node">删除</button></div>' +
      '<div class="insp-scroll">' +
      '<h2 class="insp-title">' + esc(node.title?.trim() || "未命名节点") + "</h2>" +
      '<p class="insp-sub">' +
      (isLogic ? "逻辑节点" : isChoice ? ((node.choice && node.choice.options) || []).length + " 个选项" : "场景节点") + "</p>" +
      '<details class="insp-section" open><summary>内容</summary>' + content + "</details>" +
      '<div class="field"><label>所属章节<select class="select" data-node-chapter>' + P.chapters.map((chapter) =>
        '<option value="' + esc(chapter.id) + '"' + (node.chapter === chapter.id ? " selected" : "") + '>' + esc(chapter.title) + '</option>').join("") +
        '</select></label></div>' + (isChoice ? choiceSection(node) : "") + (node.type === "qte" ? qteSection(node, allNodeOptions) : "") + logic + money + (node.type === "scene" ? affectionSection(node) : "") + outputs + branchEnd + ending +
      "</div>";
  }

  function allNodesForSelect(excludeId) {
    return P.nodes.filter((item) => item.id !== excludeId);
  }

  function conditionForPath(node, path) {
    if (path === "if") return node.condition;
    if (path === "next") return node.nextCondition;
    if (path.indexOf("case:") === 0) {
      const index = Number(path.split(":")[1]);
      return node.cases && node.cases[index] ? node.cases[index].condition : null;
    }
    if (path.indexOf("option:") === 0) {
      const index = Number(path.split(":")[1]);
      return node.choice && node.choice.options[index] ? node.choice.options[index].condition : null;
    }
    return null;
  }

  function ensureCondition(node, path) {
    let condition = conditionForPath(node, path);
    if (!condition) {
      condition = { mode: "all", rules: [] };
      if (path === "if") node.condition = condition;
      else if (path === "next") node.nextCondition = condition;
      else if (path.indexOf("case:") === 0) {
        const index = Number(path.split(":")[1]);
        if (node.cases && node.cases[index]) node.cases[index].condition = condition;
      } else if (path.indexOf("option:") === 0) {
        const index = Number(path.split(":")[1]);
        if (node.choice && node.choice.options[index]) node.choice.options[index].condition = condition;
      }
    }
    condition.rules = condition.rules || [];
    return condition;
  }

  function affectionCharacters() {
    return P.fields.filter((field) => field.id.startsWith("aff_"));
  }

  function affectionCharacterOptions(selected) {
    return '<option value="">选择角色</option>' + affectionCharacters().map((field) =>
      '<option value="' + esc(field.id) + '"' + (field.id === selected ? " selected" : "") + '>' + esc(field.label) + '</option>').join("");
  }

  function affectionBadges(node) {
    return ["top"].map((side) => {
      const items = node.affectionEvents || [];
      if (!items.length) return "";
      return '<div class="affection-badges ' + side + '">' + items.map((item) => {
        const name = affectionCharacters().find((field) => field.id === item.field)?.label?.trim();
        return '<button type="button" draggable="true" data-affection-event="' + esc(item.id) + '" title="点击编辑，拖动到另一场景">' +
          (name ? esc(name) : affectionNameWarning()) + ' ♥ · ' + Number(item.at) + 's</button>';
      }).join("") + '</div>';
    }).join("");
  }

  function sceneJournalToolbar(scene) {
    if (scene.type !== "scene") return "";
    if (!scene.journalEvents?.length) return "";
    return '<div class="scene-journal-toolbar">' +
      (scene.journalEvents || []).slice().sort((a, b) => a.at - b.at).map((item) =>
        '<button type="button" draggable="true" data-scene-journal="' + esc(item.id) + '">' + fmt(item.at, 2) + 's · ' + esc(item.title || "未填写标题") + '</button>').join("") + '</div>';
  }

  function openJournalInspector(sceneId, itemId) {
    selectNode(sceneId, false);
    state.journalSelection = itemId;
    renderInspector();
  }

  function setJournalPanelOpen(open) {
    $("#journal-panel").hidden = !open;
    const rail = $('#wb-rail [data-action="journal-panel"]');
    rail.setAttribute("aria-expanded", String(open));
    rail.classList.toggle("is-active", open);
    if (!open) state.journalCatalog = null;
    else renderJournalPanel();
  }

  function renderJournalPanel() {
    const panel = $("#journal-panel");
    if (panel.hidden) return;
    const entries = P.nodes.flatMap((node) => node.journalEvents || []);
    const item = entries.find((entry) => entry.id === state.journalCatalog);
    const style = P.meta.settings.journalAppearance || {};
    const image = (entry) => entry.image ? '<img src="' + esc(entry.image) + '" alt="">' : "";
    const titleStyle = (entry) => ' style="color:' + esc(entry.titleColor || "#ffffff") + ';font-size:' + Number(entry.titleSize || 18) + 'px"';
    panel.innerHTML = '<h2><button type="button" data-action="journal-collapse" aria-label="收拢日志列表">背包 <span aria-hidden="true">▾</span></button></h2><div class="journal-panel-phone">' + (item
      ? '<h3' + titleStyle(item) + '>' +
        esc(item.title || "未填写标题") + '</h3><figure class="journal-panel-frame" style="--journal-image-fit:' +
        (style.fit === "cover" ? "cover" : "contain") + ';--journal-image-opacity:' + ((style.opacity ?? 100) / 100) + ';--journal-image-width:' + (style.width ?? 100) + '%">' + image(item) +
        '<figcaption>' + esc(item.detail || "") + '</figcaption></figure>'
      : '<div class="journal-panel-grid">' + entries.map((entry) => '<button type="button" data-journal-catalog="' +
        esc(entry.id) + '"><b' + titleStyle(entry) + '>' + esc(entry.title || "未填写标题") + '</b></button>').join("") +
        (entries.length ? '</div>' : '<p>还没有日志</p></div>')) + '</div>' +
      '<div class="field"><label>大图填充<select class="select" data-journal-appearance="fit"><option value="contain">完整显示</option>' +
      '<option value="cover"' + (style.fit === "cover" ? ' selected' : '') + '>填满</option></select></label></div>' +
      '<div class="field"><label>大图宽度<input type="range" min="40" max="100" value="' + (style.width ?? 100) + '" data-journal-appearance="width"></label></div>' +
      '<div class="field"><label>大图不透明度<input type="range" min="0" max="100" value="' + (style.opacity ?? 100) + '" data-journal-appearance="opacity"></label></div>';
  }

  function journalSection(node, selectedId) {
    if (!node.journalEvents?.length) return "";
    const clip = getClip(node);
    const start = Number(node.in) || 0;
    const duration = Math.max(0, Math.min(durationOf(node), clip?.duration > 0 ? clip.duration - start : Infinity));
    return '<details class="insp-section" open><summary>日志</summary>' + node.journalEvents.map((item, index) => {
      if (item.id !== selectedId) return "";
      const attrs = ' data-journal-index="' + index + '" data-journal-field="';
      return '<div class="choice-style-box" id="journal-' + esc(item.id) + '" data-journal-editor>' +
        '<div class="section-head"><h3>解锁日志</h3><button type="button" class="mini-btn danger" data-act="delete-journal" data-index="' +
        index + '">删除</button></div>' +
        '<div class="field"><label>大标题<input class="input"' + attrs + 'title" value="' + esc(item.title || "") + '"></label></div>' +
        '<div class="field-row"><label>标题字号<input class="input" type="number" min="12" max="36"' + attrs + 'titleSize" value="' + Number(item.titleSize || 18) + '"></label>' +
        '<label>标题颜色<input type="color"' + attrs + 'titleColor" value="' + esc(item.titleColor || "#ffffff") + '"></label></div>' +
        '<div class="qte-preview journal-position-preview" title="点击或拖动设置日志提示位置" data-journal-preview="' + index + '"' + interactionPreviewRatio(clip) + '>' +
        (clip?.file ? '<video src="' + esc(clip.file) + '" data-scene-start="' + start + '" preload="auto" muted playsinline' +
          (clip.poster ? ' poster="' + esc(clip.poster) + '"' : '') + '></video>' :
          clip?.poster ? '<img class="journal-frame" src="' + esc(clip.poster) + '" alt="">' : '') +
        '<span class="journal-unlock" data-journal-preview-handle style="left:' + Number(item.x ?? 50) + '%;top:' + Number(item.y ?? 35) + '%">' +
        (item.image ? '<img src="' + esc(item.image) + '" alt="">' : "") + '<b style="color:' + esc(item.titleColor || "#ffffff") + ';font-size:calc(' + Number(item.titleSize || 18) + ' * 100cqw / 390)">' +
        esc(item.title || "日志") + '</b></span></div>' +
        '<label>解锁时间 <output></output><input type="range" min="0" max="' + duration +
        '" step="0.01" data-journal-time="' + index + '" value="' + Math.min(duration, Number(item.at) || 0) + '"></label>' +
        '<div class="field"><label>缩略图<input type="file" accept="image/png,image/webp,image/jpeg"' + attrs + 'image"></label>' +
        (item.image ? '<img class="journal-editor-thumbnail" src="' + esc(item.image) + '" alt="">' : '') +
        '</div><div class="field"><label>详情<textarea class="input" rows="4"' + attrs + 'detail">' +
        esc(item.detail || "") + '</textarea></label></div></div>';
    }).join("") + '</details>';
  }

  function affectionNameWarning() {
    return '<b class="affection-name-warning" title="请先选择好感度角色" aria-label="请先选择好感度角色">!</b>';
  }

  function updateAffectionFrame(slider) {
    const row = slider.closest("[data-affection-editor], [data-journal-editor], .qte-inspector");
    const clip = row.querySelector("video");
    row.querySelector("output").textContent = fmt(slider.value, 2) + " 秒";
    if (!clip) return;
    const update = () => {
      const time = Number(clip.dataset.sceneStart) + Number(slider.value);
      clip.currentTime = Math.max(0, Math.min(time, Math.max(0, clip.duration - 0.04)));
    };
    if (clip.readyState >= 1) update();
    else clip.onloadedmetadata = update;
  }

  function interactionPreviewRatio(clip) {
    return ' data-media-fit="' + (isPortraitMedia(clip) ? "contain" : "cover") + '"';
  }

  function affectionSection(node) {
    const clip = getClip(node);
    const sceneStart = Math.max(0, Number(node.in) || 0);
    const duration = Math.max(0, Math.min(durationOf(node), clip?.duration > 0 ? clip.duration - sceneStart : Infinity));
    return '<details class="insp-section" open><summary>好感度</summary>' +
      '<button type="button" class="mini-btn" data-act="affection-characters">管理角色</button>' +
      (node.affectionEvents || []).map((item, index) => {
        const name = affectionCharacters().find((field) => field.id === item.field)?.label?.trim();
        const attr = ' data-affection-index="' + index + '" data-affection-field="';
        const number = (key, label, min, max, step) => '<label>' + label + '<input class="input" type="number" min="' + min +
          '" max="' + max + '" step="' + step + '" value="' + Number(item[key] ?? (key === "duration" ? 1.05 : 0)) + '"' + attr + key + '"></label>';
        return '<div class="choice-style-box" data-affection-editor id="affection-' + esc(item.id) + '">' +
          '<select class="select"' + attr + 'field">' + affectionCharacterOptions(item.field) + '</select>' +
          '<div class="qte-preview affection-preview" data-affection-preview="' + index + '" title="点击调整爱心位置"' + interactionPreviewRatio(clip) + '>' +
          (clip?.file ? '<video data-scene-start="' + sceneStart + '" src="' + esc(clip.file) + '" preload="auto" muted playsinline' +
            (clip.poster ? ' poster="' + esc(clip.poster) + '"' : '') + '></video>' :
            clip?.poster ? '<img class="affection-frame" src="' + esc(clip.poster) + '" alt="">' : '') +
          '<span class="affection-preview-heart" style="left:' + Number(item.x) + '%;top:' + Number(item.y) + '%;width:' + Number(item.size) + '%">' +
          '<em class="affection-heart-name">' + (name ? esc(name) : affectionNameWarning()) + '</em>' +
          (item.image ? '<img src="' + esc(item.image) + '" alt="">' : '<b class="affection-preview-art">♥</b>') + '</span></div>' +
          '<label>出现时间 <output></output><input type="range" min="0" max="' + duration +
          '" step="0.01" data-affection-position="' + index + '" value="' + Math.min(duration, Number(item.at) || 0) + '"></label>' +
          number("duration", "持续时长（秒）", 0.2, 20, 0.1) +
          '<div class="field-row">' + number("x", "横向 %", 0, 100, 1) + number("y", "纵向 %", 0, 100, 1) +
          number("size", "宽度 %", 5, 60, 1) + '</div>' +

          '<label>爱心图片<input type="file" accept="image/png,image/webp,image/jpeg"' + attr + 'image"></label>' +
          (item.image ? '<button class="mini-btn" data-act="clear-affection-image" data-index="' + index + '">恢复默认爱心</button>' : '') +
          '<button type="button" class="mini-btn danger" data-act="delete-affection" data-index="' + index + '">删除事件</button></div>';
      }).join("") + '</details>';
  }

  function openAffectionCharacters() {
    showModal({
      kicker: "AFFECTION",
      title: "好感度角色",
      body: '<form id="affection-characters"><div class="field-row"><input class="input" name="label" placeholder="角色名称" required>' +
        '<input class="input" name="initial" type="number" value="0" required><button class="mini-btn">新增角色</button></div></form>' +
        affectionCharacters().map((field) => '<div class="field-row"><input class="input" data-character-name="' + esc(field.id) +
          '" value="' + esc(field.label) + '" aria-label="角色名称"><input class="input" type="number" data-character-initial="' +
          esc(field.id) + '" value="' + Number(field.default) + '" aria-label="初始好感度"><label><input type="checkbox" data-character-remove="' +
          esc(field.id) + '">删除</label></div>').join("") +
        '<button type="button" class="mini-btn danger" id="remove-affection-characters">删除所选角色</button>',
    });
    $("#affection-characters").onsubmit = (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const label = String(form.get("label")).trim();
      if (!label) return;
      P.fields.push({ id: "aff_" + crypto.randomUUID().slice(0, 24), label, type: "number", default: Number(form.get("initial")) || 0 });
      markDirty();
      openAffectionCharacters();
      renderInspector();
    };
    $$("[data-character-name], [data-character-initial]").forEach((input) => {
      input.onchange = () => {
        const field = P.fields.find((entry) => entry.id === (input.dataset.characterName || input.dataset.characterInitial));
        if (input.dataset.characterName) field.label = input.value.trim() || field.label;
        else field.default = Number(input.value) || 0;
        markDirty();
        renderInspector();
        renderCanvas();
      };
    });
    $("#remove-affection-characters").onclick = () => {
      const ids = new Set($$("[data-character-remove]:checked").map((item) => item.dataset.characterRemove));
      if (!ids.size) return;
      const inUse = P.nodes.some((node) => node.affectionEvents?.some((item) => ids.has(item.field)) ||
        [node.condition, node.nextCondition, ...(node.cases || []).map((item) => item.condition),
          ...(node.choice?.options || []).map((item) => item.condition || item.require)]
          .some((condition) => condition?.rules?.some((rule) => ids.has(rule.field))));
      if (inUse) return toast("请先解除所选角色关联的事件和条件");
      P.fields = P.fields.filter((field) => !ids.has(field.id));
      markDirty();
      openAffectionCharacters();
      renderInspector();
    };
  }

  function conditionEditor(condition, path) {
    const c = condition || { mode: "all", rules: [] };
    const rules = c.rules || [];
    const fields = P.fields || [];
    const choiceRule = selectedNode()?.type === "choice";
    const fieldOptionHtml = (selected) => choiceRule
      ? '<option value="">条件类型</option><option value="money"' + (selected === "money" ? " selected" : "") +
        '>金额</option><option value="affection"' + (selected === "affection" || selected?.startsWith("aff_") ? " selected" : "") +
        '>好感度</option>' + (selected && selected !== "money" && selected !== "affection" && !selected.startsWith("aff_")
          ? '<option selected value="' + esc(selected) + '">' + esc(fields.find((field) => field.id === selected)?.label || selected) + '</option>' : '')
      :
      '<option value="">字段</option>' +
      fields.map((field) => '<option value="' + esc(field.id) + '"' + (field.id === selected ? " selected" : "") + ">" + esc(field.label || field.id) + "</option>").join("");
    return (
      '<div class="cond-editor" data-cond-editor="' + esc(path) + '">' +
      '<div class="cond-mode"><span>满足</span><select class="select" data-cond-mode="' + esc(path) + '">' +
      '<option value="all"' + (c.mode !== "any" ? " selected" : "") + ">全部 AND</option>" +
      '<option value="any"' + (c.mode === "any" ? " selected" : "") + ">任一 OR</option></select>" +
      (choiceRule ? '<button class="mini-btn" data-act="affection-characters">管理角色</button></div>' : '<button class="mini-btn" data-act="add-field">＋ 字段</button></div>') +
      (choiceRule || fields.length ? "" : '<div class="empty-hint small">还没有条件字段，先添加字段。</div>') +
      rules.map((rule, index) =>
        '<div class="rule-row">' +
        '<select class="select" data-cond-path="' + esc(path) + '" data-rule="' + index + '" data-rule-part="field">' +
        fieldOptionHtml(rule.field) + "</select>" +
        (choiceRule && (rule.field === "affection" || rule.field?.startsWith("aff_"))
          ? '<select class="select" data-cond-path="' + esc(path) + '" data-rule="' + index + '" data-rule-part="character">' +
            affectionCharacterOptions(rule.field) + '</select>' : "") +
        '<select class="select op" data-cond-path="' + esc(path) + '" data-rule="' + index + '" data-rule-part="op">' +
        ["==", "!=", ">", ">=", "<", "<=", "contains"].map((op) => '<option value="' + op + '"' + ((rule.op || "==") === op ? " selected" : "") + ">" + op + "</option>").join("") +
        "</select>" +
        '<input class="input" data-cond-path="' + esc(path) + '" data-rule="' + index + '" data-rule-part="value" value="' + esc(rule.value == null ? "" : rule.value) + '" placeholder="值">' +
        '<button class="line-remove" data-act="del-rule" data-cond-path="' + esc(path) + '" data-rule="' + index + '">×</button>' +
        "</div>"
      ).join("") +
      '<button class="mini-btn add-rule" data-act="add-rule" data-cond-path="' + esc(path) + '">＋ 条件</button>' +
      "</div>"
    );
  }

  function choiceStyle(node) {
    if (!node.choice) node.choice = { prompt: "", timeout: 0, options: [] };
    if (!node.choice.style) {
      node.choice.style = {
        layout: "bottom",
        x: 50,
        y: 82,
        width: 780,
        textColor: "",
        fontSize: 0,
        image: "",
        imageFit: "stretch",
      };
    }
    return node.choice.style;
  }

  const buttonSoundCategories = [
    { id: "click", title: "点击", names: ["柔和点按", "清脆点按", "木质轻击", "塑料开关", "金属轻点", "低沉按键"], hz: [480, 1180, 230, 820, 1520, 160], duration: .08, sweep: -10, wave: "triangle" },
    { id: "confirm", title: "确认", names: ["轻柔确认", "清亮确认", "双音通过", "清晨提示", "短促通过", "上扬确认"], hz: [540, 720, 660, 880, 950, 495], duration: .18, sweep: 8, wave: "sine" },
    { id: "warning", title: "警告", names: ["低音超时", "误触短音", "下降提示", "电子警示", "短促警报", "闷响失败"], hz: [260, 350, 520, 760, 970, 175], duration: .22, sweep: -14, wave: "triangle" },
    { id: "hover", title: "悬停", names: ["细微经过", "轻弹经过", "柔滑经过", "微亮提示", "快速触碰", "低调切换"], hz: [380, 790, 530, 1240, 1030, 290], duration: .045, sweep: 2, wave: "sine" },
    { id: "motion", title: "移动", names: ["轻扫", "短滑动", "柔和掠过", "快速划动", "低频掠过", "收尾滑动"], hz: [180, 330, 420, 600, 110, 250], duration: .31, sweep: -9, wave: "noise" },
    { id: "retro", title: "复古", names: ["像素点按", "像素确认", "街机启动", "电子拨动", "复古警报", "芯片提示"], hz: [560, 730, 390, 960, 270, 810], duration: .14, sweep: 6, wave: "square" },
  ];
  const buttonSoundPresets = buttonSoundCategories.flatMap((group) => group.names.map((name, index) => ({
    id: group.id + "-" + index, name, category: group.id, frequency: group.hz[index],
    duration: +(group.duration * (.75 + index * .12)).toFixed(3),
    sweep: group.sweep + index * 1.5, wave: group.wave, attack: .003, damping: 15 + index * 4,
  })));

  function synthesizeButtonSound({ name, frequency, duration, damping, sweep, wave, attack }) {
    const sampleRate = 22050;
    const samples = Math.round(duration * sampleRate);
    const bytes = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(bytes);
    const word = (offset, label) => [...label].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
    word(0, "RIFF");
    view.setUint32(4, bytes.byteLength - 8, true);
    word(8, "WAVE");
    word(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    word(36, "data");
    view.setUint32(40, samples * 2, true);
    let phase = 0;
    let noise = 123456;
    for (let i = 0; i < samples; i++) {
      const t = i / sampleRate;
      const envelope = Math.min(1, t / Math.max(.001, attack), (duration - t) / .012) * Math.exp(-damping * t);
      phase += 2 * Math.PI * frequency * 2 ** (sweep * (t / duration) / 12) / sampleRate;
      noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
      const base = Math.sin(phase);
      const tone = wave === "noise" ? (noise / 2147483648 - 1) * .65 + base * .35 :
        wave === "square" ? Math.sign(base) * .7 : wave === "triangle" ? Math.asin(base) * 2 / Math.PI :
        base + .2 * Math.sin(phase * 1.5);
      view.setInt16(44 + i * 2, Math.round(tone * envelope * 11000), true);
    }
    return new File([bytes], name + ".wav", { type: "audio/wav" });
  }

  function openButtonSoundLibrary(input) {
    if (!input?.isConnected) return;
    const prefix = "button-sound:";
    const dialog = document.createElement("dialog");
    dialog.className = "charge-workbench sound-library";
    const categories = buttonSoundCategories.map(({ id, title }) => '<option value="' + id + '">' + title + '</option>').join("");
    const numeric = (key, label, min, max, step) =>
      '<label>' + label + '<input type="number" data-generator="' + key + '" min="' + min + '" max="' + max + '" step="' + step + '"></label>';
    dialog.innerHTML = '<header><strong>按钮音效库</strong><button type="button" data-close>关闭</button></header>' +
      '<div class="sound-library-body"><section><h3>挑选音效</h3><div class="sound-library-filters">' +
      '<label>名称<input type="search" data-filter="query"></label>' +
      '<label>来源<select data-filter="source"><option value="">全部</option><option value="preset">内置预制</option><option value="local">已保存到本机</option></select></label>' +
      '<label>用途<select data-filter="category"><option value="">全部</option>' + categories + '<option value="import">导入</option></select></label>' +
      '<label>时长<select data-filter="duration"><option value="">全部</option><option value="short">短 · 100 ms 内</option><option value="medium">中 · 100–250 ms</option><option value="long">长 · 超过 250 ms</option></select></label></div>' +
      '<label>导入音效<input type="file" accept="audio/*,.mp3,.wav,.ogg,.m4a,.aac,.webm" data-import></label>' +
      '<ul data-sounds></ul></section><section><h3>自定义生成</h3>' +
      '<label>从预制开始<select data-preset>' + buttonSoundPresets.map(({ id, name }) =>
        '<option value="' + id + '">' + name + '</option>').join("") + '</select></label>' +
      '<label>保存名称 <input type="text" maxlength="64" data-generator-name></label><div class="sound-library-filters">' +
      '<label>波形<select data-generator="wave"><option value="sine">正弦</option><option value="triangle">三角</option><option value="square">方波</option><option value="noise">噪声</option></select></label>' +
      numeric("frequency", "基频 Hz", 60, 3000, 1) + numeric("duration", "时长 秒", .025, 3, .005) +
      numeric("sweep", "音高变化 半音", -24, 24, 0.5) + numeric("attack", "起音 秒", .001, .1, .001) +
      numeric("damping", "衰减", 1, 80, 1) + '</div><div class="field-row">' +
      '<button type="button" data-preview-generated>试听生成参数</button><button type="button" data-generate>生成并保存到本机</button></div></section>' +
      '<section><h3>搜索音效素材</h3><label>英文关键词 <input type="search" value="soft button click" data-query></label>' +
      '<div><a data-freesound target="_blank" rel="noopener noreferrer">Freesound ↗</a> · <a href="https://mixkit.co/free-sound-effects/click/" target="_blank" rel="noopener noreferrer">Mixkit ↗</a></div>' +
      '<small>下载合适的音效后，从上方导入并选用。使用前请核对素材许可。</small></section><p role="status"></p></div>';
    document.body.append(dialog);
    const get = (selector) => dialog.querySelector(selector);
    const status = get("[role=status]");
    const list = get("[data-sounds]");
    let audio;
    let url;
    function stopAudio() {
      audio?.pause();
      if (url) URL.revokeObjectURL(url);
      audio = null;
      url = null;
    }
    const button = (label, click) => {
      const item = document.createElement("button");
      item.type = "button";
      item.textContent = label;
      item.onclick = click;
      return item;
    };
    let localItems = [];
    function audition(file) {
      stopAudio();
      url = URL.createObjectURL(file);
      audio = new Audio(url);
      audio.play().catch(() => { status.textContent = "无法试听此音效"; });
    }
    function assign(file) {
      if (!input.isConnected) { dialog.close(); return; }
      const data = new DataTransfer();
      data.items.add(file);
      input.files = data.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      dialog.close();
    }
    function renderList() {
      const filter = (name) => get('[data-filter="' + name + '"]').value;
      list.replaceChildren();
      const matches = (item, source) => {
        const category = buttonSoundCategories.find((entry) => entry.id === item.category)?.title || "导入";
        const terms = filter("query").trim().toLowerCase().split(/\s+/);
        const duration = item.duration == null ? "" : item.duration <= .1 ? "short" : item.duration <= .25 ? "medium" : "long";
        return (!filter("source") || filter("source") === source) && (!filter("category") || filter("category") === item.category) &&
          (!filter("duration") || filter("duration") === duration) &&
          terms.every((term) => (item.name + " " + category + " " + item.category).toLowerCase().includes(term));
      };
      function append(item, source) {
        const row = document.createElement("li");
        row.dataset.soundSource = source;
        const name = document.createElement("span");
        name.textContent = item.name + (item.duration ? " · " + Math.round(item.duration * 1000) + " ms" : "");
        const file = () => item.file || synthesizeButtonSound(item);
        row.append(name, button("试听", () => audition(file())), button("选用", async () => {
          const selected = file();
          if (source === "preset" && !await save(selected, item, "preset:" + item.id)) return;
          assign(selected);
        }));
        if (source === "local") row.append(button("删除", async () => {
          try { await deleteMediaBlob(item.key); await refresh(); }
          catch (_) { status.textContent = "删除本机音效失败"; }
        }));
        list.append(row);
      }
      localItems.filter((item) => matches(item, "local")).forEach((item) => append(item, "local"));
      buttonSoundPresets.filter((item) => matches(item, "preset")).forEach((item) => append(item, "preset"));
      if (!list.children.length) list.textContent = "没有符合筛选条件的音效";
    }
    async function refresh() {
      try {
        const db = await openMediaDB();
        const keys = await new Promise((resolve, reject) => {
          const request = db.transaction(MEDIA_STORE, "readonly").objectStore(MEDIA_STORE)
            .getAllKeys(IDBKeyRange.bound(prefix, prefix + "\uffff"));
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const items = await Promise.all(keys.reverse().map(async (key) => [key, await getMediaBlob(key)]));
        if (!dialog.open) return;
        localItems = items.flatMap(([key, value]) => value instanceof File
          ? [{ key, file: value, name: value.name, category: "import" }] : value?.file ? [{ ...value, key }] : []);
      } catch (_) { status.textContent = "无法读取本机音效库"; }
      if (dialog.open) renderList();
    }
    function mediaDuration(file) {
      return new Promise((resolve) => {
        const objectUrl = URL.createObjectURL(file);
        const media = document.createElement("audio");
        const done = () => {
          clearTimeout(timer);
          URL.revokeObjectURL(objectUrl);
          media.onloadedmetadata = media.onerror = null;
          resolve(Number.isFinite(media.duration) ? media.duration : null);
        };
        const timer = setTimeout(done, 1600);
        media.onloadedmetadata = media.onerror = done;
        media.preload = "metadata";
        media.src = objectUrl;
      });
    }
    async function save(file, metadata = {}, id) {
      if (!file || !/\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name) || file.size > 1024 * 1024) {
        status.textContent = "请选择 1 MB 以内的 MP3、WAV、OGG、M4A、AAC 或 WebM。";
        return false;
      }
      const types = { mp3: "mpeg", m4a: "mp4" };
      const ext = file.name.split(".").pop().toLowerCase();
      const normalized = new File([file], file.name, { type: "audio/" + (types[ext] || ext) });
      const key = prefix + (id || Date.now() + "-" + Math.random().toString(36).slice(2));
      const record = { file: normalized, name: metadata.name || file.name, category: metadata.category || "import",
        duration: metadata.duration ?? await mediaDuration(normalized) };
      if (!await putMediaBlob(key, record)) { status.textContent = "保存音效失败"; return false; }
      status.textContent = "已保存到本机音效库";
      await refresh();
      return true;
    }
    const preset = () => buttonSoundPresets.find((item) => item.id === get("[data-preset]").value);
    const fields = [...dialog.querySelectorAll("[data-generator]")];
    function loadPreset() {
      const model = preset();
      get("[data-generator-name]").value = model.name + " 自定义";
      fields.forEach((field) => { field.value = model[field.dataset.generator]; });
    }
    function readGenerator() {
      const model = { ...preset(), name: get("[data-generator-name]").value.trim() || "自定义按钮音效" };
      for (const field of fields) {
        const key = field.dataset.generator;
        model[key] = field.type === "number"
          ? Math.max(Number(field.min), Math.min(Number(field.max), Number.isFinite(field.valueAsNumber) ? field.valueAsNumber : model[key]))
          : field.value;
      }
      return model;
    }
    get("[data-preset]").onchange = loadPreset;
    loadPreset();
    dialog.querySelectorAll("[data-filter]").forEach((field) => field.addEventListener("input", renderList));
    get("[data-preview-generated]").onclick = () => audition(synthesizeButtonSound(readGenerator()));
    const query = get("[data-query]");
    const search = () => { get("[data-freesound]").href = "https://freesound.org/search/?q=" + encodeURIComponent(query.value.trim()); };
    query.oninput = search;
    search();
    get("[data-generate]").onclick = () => {
      const model = readGenerator();
      save(synthesizeButtonSound(model), model);
    };
    get("[data-import]").onchange = (event) => save(event.target.files[0]);
    get("[data-close]").onclick = () => dialog.close();
    dialog.addEventListener("close", () => { stopAudio(); dialog.remove(); }, { once: true });
    dialog.showModal();
    refresh();
  }

  function soundPickerButton() {
    return '<button type="button" class="mini-btn" data-open-button-sound>挑选 / 生成音效</button>';
  }

  function interactionSound(config) {
    return '<div class="field"><label>操作音效 <input type="file" accept=".mp3,.wav,.ogg,.m4a,.aac,.webm,audio/*" data-interaction-sound>' + soundPickerButton() + '</label>' +
      (config.sound ? '<button class="mini-btn" data-act="clear-interaction-sound">移除音效</button>' : '') + '</div>';
  }

  function qteDragSources(node) {
    return node.qte?.sources || [
      { label: "目标 A", x: node.qte?.x ?? 65, y: node.qte?.y ?? 68, next: node.trueNext || null },
      { label: "目标 B", x: 30, y: 70, next: null },
    ];
  }

  function mountPaintPreview() {
    const canvas = $("#inspector [data-paint-canvas]");
    const node = selectedNode();
    if (!canvas || !node?.qte) return;
    const mode = state.paintPreviewMode || "trial";
    const config = node.qte.paint ||= {};
    const drawingMask = mode === "range";
    const prompt = window.FMVDemoBuild.paintPrompt(config);
    if (prompt) canvas.after(prompt);
    if (!drawingMask) canvas.after(window.FMVDemoBuild.paintTimer(config).track);
    const surface = window.FMVDemoBuild.paintSurface(canvas, drawingMask
      ? { brush: config.rangeBrush ?? 14, variation: 0, opacity: 55, fade: 0, color: "#ff5284" } : config);
    const ctx = canvas.getContext("2d");
    if (drawingMask && config.mask) {
      const image = new Image();
      image.onload = () => ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      image.src = config.mask;
    }
    let pointer;
    let previous;
    canvas.onpointerdown = (event) => {
      if (event.button !== 0 || pointer != null) return;
      pointer = event.pointerId;
      canvas.setPointerCapture(pointer);
      previous = surface.point(event);
      if (drawingMask) surface.draw(previous, previous);
      else surface.splash(previous);
    };
    canvas.onpointermove = (event) => {
      if (!drawingMask || pointer !== event.pointerId) return;
      const next = surface.point(event);
      surface.draw(previous, next);
      previous = next;
    };
    canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = (event) => {
      if (event.pointerId !== pointer) return;
      pointer = null;
      if (drawingMask) {
        config.mask = canvas.toDataURL("image/png");
        markDirty();
      }
    };
    if (!drawingMask) {
      let last = performance.now();
      const tick = (now) => {
        if (!canvas.isConnected) return;
        surface.tickSplashes(Math.min(0.25, Math.max(0, (now - last) / 1000)));
        last = now;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  function paintQteSettings(qte, nodeOptions) {
    const paint = qte.paint || {};
    const attrs = ' data-qte-paint="';
    const number = (key, label, fallback, min, max, step = 1) => '<label>' + label +
      '<input class="input" type="number" min="' + min + '" max="' + max + '" step="' + step + '" value="' + Number(paint[key] ?? fallback) + '"' + attrs + key + '"></label>';
    const text = (key, label, fallback = "") => '<label>' + label + '<input class="input"' + attrs + key + '" value="' +
      esc(paint[key] ?? fallback) + '"></label>';
    const image = (key, label) => '<div class="field"><label>' + label +
      '<input type="file" accept="image/png,image/webp,image/jpeg"' + attrs + key + '"></label>' +
      '<button type="button" class="mini-btn" data-act="clear-paint-image" data-key="' + key + '"' +
      (paint[key] ? "" : " hidden") + '>移除' + label + '</button>'  + '</div>';
    const exit = (key, label) => '<label>' + label + '<select class="select"' + attrs + key + '">' +
      nodeOptions(paint[key]).replace("（未连接）", "保留片尾走向") + '</select></label>';
    const color = (key, label, fallback) => '<label>' + label + ' <input type="color"' + attrs + key +
      '" value="' + esc(paint[key] || fallback) + '"></label>';
    const select = (key, label, choices) => '<label>' + label + '<select class="select"' + attrs + key + '">' +
      Object.entries(choices).map(([value, title]) => '<option value="' + value + '"' +
        (paint[key] === value ? ' selected' : '') + '>' + title + '</option>').join("") + '</select></label>';
    return {
      timer: '<fieldset><legend>时间条</legend><div class="qte-editor-coordinates">' +
        number("timerWidth", "宽度 %", 70, 10, 100) + number("timerHeight", "高度 %", 1.2, 0.4, 8, 0.1) +
        number("timerX", "横向 %", 50, 0, 100, 0.1) + number("timerBottom", "距底部 %", 10, 0, 92, 0.1) + number("timerRadius", "圆角", 50, 0, 50) + '</div>' +
        color("timerTrackColor", "底色", "#292536") + color("timerFillColor", "剩余时间颜色", "#ed9e16") +
        image("timerTrackImage", "底轨贴图") + image("timerFillImage", "填充贴图") + '</fieldset>',
      results: '<div class="qte-editor-coordinates">' + number("coverage", "成功覆盖率 %", 65, 1, 100) +
        number("failureCoverage", "失败覆盖率 %", 15, 0, 100) +
        number("idleTimeout", "无操作秒数（0 关闭）", 0, 0, 60, 0.1) + '</div>' +
        exit("timeoutNext", "操作到时去向") + exit("idleNext", "无操作超时去向"),
      marker: '<fieldset><legend>提示标志</legend>' + text("markerText", "提示文字（留空隐藏）") +
        image("markerImage", "提示图片") + '<div class="qte-editor-coordinates">' +
        number("markerX", "横向 %", 50, 0, 100, 0.1) + number("markerY", "纵向 %", 42, 0, 100, 0.1) +
        number("markerSize", "标志宽度 %", 20, 5, 60) +
        number("markerTime", "显示秒数", 2, 0, 60, 0.1) + '</div>' +
        '<fieldset><legend>文字样式</legend>' +
        select("markerFont", "字体", { "": "默认", system: "系统黑体", serif: "衬线体", rounded: "微软雅黑", mono: "等宽体" }) +
        color("markerTextColor", "文字颜色", "#ffffff") +
        number("markerFontSize", "字号", 16, 8, 64) + number("markerSway", "左右摇摆幅度 ±°", 0, 0, 15, 0.5) +
        select("markerTextFrame", "文字边框", { "": "无", solid: "实线", dashed: "虚线" }) +
        color("markerTextFrameColor", "文字框颜色", "#ffffff") +
        number("markerTextFrameStroke", "文字框线宽", 1, 1, 8) + number("markerTextFrameRadius", "文字框圆角", 6, 0, 40) +
        '</fieldset><fieldset><legend>独立虚线提示框</legend><label><input type="checkbox"' + attrs + 'markerOutline"' +
        (paint.markerOutline ? ' checked' : '') + '> 显示虚线提示框</label>' +
        number("markerOutlineX", "虚线框横向 %", paint.markerX ?? 50, 0, 100, 0.1) +
        number("markerOutlineY", "虚线框纵向 %", paint.markerY ?? 42, 0, 100, 0.1) +
        color("markerOutlineColor", "虚线颜色", "#ffffff") + number("markerOutlineWidth", "宽度 %", 26, 5, 100) +
        number("markerOutlineHeight", "高度（随画面缩放）", 60, 12, 1600) + number("markerOutlineStroke", "线宽", 2, 1, 12) +
        number("markerOutlineRadius", "圆角", 10, 0, 60) + '</fieldset></fieldset>',
      appearance: '<details class="choice-style-box" data-qte-advanced="paint"' + qteAdvancedOpen("paint") +
        '><summary>泼溅与演出</summary><div class="qte-editor-coordinates">' +
        number("brush", "泼溅大小 %", 12, 2, 50) + number("variation", "大小浮动 %", 25, 0, 75) +
        number("angleVariation", "角度浮动 ±°", 30, 0, 180) +
        number("opacity", "颜料不透明度 %", 85, 5, 100) +
        number("fade", "淡出秒数（0 不淡出）", 2, 0, 30, 0.1) + '</div>' +
        '<label>颜色 <input type="color"' + attrs + 'color" value="' + esc(paint.color || "#df446e") + '"></label>' +
        image("texture", "颜料纹理") + number("resultTime", "结果动画秒数", 0.65, 0, 5, 0.05) +
        '<label>等待与涂抹背景<select class="select"' + attrs + 'backgroundId"><option value="">使用当前场景画面</option>' +
        P.assets.filter((asset) => asset.type === "video").map((asset) => '<option value="' + esc(asset.id) + '"' +
          (asset.id === paint.backgroundId ? ' selected' : '') + '>' + esc(asset.name || asset.id) + '</option>').join("") + '</select></label>' +
        '<label>上传循环背景视频<input type="file" accept="video/*,.mp4,.mov,.webm" data-paint-background-upload></label>' +
        number("backgroundStart", "循环起点（秒）", 0, 0, 36000, .1) +
        number("backgroundEnd", "循环终点（秒，0 为片尾）", 0, 0, 36000, .1) +
        '<label>结果动画<select class="select"' + attrs + 'animation">' + Object.entries({ pulse: "弹出", fade: "渐显", none: "无" })
          .map(([value, label]) => '<option value="' + value + '"' + ((paint.animation || "pulse") === value ? ' selected' : '') + '>' + label + '</option>').join("") +
        '</select></label>' + '</details>',
    };
  }

  function qteAdvancedOpen(key) {
    return state.qteAdvanced?.has(key) ? " open" : "";
  }

  function openChargeWorkbench(node) {
    const shared = window.FMVDemoBuild;
    const draft = structuredClone(node.qte || {});
    const charge = draft.charge ||= {};
    const appearance = charge.appearance ||= {};
    const clip = interactionPreviewClip(node);
    const dialog = document.createElement("dialog");
    dialog.className = "charge-workbench";
    const numeric = (attrs, label, min, max, step = 1) => '<label>' + label +
      '<input type="number" min="' + min + '" max="' + max + '" step="' + step + '" ' + attrs + '></label>';
    const position = (group) => numeric('data-transform="' + group + '.x"', "横向 %", 0, 100, 0.1) +
      numeric('data-transform="' + group + '.y"', "纵向 %", 0, 100, 0.1);
    dialog.innerHTML = '<header><strong>长按蓄力</strong><button type="button" data-close>关闭</button></header>' +
      '<div class="charge-workbench-body"><nav aria-label="组件属性">' +
      [["geometry", "位置与大小"], ["meter", "蓄力条外观"], ["audio", "按钮音效"], ["reward", "奖励反馈"]].map(([key, label]) =>
        '<button type="button" data-layer="' + key + '">' + label + '</button>').join("") +
      '<div class="charge-layer-heading">图层</div>' + Object.entries(shared.chargeLayers).map(([key, layer]) => '<button type="button" data-layer="' + key + '">' +
        layer.title + '</button>').join("") + '</nav><div class="charge-workbench-center">' +
      '<div class="charge-workbench-stage" data-stage>' +
      (clip?.poster ? '<img src="' + esc(clip.poster) + '" alt="">' : '') +
      '<button type="button" class="charge-target" data-target aria-label="按住蓄力"><i></i></button>' +
      '<div class="charge-preview-meter" data-meter><i></i></div></div>' +
      '<label>浏览蓄力进度 <input type="range" data-progress min="0" max="100" value="0"></label>' +
      '<div class="charge-workbench-test"><label><input type="checkbox" data-test> 触控试玩</label>' +
      '<button type="button" data-retry-charge hidden>重试</button><output aria-live="polite"></output></div></div>' +
      '<aside><section data-charge-panel="geometry"><fieldset><legend>按钮</legend><div class="charge-field-grid">' + position("button") +
      numeric('data-transform="button.size"', "直径 %", 10, 60, 0.1) + '</div></fieldset>' +
      '<fieldset><legend>蓄力条</legend><div class="charge-field-grid">' + position("meter") +
      numeric('data-transform="meter.width"', "长度 %", 20, 96) + numeric('data-transform="meter.height"', "厚度 px", 6, 36) +
      rotationDial('data-transform="meter.angle"', charge.angle || 0) +
      '</div></fieldset></section><fieldset data-charge-panel="meter" hidden><legend>蓄力条外观</legend>' +
      numeric('data-transform="meter.shake"', "满蓄力抖动幅度 px", 0, 14, 0.5) +
      numeric('data-transform="meter.shakeAcceleration"', "抖动加速度（0 为匀速增强）", 0, 3, 0.1) +
      numeric('data-transform="meter.shakeFrequency"', "抖动频率 Hz", 1, 24, 0.1) +
      '<div class="charge-field-grid">' + numeric('data-transform="meter.darkBrightness"', "未蓄亮度 %", 0, 100) +
      numeric('data-transform="meter.brightBrightness"', "已蓄亮度 %", 0, 100) + '</div><label>边角<select data-transform="meter.variant"><option value="rounded">圆角</option><option value="flat">平直</option></select></label>' +
      '<div class="charge-field-grid">' +
      [["yellowColor", "不足"], ["green", "通过"], ["redColor", "过度"]].map(([key, label]) =>
        '<label>' + label + '<input type="color" data-meter-color="' + key + '"></label>').join("") +
      '</div></fieldset><fieldset data-charge-panel="audio" hidden><legend>按钮音效</legend>' +
      [["pressSound", "按下"]].map(([key, label]) => '<div><label>' + label +
        '<input type="file" data-charge-sound="' + key + '" accept="audio/*">' + soundPickerButton() + '</label>' +
        '<button type="button" data-audition="' + key + '">试听</button> <button type="button" data-clear-sound="' + key +
        '">移除</button></div>').join("") + '</fieldset>' +
      '<fieldset data-charge-panel="reward" hidden><legend>奖励反馈</legend>' +
      '<label>松手时的判定<select data-reward-state><option value="low">蓄力不足</option><option value="pass" selected>蓄力通过</option><option value="high">蓄力过度</option></select></label>' +
      '<div data-reward-steps></div><div class="field-row"><button type="button" data-add-reward>添加效果</button>' +
      '<button type="button" data-preview-reward>单独预览序列</button></div></fieldset><fieldset data-charge-panel="layer" hidden><legend data-layer-title></legend><label><input type="checkbox" data-hidden> 隐藏图层</label>' +
      '<label data-layer-color>颜色 <input type="color" data-color></label>' +
      '<label>不透明度 <input type="range" min="0" max="100" data-opacity></label>' +
      '<div data-image-fields><label>背板图片 <input type="file" accept="image/png,image/jpeg,image/webp" data-image></label>' +
      '<button type="button" data-remove-image>移除图片</button><div data-image-transform>' +
      '<label>适配<select data-image-value="fit"><option value="contain">保留比例</option><option value="cover">填满裁切</option><option value="stretch">自由拉伸</option></select></label>' +
      '<div class="charge-field-grid">' +
      numeric('data-image-value="width"', "宽度 %", 10, 300) + numeric('data-image-value="height"', "高度 %", 10, 300) +
      numeric('data-image-value="x"', "横向偏移 %", -100, 100) + numeric('data-image-value="y"', "纵向偏移 %", -100, 100) +
      '</div></div></div><div data-needle-fields class="charge-field-grid">' +
      numeric('data-needle-value="width"', "游标宽度 px", 1, 24) +
      numeric('data-needle-value="height"', "游标高度 %", 20, 240) +
      numeric('data-needle-value="radius"', "圆角 px", 0, 20) + '</div>' +
      '<button type="button" data-reset-layer>恢复本层默认</button></fieldset></aside></div>' +
      '<footer><button type="button" data-save>应用到节点</button></footer>';
    document.body.append(dialog);
    const get = (selector) => dialog.querySelector(selector);
    const target = get("[data-target]");
    get("[data-stage]").dataset.mediaFit = isPortraitMedia(clip) ? "contain" : "cover";
    const meter = get("[data-meter]");
    const progress = get("[data-progress]");
    const output = get("output");
    let selected = "geometry";
    const testToggle = get("[data-test]");
    const retryTest = get("[data-retry-charge]");
    const resultNames = { low: "蓄力不足", pass: "蓄力通过", high: "蓄力过度", failure: "未通过" };
    let testFrame;
    let unfitTestFrame;
    let rewardPreview;
    let pickingReward = null;
    const rewards = charge.rewards ||= {};
    const rewardState = get("[data-reward-state]");
    const rewardList = get("[data-reward-steps]");
    const rewardSteps = () => rewards[rewardState.value] ||= [];
    const defaults = {
      button: { x: 65, y: 68, size: 22 },
      meter: { x: 50, y: 52, width: 64, height: 14, angle: 0, shake: 0, shakeAcceleration: 0, shakeFrequency: 7, darkBrightness: 28, brightBrightness: 100, variant: "rounded" },
      image: { x: 0, y: 0, width: 100, height: 100, fit: "contain" },
      needle: { width: 3, height: 140, radius: 2 },
    };
    const groups = { button: draft, meter: charge };
    const valueOf = (field) => field.type === "number"
      ? Math.max(Number(field.min), Math.min(Number(field.max), Number(field.value))) : field.value;
    const soundFor = (key) => charge[key] ?? (key === "pressSound" ? draft.sound : "");
    const audition = (key) => { if (soundFor(key)) new Audio(soundFor(key)).play().catch(() => {}); };
    function refreshGeometry() {
      dialog.querySelectorAll("[data-transform]").forEach((field) => {
        const [group, key] = field.dataset.transform.split(".");
        field.value = groups[group][key] ?? defaults[group][key];
        if (key === "angle") {
          field.value = ((Number(field.value) % 360) + 360) % 360;
          field.closest(".rotation-dial").style.setProperty("--angle", field.value + "deg");
        }
      });
    }
    function refreshSound() {
      dialog.querySelectorAll("[data-audition], [data-clear-sound]").forEach((button) => {
        button.disabled = !soundFor(button.dataset.audition || button.dataset.clearSound);
      });
    }
    const clamp = (value) => Math.max(0, Math.min(100, Number(value) || 0));
    const percent = () => Number(progress.value);
    function paint() {
      const model = shared.chargeMeter(charge);
      target.style.cssText = "left:" + (draft.x ?? 65) + "%;top:" + (draft.y ?? 68) + "%;width:" + (draft.size ?? 22) + "%";
      meter.classList.toggle("flat", model.variant === "flat");
      meter.style.cssText = model.style;
      meter.firstElementChild.style.left = percent() + "%";
      shared.paintChargeAppearance(target, meter, appearance, percent(), percent() > 0 ? "held" : "idle");
      const outcome = shared.chargeOutcome(model, model.scale * (percent() / 100));
      output.value = percent() + "% · " + resultNames[outcome];
    }
    function select(key) {
      selected = key;
      const layer = shared.chargeLayers[key];
      dialog.querySelectorAll("[data-charge-panel]").forEach((panel) => {
        panel.hidden = panel.dataset.chargePanel !== (layer ? "layer" : key);
      });
      dialog.querySelectorAll("[data-layer]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.layer === key)));
      get("aside").scrollTop = 0;
      if (!layer) return;
      const style = appearance[key] || {};
      get("[data-layer-title]").textContent = layer.title;
      get("[data-hidden]").checked = !!style.hidden;
      get("[data-layer-color]").hidden = key === "fill";
      get("[data-color]").value = style.color || layer.color;
      get("[data-opacity]").value = style.opacity ?? 100;
      get("[data-image-fields]").hidden = !layer.image;
      get("[data-image-transform]").hidden = !style.image;
      get("[data-remove-image]").disabled = !style.image;
      get("[data-needle-fields]").hidden = key !== "needle";
      dialog.querySelectorAll("[data-image-value]").forEach((field) => {
        field.value = style.transform?.[field.dataset.imageValue] ?? defaults.image[field.dataset.imageValue];
      });
      dialog.querySelectorAll("[data-needle-value]").forEach((field) => {
        field.value = style[field.dataset.needleValue] ?? defaults.needle[field.dataset.needleValue];
      });
    }
    const update = (key, value) => {
      (appearance[selected] ||= {})[key] = value;
      paint();
    };
    dialog.querySelectorAll("[data-layer]").forEach((button) => button.onclick = () => select(button.dataset.layer));
    get("[data-hidden]").onchange = (event) => update("hidden", event.target.checked);
    get("[data-color]").oninput = (event) => update("color", event.target.value);
    get("[data-opacity]").oninput = (event) => update("opacity", Number(event.target.value));
    get("[data-reset-layer]").onclick = () => { delete appearance[selected]; select(selected); paint(); };
    get("[data-remove-image]").onclick = () => { update("image", ""); select(selected); };
    get("[data-image]").onchange = async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      const image = await imageFileToDataUrl(file, 900, 900);
      if (image && dialog.open) { (appearance.plate ||= {}).image = image; select(selected); paint(); }
    };
    dialog.querySelectorAll("[data-transform]").forEach((field) => {
      const [group, key] = field.dataset.transform.split(".");
      const apply = () => {
        if (field.value === "") return;
        groups[group][key] = valueOf(field);
        if (key === "angle") field.closest(".rotation-dial").style.setProperty("--angle", field.value + "deg");
        paint();
      };
      field.addEventListener("input", apply);
      if (key === "angle") field.addEventListener("change", apply);
    });
    dialog.addEventListener("pointerdown", startRotationDial);
    dialog.querySelectorAll("[data-image-value], [data-needle-value]").forEach((field) => field.oninput = () => {
      if (field.value === "") return;
      if (field.dataset.imageValue) ((appearance.plate ||= {}).transform ||= {})[field.dataset.imageValue] = valueOf(field);
      else (appearance.needle ||= {})[field.dataset.needleValue] = valueOf(field);
      paint();
    });
    const colors = { yellowColor: "#f4cb58", green: "#61d990", redColor: "#f36b73" };
    dialog.querySelectorAll("[data-meter-color]").forEach((field) => {
      const key = field.dataset.meterColor;
      field.value = charge[key] || colors[key];
      field.oninput = () => { charge[key] = field.value; paint(); };
    });
    dialog.querySelectorAll("[data-charge-sound]").forEach((field) => field.onchange = () => {
      const file = field.files[0];
      if (!file || !/^audio\/(mpeg|wav|ogg|mp4|aac|webm|x-wav)$/.test(file.type)) return;
      const reader = new FileReader();
      reader.onload = () => { if (dialog.open) { charge[field.dataset.chargeSound] = reader.result; refreshSound(); } };
      reader.readAsDataURL(file);
      field.value = "";
    });
    dialog.querySelectorAll("[data-audition]").forEach((button) => button.onclick = () => audition(button.dataset.audition));
    dialog.querySelectorAll("[data-clear-sound]").forEach((button) => button.onclick = () => {
      charge[button.dataset.clearSound] = "";
      refreshSound();
    });
    function previewReward(state) {
      rewardPreview?.cancel();
      rewardPreview = shared.playInteractionReward(get("[data-stage]"), { button: target, meter }, rewards[state]);
    }
    function renderRewards() {
      const steps = rewardSteps();
      const options = (choices, current) => Object.entries(choices).map(([value, label]) =>
        '<option value="' + value + '"' + (current === value ? ' selected' : '') + '>' + label + '</option>').join("");
      const field = (key, label, min, max, step, value) =>
        '<label>' + label + '<input type="number" data-reward-field="' + key + '" min="' + min + '" max="' + max +
        '" step="' + step + '" value="' + Number(value) + '"></label>';
      const shapeEditor = (effect) => {
        if (effect.type !== "shape") return "";
        const points = effect.points || [];
        return '<label>自定义形状贴图<input type="file" accept="image/png,image/jpeg,image/webp" data-reward-image></label>' +
          '<button type="button" data-reward-clear-image' + (effect.image ? '' : ' disabled') + '>移除贴图</button>' +
          '<button type="button" class="reward-shape-pad" data-reward-shape-pad aria-label="依次点选多边形顶点">' +
          '<span data-reward-shape-fill></span>' + points.map((point) => '<i style="left:' + clamp(point.x) +
          '%;top:' + clamp(point.y) + '%"></i>').join("") + '</button>' +
          '<div class="field-row"><button type="button" data-reward-undo-point' + (points.length ? '' : ' disabled') +
          '>撤销顶点</button><button type="button" data-reward-clear-points' + (points.length ? '' : ' disabled') +
          '>清空顶点</button></div><small>在方格内依次点选顶点，至少三点闭合。</small>';
      };
      rewardList.innerHTML = steps.map((effect, index) => '<fieldset data-reward-step="' + index +
        '"><legend>效果 ' + (index + 1) + '</legend><div class="field-row">' +
        '<button type="button" data-reward-move="-1"' + (index === 0 ? ' disabled' : '') + '>上移</button>' +
        '<button type="button" data-reward-move="1"' + (index === steps.length - 1 ? ' disabled' : '') + '>下移</button>' +
        '<button type="button" data-reward-remove>删除</button></div>' +
        '<label>效果<select data-reward-field="type">' + options(shared.rewardEffects, effect.type) + '</select></label>' +
        '<label>出现位置<select data-reward-field="anchor">' + options({ button: "按钮", meter: "蓄力条", screen: "屏幕中心", custom: "自定义位置" }, effect.anchor) + '</select></label>' +
        (effect.anchor === "custom" ? '<div class="charge-field-grid">' +
          field("x", "横向 %", 0, 100, .1, effect.x ?? 50) + field("y", "纵向 %", 0, 100, .1, effect.y ?? 50) +
          '</div><button type="button" data-reward-pick>在画面取点</button>' : "") +
        (effect.type === "godot" ? '<label>导入 Godot 动效包<input type="file" accept=".fmvfx,.json" data-reward-godot></label>' +
          (effect.atlas ? '<small>' + effect.atlas.frames + ' 帧 · ' + effect.atlas.fps + ' FPS</small>' : '') : "") +
        shapeEditor(effect) + '<label>音效<input type="file" accept="audio/*" data-reward-sound>' + soundPickerButton() + '</label>' +
        '<div class="field-row"><button type="button" data-reward-audition' + (effect.sound ? '' : ' disabled') +
        '>试听</button><button type="button" data-reward-clear-sound' + (effect.sound ? '' : ' disabled') + '>移除音效</button></div>' +
        '<label>颜色<input type="color" data-reward-field="color" value="' + esc(effect.color || "#89e7ff") + '"></label>' +
        '<div class="charge-field-grid">' +
        field("duration", "时长 秒", .1, 3, .05, effect.duration ?? .35) +
        field("delay", "延迟 秒", 0, 3, .05, effect.delay ?? 0) +
        field("size", effect.anchor === "button" || effect.anchor === "meter" ? "控件区域比例 %" : "屏宽比例 %", 5, 140, 1,
          effect.size ?? (effect.anchor === "button" || effect.anchor === "meter" ? 100 : 28)) +
        field("opacity", "强度 %", 10, 100, 1, effect.opacity ?? 80) +
        (effect.type === "sparks" ? field("count", "星屑数量", 4, 24, 1, effect.count ?? 10) : '') +
        (effect.type === "shake" ? field("amplitude", "抖动幅度 px", 2, 40, 1, effect.amplitude ?? 14) : '') +
        '</div><label><input type="checkbox" data-reward-field="together"' + (index === 0 ? ' disabled' : '') +
        (index > 0 && effect.together ? ' checked' : '') + '> 与上一步同时播放</label></fieldset>').join("") ||
        '<p class="qte-editor-hint">此状态还没有效果</p>';
      rewardList.querySelectorAll("[data-reward-shape-fill]").forEach((sample) => {
        const effect = steps[Number(sample.closest("[data-reward-step]").dataset.rewardStep)];
        sample.style.clipPath = !effect.image || effect.points?.length >= 3 ? shared.rewardShapePath(effect.points) : "none";
        if (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(effect.image || "")) {
          sample.style.backgroundImage = 'url("' + effect.image + '")';
        } else sample.style.backgroundColor = effect.color || "#89e7ff";
      });
      get("[data-preview-reward]").disabled = !steps.length;
      get("[data-add-reward]").disabled = steps.length >= 12;
    }
    const stage = get("[data-stage]");
    function stopPicking() {
      pickingReward = null;
      stage.classList.remove("is-picking-reward");
    }
    rewardState.onchange = () => { stopPicking(); renderRewards(); };
    stage.addEventListener("pointerdown", (event) => {
      if (!pickingReward || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const bounds = stage.getBoundingClientRect();
      pickingReward.x = Math.round(clamp((event.clientX - bounds.left) * 100 / bounds.width) * 10) / 10;
      pickingReward.y = Math.round(clamp((event.clientY - bounds.top) * 100 / bounds.height) * 10) / 10;
      stopPicking();
      renderRewards();
    }, true);
    get("[data-add-reward]").onclick = () => {
      rewardSteps().push({ type: "pulse", anchor: "button", color: "#89e7ff", duration: .35 });
      renderRewards();
    };
    get("[data-preview-reward]").onclick = () => previewReward(rewardState.value);
    rewardList.addEventListener("click", (event) => {
      const button = event.target.closest("button");
      if (!button || button.hasAttribute("data-open-button-sound")) return;
      const index = Number(button.closest("[data-reward-step]").dataset.rewardStep);
      const steps = rewardSteps();
      const effect = steps[index];
      stopPicking();
      if (button.hasAttribute("data-reward-pick")) {
        pickingReward = effect;
        stage.classList.add("is-picking-reward");
        button.textContent = "请点击预览画面";
        return;
      }
      if (button.hasAttribute("data-reward-audition")) {
        if (effect.sound) new Audio(effect.sound).play().catch(() => {});
        return;
      }
      if (button.hasAttribute("data-reward-shape-pad")) {
        const points = effect.points ||= [];
        if (points.length >= 24 || event.detail === 0) return;
        const bounds = button.getBoundingClientRect();
        points.push({
          x: Math.round(clamp((event.clientX - bounds.left) * 100 / bounds.width)),
          y: Math.round(clamp((event.clientY - bounds.top) * 100 / bounds.height)),
        });
      } else if (button.hasAttribute("data-reward-undo-point")) effect.points.pop();
      else if (button.hasAttribute("data-reward-clear-points")) effect.points = [];
      else if (button.hasAttribute("data-reward-clear-image")) delete effect.image;
      else if (button.hasAttribute("data-reward-clear-sound")) delete effect.sound;
      else if (button.hasAttribute("data-reward-remove")) steps.splice(index, 1);
      else if (button.dataset.rewardMove) {
        const next = index + Number(button.dataset.rewardMove);
        if (next < 0 || next >= steps.length) return;
        [steps[index], steps[next]] = [steps[next], steps[index]];
      }
      renderRewards();
    });
    rewardList.addEventListener("change", async (event) => {
      const field = event.target;
      if (field.matches("[data-reward-godot]")) {
        const file = field.files[0];
        const steps = rewardSteps();
        const effect = steps[Number(field.closest("[data-reward-step]").dataset.rewardStep)];
        if (!file || !effect) return;
        try {
          if (file.size > 3_000_000) throw new Error("too large");
          const pack = shared.godotEffectPack(JSON.parse(await file.text()));
          if (!pack) throw new Error("invalid pack");
          if (dialog.open && steps.includes(effect)) {
            effect.atlas = pack;
            effect.duration = Math.max(.1, Math.min(3, pack.frames / pack.fps));
            renderRewards();
          }
        } catch (_) { toast("无法导入 Godot 动效包，请检查格式和文件大小"); }
        return;
      }
      if (field.matches("[data-reward-image], [data-reward-sound]")) {
        const file = field.files[0];
        if (!file) return;
        const effect = rewardSteps()[Number(field.closest("[data-reward-step]").dataset.rewardStep)];
        if (field.hasAttribute("data-reward-image")) {
          const image = await imageFileToDataUrl(file, 700, 700);
          if (image && dialog.open) { effect.image = image; renderRewards(); }
        } else if (file.size <= 1024 * 1024 && /^audio\//.test(file.type)) {
          const reader = new FileReader();
          reader.onload = () => { if (dialog.open) { effect.sound = reader.result; renderRewards(); } };
          reader.readAsDataURL(file);
        }
        return;
      }
      const key = field.dataset.rewardField;
      if (!key || field.value === "") return;
      const effect = rewardSteps()[Number(field.closest("[data-reward-step]").dataset.rewardStep)];
      effect[key] = field.type === "checkbox" ? field.checked : valueOf(field);
      if (key === "type" || key === "anchor" || key === "color") renderRewards();
    });
    renderRewards();
    progress.oninput = paint;
    function stopChargeTest() {
      unfitTestFrame?.();
      unfitTestFrame = null;
      testFrame?.remove();
      testFrame = null;
      progress.disabled = false;
      get("aside").inert = false;
      retryTest.hidden = true;
    }
    function startChargeTest() {
      stopChargeTest();
      stopPicking();
      rewardPreview?.cancel();
      progress.disabled = true;
      get("aside").inert = true;
      output.value = "正在加载试玩";
      const iframe = document.createElement("iframe");
      testFrame = iframe;
      iframe.className = "interaction-workbench-test-frame";
      iframe.title = "长按蓄力触控试玩";
      const url = new URL("../", document.baseURI);
      url.search = new URLSearchParams({ local: "1", snapshot: "1", layoutPreview: "interaction" });
      iframe.src = url;
      iframe.addEventListener("load", async () => {
        let begin;
        for (let attempt = 0; attempt < 80 && testFrame === iframe && !begin; attempt++) {
          begin = iframe.contentWindow?.FMVLayoutPreview?.testInteraction;
          if (!begin) await new Promise((resolve) => setTimeout(resolve, 25));
        }
        if (testFrame !== iframe) return;
        if (!begin) {
          stopChargeTest();
          testToggle.checked = false;
          output.value = "试玩加载失败";
          return;
        }
        output.value = "按住按钮，松手结算";
        const source = qteHost(node) || previousNodeFor(node.id);
        begin({ ...structuredClone(draft), gesture: "charge", previewSource: shared.chargeTailBackgroundEnabled && clip?.file ? {
          video: new URL(clip.file, document.baseURI).href, poster: clip.poster, portrait: isPortraitMedia(clip),
          start: Number(source?.in) || 0, duration: Number(source?.out) || Number(clip.duration),
        } : null }, clip?.poster || "", (result) => {
          if (testFrame !== iframe) return;
          output.value = resultNames[result] || resultNames.failure;
          retryTest.hidden = false;
        }, { portrait: isPortraitMedia(clip) });
      }, { once: true });
      stage.append(iframe);
      unfitTestFrame = window.FMVDemoBuild.fitGameFrame(iframe, stage);
    }
    testToggle.onchange = () => {
      if (testToggle.checked) startChargeTest();
      else { stopChargeTest(); paint(); }
    };
    retryTest.onclick = startChargeTest;
    function dragPlacement(event, item, group) {
      if (event.button !== 0 || testToggle.checked) return;
      const bounds = stage.getBoundingClientRect();
      const startX = parseFloat(item.style.left);
      const startY = parseFloat(item.style.top);
      item.setPointerCapture(event.pointerId);
      select("geometry");
      item.onpointermove = (move) => {
        group.x = Math.round(clamp(startX + 100 * (move.clientX - event.clientX) / bounds.width) * 10) / 10;
        group.y = Math.round(clamp(startY + 100 * (move.clientY - event.clientY) / bounds.height) * 10) / 10;
        refreshGeometry();
        paint();
      };
      item.onlostpointercapture = () => { item.onpointermove = null; };
    }
    target.onpointerdown = (event) => dragPlacement(event, target, draft);
    meter.onpointerdown = (event) => dragPlacement(event, meter, charge);
    get("[data-close]").onclick = () => dialog.close();
    get("[data-save]").onclick = () => {
      Object.assign(node.qte, { x: draft.x, y: draft.y, size: draft.size, charge });
      markDirty();
      renderInspector();
      dialog.close();
    };
    dialog.addEventListener("close", () => { stopChargeTest(); rewardPreview?.cancel(); dialog.remove(); }, { once: true });
    refreshGeometry();
    refreshSound();
    select(selected);
    paint();
    dialog.showModal();
  }

  function chargeSettingsSection(node, nodeOptions) {
    const config = node.qte?.charge || {};
    const meter = window.FMVDemoBuild.chargeMeter(config);
    const number = (field, name, value, min, max, step = 1) =>
      '<label>' + name + '<input class="input" type="number" data-qte-charge="' + field + '" value="' + Number(value) +
      '" min="' + min + '" max="' + max + '" step="' + step + '"></label>';
    const options = (target) => nodeOptions(target).replace("（未连接）", "保留片尾走向");
    const phases = [
      { id: "low", label: "蓄力不足", color: "yellowColor", fallback: "#f4cb58", field: "falseNext", next: node.falseNext },
      { id: "pass", label: "蓄力通过", color: "green", fallback: "#61d990", field: "trueNext", next: node.trueNext },
      { id: "high", label: "蓄力过度", color: "redColor", fallback: "#f36b73", field: "overNext", next: config.overNext },
    ];
    const background = config.background || {};
    const selected = state.chargePhase?.nodeId === node.id
      ? phases.find((phase) => phase.id === state.chargePhase.phase) : null;
    const slider = (key, value, label) => '<input type="range" data-qte-charge="' + key +
      '" min="0" max="100" step="any" value="' + value + '" aria-label="' + label + '百分比">';
    return '<fieldset><legend>松手判定</legend><div class="charge-rule">' +
      '<div><div class="charge-threshold-track" data-charge-track style="' + meter.trackStyle + '">' +
      phases.map((phase) => '<button type="button" data-act="charge-phase" data-phase="' + phase.id +
        '" aria-label="配置' + phase.label + '" title="' + phase.label + '"></button>').join("") +
      slider("yellowPercent", meter.yellowPercent, "蓄力通过起点") +
      slider("redPercent", meter.redPercent, "蓄力过度起点") + '</div>' +
      '<output data-charge-summary>' + fmt(meter.yellow, 2) + ' 秒通过 · ' + fmt(meter.red, 2) + ' 秒过度</output></div>' +
      number("scale", "满条秒数", meter.scale, 0.4, 15, 0.05) + '</div>' +
      (selected ? '<div class="charge-result-row"><label>' + selected.label + '后的去向<select class="select"' +
        (selected.field === "overNext" ? ' data-qte-charge="overNext"' : ' data-field="' + selected.field + '"') +
        '>' + options(selected.next) + '</select></label></div>' : '<p class="qte-editor-hint">点击区间设置片尾去向</p>') + '</fieldset>' +
      '<fieldset><legend>成功后的衔接</legend><label><input type="checkbox" data-charge-cut' +
      (config.cutOnSuccess ? ' checked' : '') + '> 成功后直接切到目标场景</label>' +
      '<small>启用后，结果动效播完即结算，不再播放当前场景剩余画面。</small></fieldset>' +
      (window.FMVDemoBuild.chargeTailBackgroundEnabled ? '<fieldset><legend>互动背景</legend><label><input type="checkbox" data-charge-background="enabled"' +
      (background.enabled ? ' checked' : '') + '> 慢放前一场景的片尾</label>' +
      (background.enabled ? '<div class="qte-editor-coordinates">' +
        interactionNumber('data-charge-background="tail"', "片尾取样秒数", background.tail ?? 3, .1, 60) +
        interactionNumber('data-charge-background="speed"', "播放速度 倍", background.speed ?? .5, .1, 1) +
        '</div><label><input type="checkbox" data-charge-background="loop"' + (background.loop ? ' checked' : '') + '> 循环播放</label>' +
        (background.loop ? interactionNumber('data-charge-background="period"', "重播间隔（秒，0 为播完重播）", background.period ?? 0, 0, 60) : '') +
        '<small>在原触发时间开始播放片尾背景。互动结束后继续场景。</small>' : '') + '</fieldset>' : "");
  }

  function rotationDial(attributes, angle) {
    const degrees = ((Number(angle) % 360) + 360) % 360;
    return '<label class="rotation-field">中心旋转 <span class="rotation-dial" style="--angle:' + degrees +
      'deg"><input type="number" aria-label="中心旋转角度" min="0" max="360" step="1" value="' +
      degrees + '" ' + attributes + '></span><span>°</span></label>';
  }

  function startRotationDial(event) {
    const dial = event.target.closest(".rotation-dial");
    if (!dial || event.target.tagName === "INPUT" || event.button !== 0) return;
    const input = dial.querySelector("input");
    const rect = dial.getBoundingClientRect();
    function update(pointer) {
      const radians = Math.atan2(pointer.clientY - rect.top - rect.height / 2, pointer.clientX - rect.left - rect.width / 2);
      input.value = (Math.round(radians * 180 / Math.PI + 90) + 360) % 360;
      dial.style.setProperty("--angle", input.value + "deg");
    }
    event.preventDefault();
    dial.setPointerCapture(event.pointerId);
    update(event);
    dial.onpointermove = update;
    dial.onpointerup = () => {
      dial.onpointermove = dial.onpointerup = dial.onpointercancel = null;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };
    dial.onpointercancel = dial.onpointerup;
  }

  function interactionNumber(attributes, label, value, min, max) {
    return '<label>' + label + '<input class="input" type="number" step="0.1" min="' + min +
      '" max="' + max + '" value="' + Number(value) + '" ' + attributes + '></label>';
  }

  function interactionTargetSettings(targets) {
    return '<fieldset><legend>点击目标</legend>' + targets.map((target, index) => {
      const input = (key, label, max) => interactionNumber(
        'data-interaction-target="' + index + '" data-interaction-coordinate="' + key + '"', label, target[key] ?? 0, 0, max);
      return '<div class="choice-style-box"><div class="field-row"><strong>目标 ' + (index + 1) +
        '</strong><button type="button" class="mini-btn" data-act="remove-interaction-target" data-index="' + index +
        '"' + (targets.length <= 1 ? ' disabled' : '') + '>删除</button></div><div class="qte-editor-coordinates">' +
        input("delay", "出现延迟（秒）", 60) + input("wait", "等待秒数（0 不限时）", 60) + '</div></div>';
    }).join("") + '<div class="field-row"><button type="button" class="mini-btn" data-act="add-interaction-target">添加目标</button>' +
      (targets.length > 1 ? '<button type="button" class="mini-btn" data-act="reset-interaction-targets">移除额外目标</button>' : '') +
      '</div></fieldset>';
  }

  function interactionTrackSettings(qte) {
    const track = (qte.gesture === "rail" ? qte.rail : qte.track) || {};
    const input = (key, label, fallback, min, max) => interactionNumber(
      'data-interaction-track="' + key + '"', label, track[key] ?? fallback, min, max);
    const rail = qte.gesture === "rail";
    return '<fieldset><legend>判定规则</legend><div class="qte-editor-coordinates">' +
      (rail ? input("successHold", "成功后停留（秒）", 0.22, 0, 60) : input("speed", "速度（%/秒）", 65, 10, 300) +
        input("center", "成功区中心 %", 55, 0, 100) + input("range", "成功区长度 %", 24, 5, 100)) +
      '</div></fieldset>';
  }

  function openInteractionWorkbench(node) {
    const shared = window.FMVDemoBuild;
    const draft = structuredClone(node.qte || {});
    const kind = draft.gesture ||= "tap";
    const painting = kind === "paint";
    const rail = kind === "rail";
    const tap = kind === "tap";
    const theme = draft.visual ||= {};
    const track = tap || painting ? {} : (draft[rail ? "rail" : "track"] ||= {});
    const number = (object, group, key, label, value, min = 0, max = 100) =>
      interactionNumber('data-workbench-field="' + group + '.' + key + '"', label, object[key] ?? value, min, max);
    const n = (key, label, value, min, max) => number(draft, "node", key, label, value, min, max);
    const t = (key, label, value, min, max) => number(track, "track", key, label, value, min, max);
    const color = (key, label, fallback) => '<label>' + label + '<input type="color" data-workbench-field="theme.' +
      key + '" value="' + esc(theme[key] || fallback) + '"></label>';
    const groups = { node: draft, track, theme };
    const defaults = { "node.x": 65, "node.y": 68, "node.delay": 0, "node.fadeDuration": .25,
      "track.length": 62, "track.thickness": 32, "track.angle": 270, "track.knobSize": 44,
      "theme.track": "#102a44", "theme.knob": "#205180", "theme.knobHit": "#0aa2ac", "theme.knobEdge": "#d4f2ff" };
    const barFrom = (source) => {
      const { x, y, rail: appearance, visual, sound, delay, fadeIn, fadeDuration } = source;
      const settings = structuredClone(appearance || {});
      delete settings.successHold;
      return { id: crypto.randomUUID(), x, y, rail: settings, visual: structuredClone(visual || {}), sound, delay: delay ?? 0, fadeIn: Boolean(fadeIn), fadeDuration: fadeDuration ?? .25 };
    };
    let selectedBar;
    if (rail) {
      draft.railBars = draft.railBars?.length ? draft.railBars : [barFrom(draft)];
      selectedBar = draft.railBars[0];
      groups.node = selectedBar;
      groups.track = selectedBar.rail ||= {};
      groups.theme = selectedBar.visual ||= {};
    }
    const outerPreview = $("#inspector .qte-inspector [data-qte-preview]");
    const outerVideo = outerPreview?.querySelector("video");
    const sourceAsset = painting && getAsset(draft.paint?.backgroundId) || interactionPreviewClip(node);
    let sharedFrame = sourceAsset?.poster || outerPreview?.querySelector("img")?.src || "";
    if (outerVideo?.readyState >= 2 && outerVideo.videoWidth) {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = outerVideo.videoWidth;
        canvas.height = outerVideo.videoHeight;
        canvas.getContext("2d").drawImage(outerVideo, 0, 0);
        sharedFrame = canvas.toDataURL("image/jpeg", .9);
      } catch (_) {}
    }
    const panels = [];
    if (painting) {
      const paintFields = paintQteSettings(draft, () => "");
      panels.push(["泼溅与演出", paintFields.appearance], ["提示标志", paintFields.marker], ["时间条", paintFields.timer]);
      draft.paint ||= {};
    } else {
      if (tap) {
        draft.targets = shared.interactionLayout(draft).targets;
        const fields = draft.targets.map((target, index) => {
          const group = "target" + index;
          groups[group] = target;
          return '<fieldset><legend>目标 ' + (index + 1) + '</legend>' +
            number(target, group, "x", "横向 %", 65) + number(target, group, "y", "纵向 %", 68) + '</fieldset>';
        });
        panels.push(["位置与大小", n("size", "圆圈直径 %", 22, 10, 60) + fields.join("")]);
        draft.targets.forEach((target, index) => {
          const states = target.states ||= {};
          const rows = [["waiting", "等待", theme.idle || "#252c4a"], ["pressed", "点击", theme.hit || "#0aa2ac"],
            ["timeout", "超时", "#6d394b"]].map(([key, label, fallback]) => {
            const state = states[key] ||= {};
            const group = "target" + index + key;
            groups[group] = state;
            return '<fieldset><legend>' + label + '</legend><label>颜色<input type="color" data-workbench-field="' + group +
              '.color" value="' + esc(state.color || fallback) + '"></label><label>贴图<input type="file" accept="image/png,image/jpeg,image/webp" data-state-image="' +
              group + '"></label><button type="button" data-clear-state-image="' + group + '">移除贴图</button>' +
              '<label>音效<input type="file" accept="audio/*" data-state-sound="' + group + '">' + soundPickerButton() +
              '</label><button type="button" data-state-audition="' + group + '">试听</button> <button type="button" data-clear-state-sound="' +
              group + '">移除音效</button></fieldset>';
          });
          panels.push(["目标 " + (index + 1) + " 状态", number(target, "target" + index, "shrink", "缩圈时长（秒）", 0.65, 0, 60) +
            rows.join("")]);
        });
      } else {
        panels.push(["位置与大小", n("x", "轨道横向 %", 65) + n("y", "轨道纵向 %", 68) +
          t("length", "长度 %", 62, 20, 85) + t("thickness", "厚度 px", rail ? 32 : 24, 8, 64) +
          rotationDial('data-workbench-field="track.angle"', track.angle ?? (rail ? -90 : 0)) +
          (rail ? "" : t("tapX", "判定圆横向 %", 73) + t("tapY", "判定圆纵向 %", 80) +
            t("tapSize", "判定圆直径 %", 16, 10, 45))]);
      }
      panels.push(["外观", (tap || !rail ? color("idle", "圆圈底色", "#252c4a") +
        color("hit", "按下颜色", "#0aa2ac") + color("edge", "圆圈边缘", "#d6e2f1") : "") +
        (!tap ? color("track", "轨道底色", rail ? "#102a44" : "#153344") +
          (rail ? "" : color("zone", "得分区边缘", "#ffe69c") + color("needle", "游标颜色", "#ffc95e")) : "")]);
      if (rail) {
        panels.push(["出现时间", number(selectedBar, "node", "delay", "出现延迟（秒）", 0, 0, 3600) +
          '<label><input type="checkbox" data-workbench-field="node.fadeIn"> 淡入</label>' +
          number(selectedBar, "node", "fadeDuration", "淡入时长（秒）", .25, 0, 60)]);
        panels[0][0] = "底轨位置与大小";
        panels[1][0] = "底轨外观";
        panels.push(["滑块", t("knobSize", "滑块直径 px", 44, 24, 96) +
          color("knob", "背板颜色", "#205180") + color("knobHit", "按下颜色", "#0aa2ac") +
          color("knobEdge", "边缘颜色", "#d4f2ff")]);
      }
    }
    panels.push(["音效", '<label>操作音效<input type="file" accept="audio/*" data-workbench-sound>' + soundPickerButton() + '</label>' +
      '<button type="button" data-audition>试听</button> <button type="button" data-clear-sound>移除</button>']);
    const dialog = document.createElement("dialog");
    dialog.className = "charge-workbench interaction-workbench";
    dialog.innerHTML = '<header><strong>' + QTE_GESTURES[kind] + '动效</strong><button type="button" data-close>关闭</button></header>' +
      '<div class="charge-workbench-body"><nav aria-label="组件属性">' + (rail ? '<label>滑动条<select data-rail-select></select></label>' +
        '<div class="rail-bar-actions"><button type="button" data-rail-add>新增</button><button type="button" data-rail-copy>复制</button><button type="button" data-rail-remove>删除</button></div>' : "") + panels.map(([title], index) =>
        '<button type="button" data-panel-index="' + index + '">' + title + '</button>').join("") +
      '</nav><div class="charge-workbench-center"><div class="charge-workbench-stage" data-stage>' +
      '<img data-poster alt=""><div class="interaction-workbench-preview" data-preview></div></div>' +
      '<div class="charge-workbench-test"><button type="button" data-touch-test aria-pressed="false">触控试玩</button><output data-test-result></output></div>' +
      (tap ? '<label>预览状态<select data-tap-preview><option value="waiting">等待</option><option value="pressed">点击</option><option value="timeout">超时</option></select></label>' : painting ? "" : '<label>预览进度<input type="range" min="0" max="100" value="0" data-progress></label>') +
      '</div><aside>' + panels.map(([title, markup], index) => '<fieldset data-panel="' + index + '"><legend>' +
        title + '</legend>' + markup + '</fieldset>').join("") +
      '</aside></div><footer>' + (rail ? '<output data-rail-warning></output>' : '') + '<button type="button" data-save>应用到节点</button></footer>';
    document.body.append(dialog);
    const get = (selector) => dialog.querySelector(selector);
    const preview = get("[data-preview]");
    const poster = get("[data-poster]");
    get("[data-stage]").dataset.mediaFit = isPortraitMedia(sourceAsset) ? "contain" : "cover";
    const test = get("[data-touch-test]");
    const result = get("[data-test-result]");
    let testFrame;
    let unfitTestFrame;
    let frame;
    function selectBar(bar) {
      selectedBar = bar;
      groups.node = bar;
      groups.track = bar.rail ||= {};
      groups.theme = bar.visual ||= {};
      dialog.querySelectorAll("[data-workbench-field]").forEach((field) => {
        const [group, key] = field.dataset.workbenchField.split(".");
        if (field.type === "checkbox") field.checked = Boolean(groups[group][key]);
        else field.value = groups[group][key] ?? defaults[field.dataset.workbenchField] ?? "";
        if (key === "angle") {
          field.value = (Number(field.value) % 360 + 360) % 360;
          field.closest(".rotation-dial")?.style.setProperty("--angle", field.value + "deg");
        }
      });
      get("[data-workbench-sound]").value = "";
    }
    function renderBars() {
      const delay = shared.railGroupDelay(draft);
      const host = qteHost(node);
      const exceeded = host && delay > 0 && (Number(draft.at ?? durationOf(host)) + delay > durationOf(host) + .001);
      get("[data-rail-warning]").textContent = exceeded ? "最后一条超出所属场景，请缩短延迟或提前触发。" : "";
      get("[data-save]").disabled = Boolean(exceeded);
      get("[data-touch-test]").disabled = Boolean(exceeded);
      get("[data-rail-remove]").disabled = draft.railBars.length <= 1;
      get("[data-rail-select]").replaceChildren(...draft.railBars.map((bar, index) => new Option("滑动条 " + (index + 1) + " · +" + fmt(bar.delay, 2) + " 秒", bar.id, false, bar === selectedBar)));
      const progress = Number(get("[data-progress]").value);
      preview.innerHTML = draft.railBars.map((bar, index) => {
        const layout = shared.interactionLayout({ ...bar, gesture: "rail" });
        return '<span class="interaction-track interaction-rail' + (bar === selectedBar ? " is-edited" : "") +
          '" data-rail-bar="' + index + '" data-workbench-move="node.x.y" style="' + layout.trackStyle +
          ';--interaction-progress:' + (bar === selectedBar ? progress : 0) + '%">' + layout.trackContent + "</span>";
      }).join("");
    }
    const screenshot = () => {
      const asset = painting && getAsset(draft.paint.backgroundId) || interactionPreviewClip(node);
      return asset === sourceAsset ? sharedFrame : asset?.poster || "";
    };
    function stopTest() {
      unfitTestFrame?.();
      unfitTestFrame = null;
      testFrame?.remove();
      testFrame = null;
      test.textContent = "触控试玩";
      test.setAttribute("aria-pressed", "false");
      result.value = "";
    }
    test.onclick = () => {
      if (testFrame) { stopTest(); return; }
      const iframe = document.createElement("iframe");
      testFrame = iframe;
      iframe.className = "interaction-workbench-test-frame";
      iframe.title = "互动触控试玩";
      iframe.addEventListener("load", async () => {
        let begin;
        for (let retry = 0; retry < 80 && testFrame === iframe && !begin; retry++) {
          begin = iframe.contentWindow?.FMVLayoutPreview?.testInteraction;
          if (!begin) await new Promise((resolve) => setTimeout(resolve, 25));
        }
        if (testFrame !== iframe) return;
        if (!begin) { stopTest(); result.value = "试玩加载失败"; return; }
        const config = structuredClone(draft);
        if (painting) {
          const background = getAsset(config.paint.backgroundId);
          config.paint.background = background?.file ? new URL(background.file, document.baseURI).href : "";
          config.paint.backgroundPortrait = isPortraitMedia(background);
        }
        const host = rail && qteHost(node);
        const clip = host && sourceAsset?.file ? { src: sourceAsset.file, start: (Number(host.in) || 0) + Number(draft.at ?? durationOf(host)) } : null;
        begin(config, screenshot(), (outcome) => {
          if (testFrame === iframe) result.value = { success: "成功", failure: "失败", timeout: "超时", idle: "无操作" }[outcome] || "";
        }, { ...clip, portrait: isPortraitMedia(sourceAsset) });
      }, { once: true });
      const url = new URL("../", document.baseURI);
      url.search = new URLSearchParams({ local: "1", snapshot: "1", layoutPreview: "interaction" });
      iframe.src = url;
      get("[data-stage]").append(iframe);
      unfitTestFrame = window.FMVDemoBuild.fitGameFrame(iframe, get("[data-stage]"));
      test.textContent = "退出试玩";
      test.setAttribute("aria-pressed", "true");
      result.value = "";
    };
    function render() {
      cancelAnimationFrame(frame);
      const image = screenshot();
      poster.hidden = !image;
      if (image) poster.src = image;
      const media = painting && getAsset(draft.paint.backgroundId) || sourceAsset;
      get("[data-stage]").dataset.mediaFit = isPortraitMedia(media) ? "contain" : "cover";
      if (painting) {
        dialog.querySelectorAll('[data-act="clear-paint-image"]').forEach((button) => { button.hidden = !draft.paint[button.dataset.key]; });
        preview.innerHTML = '<canvas aria-label="试绘区域"></canvas>';
        const canvas = preview.firstElementChild;
        const timer = shared.paintTimer(draft.paint).track;
        if (draft.paint.markerOutline) {
          draft.paint.markerOutlineX ??= draft.paint.markerX ?? 50;
          draft.paint.markerOutlineY ??= draft.paint.markerY ?? 42;
        }
        const prompt = shared.paintPrompt(draft.paint);
        for (const [item, path] of [
          [timer, "paint.timerX.timerBottom"],
          [prompt?.querySelector("[data-paint-prompt-outline]"), "paint.markerOutlineX.markerOutlineY"],
          [prompt?.querySelector("[data-paint-prompt-label]"), "paint.markerX.markerY"],
        ]) {
          if (!item) continue;
          item.dataset.workbenchMove = path;
          Object.assign(item.style, { pointerEvents: "auto", touchAction: "none", cursor: "grab" });
        }
        preview.append(timer);
        if (prompt) preview.append(prompt);
        const surface = shared.paintSurface(canvas, draft.paint);
        canvas.onpointerdown = (event) => {
          if (event.isPrimary && event.button === 0) surface.splash(surface.point(event));
        };
        let last = performance.now();
        const tick = (now) => {
          surface.tickSplashes(Math.min(.1, (now - last) / 1000));
          last = now;
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return;
      }
      if (rail) { renderBars(); return; }
      const layout = shared.interactionLayout(draft);
      const circle = (style, path) => '<button type="button" class="interaction-circle workbench-circle" style="' + style +
        '" data-workbench-move="' + path + '"' + (tap ? ' data-tap-state="' + get("[data-tap-preview]").value + '"' : "") +
        ' aria-label="预览按下或拖动位置"></button>';
      preview.innerHTML = tap ? layout.targets.map((target, index) => circle(layout.circleStyle(target) +
        ";--tap-preview-duration:" + Math.max(0, Number(target.shrink ?? .65)) + "s", "target" + index + ".x.y")).join("") :
        '<span class="interaction-track ' + (rail ? "interaction-rail" : "interaction-timing") +
        '" data-workbench-move="node.x.y" style="' +
        layout.trackStyle + ';--interaction-progress:' + Number(get("[data-progress]").value) + '%">' +
        layout.trackContent + '</span>' + (rail ? "" : circle(layout.timingButtonStyle, "track.tapX.tapY"));
    }
    dialog.querySelectorAll("[data-panel-index]").forEach((button) => button.onclick = () => {
      const index = button.dataset.panelIndex;
      dialog.querySelectorAll("[data-panel]").forEach((panel) => { panel.hidden = panel.dataset.panel !== index; });
      dialog.querySelectorAll("[data-panel-index]").forEach((item) => item.setAttribute("aria-pressed", String(item === button)));
    });
    dialog.addEventListener("pointerdown", startRotationDial);
    preview.addEventListener("pointerdown", (event) => {
      const item = event.target.closest("[data-workbench-move]");
      if (!item || event.button !== 0 || !event.isPrimary) return;
      if (rail) {
        stopTest();
        selectBar(draft.railBars[Number(item.dataset.railBar)]);
        get("[data-rail-select]").value = selectedBar.id;
        preview.querySelector(".is-edited")?.classList.remove("is-edited");
        item.classList.add("is-edited");
      }
      const [group, x, y] = item.dataset.workbenchMove.split(".");
      const rect = preview.getBoundingClientRect();
      const startX = parseFloat(item.style.left);
      const bottom = group === "paint" && y === "timerBottom";
      const vertical = bottom ? "bottom" : "top";
      const startY = parseFloat(item.style[vertical]);
      const bound = (value) => Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
      item.setPointerCapture(event.pointerId);
      item.onpointermove = (move) => {
        if (Math.hypot(move.clientX - event.clientX, move.clientY - event.clientY) < 2) return;
        const values = group === "paint" ? draft.paint : groups[group];
        values[x] = bound(startX + 100 * (move.clientX - event.clientX) / rect.width);
        values[y] = Math.min(bottom ? 92 : 100, bound(startY + (bottom ? -100 : 100) * (move.clientY - event.clientY) / rect.height));
        item.style.left = values[x] + "%";
        item.style[vertical] = values[y] + "%";
        for (const key of [x, y]) {
          const field = group === "paint" ? get('[data-qte-paint="' + key + '"]') : get('[data-workbench-field="' + group + "." + key + '"]');
          if (field) field.value = values[key];
        }
      };
      item.onlostpointercapture = () => { item.onpointermove = null; };
    });
    function update(event) {
      const field = event.target;
      if (field.matches("[data-progress], [data-tap-preview]")) { stopTest(); render(); return; }
      const path = field.dataset.workbenchField?.split(".");
      const paintKey = field.dataset.qtePaint;
      if (!path && !paintKey) return;
      if (field.type === "file" || field.value === "" && field.type === "number") return;
      const value = field.type === "checkbox" ? field.checked : field.type === "number" ? Math.min(Number(field.max), Math.max(Number(field.min), Number(field.value))) : field.value;
      if (path) groups[path[0]][path[1]] = value;
      else draft.paint[paintKey] = value;
      stopTest();
      render();
    }
    dialog.addEventListener("input", update);
    dialog.addEventListener("change", async (event) => {
      const field = event.target;
      if (field.type !== "file") { update(event); return; }
      const file = field.files[0];
      if (!file) return;
      if (field.dataset.stateImage) {
        const image = await imageFileToDataUrl(file, 512, 512);
        if (image && dialog.open) { groups[field.dataset.stateImage].image = image; stopTest(); render(); }
      } else if (field.dataset.stateSound && /^audio\//.test(file.type)) {
        const reader = new FileReader();
        reader.onload = () => { if (dialog.open) { groups[field.dataset.stateSound].sound = reader.result; stopTest(); } };
        reader.readAsDataURL(file);
      } else if (field.hasAttribute("data-paint-background-upload")) {
        field.value = "";
        field.disabled = true;
        try {
          const [asset] = await importVideos([file]) || [];
          if (!asset || !dialog.open) return;
          draft.paint.backgroundId = asset.id;
          const dropdown = get('[data-qte-paint="backgroundId"]');
          if (dropdown && !Array.from(dropdown.options).some((option) => option.value === asset.id)) dropdown.add(new Option(asset.name, asset.id));
          if (dropdown) dropdown.value = asset.id;
          stopTest();
          render();
        } finally { field.disabled = false; }
      } else if (field.dataset.qtePaint) {
        const image = await imageFileToDataUrl(file, 900, 900);
        if (image && dialog.open) { draft.paint[field.dataset.qtePaint] = image; render(); }
      } else if (field.hasAttribute("data-workbench-sound") && /^audio\//.test(file.type)) {
        const reader = new FileReader();
        const owner = rail ? selectedBar : draft;
        reader.onload = () => { if (dialog.open) { owner.sound = reader.result; stopTest(); } };
        reader.readAsDataURL(file);
      }
    });
    dialog.querySelectorAll('[data-act="clear-paint-image"]').forEach((button) => button.onclick = () => {
      delete draft.paint[button.dataset.key];
      render();
    });
    dialog.querySelectorAll("[data-clear-state-image], [data-clear-state-sound], [data-state-audition]").forEach((button) => button.onclick = () => {
      const audition = button.dataset.stateAudition;
      if (audition) {
        if (groups[audition].sound) new Audio(groups[audition].sound).play().catch(() => {});
        return;
      }
      const group = button.dataset.clearStateImage || button.dataset.clearStateSound;
      groups[group][button.dataset.clearStateImage ? "image" : "sound"] = "";
      stopTest();
      render();
    });
    get("[data-audition]").onclick = () => { const sound = (rail ? selectedBar : draft).sound; if (sound) new Audio(sound).play().catch(() => {}); };
    get("[data-clear-sound]").onclick = () => { (rail ? selectedBar : draft).sound = ""; get("[data-workbench-sound]").value = ""; stopTest(); };
    get("[data-close]").onclick = () => dialog.close();
    if (rail) {
      const changeBar = (bar) => { stopTest(); selectBar(bar); get("[data-progress]").value = 0; render(); };
      get("[data-rail-select]").onchange = (event) => changeBar(draft.railBars.find((bar) => bar.id === event.target.value));
      get("[data-rail-add]").onclick = () => { const bar = barFrom({}); draft.railBars.push(bar); changeBar(bar); };
      get("[data-rail-copy]").onclick = () => { const bar = barFrom(selectedBar); draft.railBars.push(bar); changeBar(bar); };
      get("[data-rail-remove]").onclick = () => {
        if (draft.railBars.length <= 1) return;
        const index = draft.railBars.indexOf(selectedBar);
        draft.railBars.splice(index, 1);
        changeBar(draft.railBars[Math.min(index, draft.railBars.length - 1)]);
      };
      selectBar(selectedBar);
    }
    get("[data-save]").onclick = () => {
      if (rail) {
        const first = draft.railBars[0];
        for (const key of ["x", "y", "visual", "sound"]) draft[key] = first[key];
        draft.rail = { ...first.rail, successHold: draft.rail?.successHold };
      }
      for (const key of ["music", "musicName", "musicVolume", "fadeIn", "fadeOut"]) draft[key] = node.qte?.[key];
      node.qte = draft; markDirty(); renderInspector(); dialog.close();
    };
    dialog.addEventListener("close", () => { stopTest(); cancelAnimationFrame(frame); dialog.remove(); }, { once: true });
    get("[data-panel-index]").click();
    if (painting) get('[data-qte-advanced="paint"]').open = true;
    dialog.showModal();
    render();
  }

  function qteSection(node, nodeOptions) {
    const qte = { gesture: "tap", x: 65, y: 68, size: 22, timeout: 0, holdSeconds: 1, tapCount: 3, dropX: 35, dropY: 45, ...node.qte };
    const number = (key, label, min, max) =>
      '<div class="field"><label>' + label + '</label><input class="input" type="number" step="0.1" min="' + min +
      '" max="' + max + '" data-qte="' + key + '" value="' + Number(qte[key]) + '"></div>';
    const gestures = Object.hasOwn(LEGACY_GESTURES, qte.gesture)
      ? { ...QTE_GESTURES, [qte.gesture]: LEGACY_GESTURES[qte.gesture] } : QTE_GESTURES;
    const layout = window.FMVDemoBuild.interactionLayout(qte);
    const tap = qte.gesture === "tap";
    const tracked = ["timing", "rail"].includes(qte.gesture);
    if (!Object.hasOwn(gestures, qte.gesture)) qte.gesture = "tap";
    const sources = qte.gesture === "drag" ? qteDragSources(node) : null;
    const host = qteHost(node);
    const painting = qte.gesture === "paint";
    const charge = qte.gesture === "charge" ? window.FMVDemoBuild.chargeMeter(qte.charge) : null;
    const paint = qte.paint || {};
    const paintFields = painting ? paintQteSettings(qte, nodeOptions) : null;
    const previewClip = painting && getAsset(paint.backgroundId) || interactionPreviewClip(node);
    const poster = previewClip?.poster;
    const max = host ? durationOf(host) : 0;
    return '<details class="insp-section qte-inspector" open><summary>互动配置</summary>' +
      '<div class="qte-context-fields"><div class="field"><label>所属场景<select class="select" data-qte-host><option value="">未绑定</option>' +
      P.nodes.filter((item) => item.type === "scene").map((item) => '<option value="' + esc(item.id) + '"' +
        (host?.id === item.id ? ' selected' : '') + '>' + esc(item.title || item.code || item.id) + '</option>').join('') +
      '</select></label></div><div class="field"><label for="qte-gesture">互动模式</label><select id="qte-gesture" class="select" data-qte="gesture">' +
      Object.entries(gestures).map(([key, label]) =>
        '<option value="' + key + '"' + (qte.gesture === key ? ' selected' : '') + '>' + label + '</option>').join("") + '</select></div></div>' +
(charge?'<button type="button" class="charge-workbench-entry" data-act="charge-workbench">编辑蓄力组件 <span aria-hidden="true">↗</span></button>' : '') +
      (painting || tap || tracked ? '<button type="button" class="charge-workbench-entry" data-act="interaction-workbench">编辑' +
        QTE_GESTURES[qte.gesture] + "组件" + ' <span aria-hidden="true">↗</span></button>' : "") +
      '<div class="qte-editor-stage"><div class="qte-preview" data-qte-preview title="互动预览"' + interactionPreviewRatio(previewClip) + '>' +
      (host && previewClip?.file ? '<video src="' + esc(previewClip.file) + '" data-scene-start="' + (painting && paint.backgroundId ? 0 : Number(host.in) || 0) + '" preload="auto" muted playsinline' + (poster ? ' poster="' + esc(poster) + '"' : '') + '></video>' : poster ? '<img src="' + esc(poster) + '" alt="">' : '') +
      (painting ? '<canvas data-paint-canvas aria-label="涂抹画布"></canvas>' :
      tracked ? (qte.gesture === "rail" ? window.FMVDemoBuild.railBars(qte).map((bar) => {
        const geometry = window.FMVDemoBuild.interactionLayout({ ...bar, gesture: "rail" });
        return '<span class="interaction-track interaction-rail" style="' + geometry.trackStyle +
          '" data-interaction-preview-track>' + geometry.trackContent + "</span>";
      }).join("") : '<span class="interaction-track ' + (qte.gesture === "rail" ? "interaction-rail" : "interaction-timing") + '" style="' + layout.trackStyle + '" data-interaction-preview-track>' + layout.trackContent + '</span>' +
        (qte.gesture === "timing" ? '<i class="interaction-circle" style="' + layout.timingButtonStyle + '"></i>' : "")) :
      tap ? layout.targets.map((target, index) => '<i class="interaction-circle" data-tap-state="waiting" data-interaction-preview-target="' + index + '" style="' + layout.circleStyle(target) + '">' + (layout.targets.length > 1 ? index + 1 : "") + '</i>').join("") :
      sources ? sources.map((source, index) => '<i class="qte-preview-source" data-qte-preview-handle="' + index + '" style="left:' + Number(source.x) + '%;top:' +
        Number(source.y) + '%;width:' + Number(qte.size) + '%">' + esc(source.label) + '</i>').join("") :
        '<i class="' + (charge ? "interaction-circle" : "") + '" style="left:' + Number(qte.x) + '%;top:' + Number(qte.y) + '%;width:' + Number(qte.size) + '%">' + (charge ? "" : esc(qte.text || "")) + '</i>') +
      (charge ? '<div class="charge-preview-meter ' + charge.variant + '" style="' + charge.style + '"></div>' : '') +
      (qte.gesture === "drag" ? '<i class="qte-preview-drop" data-qte-preview-handle="drop" style="left:' + Number(qte.dropX) + '%;top:' + Number(qte.dropY) + '%;width:' + Number(qte.size) + '%"></i>' : '') + '</div>' +
      (host ? '<label>触发时间 <output></output><input type="range" min="0" max="' + max + '" step="0.01" data-qte-time value="' + Math.min(max, qte.at ?? max) + '"></label>' : '') +
      (painting ? '<div class="field-row"><button type="button" class="mini-btn" data-act="paint-mode" data-mode="range" aria-pressed="' + (state.paintPreviewMode === "range") + '">绘制范围</button><button type="button" class="mini-btn" data-act="paint-mode" data-mode="trial" aria-pressed="' + (state.paintPreviewMode !== "range") + '">绘制试验</button>' + ((paint.mask || paint.restricted) ? '<button type="button" class="mini-btn" data-act="clear-paint-range">清除范围</button>' : '') + '</div><label>持续时间（秒）<input type="range" min="1" max="60" step="0.1" data-qte="timeout" value="' + (Number(qte.timeout) || 8) + '"> ' + fmt(qte.timeout || 8, 1) + ' 秒</label>' : '') +
      '<p class="qte-editor-hint">' + (painting ? "" : charge ? '' : sources ? '拖动虚线目标或实线落点' : tracked || tap ? '' : '点击画面设置热区') + '</p></div>' +
      (tap ? interactionTargetSettings(layout.targets) : "") + (tracked ? interactionTrackSettings(qte) : "") +
      (qte.gesture === "hold" ? number("holdSeconds", "按住秒数", 0.2, 30) : '') +
      (qte.gesture === "repeat" ? number("tapCount", "点击次数", 2, 30) : '') +
      (!painting && !tracked && !charge && !tap ? '<details class="choice-style-box" data-qte-advanced="target"' + qteAdvancedOpen("target") + '><summary>按键与热区</summary>' : '') +
      (qte.gesture === "drag" ? '<div class="qte-editor-coordinates">' + number("dropX", "落点横向 %", 0, 100) + number("dropY", "落点纵向 %", 0, 100) + '</div>' : '') +
      (painting || tracked || tap || charge ? '' : '<div class="field"><label for="qte-text">无障碍标签</label><input id="qte-text" class="input" type="text" data-qte="text" placeholder="留空使用默认标签" value="' + esc(qte.text || "") + '"></div>') +
      (painting || tracked || charge || tap ? '' : '<div class="qte-editor-coordinates">' +
      (sources || tap ? '' : number("x", "横向 %", 0, 100) + number("y", "纵向 %", 0, 100)) + number("size", "直径 %", 10, 60) + '</div></details>') +
      (sources ? '<fieldset><legend>拖放目标</legend>' + sources.map((source, index) => {
        const input = (key, name) => '<label>' + name + '<input class="input" data-qte-source="' + index + '" data-source-field="' + key +
          '" type="number" min="0" max="100" value="' + Number(source[key]) + '"></label>';
        const attrs = ' data-qte-source="' + index + '" data-source-field="';
        return '<div class="choice-style-box"><div class="field-row"><input class="input" aria-label="目标名称"' + attrs + 'label" value="' + esc(source.label) + '">' +
          '<button class="mini-btn" data-act="remove-qte-source" data-index="' + index + '"' + (sources.length <= 2 ? ' disabled' : '') + '>删除</button></div>' +
          '<div class="qte-editor-coordinates">' + input("x", "横向 %") + input("y", "纵向 %") + '</div>' +
          '<select class="select" aria-label="目标完成后跳转"' + attrs + 'next">' + nodeOptions(source.next) + '</select></div>';
      }).join("") + '<button class="mini-btn" data-act="add-qte-source">＋ 添加目标</button></fieldset>' : '') +
      interactionMusicFields(qte) + (charge ? chargeSettingsSection(node, nodeOptions) : "") + '<fieldset><legend>' + (charge ? "触发与等待" : "触发结果") + '</legend>' + (paintFields?.results || "") + (painting || (tap && !qte.timeout) ? "" : number("timeout", tap ? "整组等待上限（旧配置）" : "等待秒数（0 为不限时）", 0, 60)) +
      (painting || tracked ? '' : '<label class="qte-editor-checkbox"><input type="checkbox" data-qte="failOnMiss"' + ((qte.failOnMiss ?? tap) ? ' checked' : '') + '> 操作错误时失败</label>') +
      ((tap || tracked) && interactionHasTimeout(qte) ? '<label>超时后的片尾去向<select class="select" data-interaction-timeout>' + nodeOptions(qte.timeoutNext).replace("（未连接）", "沿用失败去向") + '</select></label>' : "") +
      (charge || painting || tracked || tap ? "" : interactionSound(qte)) + (sources || charge ? '' : '<div class="field"><label for="qte-success">成功后的片尾去向</label><select id="qte-success" class="select" data-field="trueNext">' + nodeOptions(node.trueNext).replace("（未连接）", "保留片尾走向") + '</select></div>') +
      (charge ? '' : '<div class="field"><label for="qte-failure">失败后的片尾去向</label><select id="qte-failure" class="select" data-field="falseNext">' + nodeOptions(node.falseNext).replace("（未连接）", "保留片尾走向") + '</select></div>') + '</fieldset>' + '</details>';
  }

  function interactionMusicFields(config) {
    return '<fieldset><legend>互动背景音乐</legend><label>上传音乐 <input type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.webm" data-interaction-music="file"></label>' +
      '<label>音量 % <input type="number" min="0" max="100" value="' + Number(config.musicVolume ?? 70) +
      '" data-interaction-music="volume"></label>' + (config.music ?
        '<small>已选音频：' + esc(config.musicName || "已保存") + '</small><label><input type="checkbox" data-interaction-music="remove"> 移除音乐</label>' : "") +
      [["fadeIn", "进入时交叉淡化", 0.5], ["fadeOut", "离开时交叉淡化", 0.35]].map(([key, label, fallback]) =>
        '<label>' + label + '（秒）<input type="number" min="0" max="10" step="0.05" data-interaction-music="' +
        key + '" value="' + Number(config[key] ?? fallback) + '"></label>').join("") + '</fieldset>';
  }

  function choiceTimerSection(node) {
    const choice = node.choice || {};
    const enabled = choice.timerEnabled ?? Number(choice.timeout) > 0;
    return '<div class="choice-style-box"><label><input type="checkbox" data-choice-timer="timerEnabled"' +
      (enabled ? ' checked' : '') + '> 限时选择</label>' + (enabled ?
      '<div class="field"><label>等待秒数（0–60）</label><input class="input" type="number" min="0" max="60" step="0.1" data-choice-timer="timeout" value="' +
      (Number(choice.timeout) || 0) + '"></div><div class="field"><label>超时去向</label><select class="select" data-choice-timer="timeoutNext">' +
      '<option value="">请选择场景</option>' + P.nodes.filter((target) => target.type === "scene").map((target) =>
        '<option value="' + esc(target.id) + '"' + ((choice.timeoutNext ?? choice.options?.find((option) => option.id === choice.defaultOptionId)?.target) === target.id ? ' selected' : '') +
        '>' + esc(target.title?.trim() || "未命名场景") + '</option>').join("") +
      '</select><small>选择场景后启用倒计时</small></div><label>最终画面缩放 %<input type="number" min="100" max="200" step="1" data-choice-timer="zoom" value="' +
      Number(choice.zoom ?? 112) + '"></label>' + [
        ["timerX", "时间条横向 %", 50, 0, 100], ["timerY", "时间条纵向 %", 86, 0, 100],
        ["timerWidth", "时间条宽度 %", 70, 10, 100], ["timerHeight", "时间条高度 %", 1.2, 0.4, 8],
      ].map(([key, label, fallback, min, max]) => '<label>' + label + '<input type="number" step="0.1" min="' + min +
        '" max="' + max + '" data-choice-timer="' + key + '" value="' + Number(choice[key] ?? fallback) + '"></label>').join("") +
      [["timerTrack", "进度条底图"], ["timerFill", "进度填充图"]].map(([key, label]) =>
        '<div class="field"><label>' + label + '</label><input type="file" accept="image/png,image/webp,image/jpeg" data-choice-timer="' + key + '">' +
        (choice[key] ? '<label><input type="checkbox" data-choice-timer="clear-' + key + '"> 移除图片</label>' : '') + '</div>').join("") : '') + '</div>' + interactionMusicFields(choice);
  }

  function choicePositionPreview(node, options) {
    if (!options.length) return "";
    return '<div class="qte-editor-stage"><div class="qte-preview choice-position-preview" data-qte-preview data-choice-frame>' +
      '<iframe title="选项试玩布局" tabindex="-1" loading="eager"></iframe></div>' +
      '<p class="qte-editor-hint">拖动选项调整出现在画面上的位置</p>' +
      (options.some((option) => option.position) ?
        '<button class="mini-btn" type="button" data-act="reset-choice-positions">恢复整组选项布局</button>' : "") + "</div>";
  }

  function mountChoicePreview(node) {
    const stage = $("#inspector [data-choice-frame]");
    if (!node?.choice || !stage) return;
    const frame = stage.querySelector("iframe");
    const url = new URL("../", document.baseURI);
    url.search = new URLSearchParams({ local: "1", snapshot: "1", layoutPreview: "choice" });
    frame.addEventListener("load", async () => {
      for (let attempt = 0; attempt < 80 && stage.isConnected; attempt++) {
        if (frame.contentWindow?.FMVLayoutPreview?.previewChoice) { updateChoicePreview(node); return; }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    });
    window.FMVDemoBuild.fitGameFrame(frame, stage);
    frame.src = url.href;
  }

  function updateChoicePreview(node, draftPosition) {
    const stage = $("#inspector [data-choice-frame]");
    const render = stage?.querySelector("iframe")?.contentWindow?.FMVLayoutPreview?.previewChoice;
    if (!render) return;
    const choice = node.choice;
    const clip = interactionPreviewClip(node);
    const from = previousNodeFor(node.id);
    const options = (choice.options || []).map((option, index) => ({ ...option, index,
      position: draftPosition?.index === index ? draftPosition.position : option.position }));
    const boxes = render({ options, prompt: choice.prompt === "选择……" ? "" : choice.prompt,
      choiceStyle: choiceStyle(node), timerEnabled: choice.timerEnabled ?? Number(choice.timeout) > 0,
      timeout: choice.timeout, timerTrack: choice.timerTrack, timerFill: choice.timerFill, timerX: choice.timerX,
      timerY: choice.timerY, timerWidth: choice.timerWidth, timerHeight: choice.timerHeight },
      { portrait: isPortraitMedia(clip), poster: clip?.poster, src: clip?.file && new URL(clip.file, document.baseURI).href,
        time: Math.max(0, (Number(from?.out) || Number(clip?.duration) || 0) - .025) });
    if (draftPosition) return;
    stage.querySelectorAll("[data-choice-preview-handle]").forEach((handle) => handle.remove());
    boxes.forEach(({ x, y, w, h }, index) => {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.dataset.choicePreviewHandle = index;
      handle.setAttribute("aria-label", options[index].text || "选项 " + (index + 1));
      handle.style.cssText = "left:" + x + "%;top:" + y + "%;width:" + w + "%;height:" + h + "%";
      stage.append(handle);
    });
  }

  function choiceSection(node) {
    const options = (node.choice && node.choice.options) || [];
    const style = choiceStyle(node);
    const custom = style.layout === "custom";
    const skin = style.image
      ? '<div class="choice-skin-preview" style="background-image:url(&quot;' + esc(style.image) + '&quot;)"></div>'
      : '<div class="choice-skin-preview is-empty">默认按钮</div>';
    return (
      '<details class="insp-section" open><summary>选项 <span>' + options.length + "</span>" +
      '<button class="mini-btn" data-act="add-option">＋ 添加</button></summary>' +
      '<div class="field"><label>提示语</label><input class="input" data-field="choice-prompt" value="' + esc(node.choice ? node.choice.prompt : "") + '"></div>' +
      choicePositionPreview(node, options) + interactionSound(node.choice || {}) + choiceTimerSection(node) +
      '<details class="choice-style-box" data-qte-advanced="choiceStyle"' + qteAdvancedOpen("choiceStyle") + '><summary>按钮布局与样式</summary>' +
      '<div class="field-row"><div class="field"><label>位置</label><select class="select" data-choice-style="layout">' +
      ["bottom", "center", "top", "custom"].map((value) => '<option value="' + value + '"' + (style.layout === value ? " selected" : "") + ">" + ({ bottom: "底部（默认）", center: "居中", top: "顶部", custom: "自定义" }[value]) + "</option>").join("") +
      "</select></div>" +
      '<div class="field"><label>按钮宽度 px</label><input class="input" type="number" min="240" max="1200" step="10" data-choice-style="width" value="' + Number(style.width) + '"></div></div>' +
      '<div class="field-row"><div class="field"><label>X %（相对画面）</label><input class="input" type="number" min="0" max="100" step="0.1" data-choice-style="x" value="' + Number(style.x) + '"></div>' +
      '<div class="field"><label>Y %（相对画面）</label><input class="input" type="number" min="0" max="100" step="0.1" data-choice-style="y" value="' + Number(style.y) + '"></div></div>' +
      '<div class="field-row"><div class="field"><label>文字颜色</label><input class="input color-input" type="color" data-choice-style="textColor" value="' + esc(style.textColor || "#ece6d8") + '"></div>' +
      '<div class="field"><label>字号 px</label><input class="input" type="number" min="0" max="48" data-choice-style="fontSize" value="' + Number(style.fontSize || 0) + '"></div></div>' +
      '<div class="choice-skin-row">' + skin +
      '<div class="choice-skin-actions"><button class="mini-btn" data-act="upload-choice-skin">上传透明 PNG</button>' +
      '<button class="mini-btn" data-act="clear-choice-skin">恢复默认</button></div></div>' +
      '<p class="setting-hint">不设置时保持原有底部按钮；上传的透明图片会作为每个选项按钮的底图。</p>' +
      "</details>" +
      options.map((opt, index) =>
        '<div class="option-card"><div class="option-top"><input class="input" data-option="' + index + '" data-option-field="text" value="' + esc(opt.text) + '">' +
        '<button class="line-remove" data-act="del-option" data-option="' + index + '">×</button></div>' +
        '<input class="input" aria-label="江湖足迹短选项名" placeholder="江湖足迹短选项名" data-option="' + index + '" data-option-field="treeTitle" value="' + esc(opt.treeTitle || "") + '">' +
        '<select class="select" data-option="' + index + '" data-option-field="target">' +
        '<option value="">（未连接）</option>' +
        allNodesForSelect(node.id).map((item) => '<option value="' + item.id + '"' + (item.id === opt.target ? " selected" : "") + ">" + esc((item.code || item.id) + (item.title ? " · " + item.title : "") + " · " + item.id) + "</option>").join("") +
        "</select>" + conditionEditor(opt.condition, "option:" + index) + "</div>"
      ).join("") + "</details>"
    );
  }

  function conditionTab(node) {
    if (node.type === "choice") {
      const options = (node.choice && node.choice.options) || [];
      return (
        '<div class="condition-banner"><span>◆</span><div><b>这里只做文字标注，不执行逻辑。</b>' +
        "<small>运行时条件由程序接入；编辑器负责把设计意图和条件状态说明清楚。</small></div></div>" +
        options
          .map((opt, i) => {
            if (!opt.require) {
              return (
                '<div class="section" style="margin-top:12px"><div class="section-head"><h3>' + esc(opt.text) + "</h3>" +
                '<button class="mini-btn" data-act="add-cond" data-option="' + i + '">＋ 添加条件</button></div>' +
                '<div class="empty-hint">该选项无条件限制。</div></div>'
              );
            }
            const c = opt.require;
            return (
              '<div class="section" style="margin-top:12px"><div class="section-head"><h3>' + esc(opt.text) + "</h3>" +
              '<span class="tag ' + (c.status === "todo" ? "" : "gold") + '">' + (c.status === "todo" ? "仅标注" : "已接入") + "</span></div>" +
              '<div class="field"><label>条件短句（显示在连线旁）</label><input class="input" data-copt="' + i + '" data-copt-field="label" value="' + esc(c.label) + '"></div>' +
              '<div class="field"><label>给团队看的说明</label><textarea class="textarea" data-copt="' + i + '" data-copt-field="note">' + esc(c.note || "") + "</textarea></div>" +
              '<div class="field-row"><div class="field"><label>标签（逗号分隔）</label><input class="input" data-copt="' + i + '" data-copt-field="tags" value="' + esc((c.tags || []).join(", ")) + '"></div>' +
              '<div class="field"><label>逻辑状态</label><select class="select" data-copt="' + i + '" data-copt-field="status">' +
              ["todo", "implemented", "verified"].map((s) => '<option value="' + s + '"' + (c.status === s ? " selected" : "") + ">" +
                ({ todo: "仅标注 / 待接", implemented: "已接入", verified: "已验收" }[s]) + "</option>").join("") +
              "</select></div></div>" +
              '<div class="field"><label>运行时表达式（可选）</label><input class="input" data-copt="' + i + '" data-copt-field="expr" value="' + esc(c.expr || "") + '" placeholder="例如：trust >= 2"></div>' +
              '<div class="code-box">runtime: ' + esc(c.expr || "未接入条件表达式") + "</div></div>"
            );
          })
          .join("")
      );
    }

    const c = node.condition || { label: "", note: "", tags: [], status: "todo", owner: "", expr: "" };
    return (
      '<div class="condition-banner"><span>◆</span><div><b>这里只做文字标注，不执行逻辑。</b>' +
      "<small>运行时条件由程序接入；编辑器负责把设计意图和条件状态说明清楚。</small></div></div>" +
      '<div class="field"><label>进入条件（短句）</label><input class="input" data-cond-field="label" value="' + esc(c.label) + '" placeholder="例如：信任 ≥ 2"></div>' +
      '<div class="field"><label>说明</label><textarea class="textarea" data-cond-field="note" placeholder="什么情况下会进入这个节点">' + esc(c.note || "") + "</textarea></div>" +
      '<div class="field-row"><div class="field"><label>标签</label><input class="input" data-cond-field="tags" value="' + esc((c.tags || []).join(", ")) + '"></div>' +
      '<div class="field"><label>状态</label><select class="select" data-cond-field="status">' +
      ["todo", "implemented", "verified"].map((s) => '<option value="' + s + '"' + (c.status === s ? " selected" : "") + ">" +
        ({ todo: "仅标注 / 待接", implemented: "已接入", verified: "已验收" }[s]) + "</option>").join("") +
      "</select></div></div>" +
      '<div class="field"><label>运行时表达式（可选）</label><input class="input" data-cond-field="expr" value="' + esc(c.expr || "") + '" placeholder="例如：trust >= 2"></div>' +
      '<div class="code-box">runtime: ' + esc(c.expr || "未接入条件表达式") + "</div>" +
      '<div class="section"><div class="section-head"><h3>使用位置</h3></div><div class="readonly-row"><span>节点</span><b>' + esc(node.id) + "</b></div></div>"
    );
  }

  // ------------------------------------------------------------- inspector events

  function startInteractionPreviewDrag(event) {
    const marker = event.target.closest("[data-qte-preview-handle], [data-choice-preview-handle], [data-journal-preview-handle]");
    const node = selectedNode();
    if (!marker || !node || event.button !== 0 || !event.isPrimary) return;

    const handle = marker.dataset.qtePreviewHandle;
    const isDrop = handle === "drop";
    const choice = marker.dataset.choicePreviewHandle != null;
    const option = choice ? node.choice?.options?.[Number(marker.dataset.choicePreviewHandle)] : null;
    const journal = marker.closest("[data-journal-preview]");
    const box = (journal || marker.closest("[data-qte-preview]")).getBoundingClientRect();
    const item = journal ? node.journalEvents?.[Number(journal.dataset.journalPreview)] :
      choice ? { ...option?.position } :
      isDrop ? node.qte : (node.qte.sources ||= qteDragSources(node))[Number(handle)];
    if (!item || (choice && !option) || !box.width || !box.height) return;

    const xKey = isDrop ? "dropX" : "x";
    const yKey = isDrop ? "dropY" : "y";
    const originalX = parseFloat(marker.style.left);
    const originalY = parseFloat(marker.style.top);
    const clamp = (value) => Math.round(Math.max(0, Math.min(100, value)) * 10) / 10;
    const position = (move) => ({
      x: clamp(originalX + 100 * (move.clientX - event.clientX) / box.width),
      y: clamp(originalY + 100 * (move.clientY - event.clientY) / box.height),
    });
    marker.setPointerCapture(event.pointerId);
    const move = (next) => {
      if (next.pointerId !== event.pointerId) return;
      const { x, y } = position(next);
      marker.style.left = x + "%";
      marker.style.top = y + "%";
      if (choice) updateChoicePreview(node, { index: Number(marker.dataset.choicePreviewHandle), position: { x, y } });
    };
    const finish = (end) => {
      if (end.pointerId !== event.pointerId) return;
      marker.removeEventListener("pointermove", move);
      marker.removeEventListener("pointerup", finish);
      marker.removeEventListener("lostpointercapture", finish);
      if (end.type === "pointerup") {
        const { x, y } = position(end);
        item[xKey] = x;
        item[yKey] = y;
        if (option) option.position = item;
        markDirty();
        if (choice) updateChoicePreview(node);
      }
      renderInspector();
    };
    marker.addEventListener("pointermove", move);
    marker.addEventListener("pointerup", finish);
    marker.addEventListener("lostpointercapture", finish);
  }

  function onInspectorClick(e) {
    if (e.target.closest("[data-qte-preview-handle], [data-choice-preview-handle], [data-journal-preview-handle], [data-charge-meter]")) return;
    const journalPreview = e.target.closest("[data-journal-preview]");
    if (journalPreview) {
      const item = selectedNode()?.journalEvents?.[Number(journalPreview.dataset.journalPreview)];
      if (!item) return;
      const box = journalPreview.getBoundingClientRect();
      item.x = Math.round(100 * (e.clientX - box.left) / box.width);
      item.y = Math.round(100 * (e.clientY - box.top) / box.height);
      const marker = journalPreview.querySelector("span");
      marker.style.left = item.x + "%";
      marker.style.top = item.y + "%";
      markDirty();
      return;
    }
    const affectionPreview = e.target.closest("[data-affection-preview]");
    if (affectionPreview) {
      const item = selectedNode()?.affectionEvents?.[Number(affectionPreview.dataset.affectionPreview)];
      if (!item) return;
      const box = affectionPreview.getBoundingClientRect();
      item.x = Math.round(100 * (e.clientX - box.left) / box.width);
      item.y = Math.round(100 * (e.clientY - box.top) / box.height);
      markDirty();
      renderInspector();
      return;
    }
    const preview = e.target.closest("[data-qte-preview]");
    const qteNode = selectedNode();
    if (e.target.closest("[data-interaction-preview-target], [data-interaction-preview-track]")) return;
    if (preview && qteNode?.type === "qte" && !["paint", "charge", "tap", "timing", "rail"].includes(qteNode.qte?.gesture)) {
      const box = preview.getBoundingClientRect();
      qteNode.qte = {
        ...qteNode.qte,
        [qteNode.qte?.gesture === "drag" ? "dropX" : "x"]: Math.round(1000 * (e.clientX - box.left) / box.width) / 10,
        [qteNode.qte?.gesture === "drag" ? "dropY" : "y"]: Math.round(1000 * (e.clientY - box.top) / box.height) / 10,
      };
      if (qteNode.qte.gesture === "tap" && qteNode.qte.targets?.length) {
        const first = qteNode.qte.targets[0];
        first.x = qteNode.qte.x;
        first.y = qteNode.qte.y;
      }
      markDirty();
      renderInspector();
      return;
    }
    const tab = e.target.closest("[data-insp-tab]");
    if (tab) {
      state.inspectorTab = tab.dataset.inspTab;
      renderInspector();
      return;
    }
    const status = e.target.closest("[data-node-status]");
    if (status) {
      const node = selectedNode();
      if (!node) return;
      node.status = status.dataset.nodeStatus;
      markDirty();
      renderAll();
      toast("节点状态已更新为「" + statusLabel(node.status) + "」");
      return;
    }
    const act = e.target.closest("[data-act]");
    if (!act) return;
    const action = act.dataset.act;
    const node = selectedNode();
    if (action === "interaction-workbench" && node?.type === "qte") {
      openInteractionWorkbench(node);
      return;
    }
    if (action === "charge-workbench" && node?.qte?.gesture === "charge") {
      openChargeWorkbench(node);
      return;
    }
    if (node?.type === "qte" && ["add-interaction-target", "remove-interaction-target", "reset-interaction-targets"].includes(action)) {
      const qte = node.qte;
      const targets = window.FMVDemoBuild.interactionLayout(qte).targets.map((target) => ({ ...target }));
      if (action === "add-interaction-target") targets.push({ x: targets.length % 2 ? 36 : 65, y: Math.max(20, 68 - targets.length * 8), delay: 0 });
      if (action === "remove-interaction-target" && targets.length > 1) targets.splice(Number(act.dataset.index), 1);
      if (action === "reset-interaction-targets") targets.splice(1);
      qte.targets = targets;
      markDirty();
      renderInspector();
      return;
    }
    if (action === "charge-phase" && node?.qte?.gesture === "charge") {
      state.chargePhase = { nodeId: node.id, phase: act.dataset.phase };
      renderInspector();
      $('[data-charge-track] [data-phase="' + act.dataset.phase + '"]')?.focus();
    } else if (action === "paint-mode" && node?.qte) {
      state.paintPreviewMode = act.dataset.mode;
      renderInspector();
    } else if (action === "clear-paint-range" && node?.qte?.paint) {
      delete node.qte.paint.mask;
      delete node.qte.paint.restricted;
      markDirty();
      renderInspector();
    } else if (action === "clear-paint-image" && node?.qte?.paint) {
      delete node.qte.paint[act.dataset.key];
      markDirty();
      renderInspector();
    } else if (action === "close-journal-inspector") {
      state.journalSelection = null;
      renderInspector();
    } else if (action === "delete-journal" && node?.journalEvents) {
      node.journalEvents.splice(Number(act.dataset.index), 1);
      state.journalSelection = null;
      renderJournalPanel();
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "reset-choice-positions" && node?.choice) {
      for (const option of node.choice.options) delete option.position;
      markDirty();
      renderInspector();
    } else if (action === "clear-interaction-sound" && node) {
      delete (node.type === "choice" ? node.choice : node.qte).sound;
      markDirty();
      renderInspector();
    } else if ((action === "add-qte-source" || action === "remove-qte-source") && node?.qte?.gesture === "drag") {
      const sources = node.qte.sources ||= qteDragSources(node);
      if (action === "add-qte-source") {
        let index = 0;
        while (sources.some((source) => source.label === "目标 " + (index < 26 ? String.fromCharCode(65 + index) : index + 1))) index++;
        sources.push({ label: "目标 " + (index < 26 ? String.fromCharCode(65 + index) : index + 1), x: 50, y: 75, next: null });
      } else if (sources.length > 2) sources.splice(Number(act.dataset.index), 1);
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "affection-characters") {
      openAffectionCharacters();
    } else if ((action === "delete-affection" || action === "clear-affection-image") && node?.affectionEvents) {
      const index = Number(act.dataset.index);
      if (action === "delete-affection") node.affectionEvents.splice(index, 1);
      else delete node.affectionEvents[index].image;
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "add-rule" && node) {
      const condition = ensureCondition(node, act.dataset.condPath);
      condition.rules.push({ field: node.type === "choice" ? "money" : (P.fields[0]?.id || ""), op: "==", value: "" });
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "new-next" && node) {
      openNextTypeMenu(act, node, "out");
    } else if (action === "del-rule" && node) {
      const condition = ensureCondition(node, act.dataset.condPath);
      condition.rules.splice(Number(act.dataset.rule), 1);
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "add-field") {
      openFieldModal();
    } else if (action === "add-case" && node && node.type === "switch") {
      if (!node.cases) node.cases = [];
      const index = node.cases.length + 1;
      node.cases.push({ id: "case_" + Date.now(), label: "Case " + index, mode: "all", rules: [], next: null });
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "del-case" && node && node.type === "switch") {
      node.cases.splice(Number(act.dataset.case), 1);
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "delete-node" && node) {
      confirmDeleteNode(node);
    } else if (action === "add-line" && node) {
      const last = (node.lines || [])[node.lines.length - 1];
      node.lines.push({ t: last ? Math.min(durationOf(node) - 0.2, Number(last.t) + 2) : 0.8, who: "", text: "新台词" });
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "del-line" && node) {
      node.lines.splice(Number(act.dataset.line), 1);
      markDirty();
      renderInspector();
    } else if (action === "add-option" && node && node.type === "choice") {
      node.choice.options.push({ id: "opt_" + Date.now(), text: "新选项", hint: "", target: "", add: {}, set: {}, require: null });
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "upload-choice-skin" && node && node.type === "choice") {
      state.choiceSkinNode = node.id;
      const input = $("#choice-skin-upload");
      if (input) input.click();
    } else if (action === "clear-choice-skin" && node && node.type === "choice") {
      node.choice.style = {
        layout: "bottom",
        x: 50,
        y: 82,
        width: 780,
        textColor: "",
        fontSize: 0,
        image: "",
        imageFit: "stretch",
      };
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "del-option" && node && node.type === "choice") {
      node.choice.options.splice(Number(act.dataset.option), 1);
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "edit-cond" && node && node.type === "choice") {
      const opt = node.choice.options[Number(act.dataset.option)];
      if (opt && !opt.require) {
        opt.require = { label: "条件待填写", note: "", tags: [], status: "todo", owner: "" };
      }
      state.inspectorTab = "condition";
      renderInspector();
    } else if (action === "add-cond" && node && node.type === "choice") {
      const opt = node.choice.options[Number(act.dataset.option)];
      if (opt) opt.require = { label: "条件待填写", note: "", tags: [], status: "todo", owner: "" };
      markDirty();
      renderInspector();
      renderCanvas();
    } else if (action === "pick-clip" && node) {
      openClipPicker(node);
    } else if (action === "replace-node-video" && node) {
      chooseReplacementVideo(node);
    } else if (action === "clear-clip" && node) {
      const oldClip = getClip(node);
      node.clipId = null;
      node.in = 0;
      node.out = 0;
      if (oldClip && Array.isArray(oldClip.usedBy)) {
        oldClip.usedBy = oldClip.usedBy.filter((id) => id !== node.id);
      }
      markDirty();
      renderInspector();
      renderCanvas();
      toast("已移除当前节点视频");
    } else if (action === "locate-asset") {
      const asset = getAsset(state.selectedAsset);
      const targetId = asset && asset.usedBy && asset.usedBy[0];
      if (targetId) {
        switchView("story");
        selectNode(targetId, true);
      } else {
        toast("这个素材还没有被任何节点引用");
      }
    }
  }

  function onInspectorInput(e) {
    const t = e.target;
    const node = selectedNode();
    if (t.type === "range" && t.dataset.qteCharge && node?.qte?.gesture === "charge") {
      const config = node.qte.charge ||= {};
      const previous = window.FMVDemoBuild.chargeMeter(config);
      const key = t.dataset.qteCharge;
      const value = Math.round(Number(t.value) * 100) / 100;
      Object.assign(config, { yellowPercent: previous.yellowPercent, redPercent: previous.redPercent });
      config[key] = key === "yellowPercent" ? Math.min(value, previous.redPercent - 1) : Math.max(value, previous.yellowPercent + 1);
      const meter = window.FMVDemoBuild.chargeMeter(config);
      config[key] = meter[key];
      t.value = meter[key];
      $("[data-charge-track]").style.cssText = meter.trackStyle;
      const preview = $("#inspector .charge-preview-meter");
      if (preview) preview.style.cssText = meter.style;
      $("[data-charge-summary]").textContent = fmt(meter.yellow, 2) + " 秒通过 · " + fmt(meter.red, 2) + " 秒过度";
      markDirty();
      return;
    }


    if (t.dataset.journalTime != null && node?.journalEvents) {
      const item = node.journalEvents[Number(t.dataset.journalTime)];
      if (!item) return;
      item.at = Number(t.value);
      updateAffectionFrame(t);
      markDirty();
      return;
    }
    if (["title", "detail"].includes(t.dataset.journalField) && node?.journalEvents) {
      const item = node.journalEvents[Number(t.dataset.journalIndex)];
      if (!item) return;
      item[t.dataset.journalField] = t.value;
      if (t.dataset.journalField === "title") {
        const marker = t.closest("[data-journal-editor]").querySelector("[data-journal-preview] b");
        marker.textContent = t.value || "日志";
      }
      markDirty();
      return;
    }

    if (t.hasAttribute("data-qte-time") && node?.type === "qte") {
      (node.qte ||= {}).at = Number(t.value);
      updateAffectionFrame(t);
      markDirty();
      return;
    }
    if (t.dataset.affectionPosition != null && node?.affectionEvents) {
      const item = node.affectionEvents[Number(t.dataset.affectionPosition)];
      if (!item) return;
      item.at = Number(t.value);
      updateAffectionFrame(t);
      markDirty();
      return;
    }

    if (t.dataset.qte === "text" && node?.type === "qte") {
      node.qte ||= {};
      node.qte.text = t.value.trim();
      const label = $("[data-qte-preview] i");
      if (label) label.textContent = node.qte.text;
      markDirty();
      return;
    }

    if (t.dataset.choiceStyle && node && node.choice) {
      const style = choiceStyle(node);
      const key = t.dataset.choiceStyle;
      if (key === "textColor") style.textColor = t.value;
      else if (key === "fontSize") style.fontSize = Number(t.value) || 0;
      else if (key === "width") style.width = Math.max(240, Math.min(1200, Number(t.value) || 780));
      else if (key === "x") {
        style.x = Math.max(0, Math.min(100, Number(t.value) || 0));
        style.layout = "custom";
        const layoutSelect = $("#inspector [data-choice-style='layout']");
        if (layoutSelect) layoutSelect.value = "custom";
      } else if (key === "y") {
        style.y = Math.max(0, Math.min(100, Number(t.value) || 0));
        style.layout = "custom";
        const layoutSelect = $("#inspector [data-choice-style='layout']");
        if (layoutSelect) layoutSelect.value = "custom";
      }
      else if (key === "layout") style.layout = t.value;
      markDirty();
      if (key === "layout") renderInspector();
      else updateChoicePreview(node);
      return;
    }

    if (t.dataset.rulePart === "value" && t.dataset.condPath && node) {
      const condition = ensureCondition(node, t.dataset.condPath);
      const rule = condition.rules[Number(t.dataset.rule)];
      if (rule) {
        rule.value = t.value;
        markDirty();
        renderEdges();
      }
      return;
    }

    if (t.dataset.condMode && node) {
      const condition = ensureCondition(node, t.dataset.condMode);
      condition.mode = t.value;
      markDirty();
      renderEdges();
      return;
    }

    if (t.dataset.case != null && t.dataset.caseField && node && node.type === "switch") {
      const item = node.cases[Number(t.dataset.case)];
      if (item) item[t.dataset.caseField] = t.value;
      markDirty();
      renderEdges();
      return;
    }

    if (t.dataset.field && node) {
      const field = t.dataset.field;
      if (field === "code") {
        node.code = t.value;
        updateNodeDom(node);
      } else if (field === "title") {
        node.title = t.value;
        updateNodeDom(node);
      } else if (field === "treeTitle") {
        node.treeTitle = t.value;
      } else if (field === "owner") {
        node.owner = t.value;
      } else if (field === "note") {
        node.note = t.value;
      } else if (field === "in" || field === "out") {
        node[field] = Number(t.value) || 0;
        renderEdges();
      } else if (field === "choice-prompt" && node.choice) {
        node.choice.prompt = t.value;
      } else if (field === "next-cond-label" || field === "next-cond-note") {
        if (!node.nextCondition) node.nextCondition = { label: "", note: "", status: "todo" };
        node.nextCondition[field === "next-cond-label" ? "label" : "note"] = t.value;
        renderEdges();
      }
      markDirty();
      return;
    }

    if (t.dataset.line != null && node) {
      const index = Number(t.dataset.line);
      const field = t.dataset.lineField;
      const line = node.lines[index];
      if (!line) return;
      line[field] = field === "t" ? Number(t.value) || 0 : t.value;
      markDirty();
      return;
    }

    if (t.dataset.option != null && node && node.type === "choice") {
      const index = Number(t.dataset.option);
      const opt = node.choice.options[index];
      if (!opt) return;
      if (t.dataset.optionField === "text") {
        opt.text = t.value;
        renderEdges();
        updateChoicePreview(node);
      } else if (t.dataset.optionField === "treeTitle") {
        opt.treeTitle = t.value;
      }
      markDirty();
      return;
    }

    if (t.dataset.copt != null && node && node.type === "choice") {
      const opt = node.choice.options[Number(t.dataset.copt)];
      if (!opt) return;
      if (!opt.require) opt.require = { label: "", note: "", tags: [], status: "todo", owner: "" };
      const field = t.dataset.coptField;
      opt.require[field] = field === "tags" ? t.value.split(",").map((s) => s.trim()).filter(Boolean) : t.value;
      updateNodeDom(node);
      renderEdges();
      markDirty();
      return;
    }

    if (t.dataset.condField && node) {
      if (!node.condition) node.condition = { label: "", note: "", tags: [], status: "todo", owner: "" };
      const field = t.dataset.condField;
      node.condition[field] = field === "tags" ? t.value.split(",").map((s) => s.trim()).filter(Boolean) : t.value;
      updateNodeDom(node);
      markDirty();
      return;
    }
  }

  const musicMimeByExtension = {
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", opus: "audio/ogg",
    m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", webm: "audio/webm",
  };
  const musicUploads = new WeakMap();

  async function saveInteractionMusic(node, owner, field) {
    const action = field.dataset.interactionMusic;
    const token = {};
    musicUploads.set(owner, token);
    const previous = { music: owner.music, musicName: owner.musicName };
    if (action === "remove") {
      delete owner.music;
      delete owner.musicName;
    } else {
      const file = field.files?.[0];
      if (!file) return;
      const mime = musicMimeByExtension[file.name.split(".").at(-1).toLowerCase()] || file.type;
      if (!/^audio\/[a-z0-9.+-]+$/i.test(mime || "") || !file.size || file.size > 8 * 1024 * 1024) {
        toast("请选择不超过 8 MB 的受支持音频文件");
        return;
      }
      let data;
      try {
        data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = reader.onabort = reject;
          reader.readAsDataURL(file.slice(0, file.size, mime));
        });
      } catch (_) { toast("读取音频失败，请重新选择文件"); return; }
      if (musicUploads.get(owner) !== token || getNode(node.id) !== node ||
          owner !== (node.type === "choice" ? node.choice : node.qte)) return;
      owner.music = data;
      owner.musicName = file.name;
    }

    const priorPending = state.pendingSave;
    const pending = state.pendingSave = String(Date.now()) + ":" + Math.random();
    if (await saveProject()) {
      scheduleDbSave(0);
      if (selectedNode() === node) renderInspector();
      toast(action === "remove" ? "背景音乐已移除" : "背景音乐已保存到本地");
    } else if (state.pendingSave === pending) {
      Object.assign(owner, previous);
      state.pendingSave = priorPending;
      if (selectedNode() === node) renderInspector();
    }
  }

  async function onInspectorChange(e) {
    const t = e.target;
    const node = selectedNode();
    if (!node) return;
    if (t.dataset.interactionMusic) {
      const owner = node.type === "choice" ? node.choice : node.qte;
      if (!owner) return;
      if (["file", "remove"].includes(t.dataset.interactionMusic)) {
        await saveInteractionMusic(node, owner, t);
        return;
      }
      if (["fadeIn", "fadeOut"].includes(t.dataset.interactionMusic)) {
        owner[t.dataset.interactionMusic] = Math.max(0, Math.min(10, Number(t.value) || 0));
      } else if (t.dataset.interactionMusic === "volume") owner.musicVolume = Math.max(0, Math.min(100, Number(t.value) || 0));
      markDirty(true);
      renderInspector();
      return;
    }
    if (t.hasAttribute("data-node-chapter") && P.chapters.some((chapter) => chapter.id === t.value)) {
      node.chapter = t.value;
      const peers = P.nodes.filter((item) => item !== node && item.chapter === node.chapter);
      if (peers.length) node.y = Math.max(...peers.map((item) => item.y)) + 185;
      state.activeChapter = node.chapter;
      arrangeChapters();
      markDirty();
      renderAll();
      centerNode(node.id, true);
      return;
    }
    if (t.dataset.journalTime != null || t.dataset.journalField === "title") {
      renderCanvas();
      renderJournalPanel();
      return;
    }
    if (["titleSize", "titleColor"].includes(t.dataset.journalField)) {
      const item = node.journalEvents?.[Number(t.dataset.journalIndex)];
      if (!item) return;
      item[t.dataset.journalField] = t.type === "color" ? t.value : Math.max(12, Math.min(36, Number(t.value) || 18));
      const title = $("#inspector [data-journal-preview-handle] b");
      if (title) { title.style.color = item.titleColor || "#ffffff"; title.style.fontSize = "calc(" + Number(item.titleSize || 18) + " * 100cqw / 390)"; }
      markDirty();
      renderJournalPanel();
      return;
    }
    if (t.dataset.journalField === "image") {
      const item = node.journalEvents?.[Number(t.dataset.journalIndex)];
      const file = t.files[0];
      if (!item || !file || !/^image\/(png|webp|jpeg)$/.test(file.type)) return;
      const image = await imageFileToDataUrl(file, 1100, 1100);
      if (!image || !P.nodes.some((entry) => entry.journalEvents?.includes(item))) return;
      item.image = image;
      markDirty();
      renderJournalPanel();
      renderInspector();
      return;
    }
    if (t.hasAttribute("data-qte-host") && node.type === "qte") {
      const oldHost = qteHost(node);
      if (oldHost?.next === node.id) oldHost.next = null;
      const host = getNode(t.value);
      (node.qte ||= {}).hostSceneId = host?.id || "";
      node.qte.at = host ? Math.min(durationOf(host), node.qte.at ?? durationOf(host)) : 0;
      markDirty();
      renderAll();
      return;
    }
    if (t.hasAttribute("data-qte-time") || t.dataset.affectionPosition != null) {
      renderCanvas();
      return;
    }
    if (t.hasAttribute("data-interaction-sound")) {
      const file = t.files[0];
      if (!file) return;
      if (!/\.(mp3|wav|ogg|m4a|aac|webm)$/i.test(file.name) || file.size > 1024 * 1024) {
        toast("请选择 1 MB 以内的 MP3、WAV、OGG、M4A、AAC 或 WebM 音效");
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (getNode(node.id) !== node || typeof reader.result !== "string") return;
        const ext = file.name.split(".").pop().toLowerCase();
        const mime = { mp3: "mpeg", m4a: "mp4" }[ext] || ext;
        const config = node.type === "choice" ? node.choice : (node.qte ||= {});
        config.sound = "data:audio/" + mime + reader.result.slice(reader.result.indexOf(";base64,"));
        markDirty();
        renderInspector();
      };
      reader.onerror = () => toast("音效读取失败");
      reader.readAsDataURL(file);
      return;
    }
    if (t.hasAttribute("data-charge-cut") && node.qte?.gesture === "charge") {
      const charge = node.qte.charge ||= {};
      charge.cutOnSuccess = t.checked;
      charge.cutOnSuccessConfirmed = t.checked;
      markDirty();
      return;
    }
    if (t.dataset.chargeBackground && node.qte?.gesture === "charge") {
      const background = (node.qte.charge ||= {}).background ||= {};
      background[t.dataset.chargeBackground] = t.type === "checkbox" ? t.checked :
        Math.max(Number(t.min), Math.min(Number(t.max), Number(t.value) || Number(t.min)));
      markDirty();
      renderInspector();
      return;
    }
    if (t.dataset.qteCharge && node.qte?.gesture === "charge") {
      if (t.type === "range") return;
      const key = t.dataset.qteCharge;
      const config = node.qte.charge ||= {};
      const previous = window.FMVDemoBuild.chargeMeter(config);
      Object.assign(config, { yellowPercent: previous.yellowPercent, redPercent: previous.redPercent });
      config[key] = t.type === "number" ? Number(t.value) : t.value;
      config.scale = window.FMVDemoBuild.chargeMeter(config).scale;
      markDirty();
      if (key === "overNext") renderCanvas();
      renderInspector();
      return;
    }
    if (t.dataset.qtePaint && node.qte?.gesture === "paint") {
      const key = t.dataset.qtePaint;
      if (t.type === "file") {
        const file = t.files[0];
        if (!file || !/^image\/(png|webp|jpeg)$/.test(file.type)) return;
        const image = await imageFileToDataUrl(file, 384, 384);
        if (!image || getNode(node.id) !== node) return;
        (node.qte.paint ||= {})[key] = image;
      } else (node.qte.paint ||= {})[key] = t.type === "checkbox" ? t.checked : t.type === "number"
        ? Math.max(Number(t.min), Math.min(Number(t.max), Number(t.value) || 0)) : t.value;
      markDirty();
      renderInspector();
      renderCanvas();
      return;
    }
    if (t.dataset.qteSource != null && node.qte?.gesture === "drag") {
      const item = (node.qte.sources ||= qteDragSources(node))[Number(t.dataset.qteSource)];
      if (!item) return;
      const key = t.dataset.sourceField;
      item[key] = key === "next" ? t.value || null : key === "label" ? t.value.trim() || item.label :
        Math.max(0, Math.min(100, Number(t.value) || 0));
      markDirty();
      renderInspector();
      renderCanvas();
      return;
    }
    if (t.dataset.affectionField && node.affectionEvents) {
      const item = node.affectionEvents[Number(t.dataset.affectionIndex)];
      if (!item) return;
      const key = t.dataset.affectionField;
      if (key === "image") {
        const file = t.files[0];
        if (!file || !/^image\/(png|webp|jpeg)$/.test(file.type)) return;
        const image = await imageFileToDataUrl(file, 400, 400);
        if (!image || !P.nodes.some((entry) => entry.affectionEvents?.includes(item))) return;
        item.image = image;
      } else if (t.type === "number") {
        item[key] = Math.max(Number(t.min), Math.min(Number(t.max), Number(t.value) || 0));
      } else {
        item[key] = t.value;
      }
      markDirty();
      renderInspector();
      renderCanvas();
      return;
    }
    if (t.hasAttribute("data-money-delta") && node.type === "scene") {
      node.moneyDelta = Math.trunc(Number(t.value) || 0);
      t.value = node.moneyDelta;
      markDirty();
      return;
    }
    if (node.type === "qte" && (t.dataset.interactionTrack || t.dataset.interactionCoordinate || t.hasAttribute("data-interaction-timeout"))) {
      const qte = node.qte ||= {};
      const value = Math.min(Number(t.max), Math.max(Number(t.min), Number(t.value) || 0));
      if (t.dataset.interactionTrack) (qte[qte.gesture === "rail" ? "rail" : "track"] ||= {})[t.dataset.interactionTrack] = value;
      if (t.dataset.interactionCoordinate) {
        qte.targets ||= window.FMVDemoBuild.interactionLayout(qte).targets;
        qte.targets[Number(t.dataset.interactionTarget)][t.dataset.interactionCoordinate] = value;
      }
      if (t.hasAttribute("data-interaction-timeout")) qte.timeoutNext = t.value;
      markDirty();
      renderInspector();
      renderCanvas();
      return;
    }
    if (t.dataset.qte && node.type === "qte") {
      const key = t.dataset.qte;
      node.qte ||= {};
      node.qte[key] = key === "text" ? t.value.trim() : t.type === "checkbox" ? t.checked : t.tagName === "SELECT" ? t.value :
        Math.min(Number(t.max), Math.max(Number(t.min), key === "tapCount" ? Math.round(Number(t.value)) || 0 : Number(t.value) || 0));
      if (key === "gesture" && t.value === "paint" && !node.qte.timeout) node.qte.timeout = 8;
      if (key === "gesture" && t.value === "drag") node.qte.sources ||= qteDragSources(node);
      updateNodeDom(node);
      markDirty();
      renderInspector();
      if (key === "gesture") renderCanvas();
      return;
    }
    if (t.dataset.choiceTimer && node.choice) {
      const key = t.dataset.choiceTimer;
      if (key === "timerEnabled") {
        if (t.checked && node.choice.timerEnabled == null && !node.choice.timeout) node.choice.timeout = 5;
        node.choice.timerEnabled = t.checked;
        if (t.checked && node.choice.timeoutNext == null && !node.choice.defaultOptionId) node.choice.timeoutNext = "";
      } else if (key === "timeout") {
        node.choice.timeout = Math.min(60, Math.max(0, Number(t.value) || 0));
      } else if (["timerX", "timerY", "timerWidth", "timerHeight"].includes(key)) {
        if (t.value === "") delete node.choice[key];
        else node.choice[key] = Math.max(Number(t.min), Math.min(Number(t.max), Number(t.value)));
      } else if (key === "zoom") {
        node.choice.zoom = Math.max(100, Math.min(200, Number(t.value) || 112));
      } else if (key === "timeoutNext") {
        node.choice.timeoutNext = t.value || "";
        delete node.choice.defaultOptionId;
      } else if (key.startsWith("clear-")) {
        delete node.choice[key.slice(6)];
      } else {
        const file = t.files[0];
        if (!file) return;
        const image = await imageFileToDataUrl(file, 900, 160);
        if (!image || !getNode(node.id)) return;
        node.choice[key] = image;
      }
      markDirty(key === "timeoutNext");
      renderCanvas();
      renderInspector();
      return;
    }
    if (t.dataset.choiceStyle && node.choice) {
      const style = choiceStyle(node);
      const key = t.dataset.choiceStyle;
      if (key === "layout") {
        style.layout = t.value;
        markDirty();
        renderInspector();
      } else if (key === "textColor") {
        style.textColor = t.value;
        markDirty();
      }
      return;
    }
    if (t.dataset.rulePart && t.dataset.condPath) {
      const condition = ensureCondition(node, t.dataset.condPath);
      const rule = condition.rules[Number(t.dataset.rule)];
      if (rule) {
        const part = t.dataset.rulePart;
        rule[part === "character" ? "field" : part] = part === "character" ? t.value || "affection" : t.value;
        if (part === "field" || part === "character") renderInspector();
      }
      markDirty();
      renderEdges();
      return;
    }
    if (t.dataset.condMode) {
      const condition = ensureCondition(node, t.dataset.condMode);
      condition.mode = t.value;
      markDirty();
      renderEdges();
      return;
    }
    if (t.dataset.case != null && t.dataset.caseField === "next" && node.type === "switch") {
      const item = node.cases[Number(t.dataset.case)];
      if (item) item.next = t.value || null;
      markDirty(true);
      renderCanvas();
      return;
    }
    if (t.dataset.field === "trueNext") {
      node.trueNext = t.value || null;
      markDirty(true);
      renderCanvas();
      renderInspector();
    } else if (t.dataset.field === "falseNext") {
      node.falseNext = t.value || null;
      markDirty(true);
      renderCanvas();
      renderInspector();
    } else if (t.dataset.field === "defaultNext") {
      node.defaultNext = t.value || null;
      markDirty(true);
      renderCanvas();
      renderInspector();
    } else if (t.dataset.field === "status") {
      node.status = t.value;
      markDirty();
      renderCanvas();
    } else if (t.dataset.field === "chapter") {
      node.chapter = t.value;
      markDirty();
      renderAll();
    } else if (t.dataset.field === "next") {
      if (t.value === "__branch_end__") {
        const branch = createNodeAt("branch_end", node.x + 300, node.y);
        node.next = branch.id;
        state.selectedNode = branch.id;
        markDirty(true);
        renderAll();
      } else {
        node.next = t.value || null;
        markDirty(true);
        renderCanvas();
        renderInspector();
      }
    } else if (t.dataset.field === "returnTo") {
      node.returnTo = t.value || null;
      markDirty(true);
      renderCanvas();
      renderInspector();
    } else if (t.dataset.field === "next-cond-status") {
      if (!node.nextCondition) node.nextCondition = { label: "", note: "", status: "todo" };
      node.nextCondition.status = t.value;
      markDirty();
      renderCanvas();
    } else if (t.dataset.field === "ending") {
      node.ending = t.value;
      markDirty();
      renderInspector();
    } else if (t.dataset.optionField === "target" && node.type === "choice") {
      const opt = node.choice.options[Number(t.dataset.option)];
      if (opt) {
        opt.target = t.value;
        markDirty();
        renderCanvas();
      }
    } else if (t.dataset.coptField === "status" && node.type === "choice") {
      const opt = node.choice.options[Number(t.dataset.copt)];
      if (opt && opt.require) {
        opt.require.status = t.value;
        markDirty();
        renderCanvas();
      }
    } else if (t.dataset.condField === "status") {
      if (node.condition) node.condition.status = t.value;
      markDirty();
    }
  }

  function updateNodeDom(node) {
    const card = document.querySelector('.node-card[data-node="' + node.id + '"]');
    if (card) {
      const title = card.querySelector(".node-title");
      if (title) title.textContent = node.title?.trim() || "未命名节点";
      const dot = card.querySelector(".status-dot");
      if (dot) dot.className = "status-dot " + node.status;
    }
    const row = document.querySelector('.tree-node[data-node="' + node.id + '"]');
    if (row) {
      const title = row.querySelector(".tree-title");
      if (title) title.textContent = node.title?.trim() || "未命名节点";
      const dot = row.querySelector(".status-dot");
      if (dot) dot.className = "status-dot " + node.status;
    }
  }

  // ------------------------------------------------------------- sidebar events

  function onSidebarClick(e) {
    const sideAction = e.target.closest("[data-side-action]");
    if (sideAction) {
      if (sideAction.dataset.sideAction === "add-chapter") openChapterModal();
      else if (sideAction.dataset.sideAction === "add-node") openNodeMenu(sideAction);
      return;
    }
    const addInChapter = e.target.closest("[data-add-chapter-node]");
    if (addInChapter) {
      openNodeMenu(addInChapter, addInChapter.dataset.addChapterNode);
      return;
    }
    const nodeBtn = e.target.closest("[data-node]");
    if (nodeBtn) {
      selectNode(nodeBtn.dataset.node, true);
      return;
    }
    const cat = e.target.closest("[data-asset-type]");
    if (cat) {
      state.assetType = cat.dataset.assetType;
      if (state.view !== "assets") switchView("assets");
      else renderAll();
      return;
    }
  }

  function onSidebarInput(e) {
    if (e.target.id === "side-search") {
      state.sideQuery = e.target.value;
      renderSidebar();
      const input = $("#side-search");
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  function selectNode(id, center, skipCanvas) {
    if (!getNode(id)) return;
    state.selectedNode = id;
    state.journalSelection = null;
    if (getNode(id).chapter) state.activeChapter = getNode(id).chapter;
    state.inspectorTab = "node";
    renderSidebar();
    if (!skipCanvas) renderCanvas();
    renderInspector();
    renderTop();
    if (center) centerNode(id, true);
  }

  // ------------------------------------------------------------- node menu / CRUD

  function openNodeMenu(anchor, chapterId) {
    const menu = $("#node-menu");
    const rect = anchor.getBoundingClientRect();
    state.newNodeChapter = chapterId || null;
    state.newNodePosition = null;
    state.menuOpenedAt = Date.now();
    menu.hidden = false;
    menu.style.left = Math.min(window.innerWidth - 230, Math.max(10, rect.left - 150)) + "px";
    menu.style.top = Math.min(window.innerHeight - 210, rect.bottom + 6) + "px";
  }

  function openNodeMenuAt(clientX, clientY, worldX, worldY, chapterId) {
    const menu = $("#node-menu");
    state.newNodeChapter = chapterId || null;
    state.newNodePosition = { x: worldX - NODE_W / 2, y: worldY - NODE_H / 2 };
    state.menuOpenedAt = Date.now();
    menu.hidden = false;
    menu.style.left = Math.min(window.innerWidth - 230, Math.max(10, clientX - 80)) + "px";
    menu.style.top = Math.min(window.innerHeight - 210, Math.max(10, clientY - 20)) + "px";
  }

  function closeNodeMenu() {
    $("#node-menu").hidden = true;
  }

  function openFieldModal(returnToSettings) {
    const existing = new Set((P.fields || []).map((field) => field.id));
    let index = 1;
    while (existing.has("field_" + index)) index += 1;
    showModal({
      kicker: "CONDITION FIELD",
      title: "新建条件字段",
      sub: "字段会加入项目字段库，可用于 IF、Switch 和选项条件。",
      narrow: true,
      body:
        '<div class="field"><label>字段名称</label><input class="input" id="new-field-label" placeholder="例如：信任 / 路线 / 是否拿到信"></div>' +
        '<div class="field-row"><div class="field"><label>类型</label><select class="select" id="new-field-type">' +
        '<option value="number">数字</option><option value="text">文本</option><option value="boolean">布尔</option><option value="enum">枚举</option>' +
        "</select></div>" +
        '<div class="field"><label>默认值</label><input class="input" id="new-field-default" placeholder="0 / false / 空"></div></div>' +
        '<div class="field"><label>枚举选项（逗号分隔，仅枚举）</label><input class="input" id="new-field-options" placeholder="灯塔, 邮局"></div>',
      footer: '<div class="modal-actions"><button class="ghost-btn" data-modal-close>取消</button><button class="build-btn" id="create-field" style="flex:0 0 auto">创建字段</button></div>',
    });
    $("#create-field").addEventListener("click", () => {
      const label = ($("#new-field-label").value || "").trim() || "新字段";
      const type = $("#new-field-type").value;
      const raw = ($("#new-field-default").value || "").trim();
      const field = {
        id: "field_" + index,
        label,
        type,
        default: type === "number" ? Number(raw) || 0 : type === "boolean" ? raw === "true" : raw,
        options: type === "enum" ? ($("#new-field-options").value || "").split(",").map((item) => item.trim()).filter(Boolean) : [],
      };
      P.fields = P.fields || [];
      P.fields.push(field);
      markDirty();
      closeModal();
      if (returnToSettings) openProjectSettings();
      else renderInspector();
      toast("已创建字段：" + label);
    });
  }

  function openNextTypeMenu(anchor, source, port) {
    const menu = $("#next-type-menu");
    if (!menu || !source) return;
    const rect = anchor.getBoundingClientRect();
    state.nextSourceId = source.id;
    state.nextPort = port || "out";
    state.nextPosition = null;
    state.nextMenuOpenedAt = Date.now();
    menu.hidden = false;
    menu.style.left = Math.min(window.innerWidth - 210, Math.max(10, rect.left - 70)) + "px";
    menu.style.top = Math.min(window.innerHeight - 280, rect.bottom + 6) + "px";
  }

  function openNextTypeMenuAt(clientX, clientY, source, port, worldX, worldY) {
    const menu = $("#next-type-menu");
    if (!menu || !source) return;
    state.nextSourceId = source.id;
    state.nextPort = port || "out";
    state.nextPosition = { x: worldX, y: worldY };
    state.nextMenuOpenedAt = Date.now();
    menu.hidden = false;
    menu.style.left = Math.min(window.innerWidth - 210, Math.max(10, clientX - 60)) + "px";
    menu.style.top = Math.min(window.innerHeight - 280, Math.max(10, clientY - 20)) + "px";
  }

  function closeNextTypeMenu() {
    const menu = $("#next-type-menu");
    if (menu) menu.hidden = true;
    state.nextSourceId = null;
    state.nextPort = null;
    state.nextPosition = null;
  }

  function chooseNextType(type) {
    const source = getNode(state.nextSourceId);
    if (!source) {
      closeNextTypeMenu();
      return;
    }
    const x = state.nextPosition ? state.nextPosition.x : source.x + NODE_W + 140;
    const y = state.nextPosition ? state.nextPosition.y : source.y;
    const port = state.nextPort || "out";
    closeNextTypeMenu();
    const created = createNodeAt(type, x, y, source.chapter);
    if (!created) return;
    state.activeChapter = created.chapter;
    connectNodes(source.id, created.id, port);
    state.selectedNode = created.id;
    renderAll();
    centerNode(created.id, true);
    toast("已新建" + (TYPE_LABEL[type] || "节点") + "并连接");
  }

  function mountWalletSettings(container, reportStatus) {
    const { names, line, paint } = window.FMVWallet;
    const wallet = P.meta.settings.wallet || {};
    const lines = Object.fromEntries(Object.keys(names).map((key) => [key, line(wallet, key)]));
    const number = (key, label, value, min, max) =>
      '<label class="field">' + label + '<input class="input" name="' + key + '" type="number" required min="' +
      min + '" max="' + max + '" value="' + esc(value) + '"></label>';
    const color = (key, label, value) =>
      '<label class="field">' + label + '<input name="' + key + '" type="color" value="' + esc(value) + '"></label>';
    container.innerHTML = '<form id="wallet-settings" class="wallet-editor"><div class="layout-preview-column">' +
      '<div class="wallet-preview" aria-label="竖屏金额预览">' +
      Object.entries(names).map(([key, item]) =>
        '<button type="button" class="wallet-preview-badge wallet-' + key + '" data-wallet-line="' + key +
        '" aria-label="' + item.label + '">' + item.example + "</button>").join("") +
      '</div></div><div class="layout-editor-controls"><p class="setting-hint">选择一行，拖动或用方向键调整位置。</p>' +
      '<label class="field">金额行<select class="select" name="line">' +
      Object.entries(names).map(([key, item]) => '<option value="' + key + '">' + item.label + '</option>').join("") +
      '</select></label><div class="field-row"><label class="field">字体<select class="select" name="font">' +
      '<option value="sans">无衬线</option><option value="mono">等宽</option><option value="serif">衬线</option></select></label>' +
      number("fontSize", "字号", 18, 12, 42) + color("text", "文字颜色", "#ffffff") +
      number("initial", "初始金额", wallet.initial ?? 0, -999999999, 999999999) +
      number("radius", "余额框圆角", wallet.radius ?? 8, 0, 40) +
      number("fadeIn", "淡入（毫秒）", wallet.fadeIn ?? 180, 0, 5000) +
      number("hold", "停留（毫秒）", wallet.hold ?? 1200, 0, 10000) +
      number("fadeOut", "淡出（毫秒）", wallet.fadeOut ?? 250, 0, 5000) +
      color("background", "余额框底色", wallet.background || "#252526") +
      color("border", "余额框边框", wallet.border || "#606060") +
      '</div><div class="layout-editor-actions"><button class="build-btn" type="submit" form="wallet-settings">保存金额设置</button></div></div></form>';
    const form = $("#wallet-settings", container);
    const screen = $(".wallet-preview", form);
    const badges = $$("[data-wallet-line]", screen);
    const common = () => ({
      initial: Number(form.elements.initial.value),
      radius: Number(form.elements.radius.value),
      fadeIn: Number(form.elements.fadeIn.value),
      hold: Number(form.elements.hold.value),
      fadeOut: Number(form.elements.fadeOut.value),
      background: form.elements.background.value,
      border: form.elements.border.value,
    });
    const render = () => {
      const config = { ...common(), lines };
      for (const badge of badges) {
        const key = badge.dataset.walletLine;
        paint(badge, config, key, screen.clientWidth / 390);
        badge.setAttribute("aria-pressed", String(key === form.elements.line.value));
      }
    };
    const choose = (key) => {
      form.elements.line.value = key;
      form.elements.font.value = lines[key].font;
      form.elements.fontSize.value = lines[key].fontSize;
      form.elements.text.value = lines[key].text;
      render();
    };
    const move = (key, x, y) => {
      const clamp = (value) => Math.max(0, Math.min(100, Math.round(value * 10) / 10));
      lines[key].x = clamp(x);
      lines[key].y = clamp(y);
      render();
    };

    let dragOffset;
    for (const badge of badges) {
      const key = badge.dataset.walletLine;
      badge.addEventListener("pointerdown", (event) => {
        choose(key);
        const box = badge.getBoundingClientRect();
        dragOffset = { x: event.clientX - box.left, y: event.clientY - box.top };
        badge.setPointerCapture(event.pointerId);
      });
      badge.addEventListener("pointermove", (event) => {
        if (!badge.hasPointerCapture(event.pointerId)) return;
        const box = screen.getBoundingClientRect();
        move(key,
          100 * (event.clientX - box.left - dragOffset.x) / Math.max(1, box.width - badge.offsetWidth),
          100 * (event.clientY - box.top - dragOffset.y) / Math.max(1, box.height - badge.offsetHeight));
      });
      badge.addEventListener("keydown", (event) => {
        const direction = { ArrowLeft: [-1,0], ArrowRight: [1,0], ArrowUp: [0,-1], ArrowDown: [0,1] }[event.key];
        if (!direction) return;
        event.preventDefault();
        event.stopPropagation();
        choose(key);
        move(key, lines[key].x + direction[0], lines[key].y + direction[1]);
      });
    }
    form.elements.line.addEventListener("change", () => choose(form.elements.line.value));
    form.addEventListener("input", (event) => {
      const { name, value } = event.target;
      const selected = lines[form.elements.line.value];
      if (name === "font" || name === "text") selected[name] = value;
      if (name === "fontSize" && event.target.validity.valid) selected.fontSize = Number(value);
      render();
    });
    const observer = new ResizeObserver(render);
    observer.observe(screen);
    container.closest("dialog").addEventListener("close", () => observer.disconnect(), { once: true });
    choose("balance");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!await saveProjectSetting("wallet", { ...common(), lines: structuredClone(lines) })) {
        reportStatus("保存未完成，浏览器未能写入本地工程。");
        return;
      }
      activity.record("info", "更新金额样式");
      reportStatus("已保存金额设置。");
    });
  }

  function openProjectSettings() {
    const startOptions =
      '<option value="">（未设置）</option>' +
      P.nodes
        .map((n) => '<option value="' + n.id + '"' + (n.id === P.meta.settings.entry ? " selected" : "") + ">" + esc((n.code || n.id) + (n.title ? " · " + n.title : "") + " · " + n.id) + "</option>")
        .join("");

    const fieldRows = (P.fields || [])
      .map((field, index) =>
        '<div class="setting-list-row">' +
        '<span class="setting-index">' + String(index + 1).padStart(2, "0") + "</span>" +
        '<span class="setting-field-label">' + esc(field.label || field.id) + "</span>" +
        '<span class="setting-count">' + esc(field.type || "text") + " · " + esc(field.id) + "</span>" +
        '<button class="icon-btn danger" data-delete-field="' + esc(field.id) + '" title="删除字段">×</button>' +
        "</div>"
      )
      .join("");

    const endingRows = P.endings
      .map((ending, i) => {        const used = P.nodes.filter((n) => n.ending === ending.id).length;
        return (
          '<div class="setting-list-block">' +
          '<div class="setting-list-row">' +
          '<span class="setting-index">' + String(i + 1).padStart(2, "0") + "</span>" +
          '<input class="input" data-ending-id="' + esc(ending.id) + '" data-ending-field="title" value="' + esc(ending.title) + '">' +
          '<select class="select" data-ending-id="' + esc(ending.id) + '" data-ending-field="rank">' +
          ["TRUE END", "NORMAL END", "BAD END", "END"].map((rank) =>
            '<option value="' + rank + '"' + (ending.rank === rank ? " selected" : "") + ">" + rank + "</option>"
          ).join("") +
          "</select>" +
          '<button class="icon-btn danger" data-delete-ending="' + esc(ending.id) + '" title="删除结局">×</button>' +
          "</div>" +
          '<input class="input" style="margin-top:7px" data-ending-id="' + esc(ending.id) + '" data-ending-field="image" value="' + esc(ending.image || "") + '" placeholder="解锁插画路径 / URL（可空）">' +
          '<textarea class="textarea" data-ending-id="' + esc(ending.id) + '" data-ending-field="desc" placeholder="结局描述">' + esc(ending.desc || "") + "</textarea>" +
          '<div class="setting-hint">被 ' + used + " 个节点使用 · ID " + esc(ending.id) + "</div>" +
          "</div>"
        );
      })
      .join("");

    showModal({
      kicker: "PROJECT",
      title: "项目设置",
      sub: "项目标题、章节、结局都会自动保存到浏览器本地。",
      wide: true,
      body:
        '<div class="settings-block"><div class="section-head"><h3>编辑器外观</h3></div>' +
        '<div class="field"><label for="editor-background">背景颜色</label><input id="editor-background" type="color" value="' +
        editorBackground() + '"></div>' +
        '<label for="editor-font-scale">界面字号</label><input id="editor-font-scale" type="range" min="85" max="150" step="5" value="' +
        editorFontScale() + '"> <output id="editor-font-value" for="editor-font-scale">' + editorFontScale() +
        '%</output> <button class="mini-btn" id="editor-font-default" type="button">恢复默认</button></div>' +
        '<div class="settings-block"><div class="section-head"><h3>基本信息</h3></div>' +
        '<div class="field"><label>项目标题</label><input class="input" data-project-field="title" value="' + esc(P.meta.title) + '"></div>' +
        '<div class="field"><label>副标题</label><input class="input" data-project-field="subtitle" value="' + esc(P.meta.subtitle || "") + '"></div>' +
        '<div class="field"><label>起始节点</label><select class="select" data-project-field="entry">' + startOptions + "</select></div>" +
        "</div>" +
        '<div class="settings-block"><div class="section-head"><h3>条件字段</h3><button class="mini-btn" data-project-act="add-field">＋ 字段</button></div>' +
        '<div class="setting-list">' + (fieldRows || '<div class="empty-hint">还没有条件字段；也可以在 IF / Switch 检查器里直接新建。</div>') + "</div></div>" +
        '<div class="settings-block"><div class="section-head"><h3>结局</h3><button class="mini-btn" data-project-act="add-ending">＋ 结局</button></div>' +
        '<div class="setting-list">' + (endingRows || '<div class="empty-hint">还没有结局</div>') + "</div></div>" +
        '<div class="settings-block"><div class="section-head"><h3>Oracle 数据库</h3></div>' +
        '<div class="settings-actions"><button class="ghost-btn" data-project-act="db-save">保存到数据库</button>' +
        '<button class="ghost-btn" data-project-act="db-load">从数据库加载</button>' +
        '<span class="setting-hint">浏览数据请打开本地 DBeaver，可双击项目目录中的「数据库浏览器.bat」。</span></div>' +
        '<p class="setting-hint">保存会把当前工程写入本地 Oracle 的 23 张 FMV_* 表；视频字节暂以元数据导入。</p></div>' +
        '<div class="settings-block"><div class="section-head"><h3>工程文件</h3></div>' +
        '<div class="settings-actions"><button class="ghost-btn" data-project-act="export">导出工程 .zip</button>' +
        '<button class="ghost-btn" data-project-act="import">导入工程 .zip</button>' +
        '<button class="ghost-btn" data-project-act="demo">导出可玩 Demo</button></div>' +
        '<p class="setting-hint">导出包含 project.json、本地视频和 README；接收者用同一个编辑器「导入工程」即可打开。</p></div>' +
        '<div class="settings-block"><div class="section-head"><h3>项目操作</h3></div>' +
        '<div class="settings-actions"><button class="ghost-btn" data-project-act="blank">新建空白项目</button></div>' +
        '<p class="setting-hint">新建空白会覆盖当前本地工程。</p></div>',
    });
    bindProjectSettings();
    const fontScale = $("#editor-font-scale");
    function updateFontScale() {
      const value = Number(fontScale.value);
      applyEditorFontScale(value);
      $("#editor-font-value").textContent = value + "%";
      try { localStorage.setItem(EDITOR_FONT_SCALE_KEY, String(value)); } catch (_) {}
    }
    fontScale.addEventListener("input", updateFontScale);
    $("#editor-font-default").onclick = () => {
      fontScale.value = "100";
      updateFontScale();
    };
    $("#editor-background").addEventListener("input", (event) => {
      const color = event.target.value;
      applyEditorBackground(color);
      try { localStorage.setItem(EDITOR_BACKGROUND_KEY, color); } catch (_) {}
    });
  }

  function bindProjectSettings() {
    const root = $("#modal-root");
    $$("[data-project-field]", root).forEach((input) => {
      input.addEventListener("input", () => {
        const field = input.dataset.projectField;
        if (field === "title") {
          P.meta.title = input.value;
          $("#project-title").textContent = input.value || "未命名影游项目";
          document.title = (input.value || "未命名影游项目") + " · 影游编辑器";
        } else if (field === "subtitle") {
          P.meta.subtitle = input.value;
        } else if (field === "entry") {
          P.meta.settings.entry = input.value;
        }
        markDirty();
      });
      input.addEventListener("change", () => {
        if (input.dataset.projectField === "entry") {
          P.meta.settings.entry = input.value;
          markDirty();
        }
      });
    });

    $$("[data-chapter-field]", root).forEach((input) => {
      input.addEventListener("input", () => {
        const chapter = P.chapters.find((c) => c.id === input.dataset.chapterId);
        if (chapter) chapter.title = input.value;
        markDirty();
        renderSidebar();
      });
    });

    $$("[data-delete-chapter]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.deleteChapter;
        const used = P.nodes.filter((n) => n.chapter === id).length;
        if (used) {
          toast("这个章节还有 " + used + " 个节点，先把节点移到其他章节");
          return;
        }
        P.chapters = P.chapters.filter((c) => c.id !== id);
        if (state.activeChapter === id) state.activeChapter = P.chapters[0] ? P.chapters[0].id : null;
        markDirty();
        openProjectSettings();
        renderSidebar();
      });
    });

    $$("[data-ending-field]", root).forEach((input) => {
      input.addEventListener("input", () => {
        const ending = P.endings.find((e) => e.id === input.dataset.endingId);
        if (ending) ending[input.dataset.endingField] = input.value;
        markDirty();
      });
    });

    $$("[data-delete-ending]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.deleteEnding;
        const used = P.nodes.filter((n) => n.ending === id).length;
        if (used) {
          toast("有 " + used + " 个结局节点在使用它");
          return;
        }
        P.endings = P.endings.filter((e) => e.id !== id);
        markDirty();
        openProjectSettings();
      });
    });

    $$("[data-delete-field]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        P.fields = (P.fields || []).filter((field) => field.id !== btn.dataset.deleteField);
        markDirty();
        openProjectSettings();
      });
    });

    $$("[data-project-act]", root).forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.projectAct;
        if (act === "add-chapter") {
          const id = nextChapterId();
          P.chapters.push({ id, title: "新章节", order: P.chapters.length + 1 });
          state.activeChapter = id;
          markDirty();
          openProjectSettings();
          renderSidebar();
        } else if (act === "add-field") {
          openFieldModal(true);
        } else if (act === "add-ending") {
          const id = nextEndingId();
          P.endings.push({ id, title: "新结局", rank: "END", desc: "", image: null });
          markDirty();
          openProjectSettings();
        } else if (act === "blank") {
          confirmProjectReplace();
        } else if (act === "export") {
          exportProject();
        } else if (act === "demo") {
          exportDemo();
        } else if (act === "import") {
          const input = $("#project-upload");
          if (input) input.click();
        } else if (act === "db-save") {
          saveToDatabase();
        } else if (act === "db-load") {
          loadFromDatabase();
        }
      });
    });
  }

  function confirmProjectReplace() {
    showModal({
      kicker: "NEW PROJECT",
      title: "新建空白项目？",
      sub: "当前工程会被覆盖；建议先确认已经不需要。",
      narrow: true,
      body:
        '<p class="confirm-body" style="font-size: calc(11px * var(--editor-font-scale, 1));line-height:1.8;color:var(--muted)">' +
        "会清空节点、章节、素材记录和结局，只保留一个空章节。" +
        "</p>",
      footer:
        '<div class="modal-actions"><button class="ghost-btn" data-modal-close>取消</button>' +
        '<button class="build-btn" id="confirm-project" style="flex:0 0 auto">新建空白</button></div>',
    });
    $("#confirm-project").addEventListener("click", () => {
      P = createBlankProject();
      state.selectedNode = (P.nodes[0] && P.nodes[0].id) || null;
      state.selectedAsset = null;
      state.newNodeChapter = null;
      state.view = "story";
      state.inspectorTab = "node";
      state.zoom = 0.72;
      state.pan = { x: 40, y: 100 };
      state.builds = [];
      saveProject();
      closeModal();
      $("#project-title").textContent = P.meta.title;
      document.title = P.meta.title + " · 影游编辑器";
      renderAll();
      activity.record("info", "新建空白工程");
      toast("已新建空白项目");
    });
  }

  function openChapterModal() {
    showModal({
      kicker: "CHAPTER",
      title: "新建章节",
      sub: "章节只改变项目管理方式，不影响现有节点和连线。",
      narrow: true,
      body:
        '<div class="field"><label>章节标题</label><input class="input" id="chapter-name" value="新章节"></div>' +
        '<p class="save-hint">在节点右侧配置栏可更改所属章节。</p>',
      footer:
        '<div class="modal-actions"><button class="ghost-btn" data-modal-close>取消</button>' +
        '<button class="build-btn" id="create-chapter" style="flex:0 0 auto">创建章节</button></div>',
    });
    const input = $("#chapter-name");
    if (input) {
      input.focus();
      input.select();
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") $("#create-chapter").click();
      });
    }
    const btn = $("#create-chapter");
    if (btn) {
      btn.addEventListener("click", () => {
        const titleInput = $("#chapter-name");
        const title = (titleInput && titleInput.value.trim()) || "新章节";
        const id = nextChapterId();
        P.chapters.push({
          id,
          title,
          order: P.chapters.length + 1,
          desc: "",
        });
        state.activeChapter = id;
        markDirty();
        closeModal();
        renderAll();
        toast("已创建章节「" + title + "」");
      });
    }
  }

  function addNode(type) {
    closeNodeMenu();
    const viewport = $("#canvas-viewport");
    const rect = viewport.getBoundingClientRect();
    const x = state.newNodePosition
      ? Math.round(state.newNodePosition.x)
      : Math.round((rect.width / 2 - state.pan.x) / state.zoom - NODE_W / 2);
    const y = state.newNodePosition
      ? Math.round(state.newNodePosition.y)
      : Math.round((rect.height / 2 - state.pan.y) / state.zoom - NODE_H / 2);
    if (type === "affection-event" || type === "journal-event") {
      onPointerUp({ clientX: rect.left, clientY: rect.top });
      const affection = type === "affection-event";
      (P.meta.settings.detachedEvents ||= []).push({
        id: crypto.randomUUID(), type: affection ? "affection" : "journal", xOnCanvas: x, yOnCanvas: y, at: 0,
        ...(affection ? { field: "", delta: 1, x: 68, y: 38, size: 16, side: "top" } : { title: "", detail: "", image: "" }),
      });
      state.newNodePosition = null;
      markDirty();
      renderCanvas();
      return;
    }
    const id = nextNodeId();
    const chapterId = null;
    const finalChapter = state.newNodeChapter || state.activeChapter || "chapter_0";
    const base = {
      id,
      type,
      code: "N" + (P.nodes.length + 1),
      title: "",
      chapter: finalChapter,
      x,
      y,
      clipId: null,
      in: 0,
      out: type === "choice" ? 0 : 8,
      status: "draft",
      next: null,
      nextCondition: null,
      choice: null,
      condition: type === "if" ? { mode: "all", rules: [] } : null,
    };
    if (type === "qte") base.qte = {};
    if (type === "choice") base.choice = { prompt: "选择……", timeout: 0, options: [] };
    if (type === "ending") base.ending = P.endings[0] ? P.endings[0].id : null;
    if (type === "branch_end") base.returnTo = null;
    if (type === "if") {
      base.trueNext = null;
      base.falseNext = null;
    }
    if (type === "switch") {
      base.cases = [{ id: "case_1", label: "Case 1", mode: "all", rules: [], next: null }];
      base.defaultNext = null;
    }
    P.nodes.push(base);
    activity.record("info", "新建节点", base.code || base.id);
    if (!P.meta.settings.entry) P.meta.settings.entry = id;
    state.newNodeChapter = null;
    state.newNodePosition = null;
    state.activeChapter = finalChapter;
    markDirty();
    state.selectedNode = id;
    state.inspectorTab = "node";
    renderAll();
    centerNode(id, true);
    toast("已添加" + (TYPE_LABEL[type] || "节点"));
  }

  function duplicateNode(source) {
    const copy = structuredClone(source);
    copy.id = nextNodeId();
    const codes = new Set(P.nodes.map((node) => node.code));
    let number = P.nodes.length + 1;
    while (codes.has("N" + number)) number += 1;
    copy.code = "N" + number;

    for (const field of ["next", "trueNext", "falseNext", "defaultNext", "returnTo"]) {
      if (Object.hasOwn(copy, field)) copy[field] = null;
    }
    for (const branch of copy.cases || []) branch.next = null;
    if (copy.choice) {
      delete copy.choice.timeoutNext;
      for (const option of copy.choice.options || []) option.target = null;
    }
    if (copy.qte) {
      delete copy.qte.hostSceneId;
      delete copy.qte.timeoutNext;
      if (copy.qte.charge) delete copy.qte.charge.overNext;
      if (copy.qte.paint) {
        delete copy.qte.paint.timeoutNext;
        delete copy.qte.paint.idleNext;
      }
      for (const target of copy.qte.sources || []) target.next = null;
    }
    for (const event of [...(copy.affectionEvents || []), ...(copy.journalEvents || [])]) {
      event.id = crypto.randomUUID();
    }

    const spacing = NODE_W + 32;
    copy.x += spacing;
    const row = P.nodes.filter((node) => node.chapter === copy.chapter && Math.abs(node.y - copy.y) < 160);
    while (row.some((node) => Math.abs(node.x - copy.x) < spacing)) copy.x += spacing;
    P.nodes.push(copy);
    state.selectedNode = copy.id;
    state.activeChapter = copy.chapter;
    state.journalSelection = null;
    state.inspectorTab = "node";
    markDirty();
    renderAll();
    centerNode(copy.id, true);
    activity.record("info", "复制节点", source.code + " → " + copy.code);
    toast("已复制节点 " + copy.code);
  }

  function confirmDeleteNode(node) {
    showModal({
      kicker: "DELETE NODE",
      title: "删除节点？",
      sub: "原型中会同时移除指向它的连接。真实版本还会检查存档兼容。",
      body: '<p style="font-size: calc(11px * var(--editor-font-scale, 1));line-height:1.8;color:var(--muted)">节点：<b style="color:var(--text)">' +
        esc(node.code || node.id) + " · " + esc(node.id) + "</b><br>删除后，引用它的选项和下一节点会变成空值。</p>",
      footer: '<button class="ghost-btn" data-modal-close>取消</button><button class="build-btn" id="confirm-delete" style="flex:0 0 auto">删除</button>',
    });
    $("#confirm-delete").addEventListener("click", () => {
      P.nodes = P.nodes.filter((n) => n.id !== node.id);
      P.nodes.forEach((n) => {
        if (n.next === node.id) n.next = null;
        if (n.trueNext === node.id) n.trueNext = null;
        if (n.qte?.timeoutNext === node.id) delete n.qte.timeoutNext;
        if (n.qte?.charge?.overNext === node.id) delete n.qte.charge.overNext;
        for (const key of ["timeoutNext", "idleNext"]) if (n.qte?.paint?.[key] === node.id) delete n.qte.paint[key];
        if (n.qte?.hostSceneId === node.id) delete n.qte.hostSceneId;
        for (const source of n.qte?.sources || []) if (source.next === node.id) source.next = null;
        if (n.falseNext === node.id) n.falseNext = null;
        if (n.defaultNext === node.id) n.defaultNext = null;
        (n.cases || []).forEach((item) => {
          if (item.next === node.id) item.next = null;
        });
        if (n.choice?.timeoutNext === node.id) n.choice.timeoutNext = "";
        ((n.choice && n.choice.options) || []).forEach((opt) => {
          if (opt.target === node.id) opt.target = null;
        });
      });
      if (P.meta.settings.entry === node.id) {
        P.meta.settings.entry = P.nodes[0] ? P.nodes[0].id : "";
      }
      state.selectedNode = P.nodes[0] ? P.nodes[0].id : null;
      closeModal();
      renderAll();
      activity.record("info", "删除节点", node.code || node.id);
      toast("节点已删除");
    });
  }

  function openClipPicker(node) {
    const videos = P.assets.filter((a) => a.type === "video");
    const showThumbnails = state.clipThumbnails !== false;
    const renderVideo = (asset) =>
      '<button class="asset-card' + (node.clipId === asset.id ? " is-selected" : "") + '" data-pick-clip="' + esc(asset.id) + '"' +
      ' aria-pressed="' + (node.clipId === asset.id) + '">' +
      '<span' + assetThumbnailAttrs(asset, asset.poster) + '>' +
      '<span class="asset-type">VIDEO</span></span>' +
      '<div class="asset-card-body"><div class="asset-name">' + esc(asset.name) + '</div>' +
      '<div class="asset-meta"><span>' + fmt(asset.duration) + ' 秒</span><span>' + esc(asset.resolution || "") + '</span></div></div></button>';
    showModal({
      kicker: "ASSIGN CLIP",
      title: "选择视频素材",
      sub: videos.length ? "从素材库选择，或继续导入本地视频。" : "素材库还没有视频，先导入一个本地视频。",
      wide: true,
      body:
        '<div class="clip-picker' + (showThumbnails ? "" : " is-text-only") + '" data-clip-picker>' +
        '<div class="clip-picker-actions"><button class="build-btn" data-upload-clip>＋ 导入本地视频</button>' +
        '<label><input type="checkbox" data-clip-thumbnails' + (showThumbnails ? " checked" : "") + '> 显示缩略图</label></div>' +
        (videos.length ? assetFolderTree(videos, new Set(), renderVideo) :
          '<div class="empty-hint">还没有视频素材</div>') + '</div>',
    });
    const picker = $("[data-clip-picker]");
    picker.querySelector("[data-clip-thumbnails]").addEventListener("change", (event) => {
      state.clipThumbnails = event.target.checked;
      picker.classList.toggle("is-text-only", !state.clipThumbnails);
    });
    $$("[data-upload-clip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeModal();
        const input = $("#video-upload");
        if (input) input.click();
      });
    });
    $$("[data-pick-clip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const asset = getAsset(btn.dataset.pickClip);
        if (!asset || getNode(node.id) !== node) return;
        node.clipId = asset.id;
        node.in = 0;
        node.out = Number(asset.duration) || Number(node.out) || 8;
        markDirty(true);
        closeModal();
        renderAll();
        toast("已绑定视频，默认使用完整时长");
      });
    });
  }

  // ------------------------------------------------------------- assets view

  async function importChoiceSkin(file) {
    if (!file || !file.type.startsWith("image/")) {
      toast("请选择 PNG / WebP / JPEG 图片");
      return;
    }
    const node = getNode(state.choiceSkinNode);
    if (!node || node.type !== "choice") {
      toast("请选择一个选项节点");
      return;
    }
    const data = await imageFileToDataUrl(file, 900, 360);
    if (!data) {
      toast("图片读取失败");
      return;
    }
    const style = choiceStyle(node);
    style.image = data;
    style.imageFit = "stretch";
    state.choiceSkinNode = null;
    markDirty();
    renderInspector();
    toast("按钮底图已更新；透明区域会保留");
  }

  function imageFileToDataUrl(file, maxWidth, maxHeight) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        const scale = Math.min(1, maxWidth / image.width, maxHeight / image.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL("image/png"));
      };
      image.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      image.src = url;
    });
  }

  let folderRefreshing = false;
  let boundVideoFolder;
  let folderScanTimer;

  function watchVideoFolder(directory) {
    boundVideoFolder = directory;
    clearTimeout(folderScanTimer);
    const check = async () => {
      if (boundVideoFolder !== directory) return;
      try {
        if (!document.hidden && !folderRefreshing && await directory.queryPermission({ mode: "read" }) === "granted") {
          await scanVideoFolder(directory, true);
        }
      } catch (_) {
        // A busy or disconnected drive is retried on the next scan.
      } finally {
        if (boundVideoFolder === directory) folderScanTimer = setTimeout(check, 2000);
      }
    };
    folderScanTimer = setTimeout(check, 2000);
  }

  async function scanVideoFolder(directory, quiet = false) {
    const entries = [];
    async function scan(folder, relativePath) {
      for await (const [name, item] of folder.entries()) {
        const path = relativePath + "/" + name;
        if (item.kind === "directory") await scan(item, path);
        else {
          const file = await item.getFile();
          if (isVideoFile(file)) entries.push({ file, path });
        }
      }
    }
    await scan(directory, directory.name);
    await refreshVideoFolder(directory.name, entries, quiet);
  }

  async function sameVideoBytes(old, file) {
    if (old?.size !== file.size) return false;
    const chunk = 1024 * 1024;
    for (let start = 0; start < file.size; start += chunk) {
      const [before, after] = await Promise.all([
        old.slice(start, start + chunk).arrayBuffer(), file.slice(start, start + chunk).arrayBuffer(),
      ]);
      const next = new Uint8Array(after);
      if (new Uint8Array(before).some((value, index) => value !== next[index])) return false;
    }
    return true;
  }

  function isVideoFile(file) {
    return file.type?.startsWith("video/") || /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(file.name);
  }

  async function bindVideoFolder(refresh = false) {
    if (folderRefreshing) return;
    if (!window.showDirectoryPicker) {
      $("#video-folder-upload").click();
      return;
    }
    const key = "video-directory:" + P.meta.id;
    try {
      let directory = refresh ? await getMediaBlob(key) : null;
      if (directory?.kind !== "directory") directory = await window.showDirectoryPicker({ mode: "read" });
      else if (await directory.requestPermission({ mode: "read" }) !== "granted") return;
      await putMediaBlob(key, directory);
      watchVideoFolder(directory);
      await scanVideoFolder(directory);
    } catch (error) {
      if (error.name !== "AbortError") toast("读取素材目录失败，请重新选择文件夹");
    }
  }

  function retimeVideoNode(node, previousDuration, duration) {
    const end = Number(node.out) || previousDuration;
    const start = Math.max(0, Math.min(Number(node.in) || 0, Math.max(0, duration - .1)));
    node.in = start;
    node.out = !previousDuration || Math.abs(end - previousDuration) < .05 ? duration :
      Math.max(start + Math.min(.1, duration), Math.min(end, duration));
  }

  function updateVideoAsset(asset, file, meta, path) {
    const previousUrl = asset.file;
    for (const node of P.nodes) {
      if (node.clipId === asset.id) retimeVideoNode(node, Number(asset.duration) || 0, meta.duration);
    }
    Object.assign(asset, { file: meta.url, poster: meta.poster, duration: meta.duration, width: meta.width,
      height: meta.height, fileName: path, local: true, size: file.size, mime: file.type,
      resolution: meta.width + " × " + meta.height });
    delete asset.missing;
    delete asset.sourceMissing;
    if (previousUrl?.startsWith("blob:") && previousUrl !== meta.url) URL.revokeObjectURL(previousUrl);
  }

  function chooseReplacementVideo(node, existing = null) {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "video/*,.mp4,.mov,.webm,.m4v";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || !isVideoFile(file)) { toast("请选择视频文件"); return; }
      const project = P;
      const meta = await readVideoMeta(file);
      if (!meta.width || !meta.duration || project !== P ||
          (node && getNode(node.id) !== node) || (existing && getAsset(existing.id) !== existing)) {
        URL.revokeObjectURL(meta.url);
        toast("未能替换视频，请确认文件可播放");
        return;
      }
      const asset = existing || { id: nextClipId(), type: "video", name: file.name.replace(/\.[^.]+$/, ""),
        status: "draft", tags: ["本地导入"], version: "v001" };
      if (!await putMediaBlob(asset.id, file)) {
        URL.revokeObjectURL(meta.url);
        toast("视频替换未保存，原素材仍可使用");
        return;
      }
      if (project !== P) { URL.revokeObjectURL(meta.url); return; }
      const folderBound = existing && /[\\/]/.test(existing.fileName || "");
      if (!existing) P.assets.unshift(asset);
      updateVideoAsset(asset, file, meta, file.name);
      if (node) {
        const old = getClip(node);
        retimeVideoNode(node, Number(old?.duration) || 0, meta.duration);
        node.clipId = asset.id;
      } else {
        asset.version = "v" + String((Number(String(asset.version || "").replace(/^v/, "")) || 0) + 1).padStart(3, "0");
      }
      markDirty(true);
      renderAll();
      toast(node ? "已替换当前节点的视频" : folderBound ?
        "已替换共享素材；上传文件已解除原目录绑定" : "已替换共享素材及其节点引用");
    };
    input.click();
  }

  async function refreshVideoFolder(root, entries, quiet = false) {
    if (folderRefreshing || !root) return;
    folderRefreshing = true;
    let updated = 0;
    let added = 0;
    let failed = 0;
    let missing = 0;
    let availabilityChanged = false;
    const present = new Set(entries.map(({ path }) => path));
    const names = new Map();
    for (const { file } of entries) names.set(file.name.toLowerCase(), (names.get(file.name.toLowerCase()) || 0) + 1);
    const loose = P.assets.filter((asset) => asset.type === "video" && asset.local && !/[\\/]/.test(asset.fileName || ""));
    const known = new Map(P.assets.filter(({ type, fileName }) =>
      type === "video" && fileName?.startsWith(root + "/")).map((asset) => [asset.fileName, asset]));
    try {
      for (const { file, path } of entries) {
        if (Array.from(path).length > 300) { failed++; continue; }
        let asset = known.get(path);
        if ((!asset || videoReferences(asset.id).length === 0) && names.get(file.name.toLowerCase()) === 1) {
          const matches = [];
          for (const candidate of loose) {
            if (candidate.fileName?.toLowerCase() === file.name.toLowerCase() &&
                await sameVideoBytes(await getMediaBlob(candidate.id), file)) matches.push(candidate);
          }
          if (matches.length === 1 && (!asset || await sameVideoBytes(await getMediaBlob(asset.id), file))) {
            const match = matches[0];
            if (asset) {
              P.assets.splice(P.assets.indexOf(asset), 1);
              if (state.selectedAsset === asset.id) state.selectedAsset = match.id;
            }
            match.fileName = path;
            known.set(path, match);
            asset = match;
            updated++;
          }
        }
        if (!asset) {
          const matches = [];
          for (const [oldPath, candidate] of known) {
            if (!present.has(oldPath) && await sameVideoBytes(await getMediaBlob(candidate.id), file)) matches.push([oldPath, candidate]);
          }
          if (matches.length === 1) {
            const [oldPath, match] = matches[0];
            known.delete(oldPath);
            match.fileName = path;
            match.name = file.name.replace(/\.[^.]+$/, "");
            asset = match;
            updated++;
          }
        }
        const old = asset && await getMediaBlob(asset.id);
        if (old instanceof File && old.size === file.size && old.lastModified === file.lastModified) {
          availabilityChanged ||= Boolean(asset.sourceMissing);
          delete asset.sourceMissing;
          continue;
        }

        const meta = await readVideoMeta(file);
        if (!meta.duration || !meta.width) { URL.revokeObjectURL(meta.url); failed++; continue; }
        const id = asset?.id || nextClipId();
        if (!await putMediaBlob(id, file)) { URL.revokeObjectURL(meta.url); failed++; continue; }
        if (asset) {
          updated++;
        } else {
          asset = { id, type: "video", name: file.name.replace(/\.[^.]+$/, ""), tags: ["本地导入"], status: "draft" };
          P.assets.unshift(asset);
          added++;
        }
        updateVideoAsset(asset, file, meta, path);
      }
      for (const [path, asset] of known) {
        if (present.has(path)) continue;
        availabilityChanged ||= !asset.sourceMissing;
        asset.sourceMissing = true;
        missing++;
      }
      if (updated || added) markDirty(true);
      if (updated || added || availabilityChanged || !quiet) renderAll();
      if (!quiet) toast("目录刷新完成：新增 " + added + "，更新 " + updated + "，源文件缺失 " + missing + "，失败 " + failed);
    } finally {
      folderRefreshing = false;
    }
  }

  async function importVideos(files) {
    const videos = files.filter(
      (file) =>
        (file.type && file.type.indexOf("video/") === 0) ||
        /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(file.name || "")
    );
    if (!videos.length) {
      toast("请选择视频文件");
      return;
    }
    const imported = [];
    for (const file of videos) {
      const meta = await readVideoMeta(file);
      const asset = {
        id: nextClipId(),
        type: "video",
        name: file.name.replace(/\.[^.]+$/, ""),
        file: meta.url,
        poster: meta.poster,
        duration: meta.duration,
        resolution: meta.width ? meta.width + " × " + meta.height : "—",
        width: meta.width,
        height: meta.height,
        fps: null,
        status: "draft",
        version: "v001",
        usedBy: [],
        tags: ["本地导入"],
        note: "本地文件：" + file.name + "（已保存到浏览器本地）",
        local: true,
        fileName: file.webkitRelativePath && Array.from(file.webkitRelativePath).length <= 300 ? file.webkitRelativePath : file.name,
      };
      await putMediaBlob(asset.id, file);
      P.assets.unshift(asset);
      imported.push(asset);
    }
    const first = imported[0];
    if (!first) {
      toast("没有可用的视频");
      return;
    }
    activity.record("info", "导入视频", videos.length + " 个");
    if (state.view === "assets") state.selectedAsset = first.id;
    toast("已导入 " + videos.length + " 个视频到素材库");
    markDirty();
    renderAll();
    return imported;
  }

  function readVideoMeta(file) {
    return new Promise((resolve) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement("video");
      let settled = false;
      const finish = (poster) => {
        if (settled) return;
        settled = true;
        resolve({
          url: url,
          poster: poster || "",
          duration: Number(video.duration) || 0,
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
        });
      };
      video.preload = "metadata";
      video.muted = true;
      video.src = url;
      video.addEventListener("error", () => finish(null), { once: true });
      video.addEventListener("loadedmetadata", () => {
        const duration = Number(video.duration) || 0;
        const seek = Math.min(Math.max(0.1, duration * 0.3), Math.max(0.1, duration - 0.1));
        video.currentTime = seek;
        video.addEventListener("seeked", () => {
          try {
            const canvas = document.createElement("canvas");
            const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight));
            canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
            canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
            canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
            finish(canvas.toDataURL("image/jpeg", 0.7));
          } catch (_) {
            finish(null);
          }
        }, { once: true });
        setTimeout(() => finish(null), 1500);
      }, { once: true });
      setTimeout(() => finish(null), 5000);
    });
  }

  function showMissingMediaModal(missingVideos) {
    showModal({
      kicker: "PACKAGE",
      title: "缺少本地视频，无法打包",
      sub: "以下视频在当前浏览器里没有实际文件，只会得到不能播放的坏包。",
      body: '<div class="setting-list">' + missingVideos.map((name) =>
        '<div class="readonly-row"><span>' + esc(name) + "</span><b>缺少文件</b></div>"
      ).join("") + "</div>" +
        '<p class="setting-hint" style="margin-top:10px">请先通过「导入视频」重新选择这些文件，确认本地 Demo 能播放后再打包。Netlify 只托管静态文件，不会代替本地视频。</p>',
      footer: '<div class="modal-actions"><button class="build-btn" data-modal-close>知道了</button></div>',
    });
  }

  function videoFileExtension(asset) {
    const name = String((asset && (asset.fileName || asset.file)) || "");
    const clean = name.split("?")[0].split("#")[0];
    const ext = (clean.split(".").pop() || "").toLowerCase();
    if (["mp4", "webm", "mov", "m4v", "ogv", "ogg"].includes(ext)) return ext;
    const mime = String((asset && asset.mime) || "").toLowerCase();
    if (mime.includes("webm")) return "webm";
    if (mime.includes("quicktime")) return "mov";
    if (mime.includes("ogg")) return "ogv";
    return "mp4";
  }

  async function exportDemo(mode) {
    const netlify = mode === "netlify";
    if (!window.FMVZip || !window.FMVDemoBuild) {
      toast("Demo 构建组件没有加载");
      return;
    }
    const release = window.FMVDemoBuild.releaseProject(P);
    if (!release.meta.settings.entry) {
      toast("先在正式章节添加至少一个场景，再导出 Demo");
      return;
    }
    clearTimeout(state.dirtyTimer);
    saveProject();
    toast("正在构建可玩 Demo…");
    try {
      const base = new URL("../", document.baseURI);
      const shellFiles = [
        "index.html",
        "css/activity-log.css",
        "js/activity-log.js",
        "js/button-layout.js",
        "js/wallet-ui.js",
        "css/style.css",
        "css/game-frame.css",
        "css/jh-menu/start.png",
        "css/jh-menu/start-down.png",
        "css/jh-menu/continue.png",
        "css/jh-menu/continue-down.png",
        "css/jh-charge/track.webp",
        "css/jh-charge/charge-red.webp",
        "css/jh-charge/round.webp",
        "css/jh-charge/round-active.webp",
        "js/app.js",
        "js/audio.js",
        "js/engine.js",
        "js/demo-build.js",
        "js/gameplay-charge.js",
        "js/local-project.js",
        "js/logic.js",
        "js/storage.js",
      ];
      const files = [];
      for (const name of shellFiles) {
        const res = await fetch(new URL(name, base));
        if (!res.ok) throw new Error("找不到 Demo 文件：" + name);
        files.push({ name, data: new Uint8Array(await res.arrayBuffer()) });
      }

      let mediaCount = 0;
      let totalMediaBytes = 0;
      const oversizedVideos = [];
      const missingVideos = [];
      for (const asset of release.assets) {
        if (asset.type !== "video") continue;
        let blob = null;
        if (asset.file?.startsWith("blob:")) {
          try { blob = await fetch(asset.file).then((r) => r.blob()); } catch (_) {}
        }
        if (!blob) blob = await getMediaBlob(asset.id);
        if (!blob && asset.file && !asset.file.startsWith("blob:")) {
          try {
            const res = await fetch(new URL(asset.file, document.baseURI));
            if (res.ok) blob = await res.blob();
          } catch (_) {}
        }
        if (!blob) {
          missingVideos.push(asset.code || asset.name || asset.id);
          continue;
        }
        const ext = videoFileExtension(asset);
        const data = new Uint8Array(await blob.arrayBuffer());
        const digest = netlify && window.crypto?.subtle
          ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)).slice(0, 16),
            (byte) => byte.toString(16).padStart(2, "0")).join("") : "";
        asset.releaseVideoPath = digest ? "assets/videos-versioned/" + digest + "." + ext
          : "assets/videos/" + asset.id + "." + ext;
        if (!files.some((file) => file.name === asset.releaseVideoPath)) {
          files.push({ name: asset.releaseVideoPath, data });
          mediaCount++;
          totalMediaBytes += data.byteLength;
          if (data.byteLength > 10_000_000) oversizedVideos.push(asset.name || asset.id);
        }
      }
      if (missingVideos.length) {
        showMissingMediaModal(missingVideos);
        return;
      }

      const story = window.FMVDemoBuild.buildStory(release);
      const indexHtml = window.FMVDemoBuild.customizeHtml(
        new TextDecoder().decode(files.find((file) => file.name === "index.html").data),
        story
      );
      files.find((file) => file.name === "index.html").data = new TextEncoder().encode(indexHtml);
      files.push({ name: "data/story.js", data: window.FMVDemoBuild.storyScript(story) });

      files.push({
        name: "_headers",
        data:
          "/assets/videos-versioned/*\n  Cache-Control: public, max-age=31536000, immutable\n" +
          "/assets/videos/*\n  Cache-Control: public, max-age=0, must-revalidate\n" +
          "/data/*\n  Cache-Control: public, max-age=0, must-revalidate\n" +
          "/index.html\n  Cache-Control: public, max-age=0, must-revalidate\n",
      });

      files.push({
        name: "README.txt",
        data:
          "影游编辑器生成的 Netlify 静态站压缩包\n\n" +
          "上传方式：打开 https://app.netlify.com/drop，把本 zip 直接拖入页面。\n" +
          "Netlify 会自动解压 index.html、css、js、data、assets。\n" +
          "只打包实际被节点引用的视频；未引用视频不会进入 zip。\n" +
          "视频建议 H.264 / AAC，720p，2–4 Mbps；4K 或高码率会明显拖慢首播。\n" +
          "带内容版本号的视频使用长期缓存。\n" +
          (oversizedVideos.length ? "超过 10 MB 的视频：" + oversizedVideos.join("、") + "\n" : "") +
          "不要只上传 index.html，也不要双击本地 index.html。\n\n" +
          "项目：" + (P.meta.title || "未命名") + "\n" +
          "视频：" + mediaCount + "\n",
      });

      const zip = window.FMVZip.create(files);
      const safeTitle = (P.meta.title || "fmv-demo").replace(/[\\/:*?"<>|]/g, "_");
      downloadBlob(zip, safeTitle + (netlify ? "-netlify.zip" : "-demo.zip"));
      const mb = (zip.size / 1024 / 1024).toFixed(1);
      const mediaMb = (totalMediaBytes / 1024 / 1024).toFixed(1);
      activity.record("info", netlify ? "导出 Netlify 包" : "导出试玩包", "视频 " + mediaCount + " 个");
      toast((netlify ? "Netlify 压缩包已生成：" : "Demo 已导出：") + mb + " MB · 视频 " + mediaMb + " MB" +
        (netlify && oversizedVideos.length ? "，" + oversizedVideos.length + " 个视频超过 10 MB" : ""));
    } catch (err) {
      toast("Demo 构建失败：" + (err.message || "需要与 Demo 同站部署"));
    }
  }

  async function exportProject() {
    if (!window.FMVZip) {
      toast("导出组件没有加载");
      return;
    }
    clearTimeout(state.dirtyTimer);
    saveProject();
    const project = serializeProject();
    const files = [
      {
        name: "project.json",
        data: JSON.stringify(
          Object.assign({}, project, {
            format: "fmv-editor-project",
            formatVersion: 1,
            exportedAt: new Date().toISOString(),
          }),
          null,
          2
        ),
      },
    ];

    for (const asset of P.assets || []) {
      if (!asset.file && !asset.local) continue;
      let blob = null;
      if (asset.file && asset.file.indexOf("blob:") === 0) {
        try {
          blob = await fetch(asset.file).then((r) => r.blob());
        } catch (_) {}
      }
      if (!blob) blob = await getMediaBlob(asset.id);
      if (!blob && asset.file && asset.file.indexOf("blob:") !== 0) {
        try {
          const res = await fetch(asset.file);
          if (res.ok) blob = await res.blob();
        } catch (_) {}
      }
      if (!blob) continue;
      const name = asset.fileName || asset.file || asset.name + ".mp4";
      const ext = (name.split(".").pop() || "mp4").toLowerCase();
      files.push({
        name: "media/" + asset.id + "." + ext,
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    }

    files.push({
      name: "README.txt",
      data:
        "影游编辑器工程包\n\n" +
        "1. 打开编辑器（例如 /demo/editor/）\n" +
        "2. 点顶部项目名或齿轮 → 项目设置 → 导入工程 .zip\n" +
        "3. 选择本文件即可恢复项目；本地视频在 media/ 目录里\n\n" +
        "导出时间：" + new Date().toLocaleString("zh-CN") + "\n",
    });

    const zip = window.FMVZip.create(files);
    const safeTitle = (P.meta.title || "project").replace(/[\\/:*?"<>|]/g, "_");
    downloadBlob(zip, safeTitle + ".fmvproj.zip");
    activity.record("info", "导出工程包");
    toast("工程已导出（" + files.length + " 个文件）");
  }

  function downloadBlob(blob, filename) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function importProjectFile(file) {
    let files;
    try {
      files = window.FMVZip.parse(new Uint8Array(await file.arrayBuffer()));
    } catch (err) {
      toast("导入失败：" + (err.message || "不是有效的工程包"));
      return;
    }
    const projectBytes = files["project.json"];
    if (!projectBytes) {
      toast("工程包里没有 project.json");
      return;
    }
    let data;
    try {
      data = JSON.parse(new TextDecoder().decode(projectBytes));
    } catch (_) {
      toast("project.json 解析失败");
      return;
    }
    if (!data || !data.meta || !Array.isArray(data.nodes)) {
      toast("不是影游编辑器工程");
      return;
    }

    const pendingMedia = [];
    for (const asset of data.assets || []) {
      const prefix = "media/" + asset.id + ".";
      const key = Object.keys(files).find((name) => name.indexOf(prefix) === 0);
      if (key) {
        asset.local = true;
        asset.fileName ||= key.split("/").pop();
        delete asset.file;
        pendingMedia.push({ asset, bytes: files[key] });
      } else if (asset.local) {
        asset.missing = true;
      }
    }

    showModal({
      kicker: "IMPORT PROJECT",
      title: "导入工程？",
      sub: "当前本地工程会被覆盖，导入后可继续编辑。",
      narrow: true,
      body:
        '<div class="build-summary">' +
        '<div><span>项目</span><b>' + esc(data.meta.title || "未命名") + "</b></div>" +
        "<div><span>节点</span><b>" + (data.nodes.length || 0) + "</b></div>" +
        "<div><span>章节</span><b>" + ((data.chapters || []).length || 0) + "</b></div>" +
        "<div><span>本地视频</span><b>" + pendingMedia.length + "</b></div></div>" +
        '<p class="setting-hint">如果工程引用外部媒体路径，迁移时也需要复制这些文件。</p>',
      footer:
        '<div class="modal-actions"><button class="ghost-btn" data-modal-close>取消</button>' +
        '<button class="build-btn" id="confirm-import" style="flex:0 0 auto">导入并覆盖</button></div>',
    });

    $("#confirm-import").addEventListener("click", async () => {
      for (const item of pendingMedia) {
        const blob = new Blob([item.bytes], { type: item.asset.mime || "video/mp4" });
        await putMediaBlob(item.asset.id, blob);
        item.asset.local = true;
        delete item.asset.file;
        delete item.asset.missing;
      }
      P = data;
      activity.record("info", "导入工程包", data.meta.title);
      P.meta.settings = P.meta.settings || {};
      P.chapters = P.chapters || [];
      P.endings = P.endings || [];
      P.variables = P.variables || [];
      P.assets = P.assets || [];
      P.nodes = P.nodes || [];
      if (!await saveProject()) return;
      closeModal();
      location.reload();
    });
  }

  function assetFolderTree(assets, closed, renderAsset = assetCard) {
    const tree = new Map();
    for (const asset of assets) {
      const path = String(asset.fileName || "").split(/[\\/]/).slice(0, -1).filter(Boolean);
      let level = tree;
      let folder;
      for (const name of path.length ? path : ["未分组"]) {
        if (!level.has(name)) level.set(name, { folders: new Map(), assets: [] });
        folder = level.get(name);
        level = folder.folders;
      }
      folder.assets.push(asset);
    }
    function render(level, path) {
      return [...level].sort(([a], [b]) => a.localeCompare(b, "zh-CN")).map(([name, folder]) => {
        const key = JSON.stringify([...path, name]);
        return '<details class="asset-folder" data-asset-folder="' + esc(key) + '"' + (closed.has(key) ? "" : " open") +
          '><summary>' + esc(name) + '</summary>' +
          (folder.assets.length ? '<div class="asset-grid">' + folder.assets.map((asset) => (asset.sourceMissing ? '<div title="源文件已移除，保留上次导入的视频">' + renderAsset(asset) + '<small>源文件缺失</small></div>' : renderAsset(asset))).join("") + '</div>' : "") +
          render(folder.folders, [...path, name]) + '</details>';
      }).join("");
    }
    return render(tree, []);
  }

  function renderAssets() {
    const root = $("#view-assets");
    const q = state.assetQuery.trim().toLowerCase();
    const closed = new Set([...root.querySelectorAll("details[data-asset-folder]:not([open])")].map((item) => item.dataset.assetFolder));
    const assets = P.assets.filter((a) => {
      if (state.assetType !== "all" && a.type !== state.assetType) return false;
      if (!q) return true;
      return (a.name + " " + a.id + " " + (a.fileName || "") + " " + (a.tags || []).join(" ")).toLowerCase().includes(q);
    });
    const totalSize = P.assets.filter((a) => a.type === "video").length;
    root.innerHTML =
      '<div class="view-head"><div><h1>素材库</h1><p>视频、图片、字体、音频、UI 组件都在这里登记。导入文件夹可保留目录层级。视频保存在当前浏览器。</p></div>' +
      '<div class="head-stat">' + P.assets.length + " 个资产<br>" + totalSize + " 个视频 · 本地路径<br>" +
      '<button class="btn primary" data-action="import-video" style="margin-top:8px">导入视频</button> <button class="btn" data-action="import-video-folder">绑定文件夹</button> <button class="btn" data-action="refresh-video-folder">刷新文件夹</button></div></div>' +
      '<div class="asset-toolbar">' +
      [["all", "全部"], ["video", "视频"], ["image", "图片"], ["font", "字体"], ["audio", "音频"], ["ui", "UI"]]
        .map(([id, label]) => '<button class="filter-chip' + (state.assetType === id ? " is-active" : "") +
          '" data-asset-type="' + id + '">' + label + "</button>").join("") +
      '<input class="asset-search" id="asset-search" placeholder="搜索素材 / 标签" value="' + esc(state.assetQuery) + '">' +
      "</div>" +
      (assets.length ? assetFolderTree(assets, closed) : '<div class="asset-empty">没有符合条件的素材</div>');

    $$("#view-assets [data-asset]").forEach((card) => {
      card.addEventListener("click", () => {
        state.selectedAsset = card.dataset.asset;
        renderAssets();
        renderInspector();
      });
    });
  }

  function videoReferences(id) {
    const nodes = P.nodes.filter((node) => node.clipId === id || node.qte?.paint?.backgroundId === id);
    if (P.meta.settings.buttonLayout?.$menu?.backgroundId === id) nodes.push({ title: "主菜单背景" });
    return nodes;
  }

  function confirmDeleteVideo(asset) {
    showModal({
      title: "删除视频？",
      sub: "从素材库和 Oracle 移除此视频。原始文件会保留。",
      narrow: true,
      body: '<p class="confirm-body">' + esc(asset.name) + '</p>',
      footer: '<button class="ghost-btn" data-modal-close>取消</button>' +
        '<button class="build-btn" id="confirm-delete-video">删除</button>',
    });
    const button = $("#confirm-delete-video");
    button.addEventListener("click", async () => {
      if (videoReferences(asset.id).length) {
        toast("视频已被节点引用，无法删除");
        return;
      }
      if (state.dbSaving || state.assetDeleting) {
        toast("正在同步工程，请稍后再试");
        return;
      }

      const project = P;
      state.assetDeleting = true;
      button.disabled = true;
      try {
        const params = new URLSearchParams({ projectId: project.meta.id, assetId: asset.id });
        const response = await fetch("/api/project/video?" + params, { method: "DELETE" });
        if (response.status === 409) {
          activity.record("warn", "Oracle 拒绝删除被引用的视频", asset.id);
          toast("数据库中有节点引用该视频，无法删除");
          return;
        }
        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          const code = oracleErrorCode(data.error);
          activity.record("error", "删除视频同步失败", asset.id + " · HTTP " + response.status + (code ? " · " + code : ""));
          toast(response.status === 404 ? "删除接口未加载，请重启编辑器服务" : "Oracle 同步失败" + (code ? "（" + code + "）" : "") + "，视频未移除");
          return;
        }
        if (P !== project) return;
        let mediaRemoved = true;
        if (asset.local) {
          try { await deleteMediaBlob(asset.id); } catch (_) { mediaRemoved = false; }
        }
        project.assets = project.assets.filter((item) => item.id !== asset.id);
        if (asset.file && asset.file.startsWith("blob:")) URL.revokeObjectURL(asset.file);
        if (state.selectedAsset === asset.id) state.selectedAsset = null;
        if (await saveProject() && !state.dbDirty) setSaveStatus("已同步到 Oracle", false);
        closeModal();
        renderAll();
        activity.record(mediaRemoved ? "info" : "warn", "删除视频已同步到 Oracle", asset.id);
        toast(mediaRemoved ? "视频已删除并同步到 Oracle" : "视频已从工程移除，本地缓存未清除");
      } catch (_) {
        activity.record("error", "删除视频请求失败", asset.id);
        toast("Oracle 同步失败，视频未从素材库移除");
      } finally {
        state.assetDeleting = false;
        button.disabled = false;
        if (state.dbDirty) scheduleDbSave(0);
      }
    });
  }

  function assetCard(asset) {
    const isVideo = asset.type === "video";
    const referenceCount = isVideo ? videoReferences(asset.id).length : (asset.usedBy || []).length;
    const selected = state.selectedAsset === asset.id;
    const clip = asset.type === "video" || asset.type === "image";
    let thumb = "";
    let extra = "";
    if (clip) {
      thumb = asset.poster || asset.file || "";
    } else if (asset.type === "font") {
      const family = asset.family || "serif";
      extra = '<span class="font-specimen" style="font-family:\'' + esc(family) + "',serif\">Aa 港</span>";
    } else if (asset.type === "audio") {
      extra = '<span class="audio-wave">' + Array.from({ length: 18 }, (_, i) =>
        '<i style="height:' + (5 + ((i * 37 + 11) % 24)) + 'px"></i>').join("") + "</span>";
    } else {
      extra = '<span class="ui-swatch">' + esc(asset.states ? "六态" : "UI") + "</span>";
    }
    return (
      '<div class="asset-tile' + (isVideo ? " has-video-delete" : "") + '">' +
      '<button class="asset-card type-' + esc(asset.type) + (selected ? " is-selected" : "") + '" data-asset="' + esc(asset.id) + '">' +
      '<span' + assetThumbnailAttrs(asset, thumb) + ">" +
      '<span class="asset-type">' + (ASSET_LABEL[asset.type] || asset.type).toUpperCase() + "</span>" +
      '<span class="asset-status status-dot ' + esc(asset.status) + '"></span>' +
      (asset.duration ? '<span class="asset-duration">' + fmt(asset.duration) + "s</span>" : "") +
      extra + "</span>" +
      '<span class="asset-card-body"><span class="asset-name">' + esc(asset.name) + "</span>" +
      '<span class="asset-meta"><span>' + esc(asset.id) + "</span><span>" + esc(asset.version || "") + "</span></span>" +
      '<span class="asset-use">' + (referenceCount ? "被 " + referenceCount + " 处引用" : "未被引用") + "</span></span>" +
      "</button>" + (isVideo
        ? '<button type="button" class="asset-delete" data-delete-video="' + esc(asset.id) + '"' +
          (referenceCount ? ' disabled title="视频已被节点引用，无法删除" aria-label="视频已被节点引用，无法删除"' : ' title="删除视频" aria-label="删除视频"') +
          '><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">' +
          '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/></svg></button>'
        : "") + "</div>"
    );
  }

  function renderAssetInspector(insp, asset) {
    const preview = asset.type === "video" && asset.file
      ? '<video src="' + esc(asset.file) + '" poster="' + esc(asset.poster || "") + '" muted autoplay loop playsinline></video>'
      : asset.type === "image" && asset.file
      ? '<img src="' + esc(asset.file) + '" alt="' + esc(asset.name) + '">'
      : asset.type === "font"
      ? '<div class="preview-fallback" style="font-family:\'' + esc(asset.family || "serif") + "',serif;font-size: calc(38px * var(--editor-font-scale, 1));color:var(--text)\">Aa 港风</div>"
      : asset.type === "audio"
      ? '<div class="preview-fallback"><span class="audio-wave">' + Array.from({ length: 28 }, (_, i) =>
          '<i style="height:' + (8 + ((i * 53 + 17) % 42)) + 'px"></i>').join("") + "</span></div>"
      : '<div class="preview-fallback"><span class="ui-swatch" style="width:120px;height:44px">选项皮肤</span></div>';

    const meta = [
      ["类型", ASSET_LABEL[asset.type] || asset.type],
      ["状态", statusLabel(asset.status)],
      ["版本", asset.version || "—"],
      ["时长", asset.duration ? fmt(asset.duration) + "s" : "—"],
      ["尺寸", asset.resolution || (asset.width ? asset.width + " × " + asset.height : "—")],
      ["引用", (asset.usedBy || []).length + " 处"],
    ];

    insp.innerHTML =
      '<div class="insp-head"><div class="insp-head-left"><span class="type-pill">' + (ASSET_LABEL[asset.type] || asset.type).toUpperCase() +
      "</span><code>" + esc(asset.id) + "</code></div></div>" +
      '<div class="insp-scroll">' +
      '<div class="asset-preview">' + preview + "</div>" +
      '<div class="asset-title-line"><h2>' + esc(asset.name) + "</h2><span class=\"tag " + (asset.status === "todo" ? "" : "gold") + "\">" +
      statusLabel(asset.status) + "</span></div>" +
      '<div class="meta-grid">' +
      meta.map(([k, v]) => '<div class="meta-item"><span>' + k + "</span><b>" + esc(v) + "</b></div>").join("") +
      "</div>" +
      '<div class="section"><div class="section-head"><h3>版本</h3><button class="mini-btn" data-act="replace-version">替换</button></div>' +
      '<div class="version-row"><span>当前版本</span><b>' + esc(asset.version || "—") + "</b></div>" +
      '<div class="version-row"><span>源文件</span><b>' + (asset.file ? "本地路径" : "未绑定") + "</b></div>" +
      '<div class="version-row"><span>授权 / 来源</span><b>' + esc(asset.license || (asset.type === "font" ? "待确认" : "自制")) + "</b></div>" +
      "</div>" +
      '<div class="section"><div class="section-head"><h3>使用位置</h3></div>' +
      ((asset.usedBy || []).length
        ? asset.usedBy.map((id) => {
            const node = getNode(id);
            return '<div class="usage-row"><button data-locate-node="' + esc(id) + '">' + esc(node ? (node.code || node.id) + " · " + id : id) + "</button><span class=\"tag\">节点</span></div>";
          }).join("")
        : '<div class="empty-hint">还没有节点引用</div>') +
      "</div>" +
      '<div class="section"><div class="section-head"><h3>标签</h3></div><div class="tag-list">' +
      (asset.tags || []).map((t) => '<span class="tag">' + esc(t) + "</span>").join("") + "</div></div>" +
      (asset.note ? '<div class="section"><div class="section-head"><h3>备注</h3></div><p style="font-size: calc(9px * var(--editor-font-scale, 1));line-height:1.8;color:var(--muted);margin:0">' + esc(asset.note) + "</p></div>" : "") +
      '<div class="section"><div class="section-head"><h3>操作</h3></div><div style="display:flex;gap:6px;flex-wrap:wrap">' +
      '<button class="ghost-btn" data-act="locate-asset">在剧情中定位</button>' +
      '<button class="ghost-btn" data-act="replace-version">上传新版本</button></div></div>' +
      "</div>";

    $$("[data-locate-node]", insp).forEach((btn) => {
      btn.addEventListener("click", () => {
        switchView("story");
        selectNode(btn.dataset.locateNode, true);
      });
    });
  }

  // ------------------------------------------------------------- style

  function renderStyle() {
    const root = $("#view-style");
    const theme = getTheme(state.themeId);
    const poster = (getClip(selectedNode()) || {}).poster || "";
    const states = ["normal", "hover", "pressed", "disabled", "locked", "timed"];
    const stateClass = "is-" + state.choiceState;
    root.innerHTML =
      '<div class="view-head"><div><h1>样式与界面</h1><p>选项皮肤、字体、颜色 token 统一管理；真实版本导出 CSS 变量给播放器。</p></div>' +
      '<div class="head-stat">' + esc(theme.name) + "<br>6 种选项状态</div></div>" +
      '<div class="style-wrap">' +
      '<div class="style-stage"><div class="style-frame" id="style-frame" style="background-image:url(&quot;' + esc(poster) + '&quot;);' +
      '--theme-accent:' + esc(theme.accent) + ";--theme-panel:" + esc(theme.panel) + ";--theme-text:" + esc(theme.text) +
      ";--theme-choice-bg:" + esc(theme.choiceBg) + ";--theme-choice-border:" + esc(theme.choiceBorder) +
      ";--theme-hover:" + esc(theme.hoverBg) + ";--theme-locked:" + esc(theme.locked) + '">' +
      '<div class="style-vignette"></div>' +
      '<div class="style-subtitle"><small>角色</small><span>字幕预览</span></div>' +
      '<div class="style-choice-panel"><div class="style-prompt">请选择一个选项。</div>' +
      '<div class="style-choice ' + (state.choiceState !== "normal" ? stateClass : "") + '">选项 A<span class="mini-arrow">→</span></div>' +
      '<div class="style-choice is-locked" style="opacity:.55">选项 B<span class="mini-arrow">×</span></div>' +
      "</div></div>" +
      '<p class="save-hint" style="margin-top:10px;color:var(--faint);font-size: calc(8px * var(--editor-font-scale, 1));line-height:1.7">选项状态：' +
      state.choiceState + "</p></div>" +
      '<div class="style-side">' +
      '<div class="style-block"><h3>选项状态</h3><div class="state-grid">' +
      states.map((s) => '<button class="state-btn' + (state.choiceState === s ? " is-active" : "") + '" data-choice-state="' + s + '">' +
        ({ normal: "默认", hover: "悬停", pressed: "按下", disabled: "禁用", locked: "锁定", timed: "限时" }[s]) + "</button>").join("") +
      "</div></div>" +
      '<div class="style-block"><h3>主题</h3>' +
      P.themes.map((t) => '<button class="theme-card' + (t.id === state.themeId ? " is-active" : "") + '" data-theme="' + esc(t.id) + '">' +
        '<span class="theme-swatch" style="background:' + esc(t.accent) + '"></span><span class="theme-info"><b>' + esc(t.name) +
        "</b><span>" + esc(t.desc) + "</span></span></button>").join("") +
      "</div>" +
      '<div class="style-block"><h3>字体</h3>' +
      '<div class="font-sample"><b>' + esc(P.meta.title) + '</b><span>' + esc(theme.fontTitle) + " · 400</span><p>正文预览</p></div>" +
      '<div class="font-sample"><b style="font-family:var(--ui);font-size: calc(16px * var(--editor-font-scale, 1));letter-spacing:.02em">界面文字预览</b><span>' + esc(theme.fontBody) + " · 400</span><p style=\"font-size:8px\">字幕 / 选项 / 系统提示</p></div>" +
      "</div></div></div>";
  }

  function renderThemeInspector(insp, theme) {
    const fontOptions = P.assets.filter((a) => a.type === "font");
    insp.innerHTML =
      '<div class="insp-head"><div class="insp-head-left"><span class="type-pill">THEME</span><code>' + esc(theme.id) + "</code></div></div>" +
      '<div class="insp-scroll"><h2 class="insp-title">' + esc(theme.name) + "</h2>" +
      '<p class="insp-sub">' + esc(theme.desc) + "</p>" +
      '<div class="section"><div class="section-head"><h3>颜色 Token</h3></div>' +
      colorField("accent", "强调色", theme.accent) +
      colorField("panel", "面板底色", theme.panel) +
      colorField("text", "正文颜色", theme.text) +
      colorField("choiceBg", "选项底色", theme.choiceBg, "#081014") +
      "</div>" +
      '<div class="section"><div class="section-head"><h3>字体</h3></div>' +
      '<div class="field"><label>标题字体</label><select class="select" data-theme-field="fontTitle">' +
      fontOptions.map((f) => '<option value="' + esc(f.family) + '"' + (f.family === theme.fontTitle ? " selected" : "") + ">" + esc(f.name) + "</option>").join("") +
      "</select></div>" +
      '<div class="field"><label>正文字体</label><select class="select" data-theme-field="fontBody">' +
      fontOptions.map((f) => '<option value="' + esc(f.family) + '"' + (f.family === theme.fontBody ? " selected" : "") + ">" + esc(f.name) + "</option>").join("") +
      "</select></div></div>" +
      '<div class="section"><div class="section-head"><h3>选项皮肤</h3></div>' +
      '<div class="readonly-row"><span>状态数</span><b>6</b></div>' +
      '<div class="readonly-row"><span>九宫格</span><b>已配置</b></div>' +
      '<div class="readonly-row"><span>字体授权</span><b>SIL OFL</b></div>' +
      '<div class="readonly-row"><span>导出</span><b>CSS / JSON</b></div>' +
      '<div style="margin-top:10px"><button class="ghost-btn" data-act="export-style" style="width:100%">导出样式 Token（原型）</button></div>' +
      "</div></div>";
  }

  function colorField(key, label, value, colorValue) {
    return '<div class="field"><label>' + label + "</label>" +
      '<div style="display:flex;gap:6px;align-items:center">' +
      '<input type="color" value="' + esc(colorValue || value) + '" data-theme-field="' + key + '" style="width:30px;height:26px;padding:0;border:1px solid var(--line);background:#080f12">' +
      '<input class="input" data-theme-field="' + key + '" value="' + esc(value) + '"></div></div>';
  }

  function applyThemeVars() {
    const frame = $("#style-frame");
    if (!frame) return;
    const theme = getTheme(state.themeId);
    frame.style.setProperty("--theme-accent", theme.accent);
    frame.style.setProperty("--theme-panel", theme.panel);
    frame.style.setProperty("--theme-text", theme.text);
    frame.style.setProperty("--theme-choice-bg", theme.choiceBg);
    frame.style.setProperty("--theme-choice-border", theme.choiceBorder);
    frame.style.setProperty("--theme-hover", theme.hoverBg);
    frame.style.setProperty("--theme-locked", theme.locked);
  }

  // ------------------------------------------------------------- build

  function renderBuild() {
    const root = $("#view-build");
    const issues = getIssues();
    const errors = issues.filter((i) => i.severity === "error").length;
    const warns = issues.length - errors;
    const clips = P.assets.filter((a) => a.type === "video").length;
    const checks = [
      ["剧情图完整", errors === 0, errors ? errors + " 个错误" : "通过"],
      ["素材引用", clips >= P.nodes.length ? true : false, clips + " 个视频 / " + P.nodes.length + " 个节点"],
      ["时长越界", warns === 0, warns ? warns + " 个提醒" : "通过"],
      ["结局覆盖", true, P.endings.length + " 个结局"],
      ["字体授权", true, "SIL OFL"],
      ["存档兼容", true, "节点 ID 稳定"],
    ];
    root.innerHTML =
      '<div class="view-head"><div><h1>快捷打包</h1><p>生成可直接上传到 Netlify 的静态站压缩包；包含 index.html、css、js、data、assets。</p></div>' +
      '<div class="head-stat">target: Netlify<br>format: zip</div></div>' +
      '<div class="build-grid">' +
      statCard("节点", P.nodes.length, "跨 " + P.chapters.length + " 章") +
      statCard("视频素材", clips, "本地引用") +
      statCard("总时长", Math.round(totalDuration()) + "s", "节点片段合计") +
      statCard("校验", issues.length, errors + " 错误 / " + warns + " 提醒") +
      "</div>" +
      '<div class="build-panel"><div class="build-main"><h2>Web 静态包</h2><p>输出 index.html、css、js、data、assets 与 media/manifest.json；可直接上传到静态托管。</p>' +
      '<div class="check-list">' +
      checks.map(([label, ok, meta]) => '<div class="check-row ' + (ok ? "ok" : "warn") + '"><i>' + (ok ? "✓" : "!") + "</i><span>" +
        label + "</span><em>" + meta + "</em></div>").join("") +
      "</div>" +
      '<div class="build-actions"><button class="build-btn" data-action="package-netlify">生成 Netlify 压缩包</button>' +
      '<button class="ghost-btn" data-action="validate">查看问题</button></div></div>' +
      '<div class="build-side"><h2 style="font-size: calc(14px * var(--editor-font-scale, 1));margin:0 0 8px">打包目标</h2>' +
      '<div class="check-row ok"><i>✓</i><span>Netlify Drop</span><em>zip</em></div>' +
      '<div class="check-row"><i>·</i><span>Cloudflare Pages</span><em>兼容</em></div>' +
      '<div class="check-row"><i>·</i><span>Nginx</span><em>兼容</em></div>' +
      '<div class="side-note" style="margin:14px 0 0">真实构建会锁定 story hash + media manifest hash，避免“素材被换掉但版本没变”。</div></div></div>' +
      '<div class="build-history"><h3>构建历史（原型）</h3><table class="history-table"><thead><tr><th>版本</th><th>时间</th><th>目标</th><th>状态</th><th>hash</th></tr></thead><tbody>' +
      state.builds.map((b) => "<tr><td>" + esc(b.version) + "</td><td>" + esc(b.time) + "</td><td>" + esc(b.target) +
        "</td><td><span class=\"tag " + (b.status === "已发布" ? "gold" : "") + "\">" + esc(b.status) + "</span></td><td>" + esc(b.hash) + "</td></tr>").join("") +
      "</tbody></table></div>";
  }

  function statCard(label, value, sub) {
    return '<div class="stat-card"><span>' + esc(label) + "</span><b>" + esc(value) + "</b><small>" + esc(sub) + "</small></div>";
  }

  function renderBuildInspector(insp) {
    const issues = getIssues();
    insp.innerHTML =
      '<div class="insp-head"><div class="insp-head-left"><span class="type-pill">BUILD</span><code>0.1.0</code></div></div>' +
      '<div class="insp-scroll"><h2 class="insp-title">打包检查</h2><p class="insp-sub">检查通过后可在本地生成 Netlify zip。</p>' +
      '<div class="section"><div class="section-head"><h3>阻断项</h3></div>' +
      (issues.filter((i) => i.severity === "error").length
        ? issues.filter((i) => i.severity === "error").map((i) => '<div class="readonly-row"><span>' + esc(i.title) + "</span><b>" + esc(i.nodeId) + "</b></div>").join("")
        : '<div class="empty-hint">没有 error</div>') +
      "</div>" +
      '<div class="section"><div class="section-head"><h3>输出</h3></div>' +
      '<div class="readonly-row"><span>story.json</span><b>运行时</b></div>' +
      '<div class="readonly-row"><span>media.json</span><b>manifest</b></div>' +
      '<div class="readonly-row"><span>assets/</span><b>相对路径</b></div></div>' +
      '<div class="side-note" style="margin:16px 0 0">导出前建议先处理「仅标注条件」和「素材超出节点时长」，避免上线后分支不可用。</div>' +
      "</div>";
  }

  // ------------------------------------------------------------- modals

  function showModal(opts) {
    const root = $("#modal-root");
    root.innerHTML =
      '<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true">' +
      '<header class="modal-head"><div>' + (opts.kicker === false ? "" : '<p class="modal-kicker">' + esc(opts.kicker || "MODAL") + "</p>") +
      "<h2>" + esc(opts.title || "") + "</h2>" + (opts.sub ? '<p class="modal-sub">' + esc(opts.sub) + "</p>" : "") + "</div>" +
      '<button class="modal-close" data-modal-close aria-label="关闭">×</button></header>' +
      '<div class="modal-body">' + (opts.body || "") + "</div></section></div>";
    const backdrop = root.querySelector(".modal-backdrop");
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) closeModal();
    });
    $$("[data-modal-close]", root).forEach((btn) => btn.addEventListener("click", closeModal));
    if (opts.wide) root.querySelector(".modal").classList.add("wide");
    if (opts.narrow) root.querySelector(".modal").classList.add("narrow");
    if (opts.footer) {
      const body = root.querySelector(".modal-body");
      body.insertAdjacentHTML("beforeend", opts.footer);
      $$("[data-modal-close]", body).forEach((btn) => btn.addEventListener("click", closeModal));
    }
  }

  function closeModal() {
    $("#modal-root").innerHTML = "";
    document.querySelectorAll(".pt-frame-hold").forEach((hold) => hold.remove());
    state.playtest = null;
    state.playtestAdvancing = false;
  }

  function openValidate() {
    const issues = getIssues();
    activity.record(issues.length ? "warn" : "info", "校验工程", issues.length ? issues.length + " 个问题" : "通过");
    showModal({
      kicker: "VALIDATE",
      title: "剧情与素材校验",
      sub: issues.length ? "点击一条问题，直接定位到对应节点。" : "没有发现问题。",
      wide: true,
      body:
        (issues.length
          ? '<div class="issue-list">' + issues.map((issue, i) =>
              '<button class="issue-row" data-issue="' + i + '"><span class="issue-sev ' + issue.severity + '">' +
              (issue.severity === "error" ? "ERROR" : "WARN") + "</span><span class=\"issue-text\"><b>" + esc(issue.title) +
              "</b><span>" + esc(issue.detail) + "</span></span><span class=\"issue-node\">" + esc(issue.nodeId || "—") + "</span></button>"
            ).join("") + "</div>"
          : '<div class="empty-hint">所有检查通过</div>') +
        '<div class="modal-actions"><button class="ghost-btn" data-modal-close>关闭</button>' +
        '<button class="build-btn" style="flex:0 0 auto" data-action="validate-fix">一键修复（原型）</button></div>',
    });
    $$("[data-issue]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const issue = issues[Number(btn.dataset.issue)];
        if (!issue || !issue.nodeId) return;
        closeModal();
        switchView("story");
        selectNode(issue.nodeId, true);
      });
    });
  }

  async function openLocalDemo(startId) {
    activity.record("info", "打开本地 Demo");
    const target = new URL("../?local=1&snapshot=1", document.baseURI);
    if (startId) {
      const node = getNode(startId);
      target.searchParams.set("playtestNode", node?.type === "qte" ? qteHost(node)?.id || startId : startId);
    }
    const player = window.open("", "fmv-local-demo");
    if (!await saveProject()) {
      if (player?.location.href === "about:blank") player.close();
      return;
    }
    if (state.pendingSave || state.dbDirty) scheduleDbSave(0);
    if (player) player.location.href = target.href;
  }

  let chargeDifficultySession;
  function openSingleChargeMaker(selection) {
    const api = window.FMVGameplayCharge;
    const shared = window.FMVDemoBuild;
    const settings = P.meta.settings.gameplayDemo;
    const samples = shared.gameplaySamples(settings);
    const selectedId = selection ?? (settings?.activeSampleId || samples[0]?.id || "");
    const original = samples.find(({ id }) => id === selectedId);
    let sampleId = original?.id || crypto.randomUUID();
    let sampleName = original?.name || "新蓄力样例";
    const config = original ? structuredClone(original.config) : api.fresh();
    let saved = JSON.stringify(config);
    let pendingSwitch = null;
    let saving = false;
    let itemIndex = 0;
    let preset = api.presetOf(config);
    let stageIndex = 0;
    let stage = api.stageOf(config);
    const bind = { meter: config.objects[config.challenge.items[0].meterId],
      button: config.objects[config.challenge.items[0].buttonId] };
    const field = (name, label, min, max, step = .01) => {
      const bounded = /^(meter\.|button\.|score-|band-(start|end|step)$|difficulty-(weight|raise|lower|step|limit|midpoint)$)/.test(name) ||
        ["low", "high", "function-amount", "function-control"].includes(name);
      const attrs = ' min="' + min + '" max="' + max + '" step="' + step + '"';
      return '<div class="charge-field' + (bounded ? ' has-slider' : '') + '"><label><span>' + label +
        '</span><input name="' + name + '" type="number"' + attrs + '></label>' +
        (bounded ? '<input type="range" data-charge-range="' + name + '" aria-label="' + label + '"' + attrs + '>' : '') + '</div>';
    };
    const colors = (prefix, values) => values.map(([key, title]) => '<label>' + title +
      '<input type="color" name="' + prefix + "." + key + '"></label>').join("");
    const scoringFields = [["edge","刚好区边界分",0,100,75],["far","远端分",0,100,10],["exponent","衰减指数",.1,8,1]];
    const difficultyFields = [["raiseReference","升难参考时间（秒）",.01,60,.5],["raiseTimeMidpoint","修正曲线：参考时间一半时的系数",0,1,.5],["low","期望下限（分）",0,100,65],["high","期望上限（分）",0,100,85],
      ["weight","平滑权重",.01,1,.25],["minimum","最少有效成绩（次）",1,100,1],
      ["raise","升难响应强度",0,6,1.5],["lower","降难响应强度",0,6,1.5],
      ["midpoint","自定义响应：50% 偏差的响应量",0,1,.5],["step","单次调整上限",0,2,.2],["limit","累计调整边界",0,2,2]];
    const simpleDifficulty = [
      ["raise","变难幅度","发挥好时，下一次变难多少。0 表示不再提高。",["轻微","适中","明显"]],
      ["lower","变简单幅度","发挥不佳时，下一次变简单多少。0 表示不再降低。",["轻微","适中","明显"]],
      ["limit","最大浮动范围","限制每项调节能偏离基础设置多少。",["窄","中","宽"]],
    ];
    const adjustments = [["initial","初速度变化上限（%/秒）"],["growth","增长参数变化上限"],["local","目标区局部调速上限（%/秒）"],["duration","函数预设过渡时间（秒）"]];
    showModal({ title: "游戏性 Demo · 蓄力", kicker: false, wide: true, body:
      '<form data-single-charge><div class="charge-toolbar" role="group" aria-label="样例工具栏">' +
      '<label class="charge-sample-select">当前样例 <select data-charge-sample><option value="">新建草稿</option>' +
      samples.map(({ id, name }) => '<option value="' + esc(id) + '">' + esc(name) + '</option>').join("") +
      '</select></label><output data-sample-status aria-live="polite"></output>' +
      '<div class="charge-toolbar-actions"><button class="mini-btn" type="button" data-sample-edit>修改配置</button><button class="btn primary" type="submit">保存修改</button>' +
      '</div><div class="charge-toolbar-actions charge-sample-management"><button class="mini-btn" type="button" data-sample-copy>复制当前样例</button>' +
      '<button class="mini-btn" type="button" data-sample-new>新增样例</button>' +
      '<button class="mini-btn" type="button" data-sample-rename>重命名</button><button class="mini-btn charge-sample-delete" type="button" data-sample-delete>删除样例</button></div></div>' +
      '<div class="field-row" data-sample-guard hidden><span>当前样例有未保存的修改。</span>' +
      '<button class="mini-btn" type="button" data-sample-continue>保存后继续</button>' +
      '<button class="mini-btn" type="button" data-sample-discard>放弃修改</button>' +
      '<button class="mini-btn" type="button" data-sample-cancel>取消</button></div><div class="gameplay-workbench"><aside>' +
      '<label for="gameplay-mode-editor">玩法<select id="gameplay-mode-editor" name="gameplayMode"><option value="charge">蓄力</option></select></label>' +
      '<nav aria-label="属性分组"><div class="charge-nav-group"><strong><span aria-hidden="true">◇</span> 玩法功能</strong>' +
      '<button class="mini-btn" type="button" data-part="curve">速度曲线</button>' +
      '<button class="mini-btn" type="button" data-part="zones">三区判定</button>' +
      '<button class="mini-btn" type="button" data-part="scoring">落点评分</button>' +
      '<button class="mini-btn" type="button" data-part="difficulty">动态难度</button>' +
      '<button class="mini-btn" type="button" data-part="mechanisms">额外机制</button></div>' +
      '<div class="charge-nav-group charge-style-nav"><strong><span aria-hidden="true">▤</span> 样式与布局</strong>' +
      '<button class="mini-btn" type="button" data-part="meter">蓄力条</button>' +
      '<button class="mini-btn" type="button" data-part="button">按钮</button></div><button class="mini-btn" type="button" data-part="feedback">反馈</button></nav>' +
      '</aside><section class="charge-preview"><div class="charge-preview-tools">' +
      '<label><input type="checkbox" data-place> 布局编辑</label>' +
      '<button class="mini-btn" type="button" data-reset>重置试玩</button></div>' +
      '<div data-stage></div></section>' +
      '<aside class="charge-inspector"><div class="charge-object"><strong data-charge-path></strong>' +
      '<label data-item-picker hidden>条目<select data-charge-item></select></label>' +
      '<label data-stage-picker hidden>轮次<select data-phase></select></label></div>' +
      '<div class="charge-properties"><fieldset data-panel="feedback" hidden><legend>表现与反馈</legend><div data-charge-feedback></div></fieldset><fieldset data-panel="mechanisms"><legend>额外机制</legend>' +
      '<section class="charge-mechanism-card"><label><input type="checkbox" data-multiple> 多条蓄力</label>' +
      '<small>整组挑战</small><p data-multiple-info hidden>按条目顺序操作，共用一个按钮。</p></section>' +
      '<section class="charge-mechanism-card"><label><input type="checkbox" data-reverse> 反向第二轮</label>' +
      '<small>当前条</small><p data-reverse-info hidden>到达第一轮终点后进入第二轮。可在上方切换轮次。</p></section>' +
      '<section class="charge-mechanism-card"><label><input type="checkbox" data-band-enabled> 减速带</label>' +
      '<small>当前条的当前轮</small><div class="charge-workbench-band" data-band-fields hidden>' +
      [["start","入口 %",0,100],["end","出口 %",0,100],["step","点按推进 %",.01,100],["retreat","回退速度 %/秒",0,1000],
        ["grace","出口宽松时间（秒）",0,60],["graceSpeed","宽松期速度 %/秒",0,1000]].map(([key,label,min,max]) =>
        field("band-" + key,label,min,max)).join("") +
      '<label>宽松期后<select name="band-after"><option value="curve">恢复基础速度曲线</option><option value="fixed">使用固定速度</option></select></label>' +
      '<div data-band-fixed>' + field("band-afterSpeed","宽松期后速度 %/秒",0,1000) + '</div></div><output data-band-error></output></section>' +
      '</fieldset>' +
      '<fieldset data-panel="zones"><legend>三区判定</legend>' +
      '<label data-endpoint-row>到达终点后<select data-endpoint><option value="settle">结算</option><option value="next">进入下一阶段</option></select></label>' +
      field("low", "完美区起点 %", 0, 100) + field("high", "完美区终点 %", 0, 100) +
      '<output data-zone-error role="status"></output>' +

      '</fieldset><fieldset data-panel="meter"><legend>蓄力条</legend>' +
      '<label>容量（数值量）<input name="chargeCapacity" type="number" min=".000001" step="any" required></label>' +
      field("meter.x", "横向 %", 0, 100) + field("meter.y", "纵向 %", 0, 100) +
      field("meter.width", "宽度 %", 5, 100) + field("meter.height", "高度", 4, 80) +
      colors("meter", [["trackColor", "边框"], ["needleColor", "游标"], ["lowColor", "未达到颜色"], ["passColor", "刚好颜色"], ["highColor", "超过颜色"]]) +
      '</fieldset><fieldset data-panel="button"><legend>蓄力按钮</legend>' +
      field("button.x", "横向 %", 0, 100) + field("button.y", "纵向 %", 0, 100) +
      field("button.size", "直径", 24, 200) + colors("button", [["color", "按钮底色"]]) +
      '</fieldset><fieldset data-panel="scoring"><legend>落点评分</legend>' +
      scoringFields.map(([key,label,min,max]) => field("score-" + key,label,min,max)).join("") +
      '<p>横轴：阶段落点（%） · 纵轴：精度分（0–100）。区间中心固定为满分。</p><svg data-score-chart viewBox="0 0 320 125" aria-label="阶段落点与精度评分"></svg></fieldset>' +
      '<fieldset data-panel="difficulty"><legend>动态难度</legend><label><input type="checkbox" name="difficulty-enabled"> 启用</label>' +
      '<div data-difficulty-fields hidden><div class="difficulty-simple">' +
      simpleDifficulty.map(([key,label,hint,marks]) => '<label><span>' + label + ' <output data-simple-value="' + key + '"></output></span>' +
        '<input type="range" min="0" max="100" step="1" name="simple-' + key + '"><span class="difficulty-marks">' +
        marks.map(mark => '<span>' + mark + '</span>').join("") + '</span><small>' + hint + '</small></label>').join("") +
      '<output data-difficulty-summary></output></div><details class="difficulty-advanced"><summary>高级设置 <span class="charge-custom-tag" data-advanced-tag hidden>已自定义</span></summary>' +
      difficultyFields.map(([key,label,min,max]) => '<div' + (key === "midpoint" ? ' data-response-midpoint hidden' : '') + '>' +
        field("difficulty-" + key,label,min,max,key === "minimum" ? 1 : .0001) + '</div>').join("") +
      '<svg data-raise-curve viewBox="0 0 200 80" aria-label="完美区时间到升难修正系数"><path fill="none" stroke="currentColor"/></svg>' +
      field("difficulty-raiseStep","变难单次上限（留空沿用通用上限）",0,2,.0001) +
      field("difficulty-lowerStep","变简单单次上限（留空沿用通用上限）",0,2,.0001) +
      '<label>成绩偏差 → 调整量<select name="difficulty-response"><option value="linear">线性</option><option value="smooth">平滑 S 形</option><option value="custom">自定义折线</option></select></label>' +
      adjustments.map(([key,label]) => '<div data-difficulty-adjust="' + key + '"><label><input type="checkbox" name="adjust-' + key + '-enabled"> ' + label + '</label>' +
        field("adjust-" + key + "-max", "最大变化量", 0, 300) +
        field("adjust-" + key + "-lower", "参数下限", key === "local" ? -300 : 0, key === "local" ? 0 : 600) +
        field("adjust-" + key + "-upper", "参数上限", 0, 600) + '</div>').join("") +
      '<p>减速带和速度接续段保留原规则。接续段会承接上一段实际使用的曲线。</p></details>' +
      '<details><summary>调试信息 · 试玩记录</summary><button type="button" class="mini-btn" data-difficulty-reset>重置难度状态</button><output data-difficulty-debug></output>' +
      '<svg data-difficulty-chart viewBox="0 0 320 125" aria-label="基础和实际速度对比"></svg></details></div>' +
      '</fieldset><fieldset data-panel="curve"><legend data-curve-title>速度曲线</legend>' +
      '<label data-link-curve-row hidden>速度衔接<select data-link-curve><option value="separate">独立起算</option><option value="continue">延续上一段</option></select></label>' +
      '<p data-link-curve-note hidden>预览按前段走满绘制；试玩从实际结束时的速度曲线接续。</p>' +
      '<div class="field-row"><button class="mini-btn" type="button" data-custom>转为自定义</button>' +
      '<button class="mini-btn" type="button" data-param>重新生成参数曲线</button></div>' +
      '<label data-mode-row>速度函数<select data-curve-mode><option value="parameters">初速度＋恒定加速度</option><option value="function">函数预设</option><option value="custom">手动关键点</option></select></label>' +
      '<div data-parameters>' + field("initial", "初速度 %/秒", 0, 300) + field("acceleration", "加速度 %/秒²", 0, 300) + '</div>' +
      '<div data-functions hidden><label>函数<select name="function-shape"><option value="linear">线性</option><option value="power">幂函数</option><option value="sine">正弦缓变</option><option value="exponential">指数</option><option value="bezier">贝塞尔</option></select></label>' +
      field("function-initial","初速度 %/秒",0,300) + field("function-growth","速度增长量 %/秒",0,600) +
      field("function-duration","过渡时间（秒）",.25,30) + field("function-amount","指数／贝塞尔控制点 1",0,8) +
      field("function-control","贝塞尔控制点 2",0,1) + '</div>' +
      '<details class="charge-curve-editor"><summary><span data-curve-toggle>展开曲线编辑区</span><svg viewBox="0 0 320 180" data-mini-curve aria-hidden="true"><path fill="none" stroke="#80c9ff" stroke-width="5"/></svg></summary>' +
      field("axisTime", "横轴范围（秒）", .25, 30) + field("axisSpeed", "纵轴范围（%/秒）", 1, 2000) +
      '<svg data-charge-curve viewBox="0 0 320 180" style="touch-action:none" aria-label="速度曲线">' +
      '<path d="M38 12V150H310" stroke="#8493a5" fill="none"/><text x="3" y="10" fill="#ced8e5" font-size="9">%/秒</text>' +
      '<text x="295" y="170" fill="#ced8e5" font-size="9">秒</text><g data-plot></g></svg>' +
      '<label>时间游标<input name="previewTime" type="range" min="0" step="0.01"></label><output data-preview-value></output>' +
      '<div data-key-properties><button class="mini-btn" type="button" data-add-key>在时间游标添加点</button> ' +
      '<button class="mini-btn" type="button" data-remove-key>删除选中点</button>' +
      field("t", "关键点时间", 0, 1000, "any") + field("v", "速度 %/秒", 0, 300000, "any") +
      field("inSlope", "入切线", -300000, 300000, "any") + field("outSlope", "出切线", -300000, 300000, "any") +
      '</div></details><output data-curve-summary></output></fieldset></div></aside></div></form>' });
    const form = $("[data-single-charge]");
    const get = (selector) => form.querySelector(selector);
    const graph = get("[data-charge-curve]");
    const samplePicker = get("[data-charge-sample]");
    samplePicker.value = original?.id || "";
    const guard = get("[data-sample-guard]");
    const dirty = () => saved !== JSON.stringify(config);
    const showStatus = () => { get("[data-sample-status]").textContent = sampleName + " · " + (dirty() ? "有未保存修改" : original ? "已保存" : "空白草稿"); };
    async function persist(id, name, body = config) {
      if (saving) return false;
      const value = structuredClone(body);
      if (value.presets) for (const preset of Object.values(value.presets)) {
        for (const phase of preset.stages) phase.curve = api.normalizeCurve(phase.curve);
      }
      saving = true;
      get("[data-sample-status]").textContent = "正在保存「" + name + "」…";
      form.inert = true;
      try {
        const settings = shared.storeGameplaySample(P.meta.settings.gameplayDemo, { id, name, config: value });
        if (!await saveProjectSetting("gameplayDemo", settings)) {
          get("[data-sample-status]").textContent = "保存失败 · 草稿仍在，可重试";
          return false;
        }
        if (body === config) saved = JSON.stringify(config);
        showStatus();
        toast("已保存「" + name + "」");
        return true;
      } finally { form.inert = false; saving = false; }
    }
    function requestSwitch(id) {
      if (saving) return;
      if (!dirty()) { openSingleChargeMaker(id); return; }
      pendingSwitch = id;
      samplePicker.value = original?.id || "";
      guard.hidden = false;
    }
    samplePicker.onchange = () => requestSwitch(samplePicker.value);
    get("[data-sample-new]").onclick = () => requestSwitch("");
    get("[data-sample-edit]").onclick = () => {
      selectPart("curve");
      get('[data-part="curve"]').focus();
    };
    const deleteSample = get("[data-sample-delete]");
    deleteSample.disabled = !original;
    deleteSample.title = original ? "删除当前已保存的样例" : "新草稿尚未保存";
    deleteSample.onclick = async () => {
      if (saving || !original) return;
      const message = "删除样例「" + sampleName + "」？" + (dirty() ? " 未保存的修改也会丢弃。" : "");
      if (!window.confirm(message)) return;
      const settings = shared.removeGameplaySample(P.meta.settings.gameplayDemo, sampleId);
      saving = true;
      form.inert = true;
      try {
        if (await saveProjectSetting("gameplayDemo", settings)) {
          toast("已删除「" + sampleName + "」");
          openSingleChargeMaker(settings.activeSampleId || "");
        } else get("[data-sample-status]").textContent = "删除失败 · 样例和草稿仍可用";
      } finally {
        saving = false;
        form.inert = false;
      }
    };
    get("[data-sample-cancel]").onclick = () => { pendingSwitch = null; guard.hidden = true; };
    get("[data-sample-discard]").onclick = () => { if (pendingSwitch !== null && !saving) openSingleChargeMaker(pendingSwitch); };
    const validate = () => {
      if (get("[data-band-error]").textContent) { selectPart("mechanisms"); return false; }
      if (Object.values(config.presets).some(item => item.stages.some(({ low, high }) => !(low >= 0 && high <= 100 && high > low)))) { toast("每一轮的完美区终点必须大于起点"); return false; }
      return form.reportValidity();
    };
    get("[data-sample-continue]").onclick = async () => {
      const target = pendingSwitch;
      if (target !== null && validate() && await persist(sampleId, sampleName)) openSingleChargeMaker(target);
    };
    get("[data-sample-copy]").onclick = async () => {
      if (!validate() || saving) return;
      const name = window.prompt("复制当前配置为新样例", sampleName + " 副本")?.trim().slice(0, 80);
      const id = crypto.randomUUID();
      if (name && await persist(id, name)) openSingleChargeMaker(id);
    };
    get("[data-sample-rename]").onclick = async () => {
      if (saving) return;
      const name = window.prompt("样例名称", sampleName)?.trim().slice(0, 80);
      if (!name) return;
      const prior = shared.gameplaySamples(P.meta.settings.gameplayDemo).find(({ id }) => id === sampleId);
      if (!prior || await persist(sampleId, name, prior.config)) {
        sampleName = name;
        const option = [...samplePicker.options].find(({ value }) => value === sampleId);
        if (option) option.textContent = name;
        else samplePicker.options[0].textContent = name;
      }
    };
    const ranges = new Map([...form.querySelectorAll("[data-charge-range]")].map(input => [input.dataset.chargeRange, input]));
    function syncRange(field) {
      const range = ranges.get(field.name);
      if (!range) return;
      range.disabled = field.disabled || field.value === "";
      if (field.value !== "") range.value = field.value;
    }
    const set = (key, value) => {
      const field = form.elements.namedItem(key);
      field.value = value;
      syncRange(field);
    };
    for (const name of ["data-link-curve", "data-curve-mode"]) {
      const select = get("[" + name + "]");
      const group = document.createElement("span");
      group.className = "charge-segments";
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", name === "data-link-curve" ? "速度衔接" : "速度函数");
      for (const option of select.options) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "mini-btn";
        button.value = option.value;
        button.textContent = option.textContent;
        button.onclick = () => {
          if (select.value === option.value) return;
          select.value = option.value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        };
        group.append(button);
      }
      const label = select.parentElement;
      label.before(group);
      label.classList.add("charge-native-mode");
      select.segmentGroup = group;
    }
    function syncSegments() {
      for (const name of ["data-link-curve", "data-curve-mode"]) {
        const select = get("[" + name + "]");
        select.segmentGroup.hidden = select.parentElement.hidden;
        for (const button of select.segmentGroup.children)
          button.setAttribute("aria-pressed", String(button.value === select.value));
      }
    }
    const getNumber = (key) => Number(form.elements.namedItem(key).value);
    const selectPart = (part) => {
      if (part !== "feedback" && feedbackPanel?.isConnected && !get('[data-panel="feedback"]').hidden) reset();
      for (const panel of form.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== part;
      for (const button of form.querySelectorAll("[data-part]")) button.setAttribute("aria-pressed", String(button.dataset.part === part));
      if (part === "feedback") renderFeedback();
    };
    for (const button of form.querySelectorAll("[data-part]")) button.onclick = () => selectPart(button.dataset.part);
    for (const [kind, values] of Object.entries(bind)) {
      for (const [key, value] of Object.entries(values)) set(kind + "." + key, value);
    }
    set("low", stage.low); set("high", stage.high);
    set("axisTime", 4); set("axisSpeed", 150); set("previewTime", 0);
    let selected = 0;
    let drag;
    const axes = () => ({ time: Math.max(.25, getNumber("axisTime")), speed: Math.max(1, getNumber("axisSpeed")) });
    const continuesCurve = () => Boolean(stage.continueCurve && (stageIndex || itemIndex));
    const bandToggle = get("[data-band-enabled]");
    const bandFields = get("[data-band-fields]");
    const phaseName = index => index ? "反向第二轮" : "第一轮";
    const bandMark = segment => segment?.bands?.[0]?.enabled ? " · 减速带" : "";
    const itemName = index => String(index + 1).padStart(2, "0");
    function showBand() {
      renderItems();
      phase.replaceChildren(...preset.stages.slice(0, preset.reverseEnabled ? 2 : 1)
        .map((segment, index) => new Option(phaseName(index) + bandMark(segment), index)));
      phase.value = String(stageIndex);
      get("[data-charge-path]").textContent = "条目 " + itemName(itemIndex) + " / " + phaseName(stageIndex);
      get("[data-stage-picker]").hidden = !preset.reverseEnabled;
      get("[data-multiple-info]").hidden = !multiple.checked;
      get("[data-reverse-info]").hidden = !preset.reverseEnabled;
      const band = stage.bands?.[0] || api.bandDefaults();
      bandToggle.checked = band.enabled;
      bandFields.hidden = !band.enabled;
      get("[data-band-fixed]").hidden = band.after !== "fixed";
      for (const [key, value] of Object.entries(band)) if (key !== "enabled") {
        const field = form.elements.namedItem("band-" + key);
        field.value = value;
        field.disabled = !band.enabled || (key === "afterSpeed" && band.after !== "fixed");
        syncRange(field);
      }
      get("[data-band-error]").textContent = "";
    }
    function updateBand() {
      const band = { ...api.bandDefaults(), ...stage.bands?.[0], enabled: bandToggle.checked };
      if (band.enabled && stage.bands?.[0]?.enabled) {
        for (const key of Object.keys(band)) if (key !== "enabled") {
          const field = form.elements.namedItem("band-" + key);
          if (field.value === "" || !field.validity.valid) {
            get("[data-band-error]").textContent = "请填写范围内的数值。";
            return;
          }
          band[key] = key === "after" ? field.value : Number(field.value);
        }
      }
      const bands = [band, ...(stage.bands || []).slice(1)];
      try { api.bandOf({ bands }); }
      catch (error) { get("[data-band-error]").textContent = error.message; return; }
      stage.bands = bands;
      showBand();
      reset();
    }
    bandToggle.onchange = updateBand;
    function showSimpleDifficulty() {
      const policy = stage.difficulty || {};
      get("[data-response-midpoint]").hidden = policy.response !== "custom";
      get("[data-raise-curve] path").setAttribute("d", "M 0 80 L 100 " + (80 * (1 - (policy.raiseTimeMidpoint ?? .5))) + " L 200 0");
      const advanced = difficultyFields.some(([key,,,,fallback]) => policy[key] != null && policy[key] !== fallback) ||
        Boolean(policy.response && policy.response !== "linear") || policy.raiseStep != null || policy.lowerStep != null ||
        policy.limit != null && policy.limit !== 2 || Object.values(policy.adjustments || {}).some(option =>
          option.enabled || option.max != null || option.lower != null || option.upper != null);
      get("[data-advanced-tag]").hidden = !advanced;
      const summary = simpleDifficulty.map(([key, label, , marks]) => {
        const value = api.simpleDifficultyValue(policy, key);
        const slider = form.elements["simple-" + key];
        slider.value = value ?? 50;
        slider.classList.toggle("is-custom", value == null);
        const caption = value == null ? "自定义" : value === 0 ? (key === "limit" ? "固定" : "关闭") :
          marks[value <= 33 ? 0 : value <= 66 ? 1 : 2] + " " + value;
        slider.setAttribute("aria-valuetext", caption);
        get('[data-simple-value="' + key + '"]').textContent = caption;
        return label + " " + caption;
      });
      get("[data-difficulty-summary]").textContent = summary.join(" · ");
    }
    function showKeys() {
      set("chargeCapacity", api.capacityOf(config,itemIndex));
      const hasNext = stageIndex === 0 && preset.reverseEnabled;
      get("[data-endpoint]").options[1].disabled = !hasNext;
      get("[data-endpoint]").value = hasNext ? (stage.endpointAction || "next") : "settle";
      showBand();
      renderFeedback();
      get("[data-curve-title]").textContent = (multiple.checked ? "第 " + (itemIndex + 1) + " 条 · " : "") +
        (stageIndex ? "反向第二轮" : "第一轮") + "速度曲线";
      get("[data-link-curve-row]").hidden = !(stageIndex || itemIndex);
      get("[data-link-curve]").value = continuesCurve() ? "continue" : "separate";
      get("[data-link-curve-note]").hidden = !continuesCurve();
      const custom = stage.curve.mode === "custom";
      const presetCurve = stage.curve.mode === "function";
      get("[data-mode-row]").hidden = continuesCurve();
      get("[data-curve-mode]").value = stage.curve.mode;
      syncSegments();
      get("[data-functions]").hidden = !presetCurve || continuesCurve();
      if (presetCurve) for (const key of ["shape","initial","growth","duration","amount","control"]) set("function-" + key, stage.curve[key]);
      for (const [key,,,,fallback] of scoringFields) set("score-" + key, stage.scoring?.[key] ?? fallback);
      const policy = stage.difficulty || {};
      form.elements["difficulty-enabled"].checked = Boolean(policy.enabled);
      get("[data-difficulty-fields]").hidden = !policy.enabled;
      for (const [key,,,,fallback] of difficultyFields) set("difficulty-" + key, policy[key] ?? fallback);
      set("difficulty-response", policy.response || "linear");
      set("difficulty-raiseStep", policy.raiseStep ?? "");
      set("difficulty-lowerStep", policy.lowerStep ?? "");
      showSimpleDifficulty();
      for (const [key] of adjustments) {
        get('[data-difficulty-adjust="' + key + '"]').hidden = key === "duration" ? !presetCurve : custom && key !== "local";
        form.elements["adjust-" + key + "-enabled"].checked = Boolean(policy.adjustments?.[key]?.enabled);
        set("adjust-" + key + "-max", policy.adjustments?.[key]?.max ?? (key === "duration" ? 1 : 25));
        set("adjust-" + key + "-lower", policy.adjustments?.[key]?.lower ?? (key === "local" ? -300 : key === "duration" ? .25 : 0));
        set("adjust-" + key + "-upper", policy.adjustments?.[key]?.upper ?? (key === "growth" ? 600 : key === "duration" ? 30 : 300));
      }
      get("[data-parameters]").hidden = custom || presetCurve || continuesCurve();
      get("[data-key-properties]").hidden = !custom || continuesCurve();
      get("[data-custom]").hidden = custom || continuesCurve();
      get("[data-param]").hidden = !custom || continuesCurve();
      if (custom) {
        for (const [key, value] of Object.entries(stage.curve.keys[selected])) set(key, value);
        form.elements.t.disabled = selected === 0;
        get("[data-remove-key]").disabled = selected === 0;
      } else {
        set("initial", stage.curve.initial);
        if (!presetCurve) set("acceleration", stage.curve.acceleration);
      }
    }
    function plot() {
      const { time, speed } = axes();
      const points = Array.from({ length: 101 }, (_, progress) =>
        (progress ? "L" : "M") + (10 + progress * 3) + " " + (115 - api.scoreLanding(stage, progress).score));
      get("[data-score-chart]").innerHTML = '<path d="' + points.join(" ") + '" fill="none" stroke="#edb66b" stroke-width="2"/>';
      const x = (t) => 38 + t / time * 272;
      const y = (v) => 150 - v / speed * 138;
      const curve = stage.curve;
      const segment = api.previewSegment(config, itemIndex, stageIndex);
      get("[data-curve-summary]").textContent = (continuesCurve() ? "延续上一段" : curve.mode === "custom" ?
        "自定义 · " + curve.keys.length + " 个关键点" : "参数曲线") + " · 起始 " + api.sampleSegment(segment, 0).speed.toFixed(1) + " %/秒";
      const commands = Array.from({ length: 121 }, (_, i) => {
        const t = time * i / 120;
        return (i ? "L" : "M") + x(t) + " " + y(api.sampleSegment(segment, t).speed);
      }).join(" ");
      let markers = "";
      if (!continuesCurve() && curve.mode === "custom") {
        markers = curve.keys.map((key, i) => '<circle data-key="' + i + '" cx="' + x(key.t) +
          '" cy="' + y(key.v) + '" r="5" fill="' + (i === selected ? "#ed9e16" : "#a7d6ff") + '"/>').join("");
        const key = curve.keys[selected];
        for (const [side, sign] of [["outSlope", 1], ["inSlope", -1]]) {
          if (!selected && sign < 0) continue;
          const dt = sign * time * .1;
          markers += '<line x1="' + x(key.t) + '" y1="' + y(key.v) + '" x2="' + x(key.t + dt) + '" y2="' +
            y(key.v + key[side] * dt) + '" stroke="#eba952"/><circle data-tangent="' + side + '" cx="' + x(key.t + dt) +
            '" cy="' + y(key.v + key[side] * dt) + '" r="4" fill="#eba952"/>';
        }
      }
      form.elements.previewTime.max = String(time);
      const cursor = getNumber("previewTime");
      const value = api.sampleSegment(segment, cursor);
      const progress = Math.min(100, value.progress);
      get("[data-preview-value]").textContent = cursor.toFixed(2) + " 秒 · " + value.speed.toFixed(2) +
        "%/秒 · " + progress.toFixed(2) + "% · " + (progress < stage.low ? "未达到" : progress <= stage.high ? "刚好" : "超过");
      get("[data-mini-curve] path").setAttribute("d", commands);
      get("[data-plot]").innerHTML = '<path d="' + commands + '" fill="none" stroke="#80c9ff" stroke-width="2"/>' +
        '<line x1="' + x(cursor) + '" x2="' + x(cursor) + '" y1="12" y2="150" stroke="#c7a978"/>' + markers +
        '<text x="8" y="23" font-size="9" fill="#ced8e5">' + speed + '</text>' +
        '<text x="272" y="166" font-size="9" fill="#ced8e5">' + time + '</text>';
    }
    const createTrial = () => window.FMVDemoBuild.mountSingleCharge(get("[data-stage]"), () => config, {
      active: () => get("[data-place]").checked, onTrialStart: () => cancelAnimationFrame(feedbackPlayback), select: selectPart, stageIndex: () => stageIndex,
      difficultySession, difficultyReport: ({ landing, report, average, correction }) => {
        if (!report?.baseline) return;
        const times = group => [group?.entry, group?.center, group?.exit, group?.window].map(value => value == null ? "—" : value.toFixed(2)).join(" / ");
        get("[data-difficulty-debug]").textContent = (landing ? "落点 " + landing.score + " · " : "") +
          "平滑成绩 " + (average?.toFixed(1) ?? "—") + " · " + report.reason +
          "。入口／中心／出口／窗口（秒）：基础 " + times(report.baseline) + "；实际 " + times(report.actual) +
          (correction ? "\n完美区通过时间 " + (correction.window == null ? "—" : correction.window.toFixed(3) + " 秒") +
          " · 原计划升难量 " + correction.planned.toFixed(4) + " · 修正系数 " + correction.coefficient.toFixed(3) +
          " · 实际应用 " + correction.applied.toFixed(4) : "") + "。基础参数 " + JSON.stringify(report.base) + "；实际参数 " + JSON.stringify(report.curve);
        const maxTime = Math.max(1, report.actual?.exit || 0, report.baseline?.exit || 0);
        const paths = [report.base, report.curve].map(curve => Array.from({ length: 65 }, (_, index) =>
          api.sample(curve, maxTime * index / 64).speed));
        const maxSpeed = Math.max(1, ...paths.flat());
        get("[data-difficulty-chart]").innerHTML = paths.map((path, i) => '<path d="' +
          path.map((value, index) => (index ? "L" : "M") + (10 + index * 300 / 64) + " " + (115 - value * 100 / maxSpeed)).join(" ") +
          '" fill="none" stroke="' + (i ? "#edb66b" : "#80c9ff") + '" stroke-width="2"/>').join("");
      },
      debug: true, itemIndex: () => itemIndex, selectItem: (index) => selectItem(index, false), sampleId,
      move(key, x, y) {
        bind[key].x = Math.round(Math.max(0, Math.min(100, x)) * 100) / 100;
        if (key !== "meter" || !config.challenge.multiEnabled) bind[key].y = Math.round(Math.max(0, Math.min(100, y)) * 100) / 100;
        set(key + ".x", bind[key].x); set(key + ".y", bind[key].y);
        showStatus();
      },
    });
    const difficultySession = chargeDifficultySession ||= window.FMVGameplayCharge.createDifficulty();
    let trial = createTrial();
    const reset = (keepLayout = false) => {
      cancelAnimationFrame(feedbackPlayback);
      if (!keepLayout) get("[data-place]").checked = false;
      trial.reset();
      showStatus();
    };
    const multiple = get("[data-multiple]");
    const itemPicker = get("[data-charge-item]");
    multiple.checked = Boolean(config.challenge.multiEnabled);
    function renderItems() {
      get("[data-item-picker]").hidden = !multiple.checked;
      form.elements.namedItem("meter.y").closest(".charge-field").hidden = multiple.checked;
      itemPicker.replaceChildren(...api.activeItems(config).map((item, index) => new Option(itemName(index) +
        api.presetOf(config, index).stages.slice(0, api.presetOf(config, index).reverseEnabled ? 2 : 1)
          .flatMap((segment, round) => bandMark(segment) ? [" · " + (round ? "反向" : "第一轮") + "有减速带"] : []).join(""), index)));
      itemPicker.value = String(itemIndex);
    }
    const reverse = get("[data-reverse]");
    const phase = get("[data-phase]");
    reverse.checked = Boolean(preset.reverseEnabled);
    const switchStage = () => {
      stageIndex = preset.reverseEnabled ? Number(phase.value || 0) : 0;
      stage = api.stageOf(config, stageIndex, itemIndex);
      selected = 0;
      set("low", stage.low);
      set("high", stage.high);
      form.elements.high.setCustomValidity("");
      get("[data-zone-error]").textContent = "";
      changed();
    };
    reverse.onchange = () => {
      preset.reverseEnabled = reverse.checked;
      if (reverse.checked && !preset.stages[1]) preset.stages.push(api.reverseStage());
      if (!reverse.checked) phase.value = "0";
      switchStage();
    };
    phase.onchange = switchStage;
    get("[data-endpoint]").onchange = (event) => {
      stage.endpointAction = event.target.value;
      reset();
    };
    get("[data-link-curve]").onchange = (event) => {
      stage.continueCurve = event.target.value === "continue";
      changed();
    };
    const changed = () => { reset(); showKeys(); plot(); };
    function selectItem(index, clear = true) {
      itemIndex = index;
      itemPicker.value = String(index);
      preset = api.presetOf(config, index);
      bind.meter = config.objects[config.challenge.items[index].meterId];
      for (const [key, value] of Object.entries(bind.meter)) set("meter." + key, value);
      reverse.checked = Boolean(preset.reverseEnabled);
      phase.value = "0";
      stageIndex = 0;
      stage = api.stageOf(config, 0, itemIndex);
      selected = 0;
      set("low", stage.low);
      set("high", stage.high);
      form.elements.high.setCustomValidity("");
      get("[data-zone-error]").textContent = "";
      if (clear) reset();
      showKeys();
      plot();
    }
    multiple.onchange = () => {
      config.challenge.multiEnabled = multiple.checked;
      if (multiple.checked) api.enableMultiple(config);
      itemIndex = 0;
      reset();
      renderItems();
      trial = createTrial();
      selectItem(0);
    };
    itemPicker.onchange = () => selectItem(Number(itemPicker.value));
    get("[data-reset]").onclick = () => { get("[data-place]").checked = false; reset(); };
    const curveEditor = get(".charge-curve-editor");
    curveEditor.ontoggle = () => { curveEditor.querySelector("[data-curve-toggle]").textContent = curveEditor.open ? "收起曲线编辑区" : "展开曲线编辑区"; };
    get("[data-difficulty-reset]").onclick = () => {
      trial.resetDifficulty();
      get("[data-difficulty-debug]").textContent = "已清空难度状态";
      get("[data-difficulty-chart]").replaceChildren();
      reset();
    };
    get("[data-curve-mode]").onchange = (event) => {
      const mode = event.target.value;
      if (mode === "custom") stage.curve = api.toCustom(stage.curve, axes().time);
      else {
        if (stage.curve.mode === "custom" && !window.confirm("当前手绘曲线将被替换，是否继续？")) {
          event.target.value = "custom"; syncSegments(); return;
        }
        stage.curve = api.normalizeCurve({ mode, initial: api.sample(stage.curve, 0).speed });
      }
      selected = 0;
      changed();
    };
    get("[data-custom]").onclick = () => {
      stage.curve = api.toCustom(stage.curve, axes().time);
      selected = 0;
      changed();
    };
    get("[data-param]").onclick = () => {
      if (!window.confirm("重新生成会替换当前手绘曲线，是否继续？")) return;
      stage.curve = api.normalizeCurve({ initial: stage.curve.keys[0].v });
      changed();
    };
    get("[data-add-key]").onclick = () => {
      const t = getNumber("previewTime");
      if (stage.curve.keys.some((key) => Math.abs(key.t - t) < .001)) return;
      const v = api.sample(stage.curve, t).speed;
      stage.curve.keys.push({ t, v, inSlope: 0, outSlope: 0 });
      stage.curve.keys.sort((a, b) => a.t - b.t);
      selected = stage.curve.keys.findIndex((key) => key.t === t);
      changed();
    };
    get("[data-remove-key]").onclick = () => {
      if (!selected) return;
      stage.curve.keys.splice(selected, 1);
      selected--;
      changed();
    };
    function moveKey(t, v) {
      const keys = stage.curve.keys;
      keys[selected].t = selected ? Math.max(keys[selected - 1].t + .001,
        Math.min(keys[selected + 1] ? keys[selected + 1].t - .001 : 1000, t)) : 0;
      keys[selected].v = Math.max(0, v);
    }
    graph.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      if (continuesCurve()) return;
      if (stage.curve.mode !== "custom" && event.target.matches("[data-plot] path")) {
        const matrix = graph.getScreenCTM();
        if (!matrix) return;
        const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
        const previous = stage.curve;
        const t = Math.max(.001, Math.min(axes().time - .001, (point.x - 38) / 272 * axes().time));
        get("[data-custom]").click();
        stage.curve.keys.splice(1, 0, { t, v: api.sample(previous, t).speed,
          inSlope: previous.acceleration, outSlope: previous.acceleration });
        selected = 1;
        drag = { id: event.pointerId };
        graph.setPointerCapture(event.pointerId);
        changed();
        return;
      }
      if (stage.curve.mode !== "custom") return;
      const { key, tangent } = event.target.dataset;
      if (key != null) selected = Number(key);
      if (key != null || tangent) {
        drag = { id: event.pointerId, tangent };
        graph.setPointerCapture(event.pointerId);
        showKeys();
        plot();
      }
    };
    graph.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return;
      const matrix = graph.getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      const { time, speed } = axes();
      const t = Math.max(0, (point.x - 38) / 272 * time);
      const v = Math.max(0, (150 - point.y) / 138 * speed);
      if (drag.tangent) {
        const key = stage.curve.keys[selected];
        const dt = t - key.t;
        if (Math.abs(dt) > .001) key[drag.tangent] = Math.max(-300000, Math.min(300000, (v - key.v) / dt));
      } else moveKey(t, v);
      changed();
    };
    graph.onlostpointercapture = () => { drag = null; };
    form.oninput = (event) => {
      const field = event.target;
      if (field.dataset.chargeRange) {
        const input = form.elements.namedItem(field.dataset.chargeRange);
        input.value = field.value;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      const name = field.name;
      if (name) syncRange(field);
      if (name === "chargeCapacity") {
        if (field.value !== "" && field.validity.valid) {
          config.challenge.items[itemIndex].capacity = Number(field.value);
          reset();
        }
        return;
      }
      if (name.startsWith("simple-")) {
        const policy = stage.difficulty ||= {};
        api.setSimpleDifficulty(policy, name.slice(7), Number(field.value));
        if (!policy.adjustments) policy.adjustments = { [stage.curve.mode === "custom" ? "local" : "initial"]: { enabled: true, max: 25 } };
        showKeys(); plot(); reset(); return;
      }
      if (/^difficulty-(raise|lower)Step$/.test(name) && field.value === "") {
        if (stage.difficulty) delete stage.difficulty[name.slice(11)];
        showSimpleDifficulty(); reset(); return;
      }
      if (/^(score|difficulty|adjust|function)-/.test(name)) {
        if (field.value === "" || !field.validity.valid) return;
        const key = name.slice(name.indexOf("-") + 1);
        const value = field.type === "checkbox" ? field.checked : field.type === "number" ? Number(field.value) : field.value;
        if (name.startsWith("score-")) {
          (stage.scoring ||= {})[key] = value;
        } else if (name.startsWith("function-")) {
          stage.curve = api.normalizeCurve({ ...stage.curve, [key]: value });
        } else {
          const policy = stage.difficulty ||= {};
          if (name.startsWith("adjust-")) {
            const [kind, setting] = key.split("-");
            (((policy.adjustments ||= {})[kind]) ||= {})[setting] = value;
          } else policy[key] = value;
          get("[data-difficulty-fields]").hidden = !policy.enabled;
          showSimpleDifficulty();
        }
        plot(); reset(); return;
      }
      if (name.startsWith("band-")) { updateBand(); return; }
      if (name === "low" || name === "high") {
        const low = form.elements.low, high = form.elements.high;
        high.setCustomValidity("");
        const valid = low.value !== "" && high.value !== "" && low.validity.valid && high.validity.valid &&
          low.valueAsNumber < high.valueAsNumber;
        const message = valid ? "" : "请输入 0–100 内的有效范围，终点必须大于起点。试玩仍使用上一次有效范围。";
        high.setCustomValidity(message);
        get("[data-zone-error]").textContent = message;
        if (!valid) return;
        stage.low = low.valueAsNumber;
        stage.high = high.valueAsNumber;
        get("[data-place]").checked = false;
        plot();
        reset();
        return;
      }
      if (!name || field.value === "" || !field.validity.valid) return;
      if (["axisTime", "axisSpeed", "previewTime"].includes(name)) { plot(); return; }
      if (name.includes(".")) {
        const [object, key] = name.split(".");
        bind[object][key] = field.type === "color" ? field.value : Number(field.value);
      } else if (stage.curve.mode === "parameters") stage.curve[name] = Number(field.value);
      else if (["t", "v"].includes(name)) moveKey(getNumber("t"), getNumber("v"));
      else stage.curve.keys[selected][name] = Number(field.value);
      plot();
      reset();
    };
    form.addEventListener("invalid", (event) => {
      const panel = event.target.closest("[data-panel]");
      if (panel) selectPart(panel.dataset.panel);
    }, true);
    form.onsubmit = async (event) => {
      event.preventDefault();
      if (!validate()) return;
      const name = original ? sampleName : window.prompt("新样例名称", sampleName)?.trim().slice(0, 80);
      if (name && await persist(sampleId, name) && !original) openSingleChargeMaker(sampleId);
    };
    const feedbackPanel = get("[data-charge-feedback]");
    let feedbackScope = "base", feedbackChannel = "process", feedbackTime = 0;
    let feedbackPlayback;
    function renderFeedback() {
      if (!feedbackPanel) return;
      cancelAnimationFrame(feedbackPlayback);
      const scopes = { base: config, item: preset, stage };
      const target = scopes[feedbackScope];
      const scoped = target.feedback?.[feedbackChannel];
      const tracks = scoped ?? shared.chargeFeedbackTracks(config, itemIndex, stageIndex, feedbackChannel, {base:1,item:2,stage:3}[feedbackScope]);
      const process = feedbackChannel === "process";
      feedbackPanel.replaceChildren();
      const node = (tag, label, parent = feedbackPanel) => {
        const element = document.createElement(tag);
        if (label) element.textContent = label;
        parent.append(element);
        return element;
      };
      function select(parent, label, values, value, onChange) {
        const wrapper = node("label", label,parent);
        const input = node("select", "",wrapper);
        for (const [key,title] of Object.entries(values)) input.add(new Option(title,key));
        input.value = value;
        input.onchange = () => onChange(input.value);
        return input;
      }
      function button(parent, title, action) {
        const control = node("button",title,parent);
        control.type = "button";
        control.className = "mini-btn";
        control.onclick = action;
        return control;
      }
      function save(tracks) {
        (target.feedback ||= {})[feedbackChannel] = tracks;
        showStatus();
      }
      select(feedbackPanel,"编辑范围",{ base:"样例基础",item:"当前条",stage:"当前轮" },feedbackScope,value => {
        feedbackScope=value; reset(); renderFeedback();
      });
      select(feedbackPanel,"反馈序列",{ process:"过程 · 逻辑进度",lowWorst:"完全不足",low:"不足",lowNear:"差一点",pass:"完美",passCenter:"非常完美",
        highNear:"过头一点",high:"过头",highFar:"严重过头" },
        feedbackChannel,value => { feedbackChannel=value; feedbackTime=0; reset(); renderFeedback(); });
      const cuts = { ...shared.feedbackCutDefaults, ...stage.feedbackCuts };
      const cutPanel = node("details");
      node("summary","调整当前轮的反馈分档",cutPanel);
      for (const [first,last,title] of [["lowFirst","lowLast","不足区"],["passFirst","passLast","完美区"],["highFirst","highLast","过头区"]]) {
        for (const [key,boundary] of [[first,"第一分界"],[last,"第二分界"]]) {
          const control = node("input","",node("label",title+" · "+boundary+"（%）",cutPanel));
          Object.assign(control,{type:"number",min:0,max:100,step:1,value:cuts[key]});
          control.oninput = () => {
            const value=Number(control.value), next={...cuts,[key]:value};
            control.setCustomValidity(next[first] < next[last] ? "" : "第一分界必须小于第二分界");
            if (!control.validity.valid || control.value==="") return;
            Object.assign(cuts,next);
            stage.feedbackCuts={...cuts};
            showStatus(); inspectAll();
          };
        }
      }
      node("small", scoped ? "此范围使用独立轨道" : "继承上级轨道");
      if (scoped && feedbackScope !== "base") button(feedbackPanel,"恢复继承",() => {
        delete target.feedback[feedbackChannel]; reset(); renderFeedback();
      });
      const max = process ? 100 : Math.max(3,...tracks.map(track => track.at + track.duration));
      const slider = node("input");
      slider.type="range"; slider.max=max; slider.step=process ? .1 : .01; slider.value=feedbackTime;
      slider.setAttribute("aria-label",process ? "阶段进度" : "结果时间");
      const timeLabel = node("output");
      function preview(list, time, inspect = false) {
        feedbackTime=time;
        slider.value=time;
        timeLabel.textContent=time.toFixed(2)+(process ? "%" : " 秒");
        const landing = process ? time : shared.chargeFeedbackPreviewLanding(stage,feedbackChannel);
        const move = inspect && get("[data-place]").checked ? (index,x,y) => {
          const updated = structuredClone(target.feedback?.[feedbackChannel] ?? tracks);
          updated[index].x = x; updated[index].y = y;
          save(updated);
          inspectAll();
        } : null;
        trial.previewFeedback(itemIndex,stageIndex,feedbackChannel,time,list,inspect,move,landing);
      }
      function inspectAll() {
        const latest=target.feedback?.[feedbackChannel] ?? tracks;
        reset(true);
        preview(latest,Number(slider.value),true);
      }
      get("[data-place]").onchange = () => {
        if (!get('[data-panel="feedback"]').hidden) inspectAll();
        else reset(true);
      };
      slider.oninput = () => { cancelAnimationFrame(feedbackPlayback); preview(target.feedback?.[feedbackChannel] ?? tracks,Number(slider.value)); };
      function play(list, from=0, end=max) {
        reset();
        cancelAnimationFrame(feedbackPlayback);
        const start=performance.now();
        function tick(now) {
          if (!feedbackPanel.isConnected || get('[data-panel="feedback"]').hidden) { reset(); return; }
          const value=Math.min(end,from+(now-start)/1000*(process ? 35 : 1));
          preview(list,value);
          if (value<end) feedbackPlayback=requestAnimationFrame(tick);
        }
        feedbackPlayback=requestAnimationFrame(tick);
      }
      button(feedbackPanel,"播放整段",() => play(target.feedback?.[feedbackChannel] ?? tracks));
      button(feedbackPanel,"停止预览",() => { cancelAnimationFrame(feedbackPlayback); reset(); });
      button(feedbackPanel,"添加轨道",() => {
        save([...structuredClone(target.feedback?.[feedbackChannel] ?? tracks),{ effect:process ? "glow" : "text", target:"screen", ease:"smooth",
          from:process ? 0 : 1, to:process ? 12 : 0, at:0,duration:.7,fadeIn:0,fadeOut:0,x:50,y:36,size:28,layer:5,
          color:"#ffd478",text:"漂亮！",font:"sans-serif",stroke:0,strokeColor:"#000000",shadow:"none",
          start:{ref:"absolute",value:0},end:{ref:"absolute",value:100} }]);
        renderFeedback();
        feedbackPanel.querySelector("details:last-of-type").open = true;
      });
      const effects={move:"位移",shake:"衰减震动",scale:"缩放",rotate:"旋转",fade:"透明度",glow:"发光",color:"颜色",ring:"圆环",overlay:"画面覆盖",text:"文字"};
      tracks.forEach((track,index) => {
        const row=node("details");
        row.className="charge-mechanism-card";
        node("summary",(index+1)+" · "+effects[track.effect],row);
        const change=(key,value) => {
          const revised=structuredClone(target.feedback?.[feedbackChannel] ?? tracks);
          revised[index][key]=value;
          save(revised);
          cancelAnimationFrame(feedbackPlayback);
          const selected = revised[index];
          const from = process ? shared.chargeFeedbackBoundary(selected.start,stage) : selected.at;
          const end = process ? shared.chargeFeedbackBoundary(selected.end,stage) : selected.at + selected.duration;
          const time = feedbackTime > from && feedbackTime < end ? feedbackTime : (from + end) / 2;
          slider.max = process ? 100 : Math.max(3,...revised.map(entry => entry.at+entry.duration));
          preview(revised,time,true);
        };
        select(row,"效果",effects,track.effect,value => { change("effect",value); renderFeedback(); feedbackPanel.querySelectorAll(".charge-mechanism-card")[index].open=true; });
        select(row,"目标",{meter:"整条",fill:"已填充部分",cursor:"前沿指示线",low:"不足区",pass:"刚好区",high:"过头区",button:"按钮",screen:"游戏画面"},track.target,value => change("target",value));
        select(row,"变化曲线",{linear:"线性",smooth:"平滑"},track.ease,value => change("ease",value));
        function field(label,key,type="number",bounds={}) {
          const wrapper=node("label",label,row);
          const input=node("input","",wrapper); input.type=type; input.value=track[key] ?? 0;
          Object.assign(input,bounds);
          input.oninput=() => { if(input.validity.valid && (input.value!=="" || type==="text")) change(key,type==="number"||type==="range" ? Number(input.value) : input.value); };
          return input;
        }
        if (process) {
          for (const [key,title] of [["start","起点"],["end","终点"]]) {
            let boundary={...track[key]};
            const actual=node("output","",row);
            const refresh=() => { actual.textContent=title+" → "+shared.chargeFeedbackBoundary(boundary,stage).toFixed(2)+"%"; };
            select(row,title+"参照",{absolute:"阶段百分比",low:"刚好区入口 × 比例",high:"刚好区出口 × 比例"},boundary.ref,value => {
              boundary={...boundary,ref:value}; change(key,boundary); refresh();
            });
            const input=node("input","",node("label",title+"比例（%）",row));
            Object.assign(input,{type:"number",min:0,max:300,step:.1,value:boundary.value});
            input.oninput=() => { if (input.validity.valid && input.value!=="") {
              boundary={...boundary,value:Number(input.value)}; change(key,boundary); refresh();
            } };
            refresh();
          }
        } else {
          field("开始（秒）","at","number",{min:0,max:60,step:.01});
          field("开始时间轴","at","range",{min:0,max:60,step:.01});
          field("持续（秒）","duration","number",{min:.01,max:30,step:.01});
        }
        field("淡入（秒）","fadeIn","number",{min:0,max:30,step:.01});
        field("淡出（秒）","fadeOut","number",{min:0,max:30,step:.01});
        field("起始值","from","number",{step:.01}); field("结束值","to","number",{step:.01});
        field("颜色","color","color");
        if (["text","ring"].includes(track.effect)) {
          node("small","开启布局编辑后，在预览中拖动定位。",row);
          field("大小（px）","size","number",{min:1,step:1}); field("层级","layer","number",{step:1});
        }
        if (track.effect==="text") {
          const fonts = { "sans-serif":"系统黑体", "Microsoft YaHei":"微软雅黑", "SimHei":"黑体", "SimSun":"宋体",
            "KaiTi":"楷体", "serif":"系统衬线", "monospace":"等宽" };
          if (track.font && !Object.hasOwn(fonts,track.font)) fonts[track.font] = "已有字体 · " + track.font;
          select(row,"字体",fonts,track.font || "sans-serif",value => change("font",value));
          field("文字","text","text");
          field("阴影（CSS）","shadow","text");
          field("描边（px）","stroke","number",{min:0,step:.1}); field("描边色","strokeColor","color");
        }
        button(row,"单独预览",() => {
          const current=(target.feedback?.[feedbackChannel] ?? tracks)[index];
          const from=process ? shared.chargeFeedbackBoundary(current.start,stage) : current.at;
          const end=process ? shared.chargeFeedbackBoundary(current.end,stage) : from+current.duration;
          play([current],from,end);
        });
        button(row,"删除轨道",() => {
          save((target.feedback?.[feedbackChannel] ?? tracks).filter((_,i) => i!==index)); reset(); renderFeedback();
        });
      });
      timeLabel.textContent=Number(slider.value).toFixed(2)+(process ? "%" : " 秒");
      if (!get('[data-panel="feedback"]').hidden) inspectAll();
    }
    selectPart("curve");
    showKeys();
    plot();
    showStatus();
  }

  function openExportMenu() {
    showModal({
      kicker: "EXPORT",
      title: "导出",
      sub: "工程包给别人继续编辑；Netlify 包用于拖拽发布。",
      narrow: true,
      body:
        '<div class="pause-actions" style="display:grid;gap:8px">' +
        '<button class="pause-btn" data-export-act="project"><b>导出工程 .zip</b><span>PROJECT</span></button>' +
        '<button class="pause-btn" data-export-act="demo"><b>导出可玩 Demo</b><span>PLAYABLE</span></button>' +
        '<button class="pause-btn" data-export-act="netlify"><b>生成 Netlify 压缩包</b><span>NETLIFY</span></button>' +
        "</div>" +
        '<p class="setting-hint" style="margin-top:10px">工程包包含 project.json；Netlify 包可直接拖到 app.netlify.com/drop。</p>',
    });
    $$("[data-export-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.exportAct;
        closeModal();
        if (act === "project") exportProject();
        else if (act === "demo") exportDemo();
        else exportDemo("netlify");
      });
    });
  }

  function openBuildModal() {
    const issues = getIssues();
    const errors = issues.filter((i) => i.severity === "error").length;
    showModal({
      kicker: "BUILD",
      title: "生成 Web 构建",
      sub: "原型模拟：校验、manifest、拷贝、打包。不会写入真实文件。",
      body:
        '<div class="build-summary">' +
        "<div><span>节点</span><b>" + P.nodes.length + "</b></div>" +
        "<div><span>视频</span><b>" + P.assets.filter((a) => a.type === "video").length + "</b></div>" +
        "<div><span>错误</span><b>" + errors + "</b></div>" +
        "<div><span>输出</span><b>dist/site.zip</b></div></div>" +
        '<div class="build-progress"><i id="build-fill"></i></div>' +
        '<p id="build-status" class="save-hint" style="color:var(--faint);font-size: calc(9px * var(--editor-font-scale, 1));line-height:1.8">' +
        (errors ? "仍有 " + errors + " 个错误；真实构建会阻断，原型可继续演示。" : "准备就绪。") + "</p>" +
        '<div class="modal-actions"><button class="ghost-btn" data-modal-close>取消</button>' +
        '<button class="build-btn" id="start-build" style="flex:0 0 auto">开始构建</button></div>',
    });
    const start = $("#start-build");
    if (start) start.addEventListener("click", runBuildSimulation);
  }

  function runBuildSimulation() {
    const fill = $("#build-fill");
    const status = $("#build-status");
    const btn = $("#start-build");
    if (!fill || !status || !btn) return;
    btn.disabled = true;
    btn.textContent = "构建中…";
    const steps = ["校验剧情图…", "生成 media manifest…", "收集素材…", "写入构建目录…", "完成"];
    let i = 0;
    fill.style.width = "10%";
    const timer = setInterval(() => {
      i += 1;
      fill.style.width = Math.min(100, 10 + i * 22) + "%";
      status.textContent = steps[Math.min(i, steps.length - 1)];
      if (i >= 4) {
        clearInterval(timer);
        state.builds.unshift({
          version: "0.1.1",
          time: "2026-10-27 01:20",
          target: "Web",
          status: "已发布",
          hash: Math.random().toString(16).slice(2, 8),
        });
        status.textContent = "构建完成（原型）。真实版本会输出 zip。";
        btn.textContent = "完成";
        toast("构建完成 · 0.1.1");
        if (state.view === "build") renderBuild();
      }
    }, 420);
  }

  // ------------------------------------------------------------- playtest

  function defaultFlags() {
    const flags = {};
    (P.fields || []).forEach((field) => {
      flags[field.id] = field.default != null ? field.default : field.type === "number" ? 0 : field.type === "boolean" ? false : "";
    });
    return flags;
  }

  function playtestNext(node) {
    if (!node || node.type !== "scene" || !node.next) return null;
    if (!conditionMatches(node.nextCondition, state.playtest.flags)) return null;
    return getNode(node.next);
  }

  function capturePlaytestFrame(video) {
    if (!video) return null;
    try {
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth || 640;
      canvas.height = video.videoHeight || 360;
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.86);
    } catch (_) {
      return null;
    }
  }

  function holdPlaytestFrame(video) {
    const stage = $(".pt-stage");
    const frame = capturePlaytestFrame(video);
    if (!stage || !frame) return null;
    const rect = stage.getBoundingClientRect();
    const hold = document.createElement("div");
    hold.className = "pt-frame-hold" + (video.classList.contains("is-portrait") ? " is-portrait" : "");
    hold.style.left = rect.left + "px";
    hold.style.top = rect.top + "px";
    hold.style.width = rect.width + "px";
    hold.style.height = rect.height + "px";
    hold.style.backgroundImage = 'url("' + frame + '")';
    document.body.appendChild(hold);
    return hold;
  }

  function releasePlaytestHold(hold) {
    if (!hold) return;
    hold.remove();
  }

  function playtestNodeTargets(node) {
    const targets = [];
    if (node.next) targets.push(node.next);
    if (node.trueNext) targets.push(node.trueNext);
    if (node.falseNext) targets.push(node.falseNext);
    if (node.defaultNext) targets.push(node.defaultNext);
    ((node.choice && node.choice.options) || []).forEach((option) => option.target && targets.push(option.target));
    (node.cases || []).forEach((item) => item.next && targets.push(item.next));
    if (node.returnTo) targets.push(node.returnTo);
    return targets;
  }

  function playtestSceneGraph() {
    const trail = (state.playtest && state.playtest.trail) || [];
    const path = state.playtest ? pathFromEntry(state.playtest.nodeId) : [];
    path.forEach((id) => {
      const node = getNode(id);
      if (node && node.type === "scene") playtestVisited.add(id);
    });
    savePlaytestVisited();
    const visited = new Set(playtestVisited);
    const scenes = [...playtestVisited].filter((id) => {
      const node = getNode(id);
      return node && node.type === "scene";
    });
    const edges = [];
    scenes.forEach((sceneId) => {
      const found = [];
      const seen = new Set();
      const walk = (id) => {
        if (!id || seen.has(id)) return;
        seen.add(id);
        const node = getNode(id);
        if (!node) return;
        if (node.type === "scene" || node.type === "ending" || node.type === "branch_end") {
          if (node.type === "scene" && visited.has(id) && id !== sceneId) found.push(id);
          return;
        }
        playtestNodeTargets(node).forEach(walk);
      };
      const node = getNode(sceneId);
      if (node) playtestNodeTargets(node).forEach(walk);
      found.forEach((to) => {
        if (!edges.some((edge) => edge.from === sceneId && edge.to === to)) edges.push({ from: sceneId, to });
      });
    });
    const start = path.find((id) => {
      const node = getNode(id);
      return node && node.type === "scene";
    }) || scenes[0];
    const depth = new Map(start ? [[start, 0]] : []);
    const queue = start ? [start] : [];
    while (queue.length) {
      const id = queue.shift();
      edges.filter((edge) => edge.from === id).forEach((edge) => {
        if (!depth.has(edge.to)) {
          depth.set(edge.to, depth.get(id) + 1);
          queue.push(edge.to);
        }
      });
    }
    scenes.forEach((id) => {
      if (!depth.has(id)) depth.set(id, Math.max(0, ...depth.values()) + 1);
    });
    const ordered = scenes.slice().sort((a, b) => {
      const da = depth.get(a) || 0;
      const db = depth.get(b) || 0;
      if (da !== db) return da - db;
      return (getNode(a).title || a).localeCompare(getNode(b).title || b);
    });
    return { scenes: ordered, edges, depth };
  }

  function renderPlaytestTree(node, expanded) {
    const panel = $("#pt-story-tree");
    if (!panel) return;
    const graph = playtestSceneGraph();
    const currentPath = pathFromEntry(state.playtest.nodeId);
    const currentSceneId = [...currentPath].reverse().find((id) => {
      const item = getNode(id);
      return item && item.type === "scene";
    });
    const currentDepth = currentSceneId != null ? graph.depth.get(currentSceneId) : null;
    const all = graph.scenes.filter((id) => currentDepth == null || (graph.depth.get(id) || 0) <= currentDepth);
    const maxDepth = all.length ? Math.max(...all.map((id) => graph.depth.get(id) || 0)) : 0;
    const firstVisibleDepth = expanded ? 0 : Math.max(0, maxDepth - 2);
    const visibleIds = all.filter((id) => (graph.depth.get(id) || 0) >= firstVisibleDepth);
    const visible = new Set(visibleIds);
    const depthValues = visibleIds.map((id) => graph.depth.get(id) || 0);
    const minDepth = depthValues.length ? Math.min(...depthValues) : 0;
    const maxVisibleDepth = depthValues.length ? Math.max(...depthValues) : 0;
    const rows = new Map();
    visibleIds.forEach((id) => {
      const depth = graph.depth.get(id) || 0;
      if (!rows.has(depth)) rows.set(depth, []);
      rows.get(depth).push(id);
    });
    const mobileTree = window.innerWidth < 700;
    const cardW = mobileTree ? 138 : 176;
    const cardH = mobileTree ? 56 : 62;
    const gapX = mobileTree ? 34 : 58;
    const gapY = mobileTree ? 16 : 24;
    const width = (maxVisibleDepth - minDepth + 1) * (cardW + gapX);
    const maxRows = Math.max(1, ...[...rows.values()].map((list) => list.length));
    const height = maxRows * (cardH + gapY);
    const positions = new Map();
    visibleIds.forEach((id) => {
      const depth = graph.depth.get(id) || 0;
      const list = rows.get(depth) || [];
      positions.set(id, {
        x: (depth - minDepth) * (cardW + gapX),
        y: list.indexOf(id) * (cardH + gapY) + (height - list.length * (cardH + gapY)) / 2,
      });
    });
    const edgeHtml = graph.edges.filter((edge) => visible.has(edge.from) && visible.has(edge.to)).map((edge) => {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) return "";
      const sx = from.x + cardW;
      const sy = from.y + cardH / 2;
      const ex = to.x;
      const ey = to.y + cardH / 2;
      const mid = sx + (ex - sx) / 2;
      return '<path class="story-edge" d="M ' + sx + " " + sy + " C " + mid + " " + sy + ", " + mid + " " + ey + ", " + ex + " " + ey + '"></path>';
    }).join("");
    const currentNode = state.playtest && state.playtest.nodeId;
    const nodesHtml = visibleIds.map((id) => {
      const item = getNode(id);
      const pos = positions.get(id);
      const current = id === currentNode;
      return '<button class="story-node' + (current ? " is-current" : "") + '" type="button" data-pt-tree-jump="' + esc(id) + '" style="left:' + pos.x + "px;top:" + pos.y + "px;width:" + cardW + "px;height:" + cardH + 'px">' +
        '<span class="story-node-index">' + (current ? "CURRENT · SCENE" : "SCENE") + "</span><b>" + esc(item.title?.trim() || "未命名节点") + "</b></button>";
    }).join("");
    const more = !expanded && all.length > 3
      ? '<button class="story-tree-more" type="button" data-pt-tree-expand>显示全部 ' + all.length + ' 个已抵达节点</button>'
      : "";
    panel.innerHTML =
      '<div class="pt-story-tree-card"><p class="deadend-kicker">' + (node.type === "ending" ? "ENDING" : "BRANCH END") + "</p>" +
      '<h3>' + esc(node.type === "ending" ? "结局 · " + (node.title?.trim() || "未命名节点") : "已抵达的剧情树") + "</h3>" +
      '<p class="pt-tree-hint">从左到右是时间轴；同一时间的不同分支自上而下排列。默认显示最近 3 个节点；点击节点回到那里。</p>' +
      '<div class="story-tree-canvas" style="width:' + width + "px;height:" + height + 'px">' +
      '<svg class="story-tree-edges" width="' + width + '" height="' + height + '">' + edgeHtml + "</svg>" +
      nodesHtml + "</div>" + more +
      '<button class="story-tree-more" type="button" data-pt-tree-close>退出试玩</button></div>';
    panel.hidden = false;
  }

  function showPlaytestTree(node, expanded) {
    renderPlaytestTree(node, Boolean(expanded));
  }

  function showPlaytestDeadend() {
    const overlay = $("#pt-deadend");
    if (overlay) overlay.hidden = false;
  }

  function returnPlaytest() {
    if (!state.playtest) return;
    const choiceId = state.playtest.lastChoice;
    const scene = choiceId ? previousNodeFor(choiceId) : null;
    const target = scene || getNode(P.meta.settings.entry) || P.nodes[0];
    if (!target) return;
    state.playtest.nodeId = target.id;
    renderPlaytest();
  }

  function advancePlaytest(node, video) {
    const next = playtestNext(node);
    if (!next) {
      state.playtestAdvancing = false;
      return;
    }
    state.playtestAdvancing = true;
    const hold = holdPlaytestFrame(video);
    state.playtest.nodeId = next.id;
    renderPlaytest();
    const nextVideo = $("#pt-video");
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      state.playtestAdvancing = false;
      releasePlaytestHold(hold);
    };
    if (nextVideo) {
      nextVideo.addEventListener("playtest-frame-ready", release, { once: true });
    } else {
      setTimeout(release, 120);
    }
  }

  function openPlaytest() {
    if (!P.nodes.length) {
      toast("先添加至少一个剧情节点");
      return;
    }
    const start = state.selectedNode || P.meta.settings.entry || P.nodes[0].id;
    const queue = [start];
    const visited = new Set();
    let hasChoice = false;
    while (queue.length && !hasChoice) {
      const id = queue.pop();
      if (visited.has(id)) continue;
      visited.add(id);
      const node = getNode(id);
      if (!node) continue;
      hasChoice = node.type === "choice";
      queue.push(...playtestNodeTargets(node));
    }
    if (hasChoice || affectionCharacters().length ||
      P.nodes.some((node) => node.type === "qte" || node.affectionEvents?.length || node.journalEvents?.length ||
        (node.choice && ((node.choice.timerEnabled ?? Number(node.choice.timeout) > 0) ||
          node.choice.options?.some((option) => option.position))))) {
      openLocalDemo(start);
      return;
    }
    const seeded = playtestTrailFor(start);
    state.playtest = { nodeId: start, flags: defaultFlags(), hops: 0, lastChoice: seeded.lastChoice, trail: seeded.trail };
    renderPlaytest();
  }

  function renderPlaytest() {
    if (!state.playtest) return;
    let node = getNode(state.playtest.nodeId);
    if (!node) return;
    if (!state.playtest.trail) state.playtest.trail = [];
    if (!state.playtest.trail.includes(node.id)) state.playtest.trail.push(node.id);
    markPlaytestVisited(node.id);
    if (node.type === "if" || node.type === "switch") {
      if ((state.playtest.hops = (state.playtest.hops || 0) + 1) > 50) {
        toast("逻辑节点循环，已停止");
        return;
      }
      let target = null;
      if (node.type === "if") {
        target = conditionMatches(node.condition, state.playtest.flags) ? node.trueNext : node.falseNext;
      } else {
        const hit = (node.cases || []).find((item) => conditionMatches(item.condition, state.playtest.flags));
        target = hit ? hit.next : node.defaultNext;
      }
      if (!target) {
        toast("逻辑节点没有可走的输出");
        return;
      }
      state.playtest.nodeId = target;
      renderPlaytest();
      return;
    }
    state.playtest.hops = 0;
    const clip = getClip(node);
    const ending = node.type === "ending" ? P.endings.find((e) => e.id === node.ending) : null;
    const options = (node.choice && node.choice.options) || [];
    const flags = state.playtest.flags;
    const lines = node.lines || [];
    const dialogueLines = lines.filter((line) => String(line.text || "").trim());
    const lastLine = dialogueLines[dialogueLines.length - 1];

    const previous = node.type === "choice" && !clip ? previousNodeFor(node.id) : null;
    const previousClip = previous ? getClip(previous) : null;
    const stageClip = clip || previousClip;
    const freezePrevious = !clip && Boolean(previousClip);
    const mediaPortrait = isPortraitMedia(stageClip);
    const mediaClass = mediaPortrait ? " is-portrait" : "";
    const stageMedia = clip && clip.file
      ? '<video id="pt-video" class="' + mediaClass.trim() + '" preload="auto" playsinline></video>'
      : freezePrevious && previousClip.file
      ? '<video id="pt-prev-video" class="' + mediaClass.trim() + '" src="' + esc(previousClip.file) + '" poster="' + esc(previousClip.poster || "") + '" muted playsinline></video>'
      : stageClip && stageClip.poster
      ? '<img class="' + mediaClass.trim() + '" src="' + esc(stageClip.poster) + '" alt="">'
      : '<div style="position:absolute;inset:0;background:radial-gradient(circle at 50% 40%,#17282d,#050a0c)"></div>';
    const transport = clip && clip.file
      ? '<div class="pt-transport"><button type="button" data-pt-ff>快进 +5s</button><button type="button" data-pt-skip>跳过</button></div>'
      : "";

    $("#modal-root").innerHTML =
      '<div class="playtest-overlay">' +
      '<div class="pt-top"><div class="pt-top-left"><b>试玩模式</b><span>假数据 · ' + esc(P.meta.title) + "</span></div>" +
      '<div class="pt-top-right"><button class="pt-close" data-pt-close>×</button></div></div>' +
      '<div class="pt-main"><div class="pt-stage-wrap"><div class="pt-stage">' + stageMedia + transport +
      '<span class="pt-node-label">' + esc(node.id) + " · " + esc(node.type.toUpperCase()) + " · " + fmt(durationOf(node)) + "s</span>" +
      '<div class="pt-deadend" id="pt-deadend" hidden><div><p>END OF PATH</p><h3>剧情到这里结束了</h3><button type="button" data-pt-return>返回</button></div></div>' +
      '<div class="pt-story-tree" id="pt-story-tree" hidden></div>' +
      (ending
        ? '<div class="pt-ending"><p class="rank">' + esc(ending.rank) + '</p><h2>' + esc(ending.title) + "</h2><p>" + esc(ending.desc) +
          '</p><button class="ghost-btn" data-pt-restart>重新开始</button></div>'
        : (lastLine
          ? '<div class="pt-subtitle">' + (lastLine.who ? "<small>" + esc(lastLine.who) + "</small>" : "") +
            "<p>" + esc(lastLine.text) + "</p></div>"
          : "") +
          (options.length
            ? '<div class="pt-choices">' + options.map((opt, i) => {
                const locked = !conditionMatches(opt.condition || opt.require, flags);
                return '<button class="pt-choice' + (locked ? " is-locked" : "") + '" data-pt-choice="' + i + '">' +
                  "<span style=\"color:var(--text);font-size:11px\">" + esc(opt.text) + "</span>" +
                  "<span>" + (locked ? esc((opt.condition && conditionSummary(opt.condition)) || (opt.require && opt.require.label) || "条件不足") : "→") + "</span></button>";
              }).join("") + "</div>"
            : "")) +
      "</div></div>" +
      '<aside class="pt-side"><h3>运行时状态</h3><div class="pt-node-info"><b>' + esc(node.title?.trim() || "未命名节点") + "</b><span>" + esc(node.id) + "</span></div>" +
      '<h3>变量 Flags</h3>' +
      Object.keys(flags).map((k) => '<div class="flag-row"><span>' + esc(k) + "</span><b>" + esc(flags[k]) + "</b></div>").join("") +
      '<div class="pt-actions">' +
      (Object.keys(flags).length
        ? Object.keys(flags).map((key) => '<button class="pt-action" data-pt-flag="' + esc(key) + '">' + esc(key) + " +1</button>").join("")
        : '<span class="setting-hint">项目还没有条件字段</span>') +
      '<button class="pt-action" data-pt-reset>重置试玩</button>' +
      '<button class="pt-action" data-pt-close>退出试玩</button></div>' +
      '<p style="margin:12px 0 0;font-size: calc(8px * var(--editor-font-scale, 1));line-height:1.8;color:var(--faint)">条件标注：' +
      esc(options.map((o) => (o.require ? o.require.label : "无")).join(" / ") || "无") +
      "</p></aside></div></div>";

    const video = $("#pt-video");
    if (video) {
      video.muted = false;
      video.volume = 1;
      const startAt = Number(node.in) || 0;
      const endAt = Math.max(startAt, Math.min(Number(node.out) || video.duration || 0, video.duration || Number(node.out) || 0));
      const play = () => video.play().catch(() => {});
      window.FMVDemoBuild.prepareVideoFrame(video, clip.file, startAt).then((ok) => {
        if (!video.isConnected) return;
        if (!ok && clip.poster) video.poster = clip.poster;
        video.dispatchEvent(new Event("playtest-frame-ready"));
        if (ok) play();
      });
      const finishScene = () => {
        if (node.type !== "scene" || state.playtestAdvancing) return;
        if (playtestNext(node)) advancePlaytest(node, video);
        else showPlaytestTree(node, false);
      };
      video.addEventListener("ended", finishScene);
      video.addEventListener("timeupdate", () => {
        if (endAt > 0 && video.currentTime >= endAt - 0.04) {
          video.pause();
          finishScene();
        }
      });
      const ff = $("[data-pt-ff]");
      if (ff) {
        ff.addEventListener("click", () => {
          if (!endAt) return;
          try { video.currentTime = Math.min(endAt - 0.05, video.currentTime + 5); } catch (_) {}
          play();
        });
      }
      const skip = $("[data-pt-skip]");
      if (skip) {
        skip.addEventListener("click", () => {
          if (!endAt) return;
          try { video.currentTime = Math.max(startAt, endAt - 2); } catch (_) {}
          play();
        });
      }
    }
    const previousVideo = $("#pt-prev-video");
    if (previousVideo && previousClip) {
      previousVideo.addEventListener("loadedmetadata", () => {
        const end = Math.min(
          Number(previousClip.duration) || previousVideo.duration || 0,
          Number(previous && previous.out) || previousVideo.duration || 0
        );
        try { previousVideo.currentTime = Math.max(0, end - 0.05); } catch (_) {}
        previousVideo.pause();
      }, { once: true });
    }
    if (node.type === "branch_end" || node.type === "ending") {
      showPlaytestTree(node, false);
    }
  }

  function compareValue(actual, op, expected) {
    const a = actual == null ? "" : actual;
    const b = expected == null ? "" : expected;
    if (op === "==") return String(a) === String(b);
    if (op === "!=") return String(a) !== String(b);
    if (op === "contains") return String(a).indexOf(String(b)) !== -1;
    const an = Number(a) || 0;
    const bn = Number(b) || 0;
    if (op === ">") return an > bn;
    if (op === ">=") return an >= bn;
    if (op === "<") return an < bn;
    if (op === "<=") return an <= bn;
    return false;
  }

  function conditionMatches(condition, flags) {
    if (!condition) return true;
    const rules = condition.rules || [];
    if (!rules.length) {
      const source = condition.expr || condition.label || "";
      const match = /([a-zA-Z_][\w]*)\s*(?:≥|>=)\s*(\d+)/.exec(source);
      if (match) return (Number(flags[match[1]]) || 0) >= Number(match[2]);
      return true;
    }
    const check = (rule) => compareValue(flags[rule.field], rule.op || "==", rule.value);
    return condition.mode === "any" ? rules.some(check) : rules.every(check);
  }

  function meetsRequire(require, flags) {
    if (!require) return true;
    return conditionMatches(require, flags);
  }

  function choosePlaytest(index) {
    if (!state.playtest) return;
    const node = getNode(state.playtest.nodeId);
    const option = node && node.choice && node.choice.options[index];
    if (!option) return;
    if (!conditionMatches(option.condition || option.require, state.playtest.flags)) {
      toast("条件不足：" + ((option.condition && conditionSummary(option.condition)) || (option.require && option.require.label) || ""));
      return;
    }
    Object.keys(option.add || {}).forEach((key) => {
      state.playtest.flags[key] = (Number(state.playtest.flags[key]) || 0) + Number(option.add[key] || 0);
    });
    Object.keys(option.set || {}).forEach((key) => {
      state.playtest.flags[key] = option.set[key];
    });
    state.playtest.lastChoice = node.id;
    if (option.target) {
      state.playtest.nodeId = option.target;
      renderPlaytest();
    }
  }

  // ------------------------------------------------------------- global events

  async function onGlobalClick(e) {
    const modalClose = e.target.closest("[data-modal-close]");
    if (modalClose) closeModal();

    const viewTab = e.target.closest("[data-view]");
    if (viewTab) switchView(viewTab.dataset.view);

    const action = e.target.closest("[data-action]");
    if (action) {
      const act = action.dataset.action;
      if (act === "validate") openValidate();
      else if (act === "validate-fix") {
        closeModal();
        toast("原型：真实版本会提供一键修复建议");
      } else if (act === "project-settings") openProjectSettings();
      else if (act === "journal-panel") setJournalPanelOpen($("#journal-panel").hidden);
      else if (act === "journal-collapse") {
        state.journalCatalog = null;
        renderJournalPanel();
        $('[data-action="journal-collapse"]')?.focus();
      }
      else if (act === "button-layout") {
        if (await saveProject()) window.FMVLayoutEditor.open(window.FMVDemoBuild.coverButtonLayout(P), (layout) => saveProjectSetting("buttonLayout", layout), mountWalletSettings, {
          list: () => P.assets.filter((asset) => asset.type === "video"),
          fallback: () => P.nodes.map(getClip).find((asset) => asset?.type === "video"),
          upload: async (file) => (await importVideos([file]))?.[0],
        });
      }
      else if (act === "playtest") openPlaytest();
      else if (act === "db-save") saveToDatabase();
      else if (act === "local-demo") openLocalDemo();
      else if (act === "export") openExportMenu();
      else if (act === "build") openBuildModal();
      else if (act === "gameplay-demo") openSingleChargeMaker();
      else if (act === "package-netlify") exportDemo("netlify");
      else if (act === "import-video-folder") bindVideoFolder();
      else if (act === "refresh-video-folder") bindVideoFolder(true);
      else if (act === "import-video") {
        const input = $("#video-upload");
        if (input) input.click();
      }
      else if (act === "add-node") openNodeMenu(action);
      else if (act === "undo" || act === "redo") toast("原型占位：撤销 / 重做栈待接入");
      else if (act === "zoom-in") zoomBy(1.14);
      else if (act === "zoom-out") zoomBy(0.88);
      else if (act === "fit") fitView();
      else if (act === "layout") toast("原型占位：自动布局会按章节重新排布");
      else if (act === "add-chapter") openChapterModal();
      else if (act === "delete-node") {
        const node = selectedNode();
        if (node) confirmDeleteNode(node);
      }
      return;
    }

    const ptClose = e.target.closest("[data-pt-close]");
    if (ptClose) {
      closeModal();
      return;
    }
    const ptRestart = e.target.closest("[data-pt-restart]");
    if (ptRestart) {
      const seeded = playtestTrailFor(P.meta.settings.entry);
      state.playtest = { nodeId: P.meta.settings.entry, flags: defaultFlags(), hops: 0, lastChoice: seeded.lastChoice, trail: seeded.trail };
      renderPlaytest();
      return;
    }
    const ptChoice = e.target.closest("[data-pt-choice]");
    if (ptChoice) {
      choosePlaytest(Number(ptChoice.dataset.ptChoice));
      return;
    }
    const ptReturn = e.target.closest("[data-pt-return]");
    if (ptReturn && state.playtest) {
      returnPlaytest();
      return;
    }
    const ptTreeJump = e.target.closest("[data-pt-tree-jump]");
    if (ptTreeJump && state.playtest) {
      state.playtest.nodeId = ptTreeJump.dataset.ptTreeJump;
      renderPlaytest();
      return;
    }
    const ptTreeExpand = e.target.closest("[data-pt-tree-expand]");
    if (ptTreeExpand && state.playtest) {
      showPlaytestTree(getNode(state.playtest.nodeId), true);
      return;
    }
    if (e.target.closest("[data-pt-tree-close]")) {
      closeModal();
      return;
    }
    const ptNext = e.target.closest("[data-pt-next]");
    if (ptNext && state.playtest) {
      const node = getNode(state.playtest.nodeId);
      if (node && node.next) {
        state.playtest.nodeId = node.next;
        renderPlaytest();
      }
      return;
    }
    const ptFlag = e.target.closest("[data-pt-flag]");
    if (ptFlag && state.playtest) {
      const key = ptFlag.dataset.ptFlag;
      state.playtest.flags[key] = (Number(state.playtest.flags[key]) || 0) + 1;
      renderPlaytest();
      return;
    }
    const ptReset = e.target.closest("[data-pt-reset]");
    if (ptReset) {
      const seeded = playtestTrailFor(P.meta.settings.entry);
      state.playtest = { nodeId: P.meta.settings.entry, flags: defaultFlags(), hops: 0, lastChoice: seeded.lastChoice, trail: seeded.trail };
      renderPlaytest();
      return;
    }

    const nextType = e.target.closest("[data-next-type]");
    if (nextType) {
      chooseNextType(nextType.dataset.nextType);
      return;
    }

    const addType = e.target.closest("[data-add-type]");
    if (addType) {
      addNode(addType.dataset.addType);
      return;
    }

    if (
      Date.now() - (state.nextMenuOpenedAt || 0) > 220 &&
      !e.target.closest("#next-type-menu") &&
      !e.target.closest('[data-act="new-next"]')
    ) {
      closeNextTypeMenu();
    }

    if (
      Date.now() - (state.menuOpenedAt || 0) > 220 &&
      !e.target.closest("#node-menu") &&
      !e.target.closest("[data-add-chapter-node]") &&
      !e.target.closest('[data-side-action="add-node"]') &&
      !e.target.closest('[data-action="add-node"]')
    ) {
      closeNodeMenu();
    }

    const replace = e.target.closest('[data-act="replace-version"]');
    if (replace) {
      const asset = getAsset(state.selectedAsset);
      if (asset?.type === "video") chooseReplacementVideo(null, asset);
    }
    const exportStyle = e.target.closest('[data-act="export-style"]');
    if (exportStyle) toast("原型：会生成 theme.json + CSS 变量");
  }

  function onModalClick(e) {
    if (e.target.classList && e.target.classList.contains("modal-backdrop")) closeModal();
  }

  function onKeyDown(e) {
    if (e.key === "Escape" && !$("#node-context-menu").hidden) {
      $("#node-context-menu").hidden = true;
      return;
    }
    if (e.key === "Escape") {
      if (state.connect) {
        clearConnection();
      } else if ($("#modal-root").innerHTML) {
        closeModal();
      } else {
        closeNodeMenu();
      }
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      clearTimeout(state.dirtyTimer);
      saveProject();
      toast("已保存到浏览器本地");
    }
  }
})();
