(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FMVGameplayCharge = factory();
})(globalThis, function () {
  "use strict";

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const number = (value, fallback, min, max) => Number.isFinite(Number(value ?? fallback))
    ? clamp(Number(value ?? fallback), min, max) : fallback;

  function normalizeCurve(curve = {}) {
    if (curve.mode !== "custom") return { mode: "parameters",
      initial: number(curve.initial, 25, 0, 300), acceleration: number(curve.acceleration, 25, 0, 300) };
    const keys = [];
    for (const key of [...(Array.isArray(curve.keys) ? curve.keys : [])].sort((a, b) => a.t - b.t)) {
      const t = number(key.t, 0, 0, 1000);
      if (keys.length && t - keys.at(-1).t < .001) continue;
      keys.push({ t, v: number(key.v, 0, 0, 300000), inSlope: number(key.inSlope, 0, -300000, 300000),
        outSlope: number(key.outSlope, 0, -300000, 300000) });
    }
    if (!keys.length) keys.push({ t: 0, v: 0, inSlope: 0, outSlope: 0 });
    keys[0].t = 0;
    return { mode: "custom", keys };
  }

  // Restrict the two Bezier control speeds to nonnegative values.
  function segment(left, right) {
    const dt = right.t - left.t;
    const b = Math.max(0, left.v + left.outSlope * dt / 3);
    const c = Math.max(0, right.v - right.inSlope * dt / 3);
    return { dt, p: [left.v, 3 * (b - left.v), 3 * (left.v - 2 * b + c), right.v - left.v + 3 * (b - c)] };
  }

  function sample(curve, seconds) {
    const t = Math.max(0, seconds);
    if (curve.mode === "parameters") return { speed: curve.initial + curve.acceleration * t,
      progress: curve.initial * t + curve.acceleration * t * t / 2 };
    let progress = 0;
    for (let i = 1; i < curve.keys.length; i++) {
      const left = curve.keys[i - 1], right = curve.keys[i];
      const { dt, p: [a, b, c, d] } = segment(left, right);
      const u = Math.min(1, (t - left.t) / dt);
      progress += dt * (a * u + b * u ** 2 / 2 + c * u ** 3 / 3 + d * u ** 4 / 4);
      if (t <= right.t) return { speed: Math.max(0, a + b * u + c * u ** 2 + d * u ** 3), progress };
    }
    const last = curve.keys.at(-1);
    return { speed: last.v, progress: progress + Math.max(0, t - last.t) * last.v };
  }

  function toCustom(curve, visibleTime = 4) {
    if (curve.mode === "custom") return clone(curve);
    const full = curve.acceleration > 0 ? 200 / (curve.initial + Math.sqrt(curve.initial ** 2 + 200 * curve.acceleration)) :
      curve.initial ? 100 / curve.initial : 0;
    const t = Math.max(visibleTime, full, .1);
    return { mode: "custom", keys: [0, t].map((time) => ({ t: time,
      v: curve.initial + curve.acceleration * time, inSlope: curve.acceleration, outSlope: curve.acceleration })) };
  }

  function fresh() {
    return { version: 2, challenge: { items: [{ id: "sample", presetId: "basic", meterId: "meter", buttonId: "button" }] },
      presets: { basic: { stages: [{ id: "first", curve: normalizeCurve(), low: 35, high: 72 }] } },
      objects: {
        meter: { x: 50, y: 42, width: 72, height: 16, trackColor: "#64748b", needleColor: "#ffffff",
          lowColor: "#dcb149", passColor: "#56bd78", highColor: "#dd6457" },
        button: { x: 50, y: 68, size: 76, color: "#20364f" },
      } };
  }

  function presetOf(config) {
    return config.presets[config.challenge.items[0].presetId];
  }

  function stageOf(config, index = 0) {
    return presetOf(config).stages[index];
  }

  function reverseStage() {
    return { id: "reverse", direction: "down", curve: normalizeCurve({ initial: 45, acceleration: 40 }), low: 35, high: 72 };
  }

  function viewOf(config, stageIndex = 0) {
    const { meterId, buttonId } = config.challenge.items[0];
    const { x, y, width, height, ...appearance } = config.objects[meterId];
    const button = config.objects[buttonId];
    const { low, high } = stageOf(config, stageIndex) || stageOf(config);
    return { ...appearance, low, high, vertical: Boolean(presetOf(config).reverseEnabled), reverse: stageIndex === 1, meterX: x, meterY: y, meterWidth: width, meterHeight: height,
      buttonX: button.x, buttonY: button.y, buttonSize: button.size, buttonColor: button.color };
  }

  function createRun(config, startedAt = 0, sampleId = null) {
    const snapshot = clone(config);
    const preset = presetOf(snapshot);
    const stages = preset.reverseEnabled ? [preset.stages[0], preset.stages[1] || reverseStage()] : [preset.stages[0]];
    for (const stage of stages) stage.curve = normalizeCurve(stage.curve);
    const currentStage = () => stages[state.stageIndex];
    const events = [];
    let state;
    function record(type) { events.push({ type, ...state }); }
    function reset(atMs) {
      events.length = 0;
      state = { atMs, startedAt: atMs, pressAt: null, stageAt: null, stageIndex: 0, stageId: stages[0].id,
        held: false, progress: 0, position: 0, speed: 0, result: null };
      record("reset");
      return state;
    }
    function settle(reason, grade) {
      state = { ...state, held: false, result: { reason, grade, stageId: state.stageId,
        progress: state.progress, position: state.position,
        heldMs: state.atMs - state.pressAt } };
      record("result");
    }
    function update(atMs, auto = true) {
      if (!state.held) return state;
      atMs = Math.max(atMs, state.atMs);
      const stage = currentStage();
      const next = sample(stage.curve, (atMs - state.stageAt) / 1000);
      if (next.progress >= 100 && (auto || state.stageIndex + 1 < stages.length)) {
        let lo = state.atMs, hi = atMs;
        for (let i = 0; i < 32; i++) {
          const mid = (lo + hi) / 2;
          if (sample(stage.curve, (mid - state.stageAt) / 1000).progress >= 100) hi = mid;
          else lo = mid;
        }
        if (state.stageIndex + 1 < stages.length) {
          const index = state.stageIndex + 1;
          const following = stages[index];
          state = { ...state, atMs: hi, stageAt: hi, stageIndex: index, stageId: following.id,
            progress: 0, position: 100, speed: sample(following.curve, 0).speed };
          record("stageChanged");
          return update(atMs, auto);
        }
        state = { ...state, atMs: hi, progress: 100, position: state.stageIndex ? 0 : 100,
          speed: sample(stage.curve, (hi - state.stageAt) / 1000).speed };
        settle("endpoint", "high");
      } else {
        const progress = Math.min(100, next.progress);
        state = { ...state, atMs, progress, position: state.stageIndex ? 100 - progress : progress, speed: next.speed };
      }
      return state;
    }
    function input(type, atMs) {
      if (type === "cancel" && state.held) {
        update(atMs, false);
        record("cancel");
        settle("cancelled", null);
        return state;
      }
      const wasHeld = state.held;
      update(atMs);
      if (type === "press" && !state.held && !state.result) {
        state = { ...state, atMs, pressAt: atMs, stageAt: atMs, held: true, speed: sample(currentStage().curve, 0).speed };
        record("press");
      } else if (type === "release" && wasHeld) {
        if (!state.held) {
          events.push({ ...state, type: "release", atMs });
          return state;
        }
        record("release");
        const stage = currentStage();
        settle("released", state.progress < stage.low ? "low" : state.progress < stage.high ? "pass" : "high");
      }
      return state;
    }
    reset(startedAt);
    return { reset, update, input, data: () => ({ sampleId, config: clone(snapshot), events: clone(events), state: clone(state) }) };
  }

  return { fresh, normalizeCurve, sample, toCustom, presetOf, stageOf, reverseStage, viewOf, createRun };
});
