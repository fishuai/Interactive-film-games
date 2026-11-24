(function () {
  "use strict";

  const pages = {
    menu: ["主菜单", "#screen-menu button"],
    play: ["播放", "#screen-game button, [data-game-pause]"],
    choice: ["剧情选项", "#choice-layer button"],
    tree: ["抵达叶子", "#deadend-root button, [data-story-toggle], [data-game-pause]"],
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
  const bounded = (value, fallback, min, max) => Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback;
  const box = (button) => button.hasAttribute("data-game-pause") ? "screen-game" : button.closest(".modal")?.querySelector(".modal-head h2")?.textContent ||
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

  function mount(app, initial = {}) {
    let layout = initial;
    let pending;
    const modified = new Map();

    function buttons() {
      const indices = new Map();
      return Array.from(app.querySelectorAll("button"), (button) => ({ key: keyFor(button, indices), button }));
    }

    function update() {
      for (const [button, original] of modified) {
        for (const [name, value] of Object.entries(original)) button.style[name] = value;
      }
      modified.clear();
      if (!Object.keys(layout).length) return;
      const frame = app.getBoundingClientRect();
      if (!frame.width || !frame.height) return;
      for (const { key, button } of buttons()) {
        const style = Object.hasOwn(layout, key) ? layout[key] : null;
        if (!style || !button.getClientRects().length) continue;
        const properties = ["width", "height", "maxWidth", "minWidth", "maxHeight", "minHeight", "opacity", "translate",
          "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat", "backgroundColor", "borderColor", "clipPath"];
        modified.set(button, Object.fromEntries(properties.map((name) => [name, button.style[name]])));
        const scale = frame.width / 390;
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
        const rect = button.getBoundingClientRect();
        if (Number.isFinite(style.x) && Number.isFinite(style.y)) {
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

    new MutationObserver(schedule).observe(app, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class"] });
    new ResizeObserver(schedule).observe(app);
    app.addEventListener("scroll", schedule, true);
    app.addEventListener("animationend", schedule);
    schedule();
    return {
      set(next) { layout = next; update(); },
      controls(page) {
        const selector = pages[page]?.[1];
        return selector ? buttons().filter(({ button }) => button.matches(selector) && button.getClientRects().length) : [];
      },
    };
  }

  window.FMVButtonLayout = { pages, mount };
})();
