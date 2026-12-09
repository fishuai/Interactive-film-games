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

function multiFixture() {
  const config = charge.fresh();
  charge.enableMultiple(config);
  config.challenge.multiEnabled = true;
  for (const [i, speed] of [100, 60, 40].entries()) {
    const stage = charge.stageOf(config, 0, i);
    stage.curve = { mode: "parameters", initial: speed, acceleration: 0 };
    stage.low = 25;
    stage.high = 55;
  }
  return config;
}

test("three items wait independently; an endpoint and its release cannot start the next item", () => {
  const group = charge.createChallenge(multiFixture(), 0, "sample-test");
  group.input("press", 0);
  let state = group.update(1100);
  assert.equal(state.current, 1);
  assert.deepEqual(state.items.map(i => i.progress), [100, 0, 0]);
  group.update(3000);
  state = group.input("release", 3100);
  assert.equal(state.items[1].held, false);
  group.input("press", 3200);
  state = group.input("release", 3900);
  assert.equal(state.current, 2);
  assert.equal(state.items[1].result.grade, "pass");
  group.input("release", 4000);
  assert.equal(group.data().state.items[2].progress, 0);
  group.input("press", 4100);
  state = group.input("release", 5100);
  assert.deepEqual(state.result, { reason: "complete", passed: false, total: 3, passes: 2 });
  group.input("press", 5300);
  assert.equal(group.data().results.length, 3);
  assert.equal(group.data().sampleId, "sample-test");
});

test("one reverse item finishes its own stages before yielding; disabled multi keeps other items", () => {
  const config = multiFixture();
  const preset = charge.presetOf(config, 0);
  preset.reverseEnabled = true;
  preset.stages.push({ ...charge.reverseStage(), curve: { mode: "parameters", initial: 50, acceleration: 0 } });
  const group = charge.createChallenge(config);
  group.input("press", 0);
  assert.equal(group.update(1100).items[0].stageId, "reverse");
  assert.equal(group.data().state.current, 0);
  assert.equal(group.input("release", 1800).current, 1);
  group.input("press", 1900);
  assert.equal(group.input("cancel", 1950).result.reason, "cancelled");
  const reloaded = JSON.parse(JSON.stringify(config));
  reloaded.challenge.multiEnabled = false;
  assert.equal(charge.createChallenge(reloaded).data().state.items.length, 1);
  assert.equal(reloaded.challenge.items.length, 3);
  assert.notEqual(reloaded.presets.basic, reloaded.presets["charge-2-preset"]);
});

test("reverse continues the first curve at the exact endpoint", () => {
  const config = reverseFixture();
  charge.stageOf(config).curve = { mode: "parameters", initial: 0, acceleration: 200 };
  charge.stageOf(config, 1).continueCurve = true;
  const run = charge.createRun(JSON.parse(JSON.stringify(config)));
  run.input("press", 0);
  const state = run.update(1250);
  assert.equal(state.stageId, "reverse");
  assert.ok(Math.abs(state.speed - 250) < 1e-5);
  assert.ok(Math.abs(state.progress - 56.25) < 1e-5);
  const preview = charge.previewSegment(config, 0, 1);
  assert.ok(Math.abs(charge.sampleSegment(preview, .25).progress - state.progress) < 1e-5);
});

test("the next item resumes at the actual release, excluding the gap between presses", () => {
  const config = multiFixture();
  charge.stageOf(config).curve = { mode: "parameters", initial: 20, acceleration: 40 };
  charge.stageOf(config, 0, 1).continueCurve = true;
  const group = charge.createChallenge(config);
  group.input("press", 0);
  group.input("release", 500);
  assert.equal(group.input("press", 2000).items[1].speed, 40);
  const released = group.input("release", 2500);
  assert.equal(released.items[1].speed, 60);
  assert.equal(released.items[1].progress, 25);
  assert.equal(group.input("press", 2700).items[2].speed, 40);
});

function bandFixture(settings = {}) {
  const config = charge.fresh();
  const stage = charge.stageOf(config);
  stage.curve = { mode: "parameters", initial: 100, acceleration: 0 };
  stage.bands = [{ ...charge.bandDefaults(), enabled: true, start: 20, end: 40, step: 25, retreat: 10,
    grace: .5, graceSpeed: 20, ...settings }];
  return config;
}

