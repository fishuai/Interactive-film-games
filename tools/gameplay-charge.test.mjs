import assert from "node:assert/strict";
import { test } from "node:test";
import charge from "../js/gameplay-charge.js";
import build from "../js/demo-build.js";

test("parameter conversion preserves velocity and integral throughout the active stage", () => {
  for (const [initial, acceleration] of [[25, 40], [1, 0], [0, 0], [0, 20]]) {
    const curve = charge.normalizeCurve({ initial, acceleration });
    const custom = charge.toCustom(curve, 4);
    for (let i = 0; i <= 100; i++) {
      const t = custom.keys.at(-1).t * i / 100;
      const a = charge.sample(curve, t), b = charge.sample(custom, t);
      assert.ok(Math.abs(a.speed - b.speed) < 1e-7);
      assert.ok(Math.abs(a.progress - b.progress) < 1e-7);
    }
  }
});

test("saves keys and tangents verbatim, clamps negative spline speed, and holds last speed", () => {
  const curve = charge.normalizeCurve({ mode: "custom", keys: [
    { t: 0, v: 15, inSlope: 2.25, outSlope: -90.5 },
    { t: 2, v: 50, inSlope: 120.33, outSlope: -9.125 },
  ] });
  assert.deepEqual(charge.normalizeCurve(JSON.parse(JSON.stringify(curve))), curve);
  for (let i = 0; i <= 100; i++) assert.ok(charge.sample(curve, i / 50).speed >= 0);
  assert.equal(charge.sample(curve, 4).speed, 50);
  assert.equal(charge.sample(curve, 4).progress - charge.sample(curve, 2).progress, 100);
});

test("release advances to its timestamp and settles exactly once", () => {
  const run = charge.createRun(charge.fresh(), 0);
  run.input("press", 50);
  run.update(100);
  run.input("release", 1050);
  const outcome = run.data().state.result;
  assert.equal(outcome.progress, 37.5);
  assert.equal(outcome.grade, "pass");
  run.input("release", 1200);
  assert.equal(run.data().events.filter((entry) => entry.type === "result").length, 1);
});

test("endpoint, reset, and cancellation each preserve the correct outcome", () => {
  const run = charge.createRun(charge.fresh(), 0);
  run.input("press", 0);
  run.input("release", 2400);
  assert.deepEqual(run.data().events.map(({ type }) => type), ["reset", "press", "result", "release"]);
  assert.equal(run.data().state.result.reason, "endpoint");
  assert.equal(run.data().state.result.grade, "high");
  run.reset(2500);
  assert.equal(run.data().state.result, null);
  assert.equal(run.data().state.progress, 0);
  assert.equal(run.data().state.pressAt, null);
  run.input("press", 2600);
  run.input("cancel", 2800);
  assert.equal(run.data().state.held, false);
  assert.equal(run.data().state.result.reason, "cancelled");
  assert.equal(run.data().state.result.grade, null);
  assert.deepEqual(run.data().events.map(({ type }) => type), ["reset", "press", "cancel", "result"]);
});

test("layout is independent of judgment, and the exported story retains legacy and v2", () => {
  const original = charge.fresh();
  const changed = structuredClone(original);
  changed.objects.meter.x = 20;
  changed.objects.meter.width = 35;
  changed.objects.button.x = 75;
  const results = [original, changed].map((config) => {
    const run = charge.createRun(config, 0);
    run.input("press", 0);
    run.input("release", 1100);
    return run.data().state.result;
  });
  assert.deepEqual(results[0], results[1]);
  const gameplayDemo = { speed: 45, secondEnabled: true, v2: changed };
  const story = build.buildStory({ meta: { settings: { gameplayDemo } }, nodes: [] });
  assert.deepEqual(story.gameplayDemo, gameplayDemo);
});

function reverseFixture() {
  const config = charge.fresh();
  const preset = charge.presetOf(config);
  preset.reverseEnabled = true;
  preset.stages[0].curve = { mode: "parameters", initial: 100, acceleration: 0 };
  preset.stages.push({ ...charge.reverseStage(), curve: { mode: "parameters", initial: 50, acceleration: 0 }, low: 20, high: 40 });
  return config;
}

test("exact boundary switches to reverse before release and keeps screen position", () => {
  const run = charge.createRun(reverseFixture());
  run.input("press", 0);
  const result = run.input("release", 1000).result;
  assert.equal(result.stageId, "reverse");
  assert.equal(result.progress, 0);
  assert.equal(result.position, 100);
  assert.equal(result.grade, "low");
  const transition = run.data().events.find((event) => event.type === "stageChanged");
  assert.equal(transition.atMs, 1000);
  assert.equal(transition.speed, 50);
});

test("coarse and fine updates carry the same remaining time and settle in travel direction", () => {
  const outcomes = [[], [130, 520, 900, 1030, 1220]].map((frames) => {
    const run = charge.createRun(reverseFixture());
    run.input("press", 0);
    for (const frame of frames) run.update(frame);
    return run.input("release", 1600).result;
  });
  for (const result of outcomes) {
    assert.equal(result.stageId, "reverse");
    assert.equal(result.grade, "pass");
    assert.ok(Math.abs(result.position - 70) < 1e-6);
  }
  const run = charge.createRun(reverseFixture());
  run.input("press", 0);
  run.update(4200);
  run.input("release", 4300);
  assert.equal(run.data().state.result.grade, "high");
  assert.equal(run.data().state.result.position, 0);
  assert.equal(run.data().events.filter(({ type }) => type === "result").length, 1);
  run.reset(4500);
  assert.equal(run.data().state.stageIndex, 0);
  assert.equal(run.data().state.position, 0);
});

test("disabled reverse retains config through save and leaves single-round behavior", () => {
  const config = reverseFixture();
  charge.presetOf(config).reverseEnabled = false;
  const reloaded = JSON.parse(JSON.stringify(config));
  assert.deepEqual(charge.stageOf(reloaded, 1), charge.stageOf(config, 1));
  const run = charge.createRun(reloaded);
  run.input("press", 0);
  assert.equal(run.update(1500).result.stageId, "first");
  assert.equal(run.data().events.some(({ type }) => type === "stageChanged"), false);
});
