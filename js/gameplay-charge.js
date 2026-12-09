(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.FMVGameplayCharge = factory();
})(globalThis, function () {
  "use strict";

  const clone = (value) => JSON.parse(JSON.stringify(value));
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const number = (value, fallback, min, max) => Number.isFinite(Number(value ?? fallback))
    ? clamp(Number(value ?? fallback), min, max) : fallback;

  const functions = {
    linear: x => x,
    power: (x, p) => x ** p,
    sine: x => (1 - Math.cos(Math.PI * x)) / 2,
    exponential: (x, p) => Math.expm1(p * x) / Math.expm1(p),
    bezier: (x, p, q) => 3 * (1 - x) ** 2 * x * p + 3 * (1 - x) * x ** 2 * q + x ** 3,
  };
  function functionCurve(curve) {
    const shape = functions[curve.shape];
    const duration = curve.duration;
    const value = x => curve.initial + curve.growth * shape(clamp(x, 0, 1), curve.amount, curve.control);
    return { mode: "custom", keys: Array.from({ length: 33 }, (_, i) => {
      const x = i / 32;
      const left = Math.max(0, x - .00001), right = Math.min(1, x + .00001);
      const slope = (value(right) - value(left)) / ((right - left) * duration);
      return { t: x * duration, v: value(x), inSlope: slope, outSlope: slope };
    }) };
  }
  const compiled = new WeakMap();
  function normalizeCurve(curve = {}) {
    if (curve.mode === "function") return { mode: "function", shape: Object.hasOwn(functions, curve.shape) ? curve.shape : "linear",
      initial: number(curve.initial, 25, 0, 300), growth: number(curve.growth, 50, 0, 600),
      duration: number(curve.duration, 2, .25, 30),
      amount: number(curve.amount, 1.5, curve.shape === "bezier" ? 0 : 1, curve.shape === "bezier" ? 1 : 8),
      control: number(curve.control, .8, 0, 1) };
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
    if (curve.mode === "local") {
      const base = sample(curve.base, t);
      const u = clamp((t - curve.start) / curve.width, 0, 1);
      return { speed: base.speed + curve.amount * 16 * u ** 2 * (1 - u) ** 2,
        progress: base.progress + curve.amount * 16 * curve.width * (u ** 3 / 3 - u ** 4 / 2 + u ** 5 / 5) };
    }
    if (curve.mode === "function") {
      if (!compiled.has(curve)) compiled.set(curve, functionCurve(normalizeCurve(curve)));
      return sample(compiled.get(curve), t);
    }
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
    if (curve.mode === "function") return functionCurve(normalizeCurve(curve));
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

  function presetOf(config, itemIndex = 0) {
    return config.presets[config.challenge.items[itemIndex].presetId];
  }

  function stageOf(config, index = 0, itemIndex = 0) {
    return presetOf(config, itemIndex).stages[index];
  }

  function reverseStage() {
    return { id: "reverse", direction: "down", curve: normalizeCurve({ initial: 45, acceleration: 40 }), low: 35, high: 72 };
  }

  const bandDefaults = () => ({ enabled: false, start: 30, end: 55, step: 8, retreat: 5,
    grace: .5, graceSpeed: 30, after: "curve", afterSpeed: 40 });

  function copyBand(source, target) {
    const band = source.bands?.[0];
    if (!band || source === target) return false;
    target.bands = [clone(band), ...(target.bands || []).slice(1)];
    return true;
  }

  function bandOf(stage) {
    const bands = (stage.bands || []).filter(band => band.enabled);
    if (!bands.length) return null;
    const band = bands[0];
    if (bands.length > 1 || ![band.start, band.end, band.step, band.retreat, band.grace, band.graceSpeed, band.afterSpeed].every(Number.isFinite)
      || band.start < 0 || band.end > 100 || band.start >= band.end || band.step <= 0
      || Math.min(band.retreat, band.grace, band.graceSpeed, band.afterSpeed) < 0 || !["curve", "fixed"].includes(band.after)) {
      throw new RangeError("每阶段支持一段有效减速带：入口须小于出口，点按推进量须大于零。");
    }
    return band;
  }

  function viewOf(config, stageIndex = 0, itemIndex = 0) {
    const { meterId } = config.challenge.items[itemIndex];
    const { buttonId } = config.challenge.items[0];
    const { x, y, width, height, ...appearance } = config.objects[meterId];
    const button = config.objects[buttonId];
    const { low, high } = stageOf(config, stageIndex, itemIndex) || stageOf(config, 0, itemIndex);
    return { ...appearance, low, high, feedbackCuts: stageOf(config, stageIndex, itemIndex)?.feedbackCuts, band: (stageOf(config, stageIndex, itemIndex)?.bands || []).find(band => band.enabled), reverse: stageIndex === 1, meterX: x, meterY: config.challenge.multiEnabled ? 28 + itemIndex * 24 / Math.max(2, config.challenge.items.length - 1) : y, meterWidth: width, meterHeight: height,
      buttonX: button.x, buttonY: button.y, buttonSize: button.size, buttonColor: button.color };
  }

  function sampleSegment({ curve, elapsed }, seconds) {
    const value = sample(curve, elapsed + seconds);
    return { speed: value.speed, progress: value.progress - sample(curve, elapsed).progress };
  }

  function endOfSegment(segment) {
    let hi = 1;
    while (hi < 1e6 && sampleSegment(segment, hi).progress < 100) hi *= 2;
    if (sampleSegment(segment, hi).progress < 100) return segment;
    let lo = 0;
    for (let i = 0; i < 48; i++) {
      const mid = (hi + lo) / 2;
      if (sampleSegment(segment, mid).progress < 100) lo = mid;
      else hi = mid;
    }
    return { curve: segment.curve, elapsed: segment.elapsed + hi };
  }

  function previewSegment(config, itemIndex, stageIndex) {
    let previous;
    for (let item = 0; item <= itemIndex; item++) {
      const preset = presetOf(config, item);
      const stages = item === itemIndex ? stageIndex + 1 : (preset.reverseEnabled ? 2 : 1);
      for (let index = 0; index < stages; index++) {
        const stage = preset.stages[index] || reverseStage();
        const segment = (stage.continueCurve && previous) || { curve: normalizeCurve(stage.curve), elapsed: 0 };
        if (item === itemIndex && index === stageIndex) return segment;
        previous = endOfSegment(segment);
      }
    }
  }

  function scoreLanding(stage, progress, grade) {
    const rule = stage.scoring || {};
    const center = (stage.low + stage.high) / 2;
    const side = progress < center ? stage.low - center : stage.high - center;
    const deviation = progress - center;
    const normalized = deviation / (deviation < 0 ? center : 100 - center);
    const edge = number(rule.edge, 75, 0, 100);
    const far = number(rule.far, 10, 0, edge);
    const exponent = number(rule.exponent, 1, .1, 8);
    const inside = Math.abs(deviation) <= Math.abs(side);
    const distance = inside ? Math.abs(deviation / side) :
      (Math.abs(deviation) - Math.abs(side)) / ((deviation < 0 ? center : 100 - center) - Math.abs(side));
    const score = (inside ? 100 : edge) - (inside ? 100 - edge : edge - far) * clamp(distance, 0, 1) ** exponent;
    return { progress, deviation, normalized, score: Math.round(score * 100) / 100, grade,
      version: 1, rule: { edge, far, exponent } };
  }

  function targetTimes(curve, stage, elapsed = 0) {
    const progressAt = time => sampleSegment({ curve, elapsed }, time).progress;
    function hit(target) {
      let low = 0, high = 1;
      while (high < 256 && progressAt(high) < target) high *= 2;
      if (progressAt(high) < target) return null;
      for (let i = 0; i < 38; i++) {
        const mid = (low + high) / 2;
        if (progressAt(mid) < target) low = mid;
        else high = mid;
      }
      return high;
    }
    const entry = hit(stage.low), center = hit((stage.low + stage.high) / 2), exit = hit(stage.high);
    return { entry, center, exit, window: entry != null && exit != null ? exit - entry : null };
  }

  function setSimpleDifficulty(policy, key, value) {
    const fraction = clamp(Number(value), 0, 100) / 100;
    if (key === "limit") policy.limit = 2 * fraction;
    else {
      const strength = 1 - (1 - fraction) ** 3;
      policy[key] = 6 * strength;
      policy[key + "Step"] = .9 * strength;
    }
  }

  function simpleDifficultyValue(policy, key) {
    const strength = (policy[key] ?? 1.5) / 6;
    const value = (key === "limit" ? (policy.limit ?? 2) / 2 : 1 - Math.cbrt(1 - strength)) * 100;
    const rounded = Math.round(value);
    if (Math.abs(rounded - value) > 1e-7 || rounded < 0 || rounded > 100) return null;
    if (key !== "limit" && Math.abs((policy[key + "Step"] ?? policy.step ?? .1) - .9 * strength) > 1e-7) return null;
    return rounded;
  }

  function createDifficulty() {
    const histories = new Map();
    function adapt(stage, key) {
      const base = stage.curve;
      const policy = stage.difficulty;
      if (!policy?.enabled) return { curve: base };
      const baseline = targetTimes(base, stage);
      const state = histories.get(key);
      const report = { base, baseline, actual: baseline, offset: state?.offset || 0, average: state?.average ?? null };
      if (stage.continueCurve || bandOf(stage)) return { curve: base, ...report, reason: "承接速度或减速带阶段保持基础配置" };
      if (!report.offset || baseline.window == null) return { curve: base, ...report,
        reason: baseline.window == null ? "目标区不可达" : "等待有效成绩或分数在目标范围内" };
      const offset = report.offset;
      let curve = { ...base };
      const adjustments = policy.adjustments || {};
      for (const [kind, field] of [["initial", "initial"], ["growth", base.mode === "parameters" ? "acceleration" : "growth"], ["duration", "duration"]]) {
        const option = adjustments[kind];
        if (option?.enabled && base.mode !== "custom" && (kind !== "duration" || base.mode === "function")) {
          const ceiling = kind === "duration" ? 30 : kind === "growth" && base.mode === "function" ? 600 : 300;
          const floor = kind === "duration" ? .25 : 0;
          const minimum = number(option.lower, floor, floor, base[field]);
          const maximum = number(option.upper, ceiling, base[field], ceiling);
          curve[field] = clamp(base[field] + (kind === "duration" ? -offset : offset) * number(option.max, kind === "duration" ? 1 : 25, 0, ceiling), minimum, maximum);
        }
      }
      const local = adjustments.local;
      if (local?.enabled) {
        const start = Math.max(0, baseline.entry - baseline.window);
        const width = baseline.exit + baseline.window - start;
        const amount = clamp(offset * number(local.max, 25, 0, 300),
          number(local.lower, -300, -300, 0), number(local.upper, 300, 0, 300));
        if (amount < 0 && Array.from({ length: 129 }, (_, index) => {
          const u = index / 128;
          return sample(curve, start + width * u).speed + amount * 16 * u ** 2 * (1 - u) ** 2;
        }).some(speed => speed < 0)) return { curve: base, ...report, reason: "拒绝：局部速度可能为负" };
        // A conservative bound protects intervals between sampled points.
        if (amount < 0 && (curve.mode === "custom" || sample(curve, start).speed + amount < 0))
          return { curve: base, ...report, reason: "拒绝：无法保证局部速度非负" };
        curve = { mode: "local", base: curve, start, width, amount };
      }
      const actual = targetTimes(curve, stage);
      if (actual.window == null || (baseline.window - actual.window) * offset <= 1e-8)
        return { curve: base, ...report, proposed: actual, reason: "拒绝：目标区时长未按预期变化" };
      return { curve, ...report, actual, reason: offset > 0 ? "缩短目标区操作时间" : "延长目标区操作时间" };
    }
    function record(stage, key, landing, adjustment) {
      const policy = stage.difficulty;
      if (!policy?.enabled || !landing) return;
      const state = histories.get(key) || { count: 0, average: landing.score, offset: 0, records: [] };
      state.count++;
      state.average += (landing.score - state.average) * number(policy.weight, .25, .01, 1);
      const low = number(policy.low, 65, 0, 100), high = number(policy.high, 85, low, 100);
      const window = adjustment?.playedWindow ?? adjustment?.actual?.window ?? null;
      let planned = 0, coefficient = 1;
      const priorOffset = state.offset;
      if (state.count >= number(policy.minimum, 1, 1, 100)) {
        const error = state.average > high ? (state.average - high) / Math.max(1, 100 - high) :
          state.average < low ? (state.average - low) / Math.max(1, low) : 0;
        const magnitude = Math.abs(error);
        const midpoint = number(policy.midpoint, .5, 0, 1);
        const response = policy.response === "smooth" ? magnitude ** 2 * (3 - 2 * magnitude) :
          policy.response === "custom" ? (magnitude <= .5 ? 2 * magnitude * midpoint :
            midpoint + 2 * (magnitude - .5) * (1 - midpoint)) : magnitude;
        const limit = number(policy.limit, 2, 0, 2);
        const step = number(error > 0 ? (policy.raiseStep ?? policy.step) : (policy.lowerStep ?? policy.step), .2, 0, 2);
        const gain = error > 0 ? number(policy.raise, 1.5, 0, 6) : number(policy.lower, 1.5, 0, 6);
        if (!adjustment?.reason?.startsWith("拒绝") || error * state.offset < 0)
          planned = Math.sign(error) * Math.min(step, response * gain);
        if (planned > 0 && window != null) {
          const x = clamp(window / number(policy.raiseReference, .5, .01, 60), 0, 1);
          const middle = number(policy.raiseTimeMidpoint, .5, 0, 1);
          coefficient = x <= .5 ? 2*x*middle : middle + 2*(x-.5)*(1-middle);
        }
        state.offset = clamp(state.offset + planned * coefficient, -limit, limit);
      }
      const correction = { window, planned, coefficient, applied:state.offset-priorOffset };
      state.records.push({ landing, adjustment, average: state.average, nextOffset: state.offset, correction });
      histories.set(key, state);
      return { average:state.average, correction };
    }
    return { adapt, record, reset(sampleId) {
      if (sampleId === undefined) histories.clear();
      else for (const key of histories.keys()) if (JSON.parse(key)[0] === sampleId) histories.delete(key);
    }, data: () => clone(Array.from(histories.entries())) };
  }

  function speedFormula(curve, t = 0) {
    if (curve.mode === "parameters") return curve.initial + " + " + curve.acceleration + " × t";
    if (curve.mode === "local") return speedFormula(curve.base,t) + " + " + (16*curve.amount).toPrecision(8) +
      " × w²(1−w)²；w = clamp((t − " + curve.start.toPrecision(8) + ") / " + curve.width.toPrecision(8) + ", 0, 1)";
    if (curve.mode === "function" && !compiled.has(curve)) compiled.set(curve, functionCurve(normalizeCurve(curve)));
    const { keys } = curve.mode === "function" ? compiled.get(curve) : curve;
    const index = keys.findIndex(key => key.t > t);
    if (index < 1) return String(keys.at(-1).v);
    const left = keys[index-1];
    const {dt,p} = segment(left,keys[index]);
    return p.map((v,i) => Number(v.toPrecision(8)) + [""," × u"," × u²"," × u³"][i]).join(" + ") +
      "；u = (t − " + left.t + ") / " + Number(dt.toPrecision(8));
  }

  function capacityOf(config, itemIndex = 0) {
    const capacity = Number(config.challenge.items[itemIndex].capacity ?? 100);
    if (!Number.isFinite(capacity) || capacity <= 0) throw new RangeError("蓄力条容量必须大于零。");
    return capacity;
  }

  function createRun(config, startedAt = 0, sampleId = null, difficulty = null, itemId = "") {
    const snapshot = clone(config);
    const preset = presetOf(snapshot);
    const capacity = capacityOf(snapshot);
    const stages = preset.reverseEnabled ? [preset.stages[0], preset.stages[1] || reverseStage()] : [preset.stages[0]];
    for (const stage of stages) stage.curve = normalizeCurve(stage.curve);
    const bands = stages.map(bandOf);
    const keys = stages.map(stage => JSON.stringify([sampleId, itemId, stage]));
    let adjustments = [];
    const effective = index => adjustments[index]?.curve || stages[index].curve;
    const currentStage = () => stages[state.stageIndex];
    const events = [];
    let state;
    let segment;
    function curveCursor() {
      return { curve: segment.curve, elapsed: segment.elapsed + (state.atMs - state.stageAt) / 1000 };
    }
    function record(type) { events.push({ type, ...state }); }
    function reset(atMs) {
      events.length = 0;
      adjustments = [];
      segment = { curve: stages[0].curve, elapsed: 0 };
      state = { atMs, startedAt: atMs, pressAt: null, stageAt: null, stageIndex: 0, stageId: stages[0].id,
        capacity, quantity: 0, storage: 0, held: false, mode: "normal", graceUntil: null, actualSpeed: 0, progress: 0, position: 0, speed: 0, result: null };
      record("reset");
      return state;
    }
    function settle(reason, grade) {
      state = { ...state, held: false, actualSpeed: 0, result: { reason, grade, stageId: state.stageId,
        progress: state.progress, position: state.position, capacity, quantity: state.quantity, storage: state.storage,
        landing: grade ? scoreLanding(currentStage(), state.progress, grade) : null,
        heldMs: state.atMs - state.pressAt } };
      record("result");
      if (difficulty && currentStage().difficulty?.enabled && state.result.landing) {
        const adjustment = { ...adjustments[state.stageIndex], playedWindow:targetTimes(segment.curve,currentStage(),segment.elapsed).window };
        const report = difficulty.record(currentStage(), keys[state.stageIndex], state.result.landing, adjustment);
        if (report) state = { ...state, ...report };
      }
    }
    const elapsedAt = time => (time - state.stageAt) / 1000;
    function advance(time, progress, actualSpeed) {
      state = { ...state, atMs: time, progress, quantity: capacity * (progress / 100), position: state.stageIndex ? 100 - progress : progress,
        speed: sampleSegment(segment, elapsedAt(time)).speed, actualSpeed };
    }
    function grade(reason) {
      const { low, high } = currentStage();
      settle(reason, state.progress < low ? "low" : state.progress <= high ? "pass" : "high");
    }
    function endpoint() {
      if (state.mode === "grace") {
        state = { ...state, mode: "after", graceUntil: null };
        record("graceEnded");
      }
      const following = stages[state.stageIndex + 1];
      const action = currentStage().endpointAction ?? "next";
      if (!following || action === "settle") { grade("endpoint"); return; }
      segment = following.continueCurve ? curveCursor() : { curve: effective(state.stageIndex + 1), elapsed: 0 };
      state = { ...state, stageAt: state.atMs, stageIndex: state.stageIndex + 1, stageId: following.id,
        mode: "normal", graceUntil: null };
      const speed = sampleSegment(segment, 0).speed;
      advance(state.atMs, 0, speed);
      record("stageChanged");
    }
    function update(atMs) {
      if (state.pressAt == null || state.result) return state;
      atMs = Math.max(atMs, state.atMs);
      while (!state.result) {
        const band = bands[state.stageIndex];
        const from = state.atMs;
        if (state.mode === "band") {
          const progress = Math.max(0, state.progress - band.retreat * (atMs - from) / 1000);
          const changed = progress !== state.progress;
          advance(atMs, progress, progress > 0 ? -band.retreat : 0);
          if (changed) record("bandRetreat");
          break;
        }
        const grace = state.mode === "grace";
        const end = grace ? Math.min(atMs, state.graceUntil) : atMs;
        const fixed = grace ? band.graceSpeed : state.mode === "after" && band.after === "fixed" ? band.afterSpeed : null;
        const delta = time => !state.held ? 0 : fixed == null
          ? sampleSegment(segment, elapsedAt(time)).progress - sampleSegment(segment, elapsedAt(from)).progress
          : fixed * (time - from) / 1000;
        const entering = state.mode === "normal" && band;
        const boundary = entering ? band.start : 100;
        if (state.progress + delta(end) >= boundary) {
          let lo = from, hi = end;
          if (state.progress < boundary) for (let i = 0; i < 40; i++) {
            const mid = (lo + hi) / 2;
            if (state.progress + delta(mid) >= boundary) hi = mid;
            else lo = mid;
          } else hi = from;
          advance(hi, boundary, fixed ?? sampleSegment(segment, elapsedAt(hi)).speed);
          if (entering) {
            state = { ...state, mode: "band", actualSpeed: boundary > 0 ? -band.retreat : 0 };
            record("bandEntered");
          } else endpoint();
          continue;
        }
        advance(end, state.progress + delta(end), state.held ? fixed ?? sampleSegment(segment, elapsedAt(end)).speed : 0);
        if (grace && end >= state.graceUntil) {
          state = { ...state, mode: "after", graceUntil: null,
            actualSpeed: state.held ? (band.after === "fixed" ? band.afterSpeed : state.speed) : 0 };
          record("graceEnded");
          if (!state.held) grade("graceExpired");
          continue;
        }
        break;
      }
      return state;
    }
    function input(type, atMs, previousCurve) {
      if (type === "cancel" && state.held && !state.result) {
        state = { ...state, atMs: Math.max(atMs, state.atMs) };
        record("cancel");
        settle("cancelled", null);
        return state;
      }
      const wasHeld = state.held;
      update(atMs);
      if (state.result) {
        if (type === "release" && wasHeld) events.push({ ...state, type: "release", atMs });
        return state;
      }
      if (type === "press" && !state.held) {
        if (state.pressAt == null) {
          adjustments = difficulty ? stages.map((stage, index) => difficulty.adapt(stage, keys[index])) : [];
          segment = stages[0].continueCurve && previousCurve ? previousCurve : { curve: effective(0), elapsed: 0 };
          state = { ...state, atMs, pressAt: atMs, stageAt: atMs };
        }
        state = { ...state, held: true };
        record("press");
        if (state.mode === "band") {
          const band = bands[state.stageIndex];
          advance(atMs, Math.min(100, state.progress + band.step), -band.retreat);
          record("bandTap");
          if (state.progress >= band.end) {
            record("bandExited");
            state = { ...state, mode: "grace", graceUntil: atMs + band.grace * 1000, actualSpeed: band.graceSpeed };
            record("graceStarted");
            if (state.progress >= 100) endpoint();
          }
        }
        update(atMs);
      } else if (type === "release" && state.held) {
        state = { ...state, held: false, actualSpeed: state.mode === "band" ? state.actualSpeed : 0 };
        record("release");
        if (state.mode !== "band" && state.mode !== "grace") grade("released");
      }
      return state;
    }
    reset(startedAt);
    return { reset, update, input, curveCursor, readout() {
      const cursor = state.pressAt == null ? { curve:currentStage().curve,elapsed:0 } : curveCursor();
      const report = adjustments[state.stageIndex];
      return { formula:speedFormula(cursor.curve,cursor.elapsed), elapsed:cursor.elapsed,
        enabled:Boolean(currentStage().difficulty?.enabled), reason:report?.reason,
        offset:report?.curve !== report?.base ? report?.offset : 0, window:report?.actual?.window };
    }, data: () => ({ sampleId, config: clone(snapshot), adjustments: clone(adjustments), events: clone(events), state: clone(state) }) };
  }

  function activeItems(config) {
    return config.challenge.multiEnabled ? config.challenge.items : config.challenge.items.slice(0, 1);
  }

  function enableMultiple(config) {
    const { items } = config.challenge;
    while (items.length < 3) {
      const index = items.length;
      const first = items[0];
      const id = "charge-" + (index + 1);
      const meterId = id + "-meter", presetId = id + "-preset";
      config.objects[meterId] = { ...clone(config.objects[first.meterId]), y: index === 1 ? 26 : 56 };
      config.presets[presetId] = clone(config.presets[first.presetId]);
      items.push({ id, meterId, presetId, buttonId: first.buttonId });
    }
  }

  function createChallenge(config, at = 0, sampleId = null, difficulty = null) {
    const captured = clone(config);
    const items = activeItems(captured);
    const runs = items.map((item) => createRun({ ...captured, challenge: { items: [item] } }, at, sampleId, difficulty, item.id));
    const states = runs.map((run) => run.data().state);
    const results = [];
    const inputs = [];
    let current = 0;
    let down = false;
    let result = null;
    function absorb(state) {
      states[current] = state;
      if (!state.result) return;
      results.push({ itemId: items[current].id, ...runs[current].data() });
      if (state.result.reason === "cancelled") {
        result = { reason: "cancelled", total: items.length, passes: results.filter((item) => item.state.result.grade === "pass").length };
      } else {
        current++;
        if (current === items.length) {
          const passes = results.filter((item) => item.state.result.grade === "pass").length;
          result = { reason: "complete", passed: passes === items.length, total: items.length, passes };
        }
      }
    }
    const snapshot = () => ({ current, running: !result && states[current]?.pressAt != null, held: down && !result && Boolean(states[current]?.held),
      items: states.map((state, index) => ({ ...state, status: state.result ? "done" : index === current && !result ? "current" : "waiting" })), result });
    return {
      update(time) {
        if (!result && states[current]?.pressAt != null) absorb(runs[current].update(time));
        return snapshot();
      },
      input(type, time) {
        if (type === "press" && !down && !result) {
          down = true;
          inputs.push({ type, atMs: time, itemId: items[current].id });
          absorb(runs[current].input("press", time, runs[current - 1]?.curveCursor()));
        } else if ((type === "release" || type === "cancel") && down) {
          down = false;
          const item = states[current]?.held ? items[current] : items[current - 1] || items[current];
          inputs.push({ type, atMs: time, itemId: item?.id });
          if (!result && states[current]?.held) absorb(runs[current].input(type, time));
        }
        return snapshot();
      },
      readout: () => runs[Math.min(current,runs.length-1)].readout(),
      data: () => clone({ sampleId, config: captured, state: snapshot(), results, inputs, records: runs.map((run, index) => ({
        itemId: items[index].id, ...run.data(),
      })) }),
    };
  }

  return { fresh, capacityOf, normalizeCurve, sample, toCustom, presetOf, stageOf, reverseStage, viewOf, createRun,
    activeItems, enableMultiple, createChallenge, previewSegment, sampleSegment, bandDefaults, bandOf, copyBand, scoreLanding, createDifficulty, targetTimes, speedFormula, setSimpleDifficulty, simpleDifficultyValue };
});
