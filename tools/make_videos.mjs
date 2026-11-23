#!/usr/bin/env node
/**
 * Build placeholder clips + ambient BGM from the generated backgrounds.
 *
 * Every clip is intentionally labelled "占位素材 / PLACEHOLDER" so nobody
 * mistakes it for final footage. Swap the files in assets/videos/ and the
 * story graph keeps working unchanged.
 *
 * Usage: node tools/make_videos.mjs [--bgm-only|--clips-only]
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import ffmpeg from "@ffmpeg-installer/ffmpeg";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const BG = join(ROOT, "assets", "_bg");
const VIDEO = join(ROOT, "assets", "videos");
const POSTER = join(ROOT, "assets", "posters");
const BGM = join(ROOT, "assets", "bgm");
const FONT = "C\\:/Windows/Fonts/msyh.ttc";

mkdirSync(VIDEO, { recursive: true });
mkdirSync(POSTER, { recursive: true });
mkdirSync(BGM, { recursive: true });

const scenes = [
  { bg: "menu", out: "menu", label: null, dur: 12, zoom: 0.00022, audio: 0.020 },
  { bg: "harbor", out: "01_harbor", label: "01 · 雾港 / 天气：雾", dur: 8, zoom: 0.00040, audio: 0.030 },
  { bg: "letter", out: "02_letter", label: "02 · 七年后的来信", dur: 8, zoom: 0.00034, audio: 0.024 },
  { bg: "rain", out: "03_read", label: "03 · 信纸背面", dur: 8, zoom: 0.00028, audio: 0.026 },
  { bg: "postmark", out: "04_postmark", label: "04 · 邮戳与旧档案", dur: 8, zoom: 0.00030, audio: 0.022 },
  { bg: "lighthouse", out: "05_lighthouse", label: "05 · 白塔灯塔", dur: 8, zoom: 0.00038, audio: 0.028 },
  { bg: "postoffice", out: "06_postoffice", label: "06 · 旧邮局", dur: 8, zoom: 0.00026, audio: 0.024 },
  { bg: "boat", out: "07_boat", label: "07 · 午夜码头", dur: 8, zoom: 0.00036, audio: 0.028 },
  { bg: "police", out: "08_police", label: "08 · 警笛", dur: 8, zoom: 0.00034, audio: 0.030 },
  { bg: "stay", out: "09_stay", label: "09 · 灯塔值班室", dur: 8, zoom: 0.00024, audio: 0.022 },
  { bg: "dawn", out: "10_dawn", label: "10 · 潮汐尽头", dur: 8, zoom: 0.00026, audio: 0.026 },
];

function run(args) {
  const r = spawnSync(ffmpeg.path, ["-y", "-hide_banner", "-loglevel", "error", ...args], {
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error("ffmpeg failed with status", r.status, r.error ?? "");
    process.exitCode = 1;
  }
}

function makeClip(s) {
  const input = join(BG, `${s.bg}.ppm`);
  if (!existsSync(input)) {
    console.error("missing background:", input);
    process.exitCode = 1;
    return;
  }
  const frames = Math.round(s.dur * 24);
  const filters = [
    "scale=1600:900",
    `zoompan=z='min(zoom+${s.zoom},1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=1280x720:fps=24`,
    "noise=alls=5:allf=t",
  ];

  if (s.label) {
    filters.push(
      `drawtext=fontfile='${FONT}':text='${s.label}':fontcolor=0xEDE4D2@0.82:fontsize=30:x=80:y=108:shadowcolor=black@0.85:shadowx=2:shadowy=2`,
      `drawtext=fontfile='${FONT}':text='占位素材 · 替换为你的成片':fontcolor=0xC9A86A@0.7:fontsize=15:x=80:y=146:shadowcolor=black@0.8:shadowx=1:shadowy=1`,
      `drawtext=fontfile='${FONT}':text='PLACEHOLDER FOOTAGE':fontcolor=0x7FA3A0@0.4:fontsize=13:x=w-tw-80:y=h-54:shadowcolor=black@0.6:shadowx=1:shadowy=1`,
    );
  }

  filters.push(`fade=t=in:st=0:d=0.5`);
  if (s.bg !== "menu") {
    filters.push(`fade=t=out:st=${s.dur - 0.55}:d=0.55`);
  }

  const audio =
    `anoisesrc=color=pink:amplitude=${s.audio}:duration=${s.dur},` +
    `lowpass=f=520,volume=0.9,` +
    `afade=t=in:st=0:d=1.2,afade=t=out:st=${s.dur - 1.1}:d=1.1`;

  const out = join(VIDEO, `${s.out}.mp4`);
  console.log(`\n== ${s.out}.mp4 (${s.dur}s)`);
  run([
    "-f", "lavfi", "-i", audio,
    "-loop", "1", "-i", input,
    "-vf", filters.join(","),
    "-t", String(s.dur),
    "-r", "24",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "23",
    "-profile:v", "main", "-level", "4.0", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-b:a", "96k", "-ar", "44100",
    "-movflags", "+faststart",
    "-shortest",
    out,
  ]);

  run([
    "-ss", "1.6", "-i", out,
    "-frames:v", "1", "-q:v", "3",
    join(POSTER, `${s.out}.jpg`),
  ]);
}

function makeBgm() {
  const beds = [
    {
      out: "fog",
      dur: 36,
      freqs: [
        [110, 0.05],
        [164.81, 0.032],
        [220, 0.02],
      ],
      tremolo: "0.10",
      lowpass: 1400,
    },
    {
      out: "tension",
      dur: 36,
      freqs: [
        [55, 0.07],
        [82.41, 0.035],
        [110, 0.02],
      ],
      tremolo: "0.15",
      lowpass: 700,
    },
    {
      out: "dawn",
      dur: 36,
      freqs: [
        [146.83, 0.045],
        [220, 0.03],
        [293.66, 0.02],
        [369.99, 0.012],
      ],
      tremolo: "0.10",
      lowpass: 2000,
    },
  ];

  for (const b of beds) {
    console.log(`\n== bgm/${b.out}.m4a`);
    const args = [];
    b.freqs.forEach(([f]) => {
      args.push("-f", "lavfi", "-i", `sine=frequency=${f}:duration=${b.dur}`);
    });
    args.push("-f", "lavfi", "-i", `anoisesrc=color=pink:amplitude=0.02:duration=${b.dur}`);
    const chains = b.freqs.map(([, v], i) => `[${i}:a]volume=${v}[s${i}]`);
    const n = b.freqs.length;
    chains.push(`[${n}:a]lowpass=f=480,volume=0.22[nz]`);
    chains.push(
      `${b.freqs.map((_, i) => `[s${i}]`).join("")}[nz]amix=inputs=${n + 1}:duration=longest,volume=3.2,` +
        `tremolo=f=${b.tremolo}:d=0.35,lowpass=f=${b.lowpass},` +
        `afade=t=in:st=0:d=0.08,afade=t=out:st=${b.dur - 0.08}:d=0.08[a]`,
    );
    args.push(
      "-filter_complex", chains.join(";"),
      "-map", "[a]",
      "-c:a", "aac", "-b:a", "96k", "-ar", "44100",
      join(BGM, `${b.out}.m4a`),
    );
    run(args);
  }
}

const onlyBgm = process.argv.includes("--bgm-only");
const onlyClips = process.argv.includes("--clips-only");

if (!onlyBgm) for (const s of scenes) makeClip(s);
if (!onlyClips) makeBgm();
console.log("\nDone. Output:", VIDEO, POSTER, BGM);
