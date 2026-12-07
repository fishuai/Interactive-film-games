#!/usr/bin/env node
/**
 * Zero-dependency static server with HTTP Range support (required for
 * seeking inside <video>). Defaults to http://127.0.0.1:5173
 *
 *   node tools/serve.mjs
 *   node tools/serve.mjs --port 8080 --open
 */
import "./db-env.mjs";
import http from "node:http";
import os from "node:os";
import { createReadStream, statSync, existsSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { writeFile, unlink, mkdir, readFile, rename, copyFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import oracledb from "oracledb";
import { loadProject } from "./db-project.mjs";

const require = createRequire(import.meta.url);
const DEMO_BUILD = require("../js/demo-build.js");

oracledb.fetchAsString = [oracledb.CLOB];

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const backupRoot = resolve(process.env.FMV_SNAPSHOT_BACKUP_DIR ||
  join(process.env.LOCALAPPDATA || os.homedir(), "Interactive-film-games", "snapshots"));
const backupProject = join(backupRoot, "current.json");
let backupWrite = Promise.resolve();

function canAccessSnapshotBackup(req) {
  const loopback = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
  const localHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(req.headers.host || "");
  return loopback.includes(req.socket.remoteAddress) && localHost &&
    (!req.headers.origin || req.headers.origin === "http://" + req.headers.host) &&
    !["cross-site", "same-site"].includes(req.headers["sec-fetch-site"]);
}

async function handleSnapshotBackup(req, res, pathname, url) {
  if (!canAccessSnapshotBackup(req)) return sendJson(res, 403, { error: "LOCAL_BACKUP_ONLY" });
  if (pathname.endsWith("/media")) {
    const id = url.searchParams.get("id");
    if (!id || id.length > 256) return sendJson(res, 400, { error: "INVALID_ASSET" });
    const media = join(backupRoot, createHash("sha256").update(id).digest("hex") + ".media");
    if (req.method === "HEAD") return send(res, existsSync(media) ? 200 : 404, { "Cache-Control": "no-store" });
    if (req.method === "GET") {
      if (!existsSync(media)) return sendJson(res, 404, { error: "MEDIA_NOT_FOUND" });
      res.writeHead(200, { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" });
      await pipeline(createReadStream(media), res);
      return;
    }
    if (req.method !== "PUT" || req.headers["content-type"] !== "application/octet-stream") {
      return sendJson(res, 405, { error: "INVALID_MEDIA_REQUEST" });
    }
    await mkdir(backupRoot, { recursive: true, mode: 0o700 });
    const temp = media + "." + randomUUID() + ".tmp";
    try {
      await pipeline(req, createWriteStream(temp, { flags: "wx", mode: 0o600 }));
      await rename(temp, media);
      return sendJson(res, 200, { ok: true });
    } finally { await unlink(temp).catch(() => {}); }
  }
  if (req.method === "GET") {
    for (const path of [backupProject, join(backupRoot, "previous.json")]) {
      try { return sendJson(res, 200, JSON.parse(await readFile(path, "utf8"))); } catch (_) {}
    }
    return sendJson(res, 404, { error: "NO_SNAPSHOT" });
  }
  if (req.method !== "PUT" || req.headers["content-type"] !== "application/json") {
    return sendJson(res, 405, { error: "INVALID_SNAPSHOT_REQUEST" });
  }
  const payload = await readBody(req, 128 * 1024 * 1024);
  const project = JSON.parse(payload);
  if (!project?.meta || !Array.isArray(project.nodes)) return sendJson(res, 400, { error: "INVALID_PROJECT" });
  const task = backupWrite.catch(() => {}).then(async () => {
    await mkdir(backupRoot, { recursive: true, mode: 0o700 });
    const temp = backupProject + "." + randomUUID() + ".tmp";
    try {
      await writeFile(temp, payload, { flag: "wx", mode: 0o600, flush: true });
      if (await readFile(temp, "utf8") !== payload) throw new Error("SNAPSHOT_VERIFY_FAILED");
      if (existsSync(backupProject)) await copyFile(backupProject, join(backupRoot, "previous.json"));
      await rename(temp, backupProject);
    } finally { await unlink(temp).catch(() => {}); }
  });
  backupWrite = task;
  await task;
  return sendJson(res, 200, { ok: true });
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".webm": "video/webm",
  ".m4a": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function parseArgs(argv) {
  const out = { port: 5173, open: false, host: "127.0.0.1", openPath: "/", strictPort: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port") out.port = Number(argv[++i]) || 5173;
    else if (argv[i] === "--open") out.open = true;
    else if (argv[i] === "--open-path") out.openPath = argv[++i] || "/";
    else if (argv[i] === "--host") out.host = argv[++i] || "127.0.0.1";
    else if (argv[i] === "--strict-port") out.strictPort = true;
  }
  return out;
}

const { port, open, host, openPath, strictPort } = parseArgs(process.argv.slice(2));
const openTarget = (base) => base.replace(/\/$/, "") + (openPath.startsWith("/") ? openPath : "/" + openPath);

function send(res, status, headers) {
  res.writeHead(status, headers);
  res.end();
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

const DB_CONFIG = {
  user: process.env.FMV_DB_USER || "fmv_editor",
  password: process.env.FMV_DB_PASSWORD,
  connectString: process.env.FMV_DB_CONNECT || "127.0.0.1:1521/FREEPDB1",
};

async function readBody(req, limit = Infinity) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error("REQUEST_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function withDb(fn) {
  const connection = await oracledb.getConnection(DB_CONFIG);
  try {
    return await fn(connection);
  } finally {
    await connection.close();
  }
}

async function handleApi(req, res, pathname) {
  const url = new URL(req.url, "http://localhost");
  try {
    if (pathname === "/api/health") {
      const result = await withDb((c) => c.execute("SELECT 1 AS OK FROM dual"));
      return sendJson(res, 200, { ok: true, db: result.rows[0].OK });
    }

    if (pathname === "/api/project/snapshot" || pathname === "/api/project/snapshot/media") {
      return await handleSnapshotBackup(req, res, pathname, url);
    }

    if (pathname === "/api/project" && req.method === "GET") {
      const project = await loadProject(url.searchParams.get("id") || undefined);
      if (!project) return sendJson(res, 404, { error: "NO_PROJECT" });
      return sendJson(res, 200, project);
    }

    if (pathname === "/api/project" && req.method === "POST") {
      const project = JSON.parse((await readBody(req)) || "{}");
      if (!project.meta || !Array.isArray(project.nodes)) {
        return sendJson(res, 400, { error: "INVALID_PROJECT" });
      }
      const temp = join(os.tmpdir(), "fmv-api-import-" + randomUUID() + ".json");
      let result;
      try {
        await writeFile(temp, JSON.stringify(project), { encoding: "utf8", flag: "wx", mode: 0o600 });
        result = spawnSync(process.execPath, ["tools/db-import.mjs", temp], { cwd: ROOT, encoding: "utf8" });
      } finally {
        await unlink(temp).catch(() => {});
      }
      if (result.status !== 0) {
        return sendJson(res, 500, { error: (result.stderr || result.stdout || "IMPORT_FAILED").trim() });
      }
      return sendJson(res, 200, { ok: true, output: (result.stdout || "").trim() });
    }

    if (pathname === "/api/project/video" && req.method === "DELETE") {
      const projectId = url.searchParams.get("projectId");
      const assetId = url.searchParams.get("assetId");
      if (!projectId || !assetId) return sendJson(res, 400, { error: "MISSING_VIDEO_ID" });
      const status = await withDb(async (connection) => {
        const binds = { projectId, assetId };
        const result = await connection.execute(
          `DELETE FROM FMV_ASSETS a
             WHERE a.PROJECT_ID = :projectId AND a.ASSET_ID = :assetId AND a.ASSET_TYPE = 'video'
               AND NOT EXISTS (SELECT 1 FROM FMV_NODE_MEDIA m WHERE m.CLIP_ASSET_ID = a.ASSET_ID)
               AND NOT EXISTS (SELECT 1 FROM FMV_PROJECT_SETTINGS s WHERE s.PROJECT_ID = a.PROJECT_ID
                 AND JSON_VALUE(s.BUTTON_LAYOUT_JSON, '$."$menu".backgroundId') = a.ASSET_ID)`,
          binds
        );
        if (result.rowsAffected) {
          await connection.commit();
          return 200;
        }
        const remaining = await connection.execute(
          "SELECT ASSET_TYPE FROM FMV_ASSETS WHERE PROJECT_ID = :projectId AND ASSET_ID = :assetId",
          binds
        );
        if (!remaining.rows.length) return 200;
        return remaining.rows[0].ASSET_TYPE === "video" ? 409 : 400;
      });
      return sendJson(res, status, status === 200 ? { ok: true } : { error: status === 409 ? "VIDEO_IN_USE" : "NOT_A_VIDEO" });
    }

    if (pathname === "/api/story") {
      const project = await loadProject(url.searchParams.get("id") || undefined);
      if (!project) return sendJson(res, 404, { error: "NO_PROJECT" });
      return sendJson(res, 200, DEMO_BUILD.buildStory(project));
    }

    if (pathname === "/api/db/tables") {
      const tables = await withDb(async (c) => {
        const list = await c.execute(
          "SELECT TABLE_NAME FROM USER_TABLES WHERE TABLE_NAME LIKE 'FMV_%' ORDER BY TABLE_NAME"
        );
        const out = [];
        for (const row of list.rows) {
          const name = row.TABLE_NAME;
          const count = await c.execute(`SELECT COUNT(*) AS CNT FROM ${name}`);
          out.push({ table: name, rows: count.rows[0].CNT });
        }
        return out;
      });
      return sendJson(res, 200, tables);
    }

    if (pathname === "/api/db/table") {
      const table = String(url.searchParams.get("table") || "").toUpperCase();
      if (!/^FMV_[A-Z0-9_]+$/.test(table)) return sendJson(res, 400, { error: "INVALID_TABLE" });
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit")) || 100));
      const offset = Math.max(0, Number(url.searchParams.get("offset")) || 0);
      const data = await withDb(async (c) => {
        const columns = await c.execute(
          `SELECT COLUMN_NAME, DATA_TYPE, NULLABLE FROM USER_TAB_COLUMNS
           WHERE TABLE_NAME = :tableName ORDER BY COLUMN_ID`,
          { tableName: table }
        );
        const visible = columns.rows
          .filter((col) => !(table === "FMV_ASSET_CONTENTS" && col.COLUMN_NAME === "CONTENT"))
          .map((col) => col.COLUMN_NAME);
        const select = table === "FMV_ASSET_CONTENTS"
          ? "ASSET_ID, CONTENT_LENGTH, UPDATED_AT"
          : visible.join(", ");
        const rows = await c.execute(
          `SELECT ${select} FROM ${table} ORDER BY 1 OFFSET ${offset} ROWS FETCH NEXT ${limit} ROWS ONLY`
        );
        const primary = await c.execute(
          `SELECT CC.COLUMN_NAME
             FROM USER_CONSTRAINTS C
             JOIN USER_CONS_COLUMNS CC ON CC.CONSTRAINT_NAME = C.CONSTRAINT_NAME
            WHERE C.TABLE_NAME = :tableName AND C.CONSTRAINT_TYPE = 'P'
            ORDER BY CC.POSITION`,
          { tableName: table }
        );
        return {
          table,
          columns: columns.rows,
          rows: rows.rows,
          primaryKey: primary.rows.map((row) => row.COLUMN_NAME),
          limit,
          offset,
        };
      });
      return sendJson(res, 200, data);
    }

    if (pathname === "/api/db/query" && req.method === "POST") {
      const payload = JSON.parse(await readBody(req) || "{}");
      const sql = String(payload.sql || "").trim();
      if (!/^(SELECT|WITH)\b/i.test(sql)) return sendJson(res, 400, { error: "ONLY_SELECT" });
      const data = await withDb(async (c) => {
        const result = await c.execute(sql, [], { maxRows: 500 });
        return { columns: result.metaData?.map((m) => m.name) || [], rows: result.rows || [] };
      });
      return sendJson(res, 200, data);
    }

    if (pathname === "/api/db/update" && req.method === "POST") {
      const payload = JSON.parse((await readBody(req)) || "{}");
      const table = String(payload.table || "").toUpperCase();
      if (!/^FMV_[A-Z0-9_]+$/.test(table)) return sendJson(res, 400, { error: "INVALID_TABLE" });
      const key = payload.key && typeof payload.key === "object" ? payload.key : null;
      const changes = payload.changes && typeof payload.changes === "object" ? payload.changes : null;
      if (!key || !changes || Object.keys(key).length === 0 || Object.keys(changes).length === 0) {
        return sendJson(res, 400, { error: "EMPTY_UPDATE" });
      }
      const data = await withDb(async (c) => {
        const meta = await c.execute(
          "SELECT COLUMN_NAME FROM USER_TAB_COLUMNS WHERE TABLE_NAME = :tableName",
          { tableName: table }
        );
        const allowed = new Set(meta.rows.map((row) => row.COLUMN_NAME));
        const keyCols = Object.keys(key).map((name) => name.toUpperCase());
        const changeCols = Object.keys(changes).map((name) => name.toUpperCase());
        if ([...keyCols, ...changeCols].some((name) => !allowed.has(name) || name === "CONTENT")) {
          throw new Error("INVALID_COLUMN");
        }
        const setSql = changeCols.map((name, index) => `${name} = :v${index}`).join(", ");
        const whereSql = keyCols.map((name, index) => `${name} = :k${index}`).join(" AND ");
        const binds = {};
        changeCols.forEach((name, index) => { binds[`v${index}`] = changes[name] ?? changes[Object.keys(changes).find((keyName) => keyName.toUpperCase() === name)] ?? null; });
        keyCols.forEach((name, index) => { binds[`k${index}`] = key[name] ?? key[Object.keys(key).find((keyName) => keyName.toUpperCase() === name)]; });
        const result = await c.execute(`UPDATE ${table} SET ${setSql} WHERE ${whereSql}`, binds);
        await c.commit();
        return { table, rowsAffected: result.rowsAffected || 0 };
      });
      return sendJson(res, 200, data);
    }

    if (pathname === "/api/db/execute" && req.method === "POST") {
      const payload = JSON.parse((await readBody(req)) || "{}");
      const sql = String(payload.sql || "").trim().replace(/;\s*$/, "");
      if (!/^(INSERT|UPDATE|DELETE|MERGE)\b/i.test(sql)) {
        return sendJson(res, 400, { error: "ONLY_DML" });
      }
      const data = await withDb(async (c) => {
        const result = await c.execute(sql);
        await c.commit();
        return { rowsAffected: result.rowsAffected || 0 };
      });
      return sendJson(res, 200, data);
    }

    return sendJson(res, 404, { error: "NOT_FOUND" });
  } catch (error) {
    return sendJson(res, 500, { error: error.message || String(error) });
  }
}

const server = http.createServer(async (req, res) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  } catch (_) {
    return send(res, 400, { "Content-Type": "text/plain" });
  }

  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return handleApi(req, res, pathname);
  }

  if (pathname === "/") pathname = "/index.html";
  let filePath = normalize(join(ROOT, pathname));
  if (!filePath.startsWith(ROOT + sep) && filePath !== ROOT) {
    return send(res, 403, { "Content-Type": "text/plain; charset=utf-8" });
  }
  if (filePath === backupRoot || filePath.startsWith(backupRoot + sep)) {
    return send(res, 403, { "Content-Type": "text/plain" });
  }
  if (!existsSync(filePath)) {
    return send(res, 404, { "Content-Type": "text/plain; charset=utf-8" });
  }

  let stat;
  try {
    stat = statSync(filePath);
  } catch (_) {
    return send(res, 404, { "Content-Type": "text/plain" });
  }
  if (stat.isDirectory()) {
    const index = join(filePath, "index.html");
    if (!existsSync(index)) return send(res, 403, { "Content-Type": "text/plain" });
    filePath = index;
    stat = statSync(index);
  }

  const type = MIME[extname(filePath).toLowerCase()] || "application/octet-stream";
  const baseHeaders = {
    "Content-Type": type,
    "Cache-Control": "no-cache, no-store, must-revalidate",
    "Accept-Ranges": "bytes",
  };

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      return send(res, 416, { ...baseHeaders, "Content-Range": `bytes */${stat.size}` });
    }
    let start = match[1] === "" ? NaN : Number(match[1]);
    let end = match[2] === "" ? NaN : Number(match[2]);
    if (Number.isNaN(start)) {
      // suffix range: bytes=-500
      const suffix = Number.isNaN(end) ? 0 : end;
      start = Math.max(0, stat.size - suffix);
      end = stat.size - 1;
    } else if (Number.isNaN(end)) {
      end = stat.size - 1;
    }
    if (start > end || start < 0 || end >= stat.size) {
      return send(res, 416, { ...baseHeaders, "Content-Range": `bytes */${stat.size}` });
    }
    res.writeHead(206, {
      ...baseHeaders,
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Content-Length": end - start + 1,
    });
    createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...baseHeaders, "Content-Length": stat.size });
  createReadStream(filePath).pipe(res);
});