test("band entry uses the exact time and retreat persists below entry with the button up", () => {
  const run = charge.createRun(bandFixture());
  run.input("press", 0);
  assert.equal(run.update(1000).mode, "band");
  assert.ok(Math.abs(run.update(1000).progress - 12) < .001);
  run.input("press", 1000);
  assert.equal(run.data().events.filter(e => e.type === "bandTap").length, 0);
  assert.equal(run.input("release", 1100).result, null);
  assert.equal(run.update(4000).progress, 0);
  assert.equal(run.input("press", 4100).progress, 25);
  run.input("release", 4120);
  const exited = run.input("press", 4140);
  assert.equal(exited.mode, "grace");
  assert.ok(Math.abs(exited.progress - 49.6) < .001);
  assert.equal(run.input("release", 4240).result, null);
  const finished = run.update(5000);
  assert.equal(finished.atMs, 4640);
  assert.equal(finished.result.reason, "graceExpired");
  assert.ok(Math.abs(finished.progress - 51.6) < .001);
  run.reset(6000);
  assert.equal(run.data().state.graceUntil, null);
  assert.equal(run.data().state.mode, "normal");
});

test("fixed post-grace speed, continuous reverse and following items have isolated state", () => {
  const config = bandFixture({ step: 70, grace: .1, graceSpeed: 10, after: "fixed", afterSpeed: 50, retreat: 0 });
  const first = charge.stageOf(config);
  first.curve.acceleration = 100;
  charge.enableMultiple(config);
  config.challenge.multiEnabled = true;
  const preset = charge.presetOf(config);
  preset.reverseEnabled = true;
  preset.stages.push({ ...charge.reverseStage(), continueCurve: true,
    bands: [{ ...charge.bandDefaults(), enabled: true, start: 10, end: 30 }] });
  const group = charge.createChallenge(JSON.parse(JSON.stringify(config)));
  group.input("press", 0);
  group.input("release", 300);
  group.input("press", 400);
  let item = group.update(550).items[0];
  assert.equal(item.mode, "after");
  assert.equal(item.actualSpeed, 50);
  assert.equal(item.speed, 155);
  item = group.update(850).items[0];
  assert.equal(item.stageId, "reverse");
  assert.equal(item.mode, "band");
  assert.equal(item.graceUntil, null);
  assert.ok(item.position > 90);
  assert.equal(group.input("release", 900).current, 0);
  assert.equal(group.input("press", 910).items[1].pressAt, null);
  assert.throws(() => charge.createRun(bandFixture({ start: 70, end: 40 })), RangeError);
  const disabled = bandFixture();
  charge.stageOf(disabled).bands[0].enabled = false;
  const plain = charge.createRun(disabled);
  plain.input("press", 0);
  assert.equal(plain.input("release", 500).result.grade, "pass");
});

test("grace can restore the original curve without resetting its clock", () => {
  const config = bandFixture({ step: 35, retreat: 0, grace: .2, graceSpeed: 0 });
  charge.stageOf(config).curve.acceleration = 50;
  const run = charge.createRun(config);
  run.input("press", 0);
  run.input("release", 400);
  run.input("press", 500);
  run.input("release", 550);
  run.input("press", 600);
  const resumed = run.update(800);
  assert.equal(resumed.mode, "after");
  assert.equal(resumed.speed, 140);
  assert.equal(resumed.actualSpeed, 140);
  assert.ok(Math.abs(resumed.progress - 68.75) < .001);
});

