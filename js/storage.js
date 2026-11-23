/**
 * localStorage persistence: settings, save slots, unlocks, chapter checkpoints.
 * Everything is namespaced per game id so several demos can share one origin.
 */
(function (root) {
  "use strict";

  const L = root.FMVLogic;

  function createStorage(gameId) {
    const NS = "fmv." + gameId + ".v1";
    const META_KEY = NS + ".meta";
    const SETTINGS_KEY = NS + ".settings";
    const SLOT_PREFIX = NS + ".slot.";

    const memory = Object.create(null); // fallback when localStorage is unavailable
    let available = true;
    try {
      const probe = NS + ".probe";
      root.localStorage.setItem(probe, "1");
      root.localStorage.removeItem(probe);
    } catch (_) {
      available = false;
    }

    function rawGet(key) {
      if (!available) return memory[key] == null ? null : memory[key];
      try {
        return root.localStorage.getItem(key);
      } catch (_) {
        return memory[key] == null ? null : memory[key];
      }
    }

    function rawSet(key, value) {
      memory[key] = value;
      if (!available) return { ok: true, memory: true };
      try {
        root.localStorage.setItem(key, value);
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e && e.name === "QuotaExceededError" ? "存储空间已满" : "无法写入本地存储" };
      }
    }

    function rawRemove(key) {
      delete memory[key];
      if (!available) return;
      try {
        root.localStorage.removeItem(key);
      } catch (_) {
        /* ignore */
      }
    }

    function readJSON(key, fallback) {
      const raw = rawGet(key);
      if (!raw) return L.clone(fallback);
      try {
        const parsed = JSON.parse(raw);
        return parsed == null ? L.clone(fallback) : parsed;
      } catch (_) {
        return L.clone(fallback);
      }
    }

    function writeJSON(key, value) {
      try {
        return rawSet(key, JSON.stringify(value));
      } catch (e) {
        return { ok: false, error: "序列化失败" };
      }
    }

    function defaultMeta() {
      return {
        v: 1,
        endings: {},
        videos: {},
        nodes: {},
        chapters: {},
        playCount: 0,
        firstPlay: 0,
        lastPlay: 0,
        totalPlaytime: 0,
      };
    }

    function getMeta() {
      const meta = readJSON(META_KEY, defaultMeta());
      return Object.assign(defaultMeta(), meta, {
        endings: (meta && meta.endings) || {},
        videos: (meta && meta.videos) || {},
        nodes: (meta && meta.nodes) || {},
        chapters: (meta && meta.chapters) || {},
      });
    }

    function patchMeta(patch) {
      const meta = getMeta();
      Object.assign(meta, patch);
      return writeJSON(META_KEY, meta);
    }

    function getSettings() {
      const saved = readJSON(SETTINGS_KEY, {});
      const merged = Object.assign({}, L.SETTINGS_DEFAULTS, saved);
      // clamp numbers so a hand-edited save cannot break the mixer
      merged.master = clamp01(merged.master);
      merged.bgm = clamp01(merged.bgm);
      merged.sfx = clamp01(merged.sfx);
      merged.voice = clamp01(merged.voice);
      merged.textSpeed = Math.max(0, Math.min(120, Number(merged.textSpeed) || 0));
      merged.autoDelay = Math.max(400, Math.min(6000, Number(merged.autoDelay) || 1600));
      merged.subtitleScale = Math.max(0.8, Math.min(1.4, Number(merged.subtitleScale) || 1));
      return merged;
    }

    function saveSettings(patch) {
      const next = Object.assign(getSettings(), patch || {});
      writeJSON(SETTINGS_KEY, next);
      return next;
    }

    function clamp01(v) {
      const n = Number(v);
      if (!Number.isFinite(n)) return 0;
      return Math.max(0, Math.min(1, n));
    }

    function slotKey(slot) {
      return SLOT_PREFIX + slot;
    }

    function saveSlot(slot, snapshot) {
      const data = Object.assign({}, snapshot, {
        v: 1,
        slot: slot,
        ts: Date.now(),
      });
      return writeJSON(slotKey(slot), data);
    }

    function loadSlot(slot) {
      const data = readJSON(slotKey(slot), null);
      if (!data || !data.nodeId) return null;
      return data;
    }

    function deleteSlot(slot) {
      rawRemove(slotKey(slot));
    }

    function listSlots() {
      return L.SLOT_IDS.map(function (slot) {
        return { slot: slot, data: loadSlot(slot) };
      });
    }

    function latestSlot() {
      let best = null;
      listSlots().forEach(function (entry) {
        if (!entry.data) return;
        if (!best || (entry.data.ts || 0) > (best.data.ts || 0)) best = entry;
      });
      return best;
    }

    function markNodeSeen(nodeId, videoSrc) {
      const meta = getMeta();
      const now = Date.now();
      let dirty = false;
      if (nodeId && !meta.nodes[nodeId]) {
        meta.nodes[nodeId] = now;
        dirty = true;
      }
      if (videoSrc && !meta.videos[videoSrc]) {
        meta.videos[videoSrc] = now;
        dirty = true;
      }
      if (dirty) writeJSON(META_KEY, meta);
    }

    function unlockEnding(endingId) {
      if (!endingId) return;
      const meta = getMeta();
      if (!meta.endings[endingId]) {
        meta.endings[endingId] = Date.now();
        writeJSON(META_KEY, meta);
      }
    }

    function isNodeSeen(nodeId) {
      return Boolean(getMeta().nodes[nodeId]);
    }

    function isVideoUnlocked(src) {
      return Boolean(getMeta().videos[src]);
    }

    function isEndingUnlocked(id) {
      return Boolean(getMeta().endings[id]);
    }

    function saveChapter(chapterId, snapshot) {
      if (!chapterId) return;
      const meta = getMeta();
      if (meta.chapters[chapterId]) return;
      meta.chapters[chapterId] = Object.assign({}, snapshot, { ts: Date.now() });
      writeJSON(META_KEY, meta);
    }

    function getChapter(chapterId) {
      return getMeta().chapters[chapterId] || null;
    }

    function registerPlay() {
      const meta = getMeta();
      const now = Date.now();
      meta.playCount = (meta.playCount || 0) + 1;
      if (!meta.firstPlay) meta.firstPlay = now;
      meta.lastPlay = now;
      writeJSON(META_KEY, meta);
    }

    function addPlaytime(seconds) {
      if (!seconds || seconds < 1) return;
      const meta = getMeta();
      meta.totalPlaytime = (meta.totalPlaytime || 0) + Math.round(seconds);
      writeJSON(META_KEY, meta);
    }

    function resetAll() {
      const keys = [];
      if (available) {
        for (let i = 0; i < root.localStorage.length; i++) {
          const key = root.localStorage.key(i);
          if (key && key.indexOf(NS) === 0) keys.push(key);
        }
      }
      keys.forEach(rawRemove);
      Object.keys(memory).forEach(function (key) {
        if (key.indexOf(NS) === 0) delete memory[key];
      });
    }

    function exportAll() {
      const payload = { game: gameId, exportedAt: Date.now(), saves: {}, meta: getMeta(), settings: getSettings() };
      L.SLOT_IDS.forEach(function (slot) {
        const data = loadSlot(slot);
        if (data) payload.saves[slot] = data;
      });
      return JSON.stringify(payload, null, 2);
    }

    function importAll(json) {
      let payload;
      try {
        payload = JSON.parse(json);
      } catch (_) {
        return { ok: false, error: "文件不是合法的 JSON" };
      }
      if (!payload || typeof payload !== "object" || !payload.saves) {
        return { ok: false, error: "不是本游戏的存档文件" };
      }
      if (payload.game && payload.game !== gameId) {
        return { ok: false, error: "存档属于另一个游戏：" + payload.game };
      }
      if (payload.meta) writeJSON(META_KEY, Object.assign(defaultMeta(), payload.meta));
      if (payload.settings) writeJSON(SETTINGS_KEY, Object.assign(getSettings(), payload.settings));
      Object.keys(payload.saves).forEach(function (slot) {
        if (L.SLOT_IDS.indexOf(slot) === -1 && slot !== "auto") return;
        writeJSON(slotKey(slot), payload.saves[slot]);
      });
      return { ok: true };
    }

    return {
      namespace: NS,
      available: available,
      getMeta: getMeta,
      patchMeta: patchMeta,
      getSettings: getSettings,
      saveSettings: saveSettings,
      saveSlot: saveSlot,
      loadSlot: loadSlot,
      deleteSlot: deleteSlot,
      listSlots: listSlots,
      latestSlot: latestSlot,
      markNodeSeen: markNodeSeen,
      isNodeSeen: isNodeSeen,
      isVideoUnlocked: isVideoUnlocked,
      unlockEnding: unlockEnding,
      isEndingUnlocked: isEndingUnlocked,
      saveChapter: saveChapter,
      getChapter: getChapter,
      registerPlay: registerPlay,
      addPlaytime: addPlaytime,
      resetAll: resetAll,
      exportAll: exportAll,
      importAll: importAll,
      readJSON: readJSON,
      writeJSON: writeJSON,
    };
  }

  root.FMVStorage = { createStorage: createStorage };
})(typeof globalThis !== "undefined" ? globalThis : this);
