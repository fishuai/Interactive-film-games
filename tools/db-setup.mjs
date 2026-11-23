#!/usr/bin/env node
/**
 * Apply db/00_schema.sql to the local Oracle container.
 * DESTRUCTIVE: the schema script drops and recreates FMV_* tables.
 * Run only on a new local database.
 */
import "./db-env.mjs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CONTAINER = process.env.FMV_ORACLE_CONTAINER || "interactive-film-games-oracle";
const USER = process.env.FMV_DB_USER || "fmv_editor";
const PASSWORD = process.env.FMV_DB_PASSWORD;
const SCHEMA = resolve(fileURLToPath(new URL("../db/00_schema.sql", import.meta.url)));
const USER_SQL = resolve(fileURLToPath(new URL("../db/00_user.sql", import.meta.url)));
const REMOTE = "/tmp/fmv_00_schema.sql";
const REMOTE_USER = "/tmp/fmv_00_user.sql";

function run(args, inherit = false) {
  return spawnSync("docker", args, {
    encoding: "utf8",
    stdio: inherit ? "inherit" : "pipe",
    timeout: 180000,
  });
}

for (const [source, target] of [[SCHEMA, REMOTE], [USER_SQL, REMOTE_USER]]) {
  const copy = run(["cp", source, `${CONTAINER}:${target}`]);
  if (copy.status !== 0) {
    console.error("Could not copy SQL into the container.");
    console.error(`${copy.stdout || ""}${copy.stderr || ""}`);
    process.exit(1);
  }
}

console.log("Ensuring app schema owner...");
const userResult = run([
  "exec", CONTAINER, "bash", "-lc",
  `sqlplus -S system/${PASSWORD}@localhost:1521/FREEPDB1 @${REMOTE_USER} ${PASSWORD}`,
], true);
if (userResult.status !== 0) {
  console.error("Could not create/verify FMV_EDITOR.");
  process.exit(userResult.status || 1);
}

console.log("Applying schema...");
const sql = run([
  "exec", CONTAINER, "bash", "-lc",
  `sqlplus -S ${USER}/${PASSWORD}@localhost:1521/FREEPDB1 @${REMOTE}`,
], true);

if (sql.status !== 0) {
  console.error("");
  console.error("Schema failed. Check the SQL*Plus output above.");
  process.exit(sql.status || 1);
}

console.log("");
console.log("Schema ready. Tables:");
const tables = run([
  "exec", CONTAINER, "bash", "-lc",
  `echo "SELECT table_name FROM user_tables WHERE table_name LIKE 'FMV_%' ORDER BY table_name;" | sqlplus -S ${USER}/${PASSWORD}@localhost:1521/FREEPDB1`,
]);
process.stdout.write(`${tables.stdout || ""}${tables.stderr || ""}`);
