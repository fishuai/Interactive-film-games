/**
 * 本地 Demo 同源桥。
 *
 * 用法：在 Demo 地址后加 ?local=1
 * 编辑器保存的工程在 localStorage；本地视频在 IndexedDB。
 * 本文件把编辑器工程转成 FMV_STORY，并替换本地视频为 Blob URL。
 *
 * 本机默认启用。独立导出包含 data/story.js，直接使用打包剧情。
 */
(function () {
  "use strict";

  if (window.FMV_STORY) return;
  const params = new URLSearchParams(window.location.search);
  const force = params.get("local");
  if (force === "0") return;
  const localHost = ["127.0.0.1", "localhost", "::1"].indexOf(window.location.hostname) !== -1;
  if (force !== "1" && !localHost) return;
  if (!window.FMVDemoBuild) return;

  const KEY = "fmv.editor.project.v1";
  const DB_NAME = "fmv.editor.media";
  const STORE = "files";

  window.FMV_LOCAL_PROJECT_READY = (async () => {
    const usable = (project) => project?.meta && Array.isArray(project.nodes);
    let snapshot;
    try { snapshot = JSON.parse(window.localStorage.getItem(KEY)); } catch (_) {}
    let project = params.get("snapshot") === "1" && usable(snapshot) ? snapshot : null;

    // Ordinary local access prefers Oracle; editor preview uses its fresh snapshot.
    try {
      if (!project) {
        const response = await fetch("/api/project", { cache: "no-store" });
        if (response.ok) project = await response.json();
      }
    } catch (_) {
      /* static hosting / DB offline: use local snapshot */
    }

    if (!usable(project)) project = snapshot;
    if (!usable(project)) return null;

    let story;
    try {
      const params = new URLSearchParams(location.search);
      const testing = params.get("snapshot") === "1" && params.has("playtestNode");
      window.FMVDemoBuild.restoreChapterAssignments(project);
      if (!testing && !params.has("layoutPreview")) project = window.FMVDemoBuild.releaseProject(project);
      story = window.FMVDemoBuild.buildStory(project);
    } catch (_) {
      return null;
    }

    window.FMV_STORY = story;
    window.FMV_LOCAL_PROJECT = project;
    await hydrateVideos(project, story);
    return story;
  })();

  async function openDB() {
    return new Promise((resolve, reject) => {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function readBlob(id) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(id);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function hydrateVideos(projectData, storyData) {
    const urls = new Map();
    for (const asset of projectData.assets || []) {
      if (!asset.local) continue;
      try {
        const blob = await readBlob(asset.id);
        if (!blob) continue;
        const url = URL.createObjectURL(blob);
        urls.set(asset.id, url);
        const path = window.FMVDemoBuild.mediaPath(asset);
        urls.set(path, url);
      } catch (_) {
        /* 单个视频失败不影响剧情 */
      }
    }

    Object.values(storyData.nodes || {}).forEach((node) => {
      if (node.video && urls.has(node.video)) node.video = urls.get(node.video);
      const paint = node.qte?.paint;
      if (paint?.background && urls.has(paint.background)) paint.background = urls.get(paint.background);
    });
    if (storyData.menu && storyData.menu.video && urls.has(storyData.menu.video)) {
      storyData.menu.video = urls.get(storyData.menu.video);
    }
    return storyData;
  }
})();