test("three stages preserve independent band activation and copied parameters after reload", () => {
  const config = multiFixture();
  const preset = charge.presetOf(config);
  preset.reverseEnabled = true;
  preset.stages.push({ ...charge.reverseStage(), continueCurve: true });
  const [first, reverse] = preset.stages;
  const next = charge.stageOf(config, 0, 1);
  first.bands = [{ ...charge.bandDefaults(), start: 15 }];
  reverse.bands = [{ ...charge.bandDefaults(), enabled: true, step: 12 }];
  next.bands = [{ ...charge.bandDefaults(), enabled: true, step: 18 }];
  assert.deepEqual([first, reverse, next].map(stage => charge.bandOf(stage)?.step ?? null), [null, 12, 18]);
  assert.equal(charge.copyBand(reverse, first), true);
  first.bands[0].step = 22;
  reverse.bands[0].enabled = false;
  const saved = JSON.parse(JSON.stringify(config));
  const reloaded = [charge.stageOf(saved), charge.stageOf(saved, 1), charge.stageOf(saved, 0, 1)];
  assert.deepEqual(reloaded.map(stage => charge.bandOf(stage)?.step ?? null), [22, null, 18]);
  assert.equal(reloaded[1].bands[0].step, 12);
  assert.equal(reloaded[1].continueCurve, true);
  assert.equal(charge.createChallenge(saved).data().state.items.length, 3);
});

test("all function presets convert to identical speed and integrated progress", () => {
  for (const shape of ["linear", "power", "sine", "exponential", "bezier"]) {
    const curve = charge.normalizeCurve({ mode: "function", shape, duration: 2 });
    const keys = charge.normalizeCurve(charge.toCustom(curve));
    for (const t of [0, .14, 1.7, 2, 3]) assert.deepEqual(charge.sample(keys, t), charge.sample(curve, t));
  }
});

test("landing scoring maps asymmetric sides and ignores cancelled operations", () => {
  const phase = { low: 20, high: 40, scoring: { edge: 80, far: 15 } };
  assert.deepEqual([0, 20, 30, 40, 100].map(p => charge.scoreLanding(phase, p).score), [15, 80, 100, 80, 15]);
  assert.ok(charge.scoreLanding(phase, 25).deviation < 0);
  const run = charge.createRun(charge.fresh());
  run.input("press", 0);
  assert.equal(run.input("cancel", 500).result.landing, null);
});

test("adaptation freezes each attempt, applies bounded changes next time and preserves the sample", () => {
  const config = charge.fresh();
  const stage = charge.stageOf(config);
  stage.difficulty = { enabled: true, minimum: 1, high: 75, step: .1, limit: .2,
    adjustments: { initial: { enabled: true, max: 20 }, local: { enabled: true, max: 4 } } };
  const original = JSON.stringify(config);
  const difficulty = charge.createDifficulty();
  let run = charge.createRun(config, 0, "sample", difficulty);
  const center = charge.targetTimes(stage.curve, stage).center;
  run.input("press", 0);
  const landing = run.input("release", center * 1000).result.landing;
  assert.equal(landing.score, 100);
  assert.equal(run.data().adjustments[0].offset, 0);
  run = charge.createRun(config, 0, "sample", difficulty);
  run.input("press", 0);
  const adjustment = run.data().adjustments[0];
  assert.equal(adjustment.offset, .1);
  assert.equal(adjustment.curve.base.initial, 27);
  assert.ok(adjustment.actual.window < adjustment.baseline.window);
  assert.equal(JSON.stringify(config), original);
  difficulty.reset();
  assert.deepEqual(difficulty.data(), []);
});

test("severity sliders apply monotonic directional changes and preserve legacy values until edited", () => {
  const base = { raise: .5, step: .1, limit: .637, low: 65, high: 85 };
  assert.equal(charge.simpleDifficultyValue(base, "raise"), null);
  assert.equal(charge.simpleDifficultyValue(base, "limit"), null);
  assert.deepEqual(base, { raise: .5, step: .1, limit: .637, low: 65, high: 85 });
  for (const [direction, score, sign] of [["raise", 100, 1], ["lower", 0, -1]]) {
    const offsets = [0, 25, 50, 100].map(value => {
      const policy = { enabled: true, minimum: 1, limit: 1, step: .1 };
      charge.setSimpleDifficulty(policy, direction, value);
      assert.equal(charge.simpleDifficultyValue(policy, direction), value);
      const controller = charge.createDifficulty();
      const stage = { difficulty: policy };
      controller.record(stage, "key", { score });
      return controller.data()[0][1].offset * sign;
    });
    assert.ok(offsets[0] === 0);
    assert.ok(offsets.slice(1).every((offset, i) => offset > offsets[i]));
    assert.ok(offsets[1] > .25);
    assert.equal(offsets[3], .9);
  }
});

