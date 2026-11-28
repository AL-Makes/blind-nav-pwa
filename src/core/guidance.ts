import type { Box, Corridors, Guidance, Hand, Hazard } from './types';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const round2 = (v: number) => Math.round(v * 100) / 100;
const pct = (v: number) => Math.round(v * 100);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface ReachConfig {
  /** Horizontal alignment tolerance in frame units. */
  deadband?: number;
}

/**
 * Object reaching. Reference point is the user's free hand when it is visible,
 * otherwise the phone's centre reticle (user aims the phone first, then reaches).
 */
export function reachGuidance(
  target: Box | null,
  hand: Hand | null,
  config: ReachConfig = {}
): Guidance {
  const deadband = config.deadband ?? 0.075;
  const reference = hand ? 'hand' : 'reticle';

  if (!target) {
    return {
      signal: 'scan',
      intervalMs: 1100,
      intensity: 0.25,
      reference,
      instruction: 'Scanning — sweep the phone slowly',
      detail: 'Target not in view yet. Pan slowly left and right.',
    };
  }

  const name = target.tentative ? `possible ${target.label}` : target.label;
  const refX = hand ? hand.x : 0.5;
  const refY = hand ? hand.y : 0.5;
  const dx = target.x - refX;
  const dy = target.y - refY;
  const size = Math.max(target.w, target.h);
  const found = `Found ${name}`;

  const touching = hand
    ? Math.hypot(dx, dy) <= Math.max(0.08, size * 0.6)
    : Math.abs(dx) <= deadband && Math.abs(dy) <= deadband * 1.5 && size >= 0.5;

  if (touching) {
    const instruction = `Grab the ${name} now`;
    return {
      signal: 'grasp',
      intervalMs: 500,
      intensity: 1,
      reference,
      dx,
      instruction,
      notice: instruction,
      detail: hand ? `Your hand is on the ${name}.` : `The ${name} is right in front of the phone.`,
    };
  }

  if (Math.abs(dx) > deadband) {
    const m = clamp01((Math.abs(dx) - deadband) / 0.38);
    const right = dx > 0;
    const side = right ? 'right' : 'left';
    return {
      signal: right ? 'right' : 'left',
      intervalMs: Math.round(650 - m * 350),
      intensity: round2(0.55 + m * 0.45),
      reference,
      dx,
      notice: found,
      instruction: `Move ${hand ? 'hand' : 'phone'} ${side}`,
      detail: `${cap(name)} is ${pct(Math.abs(dx))}% to the ${side} of your ${
        hand ? 'hand' : 'phone centre'
      }.`,
    };
  }

  const closeness = hand ? clamp01(1 - Math.hypot(dx, dy) / 0.6) : clamp01((size - 0.08) / 0.42);
  return {
    signal: 'aligned',
    intervalMs: Math.round(650 - closeness * 450),
    intensity: round2(0.4 + closeness * 0.45),
    reference,
    dx,
    notice: found,
    instruction: `Centred on ${name} — reach forward`,
    detail: 'Ticks speed up as you get closer.',
  };
}

export interface WalkConfig {
  /** Centre closeness at which the user is steered around an obstacle. */
  obstacle?: number;
  /** Closeness treated as "immediate". */
  stop?: number;
}

const HAZARDS: Record<Hazard, { title: string; alert: string; detail: string }> = {
  traffic: {
    title: 'STOP — traffic ahead',
    alert: 'Stop! Traffic ahead.',
    detail: 'A vehicle or roadway is directly ahead. Do not step forward.',
  },
  'drop-off': {
    title: 'STOP — drop-off ahead',
    alert: 'Stop! Drop-off or stairs ahead.',
    detail: 'The ground drops away ahead. Stop and check with your cane.',
  },
  wall: {
    title: 'STOP — wall ahead',
    alert: 'Stop! Wall ahead.',
    detail: 'A wall or barrier is right in front of you. Turn to find an open path.',
  },
  blocked: {
    title: 'STOP — path blocked',
    alert: 'Stop! Path blocked.',
    detail: 'Every direction ahead is blocked. Turn slowly to scan for an opening.',
  },
};

/** Default mode: path finding and obstruction avoidance with emergency stops. */
export function walkGuidance(c: Corridors, config: WalkConfig = {}): Guidance {
  const obstacle = config.obstacle ?? 0.45;
  const stopAt = config.stop ?? 0.78;

  if (c.obscured) {
    return {
      signal: 'scan',
      intervalMs: 1500,
      intensity: 0.3,
      instruction: 'Camera blocked or too dark',
      detail: 'Point the phone forward with the camera uncovered.',
      notice: 'Camera blocked. Point the phone forward.',
    };
  }

  const blocked =
    c.center >= stopAt && c.left >= obstacle * 1.15 && c.right >= obstacle * 1.15;
  const hazard: Hazard | null = c.hazard ?? (blocked ? 'blocked' : null);
  const label = c.nearest ? ` (${c.nearest})` : '';

  if (hazard) {
    const t = HAZARDS[hazard];
    return {
      signal: 'stop',
      intervalMs: 280,
      intensity: 1,
      hazard,
      alert: t.alert,
      instruction: t.title + (hazard === 'traffic' || hazard === 'blocked' ? label : ''),
      detail: t.detail,
    };
  }

  if (c.center >= obstacle) {
    const urgency = clamp01((c.center - obstacle) / (1 - obstacle));
    const right = c.right <= c.left;
    const open = pct(1 - (right ? c.right : c.left));
    return {
      signal: right ? 'right' : 'left',
      intervalMs: Math.round(620 - urgency * 340),
      intensity: round2(0.6 + urgency * 0.4),
      instruction: `Veer ${right ? 'right' : 'left'} — obstacle ahead${label}`,
      detail: `${right ? 'Right' : 'Left'} side is clearer (${open}% open).`,
    };
  }

  if (c.left >= stopAt && c.right < obstacle) {
    return {
      signal: 'right',
      intervalMs: 600,
      intensity: 0.65,
      instruction: 'Nudge right — obstacle on your left',
      detail: 'Something is close on your left side.',
    };
  }

  if (c.right >= stopAt && c.left < obstacle) {
    return {
      signal: 'left',
      intervalMs: 600,
      intensity: 0.65,
      instruction: 'Nudge left — obstacle on your right',
      detail: 'Something is close on your right side.',
    };
  }

  return {
    signal: 'clear',
    intervalMs: 1200,
    intensity: 0.3,
    instruction: 'Path clear — walk forward',
    detail: 'No obstacles in the centre of your path.',
  };
}

export const PAUSED_GUIDANCE: Guidance = {
  signal: 'none',
  intervalMs: 1000,
  intensity: 0,
  instruction: 'Paused',
  detail: 'Double tap anywhere, or tap with two fingers, to resume.',
};
