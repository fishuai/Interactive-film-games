(function () {
  "use strict";

  const pages = {
    menu: ["主菜单", "#screen-menu button"],
    play: ["播放", "#screen-game button, [data-game-pause]"],
    choice: ["剧情选项", "#choice-layer button"],
    tree: ["抵达叶子", ".story-tree-actions button, [data-story-toggle], [data-game-pause]"],
    ending: ["结局", "#ending-root button"],
    pause: ["暂停", ".modal button"],
    save: ["存档", ".modal button"],
    load: ["读档", ".modal button"],
    settings: ["设置", ".modal button"],
    gallery: ["图鉴", ".modal button"],
    chapters: ["章节", ".modal button"],
    backlog: ["回想", ".modal button"],
    help: ["操作说明", ".modal button"],
  };
  const attributes = ["data-action", "data-index", "data-pause", "data-ending-action", "data-tab", "data-story-jump",
    "data-story-toggle", "data-story-expand", "data-story-ending-title"];
  const fonts = {
    poster: '"Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif',
    brush: '"STXingkai", "FZShuTi", "Kaiti SC", KaiTi, serif',
    black: '"SimHei", "Heiti SC", "Microsoft YaHei", sans-serif',
    song: '"Songti SC", SimSun, serif',
    kai: 'KaiTi, "Kaiti SC", serif',
    sans: 'system-ui, "Microsoft YaHei UI", sans-serif',
    mono: '"IBM Plex Mono", Consolas, "Microsoft YaHei UI", monospace',
  };
  const fontNames = { poster: "海报粗黑", brush: "行楷海报", black: "黑体", song: "宋体", kai: "楷体", sans: "系统无衬线", mono: "等宽" };
  const bounded = (value, fallback, min, max) => Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback;
  const box = (button) => button.hasAttribute("data-game-pause") ? "screen-game" : button.hasAttribute("data-story-toggle") ? "app" : button.closest(".modal")?.querySelector(".modal-head h2")?.textContent ||
    button.closest("#deadend-root, #ending-root, #screen-menu, #screen-game")?.id || "app";

  function keyFor(button, indices) {
    const attribute = attributes.find((name) => button.hasAttribute(name));
    const identity = button.id || (attribute ? attribute + "=" + button.getAttribute(attribute) :
      button.getAttribute("aria-label") || button.className || "button");
    const key = box(button) + "/" + identity;
    const index = indices.get(key) || 0;
    indices.set(key, index + 1);
    return index ? key + "/" + index : key;
  }

  function fitTitleArtwork(container, artwork) {
    const width = artwork.naturalWidth, height = artwork.naturalHeight;
    if (!width || !height) return;
    const raster = artwork.ownerDocument.createElement("canvas");
    raster.width = width;
    raster.height = height;
    const ctx = raster.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    ctx.drawImage(artwork, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    let left = width, right = -1, top = height, bottom = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (right < left || bottom < top) return;
    const visibleWidth = right - left + 1, visibleHeight = bottom - top + 1;
    container.style.aspectRatio = visibleWidth + " / " + visibleHeight;
    artwork.style.width = (100 * width / visibleWidth) + "%";
    artwork.style.left = (-100 * left / visibleWidth) + "%";
    artwork.style.top = (-100 * top / visibleHeight) + "%";
    container.classList.add("is-framed");
  }

  function mount(app, initial = {}) {
    let layout = initial;
    let pending;
    const modified = new Map();
    const menu = app.querySelector("#screen-menu");
    const title = menu.querySelector(".title-block");
    const nav = menu.querySelector(".menu-nav");
    const video = menu.querySelector("video");
    const textElements = Object.fromEntries(["cn", "en", "sub"].map((key) => [key, title.querySelector(".title-" + key)]));
    const menuLabels = new Map([...nav.querySelectorAll(".nav-item")].map((button) => [button, button.querySelector(".nav-label")?.textContent || ""]));
    const originalText = Object.fromEntries(Object.entries(textElements).map(([key, node]) => [key, node.textContent]));

    function applyMenu() {
      const settings = layout.$menu || {};
      const poster = settings.coverStyle === "poster";
      menu.classList.toggle("is-cover-poster", poster);
      const coverLabels = { new: "开始游戏", continue: "继续游戏", chapters: "章节选择", gallery: "人物档案", settings: "设置", load: "载入存档" };
      for (const [button, initial] of menuLabels) {
        const label = button.querySelector(".nav-label");
        if (!label) continue;
        const key = "screen-menu/" + (button.id || "data-action=" + button.dataset.action);
        const custom = layout[key]?.text;
        const content = typeof custom === "string" && custom.trim() ? custom : (poster ? coverLabels[button.dataset.action] || initial : initial);
        if (label.textContent !== content) label.textContent = content;
        button.classList.toggle("jh-menu-art", ["new", "continue"].includes(button.dataset.action) && !custom?.trim?.() && !layout[key]?.border);
      }
      const globalFont = fonts[layout.$appearance?.font];
      for (const property of ["--sans", "--serif", "--mono"]) {
        if (globalFont) app.style.setProperty(property, globalFont);
        else app.style.removeProperty(property);
      }
      function placement(element, values) {
        const custom = Number.isFinite(values.x) && Number.isFinite(values.y);
        element.classList.toggle("menu-custom-position", custom);
        element.style.left = custom ? bounded(values.x, 50, 0, 100) + "%" : "";
        element.style.top = custom ? bounded(values.y, 50, 0, 100) + "%" : "";
        element.style.width = Number.isFinite(values.width) ? bounded(values.width, 85, 15, 100) + "%" : "";
      }
      placement(title, settings.title || {});
      placement(nav, settings.buttons || {});
      nav.classList.toggle("menu-custom-items", [...menuLabels.keys()].every((button) => {
        const key = "screen-menu/" + (button.id || "data-action=" + button.dataset.action);
        return Number.isFinite(layout[key]?.x) && Number.isFinite(layout[key]?.y);
      }));
      const columnCount = settings.buttons?.columns;
      nav.classList.toggle("menu-custom-grid", Number.isFinite(columnCount));
      nav.style.gridTemplateColumns = Number.isFinite(columnCount) ? "repeat(" + bounded(columnCount, 1, 1, 3) + ", minmax(0, 1fr))" : "";
      nav.style.gap = Number.isFinite(settings.buttons?.gap) ? "calc(" + bounded(settings.buttons.gap, 8, 0, 48) + " * 100cqw / 390)" : "";
      video.style.objectFit = settings.fit === "contain" ? "contain" : "";
      for (const [key, element] of Object.entries(textElements)) {
        const values = settings.text?.[key] || {};
        if (key !== "en") {
          const image = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(values.image || "") ? values.image : "";
          if (!element.classList.contains("menu-title-art")) element.classList.add("menu-title-art");
          if (element.hidden !== !image) element.hidden = !image;
          element.style.width = Number.isFinite(values.imageWidth) ? bounded(values.imageWidth, 100, 5, 100) + "%" : "";
          element.style.translate = bounded(values.imageOffsetX, 0, -100, 100) + "cqw " + bounded(values.imageOffsetY, 0, -100, 100) + "cqh";
          element.dataset.titleArt = key;
          let artwork = element.querySelector("img");
          if (image && !artwork) {
            artwork = element.ownerDocument.createElement("img");
            artwork.alt = values.text || originalText[key];
            element.replaceChildren(artwork);
          } else if (!image && element.childNodes.length) element.replaceChildren();
          if (!image) {
            element.classList.remove("is-framed");
            element.style.aspectRatio = "";
          } else if (artwork.getAttribute("src") !== image) {
            element.classList.remove("is-framed");
            element.style.aspectRatio = "";
            artwork.removeAttribute("style");
            artwork.onload = () => { if (artwork.isConnected) fitTitleArtwork(element, artwork); };
            artwork.src = image;
          }
          continue;
        }
        const content = typeof values.text === "string" && values.text.trim() ? values.text : originalText[key];
        if (element.textContent !== content) element.textContent = content;
        element.style.fontFamily = fonts[values.font] || "";
        element.style.fontSize = Number.isFinite(values.size) ? "calc(" + bounded(values.size, 18, 8, 110) + " * 100cqw / 390)" : "";
        element.style.color = /^#[0-9a-f]{6}$/i.test(values.color || "") ? values.color : "";
        element.style.textAlign = ["left", "center", "right"].includes(values.align) ? values.align : "";
        element.style.letterSpacing = Number.isFinite(values.spacing) ? values.spacing / 100 + "em" : "";
        element.style.lineHeight = Number.isFinite(values.lineHeight) ? bounded(values.lineHeight, 1.2, .8, 3) : "";
      }
    }

    function buttons() {
      const indices = new Map();
      return Array.from(app.querySelectorAll("button"), (button) => ({ key: keyFor(button, indices), button }));
    }

    function update() {
      for (const [button, original] of modified) {
        for (const [name, value] of Object.entries(original)) { if (name.startsWith("--")) button.style.setProperty(name, value); else button.style[name] = value; }
      }
      modified.clear();
      applyMenu();
      if (!Object.keys(layout).length) return;
      const frame = app.getBoundingClientRect();
      if (!frame.width || !frame.height) return;
      for (const { key, button } of buttons()) {
        if (button.classList.contains("story-node")) continue;
        const style = Object.hasOwn(layout, key) ? layout[key] : null;
        if (!style || !button.getClientRects().length) continue;
        const properties = ["width", "height", "maxWidth", "minWidth", "maxHeight", "minHeight", "opacity", "translate",
          "boxShadow", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat", "backgroundColor", "borderColor", "clipPath", "fontFamily", "fontSize", "color", "fontWeight", "letterSpacing", "borderRadius", "borderWidth", "rotate", "--nav-font-size", "--nav-text-align"];
        modified.set(button, Object.fromEntries(properties.map((name) => [name, name.startsWith("--") ? button.style.getPropertyValue(name) : button.style[name]])));
        const scale = frame.width / 390;
        if (fonts[style.font]) button.style.fontFamily = fonts[style.font];
        if (Number.isFinite(style.fontSize)) { button.style.fontSize = bounded(style.fontSize, 16, 8, 72) * scale + "px"; button.style.setProperty("--nav-font-size", button.style.fontSize); }
        if (/^#[0-9a-f]{6}$/i.test(style.textColor || "")) button.style.color = style.textColor;
        if (Number.isFinite(style.weight)) button.style.fontWeight = bounded(style.weight, 900, 100, 900);
        if (Number.isFinite(style.spacing)) button.style.letterSpacing = bounded(style.spacing, 0, -20, 60) / 100 + "em";
        if (Number.isFinite(style.radius)) button.style.borderRadius = bounded(style.radius, 0, 0, 60) * scale + "px";
        if (Number.isFinite(style.borderWidth)) button.style.borderWidth = bounded(style.borderWidth, 1, 0, 12) * scale + "px";
        if (Number.isFinite(style.rotation)) button.style.rotate = bounded(style.rotation, 0, -180, 180) + "deg";
        if (["left", "center", "right"].includes(style.align)) button.style.setProperty("--nav-text-align", style.align);
        if (Number.isFinite(style.width)) {
          button.style.minWidth = "0";
          button.style.maxWidth = "none";
          button.style.width = Math.min(frame.width, bounded(style.width, 62, 24, 390) * scale) + "px";
        }
        if (Number.isFinite(style.height)) {
          button.style.minHeight = "0";
          button.style.maxHeight = "none";
          button.style.height = Math.min(frame.height, bounded(style.height, 48, 24, 693) * scale) + "px";
        }
        button.style.opacity = bounded(style.opacity, 100, 10, 100) / 100;
        if (typeof style.border === "string" && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(style.border)) {
          button.style.backgroundImage = 'url("' + style.border + '")';
          button.style.backgroundSize = "contain";
          button.style.backgroundPosition = "center";
          button.style.backgroundRepeat = "no-repeat";
          button.style.backgroundColor = "transparent";
          button.style.borderColor = "transparent";
          button.style.clipPath = "none";
        }
        if (/^#[a-f0-9]{6}$/i.test(style.frame || "")) button.style.borderColor = style.frame;
        if (/^#[a-f0-9]{6}$/i.test(style.plate || "")) button.style.backgroundColor = style.plate;
        if (/^#[a-f0-9]{6}$/i.test(style.shadow || "")) button.style.boxShadow = "0 4px 7px " + style.shadow;
        const rect = button.getBoundingClientRect();
        if (!button.closest(".story-tree-actions") && Number.isFinite(style.x) && Number.isFinite(style.y)) {
          const x = frame.left + Math.max(0, frame.width - rect.width) * bounded(style.x, 0, 0, 100) / 100;
          const y = frame.top + Math.max(0, frame.height - rect.height) * bounded(style.y, 0, 0, 100) / 100;
          button.style.translate = (x - rect.left) + "px " + (y - rect.top) + "px";
        }
      }
    }

    function schedule() {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(update);
    }

    function buttonSound(event, effect) {
      const button = event.target.closest("button");
      if (!button || button.matches(".interaction-track") || button.disabled || button.getAttribute("aria-disabled") === "true" ||
          (effect !== "pressSound" && button.contains(event.relatedTarget))) return;
      if (effect === "pressSound" && (!event.isPrimary || event.button !== 0)) return;
      const entry = buttons().find((item) => item.button === button);
      const sound = layout[entry?.key]?.[effect];
      if (/^data:audio\/(mpeg|wav|ogg|mp4|webm);base64,/i.test(sound || "")) new Audio(sound).play().catch(() => {});
    }
    app.addEventListener("pointerover", (event) => buttonSound(event, "enterSound"));
    app.addEventListener("pointerout", (event) => buttonSound(event, "leaveSound"));
    app.addEventListener("pointerdown", (event) => buttonSound(event, "pressSound"));

    new MutationObserver(schedule).observe(app, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class"] });
    new ResizeObserver(schedule).observe(app);
    app.addEventListener("scroll", schedule, true);
    app.addEventListener("animationend", schedule);
    schedule();
    return {
      set(next) { layout = next; update(); },
      setMenuPreviewContinue(yes) {
        const button = nav.querySelector('[data-action="continue"]');
        if (button) { button.disabled = false; button.classList.toggle("preview-unavailable", !yes); }
        menu.dataset.primaryAction = yes ? "continue" : "new";
      },
      setMenuMedia(media) {
        const src = media?.src || "";
        if ((video.getAttribute("src") || "") !== src) {
          video.pause();
          if (src) video.src = src;
          else { video.removeAttribute("src"); video.load(); }
        }
        video.poster = media?.poster || "";
        video.loop = true;
        if (src && !menu.hidden) video.play().catch(() => {});
      },
      controls(page) {
        const selector = pages[page]?.[1];
        return selector ? buttons().filter(({ button }) => button.matches(selector) && button.getClientRects().length) : [];
      },
    };
  }

  window.FMVButtonLayout = { pages, mount, fonts, fontNames };
})();