let currentPort = port;
let retries = 0;

function openBrowser(url) {
  const cmd = process.platform === "win32"
    ? { file: "cmd", args: ["/c", "start", "", url] }
    : process.platform === "darwin"
    ? { file: "open", args: [url] }
    : { file: "xdg-open", args: [url] };
  try {
    spawn(cmd.file, cmd.args, { stdio: "ignore", detached: true }).unref();
  } catch (_) {}
}

async function isGameServer(p) {
  try {
    const res = await fetch(`http://127.0.0.1:${p}/`, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return false;
    const text = await res.text();
    return text.includes("INTERACTIVE FILM") ||
      text.includes("影游项目");
  } catch (_) {
    return false;
  }
}

server.on("error", async (err) => {
  if (err.code === "EADDRINUSE") {
    const url = openTarget(`http://127.0.0.1:${currentPort}/`);
    // Double-clicking play.cmd twice should not spawn a second server.
    if (await isGameServer(currentPort)) {
      console.log("");
      console.log("  服务已经在运行：" + url);
      if (open) {
        console.log("  已为你打开浏览器；关闭原服务器窗口即可停止。");
        openBrowser(url);
      } else {
        console.log("  直接在浏览器打开上面的地址即可。");
      }
      console.log("");
      process.exit(0);
    }
    if (strictPort) {
      console.error("");
      console.error(`  端口 ${currentPort} 被其他程序占用。`);
      console.error("  为了避免换端口导致读不到原工程，启动器不会自动改用其他端口。");
      console.error("  请关闭占用 5173 的程序后重试。");
      console.error("");
      process.exit(1);
    }
    if (retries < 8) {
      const busy = currentPort;
      currentPort += 1;
      retries += 1;
      console.log("");
      console.log(`  端口 ${busy} 被占用，改用 ${currentPort} …`);
      setTimeout(() => server.listen(currentPort, host), 100);
      return;
    }
  }
  console.error(err);
  process.exit(1);
});

function startListening() {
  server.listen(currentPort, host);
}

server.on("listening", () => {
  const local = `http://127.0.0.1:${currentPort}/`;
  const startupUrl = openTarget(local);
  console.log("");
  console.log("  影游 / FMV · 本地服务");
  console.log("  " + (host === "0.0.0.0" || host === "::" ? local : startupUrl));
  if (host === "0.0.0.0" || host === "::") {
    const nets = os.networkInterfaces();
    Object.keys(nets).forEach((name) => {
      (nets[name] || []).forEach((net) => {
        if (net.family === "IPv4" && !net.internal) {
          console.log("  局域网：http://" + net.address + ":" + currentPort + (openPath || "/"));
        }
      });
    });
    console.log("  手机与电脑连同一 Wi-Fi 即可访问（防火墙需放行 Node）");
  }
  console.log("  Ctrl+C 停止服务");
  console.log("");
  if (open) openBrowser(startupUrl);
});

startListening();