test("range slider changes actual target windows monotonically within absolute bounds", () => {
  const values = [0, 25, 50, 100].map(range => {
    const stage = charge.stageOf(charge.fresh());
    stage.difficulty = { enabled: true, minimum: 1,
      adjustments: { initial: { enabled: true, max: 80, upper: 90 } } };
    charge.setSimpleDifficulty(stage.difficulty, "raise", 100);
    charge.setSimpleDifficulty(stage.difficulty, "limit", range);
    const controller = charge.createDifficulty();
    for (let i = 0; i < 12; i++) controller.record(stage, "key", { score: 100 });
    const report = controller.adapt(stage, "key");
    assert.equal(report.offset, range / 50);
    return [report.curve.initial, report.actual.window];
  });
  assert.deepEqual(values.map(([initial]) => initial), [25, 65, 90, 90]);
  assert.ok(values.slice(1).every(([, window], i) => window <= values[i][1]));
});

test("feedback track inheritance survives reload and follows referenced boundaries", () => {
  globalThis.FMVGameplayCharge = charge;
  const config = charge.fresh();
  config.feedback = { process:[{ id:"base", start:{ ref:"low",value:70 } }], pass:[{ id:"pass" }] };
  charge.stageOf(config).feedback = { process:[{ id:"stage", start:{ ref:"low",value:70 } }] };
  const restored = JSON.parse(JSON.stringify(config));
  assert.equal(build.chargeFeedbackTracks(restored,0,0,"process",1)[0].id,"base");
  const [track] = build.chargeFeedbackTracks(restored,0,0,"process");
  assert.equal(track.id,"stage");
  assert.equal(build.chargeFeedbackTracks(restored,0,0,"pass")[0].id,"pass");
  assert.equal(build.chargeFeedbackBoundary(track.start,{ low:40,high:70 }),28);
  assert.equal(build.chargeFeedbackBoundary(track.start,{ low:50,high:70 }),35);
});

test("capacity separates quantity and storage and survives save, reverse and reset", () => {
  const config = reverseFixture();
  config.challenge.items[0].capacity = 200;
  const restored = JSON.parse(JSON.stringify(config));
  const run = charge.createRun(restored);
  run.input("press",0);
  const first = run.update(250);
  assert.equal(first.quantity, first.progress * 2);
  assert.equal(first.storage, 0);
  const reverse = run.update(1250);
  assert.equal(reverse.stageIndex, 1);
  assert.equal(reverse.quantity, reverse.progress * 2);
  assert.equal(reverse.position, 100 - reverse.progress);
  run.reset(2000);
  assert.equal(run.data().state.quantity, 0);
  assert.equal(run.data().state.storage, 0);
  assert.equal(run.data().state.capacity, 200);
  const invalid = charge.fresh();
  invalid.challenge.items[0].capacity = 0;
  assert.throws(() => charge.createRun(invalid), RangeError);
});

test("explicit endpoint settlement stops before the configured reverse stage", () => {
  const config = reverseFixture();
  charge.stageOf(config).endpointAction = "settle";
  const run = charge.createRun(JSON.parse(JSON.stringify(config)));
  run.input("press",0);
  assert.equal(run.update(3000).result.stageId,"first");
  run.input("release",3100);
  assert.equal(run.data().events.filter(event=>event.type==="result").length,1);
});

