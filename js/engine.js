/**
 * FMV story engine: video timeline + timed subtitles + choices + conditions.
 *
 * Design notes:
 * - A node owns one video clip. `start`/`duration` let several nodes reuse
 *   different segments of the same file (no re-encoding needed).
 * - Subtitles are timestamped (`line.t`). Clicking advances to the next
 *   subtitle (seeks forward); the clip itself keeps playing.
 * - If a video is missing or cannot be decoded, the engine switches to a
 *   virtual clock ("fallback") so the whole story remains testable.
 */
(function (root) {
  "use strict";

  const L = root.FMVLogic;

  class FMVEngine {
    constructor(story, opts) {
      this.story = story;
      this.video = opts.video;
      this.audio = opts.audio;
      this.storage = opts.storage;
      this.settings = opts.settings || L.SETTINGS_DEFAULTS;
      this.onEvent = opts.onEvent || function () {};

      this.state = {
        nodeId: null,
        flags: this._defaultFlags(),
        history: [],
        playtime: 0,
        chapterId: null,
        startedAt: 0,
        trail: [],
        effectivePath: [],
        entries: Object.create(null),
      };

      this.node = null;
      this.lines = [];
      this.lineIndex = -1;
      this.nodeStart = 0;
      this.endLocal = 8;
      this.mode = "idle";
      this.paused = false;
      this.choiceOpen = false;
      this.choiceAnswered = false;
      this.finishedNode = false;
      this.skip = false;
      this.auto = false;

      this.bgm = null;
      this.fallbackElapsed = 0;
      this._playToken = 0;
      this._replaceVideo = opts.replaceVideo;
      this._preloadMode = ["off", "budget"].includes(opts.preloadMode) ? opts.preloadMode : "ranked";
      this._preloads = new Map();
      this._preloadAttempts = new Set();
      this._lastNow = performance.now();
      this._lastProgress = 0;
      this._skipAcc = 0;
      this._typing = false;

      this.canvas = document.createElement("canvas");
      this.canvas.width = 320;
      this.canvas.height = 180;

      this._onEnded = () => {
        if (this.mode === "video" && !this.choiceOpen && !this.finishedNode) this.finishNode();
      };
      this._onError = () => {
        if (this.mode === "video" && this.node && (!this.choiceOpen || this.railGroup && !this.railGroup.held) && !this.finishedNode) {
          this.scenePlaybackFailed = true;
          this._startFallback(this.video.currentTime || this.nodeStart);
          this.emit("videoerror", { node: this.node });
        }
      };
      this.video.addEventListener("ended", this._onEnded);
      this.video.addEventListener("error", this._onError);

      this._boundTick = this._tick.bind(this);
      this._raf = requestAnimationFrame(this._boundTick);
      this.setVolume();
    }

    emit(type, data) {
      try {
        this.onEvent(type, data || {});
      } catch (e) {
        console.error("engine event handler failed:", type, e);
      }
    }

    // ------------------------------------------------------------- lifecycle

    _defaultFlags() {
      const flags = {};
      (this.story.fields || []).forEach((field) => {
        flags[field.id] = field.default != null ? field.default : field.type === "number" ? 0 : field.type === "boolean" ? false : "";
      });
      flags.money = Number(this.story.wallet?.initial ?? flags.money) || 0;
      return flags;
    }

    startNew(startId) {
      this.journalUnlocked = new Set();
      this.state = {
        nodeId: null,
        flags: this._defaultFlags(),
        history: [],
        playtime: 0,
        chapterId: null,
        trail: [],
        effectivePath: [],
        entries: Object.create(null),
        startedAt: Date.now(),
      };
      this.auto = false;
      this.skip = false;
      this.storage.registerPlay();
      this.playNode(startId || this.story.start);
    }

    restore(snapshot) {
      if (!snapshot || !snapshot.nodeId) return false;
      this.state.flags = { ...this._defaultFlags(), ...L.clone(snapshot.flags || {}) };
      this.state.history = L.clone(snapshot.history || []);
      this.journalUnlocked = new Set(Array.isArray(snapshot.journalUnlocked) ? snapshot.journalUnlocked : []);
      this.state.trail = Array.isArray(snapshot.trail) ? snapshot.trail.filter((id) => Object.hasOwn(this.story.nodes, id)) : [];
      this.state.effectivePath = (Array.isArray(snapshot.effectivePath) ? L.clone(snapshot.effectivePath) :
        this.state.trail.map((id) => ({ id }))).filter((entry) => entry && Object.hasOwn(this.story.nodes, entry.id));
      this.state.entries = Object.assign(Object.create(null), snapshot.entries || {});
      this.state.playtime = Number(snapshot.playtime) || 0;
      this.state.chapterId = snapshot.chapter || null;
      this.auto = false;
      this.skip = false;
      this.playNode(snapshot.nodeId, {
        resume: { lineIndex: snapshot.lineIndex, time: snapshot.time, affectionApplied: snapshot.affectionApplied, sceneMoneyApplied: snapshot.sceneMoneyApplied },
      });
      return true;
    }

    canJumpToPath(index) {
      const entry = this.state.effectivePath?.[index];
      const snapshot = entry?.snapshot;
      return this.story.nodes[entry?.id]?.type === "scene" && snapshot?.flags &&
        ["journalUnlocked", "affectionApplied", "qteCompleted", "history"].every((key) => Array.isArray(snapshot[key])) &&
        typeof snapshot.sceneMoneyApplied === "boolean" && Object.hasOwn(snapshot, "sceneQteNext");
    }

    jumpToVisited(id, index = this.state.effectivePath?.findLastIndex((entry) => entry.id === id)) {
      if (!this.canJumpToPath(index)) return false;
      const entry = this.state.effectivePath[index];
      if (entry.id !== id) return false;
      const snapshot = L.clone(entry.snapshot);
      this.state.effectivePath.length = index + 1;
      this.state.flags = snapshot.flags;
      this.state.history = snapshot.history;
      this.journalUnlocked = new Set(snapshot.journalUnlocked);
      this.playNode(id, { rewind: snapshot });
      return true;
    }

    _releaseVideo(video) {
      video.pause();
      video.removeAttribute("src");
      delete video.dataset.src;
      video.load();
    }

    _discardPreloads(keepKey) {
      for (const [key, preload] of this._preloads) {
        if (key === keepKey) continue;
        this._preloads.delete(key);
        preload.controller.abort();
        this._releaseVideo(preload.video);
      }
    }

    suspendPreloading() {
      this._discardPreloads();
      this._preloadRetryAt = performance.now() + 1000;
    }

    _nextVideoCandidates() {
      const candidates = new Map();
      const visited = new Set([this.state.nodeId]);
      const visit = (id) => {
        if (!id || visited.has(id)) return;
        visited.add(id);
        const node = this.story.nodes[id];
        if (!node || node.type === "branch_end") return;
        if (node.video && node.type !== "qte") {
          const seek = Number(node.start) || 0;
          candidates.set(JSON.stringify([node.video, seek]), { source: node.video, seek });
          return;
        }
        if (node.type === "choice" || node.type === "qte") L.allNextTargets(node).forEach(visit);
      };

      const node = this.node;
      if (this._preloadMode === "ranked") visit(this._feedbackTarget);
      if (node.type === "choice") {
        if (node.timerEnabled ?? Number(node.timeout) > 0) visit(node.timeoutNext);
        for (const option of node.options || []) {
          if (L.evalCond(option.require, this.state.flags)) visit(option.next);
        }
      } else if (node.type === "qte") {
        L.allNextTargets(node).forEach(visit);
      } else if (node.type === "scene") {
        visit(this.sceneQteNext || L.resolveNext(node.next, this.state.flags));
        if (!this.sceneQteNext) {
          const routes = Array.isArray(node.next) ? node.next : [node.next];
          routes.forEach((route) => visit(route?.to));
        }
        for (const event of node.interactions || []) {
          if (!this.qteCompleted.has(event.id)) visit(event.id);
        }
      }
      return candidates;
    }

    _preloadNext() {
      if (!this._replaceVideo || this._preloadMode === "off" || this.finishedNode) return;
      const connection = navigator.connection;
      if (this.paused || document.hidden || connection?.saveData ||
          /^(slow-2g|2g)$/.test(connection?.effectiveType || "")) {
        this._discardPreloads();
        return;
      }
      if (performance.now() < (this._preloadRetryAt || 0)) return;
      const candidates = this._nextVideoCandidates();
      const strongConnection = connection?.type !== "cellular" &&
        connection?.effectiveType === "4g" && connection?.downlink >= 8;
      const framePixels = Math.max(this.video.videoWidth * this.video.videoHeight || 0,
        ...[...this._preloads.values()].map(({ video }) => video.videoWidth * video.videoHeight || 0));
      const limit = this._preloadMode === "ranked" && strongConnection && framePixels <= 1920 * 1080 ? 2 : 1;
      const keys = [...candidates.keys()].filter((key) => !this._preloadAttempts.has(key)).slice(0, limit);
      const nextKeys = new Set(keys);
      for (const [key, preload] of this._preloads) {
        if (nextKeys.has(key)) continue;
        this._preloads.delete(key);
        preload.controller.abort();
        this._releaseVideo(preload.video);
      }
      if (this.mode === "video" && !this.video.paused) {
        const time = this.video.currentTime;
        const until = Math.min(time + 2, this.nodeStart + this.endLocal, this.video.duration);
        const ranges = this.video.buffered;
        let buffered = false;
        for (let i = 0; i < ranges.length; i++) {
          if (ranges.start(i) <= time && ranges.end(i) >= until - 0.05) {
            buffered = true;
            break;
          }
        }
        if (!buffered || this.video.readyState < 3) {
          if (this._preloads.size) this.suspendPreloading();
          return;
        }
      } else if (!this.choiceOpen && !this.video.ended) {
        return;
      }

      if ([...this._preloads.values()].some((preload) => !preload.ready)) return;
      const key = keys.find((entry) => !this._preloads.has(entry));
      if (!key) return;
      const { source, seek } = candidates.get(key);
      const video = document.createElement("video");
      video.playsInline = true;
      video.preload = "auto";
      const controller = new AbortController();
      const preload = { video, controller, ready: false };
      this._preloads.set(key, preload);
      preload.result = window.FMVDemoBuild.prepareVideoFrame(video, source, seek, controller.signal);
      preload.result.then((ok) => {
        if (this._preloads.get(key) !== preload) return;
        if (ok) {
          preload.ready = true;
          video.preload = "none";
        } else {
          this._preloadAttempts.add(key);
          this._preloads.delete(key);
          this._releaseVideo(video);
        }
      });
    }

    async _usePreloadedVideo(source, seek, token) {
      const key = JSON.stringify([source, seek]);
      const preload = this._preloads.get(key);
      this._discardPreloads(key);
      if (!preload) return false;
      this._preloads.delete(key);
      let ready = preload.ready;
      if (!ready) {
        // Promote the existing request instead of restarting the same download.
        this._videoLoad = preload.controller;
        ready = await preload.result;
        if (this._videoLoad === preload.controller) this._videoLoad = null;
      }
      if (!ready || token !== this._playToken || preload.video.readyState < 2 || preload.video.error) {
        this._releaseVideo(preload.video);
        return false;
      }
      preload.video.preload = "auto";
      const previous = this.video;
      const video = preload.video;
      video.id = previous.id;
      video.className = previous.className;
      if (previous.hasAttribute("poster")) video.poster = previous.poster;
      previous.removeEventListener("ended", this._onEnded);
      previous.removeEventListener("error", this._onError);
      video.addEventListener("ended", this._onEnded);
      video.addEventListener("error", this._onError);
      this.video = video;
      this._replaceVideo(video);
      this._releaseVideo(previous);
      return true;
    }

    async playNode(id, opts) {
      opts = opts || {};
      const node = this.story.nodes[id];
      if (!node) {
        this.emit("error", { message: "节点不存在：" + id });
        return;
      }

      this.choiceMusicHandoff = this.pendingChoiceFade != null;
      this.videoFadeMs = this.pendingChoiceFade ?? 0;
      this.pendingChoiceFade = null;
      this._preloadAttempts.clear();
      this._feedbackTarget = null;
      const token = ++this._playToken;
      this._videoLoad?.abort();
      this._videoLoad = null;
      const wasChoiceOpen = this.choiceOpen;
      this._resetChoice();
      if (wasChoiceOpen) this.emit("choiceClosed", {});
      this.finishedNode = false;
      this.scenePlaybackFailed = false;
      this.paused = false;
      this.state.nodeId = id;
      if (!this.state.trail) this.state.trail = [];
      if (!this.state.trail.includes(id)) this.state.trail.push(id);
      if (!opts.resume || !Object.hasOwn(this.state.entries, id)) {
        this.state.entries[id] = L.clone(this.state.flags);
      }
      this.node = node;
      this.affectionApplied = new Set(opts.rewind?.affectionApplied || opts.resume?.affectionApplied || []);
      const restoredTime = Number(opts.resume?.time) - (Number(node.start) || 0);
      this.qteCompleted = new Set(opts.rewind?.qteCompleted || (node.interactions || [])
        .filter((event) => event.at < restoredTime - 0.001).map((event) => event.id));
      this.activeSceneQte = null;
      this.sceneMoneyApplied = Boolean(opts.rewind?.sceneMoneyApplied ?? opts.resume?.sceneMoneyApplied);
      this.sceneQteNext = opts.rewind?.sceneQteNext ?? null;
      this.state.effectivePath ||= [];
      if (!opts.rewind && (!opts.resume || this.state.effectivePath.at(-1)?.id !== id)) {
        const entry = { id };
        if (!opts.resume && node.type === "scene") entry.snapshot = {
          flags: L.clone(this.state.flags),
          history: L.clone(this.state.history),
          journalUnlocked: [...(this.journalUnlocked || [])],
          affectionApplied: [...this.affectionApplied],
          qteCompleted: [...this.qteCompleted],
          sceneMoneyApplied: this.sceneMoneyApplied,
          sceneQteNext: this.sceneQteNext,
        };
        this.state.effectivePath.push(entry);
      }
      this.lines = L.sortedLines(node);
      this.lineIndex = -1;
      this.nodeStart = Number(node.start) || 0;
      this.duration = Number(node.duration) || 8;
      this.endLocal = Math.max(0.4, this.duration - this.nodeStart);
      this._typing = false;
      this._lastNow = performance.now();

      const chapter = (this.story.chapters || []).find((c) => c.id === node.chapter);
      if (node.chapter && node.chapter !== this.state.chapterId) {
        this.state.chapterId = node.chapter;
        this.emit("chapter", { chapter: chapter, node: node });
      }

      if (node.type === "branch") {
        this._branchHops = (this._branchHops || 0) + 1;
        if (this._branchHops > 50) {
          this.emit("error", { message: "条件节点循环，已停止" });
          return;
        }
        const routed = L.resolveNext(node.next, this.state.flags);
        if (routed) this.playNode(routed);
        else this.emit("error", { message: "条件节点没有可继续的场景" });
        return;
      }
      this._branchHops = 0;

      const seen = this.storage.isNodeSeen(id);
      this.replayingNode = seen;
      if (this.skip && !seen && !this.settings.skipUnread) {
        this.setSkip(false);
        this.emit("toast", { text: "未读内容，已停止跳过" });
      }

      this.storage.markNodeSeen(id, node.video);
      this.emit("node", { node: node, id: id, seen: seen });

      if (node.bgm && node.bgm !== this.bgm) {
        this.bgm = node.bgm;
        this.audio.play(node.bgm, { fade: this.choiceMusicHandoff ? this.videoFadeMs : 900 });
      } else if (!node.bgm && this.bgm && !this.choiceMusicHandoff && !(node.type === "choice" && node.music) &&
          !(node.type === "qte" && node.qte?.music)) {
        this.bgm = null;
        this.audio.stop(900);
      }

      if (node.type === "branch_end") {
        this._discardPreloads();
        this.finishedNode = true;
        this.emit("branchEnd", { node: node, target: node.returnTo || null });
        return;
      }

      if (node.type === "qte") {
        this.choiceOpen = true;
        this.setSkip(false);
        this.video.pause();
        this._startFallback(0);
        this.emit("qte", { config: node.qte || {} });
        return;
      }

      if (!node.video) {
        if (node.type === "choice") {
          // A choice node has no playback timeline of its own. Keep the
          // previous scene's last frame and open the options immediately.
          this.duration = 0;
          this.endLocal = 0;
          this.nodeStart = 0;
          this._startFallback(0);
          this.emit("ready", { mode: "fallback" });
          this.openChoice();
          return;
        }
        this._startFallback(opts.resume?.time ?? this.nodeStart);
        this.emit("ready", { mode: "fallback" });
        return;
      }

      this.mode = "loading";
      const lineTime = opts.resume?.lineIndex >= 0 ? this.lines[opts.resume.lineIndex]?.t : null;
      const seek = Math.max(this.nodeStart, Math.min(this.nodeStart + this.endLocal,
        opts.resume?.time ?? (this.nodeStart + (lineTime || 0))));
      const candidate = this._preloads.get(JSON.stringify([node.video, seek]));
      this.emit("loading", { node, preload: candidate?.ready ? "ready" : candidate ? "pending" : "miss" });
      let ok = await this._usePreloadedVideo(node.video, seek, token);
      if (token !== this._playToken) return;
      if (!ok) {
        const load = new AbortController();
        this._videoLoad = load;
        ok = await window.FMVDemoBuild.prepareVideoFrame(this.video, node.video, seek, load.signal);
        if (this._videoLoad === load) this._videoLoad = null;
        if (token !== this._playToken) return;
      }

      if (!ok) {
        this.scenePlaybackFailed = true;
        this._startFallback(seek || this.nodeStart);
        this.emit("videoerror", { node: node });
        return;
      }

      this.mode = "video";
      this.videoFadeStarted = performance.now();
      this.video.muted = this.skip;
      this.video.playbackRate = 1;
      this.setVolume();
      this._applyResume(opts.resume);
      this._playVideo();
      this.emit("ready", { mode: "video" });
    }

    _applyResume(resume) {
      if (resume?.lineIndex >= 0 && this.lines[resume.lineIndex]) {
        this.lineIndex = resume.lineIndex;
        this._emitLine(resume.lineIndex, false);
      }
    }

    _playVideo() {
      const p = this.video.play();
      if (p && p.catch) {
        p.catch(() => {
          this.paused = true;
          this.emit("autoplayBlocked", {});
          this.emit("pause", { paused: true });
        });
      }
    }

    _startFallback(at) {
      this.mode = "fallback";
      this.fallbackElapsed = Math.max(this.nodeStart, at || this.nodeStart);
      try {
        this.video.pause();
      } catch (_) {}
      this.finishedNode = false;
      this.emit("fallback", { node: this.node });
    }

    // ------------------------------------------------------------- playback

    localTime() {
      if (this.mode === "video") {
        const t = this.video.currentTime || 0;
        return Math.max(0, Math.min(this.duration, t));
      }
      return Math.max(0, Math.min(this.duration, this.fallbackElapsed));
    }

    canFastForward() {
      return this.replayingNode && this.node && this.mode === "video" && !this.choiceOpen && !this.finishedNode;
    }

    fastForward() {
      if (!this.canFastForward()) return false;
      const current = this.localTime();
      const interaction = this.node.interactions?.find((item) => !this.qteCompleted.has(item.id));
      const nextInteraction = interaction ? this.nodeStart + Number(interaction.at) : Infinity;
      const nextChoice = this.node.type === "choice" && Number.isFinite(this.node.choiceAt)
        ? this.nodeStart + this.node.choiceAt : Infinity;
      const target = Math.min(current + 5, nextInteraction, nextChoice);
      if (target <= current) return false;
      this._seekAbs(target);
      return true;
    }

    _seekAbs(absTime) {
      const abs = Math.max(this.nodeStart, Math.min(this.nodeStart + this.endLocal, absTime));
      if (this.mode === "video") {
        try {
          this.video.currentTime = abs;
        } catch (_) {}
      } else if (this.mode === "fallback") {
        this.fallbackElapsed = abs;
      }
    }

    _isPlaying() {
      if (!this.node || this.finishedNode || this.choiceOpen) return false;
      if (this.mode === "video") return !this.video.paused && !this.video.ended;
      if (this.mode === "fallback") return !this.paused;
      return false;
    }

    _tick() {
      this._raf = requestAnimationFrame(this._boundTick);
      const now = performance.now();
      let dt = (now - this._lastNow) / 1000;
      this._lastNow = now;
      if (dt > 0.25) dt = 0.25;
      if (!this.node || this.mode === "loading" || (this.mode === "video" && this.video.seeking)) return;

      if (this.mode === "fallback" && !this.paused && (!this.choiceOpen || this.railGroup && !this.railGroup.held) && !this.finishedNode) {
        this.fallbackElapsed = Math.min(
          this.nodeStart + this.endLocal,
          this.fallbackElapsed + dt
        );
      }

      if (now >= (this._nextPreloadCheck || 0)) {
        this._nextPreloadCheck = now + 350;
        this._preloadNext();
      }

      if (this._isPlaying() && !this.paused) this.state.playtime += dt;

      const t = this.localTime();
      if (this.mode === "video" && this.node.type === "scene") this.setVolume(this.interactionVideoGain(t) * this.entryVideoGain());
      if (this.railGroup && !this.paused) {
        const elapsed = this.railGroupTime();
        this.applySceneAffection(this.railGroup.start - this.nodeStart + elapsed);
      }
      if (!this.paused && !this.choiceOpen && !this.finishedNode && ["video", "fallback"].includes(this.mode)) {
        if (this.node.type === "scene") this.cueUpcomingChoiceMusic(t);
        if (this.openSceneQte(t - this.nodeStart)) return;
        if (this._isPlaying()) this.applySceneAffection(t - this.nodeStart);
      }

      const idx = L.lineIndexAt(this.lines, t - this.nodeStart);
      if (idx > this.lineIndex) {
        this.lineIndex = idx;
        this._emitLine(idx, true);
      }

      if (
        this.node.type === "choice" &&
        !this.choiceOpen &&
        !this.choiceAnswered &&
        !this.finishedNode
      ) {
        const at =
          this.node.choiceAt != null
            ? this.node.choiceAt
            : this.endLocal - 0.05;
        if (t - this.nodeStart >= at) this.openChoice();
      }

      if (
        !this.choiceOpen &&
        !this.finishedNode &&
        t >= this.nodeStart + this.endLocal - 0.03
      ) {
        this.finishNode();
      }

      if (this.skip && !this.choiceOpen && !this.paused && !this.finishedNode) {
        this._skipAcc += dt;
        if (this._skipAcc >= 0.05) {
          this._skipAcc = 0;
          const next = t + 0.4;
          if (next >= this.nodeStart + this.endLocal - 0.05) this.finishNode();
          else this._seekAbs(next);
        }
      }

      if (now - this._lastProgress > 90) {
        this._lastProgress = now;
        this.emit("time", {
          t: t,
          local: t - this.nodeStart,
          duration: this.endLocal,
          progress: this.endLocal ? (t - this.nodeStart) / this.endLocal : 0,
        });
      }
    }

    _emitLine(index, addHistory) {
      const line = this.lines[index];
      if (!line) return;
      if (addHistory && line.text) {
        const last = this.state.history[this.state.history.length - 1];
        if (!last || last.text !== line.text || last.nodeId !== this.state.nodeId) {
          this.state.history.push({
            who: line.who || "",
            text: line.text,
            voice: line.voice || "",
            nodeId: this.state.nodeId,
            ts: Date.now(),
          });
          if (this.state.history.length > 300) this.state.history.splice(0, this.state.history.length - 300);
        }
      }
      this.emit("line", { line: line, index: index, nodeId: this.state.nodeId });
    }

    advance() {
      if (!this.node || this.choiceOpen || this.finishedNode || this.paused) return;
      const nextIndex = this.lineIndex + 1;
      if (nextIndex < this.lines.length) {
        const line = this.lines[nextIndex];
        const target = this.nodeStart + (line.t || 0);
        this._seekAbs(Math.max(target, this.localTime()));
        this.lineIndex = nextIndex;
        this._emitLine(nextIndex, true);
      } else {
        this.finishNode();
      }
    }

    railGroupTime() {
      const group = this.railGroup;
      if (!group) return null;
      if (!group.held) {
        const time = this.localTime();
        group.elapsed = Math.max(0, Math.min(group.end, time) - group.start);
        if (time >= group.end - 0.001 || this.video.ended && this.mode === "video") {
          group.held = true;
          group.elapsed = group.end - group.start;
          if (this.mode === "video") this.video.pause();
        }
      }
      return group.elapsed;
    }

    openSceneQte(elapsed) {
      const event = this.node.interactions?.find((item) => item.at <= elapsed + 0.001 && !this.qteCompleted.has(item.id));
      const qte = this.story.nodes[event?.id];
      if (!qte || this.choiceOpen) return false;
      this.applySceneAffection(event.at);
      if (event.at >= this.endLocal - 0.001) this.settleSceneMoney();
      this.activeSceneQte = event;
      this.choiceOpen = true;
      if (!this.state.trail.includes(event.id)) this.state.trail.push(event.id);
      this.setSkip(false);
      const delay = window.FMVDemoBuild.railGroupDelay(qte.qte);
      if (delay > 0) {
        const start = this.nodeStart + event.at;
        this.railGroup = { start, end: Math.min(start + delay, this.nodeStart + this.endLocal), elapsed: 0, held: false };
        this.emit("qte", { config: qte.qte });
        return true;
      }
      if (this.mode === "video") {
        this.emit("interactionSeeking", {});
        const token = this._playToken;
        const time = this.nodeStart + event.at;
        const load = new AbortController();
        this._videoLoad = load;
        window.FMVDemoBuild.prepareVideoFrame(this.video, this.node.video, time, load.signal).then((ok) => {
          if (this._videoLoad === load) this._videoLoad = null;
          if (token !== this._playToken || this.activeSceneQte !== event) return;
          if (!ok) {
            this.scenePlaybackFailed = true;
            this.mode = "fallback";
            this.fallbackElapsed = time;
          }
          this.emit("interactionSeekReady", { decoded: ok });
          this.emit("qte", { config: qte.qte || {} });
        });
      } else {
        this.fallbackElapsed = this.nodeStart + event.at;
        this.emit("qte", { config: qte.qte || {} });
      }
      return true;
    }

    applySceneJournal(elapsed) {
      this.journalUnlocked ||= new Set();
      for (const item of this.node.journalEvents || []) {
        if (!item.id || Number(item.at) > elapsed || this.journalUnlocked.has(item.id)) continue;
        this.journalUnlocked.add(item.id);
        this.emit("journal", { id: item.id });
      }
    }

    applySceneAffection(elapsed) {
      this.applySceneJournal(elapsed);
      for (const event of this.node.affectionEvents || []) {
        if (this.affectionApplied.has(event.id) || Number(event.at) > elapsed) continue;
        this.affectionApplied.add(event.id);
        this.state.flags = L.applyEffects(this.state.flags, { add: { [event.field]: event.delta } });
        if (Number(event.delta)) this.emit("affection", event);
      }
    }

    finishNode() {
      if (!this.node || this.finishedNode || this.choiceOpen || this.node.type === "qte") return;
      if (this.node.type === "scene" && this.openSceneQte(this.endLocal)) return;
      if (this.node.type === "choice" && !this.choiceAnswered) {
        if (!this.choiceOpen) this.openChoice();
        return;
      }
      this.finishedNode = true;
      this.setSkip(false);
      try {
        this.video.pause();
      } catch (_) {}

      if (this.scenePlaybackFailed && this.node.type === "ending") return;
      if (this.node.type === "ending") {
        const ending =
          (this.story.endings || []).find((e) => e.id === this.node.ending) || {
            id: this.node.ending,
            title: "未知结局",
            rank: "END",
            desc: "",
          };
        this.storage.unlockEnding(ending.id);
        this.emit("ending", { ending: ending, node: this.node });
        return;
      }

      if (this.node.type === "scene") this.applySceneAffection(this.endLocal);
      if (this.node.type === "scene") this.settleSceneMoney();
      const next = this.sceneQteNext || L.resolveNext(this.node.next, this.state.flags);
      if (next) this.playNode(next);
      else if (this.node.type === "scene" && !this.scenePlaybackFailed) {
        this._discardPreloads();
        this.emit("deadend", { node: this.node });
      }
      else if (this.scenePlaybackFailed) return;
      else this.emit("error", { message: "互动节点没有可继续的场景" });
    }

    settleSceneMoney() {
      const delta = this.node.moneyDelta;
      if (!delta || this.sceneMoneyApplied) return;
      this.sceneMoneyApplied = true;
      const balance = Number(this.state.flags.money ?? this.story.wallet?.initial ?? 0) + delta;
      this.state.flags.money = balance;
      this.emit("money", { delta, balance });
    }

    // -------------------------------------------------------------- choices

    openChoice() {
      if (!this.node || this.node.type !== "choice" || this.choiceOpen || this.choiceAnswered) return;
      this.choiceOpen = true;
      this.choiceAnswered = false;
      if (this.mode === "video") this.video.pause();
      this.setSkip(false);
      const options = (this.node.options || []).map((option, i) => ({
        index: i,
        text: option.text,
        id: option.id,
        treeTitle: option.treeTitle,
        position: option.position,
        hint: option.hint || "",
        locked: !L.evalCond(option.require, this.state.flags),
        lockText: option.lockText || "条件未满足",
      }));
      const entry = this.state.effectivePath.at(-1);
      if (entry?.id === this.state.nodeId) entry.options = options.map(({ text, index, id, treeTitle }) => ({ text, index, id, treeTitle }));
      this.emit("choice", {
        node: this.node,
        prompt: this.node.prompt || "",
        options: options,
        timeout: this.node.timeout || 0,
        timerEnabled: this.node.timerEnabled ?? Number(this.node.timeout) > 0,
        timerTrack: this.node.timerTrack,
        timerFill: this.node.timerFill,
        timerX: this.node.timerX, timerY: this.node.timerY,
        timerWidth: this.node.timerWidth, timerHeight: this.node.timerHeight,
        fadeIn: this.node.fadeIn, fadeOut: this.node.fadeOut,
        zoom: this.node.zoom,
        music: this.node.music,
        musicVolume: this.node.musicVolume,
        choiceStyle: this.node.choiceStyle || null,
      });
    }

    choose(index, automatic = false) {
      if (!this.choiceOpen || !this.node || !this.node.options) return false;
      const option = this.node.options[index];
      if (!option) return false;
      if (!L.evalCond(option.require, this.state.flags)) {
        this.emit("choiceLocked", { option: option, index: index });
        return false;
      }
      this._resetChoice();
      const entry = this.state.effectivePath.at(-1);
      if (entry?.id === this.state.nodeId) entry.selected = index;
      this.state.flags = L.applyEffects(this.state.flags, option);
      const prompt = this.node.prompt || "";
      this.state.history.push({
        choice: option.text,
        prompt: prompt,
        nodeId: this.state.nodeId,
        ts: Date.now(),
      });
      if (this.state.history.length > 300) this.state.history.splice(0, this.state.history.length - 300);
      this.emit("choiceMade", { option: option, index: index, flags: L.clone(this.state.flags), sound: this.node.sound, automatic });
      this.emit("choiceClosed", { videoHandoff: Boolean(option.next) });
      if (option.next) this.playNode(option.next);
      else this.finishNode();
      return true;
    }

    resumeSceneDuringFeedback() {
      const event = this.activeSceneQte;
      if (!event || !this.choiceOpen || this.mode !== "video" || this.paused ||
          event.at >= this.endLocal - 0.001 || this.video.ended) return;
      this.scenePlayingDuringFeedback = true;
      if (this.video.paused) {
        this.emit("interactionResume", {});
        this._playVideo();
      }
    }

    _qteDestination(qte, success, sourceIndex, outcome) {
      const source = qte.qte?.sources?.[sourceIndex];
      if (outcome === "overcharge") return qte.qte?.charge?.overNext;
      if (outcome === "timeout") return qte.qte?.gesture === "paint" ? qte.qte.paint?.timeoutNext : qte.qte?.timeoutNext || qte.failureNext;
      if (outcome === "idle") return qte.qte?.paint?.idleNext;
      return success ? (source ? source.next : qte.successNext) : qte.failureNext;
    }

    prioritizeQteResult(success, outcome) {
      const qte = this.activeSceneQte ? this.story.nodes[this.activeSceneQte.id] : this.node;
      if (!this.choiceOpen || qte?.type !== "qte") return;
      this._feedbackTarget = this._qteDestination(qte, success, undefined, outcome);
      if (this._feedbackTarget) this._preloadNext();
    }

    resolveQte(success, sourceIndex, outcome) {
      const event = this.activeSceneQte;
      const qte = event ? this.story.nodes[event.id] : this.node;
      if (!this.choiceOpen || qte?.type !== "qte" || this.paused) return;
      const next = this._qteDestination(qte, success, sourceIndex, outcome);
      this._feedbackTarget = null;
      if (event) {
        this.qteCompleted.add(event.id);
        if (next) this.sceneQteNext = next;
      }
      const cutOnSuccess = success && next && qte.qte?.gesture === "charge" && qte.qte.charge?.cutOnSuccess === true;
      const finishScene = event && (cutOnSuccess || event.at >= this.endLocal - 0.001 ||
        (this.mode === "video" && this.video.ended));
      this.activeSceneQte = null;
      this._resetChoice();
      this.emit("choiceClosed", { videoHandoff: Boolean(next || (event && this.mode === "video")),
        resumeVideo: Boolean(event && !finishScene && this.mode === "video") });
      if (event) {
        if (finishScene) this.finishNode();
        else if (this.mode === "video" && this.video.paused) {
          this.emit("interactionResume", {});
          this._playVideo();
        }
      } else if (next) {
        this.playNode(next);
      } else {
        this.finishedNode = true;
        this.emit("error", { message: "请将互动节点绑定到场景或连接后续场景" });
      }
    }

    timeoutChoice() {
      if (!this.choiceOpen || !this.node) return;
      const node = this.node;
      if (node.timeoutNext) {
        this._resetChoice();
        this.emit("choiceClosed", { videoHandoff: true });
        this.emit("toast", { text: "时间到。" });
        this.playNode(node.timeoutNext);
        return;
      }
      const options = node.options || [];
      const available = options.map((option, index) => ({ option, index }))
        .filter(({ option }) => L.evalCond(option.require, this.state.flags));
      const preferred = available.find(({ option }) => node.defaultOptionId && option.id === node.defaultOptionId);
      let idx = preferred?.index ?? -1;
      if (idx < 0 && available.length) {
        idx = available[0].index;
        let shortest = Infinity;
        for (const { option, index } of available) {
          const distance = this.maxNodesToStoryTree(option.next, L.applyEffects(this.state.flags, option));
          if (distance < shortest) {
            shortest = distance;
            idx = index;
          }
        }
      }
      if (idx >= 0) this.choose(idx, true);
      else {
        this._resetChoice();
        this.choiceAnswered = true;
        this.emit("choiceClosed", {});
        this.finishNode();
      }
    }

    maxNodesToStoryTree(start, flags) {
      const hasTimeout = (qte) => Number(qte?.timeout) > 0 ||
        (qte?.gesture === "tap" && qte.targets?.some((target) => Number(target.wait) > 0));
      const path = new Set();
      const visit = (id, currentFlags) => {
        const node = this.story.nodes[id];
        if (!node || path.has(id)) return Infinity;
        if (node.type === "branch_end" || node.type === "ending") return 1;

        path.add(id);
        let remaining;
        if (node.type === "choice") {
          const options = (node.options || []).filter((option) => L.evalCond(option.require, currentFlags));
          remaining = options.length
            ? Math.max(...options.map((option) => visit(option.next, L.applyEffects(currentFlags, option))))
            : Infinity;
        } else if (node.type === "qte") {
          const sources = node.qte?.gesture === "drag" ? node.qte.sources : null;
          remaining = sources?.length ? Math.max(...sources.map((source) => visit(source.next, currentFlags))) :
            visit(node.successNext, currentFlags);
          if (node.qte?.failOnMiss || hasTimeout(node.qte)) {
            remaining = Math.max(remaining, visit(node.failureNext, currentFlags));
          }
          if (hasTimeout(node.qte)) remaining = Math.max(remaining, visit(node.qte?.timeoutNext, currentFlags));
          if (node.qte?.gesture === "charge") remaining = Math.max(remaining, visit(node.failureNext, currentFlags), visit(node.qte.charge?.overNext, currentFlags));
          if (node.qte?.gesture === "paint") {
            remaining = Math.max(remaining, visit(node.qte.paint?.timeoutNext, currentFlags));
            if (Number(node.qte.paint?.idleTimeout) > 0) remaining = Math.max(remaining, visit(node.qte.paint?.idleNext, currentFlags));
          }
        } else {
          let nextFlags = node.moneyDelta && node.type === "scene"
            ? { ...currentFlags, money: Number(currentFlags.money ?? this.story.wallet?.initial ?? 0) + node.moneyDelta }
            : currentFlags;
          for (const event of node.affectionEvents || []) {
            if (Number(event.at) <= Math.max(0.4, (Number(node.duration) || 8) - (Number(node.start) || 0))) {
              nextFlags = L.applyEffects(nextFlags, { add: { [event.field]: event.delta } });
            }
          }
          const next = L.resolveNext(node.next, nextFlags);
          let exits = new Set([next]);
          const interactions = node.interactions || [];
          for (const event of interactions) {
            const qte = this.story.nodes[event.id];
            if (!qte) continue;
            const sources = qte.qte?.gesture === "drag" ? qte.qte.sources : null;
            const outcomes = sources?.length ? sources.map((source) => source.next) : [qte.successNext];
            if (qte.qte?.failOnMiss || hasTimeout(qte.qte)) outcomes.push(qte.failureNext);
            if (hasTimeout(qte.qte)) outcomes.push(qte.qte?.timeoutNext);
            if (qte.qte?.gesture === "charge") outcomes.push(qte.failureNext, qte.qte.charge?.overNext);
            if (qte.qte?.gesture === "paint") {
              outcomes.push(qte.qte.paint?.timeoutNext);
              if (Number(qte.qte.paint?.idleTimeout) > 0) outcomes.push(qte.qte.paint?.idleNext);
            }
            exits = new Set(outcomes.filter(Boolean).concat(outcomes.some((target) => !target) ? [...exits] : []));
          }
          remaining = interactions.length + Math.max(...[...exits].map((target) => target ? visit(target, nextFlags) : 0));
        }
        path.delete(id);
        return remaining + 1;
      };
      return visit(start, flags);
    }

    _resetChoice() {
      this.railGroup = null;
      this.scenePlayingDuringFeedback = false;
      this.choiceOpen = false;
      this.choiceAnswered = false;
    }

    // ------------------------------------------------------------ transport

    setPaused(paused) {
      if (this.paused === paused) return;
      this.paused = paused;
      if (paused) {
        try {
          this.video.pause();
        } catch (_) {}
      } else if (this.mode === "video" && (!this.choiceOpen || this.scenePlayingDuringFeedback || this.railGroup && !this.railGroup.held) && !this.finishedNode) {
        this._playVideo();
      }
      this.emit("pause", { paused: this.paused });
    }

    pause() {
      this.setPaused(true);
    }

    resume() {
      this.setPaused(false);
    }

    setSkip(on) {
      on = Boolean(on);
      if (this.skip === on) return;
      if (on && this.node) {
        const seen = this.storage.isNodeSeen(this.state.nodeId);
        if (!seen && !this.settings.skipUnread) {
          this.emit("toast", { text: "未读内容，无法跳过" });
          return;
        }
      }
      this.skip = on;
      try {
        this.video.muted = on;
      } catch (_) {}
      if (!on) this.setVolume();
      this.emit("skip", { on: on });
    }

    setAuto(on) {
      this.auto = Boolean(on);
      this.emit("auto", { on: this.auto });
    }

    stop() {
      this._discardPreloads();
      this._playToken++;
      this._videoLoad?.abort();
      this._videoLoad = null;
      this.finishedNode = true;
      this.choiceOpen = false;
      this.choiceAnswered = false;
      this.node = null;
      this.mode = "idle";
      this.paused = false;
      this.skip = false;
      this.auto = false;
      try {
        this.video.pause();
        this.video.removeAttribute("src");
        delete this.video.dataset.src;
        this.video.load();
        this.video.muted = false;
      } catch (_) {}
    }

    upcomingInteractionMusic() {
      const interaction = this.node.interactions?.find((entry) => !this.qteCompleted.has(entry.id));
      if (interaction) return { config: this.story.nodes[interaction.id]?.qte, at: this.nodeStart + Number(interaction.at) };
      const next = this.story.nodes[this.sceneQteNext || L.resolveNext(this.node.next, this.state.flags)];
      return { config: next?.type === "choice" ? next : next?.qte, at: this.nodeStart + this.endLocal };
    }

    cueUpcomingChoiceMusic(time) {
      const { config: next, at } = this.upcomingInteractionMusic();
      if (!next?.music) return;
      const duration = Math.max(0, Math.min(10, Number(next.fadeIn ?? 0.5)));
      const remaining = at - time;
      if (duration > 0 && remaining <= duration) {
        this.audio.play(next.music, {
          fade: Math.max(0, remaining * 1000),
          volume: Math.max(0, Math.min(100, Number(next.musicVolume ?? 70))) / 100,
        });
      }
    }

    interactionVideoGain(time) {
      if (this.choiceOpen && this.activeSceneQte) {
        const config = this.story.nodes[this.activeSceneQte.id]?.qte;
        return config?.music && !this.scenePlayingDuringFeedback ? 0 : 1;
      }
      const { config, at } = this.upcomingInteractionMusic();
      const fade = Math.max(0, Math.min(10, Number(config?.fadeIn ?? 0.5)));
      return config?.music && fade ? Math.max(0, Math.min(1, (at - time) / fade)) : 1;
    }

    entryVideoGain() {
      return this.videoFadeMs > 0 ? Math.min(1, (performance.now() - this.videoFadeStarted) / this.videoFadeMs) : 1;
    }

    setVolume(gain = this.entryVideoGain()) {
      const s = this.settings || {};
      const v = Math.max(0, Math.min(1, (s.master || 0) * (s.voice || 0) * gain));
      try {
        if (this.video.volume !== v) this.video.volume = v;
      } catch (_) {}
    }

    updateSettings(settings) {
      this.settings = settings;
      this.setVolume();
    }

    // --------------------------------------------------------------- save/io

    snapshot(thumb) {
      const line = this.lines[this.lineIndex];
      const chapter = (this.story.chapters || []).find((c) => c.id === this.state.chapterId);
      return {
        nodeId: this.state.nodeId,
        lineIndex: this.lineIndex,
        time: this.localTime(),
        flags: L.clone(this.state.flags),
        affectionApplied: [...(this.affectionApplied || [])],
        journalUnlocked: [...(this.journalUnlocked || [])],
        sceneMoneyApplied: this.sceneMoneyApplied,
        history: this.state.history.slice(-180),
        trail: this.state.trail.slice(),
        entries: L.clone(this.state.entries),
        effectivePath: L.clone(this.state.effectivePath),
        playtime: Math.round(this.state.playtime),
        chapter: this.state.chapterId || null,
        chapterTitle: chapter ? chapter.title : "",
        sceneTitle: this.node ? this.node.sceneTitle || "" : "",
        preview: line
          ? (line.who ? line.who + "：" : "") + line.text
          : this.node
          ? this.node.prompt || (chapter ? chapter.desc : "")
          : "",
        thumb: thumb || this.captureThumb(),
      };
    }

    captureThumb() {
      try {
        if (this.mode === "video" && this.video.videoWidth > 0) {
          const ctx = this.canvas.getContext("2d");
          ctx.drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
          return this.canvas.toDataURL("image/jpeg", 0.7);
        }
      } catch (_) {}
      return this.node && this.node.poster ? this.node.poster : "";
    }

    debugState() {
      return {
        nodeId: this.state.nodeId,
        chapter: this.state.chapterId,
        flags: L.clone(this.state.flags),
        lineIndex: this.lineIndex,
        mode: this.mode,
        skip: this.skip,
        auto: this.auto,
        paused: this.paused,
        choiceOpen: this.choiceOpen,
      };
    }

    destroy() {
      this._discardPreloads();
      cancelAnimationFrame(this._raf);
      this.video.removeEventListener("ended", this._onEnded);
      this.video.removeEventListener("error", this._onError);
    }
  }

  root.FMV = root.FMV || {};
  root.FMV.Engine = FMVEngine;
})(typeof globalThis !== "undefined" ? globalThis : this);
