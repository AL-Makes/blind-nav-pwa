import type { Guidance, Signal } from './types';

export interface StabilizerConfig {
  /** Consecutive frames a new non-emergency signal must persist before it replaces the current one. */
  confirmFrames?: number;
  /** Consecutive frames a hazard must be seen before the STOP alarm fires. */
  hazardFrames?: number;
  /** How long STOP stays latched after the hazard was last seen. */
  hazardHoldMs?: number;
}

const CHECKING: Guidance = {
  signal: 'scan',
  intervalMs: 600,
  intensity: 0.3,
  instruction: 'Checking path…',
  detail: 'Possible hazard ahead — confirming.',
};

/**
 * Removes single-frame noise from per-frame guidance so haptics don't flicker
 * and one bad frame can't trigger (or cancel) the emergency alarm.
 */
export class GuidanceStabilizer {
  private readonly confirmFrames: number;
  private readonly hazardFrames: number;
  private readonly hazardHoldMs: number;
  private current: Guidance | null = null;
  private candidate: Signal | null = null;
  private candidateCount = 0;
  private hazardStreak = 0;
  private latched: Guidance | null = null;
  private lastHazardAt = -Infinity;

  constructor(config: StabilizerConfig = {}) {
    this.confirmFrames = config.confirmFrames ?? 2;
    this.hazardFrames = config.hazardFrames ?? 2;
    this.hazardHoldMs = config.hazardHoldMs ?? 1500;
  }

  push(next: Guidance, now: number): Guidance {
    if (next.signal === 'stop') {
      this.hazardStreak += 1;
      if (this.latched || this.hazardStreak >= this.hazardFrames) {
        this.latched = next;
        this.lastHazardAt = now;
        this.current = next;
        this.resetCandidate();
        return next;
      }
      return this.current ?? CHECKING;
    }

    this.hazardStreak = 0;
    if (this.latched) {
      if (now - this.lastHazardAt < this.hazardHoldMs) return this.latched;
      this.latched = null;
      this.current = next;
      this.resetCandidate();
      return next;
    }

    if (!this.current || next.signal === this.current.signal) {
      this.current = next;
      this.resetCandidate();
      return next;
    }

    if (next.signal === this.candidate) {
      this.candidateCount += 1;
    } else {
      this.candidate = next.signal;
      this.candidateCount = 1;
    }

    if (this.candidateCount >= this.confirmFrames) {
      this.current = next;
      this.resetCandidate();
    }
    return this.current;
  }

  reset(): void {
    this.current = null;
    this.latched = null;
    this.hazardStreak = 0;
    this.lastHazardAt = -Infinity;
    this.resetCandidate();
  }

  private resetCandidate(): void {
    this.candidate = null;
    this.candidateCount = 0;
  }
}