test("saved gameplay samples retain independent difficulty strategies in the playable build", () => {
  const config = reverseFixture();
  const first = charge.stageOf(config);
  first.difficulty = { enabled:true, minimum:1, high:85, response:"custom", midpoint:.7,
    adjustments:{ initial:{ enabled:true,max:25,lower:0,upper:150 } } };
  charge.setSimpleDifficulty(first.difficulty,"raise",40);
  charge.setSimpleDifficulty(first.difficulty,"limit",60);
  charge.stageOf(config,1).difficulty = { enabled:false, minimum:4 };
  let settings = build.storeGameplaySample(undefined,{ id:"original",name:"原样例",config });
  const copy = build.gameplaySamples(settings)[0].config;
  copy.presets.basic.stages[0].difficulty.minimum = 5;
  settings = build.storeGameplaySample(settings,{ id:"copy",name:"副本",config:copy });
  const project = JSON.parse(JSON.stringify({ meta:{ settings:{ gameplayDemo:settings } },nodes:[] }));
  const story = build.buildStory(project);
  const [original, savedCopy] = build.gameplaySamples(JSON.parse(JSON.stringify(story.gameplayDemo)));
  assert.equal(story.gameplayDemo.activeSampleId,"copy");
  assert.deepEqual(charge.stageOf(original.config).difficulty,first.difficulty);
  assert.deepEqual(charge.stageOf(original.config,1).difficulty,{ enabled:false,minimum:4 });
  assert.equal(charge.stageOf(savedCopy.config).difficulty.minimum,5);
  const controller = charge.createDifficulty();
  const center = charge.targetTimes(first.curve,first).center * 1000;
  const run = charge.createChallenge(original.config,0,original.id,controller);
  run.input("press",0);
  run.input("release",center);
  const next = charge.createChallenge(original.config,0,original.id,controller);
  next.input("press",0);
  assert.ok(next.data().records[0].adjustments[0].offset > 0);
  assert.deepEqual(charge.stageOf(original.config).difficulty,first.difficulty);
});

test("perfect range includes both endpoints and can include automatic completion", () => {
  const config = charge.fresh();
  const stage = charge.stageOf(config);
  stage.low = 0;
  stage.high = 100;
  const run = charge.createRun(config);
  run.input("press",0);
  assert.equal(run.input("release",0).result.grade,"pass");
  run.reset(0);
  run.input("press",0);
  assert.equal(run.update(3000).result.grade,"pass");
  assert.equal(run.data().state.result.progress,100);
});
test("short perfect windows scale only planned increases, before limits", () => {
  const stage = { difficulty:{ enabled:true,raise:2,lower:2,step:.5,limit:2,raiseReference:1,raiseTimeMidpoint:.25 } };
  const results=[.5,1,2].map(window => charge.createDifficulty().record(stage,"key",{score:100},{playedWindow:window}).correction);
  assert.deepEqual(results.map(r=>r.coefficient),[.25,1,1]);
  assert.deepEqual(results.map(r=>r.applied),[.125,.5,.5]);
  assert.equal(charge.createDifficulty().record(stage,"key",{score:0},{playedWindow:.1}).correction.applied,-.5);
});

test("deleting a saved sample selects a remaining sample and does not restore deleted legacy data", () => {
  const config = charge.fresh();
  let settings = build.storeGameplaySample({ v2:config },{ id:"saved",name:"样例",config });
  settings = build.removeGameplaySample(settings,"saved");
  assert.equal(settings.activeSampleId,"existing-charge");
  assert.equal(build.gameplaySamples(settings).length,1);
  settings = build.removeGameplaySample(settings,"existing-charge");
  assert.deepEqual(build.gameplaySamples(JSON.parse(JSON.stringify(settings))),[]);
  assert.equal(settings.activeSampleId,"");
});

test("feedback tiers classify relative progress and preserve existing grade tracks", () => {
  const stage = {low:40,high:80};
  assert.deepEqual([0,8,28].map(p=>build.chargeFeedbackTier(stage,p,"low")),["lowWorst","low","lowNear"]);
  assert.deepEqual([40,60,80].map(p=>build.chargeFeedbackTier(stage,p,"pass")),["pass","passCenter","pass"]);
  assert.deepEqual([81,84,96].map(p=>build.chargeFeedbackTier(stage,p,"high")),["highNear","high","highFar"]);
  stage.feedbackCuts={lowFirst:40};
  assert.equal(build.chargeFeedbackTier(stage,12,"low"),"lowWorst");
  const config = charge.fresh();
  config.feedback={ low:[{effect:"text"}] };
  assert.deepEqual(build.chargeFeedbackTracks(config,0,0,"lowNear"),config.feedback.low);
});
