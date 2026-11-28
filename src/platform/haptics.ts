import { PULSES, type Signal } from '../core/types';

const PULSE_MS = 70;
const PULSE_GAP_MS = 180;
const STOP_PULSE_MS = 90;
const STOP_GAP_MS = 60;

function patternFor(signal: Signal): number[] {
  const n = PULSES[signal];
  if (signal === 'stop') {
    return Array.from({ length: n * 2 - 1 }, (_, i) => (i % 2 ? STOP_GAP_MS : STOP_PULSE_MS));
  }
  if (n > 0) return Array.from({ length: n * 2 - 1 }, (_, i) => (i % 2 ? PULSE_GAP_MS : PULSE_MS));
  if (signal === 'aligned') return [25];
  if (signal === 'scan') return [15];
  return [];
}

export const patternDuration = (signal: Signal) => patternFor(signal).reduce((a, b) => a + b, 0);

/**
 * Three output layers, because no single one works everywhere:
 *  1. navigator.vibrate — Android Chrome.
 *  2. iOS 18+ <input switch> haptic — only fires inside a real user gesture.
 *  3. WebAudio low thump, panned to the signalled side — works on every phone, incl. iPhone.
 */
export class Haptics {
  private ctx: AudioContext | null = null;
  private switchLabel: HTMLLabelElement | null = null;
  audioEnabled = true;

  get canVibrate(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
  }

  /** Must run synchronously inside a user gesture (iOS requirement). */
  unlock(): void {
    try {
      // iOS 17+: "playback" makes WebAudio audible even with the ring/silent switch on silent.
      const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
      if (session) session.type = 'playback';
      if (!this.ctx) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (Ctor) this.ctx = new Ctor();
      }
      void this.ctx?.resume();
      if (this.ctx) {
        const buf = this.ctx.createBuffer(1, 1, 22050);
        const src = this.ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.ctx.destination);
        src.start(0);
      }
    } catch {
      /* audio unavailable */
    }
    this.ensureSwitch();
  }

  /**
   * Call from touchend: on iPhone that is the only moment the switch haptic fires,
   * and iOS may have suspended audio (call, Siri, app switch) since the last touch.
   */
  touchTick(): void {
    this.switchLabel?.click();
    if (this.canVibrate) navigator.vibrate(15);
    if (this.ctx && this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  play(signal: Signal, intensity = 1): void {
    const pattern = patternFor(signal);
    if (!pattern.length) return;

    if (this.canVibrate) {
      try {
        navigator.vibrate(pattern);
      } catch {
        /* ignore */
      }
    }

    let t = 0;
    pattern.forEach((ms, i) => {
      if (i % 2 === 0) {
        const at = t;
        if (at === 0) this.switchLabel?.click();
        else window.setTimeout(() => this.switchLabel?.click(), at);
      }
      t += ms;
    });

    if (this.audioEnabled) this.thump(signal, pattern, intensity);
  }

  stop(): void {
    if (this.canVibrate) navigator.vibrate(0);
  }

  private thump(signal: Signal, pattern: number[], intensity: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const freq = signal === 'stop' ? 520 : signal === 'grasp' ? 330 : signal === 'aligned' || signal === 'scan' ? 140 : 90;
    const pan = signal === 'right' ? 0.8 : signal === 'left' ? -0.8 : 0;
    const gainPeak = Math.min(1, 0.15 + intensity * (signal === 'stop' ? 0.6 : 0.4));
    let t = ctx.currentTime + 0.01;
    pattern.forEach((ms, i) => {
      const sec = ms / 1000;
      if (i % 2 === 0) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = signal === 'stop' ? 'square' : 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.0001, t);
        gain.gain.exponentialRampToValueAtTime(gainPeak, t + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + sec);
        let node: AudioNode = gain;
        if (pan && typeof ctx.createStereoPanner === 'function') {
          const p = ctx.createStereoPanner();
          p.pan.value = pan;
          gain.connect(p);
          node = p;
        }
        osc.connect(gain);
        node.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + sec + 0.02);
      }
      t += sec;
    });
  }

  private ensureSwitch(): void {
    if (this.switchLabel || typeof document === 'undefined') return;
    const label = document.createElement('label');
    label.setAttribute('aria-hidden', 'true');
    label.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.setAttribute('switch', '');
    input.tabIndex = -1;
    label.appendChild(input);
    document.body.appendChild(label);
    this.switchLabel = label;
  }
}

/**
 * Repeats the current signal at its interval. A signal change plays immediately,
 * and repeats never overlap so "1 buzz" and "2 buzzes" stay distinguishable.
 */
export class HapticScheduler {
  private signal: Signal = 'none';
  private intervalMs = 1000;
  private intensity = 0;
  private lastAt = -Infinity;
  private muted = false;

  constructor(private readonly haptics: Haptics, private readonly now: () => number = () => performance.now()) {}

  update(signal: Signal, intervalMs: number, intensity: number): void {
    const changed = signal !== this.signal;
    this.signal = signal;
    this.intervalMs = intervalMs;
    this.intensity = intensity;
    if (changed) {
      this.lastAt = -Infinity;
      if (signal === 'none') this.haptics.stop();
    }
    this.tick();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) this.haptics.stop();
  }

  tick(): void {
    if (this.muted || this.signal === 'none' || this.signal === 'clear') return;
    const t = this.now();
    const minGap = patternDuration(this.signal) + 250;
    if (t - this.lastAt < Math.max(this.intervalMs, minGap)) return;
    this.lastAt = t;
    this.haptics.play(this.signal, this.intensity);
  }
}
