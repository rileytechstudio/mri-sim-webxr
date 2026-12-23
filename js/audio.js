// Hybrid MRI Audio Engine:
// - Real staged CC0 / Sonniss audio buffers for calming ambient chimes & UI clicks
// - Procedural MRI pulse sequences (knocking, woodpecker, fast gradient beeps)
// - Real-time Ear Protection low-pass filter + volume control

export class MRIAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.headphoneFilter = null;
    this.currentMode = 'off';
    this.volume = 0.5;
    this.headphonesOn = false;
    this._loopTimer = null;
    this._idleNodes = [];
    this._stepIndex = 0;

    this._buffers = {};
    this._ambientSource = null;
    this._ambientGain = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.headphoneFilter = this.ctx.createBiquadFilter();
      this.headphoneFilter.type = 'lowpass';
      this.headphoneFilter.frequency.value = this.headphonesOn ? 520 : 18000;
      this.headphoneFilter.Q.value = 0.7;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this._effectiveGain();

      this.headphoneFilter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this._preloadBuffers();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  async _preloadBuffers() {
    const files = {
      chimes: './assets/audio/Bluezone_BC0273_eternity_synth_chimes_texture_001.wav',
      click: './assets/audio/click_001.ogg'
    };
    for (const [key, url] of Object.entries(files)) {
      try {
        const res = await fetch(url);
        if (!res.ok) continue;
        const arr = await res.arrayBuffer();
        this._buffers[key] = await this.ctx.decodeAudioData(arr);
      } catch (_) {}
    }
  }

  _effectiveGain() {
    const base = Math.max(0, Math.min(1, this.volume)) * 0.55;
    return this.headphonesOn ? base * 0.42 : base;
  }

  setVolume(pct) {
    this.volume = Math.max(0, Math.min(1, pct / 100));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this._effectiveGain(), this.ctx.currentTime, 0.05);
    }
  }

  setHeadphones(on) {
    this.headphonesOn = Boolean(on);
    if (this.ctx && this.headphoneFilter && this.masterGain) {
      const now = this.ctx.currentTime;
      this.headphoneFilter.frequency.setTargetAtTime(this.headphonesOn ? 520 : 18000, now, 0.08);
      this.masterGain.gain.setTargetAtTime(this._effectiveGain(), now, 0.08);
    }
  }

  startAmbientChimes() {
    this.ensureContext();
    if (this._ambientSource || !this._buffers.chimes) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this._buffers.chimes;
    src.loop = true;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.16;

    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
    this._ambientSource = src;
    this._ambientGain = gain;
  }

  stopAmbientChimes() {
    if (this._ambientSource) {
      try {
        this._ambientSource.stop();
        this._ambientSource.disconnect();
      } catch (_) {}
      this._ambientSource = null;
      this._ambientGain = null;
    }
  }

  playClick() {
    this.ensureContext();
    if (!this._buffers.click) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this._buffers.click;
    const gain = this.ctx.createGain();
    gain.gain.value = 0.3;
    src.connect(gain);
    gain.connect(this.ctx.destination);
    src.start();
  }

  setMode(mode) {
    this.ensureContext();
    if (this.currentMode === mode) return;
    this.stopScanSounds();
    this.currentMode = mode;

    if (mode === 'off') return;

    this._startIdleHum();

    if (mode === 'knock') {
      this._schedulePattern(380, () => this._playKnock(150, 0.14));
    } else if (mode === 'woodpecker') {
      this._stepIndex = 0;
      this._schedulePattern(145, () => {
        const idx = this._stepIndex % 6;
        this._stepIndex++;
        if (idx < 4) {
          this._playKnock(210 + idx * 18, 0.09);
        }
      });
    } else if (mode === 'fast') {
      this._stepIndex = 0;
      this._schedulePattern(120, () => {
        const idx = this._stepIndex % 8;
        this._stepIndex++;
        const freqs = [520, 660, 520, 780, 520, 660, 880, 440];
        this._playGradientBeep(freqs[idx], 0.075);
      });
    }
  }

  stopScanSounds() {
    if (this._loopTimer) {
      clearInterval(this._loopTimer);
      this._loopTimer = null;
    }
    for (const node of this._idleNodes) {
      try {
        node.stop?.();
        node.disconnect?.();
      } catch (_) {}
    }
    this._idleNodes = [];
    this.currentMode = 'off';
  }

  _startIdleHum() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = 62;

    const humGain = this.ctx.createGain();
    humGain.gain.setValueAtTime(0.001, now);
    humGain.gain.exponentialRampToValueAtTime(0.14, now + 0.3);

    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 1.1;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 0.04;
    lfo.connect(lfoGain);
    lfoGain.connect(humGain.gain);

    osc.connect(humGain);
    humGain.connect(this.headphoneFilter);

    osc.start(now);
    lfo.start(now);
    this._idleNodes.push(osc, lfo, humGain, lfoGain);
  }

  _schedulePattern(intervalMs, fn) {
    fn();
    this._loopTimer = setInterval(fn, intervalMs);
  }

  _playKnock(freq, duration) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq * 1.4, now);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.65, now + duration);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.5, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(this.headphoneFilter);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  _playGradientBeep(freq, duration) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, now);

    const toneFilter = this.ctx.createBiquadFilter();
    toneFilter.type = 'lowpass';
    toneFilter.frequency.value = 1400;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(toneFilter);
    toneFilter.connect(gain);
    gain.connect(this.headphoneFilter);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playSqueezeAlert() {
    this.ensureContext();
    const now = this.ctx.currentTime;
    [440, 554.37].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.2, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.24);
    });
  }

  playSuccessChime() {
    this.ensureContext();
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      gain.gain.setValueAtTime(0.22, now + i * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.35);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.38);
    });
  }
}
