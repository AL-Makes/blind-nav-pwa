export type EyesFreeGesture =
  | 'hold-start' // Finger held > 320ms -> Start listening to voice command
  | 'hold-end' // Finger released after hold -> Finish listening & execute command
  | 'single-tap' // 1 tap -> Announce current status & what is ahead
  | 'double-tap' // 2 taps (or 2-finger tap) -> Toggle Pause / Resume navigation
  | 'triple-tap'; // 3 taps (or 3-finger tap) -> Return to Default Path Finding mode

export interface GestureCallbacks {
  onGesture: (gesture: EyesFreeGesture) => void;
}

export class EyesFreeGestureRecognizer {
  private holdTimer: number | null = null;
  private tapCountTimer: number | null = null;
  private isHolding = false;
  private tapCount = 0;
  private maxTouchPointsInGesture = 1;
  private downTimestamp = 0;
  private readonly holdThresholdMs = 320;
  private readonly multiTapWindowMs = 300;
  private callbacks: GestureCallbacks;

  constructor(callbacks: GestureCallbacks) {
    this.callbacks = callbacks;
  }

  public handleTouchStart(touchCount: number): void {
    this.maxTouchPointsInGesture = Math.max(this.maxTouchPointsInGesture, touchCount);
    this.downTimestamp = Date.now();

    // Only start hold-to-speak timer on single-finger press
    if (touchCount === 1 && !this.isHolding) {
      this.clearHoldTimer();
      this.holdTimer = window.setTimeout(() => {
        if (this.maxTouchPointsInGesture === 1) {
          this.isHolding = true;
          this.tapCount = 0;
          this.clearTapTimer();
          this.callbacks.onGesture('hold-start');
        }
      }, this.holdThresholdMs);
    } else {
      // Multi-finger touch cancels single-finger hold
      this.clearHoldTimer();
    }
  }

  public handleTouchEnd(remainingTouches: number): void {
    this.clearHoldTimer();

    // Wait until all fingers are lifted
    if (remainingTouches > 0) return;

    const elapsed = Date.now() - this.downTimestamp;

    if (this.isHolding) {
      this.isHolding = false;
      this.maxTouchPointsInGesture = 1;
      this.callbacks.onGesture('hold-end');
      return;
    }

    // Check if user performed a 2-finger or 3-finger simultaneous tap
    if (this.maxTouchPointsInGesture >= 3 && elapsed < 500) {
      this.maxTouchPointsInGesture = 1;
      this.tapCount = 0;
      this.clearTapTimer();
      this.callbacks.onGesture('triple-tap');
      return;
    }

    if (this.maxTouchPointsInGesture === 2 && elapsed < 500) {
      this.maxTouchPointsInGesture = 1;
      this.tapCount = 0;
      this.clearTapTimer();
      this.callbacks.onGesture('double-tap');
      return;
    }

    this.maxTouchPointsInGesture = 1;

    // Otherwise count sequential single-finger taps (1, 2, or 3 taps)
    this.tapCount += 1;
    this.clearTapTimer();

    if (this.tapCount >= 3) {
      this.tapCount = 0;
      this.callbacks.onGesture('triple-tap');
      return;
    }

    this.tapCountTimer = window.setTimeout(() => {
      const count = this.tapCount;
      this.tapCount = 0;
      if (count === 1) {
        this.callbacks.onGesture('single-tap');
      } else if (count === 2) {
        this.callbacks.onGesture('double-tap');
      }
    }, this.multiTapWindowMs);
  }

  public handleCancel(): void {
    this.clearHoldTimer();
    if (this.isHolding) {
      this.isHolding = false;
      this.callbacks.onGesture('hold-end');
    }
    this.maxTouchPointsInGesture = 1;
  }

  private clearHoldTimer(): void {
    if (this.holdTimer !== null) {
      window.clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
  }

  private clearTapTimer(): void {
    if (this.tapCountTimer !== null) {
      window.clearTimeout(this.tapCountTimer);
      this.tapCountTimer = null;
    }
  }
}
