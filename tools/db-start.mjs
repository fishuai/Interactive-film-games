#!/usr/bin/env node
/**
 * Start the local Oracle Database Free container.
 * No Navicat / SQL Developer needed; SQL*Plus lives inside the container.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import oracledb from "oracledb";

const CONTAINER = process.env.FMV_ORACLE_CONTAINER || "interactive-film-games-oracle";
const IMAGE = process.env.FMV_ORACLE_IMAGE || "container-registry.oracle.com/database/free:latest";
const VOLUME = process.env.FMV_ORACLE_VOLUME || "fog-harbor-oracle-data";
const PORT = process.env.FMV_ORACLE_PORT || "1521";
const PASSWORD = process.env.FMV_ORACLE_PASSWORD || "CONFIGURE_ORACLE_PASSWORD";
const APP_USER = process.env.FMV_DB_USER || "fmv_editor";
const IS_GVENZL = IMAGE.includes("gvenzl");

function run(args, options = {}) {
  return spawnSync("docker", args, {
    encoding: "utf8",
    stdio: options.inherit ? "inherit" : "pipe",
    timeout: options.timeout || 120000,
  });
}

function out(result) {
  return `${result.stdout || ""}${result.stderr || ""}`.trim();
}

function dockerReady() {
  const r = run(["info", "--format", "{{.ServerVersion}}"]);
  return r.status === 0;
}

const DOCKER_DESKTOP = process.env.FMV_DOCKER_DESKTOP ||
  `${process.env.LOCALAPPDATA}\\Programs\\DockerDesktop\\Docker Desktop.exe`;

async function ensureDocker() {
  if (dockerReady()) return true;
  if (!existsSync(DOCKER_DESKTOP)) return false;
  console.log("Docker Desktop is not running; starting it...");
  spawnSync("cmd", ["/c", "start", "", DOCKER_DESKTOP], { stdio: "ignore" });
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    if (dockerReady()) return true;
    if (i % 5 === 0) process.stdout.write(".");
  }
  return false;
}

function containerExists() {
  const r = run(["inspect", CONTAINER, "--format", "{{.State.Status}}"]);
  return r.status === 0;
}

function containerRunning() {
  const r = run(["inspect", CONTAINER, "--format", "{{.State.Running}}"]);
  return r.status === 0 && out(r) === "true";
}

async function waitForDatabase() {
  const started = Date.now();
  const timeoutMs = 300000;
  while (Date.now() - started < timeoutMs) {
    try {
      const connection = await oracledb.getConnection({
        user: "system",
        password: PASSWORD,
        connectString: `127.0.0.1:${PORT}/FREEPDB1`,
      });
      await connection.close();
      return true;
    } catch (_) {
      /* PDB not registered yet */
    }
    process.stdout.write(".");
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  return false;
}

if (!(await ensureDocker())) {
  console.error("Docker is not running. Start Docker Desktop, then run this again.");
  process.exit(1);
}

if (containerExists()) {
  if (!containerRunning()) {
    console.log(`Starting existing container ${CONTAINER}...`);
    const r = run(["start", CONTAINER], { inherit: true });
    if (r.status !== 0) process.exit(r.status || 1);
  } else {
    console.log(`Container ${CONTAINER} is already running.`);
  }
} else {
  console.log(`Creating Oracle container ${CONTAINER}...`);
  console.log(`Image: ${IMAGE}`);
  const envArgs = IS_GVENZL
    ? [
        "-e", `ORACLE_PASSWORD=${PASSWORD}`,
        "-e", `APP_USER=${APP_USER}`,
        "-e", `APP_USER_PASSWORD=${PASSWORD}`,
      ]
    : [
        "-e", `ORACLE_PWD=${PASSWORD}`,
        "-e", "ORACLE_PDB=FREEPDB1",
        "-e", "ORACLE_CHARACTERSET=AL32UTF8",
      ];
  const r = run([
    "run", "-d",
    "--name", CONTAINER,
    "-p", `${PORT}:1521`,
    ...envArgs,
    "-v", `${VOLUME}:/opt/oracle/oradata`,
    IMAGE,
  ], { inherit: true });
  if (r.status !== 0) {
    console.error("");
    console.error("Failed to create the container.");
    console.error("If the image is unavailable, set FMV_ORACLE_IMAGE to a reachable Oracle Free image.");
    process.exit(r.status || 1);
  }
}

if (!(await waitForDatabase())) {
  console.error("");
  console.error("Oracle did not become ready within 4 minutes.");
  console.error(`Check logs: docker logs ${CONTAINER}`);
  process.exit(1);
}

console.log("");
console.log("Oracle is ready.");
console.log(`  Host:      127.0.0.1:${PORT}`);
console.log(`  Service:   FREEPDB1`);
console.log(`  App user:  ${APP_USER}`);
console.log(`  Password:  ${PASSWORD}`);
console.log("");
console.log("Next:");
console.log("  db-setup.bat        create the schema");
console.log("  db-tables.bat       list FMV tables");
console.log("  db-console.bat      open SQL*Plus");
