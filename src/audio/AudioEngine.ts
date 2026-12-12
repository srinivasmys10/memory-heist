/**
 * Procedural audio with the Web Audio API: no files, nothing downloaded. Soft and calm by
 * design: no buzzers, nothing sharp. Audio is supplementary; the game is fully playable muted.
 *
 * The AudioContext is only created after the first user gesture (browser autoplay rules), and is
 * suspended while the game is paused, the tab is hidden, or sound is off (saves battery).
 */
import { AUDIO } from '../config/constants';

export type Sfx =
  | 'ui'
  | 'ready'
  | 'step'
  | 'bump'
  | 'door'
  | 'loot'
  | 'heat'
  | 'cue'
  | 'peek'
  | 'plate'
  | 'vent'
  | 'escape'
  | 'caught'
  | 'timeout';

type Wave = OscillatorType;

interface AudioWindow {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

const NOISE_SECONDS = 1;
const SILENT = 0.0001;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private ambientGain: GainNode | null = null;
  private laserGain: GainNode | null = null;
  private voices = 0;
  private enabled = true;
  private volume = 0.75;
  private hidden = false;
  private paused = false;
  private ambientLevel = 1;
  private laserOn = false;

  /** Call from a user gesture. Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx !== null) {
      this.applyRunning();
      return;
    }
    const w = window as unknown as AudioWindow;
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (Ctor === undefined) return; // No Web Audio: silent, still fully playable.
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.ratio.value = 3;
    this.master = ctx.createGain();
    this.master.gain.value = this.targetGain();
    this.master.connect(comp).connect(ctx.destination);
    this.noise = this.makeNoise(ctx);
    this.startAmbient(ctx, this.master);
    this.startLaserHum(ctx, this.master);
    this.applyRunning();
  }

  get ready(): boolean {
    return this.ctx !== null;
  }

  configure(soundOn: boolean, volume: number): void {
    this.enabled = soundOn;
    this.volume = Math.min(1, Math.max(0, volume));
    this.ramp(this.master?.gain, this.targetGain());
    this.applyRunning();
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.applyRunning();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.applyRunning();
  }

  /** 0..1: the room bed sits a little lower in the dark so footsteps read clearly. */
  setAmbient(level: number): void {
    this.ambientLevel = Math.min(1, Math.max(0, level));
    this.ramp(this.ambientGain?.gain, AUDIO.ambient * this.ambientLevel);
  }

  /** Quiet hum while a laser is visibly on (lit room only: it never gives timing away in the dark). */
  setLaserHum(on: boolean): void {
    if (on === this.laserOn) return;
    this.laserOn = on;
    this.ramp(this.laserGain?.gain, on ? AUDIO.laserHum : 0);
  }

