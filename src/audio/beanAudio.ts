/**
 * Beanglass v2 Procedural Web Audio Tactile Foley Engine:
 * - Localized modal crystal-glass knocks whose pitch & damping respond to bean fullness at tap spot
 * - Warmth- & viscosity-modulated muffled throat bean plops + subtle viscous squelches
 * - Soft levitation-glass flip & shake acoustic cues
 * Completely silent until user enables Audio.
 */
export class BeanAudio {
  private ctx: AudioContext | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private enabled = false;
  private lastPlopTime = 0;

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (on) {
      this.ensureContext();
    }
  }

  private ensureContext(): AudioContext | null {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.noiseBuf = this.createNoiseBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.25);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  /** Soft warmth- & viscosity-modulated viscous throat plop + subtle squelch */
  playPlop(intensity = 0.6, effVisc = 0.55): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    if (now - this.lastPlopTime < 0.06) return;
    this.lastPlopTime = now;

    // 1. Muffled wet body plop
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    const baseFreq = (98 + (1.0 - effVisc) * 48) + Math.random() * 36;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.95, now + 0.052);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.80, now + 0.105);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420 + (1.0 - effVisc) * 280 + intensity * 220, now);
    filter.Q.value = 2.8;

    const vol = Math.min(0.085, 0.024 + intensity * 0.052);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.115);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.125);

    // 2. Subtle filtered viscous sauce squelch transient
    if (this.noiseBuf && effVisc > 0.35) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(680 + Math.random() * 280, now);
      bp.frequency.exponentialRampToValueAtTime(360, now + 0.045);
      bp.Q.value = 5.5;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.014 * intensity * effVisc, now + 0.008);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.06);
    }
  }

  /**
   * Localized modal borosilicate/quartz glass knock:
   * - fillDensity = 0 (hollow air chamber): crisp bright crystal ring (~1950 / 3220 / 4780 Hz)
   * - fillDensity = 1 (dense packed beans): lower damped muffled glass-tonk (~1150 / 1880 Hz)
   */
  playGlassTap(strength = 1.0, fillDensity = 0.35): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const f = Math.max(0, Math.min(1, fillDensity));
    const pitchScale = 1.0 - f * 0.40;
    const decayScale = 1.0 - f * 0.62;

    const partials = [
      { freq: (1920 + Math.random() * 65) * pitchScale, amp: 0.062 * strength, decay: 0.19 * decayScale },
      { freq: (3190 + Math.random() * 85) * pitchScale, amp: 0.032 * strength * (1.0 - f * 0.45), decay: 0.11 * decayScale },
      { freq: (4720 + Math.random() * 120) * pitchScale, amp: 0.014 * strength * (1.0 - f * 0.65), decay: 0.055 * decayScale },
      { freq: (420 + Math.random() * 40) * (1.0 - f * 0.25), amp: 0.035 * strength * (0.4 + 0.6 * f), decay: 0.052 },
    ];

    for (const p of partials) {
      if (p.amp < 0.002) continue;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(p.amp, now + 0.0025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.025, p.decay));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + Math.max(0.03, p.decay) + 0.015);
    }

    // Tactile knuckle-on-glass click transient
    if (this.noiseBuf) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuf;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400 - f * 900, now);
      bp.Q.value = 3.2;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.038 * strength, now + 0.002);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

      src.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);
      src.start(now);
      src.stop(now + 0.026);
    }
  }

  /** Smooth subtle magnetic-levitation & glass flip whoosh */
  playFlip(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(148, now);
    osc.frequency.exponentialRampToValueAtTime(78, now + 0.16);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);
  }
}
