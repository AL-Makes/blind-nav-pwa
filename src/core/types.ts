export type Mode = 'walk' | 'reach' | 'paused';

/**
 * Haptic vocabulary. Pulse counts are the user-facing contract:
 * right = 1, left = 2, grasp = 3, stop = rapid 4-pulse alarm.
 */
export type Signal = 'none' | 'scan' | 'clear' | 'aligned' | 'right' | 'left' | 'grasp' | 'stop';

export type Hazard = 'wall' | 'drop-off' | 'traffic' | 'blocked';

/** Normalized detection box: centre x/y and size in [0, 1] frame units. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  score: number;
  /** True when the match is a best guess (related class or saliency), not a confident detection. */
  tentative?: boolean;
}

export interface Hand {
  x: number;
  y: number;
  span: number;
  score: number;
}

/** Obstacle closeness per forward corridor: 0 = clear, 1 = immediate. */
export interface Corridors {
  left: number;
  center: number;
  right: number;
  nearest?: string;
  hazard?: Hazard | null;
  /** Camera covered or scene too dark to judge. */
  obscured?: boolean;
}

export interface Guidance {
  signal: Signal;
  intervalMs: number;
  intensity: number;
  instruction: string;
  detail: string;
  hazard?: Hazard;
  /** Urgent speech repeated while a hazard persists. */
  alert?: string;
  /** One-off speech spoken when it first appears (e.g. "Found keys"). */
  notice?: string;
  reference?: 'hand' | 'reticle';
  dx?: number;
}

export const PULSES: Record<Signal, number> = {
  none: 0,
  scan: 0,
  clear: 0,
  aligned: 0,
  right: 1,
  left: 2,
  grasp: 3,
  stop: 4,
};
