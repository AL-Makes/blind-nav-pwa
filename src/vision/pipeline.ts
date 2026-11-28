import type { Box, Corridors, Hand } from '../core/types';
import { analyzeCorridors, findSalientObject, selectTarget, toLuma } from './analysis';
import type { ResolvedTarget } from './labels';

type CocoModel = {
  detect(input: HTMLVideoElement, maxBoxes?: number, minScore?: number): Promise<
    { bbox: [number, number, number, number]; class: string; score: number }[]
  >;
};
type HandModel = {
  detectForVideo(video: HTMLVideoElement, ts: number): { landmarks: { x: number; y: number }[][]; handedness?: { score: number }[][] };
};

export interface Frame {
  boxes: Box[];
  target: Box | null;
  hand: Hand | null;
  corridors: Corridors;
}

export type LoadState = 'idle' | 'loading' | 'ready' | 'error';

const LUMA_W = 160;
const LUMA_H = 120;
const EMA = 0.55;
const MAX_MISSES = 3;

const smooth = <T extends { x: number; y: number }>(prev: T | null, next: T): T =>
  prev ? { ...next, x: prev.x + (next.x - prev.x) * EMA, y: prev.y + (next.y - prev.y) * EMA } : next;

export class VisionPipeline {
  state: LoadState = 'idle';
  error = '';
  private coco: CocoModel | null = null;
  private hands: HandModel | null = null;
  private loading: Promise<void> | null = null;
  private busy = false;
  private canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
  private lastTarget: Box | null = null;
  private targetMisses = 0;
  private lastHand: Hand | null = null;
  private lastTs = 0;

  load(onState?: (s: LoadState) => void): Promise<void> {
    if (this.loading) return this.loading;
    this.state = 'loading';
    onState?.(this.state);
    this.loading = (async () => {
      try {
        const tf = await import('@tensorflow/tfjs');
        await tf.ready();
        const cocoSsd = await import('@tensorflow-models/coco-ssd');
        this.coco = (await cocoSsd.load({ base: 'lite_mobilenet_v2' })) as unknown as CocoModel;
      } catch (e) {
        this.error = `Object detector failed: ${(e as Error).message}`;
      }
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const files = await vision.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        const make = (delegate: 'GPU' | 'CPU') =>
          vision.HandLandmarker.createFromOptions(files, {
            baseOptions: {
              modelAssetPath:
                'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
              delegate,
            },
            runningMode: 'VIDEO',
            numHands: 1,
            minHandDetectionConfidence: 0.45,
            minHandPresenceConfidence: 0.45,
            minTrackingConfidence: 0.45,
          });
        const withTimeout = <T,>(p: Promise<T>, ms: number) =>
          Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);
        this.hands = (await withTimeout(make('GPU'), 10000).catch(() => make('CPU'))) as unknown as HandModel;
      } catch (e) {
        this.error ||= `Hand tracker failed: ${(e as Error).message}`;
      }
      this.state = this.coco || this.hands ? 'ready' : 'error';
      onState?.(this.state);
    })();
    return this.loading;
  }

  resetTracking(): void {
    this.lastTarget = null;
    this.lastHand = null;
    this.targetMisses = 0;
  }

  /** Returns null while a previous frame is still being processed. */
  async analyze(video: HTMLVideoElement, query: ResolvedTarget | null): Promise<Frame | null> {
    if (this.busy || video.readyState < 2 || !video.videoWidth) return null;
    this.busy = true;
    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const luma = this.readLuma(video);

      let boxes: Box[] = [];
      if (this.coco) {
        const preds = await this.coco.detect(video, 12, 0.4);
        boxes = preds.map((p) => ({
          x: (p.bbox[0] + p.bbox[2] / 2) / vw,
          y: (p.bbox[1] + p.bbox[3] / 2) / vh,
          w: p.bbox[2] / vw,
          h: p.bbox[3] / vh,
          label: p.class,
          score: p.score,
        }));
      }

      const corridors = luma ? analyzeCorridors(luma, LUMA_W, LUMA_H, boxes) : { left: 0, center: 0, right: 0 };

      if (!query) {
        return { boxes, target: null, hand: null, corridors };
      }

      const hand = this.detectHand(video);
      // Known objects (and the person holding the phone) are excluded from the saliency search,
      // except large surfaces like tables that unknown items usually sit on.
      const exclude = boxes.filter((b) => b.label !== 'dining table' && b.label !== 'bed' && b.label !== 'couch');
      const raw = selectTarget(query, boxes, () =>
        luma ? findSalientObject(luma, LUMA_W, LUMA_H, query.label, exclude, hand) : null
      );

      let target: Box | null;
      if (raw) {
        target = smooth(this.lastTarget, raw);
        this.targetMisses = 0;
      } else if (this.lastTarget && ++this.targetMisses <= MAX_MISSES) {
        target = this.lastTarget;
      } else {
        target = null;
      }
      this.lastTarget = target;
      return { boxes, target, hand, corridors };
    } finally {
      this.busy = false;
    }
  }

  private detectHand(video: HTMLVideoElement): Hand | null {
    if (!this.hands) return null;
    let ts = performance.now();
    if (ts <= this.lastTs) ts = this.lastTs + 1;
    this.lastTs = ts;
    try {
      const res = this.hands.detectForVideo(video, ts);
      const lm = res.landmarks?.[0];
      if (!lm?.length) {
        this.lastHand = null;
        return null;
      }
      const palm = [0, 5, 9, 13, 17].map((i) => lm[i]).filter(Boolean);
      const x = palm.reduce((s, p) => s + p.x, 0) / palm.length;
      const y = palm.reduce((s, p) => s + p.y, 0) / palm.length;
      const xs = lm.map((p) => p.x);
      const ys = lm.map((p) => p.y);
      const span = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
      const hand = smooth(this.lastHand, { x, y, span, score: res.handedness?.[0]?.[0]?.score ?? 0.8 });
      this.lastHand = hand;
      return hand;
    } catch {
      return null;
    }
  }

  private readLuma(video: HTMLVideoElement): Uint8Array | null {
    if (!this.ctx) {
      this.canvas =
        typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(LUMA_W, LUMA_H)
          : Object.assign(document.createElement('canvas'), { width: LUMA_W, height: LUMA_H });
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as
        | CanvasRenderingContext2D
        | OffscreenCanvasRenderingContext2D
        | null;
    }
    if (!this.ctx) return null;
    this.ctx.drawImage(video, 0, 0, LUMA_W, LUMA_H);
    return toLuma(this.ctx.getImageData(0, 0, LUMA_W, LUMA_H).data, LUMA_W, LUMA_H);
  }
}
