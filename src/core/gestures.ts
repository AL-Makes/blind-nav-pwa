export type Gesture = 'hold-start' | 'hold-end' | 'tap-1' | 'tap-2' | 'tap-3';

export interface Clock {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
  now(): number;
}

const browserClock: Clock = {
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => window.clearTimeout(id),
  now: () => performance.now(),
};

export interface GestureConfig {
  holdMs?: number;
  tapWindowMs?: number;
  maxTapMs?: number;
}

/**
 * Whole-screen, eyes-free gestures:
 * - hold one finger  -> hold-start / hold-end (push-to-talk)
 * - 1 tap            -> tap-1
 * - 2 taps or 2-finger tap -> tap-2
 * - 3 taps or 3-finger tap -> tap-3
 */
export class GestureRecognizer {
  private readonly holdMs: number;
  private readonly tapWindowMs: number;
  private readonly maxTapMs: number;
  private down = false;
  private contactStart = 0;
  private maxFingers = 0;
  private holding = false;
  private taps = 0;
  private holdTimer: number | null = null;
  private tapTimer: number | null = null;

  constructor(
    private readonly emit: (g: Gesture) => void,
    private readonly clock: Clock = browserClock,
    config: GestureConfig = {}
  ) {
    this.holdMs = config.holdMs ?? 350;
    this.tapWindowMs = config.tapWindowMs ?? 320;
    this.maxTapMs = config.maxTapMs ?? 600;
  }

  touchStart(totalTouches: number): void {
    if (!this.down) {
      this.down = true;
      this.contactStart = this.clock.now();
      this.maxFingers = totalTouches;
    } else {
      this.maxFingers = Math.max(this.maxFingers, totalTouches);
    }

    this.clearHold();
    if (this.maxFingers === 1 && !this.holding) {
      this.holdTimer = this.clock.set(() => {
        this.holdTimer = null;
        this.holding = true;
        this.taps = 0;
        this.clearTap();
        this.emit('hold-start');
      }, this.holdMs);
    }
  }

  touchEnd(remainingTouches: number): void {
    if (remainingTouches > 0) return;
    this.clearHold();
    this.down = false;
    const duration = this.clock.now() - this.contactStart;
    const fingers = this.maxFingers;
    this.maxFingers = 0;

    if (this.holding) {
      this.holding = false;
      this.emit('hold-end');
      return;
    }
    if (duration > this.maxTapMs) return;

    if (fingers >= 2) {
      this.clearTap();
      this.taps = 0;
      this.emit(fingers >= 3 ? 'tap-3' : 'tap-2');
      return;
    }

    this.taps += 1;
    this.clearTap();
    if (this.taps >= 3) {
      this.taps = 0;
      this.emit('tap-3');
      return;
    }
    this.tapTimer = this.clock.set(() => {
      this.tapTimer = null;
      const n = this.taps;
      this.taps = 0;
      this.emit(n === 2 ? 'tap-2' : 'tap-1');
    }, this.tapWindowMs);
  }

  cancel(): void {
    this.clearHold();
    this.down = false;
    this.maxFingers = 0;
    if (this.holding) {
      this.holding = false;
      this.emit('hold-end');
    }
  }

  dispose(): void {
    this.clearHold();
    this.clearTap();
  }

  private clearHold(): void {
    if (this.holdTimer !== null) {
      this.clock.clear(this.holdTimer);
      this.holdTimer = null;
    }
  }

  private clearTap(): void {
    if (this.tapTimer !== null) {
      this.clock.clear(this.tapTimer);
      this.tapTimer = null;
    }
  }
}
