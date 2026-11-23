(() => {
  const el = {
    status: document.getElementById("db-status"),
    list: document.getElementById("table-list"),
    title: document.getElementById("db-title"),
    kicker: document.getElementById("db-kicker"),
    meta: document.getElementById("db-meta"),
    wrap: document.getElementById("db-table-wrap"),
    sql: document.getElementById("db-sql"),
    queryStatus: document.getElementById("db-query-status"),
  };

  let currentTable = null;
  let currentPrimaryKey = [];

  const escapeHtml = (value) =>
    String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const cell = (value) => {
    if (value == null) return '<span class="null">null</span>';
    if (typeof value === "object") return escapeHtml(JSON.stringify(value));
    return escapeHtml(value);
  };

  async function api(path, options) {
    const res = await fetch(path, options);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    return data;
  }

  function setStatus(text, error) {
    el.status.textContent = text;
    el.status.classList.toggle("is-error", Boolean(error));
  }

  function renderTable(columns, rows, title, meta, primaryKey = []) {
    el.title.textContent = title;
    el.kicker.textContent = primaryKey.length ? "TABLE · 双击单元格编辑" : "QUERY";
    el.meta.textContent = meta || "";
    if (!rows.length) {
      el.wrap.innerHTML = '<div class="db-empty">0 行</div>';
      return;
    }
    const head = columns.map((col) => `<th>${escapeHtml(col.COLUMN_NAME || col)}</th>`).join("");
    const body = rows.map((row) => {
      const key = {};
      for (const col of primaryKey) key[col] = row[col];
      const cells = columns.map((col) => {
        const name = col.COLUMN_NAME || col;
        return `<td data-col="${escapeHtml(name)}" title="${escapeHtml(row[name] == null ? "null" : row[name])}">${cell(row[name])}</td>`;
      }).join("");
      return `<tr data-pk="${escapeHtml(JSON.stringify(key))}">${cells}</tr>`;
    }).join("");
    el.wrap.innerHTML = `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;

    if (primaryKey.length) {
      el.wrap.querySelectorAll("tr[data-pk] td[data-col]").forEach((td) => {
        td.addEventListener("dblclick", () => editCell(td));
      });
    }
  }

  async function editCell(td) {
    const row = td.closest("tr");
    const key = JSON.parse(row.dataset.pk || "{}");
    if (!Object.keys(key).length) return;
    const column = td.dataset.col;
    const current = td.title === "null" ? "" : td.title;
    const value = window.prompt(`编辑 ${column}`, current);
    if (value == null) return;
    el.queryStatus.textContent = "更新中…";
    el.queryStatus.classList.remove("is-error");
    try {
      await api("/api/db/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ table: currentTable, key, changes: { [column]: value } }),
      });
      el.queryStatus.textContent = `已更新 ${currentTable}.${column}`;
      await loadRows(currentTable);
    } catch (error) {
      el.queryStatus.textContent = error.message;
      el.queryStatus.classList.add("is-error");
    }
  }

  async function loadTables() {
    const tables = await api("/api/db/tables");
    el.list.innerHTML = tables.map((item) =>
      `<button class="db-table-item" data-table="${escapeHtml(item.table)}"><b>${escapeHtml(item.table)}</b><span>${item.rows}</span></button>`
    ).join("");
    el.list.querySelectorAll("[data-table]").forEach((button) => {
      button.addEventListener("click", () => loadRows(button.dataset.table));
    });
  }

  async function loadRows(table) {
    currentTable = table;
    el.list.querySelectorAll("[data-table]").forEach((item) => {
      item.classList.toggle("is-active", item.dataset.table === table);
    });
    const data = await api(`/api/db/table?table=${encodeURIComponent(table)}&limit=200`);
    currentPrimaryKey = data.primaryKey || [];
    renderTable(data.columns, data.rows, table, `${data.rows.length} rows · limit ${data.limit}`, currentPrimaryKey);
  }

  async function runQuery() {
    const sql = el.sql.value.trim();
    if (!sql) return;
    const isSelect = /^(SELECT|WITH)\b/i.test(sql);
    if (!isSelect && !window.confirm("这会修改数据库，确定执行 DML？")) return;
    el.queryStatus.textContent = "执行中…";
    el.queryStatus.classList.remove("is-error");
    try {
      if (isSelect) {
        const data = await api("/api/db/query", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql }),
        });
        renderTable(data.columns.map((name) => ({ COLUMN_NAME: name })), data.rows, "SQL 结果", `${data.rows.length} rows`);
        el.queryStatus.textContent = `完成：${data.rows.length} 行`;
      } else {
        const data = await api("/api/db/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sql }),
        });
        el.queryStatus.textContent = `DML 完成：${data.rowsAffected} 行`;
        await loadTables();
        if (currentTable) await loadRows(currentTable);
      }
    } catch (error) {
      el.queryStatus.textContent = error.message;
      el.queryStatus.classList.add("is-error");
    }
  }

  document.getElementById("refresh-tables").addEventListener("click", loadTables);
  document.getElementById("run-query").addEventListener("click", runQuery);
  el.sql.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") runQuery();
  });

  (async () => {
    try {
      const health = await api("/api/health");
      setStatus(`已连接 · FMV_EDITOR · OK ${health.db}`);
      await loadTables();
    } catch (error) {
      setStatus(`连接失败：${error.message}`, true);
      el.wrap.innerHTML = `<div class="db-empty">数据库连接失败。<br>${escapeHtml(error.message)}</div>`;
    }
  })();
})();
