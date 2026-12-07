/**
 * Tiny audio layer: cross-faded BGM + synthesized UI SFX (no asset needed).
 * All levels are multiplied by the master volume.
 */
(function (root) {
  "use strict";

  class AudioBus {
    constructor() {
      this.settings = null;
      this.slots = [new Audio(), new Audio()];
      this.slots.forEach((a) => {
        a.loop = true;
        a.preload = "auto";
      });
      this.active = 0;
      this.current = null;
      this.fadeToken = 0;
      this.pending = false;
    }

    apply(settings) {
      this.settings = settings;
      const target = (settings.master || 0) * (settings.bgm || 0) * (this.gain ?? 1);
      if (!this.fading) this.slots[this.active].volume = target;
      this.target = target;
    }

    play(src, opts) {
      if (!src) return;
      opts = opts || {};
      if (this.current === src && (this.pending || !this.slots[this.active].paused)) return;
      this.current = src;
      this.pending = true;
      this.gain = opts.volume ?? 1;
      this.fadeDuration = opts.fade ?? 900;
      this._crossFade(src, this.fadeDuration);
    }

    async _crossFade(src, ms) {
      ms = Math.max(1, ms);
      const token = ++this.fadeToken;
      const from = this.slots[this.active];
      const toIndex = 1 - this.active;
      const to = this.slots[toIndex];
      this.fading = true;

      to.pause();
      to.src = src;
      to.currentTime = 0;
      to.volume = 0;
      try {
        await to.play();
        if (token !== this.fadeToken) return;
        this.pending = false;
      } catch (_) {
        if (token !== this.fadeToken) return;
        this.pending = true;
        this.fading = false;
        return;
      }
      if (token !== this.fadeToken) return;

      this.active = toIndex;
      const start = performance.now();
      const fromVol = from.volume;

      const step = (now) => {
        if (token !== this.fadeToken) return;
        const k = Math.min(1, (now - start) / ms);
        const ease = k * k * (3 - 2 * k);
        const target = this.settings ? this.settings.master * this.settings.bgm : 0.4;
        to.volume = target * ease * (this.gain ?? 1);
        from.volume = fromVol * (1 - ease);
        if (k < 1) {
          requestAnimationFrame(step);
        } else {
          from.pause();
          from.removeAttribute("src");
          this.fading = false;
        }
      };
      requestAnimationFrame(step);
    }

    stop(ms) {
      const token = ++this.fadeToken;
      const audio = this.slots[this.active];
      const startVol = audio.volume;
      const start = performance.now();
      this.current = null;
      this.pending = false;
      const inactive = this.slots[1 - this.active];
      inactive.pause();
      inactive.removeAttribute("src");
      const step = (now) => {
        if (token !== this.fadeToken) return;
        const k = Math.min(1, (now - start) / Math.max(1, ms ?? 600));
        audio.volume = startVol * (1 - k);
        if (k < 1) requestAnimationFrame(step);
        else {
          audio.pause();
          audio.removeAttribute("src");
        }
      };
      requestAnimationFrame(step);
    }

    retry() {
      if (this.pending && this.current) {
        this._crossFade(this.current, this.fadeDuration ?? 900);
      }
    }
  }

  class Sfx {
    constructor() {
      this.ctx = null;
      this.settings = null;
    }

    apply(settings) {
      this.settings = settings;
    }

    unlock() {
      if (!this.ctx) {
        const Ctx = root.AudioContext || root.webkitAudioContext;
        if (!Ctx) return;
        this.ctx = new Ctx();
      }
      if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    }

    get gain() {
      const s = this.settings || { master: 0.8, sfx: 0.7 };
      return (s.master || 0) * (s.sfx || 0) * 0.09;
    }

    tone(freq, duration, type, delay, endFreq) {
      if (!this.ctx) return;
      const ctx = this.ctx;
      const t0 = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + duration);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(this.gain, t0 + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.03);
    }

    click() { this.tone(660, 0.05, "triangle"); }
    back() { this.tone(330, 0.08, "sine"); }
    hover() { this.tone(880, 0.025, "sine"); }
    confirm() {
      this.tone(523.25, 0.12, "sine");
      this.tone(783.99, 0.18, "sine", 0.07);
    }
    choose() {
      this.tone(392, 0.16, "triangle");
      this.tone(587.33, 0.22, "sine", 0.08);
    }
    tick() { this.tone(440, 0.04, "square"); }
  }

  root.FMV = root.FMV || {};
  root.FMV.AudioBus = AudioBus;
  root.FMV.Sfx = Sfx;
})(typeof globalThis !== "undefined" ? globalThis : this);
