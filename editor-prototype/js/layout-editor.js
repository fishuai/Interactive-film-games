(function () {
  "use strict";

  function open(original, save, mountWallet) {
    const layout = { ...original };
    const dialog = document.createElement("dialog");
    dialog.className = "layout-editor";
    dialog.innerHTML = '<header><h2>Demo 页面布局</h2><button type="button" data-close>关闭</button></header>' +
      '<label class="layout-page">页面<select data-page class="select"></select></label>' +
      '<div class="layout-editor-body"><div class="layout-preview-column"><div class="layout-phone"><iframe title="Demo 竖屏预览（390 × 844）"></iframe><canvas class="layout-thumb-map" aria-hidden="true" hidden></canvas></div></div><div class="layout-editor-controls">' +
      '<label>按钮<select data-control class="select"></select></label>' +
      '<div class="layout-editor-fields">' +
      [["x", "横向位置（%）", 0, 100], ["y", "纵向位置（%）", 0, 100], ["width", "宽度（px）", 24, 390],
       ["height", "高度（px）", 24, 693], ["opacity", "不透明度（%）", 10, 100]].map(([name, label, min, max]) =>
        '<label>' + label + '<input class="input" type="number" name="' + name + '" min="' + min +
        '" max="' + max + '" step="1"></label>').join("") +
      '</div><details><summary>按钮外观与音效</summary>' +
      '<label>按钮背景图<input type="file" data-border accept="image/png,image/jpeg,image/webp"></label>' +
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
    const fields = Array.from(dialog.querySelectorAll("input[type=number]"));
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
      $("[data-reset]").disabled = $("[data-border]").disabled = !selected;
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
        const item = controls.find(({ button }) => button === event.target.closest("button"));
        if (!item) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        choose(item);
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
      displayValues();
      $("[data-undo]").disabled = !history.length;
      status.textContent = "已撤销上一步修改。";
    });
    $("[data-save]").addEventListener("click", () => {
      inputStep = null;
      status.textContent = save({ ...layout }) ? "已保存布局。" : "保存未完成，请检查本地存储空间。";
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
