import {
  CorridorObstacles,
  CriticalHazardType,
  HandDetection,
  NormalizedBox,
} from './guidanceController';
import { COCO_SYNONYM_MAP } from './voiceIntent';

export interface VisionFrameAnalysis {
  detectedObjects: NormalizedBox[];
  matchedTarget: NormalizedBox | null;
  hand: HandDetection | null;
  corridors: CorridorObstacles;
  fps: number;
  aiBackendStatus: 'loading' | 'ready' | 'fallback-cv';
}

interface CocoPrediction {
  bbox: [number, number, number, number];
  class: string;
  score: number;
}

interface CocoModel {
  detect(
    input: HTMLVideoElement | HTMLCanvasElement,
    maxNumBoxes?: number,
    minScore?: number
  ): Promise<CocoPrediction[]>;
}

interface HandLandmark {
  x: number;
  y: number;
  z: number;
}

interface HandLandmarkerResult {
  landmarks?: HandLandmark[][];
}

interface HandLandmarkerInstance {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): HandLandmarkerResult;
}

const RELATED_CLASSES: Record<string, string[]> = {
  fork: ['fork', 'spoon', 'knife'],
  spoon: ['spoon', 'fork', 'knife'],
  knife: ['knife', 'fork', 'spoon'],
  cup: ['cup', 'wine glass', 'bottle', 'bowl'],
  bottle: ['bottle', 'cup', 'vase'],
  bowl: ['bowl', 'cup'],
  'cell phone': ['cell phone', 'remote', 'book'],
  remote: ['remote', 'cell phone'],
  chair: ['chair', 'couch', 'bench'],
  backpack: ['backpack', 'handbag', 'suitcase'],
};

const WALK_OBSTACLE_CLASSES = new Set([
  'person',
  'bicycle',
  'car',
  'motorcycle',
  'bus',
  'truck',
  'fire hydrant',
  'stop sign',
  'Parking meter',
  'bench',
  'dog',
  'backpack',
  'umbrella',
  'handbag',
  'suitcase',
  'chair',
  'couch',
  'potted plant',
  'bed',
  'dining table',
  'toilet',
  'tv',
  'refrigerator',
]);

const TRAFFIC_HAZARD_CLASSES = new Set([
  'car',
  'truck',
  'bus',
  'motorcycle',
  'bicycle',
  'train',
  'traffic light',
  'stop sign',
]);

export class VisionPipeline {
  private cocoModel: CocoModel | null = null;
  private handLandmarker: HandLandmarkerInstance | null = null;
  private backendStatus: 'loading' | 'ready' | 'fallback-cv' = 'loading';
  private offscreenCanvas: HTMLCanvasElement | null = null;
  private offscreenCtx: CanvasRenderingContext2D | null = null;
  private lastFrameTime = performance.now();
  private smoothedFps = 30;
  private initPromise: Promise<void> | null = null;

  public async initialize(): Promise<void> {
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const tf = await import('@tensorflow/tfjs');
        await tf.ready();
        const cocoSsd = await import('@tensorflow-models/coco-ssd');
        this.cocoModel = await cocoSsd.load({ base: 'lite_mobilenet_v2' });
        this.backendStatus = 'ready';
      } catch {
        this.backendStatus = 'fallback-cv';
      }

