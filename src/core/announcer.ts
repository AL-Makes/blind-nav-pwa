import type { Guidance, Hazard } from './types';

export interface AnnouncerConfig {
  /** Repeat interval for a hazard alert while it persists. */
  alertRepeatMs?: number;
  /** Minimum gap before the same notice may be spoken again. */
  noticeCooldownMs?: number;
}

/** Decides what (if anything) to say aloud for each stabilized guidance frame. */
export class Announcer {
  private readonly alertRepeatMs: number;
  private readonly noticeCooldownMs: number;
  private alertHazard: Hazard | null = null;
  private alertAt = -Infinity;
  private previousNotice: string | null = null;
  private noticeSpokenAt = new Map<string, number>();

  constructor(config: AnnouncerConfig = {}) {
    this.alertRepeatMs = config.alertRepeatMs ?? 4000;
    this.noticeCooldownMs = config.noticeCooldownMs ?? 5000;
  }

  next(g: Guidance, now: number): string | null {
    if (g.signal === 'stop' && g.alert) {
      this.previousNotice = null;
      const hazard = g.hazard ?? null;
      if (hazard !== this.alertHazard || now - this.alertAt >= this.alertRepeatMs) {
        this.alertHazard = hazard;
        this.alertAt = now;
        return g.alert;
      }
      return null;
    }
    this.alertHazard = null;

    const notice = g.notice ?? null;
    const changed = notice !== this.previousNotice;
    this.previousNotice = notice;
    if (!notice || !changed) return null;

    const last = this.noticeSpokenAt.get(notice) ?? -Infinity;
    if (now - last < this.noticeCooldownMs) return null;
    this.noticeSpokenAt.set(notice, now);
    return notice;
  }

  reset(): void {
    this.alertHazard = null;
    this.alertAt = -Infinity;
    this.previousNotice = null;
    this.noticeSpokenAt.clear();
  }
}
