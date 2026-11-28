import { describe, expect, it, vi } from 'vitest';
import { Announcer } from '../core/announcer';
import { GestureRecognizer, type Clock, type Gesture } from '../core/gestures';
import { reachGuidance, walkGuidance } from '../core/guidance';
import { parseIntent } from '../core/intent';
import { GuidanceStabilizer } from '../core/stabilizer';
import type { Guidance } from '../core/types';

describe('parseIntent', () => {
  const target = (s: string) => {
    const i = parseIntent(s);
    return i.kind === 'find' ? i.target : i.kind;
  };

  it.each([
    ['I am trying to pick up a fork', 'fork'],
    ['I need to pick up a fork', 'fork'],
    ['can you help me find my keys', 'keys'],
    ['Where did I put my keys on the counter?', 'keys'],
    ['grab the water bottle please', 'water bottle'],
    ['find my pair of sunglasses', 'sunglasses'],
    ['where is my phone', 'phone'],
    ['TV remote', 'tv remote'],
    ['wallet', 'wallet'],
  ])('%s -> %s', (input, expected) => {
    expect(target(input)).toBe(expected);
  });

  it.each([
    ['pause', 'pause'],
    ['stop guidance', 'pause'],
    ['resume', 'walk'],
    ['I want to walk to the door', 'walk'],
    ['help', 'help'],
    ['hello', 'unknown'],
    ['can you', 'unknown'],
    ['pick it up', 'unknown'],
  ])('%s -> %s', (input, kind) => {
    expect(parseIntent(input).kind).toBe(kind);
  });
});

describe('reachGuidance', () => {
  const box = (x: number, y = 0.5, size = 0.15) => ({ x, y, w: size, h: size, label: 'cup', score: 0.9 });

  it('scans with no target', () => {
    expect(reachGuidance(null, null).signal).toBe('scan');
  });

  it('uses the hand as reference: target to the right -> right', () => {
    const g = reachGuidance(box(0.8), { x: 0.4, y: 0.5, span: 0.15, score: 1 });
    expect(g.signal).toBe('right');
    expect(g.reference).toBe('hand');
  });

  it('target left of the reticle -> left', () => {
    expect(reachGuidance(box(0.2), null).signal).toBe('left');
  });

  it('aligned within the deadband, grasp when the hand reaches it', () => {
    expect(reachGuidance(box(0.53), null).signal).toBe('aligned');
    expect(reachGuidance(box(0.52, 0.5), { x: 0.5, y: 0.52, span: 0.15, score: 1 }).signal).toBe('grasp');
  });

  it('labels tentative matches as possible', () => {
    const g = reachGuidance({ ...box(0.9), label: 'keys', tentative: true }, null);
    expect(g.notice).toBe('Found possible keys');
  });
});

describe('walkGuidance', () => {
  it('clear path', () => {
    expect(walkGuidance({ left: 0.1, center: 0.1, right: 0.1 }).signal).toBe('clear');
  });

  it('steers to the clearer side', () => {
    expect(walkGuidance({ left: 0.1, center: 0.6, right: 0.5 }).signal).toBe('left');
    expect(walkGuidance({ left: 0.5, center: 0.6, right: 0.1 }).signal).toBe('right');
  });

  it.each(['wall', 'drop-off', 'traffic'] as const)('stops for %s', (hazard) => {
    const g = walkGuidance({ left: 0, center: 1, right: 0, hazard });
    expect(g.signal).toBe('stop');
    expect(g.alert).toMatch(/^Stop!/);
  });

  it('stops when every direction is blocked', () => {
    expect(walkGuidance({ left: 0.8, center: 0.9, right: 0.8 }).hazard).toBe('blocked');
  });
});

const g = (signal: Guidance['signal'], extra: Partial<Guidance> = {}): Guidance => ({
  signal,
  intervalMs: 500,
  intensity: 1,
  instruction: signal,
  detail: '',
  ...extra,
});

describe('GuidanceStabilizer', () => {
  it('ignores a single-frame STOP', () => {
    const s = new GuidanceStabilizer();
    s.push(g('clear'), 0);
    expect(s.push(g('stop'), 100).signal).toBe('clear');
    expect(s.push(g('clear'), 200).signal).toBe('clear');
  });

  it('fires STOP after two frames and latches it', () => {
    const s = new GuidanceStabilizer({ hazardHoldMs: 1500 });
    s.push(g('clear'), 0);
    s.push(g('stop'), 100);
    expect(s.push(g('stop'), 200).signal).toBe('stop');
    expect(s.push(g('clear'), 300).signal).toBe('stop');
    expect(s.push(g('clear'), 1600).signal).toBe('stop');
    expect(s.push(g('clear'), 1800).signal).toBe('clear');
  });

  it('requires two frames to change direction', () => {
    const s = new GuidanceStabilizer();
    s.push(g('right'), 0);
    expect(s.push(g('left'), 100).signal).toBe('right');
    expect(s.push(g('left'), 200).signal).toBe('left');
  });
});

describe('Announcer', () => {
  it('repeats hazard alerts and speaks notices once', () => {
    const a = new Announcer({ alertRepeatMs: 4000, noticeCooldownMs: 5000 });
    const stop = g('stop', { hazard: 'wall', alert: 'Stop! Wall ahead.' });
    expect(a.next(stop, 0)).toBe('Stop! Wall ahead.');
    expect(a.next(stop, 1000)).toBeNull();
    expect(a.next(stop, 4100)).toBe('Stop! Wall ahead.');

    const found = g('right', { notice: 'Found cup' });
    expect(a.next(found, 5000)).toBe('Found cup');
    expect(a.next(found, 5100)).toBeNull();
    expect(a.next(g('scan'), 5200)).toBeNull();
    expect(a.next(found, 6000)).toBeNull();
    expect(a.next(g('scan'), 6100)).toBeNull();
    expect(a.next(found, 11000)).toBe('Found cup');
  });
});

describe('GestureRecognizer', () => {
  function setup() {
    vi.useFakeTimers();
    const clock: Clock = {
      set: (fn, ms) => setTimeout(fn, ms) as unknown as number,
      clear: (id) => clearTimeout(id),
      now: () => Date.now(),
    };
    const out: Gesture[] = [];
    const r = new GestureRecognizer((x) => out.push(x), clock);
    const tap = (fingers = 1) => {
      for (let f = 1; f <= fingers; f++) r.touchStart(f);
      vi.advanceTimersByTime(60);
      r.touchEnd(0);
      vi.advanceTimersByTime(80);
    };
    return { r, out, tap };
  }

  it('single, double and triple taps', () => {
    const { out, tap } = setup();
    tap();
    vi.advanceTimersByTime(400);
    tap();
    tap();
    vi.advanceTimersByTime(400);
    tap();
    tap();
    tap();
    expect(out).toEqual(['tap-1', 'tap-2', 'tap-3']);
    vi.useRealTimers();
  });

  it('multi-finger taps', () => {
    const { out, tap } = setup();
    tap(2);
    tap(3);
    expect(out).toEqual(['tap-2', 'tap-3']);
    vi.useRealTimers();
  });

  it('hold for push-to-talk', () => {
    const { r, out } = setup();
    r.touchStart(1);
    vi.advanceTimersByTime(400);
    expect(out).toEqual(['hold-start']);
    vi.advanceTimersByTime(2000);
    r.touchEnd(0);
    vi.advanceTimersByTime(500);
    expect(out).toEqual(['hold-start', 'hold-end']);
    vi.useRealTimers();
  });
});
