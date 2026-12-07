/**
 * UI shell for the FMV engine: menus, save/load, settings, backlog,
 * gallery, chapter select, ending cards, keyboard & touch controls.
 */
(async function () {
  "use strict";

  const params = new URLSearchParams(location.search);
  const previewPage = window.parent !== window ? params.get("layoutPreview") : null;
  const activity = previewPage ? { record() {} } : window.FMVActivity.create("demo");
  if (window.FMV_LOCAL_PROJECT_READY) await window.FMV_LOCAL_PROJECT_READY.catch(() => {});
  const story = window.FMV_STORY?.start || !previewPage ? window.FMV_STORY
    : window.FMVDemoBuild.buildStory({ nodes: [{ id: "preview", type: "scene", code: "场景预览" }] });
  if (!story || !story.start) {
    activity.record("error", "没有可试玩的工程");
    document.body.innerHTML =
      '<main style="padding:40px"><h1>没有可试玩的工程</h1><p>请从编辑器打开已有工程，或导出独立试玩包。</p><a href="editor-prototype/">返回编辑器</a></main>';
    return;
  }
  const L = window.FMVLogic;
  const journalItems = new Map(Object.values(story.nodes).flatMap((node) =>
    (node.journalEvents || []).map((item) => [item.id, item])));

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const esc = (value) =>
    String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[ch]));

  const cssUrl = (value) => String(value || "").replace(/["\\\n]/g, "");

  const requestedNode = params.get("playtestNode");
  const playtestNode = params.get("snapshot") === "1" && window.FMV_LOCAL_PROJECT &&
    Object.hasOwn(story.nodes, requestedNode) ? requestedNode : null;
  const storage = window.FMVStorage.createStorage(story.id + (previewPage ? ".layout-preview" : playtestNode ? ".playtest" : ""));
  let settings = storage.getSettings();
  const audio = new window.FMV.AudioBus();
  audio.apply(settings);
  const sfx = new window.FMV.Sfx();
  sfx.apply(settings);
  const voiceAudio = new Audio();
  voiceAudio.preload = "auto";

  const debugMode = /(?:\?|&)debug=1(?:&|$)/.test(location.search) ||
    storage.readJSON(storage.namespace + ".debug", false) === true;

  let engine = null;
  let currentScreen = "boot";
  let endingOpen = false;
  const modalStack = [];

  const ui = {
    typing: false,
    fullText: "",
    chars: 0,
    typeRaf: 0,
    autoTimer: 0,
    controlsTimer: 0,
    choiceRaf: 0,
    autosaveTimer: 0,
    toastTimer: 0,
    resumeAfterModal: false,
    lastFlushedPlaytime: 0,
    currentMode: "save",
    storyTreeTarget: null,
    storyTreeExpanded: false,
    storyTreeEnding: null,
  };

  const el = {};

  // ------------------------------------------------------------- scene index

  const sceneIndex = (() => {
    const seen = Object.create(null);
    const out = [];
    Object.keys(story.nodes).forEach((id) => {
      const node = story.nodes[id];
      if (!node.video || seen[node.video]) return;
      seen[node.video] = true;
      out.push({
        src: node.video,
        poster: node.poster || "",
        title: node.sceneTitle || id,
        nodeId: id,
      });
    });
    return out;
  })();

  const endingTotal = (story.endings || []).length;

  // =================================================================== boot

  function init() {
    activity.record("info", "Demo 已启动", story.title);
    cacheElements();
    if (story.menu?.poster) el.menuVideo.poster = story.menu.poster;
    if (story.menu?.video) el.menuVideo.src = story.menu.video;
    applyAppearance();
    bindGeneralEvents();
    bindEngine();
    el.menuVersion.textContent = story.version;
    el.menuSubtitle.textContent = story.subtitle;
    const titleEnEl = document.querySelector(".title-en");
    const titleCnEl = document.querySelector(".title-cn");
    if (titleEnEl && story.titleEn) titleEnEl.textContent = story.titleEn;
    if (titleCnEl && story.title) titleCnEl.textContent = story.title;
    document.title = story.title + " · 影游";
    if (debugMode) el.debugBadge.hidden = false;
    refreshMenu();
    el.app.classList.toggle("is-layout-preview", Boolean(previewPage));
    const layout = window.FMVButtonLayout.mount(el.app, story.buttonLayout);
    if (previewPage) {
      window.FMVLayoutPreview = layout;
      if (previewPage === "choice") {
        layout.previewChoice = (data, media) => {
          el.video.classList.toggle("is-portrait", Boolean(media.portrait));
          el.video.poster = media.poster || "";
          if (media.src && el.video.dataset.previewClip !== media.src) {
            el.video.dataset.previewClip = media.src;
            window.FMVDemoBuild.prepareVideoFrame(el.video, media.src, media.time);
          }
          onChoice(data);
          layout.set(story.buttonLayout || {});
          return [...el.choiceList.querySelectorAll(".choice-card")].map((button) => {
            const viewport = el.app.getBoundingClientRect();
            const rect = button.getBoundingClientRect();
            return { x: 100 * (rect.left - viewport.left + rect.width / 2) / viewport.width,
              y: 100 * (rect.top - viewport.top + rect.height / 2) / viewport.height,
              w: 100 * rect.width / viewport.width, h: 100 * rect.height / viewport.height };
          });
        };
      }
      if (previewPage === "interaction") {
        layout.testInteraction = async (config, poster, onResult, clip) => {
          hideChoice();
          el.video.poster = poster || "";
          el.video.classList.toggle("is-portrait", Boolean(clip?.portrait));
          engine.paused = false;
          const delay = window.FMVDemoBuild.railGroupDelay(config);
          let clock;
          let held = delay <= 0;
          if (clip?.src && config.gesture === "rail") {
            const ready = await window.FMVDemoBuild.prepareVideoFrame(el.video, clip.src, clip.start);
            if (!el.video.isConnected) return;
            if (ready) {
              if (!held) el.video.play().catch(() => {});
              clock = () => {
                const time = el.video.currentTime - clip.start;
                if (!held && (time >= delay - 0.001 || el.video.ended)) {
                  held = true;
                  el.video.pause();
                }
                return held ? delay : Math.max(0, time);
              };
            }
          }
          engine.resolveQte = (success, _source, outcome) => {
            const result = el.qteLayer.dataset.chargeResult || outcome || (success ? "success" : "failure");
            hideChoice();
            if (clock) el.video.play().catch(() => {});
            onResult(result);
          };
          onQte(config, clock);
        };
      }
      el.boot.remove();
      showLayoutPreview(previewPage);
      return;
    }
    window.__FMV__ = {
      engine: () => engine,
      storage: storage,
      story: story,
      settings: () => settings,
      jump: (id) => engine && engine.playNode(id),
      snapshot: () => (engine ? engine.snapshot() : null),
      playbackMetrics: () => playbackMetrics.map((sample) => ({ ...sample })),
    };
    setTimeout(() => {
      el.boot.classList.add("is-done");
      if (playtestNode) startNew(playtestNode);
      else showMenu();
      setTimeout(() => {
        if (el.boot && el.boot.parentNode) el.boot.parentNode.removeChild(el.boot);
      }, 1000);
    }, 900);
  }

  function showLayoutPreview(page) {
    if (["menu", "gallery", "chapters", "load", "settings", "help"].includes(page)) showMenu();
    else {
      setScreen("game");
      engine.node = story.nodes[story.start];
      engine.state.nodeId = story.start;
      if (engine.node.poster) {
        el.video.poster = engine.node.poster;
      }
    }
    if (page === "play") showPlayerControls(false);
    else if (page === "tree") {
      const scene = Object.values(story.nodes).filter((node) => node.type === "scene").at(-1);
      if (scene) {
        engine.state.nodeId = scene.id;
        const path = storyPathTo(scene.id);
        engine.state.effectivePath = (path.length ? path : [scene.id]).map((id, index) => {
          const node = story.nodes[id];
          if (node.type !== "choice") return { id };
          return {
            id,
            options: (node.options || []).map(({ text, treeTitle, id }, optionIndex) => ({ text, treeTitle, id, index: optionIndex })),
            selected: (node.options || []).findIndex((option) => option.next === path[index + 1]),
          };
        });
      }
      showStoryTree(engine.state.nodeId);
    } else if (page === "choice") {
      const choices = Object.values(story.nodes).filter((node) => node.type === "choice");
      const choice = choices.find((node) => node.timerEnabled) || choices[0];
      const options = choice?.options || [{ text: "选项 A" }, { text: "选项 B" }];
      onChoice({ ...choice, prompt: choice?.prompt || "请选择", options: options.map((option, index) => ({ ...option, index })) });
    } else if (page === "ending") {
      onEnding({ ending: story.endings[0] || { id: "preview", title: "结局预览" } });
    } else if (page === "save" || page === "load") openSave(page);
    else if (page === "pause") openPause();
    else if (page === "settings") openSettings();
    else if (page === "gallery") openGallery("endings");
    else if (page === "chapters") openChapters();
    else if (page === "backlog") openBacklog();
    else if (page === "help") openHelp();
  }

  function cacheElements() {
    el.app = $("#app");
    el.boot = $("#boot");
    el.menu = $("#screen-menu");
    el.game = $("#screen-game");
    el.menuVideo = $("#menu-video");
    el.menuVersion = $("#menu-version");
    el.menuSubtitle = $("#menu-subtitle");
    el.menuProgress = $("#menu-progress");
    el.continueBtn = $("#btn-continue");
    el.continueNote = $("#continue-note");
    el.loadNote = $("#load-note");
    el.chapterNote = $("#chapter-note");
    el.galleryNote = $("#gallery-note");
    el.video = $("#video");
    el.stage = $("#stage");
    el.stageFallback = $("#stage-fallback");
    el.fallbackImg = $("#fallback-img");
    el.fallbackText = $("#fallback-text");
    el.chapterKicker = $("#chapter-kicker");
    el.chapterName = $("#chapter-name");
    el.autosave = $("#autosave");
    el.debugBadge = $("#debug-badge");
    el.subtitle = $("#subtitle");
    el.subWho = $("#sub-who");
    el.subText = $("#sub-text");
    el.qteLayer = $("#qte-layer");
    el.qteTarget = $("#qte-target");
    el.qteDrop = $("#qte-drop");
    el.choiceLayer = $("#choice-layer");
    el.choicePrompt = $("#choice-prompt");
    el.choiceList = $("#choice-list");
    el.choiceTimer = $("#choice-timer");
    el.timerFill = $("#timer-fill");
    el.timerNum = $("#timer-num");
    el.progressFill = $("#progress-fill");
    el.autoBtn = $("#btn-auto");
    el.skipBtn = $("#btn-skip");
    el.playerControls = $("#player-controls");
    el.pcPause = $("#pc-pause");
    el.pcPlay = $("#pc-play");
    el.pcSkip = $("#pc-skip");
    el.pcForward = $("#pc-forward");
    el.loadingVeil = $("#loading-veil");
    el.autoplayVeil = $("#autoplay-veil");
    el.toast = $("#toast");
    el.modalRoot = $("#modal-root");
    el.endingRoot = $("#ending-root");
    el.deadendRoot = $("#deadend-root");
    el.clickLayer = $("#click-layer");
  }

  function bindEngine() {
    engine = new window.FMV.Engine(story, {
      video: el.video,
      preloadMode: params.get("preload"),
      replaceVideo(video) {
        el.video.replaceWith(video);
        el.video = video;
      },
      audio: audio,
      storage: storage,
      settings: settings,
      onEvent: onEngineEvent,
    });
  }

  // ================================================================ screens

  function setScreen(name) {
    currentScreen = name;
    if (name !== "game") cancelPlaybackMeasurement();
    el.app.dataset.screen = name;
    $("[data-game-pause]").hidden = name !== "game";
    $('[data-action="journal"]').hidden = true;
    updateJournalCount();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const menuOn = name === "menu";
    const gameOn = name === "game";
    el.menu.hidden = !menuOn;
    el.menu.classList.toggle("is-active", menuOn);
    el.game.hidden = !gameOn;
    el.game.classList.toggle("is-active", gameOn);
  }

  function showMenu() {
    clearTimeout(storyTreeTimer);
    $("[data-story-toggle]").hidden = true;
    releaseStageFrame();
    if (el.deadendRoot) el.deadendRoot.hidden = true;
    closeAllModals();
    ui.resumeAfterModal = false;
    hideEnding();
    hideChoice();
    hidePlayerControls();
    hideSubtitle();
    hideAutoplay();
    hideLoading();
    updateAutoUI(false);
    updateSkipUI(false);
    if (engine) engine.stop();
    audio.play(story.menu.bgm, { fade: 1200 });
    setScreen("menu");
    refreshMenu();
    try {
      el.menuVideo.currentTime = 0;
      el.menuVideo.play().catch(() => {});
    } catch (_) {}
    flushPlaytime();
  }

  function startNew(startId) {
    releaseStageFrame();
    if (el.deadendRoot) el.deadendRoot.hidden = true;
    closeAllModals();
    ui.resumeAfterModal = false;
    setScreen("game");
    hideEnding();
    hideChoice();
    hideSubtitle();
    hideAutoplay();
    hideLoading();
    updateAutoUI(false);
    updateSkipUI(false);
    ui.lastFlushedPlaytime = 0;
    el.progressFill.style.width = "0%";
    activity.record("info", "开始试玩", startId || story.start);
    engine.startNew(startId);
  }

  function loadSnapshot(snapshot) {
    if (!snapshot || !snapshot.nodeId) return;
    releaseStageFrame();
    if (el.deadendRoot) el.deadendRoot.hidden = true;
    closeAllModals();
    setScreen("game");
    hideEnding();
    hideChoice();
    hideSubtitle();
    hideAutoplay();
    hideLoading();
    updateAutoUI(false);
    updateSkipUI(false);
    ui.lastFlushedPlaytime = Number(snapshot.playtime) || 0;
    engine.restore(snapshot);
    activity.record("info", "读取存档", snapshot.nodeId);
    toast("已读取存档");
  }

  // ================================================================ menu

  function refreshMenu() {
    const meta = storage.getMeta();
    const unlockedEndings = story.endings.filter((e) => meta.endings[e.id]).length;
    const unlockedVideos = sceneIndex.filter((s) => meta.videos[s.src]).length;
    el.menuProgress.textContent =
      "结局 " + unlockedEndings + " / " + endingTotal + " · 影像 " + unlockedVideos + " / " + sceneIndex.length;

    const latest = storage.latestSlot();
    el.continueBtn.disabled = !latest;
    el.menu.dataset.primaryAction = latest ? "continue" : "new";
    el.continueNote.textContent = latest
      ? (latest.data.chapterTitle || "存档") + " · " + L.formatTime(latest.data.playtime)
      : "尚无存档";

    const filled = storage.listSlots().filter((s) => s.slot !== "auto" && s.data).length;
    el.loadNote.textContent = filled ? filled + " / 6 个手动存档" : "六个手动存档位";

    el.galleryNote.textContent =
      "结局 " + unlockedEndings + " / " + endingTotal + " · 影像 " + unlockedVideos + " / " + sceneIndex.length;
  }

  function flushPlaytime() {
    if (!engine) return;
    const total = Number(engine.state.playtime) || 0;
    const delta = total - (ui.lastFlushedPlaytime || 0);
    if (delta >= 1) {
      storage.addPlaytime(delta);
      ui.lastFlushedPlaytime = total;
    }
  }

  // ============================================================ engine events

  function onEngineEvent(type, data) {
    switch (type) {
      case "node":
        cancelPlaybackMeasurement();
        activity.record("info", "进入节点", data.id);
        cancelStageReveal?.();
        if (data.node.video && !stageFrameHold) holdStageFrame();
        onNode(data);
        break;
      case "chapter":
        activity.record("info", "进入章节", data.chapter.title || data.chapter.id);
        break;
      case "line":
        onLine(data);
        break;
      case "choice":
        startInteractionMusic(data);
        onChoice(data);
        break;
      case "interactionSeeking":
        holdStageFrame();
        break;
      case "interactionSeekReady":
        if (data.decoded) revealAfterVideoFrame(true);
        else releaseStageFrame(true);
        break;
      case "qte":
        onQte(data.config);
        break;
      case "choiceClosed": {
        const backdrop = visibleInteractionVideo();
        if (data.videoHandoff && (!data.resumeVideo || backdrop)) holdStageFrame();
        if (interactionMusic && data.resumeVideo) {
          finishInteractionMusic(true);
        } else if (interactionMusic && data.videoHandoff) {
          engine.pendingChoiceFade = fadeMilliseconds(interactionMusic.fadeOut, 350);
          interactionMusic = null;
        }
        hideChoice();
        if (data.resumeVideo && stageFrameHold) revealAfterVideoFrame(false);
        break;
      }
      case "choiceMade":
        activity.record("info", "选择分支", data.option?.text);
        if (data.automatic || !playInteractionSound(data.sound)) sfx.choose();
        break;
      case "choiceLocked":
        toast(data.option && data.option.lockText ? data.option.lockText : "条件未满足");
        break;
      case "ending":
        activity.record("info", "达成结局", data.ending.title);
        showStoryTreeAfterPause(sceneBeforeLastChoice() || fallbackCutoffScene(), data.ending, () => onEnding(data));
        break;
      case "journal":
        if (previewPage === "journal") showJournalUnlock(journalItems.get(data.id));
        updateJournalCount();
        scheduleAutosave();
        break;
      case "affection":
        showAffectionHeart(data);
        scheduleAutosave();
        break;
      case "time":
        onTime(data);
        break;
      case "loading":
        startPlaybackMeasurement("scene", data.preload);
        break;
      case "interactionResume":
        finishInteractionMusic(true);
        startPlaybackMeasurement("interaction");
        watchPlaybackFrame();
        break;
      case "ready":
        if (engine.choiceMusicHandoff && !engine.node?.bgm && !(engine.node?.type === "choice" && engine.node.music)) {
          audio.stop(engine.videoFadeMs);
        }
        el.stageFallback.hidden = true;
        if (data.mode === "video") {
          watchPlaybackFrame();
          revealAfterVideoFrame(true);
        } else {
          cancelPlaybackMeasurement();
          releaseStageFrame(true);
        }
        break;
      case "fallback":
        onFallback(data);
        break;
      case "videoerror":
        cancelPlaybackMeasurement();
        activity.record("error", "视频无法播放", data.node?.id || engine?.state.nodeId);
        toast("视频无法播放，已切换为占位时间轴");
        onFallback({ node: data.node });
        break;
      case "autoplayBlocked":
        cancelPlaybackMeasurement();
        el.autoplayVeil.hidden = false;
        break;
      case "toast":
        toast(data.text);
        break;
      case "skip":
        updateSkipUI(data.on);
        syncPlayerControls();
        break;
      case "pause":
        syncChoiceBackdrop();
        syncPlayerControls();
        break;
      case "auto":
        updateAutoUI(data.on);
        break;
      case "money":
        showWalletNotice(data);
        break;
      case "deadend":
        activity.record("info", "剧情路径结束", engine?.state.nodeId);
        onDeadend();
        break;
      case "branchEnd":
        releaseStageFrame(true);
        hidePlayerControls();
        hideChoice();
        showStoryTreeAfterPause(data && data.target);
        break;
      case "error":
        activity.record("error", data.message || "剧情节点出错");
        toast(data.message || "剧情节点出错");
        break;
      default:
        break;
    }
  }

  let walletAnimations = [];
  let walletCount;
  function showWalletNotice({ delta, balance }) {
    walletAnimations.forEach((animation) => animation.cancel());
    cancelAnimationFrame(walletCount);
    const wallet = story.wallet || {};
    const balanceLine = $("#wallet-notice");
    const gain = $("#wallet-gain");
    const loss = $("#wallet-loss");
    const change = delta > 0 ? gain : loss;
    gain.hidden = loss.hidden = true;
    const scale = el.app.getBoundingClientRect().width / 390;
    window.FMVWallet.paint(balanceLine, wallet, "balance", scale);
    window.FMVWallet.paint(change, wallet, delta > 0 ? "gain" : "loss", scale);
    const format = (value) => value.toLocaleString("zh-CN");
    const before = balance - delta;
    balanceLine.textContent = "¥" + format(before);
    change.textContent = (delta > 0 ? "+" : "−") + format(Math.abs(delta));
    balanceLine.hidden = change.hidden = false;
    const fadeIn = Math.max(0, Number(wallet.fadeIn ?? 180));
    const hold = Math.max(0, Number(wallet.hold ?? 1200));
    const fadeOut = Math.max(0, Number(wallet.fadeOut ?? 250));
    const total = Math.max(1, fadeIn + hold + fadeOut);
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = reducedMotion ? 0 : Math.min(380, total);
    const start = performance.now();
    function count(now) {
      const progress = duration ? Math.min(1, (now - start) / duration) : 1;
      balanceLine.textContent = "¥" + format(Math.round(before + delta * progress));
      if (progress < 1) walletCount = requestAnimationFrame(count);
    }
    walletCount = requestAnimationFrame(count);
    const balanceAnimation = balanceLine.animate([
      { opacity: 0, offset: 0 },
      { opacity: 1, offset: fadeIn / total },
      { opacity: 1, offset: (fadeIn + hold) / total },
      { opacity: 0, offset: 1 },
    ], total);
    const changeAnimation = change.animate([
      { opacity: 1, translate: "0 0" },
      { opacity: 0, translate: reducedMotion ? "0 0" : delta > 0 ? "0 -24px" : "0 24px" },
    ], total);
    balanceAnimation.onfinish = () => { balanceLine.hidden = true; };
    changeAnimation.onfinish = () => { change.hidden = true; };
    walletAnimations = [balanceAnimation, changeAnimation];
  }

  function showAffectionHeart(event) {
    const heart = document.createElement("span");
    heart.className = "affection-heart";
    heart.setAttribute("aria-hidden", "true");
    heart.style.left = (event.x ?? 68) + "%";
    heart.style.top = (event.y ?? 38) + "%";
    heart.style.width = (event.size ?? 16) + "%";
    if (/^data:image\/(png|webp|jpeg);base64,/i.test(event.image || "")) {
      const image = document.createElement("img");
      image.src = event.image;
      image.alt = "";
      heart.appendChild(image);
    } else {
      const glyph = document.createElement("b");
      glyph.textContent = "♥";
      heart.appendChild(glyph);
    }
    if (event.characterName) {
      const name = document.createElement("span");
      name.className = "affection-heart-name";
      name.textContent = event.characterName;
      heart.appendChild(name);
    }
    el.app.appendChild(heart);
    const animation = heart.animate([
      { opacity: 0, transform: "translate(-50%, -40%) scale(.65)" },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1.1)", offset: 0.25 },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1.1)", offset: 0.5 },
      { opacity: 0, transform: "translate(-50%, -90%) scale(1)" },
    ], { duration: Math.max(0.2, Math.min(20, Number(event.duration) || 1.05)) * 1000, easing: "ease-out" });
    animation.finished.then(() => heart.remove(), () => heart.remove());
  }

  function onNode(data) {
    updateJournalCount();
    clearTimeout(storyTreeTimer);
    $("[data-story-toggle]").hidden = true;
    const node = data.node;
    if (node.type === "scene") recordStoryExploration();
    if (el.deadendRoot) el.deadendRoot.hidden = true;
    ui.storyTreeExpanded = false;
    ui.storyTreeTarget = null;
    ui.storyTreeEnding = null;
    hideChoice();
    hideSubtitle();
    hideAutoplay();
    hideLoading();
    hidePlayerControls();
    el.stageFallback.hidden = true;
    if (!(["choice", "qte"].includes(node.type) && !node.video)) {
      el.video.classList.toggle("is-portrait", Boolean(node.portrait));
      el.stage.classList.toggle("is-portrait", Boolean(node.portrait));
      el.stageFallback.classList.toggle("is-portrait", Boolean(node.portrait));
    }
    if (node.poster) {
      el.fallbackImg.src = node.poster;
      el.fallbackImg.hidden = false;
      el.stageFallback.style.backgroundImage = "";
    } else {
      el.fallbackImg.removeAttribute("src");
      el.fallbackImg.hidden = true;
      el.stageFallback.style.backgroundImage =
        "radial-gradient(ellipse at 50% 40%, #16282c, #04090b 70%)";
    }
    const chapter = story.chapters.find((c) => c.id === node.chapter);
    updateChapterChip(chapter);
    el.progressFill.style.width = "0%";
    updateDebug();

    if (chapter && !storage.getChapter(chapter.id)) {
      const snap = engine.snapshot(node.poster || "");
      snap.chapter = chapter.id;
      snap.chapterTitle = chapter.title;
      snap.sceneTitle = node.sceneTitle || "";
      storage.saveChapter(chapter.id, snap);
      refreshMenu();
    }

    scheduleAutosave(node.id);
  }

  function onFallback(data) {
    hideLoading();
    releaseStageFrame();
    const node = data.node || engine.node;
    // Choice nodes are transitions: keep the previous scene's last frame.
    if (node && ["choice", "qte"].includes(node.type) && !node.video) {
      el.stageFallback.hidden = true;
      return;
    }
    el.stageFallback.hidden = false;
    if (node && node.poster) {
      el.fallbackImg.src = node.poster;
      el.fallbackImg.hidden = false;
    }
    el.fallbackText.textContent = node && node.video
      ? "视频无法解码，正在用虚拟时间轴继续剧情"
      : "该节点没有视频，使用虚拟时间轴";
  }

  const playbackMetrics = [];
  let playbackMeasurement;

  function startPlaybackMeasurement(kind, preload) {
    cancelPlaybackMeasurement();
    const sample = { kind, preload, node: engine.state.nodeId, started: performance.now() };
    playbackMeasurement = sample;
    el.loadingVeil.classList.toggle("is-holding-frame", Boolean(stageFrameHold) || kind === "interaction");
    el.loadingVeil.hidden = Boolean(stageFrameHold) || kind === "interaction";
    sample.indicator = setTimeout(() => {
      if (playbackMeasurement === sample && !engine.paused) el.loadingVeil.hidden = false;
    }, 500);
    sample.expiry = setTimeout(() => finishPlaybackMeasurement(sample, "unconfirmed"), 12000);
  }

  function watchPlaybackFrame() {
    const sample = playbackMeasurement;
    if (!sample || sample.detach) return;
    const video = el.video;
    sample.preparedMs = Math.round(performance.now() - sample.started);
    function presented() {
      if (playbackMeasurement === sample && el.video === video) finishPlaybackMeasurement(sample, "presented");
    }
    if (video.requestVideoFrameCallback) {
      const callback = video.requestVideoFrameCallback(presented);
      sample.detach = () => video.cancelVideoFrameCallback(callback);
    } else {
      const initialTime = video.currentTime;
      const onTime = () => {
        if (video.currentTime > initialTime) finishPlaybackMeasurement(sample, "timeupdate");
      };
      video.addEventListener("timeupdate", onTime);
      sample.detach = () => video.removeEventListener("timeupdate", onTime);
    }
  }

  function finishPlaybackMeasurement(sample, result) {
    if (playbackMeasurement !== sample) return;
    playbackMetrics.push({ kind: sample.kind, node: sample.node, preload: sample.preload,
      preparedMs: sample.preparedMs, elapsedMs: Math.round(performance.now() - sample.started), result });
    if (playbackMetrics.length > 120) playbackMetrics.shift();
    cancelPlaybackMeasurement();
  }

  function cancelPlaybackMeasurement() {
    const sample = playbackMeasurement;
    if (!sample) return;
    playbackMeasurement = null;
    clearTimeout(sample.indicator);
    clearTimeout(sample.expiry);
    sample.detach?.();
    hideLoading();
  }

  let stageFrameHold = null;
  let cancelStageReveal = null;

  function visibleInteractionVideo() {
    return choiceBackdrop?.video || el.qteLayer.querySelector(".qte-paint video");
  }

  function holdStageFrame(source) {
    if (!source && stageFrameHold) return stageFrameHold;
    const visible = source || visibleInteractionVideo();
    const video = visible?.readyState >= 2 && visible.videoWidth ? visible : el.video;
    if (!el.stage || !video || video.readyState < 2 || !video.videoWidth) return null;
    try {
      const frame = document.createElement("canvas");
      frame.width = video.videoWidth;
      frame.height = video.videoHeight;
      frame.getContext("2d").drawImage(video, 0, 0);
      frame.className = "stage-frame-hold" + (video.classList.contains("is-portrait") ? " is-portrait" : "");
      frame.setAttribute("aria-hidden", "true");
      el.stage.insertBefore(frame, el.stage.querySelector(".stage-vignette"));
      stageFrameHold?.remove();
      stageFrameHold = frame;
      return frame;
    } catch (_) { return null; }
  }

  function revealAfterVideoFrame(alreadyDecoded) {
    cancelStageReveal?.();
    const hold = stageFrameHold;
    if (!hold) return;
    const video = el.video;
    let callback;
    let fallback;
    let frame;
    const cancel = () => {
      if (callback != null) video.cancelVideoFrameCallback?.(callback);
      clearTimeout(fallback);
      cancelAnimationFrame(frame);
      video.removeEventListener("playing", onPlaying);
      if (cancelStageReveal === cancel) cancelStageReveal = null;
    };
    function reveal() {
      if (stageFrameHold === hold && !video.seeking && video.readyState >= 2) releaseStageFrame(true);
    }
    function onPlaying() {
      if (fallback == null) fallback = setTimeout(reveal, 180);
    }
    cancelStageReveal = cancel;
    if (video.requestVideoFrameCallback) {
      const presented = () => {
        if (video.seeking) callback = video.requestVideoFrameCallback(presented);
        else reveal();
      };
      callback = video.requestVideoFrameCallback(presented);
    }
    video.addEventListener("playing", onPlaying, { once: true });
    if (alreadyDecoded) {
      if (video.requestVideoFrameCallback && !video.paused) onPlaying();
      else frame = requestAnimationFrame(() => { frame = requestAnimationFrame(reveal); });
    }
  }

  function releaseStageFrame(cut = false) {
    cancelStageReveal?.();
    if (!stageFrameHold) return;
    const hold = stageFrameHold;
    stageFrameHold = null;
    if (cut === true) { hold.remove(); return; }
    hold.style.opacity = "0";
    setTimeout(() => hold.remove(), 220);
  }

  function holdEndingSceneFrame() {
    cancelStageReveal?.();
    const video = el.video;
    if (engine.mode !== "video" || !video.dataset.src) return;

    // Keep a copy outside the native video layer, which can go blank at EOF.
    holdStageFrame(video);
    const end = Math.min(engine.nodeStart + engine.endLocal, video.duration);
    if (!Number.isFinite(end)) return;
    const frameTime = Math.max(engine.nodeStart, end - 0.08);
    if (!video.ended && !video.seeking && video.readyState >= 2 &&
        Math.abs(video.currentTime - frameTime) <= 0.12) return;

    // Native EOF and fast-forward can both leave the video away from a usable tail frame.
    const controller = new AbortController();
    const cancel = () => {
      controller.abort();
      if (cancelStageReveal === cancel) cancelStageReveal = null;
    };
    cancelStageReveal = cancel;
    window.FMVDemoBuild.prepareVideoFrame(video, video.dataset.src, frameTime, controller.signal).then((ready) => {
      if (controller.signal.aborted || el.video !== video) return;
      if (cancelStageReveal === cancel) cancelStageReveal = null;
      if (ready) holdStageFrame(video);
    });
  }

  function onDeadend() {
    holdEndingSceneFrame();
    hidePlayerControls();
    hideSubtitle();
    hideChoice();
    showStoryTreeAfterPause(sceneBeforeLastChoice() || fallbackCutoffScene());
  }

  function storyNodeTargets(node) {
    if (node.type === "qte") return [node.successNext, node.failureNext, node.qte?.timeoutNext, node.qte?.paint?.timeoutNext, node.qte?.paint?.idleNext, node.qte?.charge?.overNext, ...(node.qte?.sources || []).map((source) => source.next)].filter(Boolean);
    const targets = (node.interactions || []).map((item) => item.id);
    if (typeof node.next === "string") targets.push(node.next);
    else if (node.next?.to) targets.push(node.next.to);
    if (Array.isArray(node.next)) node.next.forEach((route) => route.to && targets.push(route.to));
    ((node.choice && node.choice.options) || node.options || []).forEach((option) => option.next && targets.push(option.next));
    if (node.timerEnabled && node.timeoutNext) targets.push(node.timeoutNext);
    if (node.returnTo) targets.push(node.returnTo);
    return targets;
  }

  function recordStoryExploration() {
    if (previewPage) return;
    const route = engine.state.effectivePath.map(({ id, options, selected }) => ({ id, options, selected }));
    if (!route.length) return;
    const routes = storage.getMeta().storyRoutes || [];
    const matchesPrefix = (shorter, longer) => shorter.length <= longer.length &&
      shorter.every((entry, index) => JSON.stringify(entry) === JSON.stringify(longer[index]));
    if (routes.some((old) => matchesPrefix(route, old))) return;
    storage.patchMeta({ storyRoutes: [...routes.filter((old) => !matchesPrefix(old, route)), route] });
  }

  function storySceneGraphFor() {
    const cards = new Map();
    const offers = new Map();
    const visitedExits = new Set();
    const edges = new Map();
    let branch;
    let current;

    function addEdge(from, to, state) {
      if (from == null || from === to) return;
      const key = JSON.stringify([from, to]);
      if (!edges.has(key) || state === "current") edges.set(key, { from, to, state });
    }

    function addRoute(path, active) {
      let parent;
      let depth = 0;
      let exits = [];
      for (const [index, entry] of path.entries()) {
        const node = story.nodes[entry.id];
        if (!node) break;
        if (node.type !== "scene") {
          if (parent && node.type === "choice" && entry.options?.length) {
            if (active && entry.options.length > 1) branch = parent.key;
            for (const option of entry.options) {
              const key = JSON.stringify([parent.key, entry.id, option.index]);
              if (!offers.has(key)) offers.set(key, { key, parent: parent.key, depth, order: option.index,
                label: option.treeTitle || option.text, locked: true });
              if (option.index === entry.selected) exits.push({ key, order: option.index });
            }
          } else if (active && parent && ["qte", "branch"].includes(node.type) && new Set(storyNodeTargets(node)).size > 1) {
            branch = parent.key;
          }
          continue;
        }
        if (active && parent && story.nodes[parent.id].interactions?.some(({ id }) =>
          story.nodes[id] && new Set(storyNodeTargets(story.nodes[id])).size > 1)) branch = parent.key;
        let card = cards.get(entry.id);
        if (!card) {
          card = { key: entry.id, parent: parent?.key, depth, order: exits[0]?.order ?? 0, id: entry.id,
            label: node.treeTitle || (node.sceneTitle || "").replace(/^(?:【选项】|【场景】|【互动】)\s*/u, "") || "剧情节点" };
          cards.set(entry.id, card);
        }
        if (active) { card.index = index; card.depth = depth; current = card.key; }
        addEdge(parent?.key, card.key, active ? "current" : "history");
        for (const exit of exits) visitedExits.add(exit.key);
        parent = card;
        depth++;
        exits = [];
      }
    }
    addRoute(engine.state.effectivePath || [], true);
    if (!previewPage) for (const route of storage.getMeta().storyRoutes || []) addRoute(route, false);
    const locked = [...offers.values()].filter((offer) => !visitedExits.has(offer.key));
    for (const offer of locked) addEdge(offer.parent, offer.key, "locked");
    return { nodes: [...cards.values(), ...locked], edges: [...edges.values()], branch, current };
  }

  let storyTreeTimer;
  let storyTreeResize;
  function showStoryTreeAfterPause(targetId, ending, beforeShow) {
    clearTimeout(storyTreeTimer);
    const nodeId = engine.state.nodeId;
    storyTreeTimer = setTimeout(() => {
      if (currentScreen !== "game" || engine.state.nodeId !== nodeId) return;
      beforeShow?.();
      showStoryTree(targetId, ending);
    }, 1000);
  }

  function showStoryTree(targetId, ending) {
    $("[data-story-toggle]").hidden = true;
    ui.storyTreeTarget = targetId || null;
    ui.storyTreeEnding = ending || null;
    ui.storyTreeExpanded = false;
    renderStoryTree();
  }

  function renderStoryTree() {
    const { nodes, edges, branch, current } = storySceneGraphFor();
    const byKey = new Map(nodes.map((node) => [node.key, node]));
    const descendants = new Set();
    if (branch != null) {
      const byParent = new Map();
      for (const edge of edges) {
        if (!byParent.has(edge.from)) byParent.set(edge.from, []);
        byParent.get(edge.from).push(edge.to);
      }
      const pending = [branch];
      while (pending.length) {
        const key = pending.pop();
        if (descendants.has(key)) continue;
        descendants.add(key);
        pending.push(...(byParent.get(key) || []));
      }
    }
    const cutoff = Math.max(0, (byKey.get(current)?.depth || 0) - 2);
    const visible = nodes.filter((node) => ui.storyTreeExpanded || (branch != null ? descendants.has(node.key) : node.index != null && node.depth >= cutoff));
    const more = !ui.storyTreeExpanded && visible.length < nodes.length
      ? '<button class="story-tree-more" type="button" data-story-expand>显示全部</button>' : "";
    const ending = ui.storyTreeEnding ? '<button class="story-tree-more" type="button" data-story-ending-title>回到标题</button>' : "";
    const toggle = $("[data-story-toggle]");
    const cards = visible.map((node) => {
      const state = node.locked ? " is-locked" : node.index == null ? " is-history" : "";
      const jump = node.index != null && engine.canJumpToPath(node.index)
        ? ' data-story-jump="' + esc(node.id) + '" data-story-path-index="' + node.index + '"' : " disabled";
      return '<button type="button" class="story-node' + state + (node.key === current ? " is-current" : "") + '"' + jump + '><b>' + esc(node.label || "选项") + "</b></button>";
    }).join("");
    el.deadendRoot.innerHTML = '<section class="deadend-card story-tree-card" aria-labelledby="story-tree-title">' +
      '<h2 id="story-tree-title">江湖足迹</h2><div class="story-tree-viewport"><div class="story-tree-canvas">' +
      '<svg class="story-tree-edges" aria-hidden="true"></svg>' + cards + '</div></div>' +
      '<div class="story-tree-actions">' + more + ending + "</div></section>";
    el.deadendRoot.before(toggle);
    setStoryTreeVisible(true);
    layoutStoryTree(visible, branch, current, edges);
    storyTreeResize?.disconnect();
    const viewport = el.deadendRoot.querySelector(".story-tree-viewport");
    let width = viewport.clientWidth, height = viewport.clientHeight;
    storyTreeResize = new ResizeObserver(() => {
      if (!viewport.clientWidth || (width === viewport.clientWidth && height === viewport.clientHeight)) return;
      width = viewport.clientWidth;
      height = viewport.clientHeight;
      layoutStoryTree(visible, branch, current, edges);
    });
    storyTreeResize.observe(viewport);
  }

  function layoutStoryTree(nodes, branch, current, edges) {
    const viewport = el.deadendRoot.querySelector(".story-tree-viewport");
    const canvas = viewport.firstElementChild;
    const svg = canvas.firstElementChild;
    const elements = [...canvas.querySelectorAll(".story-node")];
    const width = Math.max(72, Math.min(118, Math.floor((viewport.clientWidth - 60) / 3)));
    const padding = 6;
    const columns = new Map();
    const positions = new Map();
    const authored = new Map(nodes.map((node) => [node.key, story.nodes[node.id]?.canvasPosition]));
    const axisValues = (key, threshold) => {
      const values = [];
      for (const value of [...authored.values()].filter(Boolean).map((point) => point[key]).sort((a, b) => a - b)) {
        if (!values.length || value - values.at(-1) > threshold) values.push(value);
      }
      return values;
    };
    const authoredColumns = axisValues("x", 48);
    const authoredRows = axisValues("y", 36);
    const columnOf = (x) => authoredColumns.findLastIndex((value) => value <= x);
    const rowOf = (y) => authoredRows.findLastIndex((value) => value <= y) * 78;
    const estimates = new Map();
    for (const node of nodes) {
      const point = authored.get(node.key);
      const parent = estimates.get(node.parent);
      estimates.set(node.key, point ? { column: columnOf(point.x), center: rowOf(point.y) } :
        { column: parent ? parent.column + 1 : node.depth,
          center: parent ? parent.center + (node.order + (node.locked ? 1 : 0)) * 70 : 0 });
    }
    nodes.forEach((node, index) => {
      const element = elements[index];
      element.style.width = width + "px";
      const { column, center } = estimates.get(node.key);
      if (!columns.has(column)) columns.set(column, []);
      columns.get(column).push({ node, element, center, height: element.offsetHeight });
    });

    let left = padding;
    let minTop = Infinity;
    let maxBottom = -Infinity;
    let previousColumn;
    for (const [column, items] of [...columns].sort(([a], [b]) => a - b)) {
      if (previousColumn != null) {
        const distance = authoredColumns[column] - authoredColumns[previousColumn];
        left += width + 20 + (Number.isFinite(distance) ? Math.min(38, Math.max(0, (distance - 220) * .06)) : 0);
      }
      previousColumn = column;
      items.sort((a, b) => a.center - b.center || a.node.order - b.node.order);
      let nextTop = -Infinity;
      for (const { node, element, height: h, center } of items) {
        const y = Math.max(nextTop, center - h / 2);
        positions.set(node.key, { x: left, y, h, element });
        minTop = Math.min(minTop, y);
        maxBottom = Math.max(maxBottom, y + h);
        nextTop = y + h + 10;
      }
    }
    const graphWidth = left + width + padding;
    const height = (positions.size ? maxBottom - minTop : 0) + padding * 2;
    for (const position of positions.values()) {
      position.y += padding - minTop;
      position.element.style.left = position.x + "px";
      position.element.style.top = position.y + "px";
    }
    canvas.style.width = graphWidth + "px";
    canvas.style.height = height + "px";
    svg.setAttribute("width", graphWidth);
    svg.setAttribute("height", height);
    svg.innerHTML = edges.map((edge) => {
      const from = positions.get(edge.from);
      const to = positions.get(edge.to);
      if (!from || !to) return "";
      const forward = to.x >= from.x;
      const x = from.x + (forward ? width : 0), y = from.y + from.h / 2;
      const endX = to.x + (forward && to.x !== from.x ? 0 : width), endY = to.y + to.h / 2;
      const mid = from.x === to.x ? x + 10 : (x + endX) / 2;
      const state = edge.state === "current" ? "" : " is-" + edge.state;
      return '<path class="story-edge' + state + '" d="M ' + x + " " + y + " C " + mid + " " + y + ", " + mid + " " + endY + ", " + endX + " " + endY + '"></path>';
    }).join("");
    const focus = positions.get(current);
    const fork = positions.get(branch);
    let x, y;
    function move(nextX, nextY) {
      const w = viewport.clientWidth, h = viewport.clientHeight;
      x = graphWidth <= w ? (w - graphWidth) / 2 : Math.min(0, Math.max(w - graphWidth, nextX));
      y = height <= h ? (h - height) / 2 : Math.min(0, Math.max(h - height, nextY));
      canvas.style.transform = "translate(" + x + "px," + y + "px)";
    }
    const fitsFork = focus && fork && Math.abs(focus.x - fork.x) + width + padding * 2 <= viewport.clientWidth;
    move(fitsFork ? padding - Math.min(fork.x, focus.x) : viewport.clientWidth - (focus?.x ?? 0) - width - padding,
      viewport.clientHeight / 2 - (focus ? focus.y + focus.h / 2 : height / 2));
    let drag = null;
    let suppressClick = false;
    viewport.onpointerdown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick = false;
      const rect = viewport.getBoundingClientRect();
      drag = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x, y, moved: false,
        scaleX: viewport.clientWidth / (rect.width || 1), scaleY: viewport.clientHeight / (rect.height || 1) };
    };
    viewport.onpointermove = (event) => {
      if (drag?.id !== event.pointerId) return;
      const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 8) return;
      if (!drag.moved) viewport.setPointerCapture(event.pointerId);
      drag.moved = true;
      suppressClick = true;
      move(drag.x + dx * drag.scaleX, drag.y + dy * drag.scaleY);
    };
    viewport.onpointerup = viewport.onpointercancel = viewport.onlostpointercapture = (event) => {
      // Moving capture from a touched card to the viewport must not end the gesture.
      if (event.type === "lostpointercapture" && event.target !== viewport) return;
      if (drag?.id === event.pointerId) drag = null;
    };
    viewport.onclick = (event) => {
      if (suppressClick && event.detail !== 0) { event.preventDefault(); event.stopPropagation(); }
    };
  }

  function setStoryTreeVisible(visible) {
    const toggle = $("[data-story-toggle]");
    if (visible) el.deadendRoot.querySelector(".story-tree-actions")?.append(toggle);
    else el.deadendRoot.before(toggle);
    el.deadendRoot.hidden = !visible;
    toggle.hidden = false;
    toggle.textContent = visible ? "隐藏" : "显示";
    toggle.setAttribute("aria-expanded", String(visible));
  }

  function jumpFromStoryTree(id, index) {
    if (!id || !engine?.canJumpToPath(index)) return;
    ui.storyTreeExpanded = false;
    if (el.deadendRoot) el.deadendRoot.hidden = true;
    hideEnding();
    engine.jumpToVisited(id, index);
  }

  function storyPointsTo(node, targetId) {
    if (!node || !targetId) return false;
    return node.next === targetId ||
      node.interactions?.some((item) => item.id === targetId) || node.successNext === targetId || node.failureNext === targetId || node.qte?.charge?.overNext === targetId || node.qte?.timeoutNext === targetId || node.qte?.paint?.timeoutNext === targetId || node.qte?.paint?.idleNext === targetId || node.qte?.sources?.some((source) => source.next === targetId) ||
      node.trueNext === targetId ||
      node.falseNext === targetId ||
      node.defaultNext === targetId ||
      ((node.choice && node.choice.options) || []).some((option) => option.next === targetId) ||
      (node.cases || []).some((item) => item.to === targetId);
  }

  function storyPathTo(targetId) {
    const start = story.start || (Object.keys(story.nodes)[0] || "");
    if (!start || !targetId) return [];
    const visited = new Set();
    const walk = (id, path) => {
      if (visited.has(id)) return null;
      visited.add(id);
      const nextPath = path.concat(id);
      if (id === targetId) return nextPath;
      const node = story.nodes[id];
      if (!node) return null;
      const targets = storyNodeTargets(node);
      for (const next of targets) {
        const result = walk(next, nextPath);
        if (result) return result;
      }
      return null;
    };
    return walk(start, []) || [];
  }

  function fallbackCutoffScene() {
    const path = storyPathTo(engine && engine.state.nodeId);
    for (let i = path.length - 2; i >= 0; i--) {
      const node = story.nodes[path[i]];
      if (node && node.type === "scene") return path[i];
    }
    return null;
  }

  function sceneBeforeLastChoice() {
    const history = (engine && engine.state.history) || [];
    const choice = [...history].reverse().find((item) => item.nodeId);
    if (!choice) return null;
    let id = choice.nodeId;
    for (let guard = 0; guard < 30; guard++) {
      const entry = Object.entries(story.nodes).find(([, node]) => storyPointsTo(node, id));
      if (!entry) return null;
      const [parentId, parent] = entry;
      if (parent.type === "scene") return parentId;
      id = parentId;
    }
    return null;
  }

  function returnFromDeadend() {
    if (el.deadendRoot) el.deadendRoot.hidden = true;
    const sceneId = sceneBeforeLastChoice();
    if (sceneId && engine) engine.playNode(sceneId);
    else showMenu();
  }

  function updateChapterChip(chapter) {
    if (!chapter) {
      el.chapterKicker.textContent = "";
      el.chapterName.textContent = "";
      return;
    }
    const parts = chapter.title.split("·");
    el.chapterKicker.textContent = parts.length > 1 ? (parts[0] || "").trim() : "";
    el.chapterName.textContent = parts.length > 1
      ? (parts.slice(1).join("·") || chapter.title).trim()
      : chapter.title;
  }

  function onTime(data) {
    const pct = Math.max(0, Math.min(1, data.progress || 0)) * 100;
    el.progressFill.style.width = pct.toFixed(2) + "%";
    if (debugMode) updateDebug();
  }

  // ============================================================== subtitles

  function onLine(data) {
    const line = data.line;
    if (!line) return;
    if (!String(line.text || "").trim()) {
      hideSubtitle();
      return;
    }
    if (line.voice) playVoice(line.voice);
    else stopVoice();
    ui.fullText = line.text || "";
    ui.chars = 0;
    el.subWho.textContent = line.who || "";
    el.subText.textContent = "";
    el.subtitle.hidden = false;
    el.subtitle.classList.remove("is-done");
    ui.typing = true;
    cancelAnimationFrame(ui.typeRaf);
    ui.typeRaf = 0;
    clearAutoTimer();

    if (settings.textSpeed <= 0 || engine.skip || document.hidden) {
      finishTyping();
      return;
    }
    const speed = settings.textSpeed;
    const started = performance.now();
    const len = ui.fullText.length;
    const step = (now) => {
      const count = Math.min(len, Math.floor(((now - started) / 1000) * speed));
      if (count !== ui.chars) {
        ui.chars = count;
        el.subText.textContent = ui.fullText.slice(0, count);
      }
      if (count >= len) {
        finishTyping();
        return;
      }
      ui.typeRaf = requestAnimationFrame(step);
    };
    ui.typeRaf = requestAnimationFrame(step);
    updateDebug();
  }

  function finishTyping() {
    cancelAnimationFrame(ui.typeRaf);
    ui.typeRaf = 0;
    ui.typing = false;
    ui.chars = (ui.fullText || "").length;
    el.subText.textContent = ui.fullText || "";
    el.subtitle.classList.add("is-done");
    if (engine && engine.auto) scheduleAuto();
  }

  function hideSubtitle() {
    cancelAnimationFrame(ui.typeRaf);
    ui.typeRaf = 0;
    ui.typing = false;
    ui.fullText = "";
    el.subtitle.hidden = true;
    el.subWho.textContent = "";
    el.subText.textContent = "";
    clearAutoTimer();
    stopVoice();
  }

  function playVoice(src) {
    try {
      voiceAudio.pause();
      voiceAudio.src = src;
      voiceAudio.volume = Math.max(0, Math.min(1, settings.master * settings.voice));
      voiceAudio.play().catch(() => {});
    } catch (_) {}
  }

  function stopVoice() {
    try {
      voiceAudio.pause();
    } catch (_) {}
  }

  // ================================================================ choices

  function applyChoiceStyle(style) {
    const s = style || {};
    const layer = el.choiceLayer;
    layer.classList.remove("is-layout-bottom", "is-layout-top", "is-layout-center", "is-layout-custom", "has-skin");
    const layout = ["bottom", "top", "center", "custom"].includes(s.layout) ? s.layout : "bottom";
    layer.classList.add("is-layout-" + layout);
    const width = Math.max(240, Math.min(1200, Number(s.width) || 780));
    layer.style.setProperty("--choice-width", "calc(" + width + " * 100cqw / 390)");
    if (layout === "custom") {
      const x = Math.max(0, Math.min(100, Number(s.x ?? 50)));
      const y = Math.max(0, Math.min(100, Number(s.y ?? 82)));
      layer.style.setProperty("--choice-x", x + "%");
      layer.style.setProperty("--choice-y", y + "%");
    }
    if (typeof s.textColor === "string" && s.textColor) layer.style.setProperty("--choice-text-color", s.textColor);
    else layer.style.removeProperty("--choice-text-color");
    const fontSize = Number(s.fontSize) || 0;
    if (fontSize > 0) layer.style.setProperty("--choice-font-size", "calc(" + Math.min(48, fontSize) + " * 100cqw / 390)");
    else layer.style.removeProperty("--choice-font-size");
    if (typeof s.image === "string" && s.image) {
      layer.classList.add("has-skin");
      layer.style.setProperty("--choice-skin", 'url("' + s.image.replace(/"/g, "%22") + '")');
      layer.style.setProperty("--choice-image-fit", s.imageFit === "contain" ? "contain" : "100% 100%");
    } else {
      layer.style.removeProperty("--choice-skin");
      layer.style.removeProperty("--choice-image-fit");
    }
  }

  let choiceBackdrop = null;
  let choiceStill = null;
  let cacheButton;

  let interactionMusic = null;
  function fadeMilliseconds(seconds, fallback) {
    return Number.isFinite(Number(seconds)) && seconds != null ? Math.max(0, Math.min(10000, Number(seconds) * 1000)) : fallback;
  }
  function startInteractionMusic(config) {
    if (!/^data:audio\/[a-z0-9.+-]+;base64,/i.test(config?.music || "")) return;
    interactionMusic = config;
    audio.play(config.music, { fade: fadeMilliseconds(config.fadeIn, 500), volume: Math.max(0, Math.min(100, Number(config.musicVolume ?? 70))) / 100 });
  }

  function finishInteractionMusic(resumeScene = false) {
    if (!interactionMusic) return;
    const fade = fadeMilliseconds(interactionMusic.fadeOut, 350);
    interactionMusic = null;
    if (resumeScene && engine.mode === "video") {
      engine.videoFadeMs = fade;
      engine.videoFadeStarted = performance.now();
      engine.setVolume();
    }
    if (currentScreen === "game" && engine?.bgm) audio.play(engine.bgm, { fade });
    else audio.stop(fade);
  }

  function syncChoiceBackdrop() {
    const clip = choiceBackdrop;
    if (!clip) return;
    const { video, end } = clip;
    if (engine.paused || modalStack.length || document.hidden || clip.finished || clip.scrub || video.currentTime >= end) {
      video.pause();
    } else if (clip.ready && video.paused) {
      video.play().catch(() => {});
    }
  }

  document.addEventListener("visibilitychange", syncChoiceBackdrop);

  function showChoiceBackdrop(seconds, source, background) {
    const trail = engine.state.trail || [];
    const previous = source?.video ? source : [...trail].reverse().map((id) => story.nodes[id])
      .find((node) => node?.video && (node.video === el.video.getAttribute("src") || node.video === el.video.currentSrc)) ||
      Object.values(story.nodes).find((node) => node.video && storyNodeTargets(node).includes(engine.state.nodeId));
    if (!previous) return;

    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    video.poster = previous.poster || "";
    video.className = "choice-backdrop" + (previous.portrait ? " is-portrait" : "");
    video.setAttribute("aria-hidden", "true");
    const clip = { video, end: Infinity, ready: false };
    choiceBackdrop = clip;
    video.addEventListener("loadedmetadata", () => {
      if (choiceBackdrop !== clip) return;
      const end = Math.min(video.duration, Number(previous.duration) || video.duration);
      if (!Number.isFinite(end) || end <= 0) return;
      const tail = background ? Math.max(.1, Math.min(60, Number(background.tail) || 3)) : 3;
      const start = Math.min(end, Math.max(Number(previous.start) || 0, end - tail));
      clip.end = end;
      const speed = background ? Math.max(.1, Math.min(1, Number(background.speed) || .5)) :
        seconds > 0 ? Math.min(1, (end - start) / seconds) : 1;
      if (background?.loop) {
        clip.period = Math.max(0, Math.min(60, Number(background.period) || 0)) || (end - start) / speed;
        clip.loopElapsed = 0;
      }
      clip.start = start;
      try {
        video.playbackRate = speed || 1;
      } catch (_) {
        clip.scrub = true;
      }
      video.currentTime = start;
      clip.ready = true;
      syncChoiceBackdrop();
    }, { once: true });
    video.addEventListener("timeupdate", () => {
      if (video.currentTime >= clip.end && !clip.finished) {
        clip.finished = true;
        video.pause();
        video.currentTime = Math.max(0, clip.end - 0.01);
      }
    });
    video.src = previous.video;
    el.stage.insertBefore(video, el.stage.querySelector(".stage-vignette"));
  }

  function choiceSourceScene() {
    const path = engine.state.effectivePath || [];
    const previous = path.slice(0, -1).reverse().map(({ id }) => story.nodes[id])
      .find((node) => node?.type === "scene" && node.video);
    if (previous) return previous;
    const pending = [engine.state.nodeId];
    const seen = new Set(pending);
    while (pending.length) {
      const target = pending.shift();
      for (const [id, node] of Object.entries(story.nodes)) {
        if (seen.has(id) || !storyNodeTargets(node).includes(target)) continue;
        if (node.type === "scene" && node.video) return node;
        seen.add(id);
        pending.push(id);
      }
    }
    return null;
  }

  async function prepareChoiceStill(finalZoom) {
    const source = choiceSourceScene();
    if (!source) return;
    const controller = new AbortController();
    const still = { controller, zoom: Math.max(1, Math.min(2, Number(finalZoom || 112) / 100)) };
    choiceStill = still;
    const video = document.createElement("video");
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    const target = Math.max(Number(source.start) || 0, (Number(source.duration) || 0) - 0.045);
    try {
      const ready = await window.FMVDemoBuild.prepareVideoFrame(video, source.video, target, controller.signal);
      if (!ready || choiceStill !== still || !video.videoWidth) return;
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.className = "stage-frame-hold" + (source.portrait ? " is-portrait" : "");
      canvas.setAttribute("aria-hidden", "true");
      canvas.getContext("2d").drawImage(video, 0, 0);
      el.stage.insertBefore(canvas, el.stage.querySelector(".stage-vignette"));
      still.canvas = canvas;
    } finally {
      video.removeAttribute("src");
      video.load();
    }
  }

  function onChoice(data) {
    hideSubtitle();
    hidePlayerControls();
    cancelAnimationFrame(ui.choiceRaf);
    ui.choiceRaf = 0;
    el.choiceLayer.hidden = false;
    applyChoiceStyle(data.choiceStyle);
    el.choicePrompt.textContent = (data.prompt || "").trim();
    el.choicePrompt.hidden = !el.choicePrompt.textContent;
    el.choiceList.innerHTML = "";
    el.choiceLayer.querySelector(".choice-panel").append(el.choiceTimer);
    const options = data.options || [];
    const positioned = options.some((option) => option.position);
    el.choiceLayer.classList.toggle("has-positioned-options", positioned);
    el.choiceList.classList.toggle("is-positioned", positioned);
    const needsTail = !previewPage && engine?.node?.type === "choice" && data.timerEnabled;
    if (!previewPage && engine?.node?.type === "choice" && !needsTail) showChoiceBackdrop(0);
    if (positioned) el.choiceLayer.appendChild(el.choiceList);
    else el.choiceTimer.parentElement.insertBefore(el.choiceList, el.choiceTimer);
    options.forEach((option, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-card" + (option.locked ? " is-locked" : "");
      btn.dataset.index = String(option.index);
      if (positioned) {
        btn.style.left = (option.position?.x ?? 50) + "%";
        btn.style.top = (option.position?.y ?? (92 - (options.length - index) * Math.min(8, 65 / options.length))) + "%";
      }
      btn.setAttribute("aria-disabled", option.locked ? "true" : "false");
      btn.innerHTML =
        '<span class="choice-no">' + String(option.index + 1).padStart(2, "0") + "</span>" +
        '<span class="choice-body">' +
        '<span class="choice-text">' + esc(option.text) + "</span>" +
        '<span class="choice-hint">' + esc(option.hint) + "</span>" +
        '<span class="choice-lock">' + esc(option.lockText || "条件未满足") + "</span>" +
        "</span>" +
        '<span class="choice-arrow">' + (option.locked ? "×" : "→") + "</span>";
      btn.addEventListener("click", () => {
        if (option.locked) {
          toast(option.lockText || "条件未满足");
          return;
        }
        engine.choose(option.index);
      });
      el.choiceList.appendChild(btn);
    });

    const track = el.timerFill.parentElement;
    const customTimer = [data.timerX, data.timerY, data.timerWidth, data.timerHeight].some(Number.isFinite);
    el.choiceTimer.classList.toggle("is-custom", customTimer);
    if (!customTimer) for (const key of ["left", "top", "width", "height"]) el.choiceTimer.style[key] = "";
    if (customTimer) {
      const percent = (value, fallback, min, max) => Math.max(min, Math.min(max, Number.isFinite(value) ? value : fallback)) + "%";
      el.choiceLayer.append(el.choiceTimer);
      el.choiceTimer.style.left = percent(data.timerX, 50, 0, 100);
      el.choiceTimer.style.top = percent(data.timerY, 86, 0, 100);
      el.choiceTimer.style.width = percent(data.timerWidth, 70, 10, 100);
      el.choiceTimer.style.height = percent(data.timerHeight, 1.2, .4, 8);
    }
    track.style.backgroundImage = data.timerTrack ? 'url("' + data.timerTrack + '")' : "";
    el.timerFill.style.backgroundImage = data.timerFill ? 'url("' + data.timerFill + '")' : "";
    const timed = Boolean(data.timerEnabled);
    el.choiceLayer.classList.toggle("is-timed", timed);
    el.choiceTimer.hidden = !timed;
    if (timed) {
      el.timerFill.style.clipPath = "inset(0)";
      el.timerNum.textContent = String(Math.ceil(data.timeout));
      if (!previewPage && engine?.choiceOpen) {
        if (needsTail) {
          const entry = engine.state.effectivePath?.at(-1);
          const choiceNode = engine.node;
          prepareChoiceStill(data.zoom).catch(() => {}).then(() => {
            if (engine.choiceOpen && engine.node === choiceNode && engine.state.effectivePath?.at(-1) === entry) {
              startChoiceTimer(data.timeout);
            }
          });
        } else startChoiceTimer(data.timeout);
      }
    }

    scheduleAutosave();
    // Keep focus on the current control until the player navigates by keyboard.
  }

  function startChoiceTimer(seconds) {
    el.choiceTimer.hidden = false;
    const total = seconds * 1000;
    let last = performance.now();
    let left = total;
    el.timerFill.style.clipPath = "inset(0 0 0 0)";
    el.timerNum.textContent = String(Math.ceil(seconds));
    const step = (now) => {
      if (!engine.paused && !modalStack.length && !document.hidden) left = Math.max(0, left - (now - last));
      last = now;
      const clip = choiceBackdrop;
      if (choiceStill?.canvas) choiceStill.canvas.style.transform = "scale(" + (1 + (choiceStill.zoom - 1) * (total ? 1 - left / total : 1)) + ")";
      if (clip?.ready && clip.scrub && total && !clip.video.seeking && !engine.paused && !modalStack.length && !document.hidden) {
        const target = clip.start + (clip.end - clip.start) * (1 - left / total);
        if (target - clip.video.currentTime >= 0.04) clip.video.currentTime = target;
      }
      el.timerNum.textContent = String(Math.ceil(left / 1000));
      el.timerFill.style.clipPath = "inset(0 " + (total ? 100 * (1 - left / total) : 100) + "% 0 0)";
      if (left <= 0 && !engine.paused && !modalStack.length && !document.hidden) {
        ui.choiceRaf = 0;
        engine.timeoutChoice();
        return;
      }
      ui.choiceRaf = requestAnimationFrame(step);
    };
    ui.choiceRaf = requestAnimationFrame(step);
  }

  function playInteractionSound(data) {
    if (!/^data:audio\/(mpeg|wav|ogg|mp4|aac|webm|x-wav);base64,/i.test(data || "")) return false;
    const sound = new Audio(data);
    sound.volume = Math.max(0, Math.min(1, settings.master * settings.sfx || 0));
    if (sound.volume > 0) sound.play().catch(() => {});
    return true;
  }

  let disposePaintQte = null;
  let disposeChargeReward = null;

  function onPaintQte(config) {
    const layer = el.qteLayer;
    const settings = config.paint || {};
    const bounded = (value, fallback, min, max) => {
      const number = Number(value ?? fallback);
      return Math.max(min, Math.min(max, Number.isFinite(number) ? number : fallback));
    };
    const overlay = document.createElement("div");
    overlay.className = "qte-paint";
    const canvas = document.createElement("canvas");
    canvas.setAttribute("aria-label", "涂抹区域");
    const timer = window.FMVDemoBuild.paintTimer(settings);
    let background;
    let loopStart = 0;
    let loopEnd = Infinity;
    if (settings.background) {
      background = document.createElement("video");
      background.src = settings.background;
      background.loop = true;
      background.style.objectFit = settings.backgroundPortrait ? "contain" : "cover";
      background.addEventListener("loadedmetadata", () => {
        const duration = background.duration;
        if (!Number.isFinite(duration) || duration <= 0) return;
        loopStart = bounded(settings.backgroundStart, 0, 0, Math.max(0, duration - .1));
        const requestedEnd = Number(settings.backgroundEnd);
        loopEnd = requestedEnd > loopStart ? Math.min(duration, requestedEnd) : duration;
        background.loop = loopStart === 0 && loopEnd >= duration;
        if (loopStart) background.currentTime = loopStart;
      }, { once: true });
      background.addEventListener("ended", () => {
        if (!background.loop) background.currentTime = loopStart;
      });
      background.muted = true;
      background.playsInline = true;
      overlay.appendChild(background);
    }
    overlay.append(canvas, timer.track);
    layer.appendChild(overlay);
    el.qteTarget.hidden = true;
    el.qteDrop.hidden = true;
    layer.hidden = false;

    const nodeId = engine.activeSceneQte?.id || engine.state.nodeId;
    const surface = window.FMVDemoBuild.paintSurface(canvas, {
      ...settings,
      onMaskFallback(reason) {
        if (overlay.isConnected) activity.record("warn", "涂抹区域图无效，采用默认区域", nodeId + " · " + reason);
      },
    });
    const goal = bounded(settings.coverage, 65, 1, 100);
    const failure = bounded(settings.failureCoverage, 15, 0, goal);
    const idleLimit = bounded(settings.idleTimeout, 0, 0, 60);
    let inactivity = 0;
    let attempted = false;
    let markerTime = bounded(settings.markerTime, 2, 0, 60);
    let marker = markerTime ? window.FMVDemoBuild.paintPrompt(settings) : null;
    if (marker) overlay.append(marker);
    const totalTime = bounded(config.timeout, 8, 1, 60);
    let remaining = totalTime;
    let last = performance.now();
    let complete = null;
    let resultLeft = 0;
    let raf;
    const active = () => !engine.paused && !modalStack.length && !document.hidden;
    const progress = surface.progress;
    const settle = (outcome) => {
      if (complete !== null) return;
      complete = outcome;
      engine.prioritizeQteResult(outcome === "success", outcome);
      timer.track.hidden = true;
      background?.pause();
      activity.record("info", "涂抹结束", nodeId + " · " + outcome + " · " + Math.floor(progress()) + "%");
      const animation = settings.animation || "pulse";
      resultLeft = animation === "none" ? 0 : bounded(settings.resultTime, 0.65, 0, 5);
      if (!resultLeft) return;
      const opacity = Number(canvas.style.opacity) || 1;
      canvas.animate(animation === "pulse"
        ? [{ opacity }, { opacity: Math.min(1, opacity + .15), offset: .28 }, { opacity: 0 }]
        : [{ opacity }, { opacity: 0 }], { duration: resultLeft * 1000, fill: "forwards" });
    };

    canvas.onpointerdown = (event) => {
      if (!active() || complete !== null || !event.isPrimary || event.button !== 0) return;
      if (!surface.splash(surface.point(event))) return;
      attempted = true;
      inactivity = 0;
      playInteractionSound(config.sound);
    };
    const tick = (now) => {
      const dt = Math.min(0.25, Math.max(0, (now - last) / 1000));
      last = now;
      if (active()) {
        if (background && complete === null && !background.error) {
          if (!background.seeking && background.currentTime >= loopEnd) background.currentTime = loopStart;
          if (background.paused && !background.seeking) background.play().catch(() => {});
        }
        surface.tickSplashes(dt);
        if (complete === null && surface.isReady()) {
          remaining = Math.max(0, remaining - dt);
          inactivity += dt;
          if (marker && (markerTime -= dt) <= 0) {
            marker.remove();
            marker = null;
          }
          if (!remaining) {
            const coverage = progress();
            settle(coverage >= goal ? "success" : attempted && coverage < failure ? "failure" : "timeout");
          } else if (idleLimit && inactivity >= idleLimit) settle("idle");
        } else if (complete !== null) {
          resultLeft -= dt;
          if (resultLeft <= 0) {
            engine.resolveQte(complete === "success", undefined, complete);
            return;
          }
        }
      } else if (background && !background.paused) background.pause();
      timer.update(remaining / totalTime);
      raf = requestAnimationFrame(tick);
    };
    disposePaintQte = () => {
      cancelAnimationFrame(raf);
      if (background) {
        background.pause();
        background.removeAttribute("src");
        background.load();
      }
      overlay.remove();
      el.qteTarget.hidden = false;
    };
    raf = requestAnimationFrame(tick);
  }

  function onModernInteraction(config, previewClock) {
    const layer = el.qteLayer;
    const layout = window.FMVDemoBuild.interactionLayout(config);
    const tap = config.gesture === "tap";
    const rail = config.gesture === "rail";
    const timeout = (Number(config.timeout) || 0) * 1000;
    let elapsed = 0;
    let last = performance.now();
    let outcome;
    let feedbackEnd;
    let progress = 0;
    let pointer;
    let hitCount = 0;
    let missedCount = 0;
    const active = () => !engine.paused && !modalStack.length && !document.hidden;
    el.qteTarget.hidden = true;
    el.qteDrop.hidden = true;
    layer.classList.add("is-strict");
    layer.hidden = false;
    const insert = (className, style, label, content) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = className;
      button.dataset.qteGenerated = "";
      button.style.cssText = style;
      button.setAttribute("aria-label", label);
      button.innerHTML = content;
      layer.append(button);
      return button;
    };
    const finish = (result, element) => {
      if (outcome) return;
      outcome = result;
      engine.prioritizeQteResult(result === "success", result);
      if (!rail) engine.resumeSceneDuringFeedback();
      const hold = rail && result === "success" ? Number(config.rail?.successHold ?? 0.22) : 0.22;
      feedbackEnd = elapsed + Math.max(0, Math.min(60, Number.isFinite(hold) ? hold : 0.22)) * 1000;
      layer.dataset.interactionOutcome = result;
      if (element) element.dataset.result = result;
      if (result === "timeout") {
        layer.querySelectorAll(".interaction-circle:not([data-result]):not([hidden]), .interaction-track:not([data-result]):not([hidden])")
          .forEach((target) => { target.dataset.result = result; });
      }
    };
    const circles = tap ? layout.targets.map((target, index) => {
      const button = insert("qte-target interaction-circle", layout.circleStyle(target),
        "点击目标 " + (index + 1), "<i hidden></i><span></span>");
      button.dataset.tapState = "waiting";
      button.hidden = target.delay > 0;
      button.onpointerdown = () => {
        if (active() && !outcome) button.dataset.pressed = "";
      };
      button.onpointerleave = button.onpointercancel = button.onpointerup = () => { delete button.dataset.pressed; };
      button.onclick = () => {
        if (!active() || outcome || button.dataset.result) return;
        playInteractionSound(target.states?.pressed?.sound ?? config.sound);
        button.dataset.result = "success";
        button.dataset.tapState = "pressed";
        button.querySelector("i").hidden = true;
        hitCount++;
        if (hitCount + missedCount === layout.targets.length) finish(missedCount ? "timeout" : "success");
      };
      return button;
    }) : [];
    function expireCircle(button, target) {
      if (button.dataset.result) return;
      button.dataset.result = "timeout";
      button.dataset.tapState = "timeout";
      button.querySelector("i").hidden = true;
      if (!button.hidden) playInteractionSound(target.states?.timeout?.sound);
      missedCount++;
    }
    let track;
    const bars = [];
    if (tap) {
      layer.onpointerdown = (event) => {
        const pending = circles.filter((button) => !button.hidden && !button.dataset.result);
        if (active() && event.isPrimary && event.button === 0 && config.failOnMiss !== false &&
            pending.length && !circles.some((button) => button.contains(event.target))) finish("failure", pending[0]);
      };
    } else if (rail) {
      const availableTime = engine.railGroup ? engine.railGroup.end - engine.railGroup.start : Infinity;
      const complete = (bar) => {
        if (bar.doneAt != null || outcome) return;
        bar.doneAt = elapsed;
        bar.element.dataset.result = "success";
        if (bars.every((entry) => entry.doneAt != null)) {
          finish("success", bar.element);
          feedbackEnd = Math.max(...bars.map((entry) => entry.doneAt + entry.hold));
        }
      };
      for (const item of window.FMVDemoBuild.railBars(config)) {
        const style = window.FMVDemoBuild.interactionLayout({ ...item, gesture: "rail" });
        const element = insert("interaction-track interaction-rail", style.trackStyle, "沿轨道拖动", style.trackContent);
        const delay = Math.max(0, Math.min(availableTime, Number(item.delay) || 0));
        const bar = { item, element, delay, knob: element.querySelector(".interaction-knob"),
          hold: Math.max(0, Math.min(60, Number(item.rail?.successHold ?? config.rail?.successHold ?? 0.22) || 0)) * 1000 };
        bars.push(bar);
        element.hidden = delay > 0;
        element.onclick = (event) => {
          if (!active() || outcome || element.hidden || bar.doneAt != null || event.detail !== 0) return;
          playInteractionSound(item.sound);
          complete(bar);
        };
      }
      bars.sort((first, second) => first.delay - second.delay);
      layer.onpointerdown = (event) => {
        if (!active() || outcome || !event.isPrimary || event.button !== 0 || pointer) return;
        const bar = bars.find(({ element, doneAt, knob }) => {
          if (element.hidden || doneAt != null) return false;
          const bounds = knob.getBoundingClientRect();
          return Math.hypot(event.clientX - bounds.left - bounds.width / 2, event.clientY - bounds.top - bounds.height / 2) <= Math.max(22, knob.offsetWidth / 2);
        });
        if (!bar) return;
        const angle = parseFloat(bar.element.style.getPropertyValue("--track-angle")) * Math.PI / 180;
        pointer = { id: event.pointerId, bar, x: event.clientX, y: event.clientY, dx: Math.cos(angle), dy: Math.sin(angle) };
        layer.setPointerCapture(event.pointerId);
        bar.element.dataset.dragging = "";
        playInteractionSound(bar.item.sound);
      };
      layer.onpointermove = (event) => {
        if (!active() || outcome || pointer?.id !== event.pointerId || pointer.bar.doneAt != null) return;
        const distance = (event.clientX - pointer.x) * pointer.dx + (event.clientY - pointer.y) * pointer.dy;
        const percent = Math.max(0, Math.min(100, 100 * distance / pointer.bar.element.offsetWidth));
        pointer.bar.element.style.setProperty("--interaction-progress", percent + "%");
        if (percent >= 97) complete(pointer.bar);
      };
      layer.onpointerup = layer.onpointercancel = (event) => {
        if (pointer?.id !== event.pointerId) return;
        const bar = pointer.bar;
        pointer = null;
        delete bar.element.dataset.dragging;
        if (!outcome && bar.doneAt == null) bar.element.style.setProperty("--interaction-progress", "0%");
      };
    } else {
      track = insert("interaction-track interaction-timing", layout.trackStyle, "停止游标", layout.trackContent);
      track.tabIndex = -1;
      track.setAttribute("aria-hidden", "true");
      const target = insert("qte-target interaction-circle timing-target", layout.timingButtonStyle, "在游标抵达得分区时点击", "");
      target.onclick = () => {
        if (!active() || outcome) return;
        playInteractionSound(config.sound);
        const result = progress >= layout.start && progress <= layout.start + layout.range ? "success" : "failure";
        target.dataset.result = result;
        finish(result, track);
      };
    }
    const frame = (now) => {
      if (active()) elapsed += now - last;
      last = now;
      if (outcome && elapsed >= feedbackEnd && active()) {
        engine.resolveQte(outcome === "success", undefined, outcome);
        return;
      }
      if (!outcome) {
        if (tap) {
          circles.forEach((button, index) => {
            const target = layout.targets[index];
            const delay = Number(target.delay || 0) * 1000;
            if (elapsed < delay || button.dataset.result) return;
            button.hidden = false;
            if (!button.dataset.appeared) {
              button.dataset.appeared = "1";
              playInteractionSound(target.states?.waiting?.sound);
            }
            const wait = Number(target.wait || 0) * 1000;
            if (wait > 0 && elapsed - delay >= wait) { expireCircle(button, target); return; }
            const ring = button.querySelector("i");
            const age = elapsed - delay - 110;
            const duration = target.shrink == null ? (timeout ? Math.max(1, timeout - delay - 110) : 650)
              : Math.max(0, Number(target.shrink) || 0) * 1000;
            ring.hidden = age < 0 || duration <= 0;
            if (!ring.hidden) ring.style.transform = "scale(" + (1 + 0.55 * Math.max(0, 1 - age / duration)) + ")";
          });
          if (timeout && elapsed >= timeout) circles.forEach((button, index) => expireCircle(button, layout.targets[index]));
          if (hitCount + missedCount === circles.length) finish(missedCount ? "timeout" : "success");
        } else if (rail) {
          const scheduled = previewClock?.() ?? engine.railGroupTime() ?? elapsed / 1000;
          for (const bar of bars) {
            if (bar.doneAt != null) {
              bar.element.hidden = elapsed >= bar.doneAt + bar.hold;
              continue;
            }
            if (scheduled < bar.delay - 0.001) continue;
            bar.element.hidden = false;
            bar.shownAt ??= elapsed;
            const fade = bar.item.fadeIn ? Math.max(0, Number(bar.item.fadeDuration) || 0) * 1000 : 0;
            bar.element.style.opacity = fade ? Math.min(1, (elapsed - bar.shownAt) / fade) : 1;
            if (timeout && elapsed - bar.shownAt >= timeout) { finish("timeout", bar.element); break; }
          }
        } else if (timeout && elapsed >= timeout) finish("timeout");
        if (track && !rail) {
          const travel = (elapsed * layout.speed / 1000) % 200;
          progress = travel <= 100 ? travel : 200 - travel;
          track.style.setProperty("--interaction-progress", progress + "%");
        }
      }
      ui.choiceRaf = requestAnimationFrame(frame);
    };
    ui.choiceRaf = requestAnimationFrame(frame);
  }

  function onQte(config, railClock) {
    hideChoice();
    startInteractionMusic(config);
    if (config.gesture === "paint") {
      onPaintQte(config);
      return;
    }
    const layer = el.qteLayer;
    if (["tap", "timing", "rail"].includes(config.gesture || "tap")) {
      onModernInteraction({ gesture: "tap", ...config }, railClock);
      return;
    }
    const button = el.qteTarget;
    const gestureLabels = { tap: "单击", repeat: "连点", hold: "长按", charge: "按住蓄力，松手结算", drag: "拖到目标" };
    const gesture = Object.hasOwn(gestureLabels, config.gesture) ? config.gesture : "tap";
    const size = Number(config.size) || 22;
    const clamp = (value, edge) => Math.max(edge, Math.min(100 - edge, value));
    button.style.width = size + "%";
    button.style.left = clamp(config.x ?? 65, size / 2) + "%";
    button.style.top = clamp(config.y ?? 68, size * layer.parentElement.clientWidth / layer.parentElement.clientHeight / 2) + "%";
    const gestureLabel = gestureLabels[gesture];
    const label = typeof config.text === "string" ? config.text.trim() : "";
    button.querySelector("span").textContent = "";
    button.setAttribute("aria-label", label ? label + "，" + gestureLabel : gestureLabel);
    layer.classList.toggle("is-strict", Boolean(config.failOnMiss));
    layer.hidden = false;
    const charge = gesture === "charge" ? window.FMVDemoBuild.chargeMeter(config.charge) : null;
    button.classList.toggle("interaction-circle", Boolean(charge));
    button.classList.toggle("charge-target", Boolean(charge));
    const shake = Number(config.charge?.shake) || 0;
    let meter;
    let needle;
    let chargeReward = null;
    if (charge) {
      if (window.FMVDemoBuild.chargeTailBackgroundEnabled && config.charge?.background?.enabled) {
        showChoiceBackdrop(0, config.previewSource || (engine.activeSceneQte ? engine.node : null), config.charge.background);
      }
      meter = document.createElement("div");
      meter.className = "qte-charge-meter " + charge.variant;
      meter.dataset.qteGenerated = "";
      meter.style.cssText = charge.style;
      meter.setAttribute("role", "progressbar");
      meter.setAttribute("aria-label", "蓄力进度");
      meter.setAttribute("aria-valuemin", "0");
      meter.setAttribute("aria-valuemax", "100");
      meter.setAttribute("aria-valuenow", "0");
      needle = document.createElement("i");
      meter.appendChild(needle);
      layer.appendChild(meter);
      if (config.charge?.appearance) window.FMVDemoBuild.paintChargeAppearance(button, meter, config.charge.appearance);
    }
    const dragging = gesture === "drag";
    const targets = dragging ? config.sources || [{ label: "目标 A", x: config.x ?? 65, y: config.y ?? 68 }] : [];
    button.classList.toggle("qte-source", dragging);
    const targetCircles = targets.map((target, index) => {
      const element = index === 0 ? button : button.cloneNode(true);
      if (index > 0) {
        element.removeAttribute("id");
        element.dataset.qteGenerated = "";
        layer.appendChild(element);
      }
      element.dataset.qteIndex = index;
      element.style.left = target.x + "%";
      element.style.top = target.y + "%";
      element.querySelector("span").textContent = "";
      element.setAttribute("aria-label", target.label);
      return element;
    });
    const drop = el.qteDrop;
    drop.hidden = !dragging;
    drop.style.width = size + "%";
    drop.style.left = (config.dropX ?? 35) + "%";
    drop.style.top = (config.dropY ?? 45) + "%";
    let start = null;
    let countdownStopped = false;
    let taps = 0;
    const tapCount = Math.max(2, Math.round(Number(config.tapCount) || 3));
    const holdTime = (Number(config.holdSeconds) || 1) * 1000;
    const active = () => !engine.paused && !modalStack.length && !document.hidden;
    layer.onpointerdown = (event) => {
      if (!active() || !event.isPrimary || event.button !== 0 || chargeReward) return;
      const pressed = dragging ? targetCircles.find((element) => element.contains(event.target)) :
        button.contains(event.target) ? button : null;
      if (!pressed) {
        if (config.failOnMiss) engine.resolveQte(false);
        return;
      }
      if (start) return;
      if (gesture !== "tap" && !countdownStopped) {
        countdownStopped = true;
        for (const ring of rings) for (const animation of ring.getAnimations()) animation.pause();
      }
      playInteractionSound(charge ? config.charge?.pressSound ?? config.sound : config.sound);
      if (charge) {
        button.dataset.result = "success";
        if (config.charge?.appearance) button.dataset.chargePhase = "held";
      }
      start = { x: event.clientX, y: event.clientY, id: event.pointerId, held: 0, element: pressed };
      pressed.setPointerCapture(event.pointerId);
    };
    layer.onpointermove = (event) => {
      if (!start || start.id !== event.pointerId || !active()) return;
      if (gesture === "drag") start.element.style.translate = (event.clientX - start.x) + "px " + (event.clientY - start.y) + "px";
      if (gesture === "hold" && Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 18) {
        start = null;
        if (config.failOnMiss) engine.resolveQte(false);
      }
    };
    layer.onpointerup = (event) => {
      if (!start || start.id !== event.pointerId || !active()) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const pressed = start.element;
      const held = start.held / 1000;
      start = null;
      if (charge) {
        const state = window.FMVDemoBuild.chargeOutcome(charge, held);
        layer.dataset.chargeResult = state;
        engine.prioritizeQteResult(state === "pass", state === "high" ? "overcharge" : undefined);
        const effect = window.FMVDemoBuild.playInteractionReward(layer, { button, meter }, config.charge?.rewards?.[state]);
        if (effect) {
          chargeReward = { effect, state, left: effect.duration };
          disposeChargeReward = effect.cancel;
          if (!choiceBackdrop && !(state === "pass" && config.charge?.cutOnSuccess === true)) {
            engine.resumeSceneDuringFeedback();
          }
          window.FMVDemoBuild.paintChargeShake(meter, config.charge, 0, 0);
        } else engine.resolveQte(state === "pass", undefined, state === "high" ? "overcharge" : undefined);
        return;
      }
      const distance = Math.hypot(dx, dy);
      pressed.style.translate = "";
      if (gesture === "repeat" && distance < 18) {
        if (++taps >= tapCount) engine.resolveQte(true);
        else button.style.setProperty("--qte-progress", (100 * taps / tapCount) + "%");
        return;
      }
      const box = dragging ? drop.getBoundingClientRect() : null;
      const correct = dragging
        ? distance >= 8 && Math.hypot(event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2) <= box.width / 2
        : gesture === "tap" && distance < 18;
      if (correct || config.failOnMiss) engine.resolveQte(correct, Number(pressed.dataset.qteIndex));
    };
    layer.onpointercancel = () => { if (start) start.element.style.translate = ""; delete button.dataset.result; start = null; };
    button.onclick = (event) => {
      if (event.detail === 0 && gesture === "tap" && active()) {
        playInteractionSound(config.sound);
        engine.resolveQte(true);
      }
    };
    const buttonRing = button.querySelector("i");
    buttonRing.hidden = false;
    const rings = dragging ? targetCircles.map((target) => target.querySelector("i")) : [buttonRing];
    for (const ring of rings) {
      ring.hidden = false;
      ring.getAnimations().forEach((animation) => animation.cancel());
      ring.style.transform = "";
    }
    let left = Math.max(0, Math.min(60, Number(config.timeout) || 0)) * 1000;
    if (!left) {
      if (!charge) for (const ring of rings) ring.animate([{ transform: "scale(1.5)" }, { transform: "scale(1)" }], { duration: 450 });
      if (gesture !== "hold" && !charge) return;
    }
    const total = left;
    let last = performance.now();
    const frame = (now) => {
      const backdrop = charge && choiceBackdrop;
      if (backdrop?.ready && backdrop.period && active()) {
        backdrop.loopElapsed += (now - last) / 1000;
        if (backdrop.loopElapsed >= backdrop.period) {
          backdrop.loopElapsed %= backdrop.period;
          backdrop.finished = false;
          backdrop.video.currentTime = backdrop.start;
          syncChoiceBackdrop();
        }
      }
      if (chargeReward) {
        const running = active();
        chargeReward.effect.setPaused(!running);
        if (running) chargeReward.left -= now - last;
        last = now;
        if (chargeReward.left <= 0) {
          engine.resolveQte(chargeReward.state === "pass", undefined, chargeReward.state === "high" ? "overcharge" : undefined);
        } else ui.choiceRaf = requestAnimationFrame(frame);
        return;
      }
      if (active()) {
        if (charge && start) start.held += now - last;
        if (!countdownStopped) left = Math.max(0, left - (now - last));
        if (gesture === "hold" && start) {
          start.held += now - last;
          if (start.held >= holdTime && (countdownStopped || !total || left > 0)) {
            engine.resolveQte(true);
            return;
          }
        }
      }
      if (charge) {
        const percent = Math.min(100, (start?.held || 0) / (charge.scale * 1000) * 100);
        needle.style.left = percent + "%";
        meter.style.setProperty("--charge-fill-width", percent + "%");
        if (shake) window.FMVDemoBuild.paintChargeShake(meter, config.charge, percent, start?.held || 0);
        meter.setAttribute("aria-valuenow", String(Math.round(percent)));
      }
      if (gesture === "hold") button.style.setProperty("--qte-progress", (100 * (start?.held || 0) / holdTime) + "%");
      last = now;
      if (total && !charge) for (const ring of rings) ring.style.transform = "scale(" + (1 + 0.5 * left / total) + ")";
      if (total && !countdownStopped && left === 0 && active()) engine.resolveQte(false);
      else ui.choiceRaf = requestAnimationFrame(frame);
    };
    ui.choiceRaf = requestAnimationFrame(frame);
  }

  function hideChoice() {
    choiceStill?.controller.abort();
    choiceStill?.canvas?.remove();
    choiceStill = null;
    finishInteractionMusic();
    disposeChargeReward?.();
    disposeChargeReward = null;
    disposePaintQte?.();
    disposePaintQte = null;
    el.qteLayer.hidden = true;
    el.qteLayer.onpointerdown = el.qteLayer.onpointermove = el.qteLayer.onpointerup = el.qteLayer.onpointercancel = null;
    el.qteLayer.querySelectorAll("[data-qte-generated]").forEach((element) => element.remove());
    el.qteTarget.hidden = false;
    delete el.qteTarget.dataset.result;
    delete el.qteTarget.dataset.chargePhase;
    delete el.qteLayer.dataset.interactionOutcome;
    delete el.qteLayer.dataset.chargeResult;
    el.qteTarget.style.translate = "";
    el.qteTarget.style.removeProperty("--qte-progress");
    cancelAnimationFrame(ui.choiceRaf);
    ui.choiceRaf = 0;
    if (choiceBackdrop) {
      const { video } = choiceBackdrop;
      choiceBackdrop = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
      video.remove();
    }
    el.choiceLayer.hidden = true;
    el.choiceList.innerHTML = "";
    el.choiceTimer.hidden = true;
  }

  // ================================================================ ending

  function onEnding(data) {
    releaseStageFrame();
    const ending = data.ending;
    hidePlayerControls();
    clearAutoTimer();
    cancelAnimationFrame(ui.typeRaf);
    hideSubtitle();
    hideChoice();
    hideLoading();
    hideAutoplay();
    engine.setAuto(false);
    engine.setSkip(false);

    const meta = storage.getMeta();
    const unlocked = story.endings.filter((e) => meta.endings[e.id]).length;
    const idx = story.endings.findIndex((e) => e.id === ending.id);
    const videos = sceneIndex.filter((s) => meta.videos[s.src]).length;

    endingOpen = true;
    el.endingRoot.hidden = false;
    el.endingRoot.innerHTML =
      '<div class="ending-card">' +
      '<p class="ending-rank">' + esc(ending.rank || "END") +
      " · ENDING " + String(idx + 1).padStart(2, "0") + " / " + String(endingTotal).padStart(2, "0") + "</p>" +
      "<h2>" + esc(ending.title) + "</h2>" +
      '<div class="ending-rule"></div>' +
      '<p class="ending-desc">' + esc(ending.desc) + "</p>" +
      '<div class="ending-stats">' +
      "<span>本周目 <b>" + L.formatTime(engine.state.playtime) + "</b></span>" +
      "<span>已解锁结局 <b>" + unlocked + " / " + endingTotal + "</b></span>" +
      "<span>已解锁影像 <b>" + videos + " / " + sceneIndex.length + "</b></span>" +
      "</div>" +
      '<div class="ending-actions">' +
      '<button class="ghost-btn is-primary" data-ending-action="title">回到标题</button>' +
      '<button class="ghost-btn" data-ending-action="tree">已抵达剧情树</button>' +
      '<button class="ghost-btn" data-ending-action="load">读取存档</button>' +
      '<button class="ghost-btn" data-ending-action="gallery">回忆图鉴</button>' +
      "</div></div>";
    sfx.confirm();
    refreshMenu();
    flushPlaytime();
  }

  function hideEnding() {
    endingOpen = false;
    el.endingRoot.hidden = true;
    el.endingRoot.innerHTML = "";
  }

  function onEndingAction(action) {
    sfx.click();
    if (action === "title") {
      showMenu();
    } else if (action === "tree") {
      showStoryTree(sceneBeforeLastChoice() || fallbackCutoffScene(), engine && engine.node && engine.node.ending
        ? (story.endings || []).find((item) => item.id === engine.node.ending)
        : null);
    } else if (action === "load") {
      openSave("load");
    } else if (action === "gallery") {
      openGallery("endings");
    }
  }

  // ============================================================= auto-save

  function scheduleAutosave(nodeId) {
    clearTimeout(ui.autosaveTimer);
    const expected = nodeId || (engine ? engine.state.nodeId : null);
    ui.autosaveTimer = setTimeout(() => {
      if (!engine || !engine.node || engine.state.nodeId !== expected) return;
      const result = storage.saveSlot("auto", engine.snapshot());
      if (result.ok) {
        flashAutosave();
        refreshMenu();
      }
    }, 500);
  }

  function flashAutosave() {
    el.autosave.classList.add("is-on");
    clearTimeout(flashAutosave.timer);
    flashAutosave.timer = setTimeout(() => el.autosave.classList.remove("is-on"), 1700);
  }

  // ============================================================== transport

  function onStageClick() {
    if (modalStack.length || endingOpen) return;
    if (currentScreen !== "game" || !engine || !engine.node) return;
    if (engine.choiceOpen) return;
    togglePlayerControls();
  }

  function advanceDialogue() {
    if (modalStack.length || endingOpen) return;
    if (currentScreen !== "game" || !engine || !engine.node) return;
    if (engine.paused) {
      hideAutoplay();
      engine.resume();
      return;
    }
    if (engine.skip) {
      engine.setSkip(false);
      return;
    }
    if (engine.choiceOpen) return;
    if (ui.typing) {
      finishTyping();
      return;
    }
    engine.advance();
  }

  function showPlayerControls(autoHide) {
    if (!el.playerControls) return;
    if (currentScreen !== "game" || !engine || !engine.node || engine.choiceOpen) return;
    el.playerControls.hidden = false;
    syncPlayerControls();
    clearTimeout(ui.controlsTimer);
    if (autoHide !== false && !engine.paused && !engine.skip) {
      ui.controlsTimer = setTimeout(hidePlayerControls, 4000);
    }
  }

  function hidePlayerControls() {
    clearTimeout(ui.controlsTimer);
    if (el.playerControls) el.playerControls.hidden = true;
  }

  function togglePlayerControls() {
    if (!el.playerControls) return;
    if (el.playerControls.hidden) showPlayerControls();
    else hidePlayerControls();
  }

  function syncPlayerControls() {
    if (!el.playerControls) return;
    const paused = Boolean(engine && engine.paused);
    const skip = Boolean(engine && engine.skip);
    el.pcPause.hidden = paused;
    el.pcPlay.hidden = !paused;
    el.pcForward.hidden = !engine?.canFastForward();
    if (el.pcSkip) {
      el.pcSkip.classList.toggle("is-active", skip);
      el.pcSkip.setAttribute("aria-pressed", skip ? "true" : "false");
    }
  }

  function pauseFromControls() {
    if (!engine || !engine.node) return;
    engine.pause();
    showPlayerControls(false);
    sfx.click();
  }

  function resumeFromControls() {
    if (!engine || !engine.node) return;
    engine.resume();
    showPlayerControls();
    sfx.click();
  }

  function skipFromControls() {
    skipCurrentNode();
  }

  function skipCurrentNode() {
    if (!engine || !engine.node || engine.choiceOpen) return;
    hidePlayerControls();
    engine.finishNode();
    sfx.click();
  }

  function toggleAuto() {
    if (!engine || !engine.node) return;
    engine.setAuto(!engine.auto);
    sfx.click();
    if (engine.auto) {
      if (!ui.typing && ui.fullText) scheduleAuto();
      else if (!ui.typing && !ui.fullText) engine.advance();
    }
  }

  function scheduleAuto() {
    clearAutoTimer();
    if (!engine || !engine.auto) return;
    const text = ui.fullText || "";
    const delay = Math.max(500, settings.autoDelay + Math.min(2200, text.length * 28));
    ui.autoTimer = setTimeout(() => {
      if (!engine || !engine.auto || engine.paused || engine.choiceOpen || modalStack.length) return;
      engine.advance();
    }, delay);
  }

  function clearAutoTimer() {
    clearTimeout(ui.autoTimer);
    ui.autoTimer = 0;
  }

  function updateAutoUI(on) {
    el.autoBtn.classList.toggle("is-active", Boolean(on));
    el.autoBtn.setAttribute("aria-pressed", on ? "true" : "false");
    if (!on) clearAutoTimer();
  }

  function updateSkipUI(on) {
    el.skipBtn.classList.toggle("is-active", Boolean(on));
    el.skipBtn.setAttribute("aria-pressed", on ? "true" : "false");
  }

  function hideLoading() {
    el.loadingVeil.hidden = true;
  }

  function hideAutoplay() {
    el.autoplayVeil.hidden = true;
  }

  function updateDebug() {
    if (!debugMode) return;
    if (!engine || !engine.state.nodeId) {
      el.debugBadge.hidden = true;
      return;
    }
    el.debugBadge.hidden = false;
    el.debugBadge.textContent =
      engine.state.nodeId + "  line " + engine.lineIndex +
      "\n" + JSON.stringify(engine.state.flags);
  }

  // ================================================================== toast

  function toast(text, ms) {
    if (!text) return;
    el.toast.textContent = text;
    el.toast.classList.add("is-on");
    clearTimeout(ui.toastTimer);
    ui.toastTimer = setTimeout(() => el.toast.classList.remove("is-on"), ms || 2000);
  }

  // ================================================================= modals

  function showJournalUnlock(item) {
    if (!item) return;
    const notice = document.createElement("span");
    notice.className = "journal-unlock";
    notice.style.left = (item.x ?? 50) + "%";
    notice.style.top = (item.y ?? 35) + "%";
    notice.setAttribute("role", "status");
    notice.innerHTML = journalImage(item) + '<b style="' + journalTitleStyle(item, true) + '">' + esc(item.title) + '</b>';
    el.app.appendChild(notice);
    const animation = notice.animate([
      { opacity: 0, transform: "translate(-50%, -35%) scale(.85)" },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.22 },
      { opacity: 1, transform: "translate(-50%, -50%) scale(1)", offset: 0.62 },
      { opacity: 0, transform: "translate(-50%, -105%) scale(1)" },
    ], { duration: 1550, easing: "ease-out" });
    animation.finished.then(() => notice.remove(), () => notice.remove());
  }

  function updateJournalCount() {
    const count = $("[data-journal-count]");
    if (count) count.textContent = String(engine?.journalUnlocked?.size || "");
  }

  function journalImage(item) {
    return /^data:image\/(png|jpeg|webp);base64,/i.test(item.image || "")
      ? '<img src="' + esc(item.image) + '" alt="">' : "";
  }

  function journalTitleStyle(item, scaled = false) {
    const color = /^#[0-9a-f]{6}$/i.test(item.titleColor || "") ? item.titleColor : "#ffffff";
    const size = Math.max(12, Math.min(36, Number(item.titleSize) || 18));
    return 'color:' + color + ';font-size:' + (scaled ? 'calc(' + size + ' * 100cqw / 390)' : size + 'px');
  }

  function openJournal() {
    if (currentScreen !== "game" || modalStack.length) return;
    if (pauseGameForModal()) ui.resumeAfterModal = true;
    const unlocked = [...(engine?.journalUnlocked || [])].map((id) => journalItems.get(id)).filter(Boolean);
    openModal({
      title: "背包",
      body: unlocked.length ? '<div class="journal-grid">' + unlocked.map((item, index) =>
        '<button type="button" class="journal-list-card" data-journal-open="' + index + '">' +
        journalImage(item) + '<b style="' + journalTitleStyle(item) + '">' + esc(item.title) + '</b></button>').join("") + '</div>' :
        '<p class="journal-empty">还没有日志</p>',
      onMount(body, modal) {
        $$("[data-journal-open]", body).forEach((button) => button.onclick = () => {
          const item = unlocked[Number(button.dataset.journalOpen)];
          modal.inert = true;
          const style = story.journalAppearance || {};
          const fit = style.fit === "cover" ? "cover" : "contain";
          const opacity = Math.max(0, Math.min(100, Number(style.opacity ?? 100))) / 100;
          const width = Math.max(40, Math.min(100, Number(style.width ?? 100)));
          const detail = openModal({
            title: item.title,
            bodyClass: "journal-detail",
            body: '<figure style="--journal-image-fit:' + fit + ';--journal-image-opacity:' + opacity +
              ';--journal-image-width:' + width + '%">'  + journalImage(item) + '<figcaption>' + esc(item.detail || "") + '</figcaption></figure>',
            onClose() {
              modal.inert = false;
              button.focus({ preventScroll: true });
            },
          });
          detail.querySelector("h2").style.cssText = journalTitleStyle(item);
        });
      },
    });
  }

  function openModal(options) {
    hidePlayerControls();
    const opts = options || {};
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    const modal = document.createElement("section");
    modal.className =
      "modal" + (opts.wide ? " is-wide" : "") + (opts.narrow ? " is-narrow" : "");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.innerHTML =
      '<header class="modal-head">' +
      "<div>" +
      (opts.kicker ? '<p class="modal-kicker">' + esc(opts.kicker) + "</p>" : "") +
      "<h2>" + esc(opts.title || "") + "</h2>" +
      (opts.sub ? '<p class="modal-sub">' + esc(opts.sub) + "</p>" : "") +
      "</div>" +
      '<button class="modal-close" type="button" aria-label="关闭">×</button>' +
      "</header>" +
      '<div class="modal-body ' + (opts.bodyClass || "") + '"></div>';
    const body = modal.querySelector(".modal-body");
    if (opts.body) body.innerHTML = opts.body;
    backdrop.appendChild(modal);
    el.modalRoot.appendChild(backdrop);

    const entry = { backdrop: backdrop, onClose: opts.onClose };
    modalStack.push(entry);

    modal.querySelector(".modal-close").addEventListener("click", () => closeModal());
    if (opts.dismissible !== false) {
      backdrop.addEventListener("mousedown", (e) => {
        if (e.target === backdrop) closeModal();
      });
    }
    if (opts.onMount) opts.onMount(body, modal, closeModal);

    setTimeout(() => {
      const target = modal.querySelector("[data-autofocus]") || modal.querySelector(".modal-close");
      if (target) target.focus({ preventScroll: true });
    }, 30);
    return modal;
  }

  function closeModal() {
    const entry = modalStack.pop();
    if (!entry) return;
    entry.backdrop.classList.add("is-closing");
    setTimeout(() => entry.backdrop.remove(), 220);
    if (entry.onClose) entry.onClose();
    if (!modalStack.length) {
      if (
        ui.resumeAfterModal &&
        currentScreen === "game" &&
        !endingOpen &&
        engine &&
        !engine.finishedNode
      ) {
        engine.resume();
        if (engine.auto && !ui.typing) scheduleAuto();
      }
      ui.resumeAfterModal = false;
    }
  }

  function closeAllModals() {
    ui.resumeAfterModal = false;
    while (modalStack.length) {
      const entry = modalStack.pop();
      entry.backdrop.remove();
      if (entry.onClose) entry.onClose();
    }
    // closeModal() defers removal for its fade-out; clear any stragglers so
    // they cannot swallow a click on the newly shown screen.
    if (el.modalRoot) el.modalRoot.innerHTML = "";
  }

  function confirmDialog(opts) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        closeModal();
        resolve(value);
      };
      openModal({
        kicker: opts.kicker || "CONFIRM",
        title: opts.title || "确认",
        narrow: true,
        body:
          '<p class="confirm-body">' + esc(opts.message || "") + "</p>" +
          '<div class="confirm-actions">' +
          '<button class="ghost-btn" type="button" data-confirm="cancel">' + esc(opts.cancelText || "取消") + "</button>" +
          '<button class="ghost-btn ' + (opts.danger ? "" : "is-primary") + '" type="button" data-confirm="ok">' +
          esc(opts.okText || "确定") + "</button>" +
          "</div>",
        onMount(body) {
          body.querySelector('[data-confirm="cancel"]').addEventListener("click", () => finish(false));
          body.querySelector('[data-confirm="ok"]').addEventListener("click", () => finish(true));
        },
        onClose() {
          if (!settled) {
            settled = true;
            resolve(false);
          }
        },
      });
    });
  }

  function pauseGameForModal() {
    if (currentScreen !== "game" || !engine || !engine.node) return false;
    if (engine.paused || engine.choiceOpen || engine.finishedNode) return false;
    engine.pause();
    return true;
  }

  // ================================================================== save

  function openSave(mode) {
    if (mode === "save" && (!engine || !engine.node)) return;
    if (pauseGameForModal()) ui.resumeAfterModal = true;
    ui.currentMode = mode;
    const isLoad = mode === "load";
    openModal({
      kicker: isLoad ? "LOAD" : "SAVE",
      title: isLoad ? "读取存档" : "保存进度",
      sub: isLoad
        ? "自动存档会在每个剧情节点更新；手动存档共六个位置。"
        : "选择存档位写入当前进度；自动存档始终保留最近节点。",
      body:
        '<div class="slot-grid" id="slot-grid"></div>' +
        '<p class="save-hint">存档保存在当前浏览器（localStorage）。换设备请到「设置 → 存档管理」导出 JSON。</p>',
      onMount(body) {
        renderSlots(mode, body.querySelector("#slot-grid"));
      },
    });
  }

  function renderSlots(mode, container) {
    if (!container) return;
    const entries = storage.listSlots();
    // auto first
    entries.sort((a, b) => (a.slot === "auto" ? -1 : b.slot === "auto" ? 1 : 0));
    container.innerHTML = "";
    entries.forEach((entry) => {
      container.appendChild(buildSlotCard(entry, mode));
    });
  }

  function buildSlotCard(entry, mode) {
    const data = entry.data;
    const isAuto = entry.slot === "auto";
    const filled = Boolean(data);
    const title = isAuto ? "自动存档" : "存档 " + String(entry.slot).padStart(2, "0");
    const disabled = (mode === "save" && isAuto) || (mode === "load" && !filled);
    const div = document.createElement("div");
    div.className =
      "slot-card" +
      (filled ? "" : " is-empty") +
      (isAuto ? " is-auto" : "") +
      (disabled ? " is-disabled" : "");
    div.dataset.slot = String(entry.slot);
    div.setAttribute("role", "button");
    div.tabIndex = disabled ? -1 : 0;
    div.setAttribute("aria-disabled", disabled ? "true" : "false");

    const thumb = filled && data.thumb
      ? '<div class="slot-thumb" style="background-image:url(&quot;' + esc(cssUrl(data.thumb)) + '&quot;)"></div>'
      : '<div class="slot-thumb"><span class="slot-none">' + (filled ? "影" : "空") + "</span></div>";

    const meta = filled
      ? L.formatTime(data.playtime) + " · " + L.formatDate(data.ts)
      : "—";
    const chapter = filled ? data.chapterTitle || data.sceneTitle || "—" : "空存档位";
    const preview = filled ? data.preview || "—" : "点击写入当前进度";

    div.innerHTML =
      thumb +
      '<div class="slot-body">' +
      '<div class="slot-title"><b>' + esc(title) + "</b><span>" +
      (disabled ? (isAuto ? "自动" : "锁定") : filled ? (mode === "save" ? "覆盖" : "读取") : "写入") +
      "</span></div>" +
      '<div class="slot-chapter">' + esc(chapter) + "</div>" +
      '<div class="slot-preview">' + esc(preview) + "</div>" +
      '<div class="slot-meta">' + esc(meta) + "</div>" +
      "</div>" +
      (mode === "load" && filled && !isAuto
        ? '<button class="slot-delete" type="button" title="删除存档" aria-label="删除存档">×</button>'
        : "");

    if (!disabled) {
      const activate = () => {
        if (mode === "save") saveToSlot(entry.slot);
        else loadFromSlot(entry.slot);
      };
      div.addEventListener("click", (e) => {
        if (e.target.closest(".slot-delete")) return;
        activate();
      });
      div.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      });
    }

    const del = div.querySelector(".slot-delete");
    if (del) {
      del.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteSlot(entry.slot);
      });
    }
    return div;
  }

  function saveToSlot(slot) {
    if (!engine || !engine.node) return;
    const existing = storage.loadSlot(slot);
    const doSave = () => {
      const snapshot = engine.snapshot();
      const result = storage.saveSlot(slot, snapshot);
      if (!result.ok) {
        activity.record("error", "存档失败", result.error);
        toast(result.error || "保存失败");
        return;
      }
      activity.record("info", "保存存档", String(slot));
      toast("已保存至存档 " + String(slot).padStart(2, "0"));
      sfx.confirm();
      const grid = $("#slot-grid");
      if (grid) renderSlots("save", grid);
      refreshMenu();
    };
    if (existing) {
      confirmDialog({
        title: "覆盖存档",
        message: "存档 " + String(slot).padStart(2, "0") + " 已有进度，确定覆盖吗？",
        okText: "覆盖",
      }).then((ok) => {
        if (ok) doSave();
      });
    } else {
      doSave();
    }
  }

  function loadFromSlot(slot) {
    const data = storage.loadSlot(slot);
    if (!data) return;
    loadSnapshot(data);
  }

  function deleteSlot(slot) {
    confirmDialog({
      title: "删除存档",
      message: "确定删除存档 " + String(slot).padStart(2, "0") + "？此操作不可恢复。",
      okText: "删除",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      storage.deleteSlot(slot);
      const grid = $("#slot-grid");
      if (grid) renderSlots("load", grid);
      refreshMenu();
      toast("存档已删除");
    });
  }

  // =============================================================== settings

  function openGameplayDemo() {
    openModal({
      title: "蓄力",
      bodyClass: "gameplay-trial-body",
      body: '<label for="gameplay-mode-trial">玩法 <select id="gameplay-mode-trial" class="select"><option value="charge">蓄力</option></select></label>' +
        '<label data-trial-sample-label hidden>样例 <select class="select" data-trial-sample></select></label><div data-gameplay-charge></div><button class="ghost-btn" type="button" data-gameplay-reset>重置试玩</button>',
      onMount(body) {
        const shared = window.FMVDemoBuild;
        const samples = shared.gameplaySamples(story.gameplayDemo);
        const picker = body.querySelector("[data-trial-sample]");
        for (const { id, name } of samples) picker.add(new Option(name, id));
        body.querySelector("[data-trial-sample-label]").hidden = !samples.length;
        if (samples.some(({ id }) => id === story.gameplayDemo?.activeSampleId)) picker.value = story.gameplayDemo.activeSampleId;
        const mount = () => {
          const sample = samples.find(({ id }) => id === picker.value);
          const config = sample?.config || window.FMVGameplayCharge.fresh();
          const trial = shared.mountSingleCharge(body.querySelector("[data-gameplay-charge]"), () => config, { sampleId: sample?.id });
          body.querySelector("[data-gameplay-reset]").onclick = trial.reset;
        };
        picker.onchange = mount;
        mount();
      },
    });
  }

  function openSettings() {
    if (currentScreen === "menu") {
      return openModal({
        title: "设置",
        sub: "完整视频保存在当前浏览器。缓存无固定有效期，但清理网站数据或设备存储不足时可能被删除。",
        body: '<div data-video-cache-settings></div><button class="ghost-btn" type="button" data-gameplay-demo>游戏性 Demo</button>',
        onMount(body) {
          body.querySelector("[data-video-cache-settings]").append(cacheButton);
          body.querySelector("[data-gameplay-demo]").onclick = openGameplayDemo;
        },
      });
    }
    if (pauseGameForModal()) ui.resumeAfterModal = true;
    const modal = openModal({
      kicker: "SETTINGS",
      title: "设置",
      sub: "所有选项即时生效，并自动保存在本机。",
      wide: true,
      body: '<button class="ghost-btn" type="button" data-gameplay-demo>游戏性 Demo</button>' + settingsBody(),
      onMount(body) {
        body.querySelector("[data-gameplay-demo]").onclick = openGameplayDemo;
        bindSettings(body);
      },
    });
    return modal;
  }

  function settingsBody() {
    const pct = (v) => Math.round(v * 100) + "%";
    return (
      '<div class="settings-grid">' +
      '<section class="settings-section">' +
      "<h3>音量</h3>" +
      settingRange("master", "主音量", pct(settings.master), Math.round(settings.master * 100), "volume") +
      settingRange("bgm", "音乐", pct(settings.bgm), Math.round(settings.bgm * 100), "volume") +
      settingRange("sfx", "音效", pct(settings.sfx), Math.round(settings.sfx * 100), "volume") +
      settingRange("voice", "语音 / 影片音量", pct(settings.voice), Math.round(settings.voice * 100), "volume") +
      "</section>" +
      '<section class="settings-section">' +
      "<h3>阅读</h3>" +
      '<div class="setting-row"><label for="set-speed">文本速度</label>' +
      '<select id="set-speed" data-setting="textSpeed" data-kind="number">' +
      option(0, "瞬间显示", settings.textSpeed === 0) +
      option(20, "慢", settings.textSpeed === 20) +
      option(45, "标准", settings.textSpeed === 45) +
      option(75, "快", settings.textSpeed === 75) +
      "</select><span></span></div>" +
      settingRange("autoDelay", "自动播放间隔", (settings.autoDelay / 1000).toFixed(1) + "s", Math.round(settings.autoDelay / 100), "seconds") +
      settingRange("subtitleScale", "字幕大小", pct(settings.subtitleScale), Math.round(settings.subtitleScale * 100), "percent") +
      switchRow("skipUnread", "允许跳过未读内容", settings.skipUnread) +
      "</section>" +
      '<section class="settings-section">' +
      "<h3>显示与操作</h3>" +
      '<div class="setting-row"><label for="set-thumb-hand">持机手</label><select id="set-thumb-hand" data-setting="thumbHand" data-kind="hand">' +
      option("right", "右手", settings.thumbHand !== "left") + option("left", "左手", settings.thumbHand === "left") + "</select><span></span></div>" +
      switchRow("reduceMotion", "减少界面动效", settings.reduceMotion) +
      '<div class="settings-actions">' +
      '<button class="small-btn" type="button" data-cmd="fullscreen">切换全屏</button>' +
      '<button class="small-btn" type="button" data-cmd="help">操作说明</button>' +
      "</div>" +
      "</section>" +
      '<section class="settings-section">' +
      "<h3>存档管理</h3>" +
      '<p class="modal-sub" style="margin-top:0">存档只保存在本机浏览器。导出 JSON 可以在另一台设备或另一个浏览器恢复。</p>' +
      '<div class="settings-actions">' +
      '<button class="small-btn" type="button" data-cmd="export">导出存档</button>' +
      '<button class="small-btn" type="button" data-cmd="import">导入存档</button>' +
      '<button class="small-btn is-danger" type="button" data-cmd="reset">清除全部数据</button>' +
      "</div>" +
      "</section>" +
      "</div>" +
      keymapBody()
    );
  }

  function settingRange(key, label, display, value, kind) {
    return (
      '<div class="setting-row"><label for="set-' + key + '">' + esc(label) + "</label>" +
      '<input id="set-' + key + '" type="range" data-setting="' + key + '" data-kind="' + kind + '" ' +
      'min="' + (kind === "seconds" ? 6 : kind === "percent" ? 85 : 0) + '" ' +
      'max="' + (kind === "seconds" ? 40 : kind === "percent" ? 130 : 100) + '" ' +
      'step="' + (kind === "seconds" ? 1 : 1) + '" value="' + value + '">' +
      '<output class="value" data-value="' + key + '">' + esc(display) + "</output></div>"
    );
  }

  function switchRow(key, label, value) {
    return (
      '<div class="switch-row"><span>' + esc(label) + "</span>" +
      '<button class="switch" type="button" role="switch" data-toggle="' + key + '" ' +
      'aria-checked="' + (value ? "true" : "false") + '" aria-label="' + esc(label) + '"></button></div>'
    );
  }

  function option(value, label, selected) {
    return '<option value="' + value + '"' + (selected ? " selected" : "") + ">" + esc(label) + "</option>";
  }

  function keymapBody() {
    return (
      '<div class="keymap">' +
      "<span><kbd>Space</kbd>推进对白</span>" +
      "<span><kbd>A</kbd>自动</span>" +
      "<span><kbd>Ctrl</kbd>按住跳过</span>" +
      "<span><kbd>B</kbd>回想</span>" +
      "<span><kbd>S</kbd>存档</span>" +
      "<span><kbd>L</kbd>读档</span>" +
      "<span><kbd>Esc</kbd>暂停</span>" +
      "<span><kbd>F</kbd>全屏</span>" +
      "<span><kbd>1-9</kbd>选择选项</span>" +
      "</div>"
    );
  }

  function bindSettings(body) {
    $$("[data-setting]", body).forEach((input) => {
      const key = input.dataset.setting;
      const kind = input.dataset.kind || "volume";
      const apply = () => {
        let value;
        if (kind === "volume" || kind === "percent") value = Number(input.value) / 100;
        else if (kind === "seconds") value = Number(input.value) * 100;
        else if (kind === "hand") value = input.value === "left" ? "left" : "right";
        else value = Number(input.value);
        updateSetting(key, value);
        const out = body.querySelector('[data-value="' + key + '"]');
        if (out) {
          if (key === "autoDelay") out.textContent = (settings.autoDelay / 1000).toFixed(1) + "s";
          else if (key === "textSpeed") out.textContent = "";
          else out.textContent = Math.round((kind === "percent" ? settings[key] : settings[key]) * 100) + "%";
        }
      };
      input.addEventListener("input", apply);
      input.addEventListener("change", apply);
    });

    $$("[data-toggle]", body).forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.toggle;
        const value = btn.getAttribute("aria-checked") !== "true";
        btn.setAttribute("aria-checked", value ? "true" : "false");
        updateSetting(key, value);
        sfx.click();
      });
    });

    $$("[data-cmd]", body).forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmd = btn.dataset.cmd;
        if (cmd === "fullscreen") toggleFullscreen();
        else if (cmd === "export") exportSaves();
        else if (cmd === "import") importSaves();
        else if (cmd === "reset") resetEverything();
        else if (cmd === "help") openHelp();
        sfx.click();
      });
    });
  }

  function updateSetting(key, value) {
    const patch = {};
    patch[key] = value;
    settings = storage.saveSettings(patch);
    audio.apply(settings);
    sfx.apply(settings);
    if (engine) engine.updateSettings(settings);
    applyAppearance();
    if (key === "voice") {
      try {
        voiceAudio.volume = Math.max(0, Math.min(1, settings.master * settings.voice));
      } catch (_) {}
    }
  }

  function applyAppearance() {
    document.documentElement.style.setProperty("--sub-scale", settings.subtitleScale);
    document.body.classList.toggle("reduce-motion", Boolean(settings.reduceMotion));
    $("#app").classList.toggle("thumb-left", settings.thumbHand === "left");
  }

  function toggleFullscreen() {
    const doc = document;
    if (!doc.fullscreenElement) {
      const p = document.documentElement.requestFullscreen && document.documentElement.requestFullscreen();
      if (p && p.catch) p.catch(() => toast("浏览器拒绝了全屏请求"));
    } else if (doc.exitFullscreen) {
      doc.exitFullscreen().catch(() => {});
    }
  }

  function exportSaves() {
    const blob = new Blob([storage.exportAll()], { type: "application/json" });
    const a = document.createElement("a");
    const d = new Date();
    const stamp =
      d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0") +
      "-" + String(d.getHours()).padStart(2, "0") + String(d.getMinutes()).padStart(2, "0");
    a.href = URL.createObjectURL(blob);
    a.download = story.id + "-save-" + stamp + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast("存档已导出");
  }

  function importSaves() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const result = storage.importAll(String(reader.result || ""));
        if (!result.ok) {
          toast(result.error || "导入失败");
          return;
        }
        toast("导入成功，正在刷新…");
        setTimeout(() => location.reload(), 700);
      };
      reader.readAsText(file);
    });
    input.click();
  }

  function resetEverything() {
    confirmDialog({
      title: "清除全部数据",
      message: "将删除所有存档、结局解锁、已读记录与设置。此操作不可恢复。",
      okText: "全部清除",
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      storage.resetAll();
      location.reload();
    });
  }

  function openHelp() {
    openModal({
      kicker: "HELP",
      title: "操作说明",
      narrow: true,
      body:
        '<p class="confirm-body">点击画面或按 Space / Enter：显示下一句；对白打字中会先补全当前句。<br><br>' +
        "按住 Ctrl：快进，遇到选项自动停下。<br>" +
        "A：自动播放；B：回想；S / L：存读档；Esc：暂停菜单。<br><br>" +
        "选项里的灰色条目表示条件不足，需要在前面的剧情里积累对应的变量或条件。</p>" +
        '<div class="keymap">' + keymapBody().replace(/^<div class="keymap">|<\/div>$/g, "") + "</div>",
    });
  }

  // ================================================================ backlog

  function openBacklog() {
    if (!engine || !engine.node) return;
    if (pauseGameForModal()) ui.resumeAfterModal = true;
    const history = engine.state.history || [];
    const rows = history
      .map((entry) => {
        if (entry.choice) {
          return (
            '<div class="log-row is-choice"><p class="log-choice">▸ 你选择了：' +
            esc(entry.choice) + "</p></div>"
          );
        }
        return (
          '<div class="log-row"><div class="log-who">' + esc(entry.who || "旁白") + "</div>" +
          '<p class="log-text"' + (entry.voice ? ' data-voice="' + esc(entry.voice) + '"' : "") + ">" +
          esc(entry.text) + "</p></div>"
        );
      })
      .join("");
    openModal({
      kicker: "BACKLOG",
      title: "回想",
      sub: history.length ? "共 " + history.length + " 条记录" : "还没有记录",
      wide: true,
      body: rows ? '<div class="backlog-list">' + rows + "</div>" : '<p class="log-empty">雾里还没有留下声音。</p>',
      onMount(body) {
        const list = body.querySelector(".backlog-list");
        if (list) body.scrollTop = body.scrollHeight;
        $$("[data-voice]", body).forEach((p) => {
          p.style.cursor = "pointer";
          p.title = "点击重播语音";
          p.addEventListener("click", () => playVoice(p.dataset.voice));
        });
      },
    });
  }

  // ================================================================ gallery

  function openGallery(tab) {
    if (pauseGameForModal()) ui.resumeAfterModal = true;
    const initial = tab || "endings";
    const modal = openModal({
      kicker: "ARCHIVE",
      title: "回忆图鉴",
      sub: "结局、影像与本周目数据。未解锁的内容以剪影显示。",
      wide: true,
      body:
        '<div class="tabs">' +
        '<button class="tab" data-tab="endings" type="button">结局</button>' +
        '<button class="tab" data-tab="videos" type="button">影像</button>' +
        '<button class="tab" data-tab="data" type="button">数据</button>' +
        "</div>" +
        '<div id="gallery-body"></div>',
    });
    const body = modal.querySelector("#gallery-body");
    const tabs = $$(".tab", modal);
    const select = (name) => {
      tabs.forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
      renderGallery(body, name);
    };
    tabs.forEach((t) => t.addEventListener("click", () => select(t.dataset.tab)));
    select(initial);
  }

  function renderGallery(container, tab) {
    if (!container) return;
    const meta = storage.getMeta();
    if (tab === "endings") {
      container.innerHTML =
        '<div class="ending-grid">' +
        story.endings
          .map((ending) => {
            const unlocked = Boolean(meta.endings[ending.id]);
            return (
              '<div class="ending-item' + (unlocked ? "" : " is-locked") + '">' +
              '<p class="rank">' + (unlocked ? esc(ending.rank || "END") : "LOCKED") + "</p>" +
              "<h4>" + (unlocked ? esc(ending.title) : "？？？") + "</h4>" +
              "<p>" + (unlocked ? esc(ending.desc) : "尚未抵达的结局。") + "</p>" +
              "</div>"
            );
          })
          .join("") +
        "</div>";
      return;
    }

    if (tab === "videos") {
      const cards = sceneIndex
        .map((scene, i) => {
          const unlocked = Boolean(meta.videos[scene.src]);
          return (
            '<button class="gallery-card' + (unlocked ? "" : " is-locked") + '" type="button" ' +
            'data-scene="' + i + '"' + (unlocked ? "" : " data-locked=\"1\"") + ">" +
            (scene.poster
              ? '<img src="' + esc(scene.poster) + '" alt="' + esc(scene.title) + '" loading="lazy">'
              : '<div style="width:100%;height:100%;background:radial-gradient(circle at 50% 40%,#16272b,#050b0d)"></div>') +
            '<span class="gallery-shade"></span>' +
            (unlocked
              ? ""
              : '<span class="gallery-lock">未解锁</span>') +
            '<span class="gallery-label"><span>' + (unlocked ? esc(scene.title) : "？？？") + "</span>" +
            "<small>" + String(i + 1).padStart(2, "0") + "</small></span>" +
            "</button>"
          );
        })
        .join("");
      container.innerHTML =
        '<div class="gallery-grid">' + cards + "</div>" +
        '<p class="save-hint">影像会在剧情中第一次播放时解锁。点击已解锁的影像可以回看。</p>';
      $$(".gallery-card", container).forEach((card) => {
        card.addEventListener("click", () => {
          if (card.dataset.locked) {
            toast("尚未解锁");
            return;
          }
          const scene = sceneIndex[Number(card.dataset.scene)];
          if (scene) openVideoLightbox(scene);
        });
      });
      return;
    }

    const ended = story.endings.filter((e) => meta.endings[e.id]).length;
    const seenNodes = Object.keys(meta.nodes || {}).length;
    const playSeconds =
      (meta.totalPlaytime || 0) +
      (engine ? Math.max(0, Number(engine.state.playtime) - ui.lastFlushedPlaytime) : 0);
    container.innerHTML =
      '<div class="data-grid">' +
      dataCell("结局", ended + " / " + endingTotal) +
      dataCell("影像", sceneIndex.filter((s) => meta.videos[s.src]).length + " / " + sceneIndex.length) +
      dataCell("剧情节点", seenNodes + " / " + Object.keys(story.nodes).length) +
      dataCell("累计游玩", L.formatTime(playSeconds)) +
      dataCell("开始游戏次数", String(meta.playCount || 0)) +
      dataCell("首次游玩", meta.firstPlay ? L.formatDate(meta.firstPlay) : "—") +
      "</div>" +
      '<div class="settings-actions">' +
      '<button class="small-btn" type="button" data-cmd="export">导出存档</button>' +
      '<button class="small-btn" type="button" data-cmd="import">导入存档</button>' +
      '<button class="small-btn is-danger" type="button" data-cmd="reset">清除全部数据</button>' +
      "</div>";
    $$("[data-cmd]", container).forEach((btn) => {
      btn.addEventListener("click", () => {
        const cmd = btn.dataset.cmd;
        if (cmd === "export") exportSaves();
        else if (cmd === "import") importSaves();
        else if (cmd === "reset") resetEverything();
      });
    });
  }

  function dataCell(label, value) {
    return '<div class="data-cell"><span>' + esc(label) + "</span><b>" + esc(value) + "</b></div>";
  }

  function openVideoLightbox(scene) {
    let vid = null;
    openModal({
      kicker: "ARCHIVE · FILM",
      title: scene.title,
      wide: true,
      bodyClass: "lightbox-body",
      body:
        '<video src="' + esc(scene.src) + '" controls autoplay playsinline preload="auto"></video>' +
        '<p class="save-hint" style="padding:12px 18px 16px;margin:0">' + esc(scene.src) + "</p>",
      onMount(body) {
        vid = body.querySelector("video");
        if (vid) {
          vid.volume = Math.max(0, Math.min(1, settings.master * settings.voice));
          vid.play().catch(() => {});
        }
      },
      onClose() {
        if (vid) {
          try {
            vid.pause();
            vid.removeAttribute("src");
            vid.load();
          } catch (_) {}
        }
      },
    });
  }

  // =============================================================== chapters

  function openChapters() {
    if (pauseGameForModal()) ui.resumeAfterModal = true;
    const playable = story.chapters.filter((chapter) => Object.hasOwn(story.nodes, chapter.node));
    openModal({
      title: "章节选择",
      body: playable.length ? '<div class="chapter-list">' + playable.map((chapter) =>
        '<button class="chapter-row" type="button" data-chapter="' + esc(chapter.id) + '">' +
        '<span class="chapter-body"><span class="chapter-title">' + esc(chapter.title) + '</span></span>' +
        '<span class="chapter-action">进入 →</span></button>').join("") + '</div>' : '<p>还没有可进入的章节</p>',
      onMount(body) {
        $$("[data-chapter]", body).forEach((button) => button.onclick = () => {
          const chapter = playable.find((item) => item.id === button.dataset.chapter);
          if (chapter) startNew(chapter.node);
        });
      },
    });
  }

  // ================================================================= pause

  function openPause() {
    if (!engine || !engine.node) return;
    hidePlayerControls();
    engine.pause();
    ui.resumeAfterModal = !engine.finishedNode;
    openModal({
      kicker: "PAUSED",
      title: "暂停",
      narrow: true,
      body:
        '<div class="pause-actions">' +
        '<button class="pause-btn" type="button" data-pause="resume"><b>继续游戏</b><span>RESUME</span></button>' +
        '<button class="pause-btn" type="button" data-pause="save"><b>保存进度</b><span>SAVE</span></button>' +
        '<button class="pause-btn" type="button" data-pause="load"><b>读取存档</b><span>LOAD</span></button>' +
        '<button class="pause-btn" type="button" data-pause="settings"><b>设置</b><span>SETTINGS</span></button>' +
        '<button class="pause-btn" type="button" data-pause="title"><b>回到标题</b><span>TITLE</span></button>' +
        "</div>" +
        '<p class="pause-meta">' +
        esc(engine.story.title) + " · " + esc(currentChapterTitle()) +
        "<br>节点 " + esc(engine.state.nodeId || "—") +
        " · 本周目 " + L.formatTime(engine.state.playtime) +
        "</p>",
      onMount(body) {
        $$("[data-pause]", body).forEach((btn) => {
          btn.addEventListener("click", () => {
            const cmd = btn.dataset.pause;
            sfx.click();
            if (cmd === "resume") closeModal();
            else if (cmd === "save") openSave("save");
            else if (cmd === "load") openSave("load");
            else if (cmd === "settings") openSettings();
            else if (cmd === "title") confirmTitle();
          });
        });
      },
    });
  }

  function currentChapterTitle() {
    const chapter = story.chapters.find((c) => c.id === (engine && engine.state.chapterId));
    return chapter ? chapter.title : "序章";
  }

  function confirmTitle() {
    confirmDialog({
      title: "回到标题",
      message: "未保存的进度会丢失；自动存档仍保留最近的剧情节点。",
      okText: "回到标题",
    }).then((ok) => {
      if (!ok) return;
      ui.resumeAfterModal = false;
      closeAllModals();
      showMenu();
    });
  }

  // ================================================================= debug

  function openDebug() {
    if (!debugMode || !engine) return;
    const options = Object.keys(story.nodes)
      .map(
        (id) =>
          '<option value="' + esc(id) + '"' +
          (engine.state.nodeId === id ? " selected" : "") + ">" +
          esc(story.nodes[id].type + " · " + id + " · " + (story.nodes[id].sceneTitle || "")) +
          "</option>"
      )
      .join("");
    openModal({
      kicker: "DEBUG",
      title: "剧情节点调试",
      sub: "直接跳转到任意节点，用来检查素材与分支。仅开发模式可见。",
      narrow: true,
      body:
        '<div class="debug-grid">' +
        '<select class="debug-select" id="debug-node">' + options + "</select>" +
        '<div class="debug-flags" id="debug-flags">' + esc(JSON.stringify(engine.state.flags, null, 2)) + "</div>" +
        '<div class="settings-actions">' +
        '<button class="small-btn" type="button" data-debug="jump">跳转</button>' +
        '<button class="small-btn" type="button" data-debug="reload">重载当前节点</button>' +
        '<button class="small-btn" type="button" data-debug="reset-flags">清空变量</button>' +
        "</div></div>",
      onMount(body) {
        body.querySelector('[data-debug="jump"]').addEventListener("click", () => {
          const id = body.querySelector("#debug-node").value;
          closeAllModals();
          engine.playNode(id);
          toast("跳转：" + id);
        });
        body.querySelector('[data-debug="reload"]').addEventListener("click", () => {
          closeAllModals();
          engine.playNode(engine.state.nodeId);
        });
        body.querySelector('[data-debug="reset-flags"]').addEventListener("click", () => {
          engine.state.flags = {};
          updateDebug();
          toast("变量已清空");
        });
      },
    });
  }

  // =============================================================== actions

  function handleAction(action) {
    switch (action) {
      case "continue": {
        const latest = storage.latestSlot();
        if (!latest) {
          toast("还没有存档");
          return;
        }
        loadSnapshot(latest.data);
        break;
      }
      case "new":
        newGameFlow();
        break;
      case "load":
        openSave("load");
        break;
      case "chapters":
        openChapters();
        break;
      case "gallery":
        openGallery("endings");
        break;
      case "settings":
        openSettings();
        break;
      case "pause":
        openPause();
        break;
      case "auto":
        toggleAuto();
        break;
      case "skip":
        skipCurrentNode();
        break;
      case "journal":
        if (previewPage === "journal") openJournal();
        break;
      case "backlog":
        openBacklog();
        break;
      case "save":
        openSave("save");
        break;
      case "title":
        confirmTitle();
        break;
      case "resume":
        hideAutoplay();
        if (engine) engine.resume();
        break;
      case "menu-mobile":
        openPause();
        break;
      default:
        break;
    }
  }

  function newGameFlow() {
    const latest = storage.latestSlot();
    if (!latest) {
      startNew();
      return;
    }
    confirmDialog({
      title: "开始新游戏",
      message: "当前进度已保存在自动存档中。仍要从第一个节点重新开始吗？",
      okText: "重新开始",
    }).then((ok) => {
      if (ok) startNew();
    });
  }

  // ================================================================ binding

  async function downloadStoryVideos(button, restoreOnly = false) {
    if (button.disabled) return;
    if (!("caches" in window)) {
      if (restoreOnly) return;
      toast("当前浏览器无法保存完整视频，请使用 HTTPS 或本机地址");
      return;
    }
    button.disabled = true;
    const clips = new Map();
    const add = (owner, key) => {
      const source = owner?.[key];
      if (!source || source.startsWith("blob:")) return;
      const url = new URL(source, document.baseURI);
      if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
      const targets = clips.get(url.href) || [];
      targets.push({ owner, key });
      clips.set(url.href, targets);
    };
    for (const node of Object.values(story.nodes)) {
      add(node, "video");
      add(node.qte?.paint, "background");
    }
    const created = new Map();
    try {
      if (restoreOnly && localStorage.getItem("fmv-full-videos:" + story.id) !== JSON.stringify([...clips.keys()])) {
        button.disabled = false;
        return;
      }
      const cache = await caches.open("fmv-full-videos:" + story.id);
      let count = 0;
      for (const url of clips.keys()) {
        let response = await cache.match(url);
        if (!restoreOnly && (!response || !new URL(url).pathname.includes("/assets/videos-versioned/"))) {
          const fresh = await fetch(url).catch(() => null);
          if (fresh?.status === 200 && /^video\//i.test(fresh.headers.get("Content-Type") || "")) {
            await cache.put(url, fresh);
            response = await cache.match(url);
          }
        }
        if (!response || response.status !== 200) throw new Error("未取得完整视频：" + new URL(url).pathname.split("/").at(-1));
        const blob = await response.blob();
        if (!blob.size) throw new Error("视频文件为空");
        created.set(url, URL.createObjectURL(blob));
        button.textContent = "缓存视频 " + (++count) + " / " + clips.size;
      }
      for (const [url, targets] of clips) for (const { owner, key } of targets) owner[key] = created.get(url);
      button.textContent = "视频已缓存";
      try { localStorage.setItem("fmv-full-videos:" + story.id, JSON.stringify([...clips.keys()])); } catch (_) {}
      if (!restoreOnly) toast("本次播放将直接读取已缓存的视频");
    } catch (error) {
      for (const url of created.values()) URL.revokeObjectURL(url);
      button.disabled = false;
      button.textContent = "完整缓存视频";
      if (!restoreOnly) toast("视频缓存未完成：" + error.message);
    }
  }

  function bindGeneralEvents() {
    cacheButton = document.createElement("button");
    cacheButton.type = "button";
    cacheButton.className = "ghost-btn";
    cacheButton.textContent = "完整缓存视频";
    cacheButton.addEventListener("click", () => downloadStoryVideos(cacheButton));
    if (!previewPage && !playtestNode) downloadStoryVideos(cacheButton, true);
    document.addEventListener("click", (e) => {
      const actionEl = e.target.closest("[data-action]");
      if (actionEl && !actionEl.disabled) {
        if (actionEl.dataset.action === "continue" && currentScreen !== "menu") return;
        handleAction(actionEl.dataset.action);
        return;
      }
      const endingBtn = e.target.closest("[data-ending-action]");
      if (endingBtn) onEndingAction(endingBtn.dataset.endingAction);
    });

    el.clickLayer.addEventListener("click", onStageClick);
    el.app.addEventListener("pointerdown", (event) => {
      el.app.classList.toggle("is-touch-input", event.pointerType === "touch");
    }, true);
    el.app.addEventListener("keydown", () => el.app.classList.remove("is-touch-input"), true);
    for (const surface of [el.stage, el.menu]) {
      surface.addEventListener("contextmenu", (event) => {
        if (!event.target.closest("input, textarea, select, [contenteditable]") &&
            (event.pointerType === "touch" || el.app.classList.contains("is-touch-input"))) event.preventDefault();
      });
    }

    document.addEventListener("click", (e) => {
      const returnBtn = e.target.closest("[data-deadend-return]");
      if (returnBtn) returnFromDeadend();
      const jumpBtn = e.target.closest("[data-story-jump]");
      if (jumpBtn) jumpFromStoryTree(jumpBtn.dataset.storyJump, Number(jumpBtn.dataset.storyPathIndex));
      const expandBtn = e.target.closest("[data-story-expand]");
      if (expandBtn) {
        ui.storyTreeExpanded = true;
        renderStoryTree();
      }
      if (e.target.closest("[data-story-toggle]")) setStoryTreeVisible(el.deadendRoot.hidden);
      if (e.target.closest("[data-story-ending-title]")) showMenu();
    });

    if (el.playerControls) {
      el.pcPause.addEventListener("click", pauseFromControls);
      el.pcPlay.addEventListener("click", resumeFromControls);
      el.pcSkip.addEventListener("click", skipFromControls);
      el.pcForward.addEventListener("click", () => {
        if (engine?.fastForward()) {
          showPlayerControls(!engine.paused);
          sfx.click();
        }
      });
      el.playerControls.addEventListener("click", (e) => e.stopPropagation());
      el.playerControls.addEventListener("pointerenter", () => {
        clearTimeout(ui.controlsTimer);
      });
      el.playerControls.addEventListener("pointerleave", () => {
        if (!engine || !engine.node || engine.paused || engine.skip) return;
        clearTimeout(ui.controlsTimer);
        ui.controlsTimer = setTimeout(hidePlayerControls, 1800);
      });
    }

    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", () => {
      if (engine && engine.skip) engine.setSkip(false);
    });
    window.addEventListener("pagehide", flushPlaytime);

    const unlock = () => {
      sfx.unlock();
      audio.retry();
      if (currentScreen === "menu") el.menuVideo.play().catch(() => {});
    };
    document.addEventListener("pointerdown", unlock);
    document.addEventListener("keydown", unlock);

    el.stage.addEventListener("waiting", (event) => {
      if (event.target === el.video && !el.video.paused && engine?.mode === "video") engine.suspendPreloading();
    }, true);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        engine?.suspendPreloading();
        cancelPlaybackMeasurement();
        if (engine && engine.skip) engine.setSkip(false);
        if (engine && engine.auto) clearAutoTimer();
      }
    });
  }

  function onKeyDown(e) {
    const key = e.key;
    if (key === "Escape") {
      e.preventDefault();
      if (modalStack.length) {
        closeModal();
        return;
      }
      if (!el.deadendRoot.hidden) {
        setStoryTreeVisible(false);
        return;
      }
      if (endingOpen) {
        showMenu();
        return;
      }
      if (currentScreen === "game") openPause();
      return;
    }

    if (modalStack.length || !el.deadendRoot.hidden) return;
    if (endingOpen) return;

    const target = e.target;
    const tag = target && target.tagName ? target.tagName.toLowerCase() : "";
    const interactive =
      tag === "input" || tag === "select" || tag === "textarea" || tag === "button" ||
      Boolean(target && target.isContentEditable);
    if (interactive && (key === " " || key === "Enter")) return;

    if (currentScreen === "game") {
      if (engine && engine.choiceOpen && /^[1-9]$/.test(key)) {
        e.preventDefault();
        engine.choose(Number(key) - 1);
        return;
      }
      if (key === " " || key === "Enter") {
        e.preventDefault();
        advanceDialogue();
        return;
      }
      if (key === "Control") {
        if (!e.repeat && engine && !engine.choiceOpen) engine.setSkip(true);
        return;
      }
      if (key === "a" || key === "A") {
        toggleAuto();
        return;
      }
      if (key === "b" || key === "B") {
        openBacklog();
        return;
      }
      if (key === "s" || key === "S") {
        openSave("save");
        return;
      }
      if (key === "l" || key === "L") {
        openSave("load");
        return;
      }
      if (key === "f" || key === "F") {
        toggleFullscreen();
        return;
      }
      if ((key === "d" || key === "D") && debugMode) {
        openDebug();
        return;
      }
    }

    if (currentScreen === "menu") {
      if (key === "Enter" && !el.continueBtn.disabled) {
        e.preventDefault();
        loadSnapshot(storage.latestSlot().data);
      }
    }
  }

  function onKeyUp(e) {
    if (e.key === "Control" && engine && engine.skip) engine.setSkip(false);
  }

  // =================================================================== init

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
