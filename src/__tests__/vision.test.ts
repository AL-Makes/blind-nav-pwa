import { describe, expect, it } from 'vitest';
import { analyzeCorridors, findSalientObject, selectTarget } from '../vision/analysis';
import { resolveTarget } from '../vision/labels';

const W = 160;
const H = 120;

function frame(fn: (x: number, y: number) => number): Uint8Array {
  const l = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) l[y * W + x] = fn(x, y);
  return l;
}

// Mild texture so the scene isn't mistaken for a featureless wall.
const scene = (x: number, y: number) => 110 + ((x * 7 + y * 13) % 23);

describe('resolveTarget', () => {
  it('maps synonyms and head nouns', () => {
    expect(resolveTarget('coffee mug').coco).toBe('cup');
    expect(resolveTarget('water bottle').coco).toBe('bottle');
    expect(resolveTarget('tv remote').coco).toBe('remote');
    expect(resolveTarget('forks').coco).toBe('fork');
  });

  it('keeps unknown objects unknown instead of guessing', () => {
    expect(resolveTarget('keys').coco).toBeNull();
    expect(resolveTarget('glasses').coco).toBeNull();
    expect(resolveTarget('reading glasses').coco).toBeNull();
  });
});

describe('analyzeCorridors', () => {
  it('flags a dark/covered camera as obscured', () => {
    expect(analyzeCorridors(frame(() => 5), W, H, []).obscured).toBe(true);
  });

  it('textured open scene is clear', () => {
    const c = analyzeCorridors(frame(scene), W, H, []);
    expect(c.hazard).toBeNull();
    expect(c.center).toBeLessThan(0.45);
  });

  it('detects a drop-off: dark bottom-centre under a bright scene', () => {
    const c = analyzeCorridors(frame((x, y) => (y > H * 0.7 && x > W * 0.25 && x < W * 0.75 ? 10 : scene(x, y))), W, H, []);
    expect(c.hazard).toBe('drop-off');
  });

  it('detects a featureless wall filling the view', () => {
    expect(analyzeCorridors(frame(() => 140), W, H, []).hazard).toBe('wall');
  });

  it('detects traffic from a vehicle in the centre', () => {
    const car = { x: 0.5, y: 0.6, w: 0.5, h: 0.5, label: 'car', score: 0.8 };
    const c = analyzeCorridors(frame(scene), W, H, [car]);
    expect(c.hazard).toBe('traffic');
    expect(c.nearest).toBe('car');
  });

  it('puts a nearby chair in the right corridor', () => {
    const chair = { x: 0.85, y: 0.7, w: 0.25, h: 0.55, label: 'chair', score: 0.8 };
    const c = analyzeCorridors(frame(scene), W, H, [chair]);
    expect(c.right).toBeGreaterThan(0.45);
    expect(c.left).toBeLessThan(0.45);
  });
});

describe('findSalientObject', () => {
  const plain = (x: number, y: number) => 120 + ((x + y) % 3);
  const withPatch = (x: number, y: number) =>
    x > 110 && x < 130 && y > 30 && y < 50 ? ((x + y) % 2 ? 250 : 20) : plain(x, y);

  it('finds a high-contrast patch on a plain background', () => {
    const b = findSalientObject(frame(withPatch), W, H, 'keys');
    expect(b).not.toBeNull();
    expect(b!.x).toBeGreaterThan(0.65);
    expect(b!.x).toBeLessThan(0.85);
    expect(b!.y).toBeLessThan(0.45);
    expect(b!.tentative).toBe(true);
  });

  it('returns nothing on a uniform scene', () => {
    expect(findSalientObject(frame(plain), W, H, 'keys')).toBeNull();
  });

  it('ignores the area around the hand', () => {
    const hand = { x: 0.75, y: 0.33, span: 0.2, score: 1 };
    expect(findSalientObject(frame(withPatch), W, H, 'keys', [], hand)).toBeNull();
  });
});

describe('selectTarget', () => {
  const boxes = [
    { x: 0.2, y: 0.5, w: 0.1, h: 0.1, label: 'bottle', score: 0.9 },
    { x: 0.7, y: 0.5, w: 0.1, h: 0.1, label: 'laptop', score: 0.9 },
  ];
  const none = () => null;

  it('never snaps to an unrelated object', () => {
    expect(selectTarget(resolveTarget('fork'), boxes, none)).toBeNull();
  });

  it('accepts a related class as tentative', () => {
    const t = selectTarget(resolveTarget('mug'), boxes, none);
    expect(t?.x).toBe(0.2);
    expect(t?.tentative).toBe(true);
    expect(t?.label).toBe('mug');
  });

  it('uses saliency for unknown objects', () => {
    const salient = { x: 0.5, y: 0.5, w: 0.1, h: 0.1, label: 'keys', score: 0.5, tentative: true };
    expect(selectTarget(resolveTarget('keys'), boxes, () => salient)).toBe(salient);
  });
});