  play(sfx: Sfx): void {
    const ctx = this.ctx;
    if (ctx === null || ctx.state !== 'running' || !this.enabled || this.volume === 0) return;
    const r = Math.random;
    switch (sfx) {
      case 'ui':
        this.tone(1320, 'sine', 0.05, 0.004, 0.06);
        return;
      case 'ready':
        this.tone(392, 'triangle', 0.08, 0.01, 0.25);
        this.tone(588, 'sine', 0.05, 0.01, 0.3, 0.06);
        return;
      case 'step':
        // Soft shoe on floorboards; pitch varies so steps never sound mechanical.
        this.noiseBurst('bandpass', 700 + r() * 500, 1.4, 0.16, 0.004, 0.07);
        return;
      case 'bump':
        this.tone(96, 'sine', 0.22, 0.006, 0.16, 0, 70);
        this.noiseBurst('lowpass', 400, 0.7, 0.06, 0.003, 0.08);
        return;
      case 'door':
        this.tone(150, 'triangle', 0.12, 0.006, 0.18, 0, 120);
        this.noiseBurst('bandpass', 900, 3, 0.05, 0.003, 0.06);
        return;
      case 'loot':
        // A gentle pluck: fundamental plus a soft octave.
        this.tone(659, 'triangle', 0.16, 0.003, 0.45);
        this.tone(1318, 'sine', 0.05, 0.003, 0.3);
        return;
      case 'heat':
        this.tone(440, 'triangle', 0.09, 0.02, 0.22);
        this.tone(330, 'triangle', 0.09, 0.02, 0.35, 0.16);
        return;
      case 'cue':
        // Distant footsteps: two muffled thuds.
        this.noiseBurst('lowpass', 260, 0.8, 0.12, 0.01, 0.12);
        this.noiseBurst('lowpass', 240, 0.8, 0.09, 0.01, 0.12, 0.28);
        return;
      case 'peek':
        this.sweep(300, 2200, 0.07, 0.35);
        return;
      case 'plate':
        this.tone(220, 'square', 0.04, 0.003, 0.08);
        this.tone(330, 'sine', 0.06, 0.003, 0.2, 0.08);
        return;
      case 'vent':
        this.sweep(1600, 250, 0.06, 0.4);
        return;
      case 'escape': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        notes.forEach((f, i) => {
          this.tone(f, 'sine', 0.11, 0.02, 1.1, i * 0.11);
        });
        return;
      }
      case 'caught':
        // A soft low tone, not an alarm.
        this.tone(110, 'sine', 0.16, 0.08, 0.9, 0, 82);
        return;
      case 'timeout':
        this.tone(196, 'sine', 0.09, 0.05, 0.6);
        this.tone(147, 'sine', 0.09, 0.05, 0.8, 0.25);
        return;
    }
  }

  // ------------------------------------------------------------------ internals

  private targetGain(): number {
    return this.enabled ? AUDIO.headroom * this.volume : 0;
  }

  private ramp(param: AudioParam | undefined, value: number): void {
    const ctx = this.ctx;
    if (ctx === null || param === undefined) return;
    const t = ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(value, t + AUDIO.rampMs / 1000);
  }

  private applyRunning(): void {
    const ctx = this.ctx;
    if (ctx === null) return;
    const run = this.enabled && this.volume > 0 && !this.hidden && !this.paused;
    if (run === (ctx.state === 'running')) return;
    const op = run ? ctx.resume() : ctx.suspend();
    op.catch(() => {
      // Some browsers refuse outside a gesture; the next gesture unlocks again.
    });
  }

  private makeNoise(ctx: AudioContext): AudioBuffer {
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * NOISE_SECONDS), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** Low room tone: two detuned sines and filtered noise, very quiet. */
  private startAmbient(ctx: AudioContext, out: GainNode): void {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.connect(gain).connect(out);
    for (const [freq, level] of [
      [55, 0.6],
      [82.6, 0.35],
    ] as const) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      g.gain.value = level;
      osc.connect(g).connect(filter);
      osc.start();
    }
    if (this.noise !== null) {
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const g = ctx.createGain();
      g.gain.value = 0.25;
      src.connect(g).connect(filter);
      src.start();
    }
    this.ambientGain = gain;
    this.setAmbient(this.ambientLevel);
  }

  private startLaserHum(ctx: AudioContext, out: GainNode): void {
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 120;
    const wobble = ctx.createOscillator();
    const depth = ctx.createGain();
    wobble.frequency.value = 5;
    depth.gain.value = 2;
    wobble.connect(depth).connect(osc.frequency);
    osc.connect(filter).connect(gain).connect(out);
    osc.start();
    wobble.start();
    this.laserGain = gain;
  }

  /** Voice limiter: drops new one-shots when too many are still sounding. */
  private claim(node: AudioScheduledSourceNode): boolean {
    if (this.voices >= AUDIO.maxVoices) return false;
    this.voices++;
    node.onended = () => {
      this.voices--;
    };
    return true;
  }

  private envelope(
    g: GainNode,
    start: number,
    peak: number,
    attack: number,
    decay: number,
  ): number {
    g.gain.setValueAtTime(SILENT, start);
    g.gain.exponentialRampToValueAtTime(Math.max(SILENT, peak), start + attack);
    g.gain.exponentialRampToValueAtTime(SILENT, start + attack + decay);
    return start + attack + decay + 0.02;
  }

  private tone(
    freq: number,
    wave: Wave,
    peak: number,
    attack: number,
    decay: number,
    delay = 0,
    glideTo?: number,
  ): void {
    const ctx = this.ctx;
    const out = this.master;
    if (ctx === null || out === null) return;
    const osc = ctx.createOscillator();
    if (!this.claim(osc)) return;
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    osc.type = wave;
    osc.frequency.setValueAtTime(freq, t);
    if (glideTo !== undefined)
      osc.frequency.exponentialRampToValueAtTime(glideTo, t + attack + decay);
    const end = this.envelope(g, t, peak, attack, decay);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(end);
  }

  private noiseBurst(
    type: BiquadFilterType,
    freq: number,
    q: number,
    peak: number,
    attack: number,
    decay: number,
    delay = 0,
  ): void {
    const ctx = this.ctx;
    const out = this.master;
    if (ctx === null || out === null || this.noise === null) return;
    const src = ctx.createBufferSource();
    if (!this.claim(src)) return;
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    const t = ctx.currentTime + delay;
    src.buffer = this.noise;
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const end = this.envelope(g, t, peak, attack, decay);
    src.connect(filter).connect(g).connect(out);
    src.start(t, Math.random() * (NOISE_SECONDS - 0.3));
    src.stop(end);
  }

  private sweep(from: number, to: number, peak: number, duration: number): void {
    const ctx = this.ctx;
    const out = this.master;
    if (ctx === null || out === null || this.noise === null) return;
    const src = ctx.createBufferSource();
    if (!this.claim(src)) return;
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();
    const t = ctx.currentTime;
    src.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = 2.5;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + duration);
    const end = this.envelope(g, t, peak, duration * 0.4, duration * 0.6);
    src.connect(filter).connect(g).connect(out);
    src.start(t);
    src.stop(end);
  }
}

/** The app's one engine. */
export const audio = new AudioEngine();

/** Unlocks audio on the first gesture (capture phase, so dialogs and buttons all count). */
export function installAudioUnlock(): void {
  const unlock = (): void => {
    audio.unlock();
  };
  for (const type of ['pointerdown', 'touchend', 'keydown', 'click']) {
    window.addEventListener(type, unlock, { capture: true, passive: true });
  }
}
