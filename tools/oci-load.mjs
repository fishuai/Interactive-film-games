#!/usr/bin/env node
/**
 * Pull an OCI image through an HTTP mirror and load it into Docker.
 * Needed when docker pull itself cannot reach the registry but Node/curl can.
 *
 *   node tools/oci-load.mjs
 *
 * Env:
 *   FMV_OCI_REGISTRY   default https://docker.1ms.run
 *   FMV_OCI_REPO       default gvenzl/oracle-free
 *   FMV_OCI_TAG        default 23-slim
 *   FMV_OCI_IMAGE      default gvenzl/oracle-free:23-slim
 */
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import { spawnSync } from "node:child_process";

const REGISTRY = process.env.FMV_OCI_REGISTRY || "https://container-registry.oracle.com";
const REPO = process.env.FMV_OCI_REPO || "database/free";
const TAG = process.env.FMV_OCI_TAG || "latest";
const IMAGE = process.env.FMV_OCI_IMAGE || `container-registry.oracle.com/${REPO}:${TAG}`;
const WORK = path.resolve("db/_oci");
const ARCHIVE = path.join(WORK, "image.tar");

async function getToken() {
  const isOracle = REGISTRY.includes("container-registry.oracle.com");
  const url = isOracle
    ? `${REGISTRY}/auth?service=Oracle+Registry&scope=repository:${REPO}:pull`
    : `${REGISTRY}/openapi/v1/auth/token?service=docker.1ms.run&scope=repository:${REPO}:pull`;
  const data = await getJSON(url);
  return data.token;
}

async function getJSON(url, token) {
  const res = await fetch(url, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Accept: "application/vnd.oci.image.index.v1+json,application/vnd.docker.distribution.manifest.list.v2+json,application/vnd.oci.image.manifest.v1+json,application/vnd.docker.distribution.manifest.v2+json",
    },
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

async function download(url, token, target) {
  const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const total = Number(res.headers.get("content-length")) || 0;
  let received = 0;
  let last = 0;
  const file = fs.createWriteStream(target);
  const body = Readable.fromWeb(res.body);
  body.on("data", (chunk) => {
    received += chunk.length;
    if (Date.now() - last > 2000) {
      const pct = total ? ` (${Math.round((received / total) * 100)}%)` : "";
      console.log(`  ${(received / 1024 / 1024).toFixed(1)} MB${pct}`);
      last = Date.now();
    }
  });
  await pipeline(body, file);
}

async function main() {
  await fsp.rm(WORK, { recursive: true, force: true });
  await fsp.mkdir(WORK, { recursive: true });

  console.log("Authenticating...");
  const token = await getToken();
  if (!token) throw new Error("No registry token");

  console.log("Reading manifest...");
  const index = await getJSON(`${REGISTRY}/v2/${REPO}/manifests/${TAG}`, token);
  let manifest = index;
  if (Array.isArray(index.manifests)) {
    const amd64 = index.manifests.find((m) => m.platform?.architecture === "amd64" && m.platform?.os === "linux");
    if (!amd64) throw new Error("No linux/amd64 manifest");
    manifest = await getJSON(`${REGISTRY}/v2/${REPO}/manifests/${amd64.digest}`, token);
  }

  const configName = `${manifest.config.digest.replace(":", "-")}.json`;
  const configPath = path.join(WORK, configName);
  console.log("Downloading config...");
  await download(`${REGISTRY}/v2/${REPO}/blobs/${manifest.config.digest}`, token, configPath);

  const layers = new Array(manifest.layers.length);
  let nextLayer = 0;
  const concurrency = Math.max(1, Number(process.env.FMV_OCI_CONCURRENCY) || 4);

  async function downloadLayer() {
    while (true) {
      const index = nextLayer++;
      if (index >= manifest.layers.length) return;
      const layer = manifest.layers[index];
      const id = layer.digest.replace(":", "-");
      const dir = path.join(WORK, id);
      await fsp.mkdir(dir, { recursive: true });
      const tarPath = path.join(dir, "layer.tar");
      const gzPath = path.join(WORK, `${id}.tar.gz`);
      console.log(`Layer ${index + 1}/${manifest.layers.length} start (${(layer.size / 1024 / 1024).toFixed(1)} MB)`);
      await download(`${REGISTRY}/v2/${REPO}/blobs/${layer.digest}`, token, gzPath);
      console.log(`Layer ${index + 1}/${manifest.layers.length} extracting...`);
      await pipeline(fs.createReadStream(gzPath), createGunzip(), fs.createWriteStream(tarPath));
      await fsp.rm(gzPath, { force: true });
      await fsp.writeFile(path.join(dir, "VERSION"), "1.0");
      layers[index] = `${id}/layer.tar`;
      console.log(`Layer ${index + 1}/${manifest.layers.length} done`);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, manifest.layers.length) }, downloadLayer));

  const manifestJson = [{
    Config: configName,
    RepoTags: [IMAGE],
    Layers: layers,
  }];
  await fsp.writeFile(path.join(WORK, "manifest.json"), JSON.stringify(manifestJson, null, 2));

  console.log("Creating Docker archive...");
  const tarArgs = ["-cf", ARCHIVE, "manifest.json", configName, ...layers];
  const tar = spawnSync("tar", tarArgs, { cwd: WORK, stdio: "inherit" });
  if (tar.status !== 0) throw new Error("tar failed");

  console.log("Loading into Docker...");
  const load = spawnSync("docker", ["load", "-i", ARCHIVE], { stdio: "inherit" });
  if (load.status !== 0) throw new Error("docker load failed");

  console.log("");
  console.log(`Image loaded: ${IMAGE}`);
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
