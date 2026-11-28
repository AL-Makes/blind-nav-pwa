import { HapticSignalType } from './guidanceController';

export interface HapticEngineStatus {
  supportsWebVibrate: boolean;
  supportsIOSSwitchTaptic: boolean;
  supportsWebAudioTactile: boolean;
  audioTactileEnabled: boolean;
}

/**
 * Multi-Layer Mobile PWA Haptic Engine:
 * 1. Android / Standard PWA: Uses `navigator.vibrate(pattern)` directly.
 * 2. iPhone iOS 17.4+ / iOS 18+ Safari PWA: Uses a hidden `<input type="checkbox" switch>`
 *    associated with a `<label>` element — programmatically clicking the label triggers
 *    Apple's native Taptic Engine transient click!
 *    - 1 click = Move Right (1 vibrate)
 *    - 2 clicks (110ms apart) = Move Left (2 vibrates)
 * 3. Tactile Sub-Bass + Crisp Earcon (WebAudio API): Generates a 68Hz low-frequency speaker
 *    thump + crisp high-frequency transient click (stereo panned right for 1x, left for 2x)
 *    that physically vibrates the iPhone speaker enclosure and gives unmistakable tactile/auditory clarity.
 */
class MultiLayerHapticEngine {
  private audioCtx: AudioContext | null = null;
  private iosSwitchLabel: HTMLLabelElement | null = null;
  private audioTactileEnabled = true;
  private activeTimers: number[] = [];