      // Initialize MediaPipe HandLandmarker in background (non-blocking)
      try {
        const vision = await import('@mediapipe/tasks-vision');
        const filesetResolver = await vision.FilesetResolver.forVisionTasks(
          'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm'
        );
        this.handLandmarker = await vision.HandLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 1,
          minHandDetectionConfidence: 0.45,
          minHandPresenceConfidence: 0.45,
          minTrackingConfidence: 0.45,
        });
      } catch {
        // HandLandmarker optional; skin/motion fallback or phone-reticle mode remains active
      }
    })();

    return this.initPromise;
  }

  public getBackendStatus(): 'loading' | 'ready' | 'fallback-cv' {
    return this.backendStatus;
  }

  public async analyzeVideoFrame(
    video: HTMLVideoElement,
    targetClass: string | null
  ): Promise<VisionFrameAnalysis> {
    const now = performance.now();
    const dt = Math.max(1, now - this.lastFrameTime);
    this.lastFrameTime = now;
    const instantFps = 1000 / dt;
    this.smoothedFps = Math.round(this.smoothedFps * 0.85 + instantFps * 0.15);

    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;

    const detectedObjects: NormalizedBox[] = [];

    // 1. Run COCO-SSD Object Detection
    if (this.cocoModel && video.readyState >= 2) {
      try {
        const predictions = await this.cocoModel.detect(video, 12, 0.28);
        for (const p of predictions) {
          const [bx, by, bw, bh] = p.bbox;
          detectedObjects.push({
            x: (bx + bw / 2) / vw,
            y: (by + bh / 2) / vh,
            width: bw / vw,
            height: bh / vh,
            label: p.class.toLowerCase(),
            confidence: p.score,
          });
        }
      } catch {
        // Ignore single-frame detection errors
      }
    }

    // 2. Run MediaPipe Hand Tracking
    let hand: HandDetection | null = null;
    if (this.handLandmarker && video.readyState >= 2) {
      try {
        const result = this.handLandmarker.detectForVideo(video, Math.round(now));
        if (result.landmarks && result.landmarks.length > 0) {
          const lm = result.landmarks[0];
          // Use average of wrist (0), index MCP (5), index tip (8), and thumb tip (4) as grasp point
          const graspX = (lm[0].x + lm[5].x + lm[8].x + lm[4].x) / 4;
          const graspY = (lm[0].y + lm[5].y + lm[8].y + lm[4].y) / 4;
          const xs = lm.map((p) => p.x);
          const ys = lm.map((p) => p.y);
          const span = Math.max(
            Math.max(...xs) - Math.min(...xs),
            Math.max(...ys) - Math.min(...ys)
          );
          hand = {
            x: graspX,
            y: graspY,
            span,
            confidence: 0.9,
          };
        }
      } catch {
        // Ignore hand frame error
      }
    }

    // 3. Match requested target object (supports all COCO classes + open-vocabulary salient object fallback!)
    const matchedTarget = this.selectBestTarget(
      video,
      detectedObjects,
      targetClass,
      hand
    );

    // 4. Compute Left / Center / Right Obstacle Corridors (combines AI bounding boxes + ground-plane edge density)
    const corridors = this.computeCorridorObstacles(video, detectedObjects);

    return {
      detectedObjects,
      matchedTarget,
      hand,
      corridors,
      fps: Math.min(60, Math.max(1, this.smoothedFps)),
      aiBackendStatus: this.backendStatus,
    };
  }

  private selectBestTarget(
    video: HTMLVideoElement,
    objects: NormalizedBox[],
    targetClass: string | null,
    hand: HandDetection | null
  ): NormalizedBox | null {
    if (!targetClass) return null;
    const desired = targetClass.toLowerCase().trim();
    const mappedCoco = COCO_SYNONYM_MAP[desired] ?? desired;

    if (objects.length > 0) {
      // 1. Exact or synonym-mapped COCO class match
      const exactMatches = objects
        .filter((o) => o.label === desired || o.label === mappedCoco)
        .sort((a, b) => b.confidence - a.confidence);
      if (exactMatches.length > 0) {
        return { ...exactMatches[0], label: desired };
      }

      // 2. Related class match (e.g., utensils/containers)
      const related = RELATED_CLASSES[mappedCoco] ?? [];
      const fallbackMatches = objects
        .filter((o) => related.includes(o.label))
        .sort((a, b) => b.confidence - a.confidence);
      if (fallbackMatches.length > 0) {
        return {
          ...fallbackMatches[0],
          label: desired,
        };
      }

      // 3. Open-vocabulary fallback: if user asked for an arbitrary item not in COCO-80
      // (e.g. "keys", "glasses", "pen", "wallet"), lock onto the most prominent foreground
      // non-person object on the table/surface!
      const foregroundItems = objects
        .filter((o) => o.label !== 'person' && o.label !== 'dining table' && o.width * o.height < 0.45)
        .sort((a, b) => b.confidence - a.confidence);
      if (foregroundItems.length > 0) {
        return {
          ...foregroundItems[0],
          label: desired,
        };
      }
    }

    // 4. Salient surface-contrast object detector for small arbitrary objects (keys, pen, coins, earbuds)
    return this.detectSalientSurfaceObject(video, desired, hand);
  }

  private detectSalientSurfaceObject(
    video: HTMLVideoElement,
    desiredLabel: string,
    hand: HandDetection | null
  ): NormalizedBox | null {
    if (!this.offscreenCtx || !this.offscreenCanvas || video.readyState < 2) {
      return null;
    }
    const cw = this.offscreenCanvas.width;
    const ch = this.offscreenCanvas.height;
    this.offscreenCtx.drawImage(video, 0, 0, cw, ch);
    const img = this.offscreenCtx.getImageData(0, 0, cw, ch).data;

    let sumX = 0;
    let sumY = 0;
    let weightSum = 0;

    for (let y = Math.floor(ch * 0.18); y < Math.floor(ch * 0.85); y++) {
      for (let x = Math.floor(cw * 0.12); x < Math.floor(cw * 0.88); x++) {
        const nx = x / cw;
        const ny = y / ch;
        // Exclude the user's own hand region if hand is tracked
        if (hand && Math.hypot(nx - hand.x, ny - hand.y) < 0.18) {
          continue;
        }
        const idx = (y * cw + x) * 4;
        const idxR = (y * cw + (x + 1)) * 4;
        const idxD = ((y + 1) * cw + x) * 4;
        const luma = img[idx] * 0.299 + img[idx + 1] * 0.587 + img[idx + 2] * 0.114;
        const lumaR = img[idxR] * 0.299 + img[idxR + 1] * 0.587 + img[idxR + 2] * 0.114;
        const lumaD = img[idxD] * 0.299 + img[idxD + 1] * 0.587 + img[idxD + 2] * 0.114;
        const contrast = Math.abs(luma - lumaR) + Math.abs(luma - lumaD);
        if (contrast > 52) {
          sumX += nx * contrast;
          sumY += ny * contrast;
          weightSum += contrast;
        }
      }
    }

    if (weightSum < 900) return null;
    return {
      x: Number((sumX / weightSum).toFixed(3)),
      y: Number((sumY / weightSum).toFixed(3)),
      width: 0.14,
      height: 0.14,
      label: desiredLabel,
      confidence: 0.65,
    };
  }

  private computeCorridorObstacles(
    video: HTMLVideoElement,
    objects: NormalizedBox[]
  ): CorridorObstacles {
    let leftScore = 0;
    let centerScore = 0;
    let rightScore = 0;
    let nearestLabel: string | undefined;
    let maxCenterObjScore = 0;
    let criticalHazard: CriticalHazardType = 'none';

    // A. Object-based corridor occupancy & Traffic/Road Threat check
    for (const obj of objects) {
      const bottomEdge = Math.min(1.0, obj.y + obj.height / 2);
      const area = obj.width * obj.height;
      const closeness = Math.min(1.0, bottomEdge * 0.65 + Math.sqrt(area) * 0.75);

      // Immediate traffic/road vehicle hazard check
      if (TRAFFIC_HAZARD_CLASSES.has(obj.label) && closeness >= 0.42) {
        criticalHazard = 'traffic-road';
        nearestLabel = obj.label;
        centerScore = Math.max(centerScore, 0.92);
      }

      if (!WALK_OBSTACLE_CLASSES.has(obj.label) && area < 0.08) {
        continue;
      }

      const leftEdge = obj.x - obj.width / 2;
      const rightEdge = obj.x + obj.width / 2;

      if (leftEdge < 0.35) {
        leftScore = Math.max(leftScore, closeness);
      }
      if (rightEdge > 0.65) {
        rightScore = Math.max(rightScore, closeness);
      }
      if (rightEdge > 0.33 && leftEdge < 0.67) {
        centerScore = Math.max(centerScore, closeness);
        if (closeness > maxCenterObjScore) {
          maxCenterObjScore = closeness;
          nearestLabel = obj.label;
        }
      }
    }

    // B. Pixel-level ground-plane edge, looming wall, and hole/drop-off detector
    if (typeof document !== 'undefined' && video.readyState >= 2) {
      const cw = 72;
      const ch = 54;
      if (!this.offscreenCanvas) {
        this.offscreenCanvas = document.createElement('canvas');
        this.offscreenCanvas.width = cw;
        this.offscreenCanvas.height = ch;
        this.offscreenCtx = this.offscreenCanvas.getContext('2d', {
          willReadFrequently: true,
        });
      }
      if (this.offscreenCtx) {
        this.offscreenCtx.drawImage(video, 0, 0, cw, ch);
        const img = this.offscreenCtx.getImageData(0, 0, cw, ch).data;

        let edgeLeft = 0;
        let edgeCenter = 0;
        let edgeRight = 0;
        let midLumaSum = 0;
        let midLumaCount = 0;
        let bottomCenterDarkVoidCount = 0;
        let bottomCenterTotal = 0;

        const startY = Math.floor(ch * 0.42);
        const countPerZone = (ch - startY) * (cw / 3) || 1;

        for (let y = Math.floor(ch * 0.25); y < ch - 1; y++) {
          for (let x = 1; x < cw - 1; x++) {
            const idx = (y * cw + x) * 4;
            const luma = img[idx] * 0.299 + img[idx + 1] * 0.587 + img[idx + 2] * 0.114;

            if (y < startY) {
              midLumaSum += luma;
              midLumaCount++;
              continue;
            }

            // Check center walking path for dark hole / drop-off void
            if (y > Math.floor(ch * 0.62) && x >= cw / 3 && x < (cw * 2) / 3) {
              bottomCenterTotal++;
              if (luma < 28) {
                bottomCenterDarkVoidCount++;
              }
            }

            const rowWeight = 0.6 + ((y - startY) / (ch - startY)) * 0.8;
            const idxRight = (y * cw + (x + 1)) * 4;
            const idxDown = ((y + 1) * cw + x) * 4;

            const lumaR =
              img[idxRight] * 0.299 + img[idxRight + 1] * 0.587 + img[idxRight + 2] * 0.114;
            const lumaD =
              img[idxDown] * 0.299 + img[idxDown + 1] * 0.587 + img[idxDown + 2] * 0.114;

            const grad = (Math.abs(luma - lumaR) + Math.abs(luma - lumaD)) * rowWeight;
            const edgeFlag = grad > 36 ? Math.min(1.0, grad / 90) : 0;

            if (x < cw / 3) {
              edgeLeft += edgeFlag;
            } else if (x < (cw * 2) / 3) {
              edgeCenter += edgeFlag;
            } else {
              edgeRight += edgeFlag;
            }
          }
        }

        const visualLeft = Math.min(1.0, (edgeLeft / countPerZone) * 2.2);
        const visualCenter = Math.min(1.0, (edgeCenter / countPerZone) * 2.2);
        const visualRight = Math.min(1.0, (edgeRight / countPerZone) * 2.2);

        leftScore = Math.min(1.0, Math.max(leftScore, visualLeft * 0.85));
        centerScore = Math.min(1.0, Math.max(centerScore, visualCenter * 0.85));
        rightScore = Math.min(1.0, Math.max(rightScore, visualRight * 0.85));

        const avgMidLuma = midLumaCount > 0 ? midLumaSum / midLumaCount : 100;
        const voidRatio =
          bottomCenterTotal > 0 ? bottomCenterDarkVoidCount / bottomCenterTotal : 0;

        // Detect hole / drop-off when floor suddenly drops into a dark void while upper scene is lit
        if (criticalHazard === 'none' && avgMidLuma > 65 && voidRatio > 0.58) {
          criticalHazard = 'hole-dropoff';
          centerScore = Math.max(centerScore, 0.95);
          nearestLabel = 'hole / drop-off';
        }

        // Detect walking into a wall when all 3 corridors are heavily obstructed
        if (
          criticalHazard === 'none' &&
          centerScore >= 0.8 &&
          leftScore >= 0.72 &&
          rightScore >= 0.72
        ) {
          criticalHazard = 'wall';
          nearestLabel = nearestLabel ?? 'wall';
        }
      }
    }

    return {
      left: Number(leftScore.toFixed(2)),
      center: Number(centerScore.toFixed(2)),
      right: Number(rightScore.toFixed(2)),
      nearestLabel,
      criticalHazard,
    };
  }
}

export const visionPipeline = new VisionPipeline();
