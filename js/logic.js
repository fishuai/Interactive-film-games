/**
 * Pure story-graph logic. No DOM, no video: safe to unit-test in Node.
 * Exposed as window.FMVLogic in the browser and module.exports in Node.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.FMVLogic = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const SETTINGS_DEFAULTS = {
    master: 0.8,
    bgm: 0.55,
    sfx: 0.7,
    voice: 1.0,
    textSpeed: 45, // characters per second; 0 = instant
    autoDelay: 1600, // ms to wait after a line is fully shown
    skipUnread: false,
    subtitleScale: 1.0,
    reduceMotion: false,
    thumbHand: "right",
  };

  const SLOT_IDS = ["auto", 1, 2, 3, 4, 5, 6];

  function clone(value) {
    if (value == null) return value;
    if (typeof structuredClone === "function") {
      try {
        return structuredClone(value);
      } catch (_) {
        /* fall through */
      }
    }
    return JSON.parse(JSON.stringify(value));
  }

  function compare(actual, expected) {
    if (expected == null) return actual == null;
    if (Array.isArray(expected)) return expected.indexOf(actual) !== -1;
    if (typeof expected !== "object") return actual === expected;

    const ops = expected;
    let ok = true;
    const num = actual == null ? 0 : Number(actual);
    if ("eq" in ops) ok = ok && actual === ops.eq;
    if ("ne" in ops) ok = ok && actual !== ops.ne;
    if ("gte" in ops) ok = ok && num >= ops.gte;
    if ("lte" in ops) ok = ok && num <= ops.lte;
    if ("gt" in ops) ok = ok && num > ops.gt;
    if ("lt" in ops) ok = ok && num < ops.lt;
    if ("in" in ops) ok = ok && ops.in.indexOf(actual) !== -1;
    if ("nin" in ops) ok = ok && ops.nin.indexOf(actual) === -1;
    if ("contains" in ops) ok = ok && String(actual == null ? "" : actual).indexOf(String(ops.contains)) !== -1;
    return ok;
  }

  /**
   * Condition grammar:
   *   true | undefined            -> always
   *   { trust: { gte: 2 } }       -> flag comparison
   *   { route: "lighthouse" }     -> equality
   *   { all: [...] } / { any: [...] } / { not: cond }
   *   { flags: { ... } }          -> unwrap
   */
  function evalCond(cond, flags) {
    if (cond == null || cond === true) return true;
    if (cond === false) return false;
    if (Array.isArray(cond)) return cond.every(function (c) { return evalCond(c, flags); });
    if (typeof cond !== "object") return Boolean(cond);
    if (Array.isArray(cond.all)) return cond.all.every(function (c) { return evalCond(c, flags); });
    if (Array.isArray(cond.any)) return cond.any.some(function (c) { return evalCond(c, flags); });
    if (Object.prototype.hasOwnProperty.call(cond, "not")) return !evalCond(cond.not, flags);
    if (cond.flags && typeof cond.flags === "object") return evalCond(cond.flags, flags);

    const state = flags || {};
    return Object.keys(cond).every(function (key) {
      return compare(state[key], cond[key]);
    });
  }

  /** Apply an option's add/set effects, returning a new flags object. */
  function applyEffects(flags, effects) {
    const next = Object.assign({}, flags || {});
    if (!effects) return next;
    if (effects.add) {
      Object.keys(effects.add).forEach(function (key) {
        const delta = Number(effects.add[key]) || 0;
        next[key] = (Number(next[key]) || 0) + delta;
      });
    }
    if (effects.set) {
      Object.keys(effects.set).forEach(function (key) {
        next[key] = effects.set[key];
      });
    }
    return next;
  }

  function resolveNext(next, flags) {
    if (!next) return null;
    if (typeof next === "string") return next;
    if (Array.isArray(next)) {
      for (let i = 0; i < next.length; i++) {
        const entry = next[i];
        if (!entry) continue;
        if (entry.to && evalCond(entry.if, flags)) return entry.to;
      }
      return null;
    }
    if (typeof next === "object" && next.to) {
      return evalCond(next.if, flags) ? next.to : null;
    }
    return null;
  }

  function sortedLines(node) {
    return (node.lines || []).slice().sort(function (a, b) { return (a.t || 0) - (b.t || 0); });
  }

  /** Index of the last line whose timestamp has passed. -1 before the first. */
  function lineIndexAt(lines, time) {
    let found = -1;
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i].t || 0) <= time + 0.001) found = i;
      else break;
    }
    return found;
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds || 0));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const mm = String(m).padStart(2, "0");
    const ss = String(s).padStart(2, "0");
    return h > 0 ? h + ":" + mm + ":" + ss : mm + ":" + ss;
  }

  function formatDate(ts) {
    if (!ts) return "—";
    const d = new Date(ts);
    const pad = function (n) { return String(n).padStart(2, "0"); };
    return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " +
      pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function allNextTargets(node) {

    if (node.type === "qte") return [node.successNext, node.failureNext, node.qte?.timeoutNext, node.qte?.paint?.timeoutNext, node.qte?.paint?.idleNext, node.qte?.charge?.overNext, ...(node.qte?.sources || []).map((source) => source.next)].filter(Boolean);
    const out = (node.interactions || []).map((item) => item.id);
    if (!node) return out;
    if (typeof node.next === "string") out.push(node.next);
    else if (Array.isArray(node.next)) {
      node.next.forEach(function (n) { if (n && n.to) out.push(n.to); });
    } else if (node.next && node.next.to) out.push(node.next.to);
    (node.options || []).forEach(function (o) { if (o && o.next) out.push(o.next); });
    if (node.timeoutNext) out.push(node.timeoutNext);
    return out;
  }

  /**
   * Static checks for authoring mistakes. `opts.fileExists(path) -> bool`
   * is optional and lets the CLI verify that media files really exist.
   */
  function validateStory(story, opts) {
    opts = opts || {};
    const errors = [];
    const warnings = [];
    const nodes = (story && story.nodes) || {};
    const endings = (story && story.endings) || [];
    const chapters = (story && story.chapters) || [];

    function err(msg) { errors.push(msg); }
    function warn(msg) { warnings.push(msg); }

    if (!story) return { errors: ["story is empty"], warnings: [], reachable: [], unreachable: [] };
    if (!story.id) err("story.id is required");
    if (!story.title) err("story.title is required");
    if (!story.start) err("story.start is required");
    if (story.start && !nodes[story.start]) err("story.start points to missing node: " + story.start);

    const endingIds = Object.create(null);
    endings.forEach(function (e, i) {
      if (!e.id) err("endings[" + i + "].id is required");
      else if (endingIds[e.id]) err("duplicate ending id: " + e.id);
      else endingIds[e.id] = e;
      if (!e.title) warn("ending " + (e.id || i) + " has no title");
    });

    const chapterIds = Object.create(null);
    chapters.forEach(function (c, i) {
      if (!c.id) err("chapters[" + i + "].id is required");
      else if (chapterIds[c.id]) err("duplicate chapter id: " + c.id);
      else chapterIds[c.id] = c;
      if (c.node && !nodes[c.node]) err("chapter " + c.id + " points to missing node: " + c.node);
    });

    const referencedEndings = Object.create(null);
    const types = { scene: 1, choice: 1, branch: 1, ending: 1, qte: 1, branch_end: 1 };

    Object.keys(nodes).forEach(function (id) {
      const node = nodes[id];
      const where = "node " + id;
      if (!types[node.type]) {
        err(where + " has unknown type: " + node.type);
        return;
      }

      if (node.video) {
        if (opts.fileExists && !opts.fileExists(node.video)) err(where + " video missing: " + node.video);
        if (opts.posterExists && node.poster && !opts.posterExists(node.poster)) {
          warn(where + " poster missing: " + node.poster);
        }
        if (typeof node.duration !== "number") {
          warn(where + " has no duration; fallback 8s will be used");
        }
      }

      if (node.type === "branch") {
        if (!node.next) err(where + " is a branch without next");
      }

      if (node.type === "ending" && !node.ending) err(where + " is an ending without ending id");

      if (node.ending) {
        if (!endingIds[node.ending]) err(where + " references unknown ending: " + node.ending);
        else referencedEndings[node.ending] = true;
      }

      if (node.chapter && !chapterIds[node.chapter]) {
        warn(where + " has unknown chapter: " + node.chapter);
      }

      const duration = Number(node.duration) || 8;
      const start = Number(node.start) || 0;
      const lines = node.lines || [];
      let lastT = -1;
      lines.forEach(function (line, i) {
        if (typeof line.text !== "string" || !line.text.trim()) {
          err(where + " line[" + i + "] has no text");
        }
        const t = Number(line.t) || 0;
        if (t < 0) err(where + " line[" + i + "] has negative t");
        if (t < lastT) warn(where + " line[" + i + "] is out of time order");
        lastT = t;
        if (t > duration - start - 0.2) {
          warn(where + " line[" + i + "] at " + t + "s is past the clip end (" + (duration - start) + "s)");
        }
        if (line.voice && opts.fileExists && !opts.fileExists(line.voice)) {
          warn(where + " line[" + i + "] voice missing: " + line.voice);
        }
      });

      if (node.type === "choice") {
        if (!Array.isArray(node.options) || node.options.length === 0) {
          err(where + " is a choice without options");
        } else {
          node.options.forEach(function (option, i) {
            if (!option.text) err(where + " option[" + i + "] has no text");
            if (!option.next) err(where + " option[" + i + "] has no next");
            if (option.next && !nodes[option.next]) {
              err(where + " option[" + i + "] points to missing node: " + option.next);
            }
          });
        }
        if (typeof node.choiceAt === "number" && node.choiceAt > duration) {
          warn(where + " choiceAt is after the clip duration");
        }
        if (node.timeout && !node.timeoutNext && !(node.options || []).length) {
          warn(where + " has a timeout but no fallback");
        }
      }

      allNextTargets(node).forEach(function (target) {
        if (target && !nodes[target]) err(where + " points to missing node: " + target);
      });

      if (node.type === "qte") {
        const sources = node.qte?.gesture === "drag" ? node.qte.sources : null;
        const attached = Object.values(nodes).some((scene) => scene.interactions?.some((item) => item.id === id));
        if (!attached && (!node.failureNext || (sources?.length ? sources.some((source) => !source.next) : !node.successNext))) {
          err(where + " requires interaction branch targets");
        }
      }
      if (!node.video && ["scene", "ending"].includes(node.type)) {
        warn(where + " has no video (text-only node)");
      }
    });

    endings.forEach(function (e) {
      if (!referencedEndings[e.id]) warn("ending " + e.id + " is never used by a node");
    });

    // Graph reachability, ignoring conditions (optimistic).
    const reachable = [];
    const seen = Object.create(null);
    const queue = story.start ? [story.start] : [];
    while (queue.length) {
      const id = queue.shift();
      if (!id || seen[id] || !nodes[id]) continue;
      seen[id] = true;
      reachable.push(id);
      allNextTargets(nodes[id]).forEach(function (next) { if (next) queue.push(next); });
    }
    const unreachable = Object.keys(nodes).filter(function (id) { return !seen[id]; });
    if (unreachable.length) warn("unreachable nodes: " + unreachable.join(", "));

    return { errors: errors, warnings: warnings, reachable: reachable, unreachable: unreachable };
  }

  return {
    SETTINGS_DEFAULTS: SETTINGS_DEFAULTS,
    SLOT_IDS: SLOT_IDS,
    clone: clone,
    compare: compare,
    evalCond: evalCond,
    applyEffects: applyEffects,
    allNextTargets: allNextTargets,
    resolveNext: resolveNext,
    sortedLines: sortedLines,
    lineIndexAt: lineIndexAt,
    formatTime: formatTime,
    formatDate: formatDate,
    validateStory: validateStory,
  };
});
