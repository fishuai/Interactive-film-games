(function () {
  "use strict";

  function open(original, save, mountWallet, menuAssets) {
    const layout = { ...original };
    const dialog = document.createElement("dialog");
    dialog.className = "layout-editor";
    dialog.innerHTML = '<header><h2>Demo 页面布局</h2><button type="button" data-close>关闭</button></header>' +
      '<label class="layout-page">页面<select data-page class="select"></select></label>' +
      '<div class="layout-editor-body"><div class="layout-preview-column"><div class="layout-phone"><iframe title="Demo 竖屏预览（390 × 844）"></iframe><canvas class="layout-thumb-map" aria-hidden="true" hidden></canvas></div></div><div class="layout-editor-controls">' +
      '<details data-menu-editor open hidden><summary>主菜单背景、文字与按钮组</summary><div data-menu-controls></div></details>' +
      '<label>全局字体<select class="select" data-global-font></select></label>' +
      '<label>按钮<select data-control class="select"></select></label>' +
      '<details data-button-text-panel><summary>按钮文字</summary><label>主菜单按钮文案<input class="input" data-button-text="text" placeholder="沿用默认文案"></label><label>字体<select class="select" data-button-text="font"></select></label>' +
      '<label>字号（px）<input class="input" data-button-text="fontSize" type="number" min="8" max="72" placeholder="默认"></label>' +
      '<label>文字颜色<input class="input" data-button-text="textColor" type="text" placeholder="#rrggbb，空为默认"></label>' +
      '<label>对齐<select class="select" data-button-text="align"><option value="">默认</option><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></label>' +
      [[ "weight", "字重", 100, 900, 100 ], [ "spacing", "字距 %", -20, 60, 1 ]].map(([key, label, min, max, step]) =>
        '<label>' + label + '<input class="input" data-button-text="' + key + '" type="number" min="' + min + '" max="' + max + '" step="' + step + '" placeholder="默认"></label>').join("") + "</details>" +
      '<div class="layout-editor-fields">' +
      [["x", "横向位置（%）", 0, 100], ["y", "纵向位置（%）", 0, 100], ["width", "宽度（px）", 24, 390],
       ["height", "高度（px）", 24, 693], ["opacity", "不透明度（%）", 10, 100]].map(([name, label, min, max]) =>
        '<label>' + label + '<input class="input" type="number" name="' + name + '" min="' + min +
        '" max="' + max + '" step="1"></label>').join("") +
      '</div><details data-button-appearance-panel><summary>按钮外观与音效</summary>' +
      '<label>按钮背景图<input type="file" data-border accept="image/png,image/jpeg,image/webp"></label><button type="button" data-remove-button-image>移除背景图</button>' +
      [[ "radius", "圆角 px", 0, 60 ], [ "borderWidth", "边框粗细 px", 0, 12 ], [ "rotation", "旋转角度", -180, 180 ]].map(([key, label, min, max]) =>
        '<label>' + label + '<input class="input" data-button-text="' + key + '" type="number" min="' + min + '" max="' + max + '" step="1" placeholder="默认"></label>').join("") +
      [["frame","外边框颜色"],["plate","背板颜色"],["shadow","阴影颜色"]].map(([key,label]) =>
        '<label>' + label + '<input class="input" data-layer-color="' + key + '" type="text" placeholder="#rrggbb，空为默认"></label>').join("") +
      [["enterSound","移入音效"],["leaveSound","移出音效"],["pressSound","按下音效"]].map(([key,label]) =>
        '<label>' + label + '<input type="file" data-button-sound="' + key + '" accept="audio/mpeg,audio/wav,audio/ogg,audio/mp4,audio/webm"><button type="button" data-open-button-sound>挑选 / 生成音效</button></label><button type="button" data-clear-button-sound="' + key + '">移除' + label + '</button>').join("") +
      '</details><div class="layout-thumb-controls"><label><input type="checkbox" data-thumb-map> 显示拇指分区</label>' +
      '<div class="layout-editor-fields"><label>持机手<select class="select" data-thumb-hand><option value="right">右手</option><option value="left">左手</option></select></label>' +
      '<label>年龄档<select class="select" data-thumb-age><option value="adult">30–49 岁</option><option value="conservative" selected>50–60 岁</option></select></label></div>' +
      '<p class="setting-hint" data-thumb-legend hidden><i class="thumb-good"></i> 高频舒适 <i class="thumb-effort"></i> 可操作 <i class="thumb-avoid"></i> 避免高频</p></div>' +
      '<p class="setting-hint">拖动预览里的按钮定位。预览视口为 390 × 844，背景图建议使用透明 PNG。</p>' +
      '<div class="layout-editor-actions">' +
      '<button type="button" data-undo disabled>撤销修改</button><button type="button" data-reset>恢复该按钮默认</button><button type="button" data-save>保存布局</button></div></div></div>' +
      '<div data-wallet-panel hidden></div><p role="status" data-status></p>';
    const $ = (selector) => dialog.querySelector(selector);
    const frame = $("iframe");
    const page = $("[data-page]");
    const control = $("[data-control]");
    const fields = Array.from(dialog.querySelectorAll(".layout-editor-fields > label > input[type=number]"));
    const status = $("[data-status]");
    const walletPanel = $("[data-wallet-panel]");
    let preview;
    let app;
    let controls = [];
    let selected;
    let drag;
    let selection;
    let inputStep;
    const history = [];
    const phone = $(".layout-phone");
    const fit = new ResizeObserver(([entry]) => {
      frame.style.transform = "scale(" + entry.contentRect.width / 390 + ")";
    });
    fit.observe(phone);
    const thumbMap = $(".layout-thumb-map");
    const thumbHand = $("[data-thumb-hand]");
    const thumbAge = $("[data-thumb-age]");
    const thumbToggle = $("[data-thumb-map]");
    const thumbLegend = $("[data-thumb-legend]");
    function updateThumbPreview() {
      app?.classList.toggle("thumb-left", thumbHand.value === "left");
      thumbMap.hidden = thumbLegend.hidden = !thumbToggle.checked;
      if (!thumbMap.hidden) window.FMVThumbZones.draw(thumbMap, thumbHand.value, thumbAge.value);
    }
    [thumbHand, thumbAge, thumbToggle].forEach((field) => field.addEventListener("change", updateThumbPreview));

    const fontNames = window.FMVButtonLayout.fontNames;
    const globalFont = $("[data-global-font]");
    const buttonFont = $('[data-button-text="font"]');
    function fillFonts(select, name = "默认") {
      select.replaceChildren(new Option(name, ""), ...Object.entries(fontNames).map(([key, label]) => new Option(label, key)));
    }
    fillFonts(globalFont);
    fillFonts(buttonFont, "跟随全局");
    const menuFields = $("[data-menu-controls]");
    const menuLabels = { cn: "主标题图片", sub: "副标题图片", en: "年份文字" };
    function menuNumber(path, label, min, max, step = 1) {
      return '<label>' + label + '<input class="input" type="number" data-menu-value="' + path + '" min="' + min + '" max="' + max + '" step="' + step + '" placeholder="默认"></label>';
    }
    menuFields.innerHTML = '<label>封面样式<select class="select" data-menu-value="coverStyle"><option value="">通用</option><option value="poster">海报</option></select></label><label>背景视频<select class="select" data-menu-value="backgroundId"></select></label>' +
      '<label>上传背景视频<input type="file" data-menu-upload accept="video/*,.mp4,.mov,.webm"></label>' +
      '<label><input type="checkbox" data-continue-preview> 预览有存档时的高亮</label>' +
      '<label>视频取景<select data-menu-value="fit" class="select"><option value="cover">铺满</option><option value="contain">完整显示</option></select></label>' +
      '<fieldset><legend>标题组排版</legend>' + menuNumber("title.x","横向中心 %",0,100) + menuNumber("title.y","纵向中心 %",0,100) +
      menuNumber("title.width","宽度 %",15,100) + '</fieldset><fieldset><legend>按钮组排版</legend>' +
      menuNumber("buttons.x","横向中心 %",0,100) + menuNumber("buttons.y","纵向中心 %",0,100) + menuNumber("buttons.width","宽度 %",15,100) +
      menuNumber("buttons.columns","列数",1,3) + menuNumber("buttons.gap","间距 px",0,48) + "</fieldset>" +
      Object.entries(menuLabels).map(([key, label]) => {
        const path = "text." + key + ".";
        if (key !== "en") return '<fieldset><legend>' + label + '</legend>' +
          '<label>上传图片<input type="file" accept="image/png,image/jpeg,image/webp" data-title-upload="' + key + '"></label>' +
          menuNumber(path + "imageWidth", "可见图案宽度 %", 5, 100, .1) +
          menuNumber(path + "imageOffsetX", "横向偏移 %", -100, 100, .1) +
          menuNumber(path + "imageOffsetY", "纵向偏移 %", -100, 100, .1) +
          '<button type="button" data-title-remove="' + key + '">移除图片</button></fieldset>';
        return '<fieldset><legend>' + label + '</legend><label>文字<textarea class="input" rows="2" data-menu-value="' + path + 'text" placeholder="沿用项目文字"></textarea></label>' +
          '<label>字体<select class="select" data-menu-font data-menu-value="' + path + 'font"></select></label>' +
          menuNumber(path + "size","字号 px",8,110) + menuNumber(path + "spacing","字距 %",-15,80) + menuNumber(path + "lineHeight","行高倍数",.8,3,.1) +
          '<label>颜色<input class="input" data-menu-value="' + path + 'color" placeholder="#rrggbb"></label>' +
          '<label>对齐<select class="select" data-menu-value="' + path + 'align"><option value="">默认</option><option value="left">左对齐</option><option value="center">居中</option><option value="right">右对齐</option></select></label></fieldset>';
      }).join("");
    menuFields.querySelectorAll("[data-menu-font]").forEach((field) => fillFonts(field, "跟随全局"));
    function displayMenu() {
      const settings = layout.$menu || {};
      const videos = $('[data-menu-value="backgroundId"]');
      videos.replaceChildren(new Option("自动使用首段视频", "__auto"), new Option("无背景视频", ""),
        ...(menuAssets?.list() || []).map((asset) => new Option(asset.name, asset.id)));
      for (const field of menuFields.querySelectorAll("[data-menu-value]")) {
        const key = field.dataset.menuValue;
        field.value = key.split(".").reduce((value, part) => value?.[part], settings) ?? (key === "backgroundId" ? "__auto" : key === "fit" ? "cover" : key.endsWith(".imageWidth") ? 100 : key.includes(".imageOffset") ? 0 : "");
      }
      menuFields.querySelectorAll("[data-title-remove]").forEach((button) => { button.disabled = !settings.text?.[button.dataset.titleRemove]?.image; });
      globalFont.value = layout.$appearance?.font || "";
    }
    function renderMenuMedia() {
      if (page.value !== "menu" || !menuAssets || !preview) return;
      preview.setMenuPreviewContinue($("[data-continue-preview]").checked);
      const id = layout.$menu?.backgroundId;
      const asset = id === "" ? null : menuAssets.list().find((item) => item.id === id) || menuAssets.fallback();
      preview.setMenuMedia(asset?.file ? { src: new URL(asset.file, document.baseURI).href, poster: asset.poster } : null);
    }
    function updateMenu(key, value) {
      remember("$menu");
      const draft = structuredClone(layout.$menu || {});
      const path = key.split(".");
      const last = path.pop();
      const target = path.reduce((value, part) => value[part] ||= {}, draft);
      if (value == null || value === "__auto") delete target[last];
      else target[last] = value;
      if (["x", "y"].includes(last) && Number.isFinite(value)) target[last === "x" ? "y" : "x"] ??= 50;
      if (["x", "y"].includes(last) && value == null) delete target[last === "x" ? "y" : "x"];
      layout.$menu = draft;
      preview?.set(layout);
      renderMenuMedia();
      displayMenu();
    }
    menuFields.addEventListener("input", (event) => {
      const field = event.target;
      const parts = field.dataset.menuValue?.split(".");
      if (!preview || parts?.length !== 3 || !["imageWidth", "imageOffsetX", "imageOffsetY"].includes(parts[2]) ||
          field.value === "" || !field.validity.valid) return;
      const draft = structuredClone(layout.$menu || {});
      ((draft.text ||= {})[parts[1]] ||= {})[parts[2]] = Number(field.value);
      preview.set({ ...layout, $menu: draft });
    });
    menuFields.addEventListener("change", async (event) => {
      const field = event.target;
      const key = field.dataset.menuValue;
      if (field.dataset.titleUpload) {
        const file = field.files[0];
        field.value = "";
        if (!file) return;
        try {
          const bitmap = await createImageBitmap(file); bitmap.close();
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          if (dialog.open) updateMenu("text." + field.dataset.titleUpload + ".image", data);
        } catch (_) { status.textContent = "无法读取标题图片，请使用 PNG、JPEG 或 WebP。"; }
        return;
      }
      if (field.hasAttribute("data-continue-preview")) { renderMenuMedia(); return; }
      if (field.hasAttribute("data-menu-upload")) {
        const file = field.files[0];
        field.value = "";
        if (!file || !menuAssets) return;
        field.disabled = true;
        try {
          const asset = await menuAssets.upload(file);
          if (asset && dialog.open) updateMenu("backgroundId", asset.id);
        } finally { field.disabled = false; }
        return;
      }
      if (!key) return;
      if (key.endsWith(".color") && field.value && !/^#[0-9a-f]{6}$/i.test(field.value)) { status.textContent = "颜色格式为 #rrggbb。"; return; }
      const value = field.type === "number" ? (field.value === "" ? null : Math.max(Number(field.min), Math.min(Number(field.max), Number(field.value)))) : field.value;
      updateMenu(key, value);
    });
    menuFields.querySelectorAll("[data-title-remove]").forEach((button) => button.onclick = () => updateMenu("text." + button.dataset.titleRemove + ".image", null));
    $("[data-remove-button-image]").onclick = () => { setButtonLayer(selected, "border", ""); displayValues(); };
    globalFont.onchange = () => { remember("$appearance"); layout.$appearance = { font: globalFont.value }; preview?.set(layout); };
    dialog.querySelectorAll("[data-button-text]").forEach((field) => field.onchange = () => {
      const key = field.dataset.buttonText;
      if (key === "textColor" && field.value && !/^#[0-9a-f]{6}$/i.test(field.value)) { status.textContent = "颜色格式为 #rrggbb。"; return; }
      const value = field.type === "number" && field.value !== "" ? Math.max(Number(field.min), Math.min(Number(field.max), Number(field.value))) : field.value;
      setButtonLayer(selected, key, value);
      displayValues();
    });

    function remember(key) {
      history.push({ key, previous: layout[key] });
      $("[data-undo]").disabled = false;
    }
    for (const [key, [label]] of Object.entries(window.FMVButtonLayout.pages)) page.add(new Option(label, key));
    page.add(new Option("金额", "wallet"));

    function displayValues() {
      for (const field of fields) {
        field.disabled = !selected;
        if (!selected) {
          field.value = "";
          continue;
        }
        const rect = selected.button.getBoundingClientRect();
        const box = app.getBoundingClientRect();
        const scale = box.width / 390;
        const current = {
          x: 100 * (rect.left - box.left) / Math.max(1, box.width - rect.width),
          y: 100 * (rect.top - box.top) / Math.max(1, box.height - rect.height),
          width: rect.width / scale,
          height: rect.height / scale,
          opacity: 100,
        };
        field.value = Math.max(Number(field.min), Math.min(Number(field.max),
          Math.round(layout[selected.key]?.[field.name] ?? current[field.name])));
      }
      dialog.querySelectorAll("[data-button-text]").forEach((field) => { field.disabled = !selected; field.value = layout[selected?.key]?.[field.dataset.buttonText] ?? ""; });
      $("[data-reset]").disabled = $("[data-border]").disabled = !selected;
      $("[data-remove-button-image]").disabled = !layout[selected?.key]?.border;
      dialog.querySelectorAll("[data-layer-color], [data-button-sound], [data-clear-button-sound]").forEach((field) => {
        field.disabled = !selected;
        if (field.dataset.layerColor) field.value = layout[selected?.key]?.[field.dataset.layerColor] || "";
      });
    }

    function choose(item) {
      selection?.remove();
      inputStep = null;
      selected = item;
      if (item) {
        control.value = item.key;
        selection = frame.contentDocument.createElement("style");
        item.button.setAttribute("data-layout-selected", "");
        selection.textContent = "[data-layout-selected] { outline: 2px solid #3794ff !important; outline-offset: -2px !important; }";
        frame.contentDocument.head.append(selection);
      }
      controls.filter((entry) => entry !== item).forEach(({ button }) => button.removeAttribute("data-layout-selected"));
      displayValues();
    }

    function update(patch, refreshFields = true) {
      if (!selected) return;
      if (Object.hasOwn(patch, "x") || Object.hasOwn(patch, "y")) {
        patch = { x: Number($('[name="x"]').value), y: Number($('[name="y"]').value), ...patch };
      }
      layout[selected.key] = { ...layout[selected.key], ...patch };
      preview.set(layout);
      if (refreshFields) displayValues();
    }

    function loadPage() {
      const editingWallet = page.value === "wallet";
      $("[data-menu-editor]").hidden = page.value !== "menu";
      displayMenu();
      $(".layout-editor-body").hidden = editingWallet;
      walletPanel.hidden = !editingWallet;
      if (editingWallet) {
        status.textContent = "";
        if (!walletPanel.firstElementChild) mountWallet(walletPanel, (message) => { status.textContent = message; });
        return;
      }
      preview = selected = selection = null;
      control.replaceChildren();
      status.textContent = "载入预览…";
      const url = new URL("../", document.baseURI);
      url.search = new URLSearchParams({ local: "1", snapshot: "1", layoutPreview: page.value });
      frame.src = url.href;
    }

    frame.addEventListener("load", async () => {
      const document = frame.contentDocument;
      if (page.value === "wallet" || !document || !new URL(document.URL).searchParams.has("layoutPreview")) return;
      for (let retry = 0; retry < 60 && !frame.contentWindow.FMVLayoutPreview; retry++) {
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (page.value === "wallet" || frame.contentDocument !== document || !dialog.open) return;
      }
      preview = frame.contentWindow.FMVLayoutPreview;
      if (!preview) {
        status.textContent = "预览加载失败。";
        return;
      }
      const documentApp = document.querySelector("#app");
      app = documentApp;
      updateThumbPreview();
      preview.set(layout);
      renderMenuMedia();
      controls = preview.controls(page.value);
      control.replaceChildren(...controls.map(({ key, button }) =>
        new Option(button.hasAttribute("data-story-toggle") ? "显示／隐藏" :
          button.getAttribute("aria-label") || button.title || button.textContent.trim() || "按钮", key)));
      status.textContent = controls.length ? "" : "当前页面没有可调整的按钮。";
      choose(controls.find(({ button }) => button.hasAttribute("data-story-toggle")) || controls[0]);
      document.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
      }, true);
      document.addEventListener("pointerdown", (event) => {
        const artwork = event.target.closest("[data-title-art]");
        if (page.value === "menu" && artwork && event.button === 0 && event.isPrimary) {
          event.preventDefault();
          const key = artwork.dataset.titleArt;
          const original = layout.$menu?.text?.[key] || {};
          const bounds = documentApp.getBoundingClientRect();
          const percent = (value) => Math.round(Math.max(-100, Math.min(100, value)) * 10) / 10;
          const startX = Number(original.imageOffsetX) || 0, startY = Number(original.imageOffsetY) || 0;
          let x = startX, y = startY;
          artwork.setPointerCapture(event.pointerId);
          const move = (pointer) => {
            if (pointer.pointerId !== event.pointerId) return;
            x = percent(startX + 100 * (pointer.clientX - event.clientX) / bounds.width);
            y = percent(startY + 100 * (pointer.clientY - event.clientY) / bounds.height);
            artwork.style.translate = x + "cqw " + y + "cqh";
          };
          const finish = (pointer) => {
            if (pointer.pointerId !== event.pointerId) return;
            artwork.removeEventListener("pointermove", move);
            artwork.removeEventListener("lostpointercapture", finish);
            if (x === startX && y === startY) return;
            remember("$menu");
            const draft = structuredClone(layout.$menu);
            Object.assign(draft.text[key], { imageOffsetX: x, imageOffsetY: y });
            layout.$menu = draft;
            preview.set(layout);
            displayMenu();
          };
          artwork.addEventListener("pointermove", move);
          artwork.addEventListener("lostpointercapture", finish);
          return;
        }
        const item = controls.find(({ button }) => button === event.target.closest("button"));
        if (!item) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        choose(item);
        $("[data-button-text-panel]").open = true;
        $("[data-button-appearance-panel]").open = true;
        const rect = item.button.getBoundingClientRect();
        drag = { id: event.pointerId, key: item.key, button: item.button, x: event.clientX - rect.left, y: event.clientY - rect.top, changed: false };
        item.button.setPointerCapture(event.pointerId);
      }, true);
      document.addEventListener("pointermove", (event) => {
        if (drag?.id !== event.pointerId) return;
        const box = documentApp.getBoundingClientRect();
        const rect = drag.button.getBoundingClientRect();
        const percent = (distance, room) => Math.max(0, Math.min(100, Math.round(100 * distance / Math.max(room, 1))));
        if (!drag.changed) {
          remember(drag.key);
          drag.changed = true;
        }
        update({
          x: percent(event.clientX - box.left - drag.x, box.width - rect.width),
          y: percent(event.clientY - box.top - drag.y, box.height - rect.height),
        });
      });
      for (const event of ["pointerup", "pointercancel"]) {
        document.addEventListener(event, () => { drag = null; });
      }
    });
    page.addEventListener("change", loadPage);
    control.addEventListener("change", () => choose(controls.find(({ key }) => key === control.value)));
    for (const field of fields) {
      field.addEventListener("input", () => {
        if (!selected || !field.validity.valid || field.value === "") return;
        if (inputStep !== field) {
          remember(selected.key);
          inputStep = field;
        }
        update({ [field.name]: Number(field.value) }, false);
      });
      field.addEventListener("blur", () => {
        inputStep = null;
        if (!field.validity.valid || field.value === "") displayValues();
      });
    }
    function setButtonLayer(item, key, value) {
      if (!dialog.open || !item) return;
      remember(item.key);
      layout[item.key] = { ...layout[item.key], [key]: value };
      preview?.set(layout);
    }

    dialog.querySelectorAll("[data-layer-color]").forEach((field) => field.addEventListener("change", () => {
      const value = field.value.trim();
      if (value && !/^#[a-f0-9]{6}$/i.test(value)) {
        status.textContent = "请输入六位十六进制颜色，例如 #334466。";
        return;
      }
      setButtonLayer(selected, field.dataset.layerColor, value);
    }));
    dialog.querySelectorAll("[data-button-sound]").forEach((field) => field.addEventListener("change", () => {
      const file = field.files[0];
      const item = selected;
      field.value = "";
      if (!file || !item || !/^audio\/(mpeg|wav|ogg|mp4|webm)$/.test(file.type)) return;
      const reader = new FileReader();
      reader.addEventListener("load", () => setButtonLayer(item, field.dataset.buttonSound, reader.result));
      reader.readAsDataURL(file);
    }));
    dialog.querySelectorAll("[data-clear-button-sound]").forEach((button) => button.addEventListener("click", () => {
      setButtonLayer(selected, button.dataset.clearButtonSound, "");
    }));
    $("[data-border]").addEventListener("change", async (event) => {
      const file = event.target.files[0];
      const item = selected;
      event.target.value = "";
      if (!file || !item) return;
      try {
        const bitmap = await createImageBitmap(file);
        bitmap.close();
        const data = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener("load", () => resolve(reader.result));
          reader.addEventListener("error", () => reject(reader.error));
          reader.readAsDataURL(file);
        });
        if (!dialog.open) return;
        remember(item.key);
        layout[item.key] = { ...layout[item.key], border: data };
        preview?.set(layout);
        displayValues();
        status.textContent = "按钮背景图已应用。";
      } catch (_) {
        status.textContent = "无法读取图片，请选择 PNG、JPEG 或 WebP。";
      }
    });
    $("[data-reset]").addEventListener("click", () => {
      if (!selected || !Object.hasOwn(layout, selected.key)) return;
      remember(selected.key);
      delete layout[selected.key];
      preview.set(layout);
      displayValues();
      status.textContent = "已恢复默认样式。";
    });
    $("[data-undo]").addEventListener("click", () => {
      const step = history.pop();
      if (!step) return;
      inputStep = null;
      if (step.previous) layout[step.key] = step.previous;
      else delete layout[step.key];
      preview?.set(layout);
      renderMenuMedia();
      displayMenu();
      displayValues();
      $("[data-undo]").disabled = !history.length;
      status.textContent = "已撤销上一步修改。";
    });
    $("[data-save]").addEventListener("click", async (event) => {
      inputStep = null;
      const button = event.currentTarget;
      button.disabled = true;
      try {
        status.textContent = await save({ ...layout }) ? "已保存布局。" : "保存未完成，浏览器未能写入本地工程。";
      } finally { button.disabled = false; }
    });
    $("[data-close]").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => { fit.disconnect(); dialog.remove(); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    page.value = "tree";
    loadPage();
  }

  window.FMVLayoutEditor = { open };
})();
