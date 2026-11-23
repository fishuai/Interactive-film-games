(function () {
  "use strict";

  function create(scope) {
    const key = "fmv.activity." + scope + ".v1";
    const limit = 100;
    const labels = { info: "操作", warn: "警告", error: "错误" };
    let entries = [];
    let dialog;
    let list;
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (Array.isArray(saved)) entries = saved.filter((entry) => entry && labels[entry.level]).slice(-limit);
    } catch (_) {}

    function persist() {
      try {
        if (entries.length) localStorage.setItem(key, JSON.stringify(entries));
        else localStorage.removeItem(key);
      } catch (_) {}
    }

    function render() {
      const rows = entries.slice().reverse().map((entry) => {
        const row = document.createElement("li");
        const caption = document.createElement("span");
        const time = new Date(entry.time);
        caption.className = "activity-caption " + entry.level;
        caption.textContent = time.toLocaleString("zh-CN") + " · " + labels[entry.level];
        const message = document.createElement("span");
        message.textContent = entry.message + (entry.detail ? " · " + entry.detail : "");
        row.append(caption, message);
        return row;
      });
      if (!rows.length) {
        const empty = document.createElement("li");
        empty.textContent = "还没有日志";
        rows.push(empty);
      }
      list.replaceChildren(...rows);
    }

    function record(level, message, detail = "") {
      const limitText = (value) => String(value ?? "").slice(0, 300);
      entries.push({ time: Date.now(), level, message: limitText(message), detail: limitText(detail) });
      entries = entries.slice(-limit);
      persist();
      if (dialog?.open) render();
    }

    function open() {
      if (!dialog) {
        dialog = document.createElement("dialog");
        dialog.className = "activity-dialog";
        dialog.setAttribute("aria-labelledby", "activity-title");
        dialog.innerHTML = '<div class="activity-header"><h2 id="activity-title">操作日志</h2>' +
          '<button type="button" data-activity-clear>清空</button>' +
          '<form method="dialog"><button type="submit">关闭</button></form></div>' +
          '<ol class="activity-list"></ol>';
        list = dialog.querySelector(".activity-list");
        dialog.querySelector("[data-activity-clear]").addEventListener("click", () => {
          entries = [];
          persist();
          render();
        });
        document.body.append(dialog);
      }
      render();
      if (!dialog.open) dialog.showModal();
    }

    document.addEventListener("click", (event) => {
      if (event.target.closest("[data-open-activity]")) open();
    });
    window.addEventListener("error", (event) => {
      record("error", "页面脚本出错", event.message || "未知错误");
    });
    window.addEventListener("unhandledrejection", (event) => {
      record("error", "操作异常", event.reason?.message || "未处理的异步异常");
    });
    return { record };
  }

  window.FMVActivity = { create };
})();