  public initFromUserGesture(): void {
    this.ensureIOSSwitchDOM();
    if (typeof window !== 'undefined') {
      const AudioContextClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioContextClass && !this.audioCtx) {
        this.audioCtx = new AudioContextClass();
      }
      if (this.audioCtx && this.audioCtx.state === 'suspended') {
        this.audioCtx.resume().catch(() => {});
      }
    }
  }

  public setAudioTactileEnabled(enabled: boolean): void {
    this.audioTactileEnabled = enabled;
  }

  public getStatus(): HapticEngineStatus {
    const supportsWebVibrate =
      typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    const isIOS =
      typeof navigator !== 'undefined' &&
      (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
    return {
      supportsWebVibrate,
      supportsIOSSwitchTaptic: isIOS,
      supportsWebAudioTactile: typeof window !== 'undefined' && 'AudioContext' in window,
      audioTactileEnabled: this.audioTactileEnabled,
    };
  }

  /**
   * Fires the appropriate haptic pattern for the given guidance signal:
   * - 'move-right' -> 1 crisp vibrate
   * - 'move-left'  -> 2 quick vibrates
   * - 'aligned'    -> 1 soft proximity tick
   * - 'grasp-now'  -> 3 rapid celebratory clicks
   * - 'stop-hazard'-> urgent heavy buzz
   */
  public trigger(signal: HapticSignalType, intensity = 0.85): void {
    this.clearScheduledPulses();

    switch (signal) {
      case 'move-right':
        // 1 Vibrate = RIGHT
        this.fireVibration([85]);
        this.fireIOSSwitchPulses(1, 0);
        this.playTactilePulse({ count: 1, gapMs: 0, pan: 0.75, freqHz: 72, clickHz: 880, intensity });
        break;

      case 'move-left':
        // 2 Vibrates = LEFT
        this.fireVibration([60, 75, 60]);
        this.fireIOSSwitchPulses(2, 115);
        this.playTactilePulse({
          count: 2,
          gapMs: 115,
          pan: -0.75,
          freqHz: 68,
          clickHz: 660,
          intensity,
        });
        break;

      case 'aligned':
        // Soft centered proximity tick
        this.fireVibration([28]);
        this.fireIOSSwitchPulses(1, 0);
        this.playTactilePulse({
          count: 1,
          gapMs: 0,
          pan: 0,
          freqHz: 95,
          clickHz: 1200,
          intensity: intensity * 0.55,
          durationMs: 32,
        });
        break;

      case 'grasp-now':
        // 3 rapid rising clicks -> Target reached!
        this.fireVibration([50, 55, 50, 55, 110]);
        this.fireIOSSwitchPulses(3, 90);
        this.playTactilePulse({
          count: 3,
          gapMs: 90,
          pan: 0,
          freqHz: 110,
          clickHz: 1560,
          intensity: 1.0,
        });
        break;

      case 'stop-hazard':
        // Urgent unmistakable emergency stop alarm (rapid high-intensity staccato + low/high danger siren pulse)
        this.fireVibration([180, 45, 180, 45, 260]);
        this.fireIOSSwitchPulses(5, 55);
        this.playTactilePulse({
          count: 4,
          gapMs: 60,
          pan: 0,
          freqHz: 58,
          clickHz: 920,
          intensity: 1.0,
          durationMs: 55,
        });
        break;

      case 'scanning':
        // Very subtle radar tick
        this.fireVibration([15]);
        this.playTactilePulse({
          count: 1,
          gapMs: 0,
          pan: 0,
          freqHz: 80,
          clickHz: 520,
          intensity: 0.2,
          durationMs: 20,
        });
        break;

      case 'clear-path':
        // Subtle reassurance tick while walking
        this.fireVibration([20]);
        this.playTactilePulse({
          count: 1,
          gapMs: 0,
          pan: 0,
          freqHz: 85,
          clickHz: 980,
          intensity: 0.25,
          durationMs: 24,
        });
        break;

      case 'idle':
      default:
        break;
    }
  }

  private clearScheduledPulses(): void {
    for (const id of this.activeTimers) {
      window.clearTimeout(id);
    }
    this.activeTimers = [];
  }

  private fireVibration(pattern: number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on unsupported browsers
      }
    }
  }

  private ensureIOSSwitchDOM(): void {
    if (typeof document === 'undefined' || this.iosSwitchLabel) return;
    const container = document.createElement('div');
    container.setAttribute('aria-hidden', 'true');
    container.style.position = 'fixed';
    container.style.left = '-9999px';
    container.style.top = '-9999px';
    container.style.width = '1px';
    container.style.height = '1px';
    container.style.opacity = '0.01';
    container.style.pointerEvents = 'none';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = 'ios-taptic-switch-trigger';
    input.setAttribute('switch', '');

    const label = document.createElement('label');
    label.htmlFor = 'ios-taptic-switch-trigger';
    label.textContent = 'taptic';

    container.appendChild(input);
    container.appendChild(label);
    document.body.appendChild(container);
    this.iosSwitchLabel = label;
  }

  private fireIOSSwitchPulses(count: number, gapMs: number): void {
    this.ensureIOSSwitchDOM();
    if (!this.iosSwitchLabel) return;

    for (let i = 0; i < count; i++) {
      const delay = i * gapMs;
      if (delay === 0) {
        this.iosSwitchLabel.click();
      } else {
        const timerId = window.setTimeout(() => {
          this.iosSwitchLabel?.click();
        }, delay);
        this.activeTimers.push(timerId);
      }
    }
  }

  private playTactilePulse(opts: {
    count: number;
    gapMs: number;
    pan: number;
    freqHz: number;
    clickHz: number;
    intensity: number;
    durationMs?: number;
  }): void {
    if (!this.audioTactileEnabled || !this.audioCtx) return;
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    const durationSec = (opts.durationMs ?? 55) / 1000;
    const now = this.audioCtx.currentTime;

    for (let i = 0; i < opts.count; i++) {
      const startTime = now + (i * opts.gapMs) / 1000;

      // 1. Sub-bass tactile speaker thump (60-90Hz physically vibrates phone enclosure)
      const subOsc = this.audioCtx.createOscillator();
      const subGain = this.audioCtx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(opts.freqHz * (1 + i * 0.08), startTime);
      subOsc.frequency.exponentialRampToValueAtTime(38, startTime + durationSec);

      subGain.gain.setValueAtTime(0.001, startTime);
      subGain.gain.linearRampToValueAtTime(Math.min(1.0, opts.intensity * 0.9), startTime + 0.006);
      subGain.gain.exponentialRampToValueAtTime(0.001, startTime + durationSec);

      // 2. Crisp transient click so 1-pulse vs 2-pulse is ultra-distinct
      const clickOsc = this.audioCtx.createOscillator();
      const clickGain = this.audioCtx.createGain();
      clickOsc.type = 'triangle';
      clickOsc.frequency.setValueAtTime(opts.clickHz * (1 + i * 0.12), startTime);

      clickGain.gain.setValueAtTime(0.001, startTime);
      clickGain.gain.linearRampToValueAtTime(Math.min(0.6, opts.intensity * 0.45), startTime + 0.003);
      clickGain.gain.exponentialRampToValueAtTime(0.001, startTime + Math.min(0.028, durationSec));

      const ctx = this.audioCtx;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(opts.pan, startTime);
        subOsc.connect(subGain).connect(panner).connect(ctx.destination);
        clickOsc.connect(clickGain).connect(panner).connect(ctx.destination);
      } else {
        subOsc.connect(subGain).connect(ctx.destination);
        clickOsc.connect(clickGain).connect(ctx.destination);
      }

      subOsc.start(startTime);
      subOsc.stop(startTime + durationSec + 0.01);
      clickOsc.start(startTime);
      clickOsc.stop(startTime + Math.min(0.032, durationSec) + 0.01);
    }
  }
}

export const hapticEngine = new MultiLayerHapticEngine();
