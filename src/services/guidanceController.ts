export type HapticSignalType =
  | 'idle'
  | 'scanning'
  | 'move-right' // 1 vibrate
  | 'move-left' // 2 vibrates
  | 'aligned' // steady proximity heartbeat
  | 'grasp-now' // 3 rapid clicks (target reached!)
  | 'clear-path' // walking path ahead is clear
  | 'stop-hazard'; // heavy continuous buzz (obstacle dead ahead)

export type ReferenceSource = 'phone-reticle' | 'free-hand';

export interface NormalizedBox {
  /** Normalized center X in camera frame [0.0 = left edge .. 1.0 = right edge] */
  x: number;
  /** Normalized center Y in camera frame [0.0 = top edge .. 1.0 = bottom edge] */
  y: number;
  /** Normalized width [0.0 .. 1.0] */
  width: number;
  /** Normalized height [0.0 .. 1.0] */
  height: number;
  label: string;
  confidence: number;
}

export interface HandDetection {
  /** Normalized palm/index-finger point X [0.0 .. 1.0] */
  x: number;
  /** Normalized palm/index-finger point Y [0.0 .. 1.0] */
  y: number;
  /** Apparent hand span in normalized frame units (larger = closer to camera) */
  span: number;
  confidence: number;
}

export type CriticalHazardType =
  | 'none'
  | 'wall'
  | 'hole-dropoff'
  | 'traffic-road'
  | 'blocked-path';

export interface CorridorObstacles {
  /** Closeness of obstacles in Left third [0.0 = clear .. 1.0 = immediate hazard] */
  left: number;
  /** Closeness of obstacles in Center corridor [0.0 = clear .. 1.0 = immediate hazard] */
  center: number;
  /** Closeness of obstacles in Right third [0.0 = clear .. 1.0 = immediate hazard] */
  right: number;
  /** Nearest detected obstacle label in center, if any */
  nearestLabel?: string;
  /** Critical threat classification requiring immediate stop */
  criticalHazard?: CriticalHazardType;
}

export interface GuidanceDecision {
  signal: HapticSignalType;
  /** Number of vibration pulses: 1 = Right, 2 = Left, 3 = Grasp Confirm, 4 = Emergency Stop Alarm, 0 = other */
  pulseCount: 0 | 1 | 2 | 3 | 4;
  /** Recommended repeat interval in ms (smaller = more urgent or closer to target) */
  repeatIntervalMs: number;
  /** Intensity [0.0 .. 1.0] */
  intensity: number;
  /** Reference used in Reach mode ('phone-reticle' or 'free-hand') */
  referenceSource: ReferenceSource;
  /** Horizontal error Δx = x_target - x_reference (-0.5 .. +0.5). Positive = target is to the right */
  deltaX: number;
  /** Vertical error Δy = y_target - y_reference (-0.5 .. +0.5) */
  deltaY: number;
  /** Estimated distance in meters (approximate from monocular scale/depth) */
  estimatedDistanceM: number;
  /** Concise human-readable instruction */
  instruction: string;
  /** Detailed subtitle explaining why this signal is firing */
  detail: string;
  /** Critical hazard type if an emergency stop is active */
  criticalHazard?: CriticalHazardType;
  /** Urgent spoken alert for screen-free emergency notification */
  urgentVoiceAlert?: string;
}

export interface ReachControllerConfig {
  /** Horizontal alignment deadband in normalized screen coordinates (default 0.075 = ±7.5%) */
  deadbandX?: number;
  /** Distance threshold in meters (or normalized proximity) to trigger Grasp Confirm */
  graspDistanceM?: number;
}

export interface WalkControllerConfig {
  /** Center closeness threshold that triggers left/right steering (default 0.45) */
  obstacleThreshold?: number;
  /** Closeness threshold across all corridors that triggers hard stop (default 0.78) */
  stopThreshold?: number;
}

/**
 * Computes the hybrid reaching guidance decision:
 * - Stage A (No free hand in view): Uses the phone center reticle (0.5, 0.5) to help the user aim the camera directly at the target object (e.g. fork).
 * - Stage B (Free hand detected in view): Automatically switches reference to the user's hand and guides the hand left (2 vibrates) or right (1 vibrate) onto the target!
 */
export function computeReachGuidance(
  target: NormalizedBox | null,
  hand: HandDetection | null,
  config: ReachControllerConfig = {}
): GuidanceDecision {
  const deadbandX = config.deadbandX ?? 0.075;
  const graspDistanceM = config.graspDistanceM ?? 0.18;

  if (!target) {
    return {
      signal: 'scanning',
      pulseCount: 0,
      repeatIntervalMs: 1100,
      intensity: 0.25,
      referenceSource: hand ? 'free-hand' : 'phone-reticle',
      deltaX: 0,
      deltaY: 0,
      estimatedDistanceM: 1.0,
      instruction: 'Scanning — Pan phone slowly',
      detail: 'Target not in camera view yet. Slowly sweep phone across table or room.',
    };
  }

  const referenceSource: ReferenceSource = hand ? 'free-hand' : 'phone-reticle';
  const refX = hand ? hand.x : 0.5;
  const refY = hand ? hand.y : 0.5;

  // Positive deltaX means the target object is to the RIGHT of the hand (or phone center)
  // Negative deltaX means the target object is to the LEFT of the hand (or phone center)
  const deltaX = target.x - refX;
  const deltaY = target.y - refY;
  const radialError = Math.hypot(deltaX, deltaY);

  // Estimate distance from apparent bounding box size and hand-to-target 2D distance
  const apparentSize = Math.max(target.width, target.height);
  const rawDistanceM = Math.max(0.1, Math.min(2.0, 0.22 / Math.max(0.08, apparentSize)));

  // If free hand is visible, factor in 2D proximity between hand and target box
  const effectiveDistanceM = hand
    ? Math.max(0.08, radialError * 0.9 + Math.max(0, rawDistanceM - 0.25) * 0.4)
    : rawDistanceM;

  // Check if hand (or phone pointer when very close) overlaps the target grasp zone
  const isWithinGrasp =
    Math.abs(deltaX) <= deadbandX &&
    Math.abs(deltaY) <= deadbandX * 1.4 &&
    (effectiveDistanceM <= graspDistanceM ||
      (hand !== null && radialError <= Math.max(0.08, Math.max(target.width, target.height) * 0.65)));

  if (isWithinGrasp) {
    return {
      signal: 'grasp-now',
      pulseCount: 3,
      repeatIntervalMs: 500,
      intensity: 1.0,
      referenceSource,
      deltaX,
      deltaY,
      estimatedDistanceM: Number(effectiveDistanceM.toFixed(2)),
      instruction: `Reach & Grab ${target.label.toUpperCase()} Now!`,
      detail:
        referenceSource === 'free-hand'
          ? `Your hand is directly on the ${target.label} (3 rapid clicks).`
          : `Phone is centered and close to ${target.label} (3 rapid clicks).`,
    };
  }

  // Lateral guidance: 1 vibrate = Move Right, 2 vibrates = Move Left
  if (Math.abs(deltaX) > deadbandX) {
    const magnitude = Math.min(1.0, (Math.abs(deltaX) - deadbandX) / 0.38);
    // Faster repetition as error is larger (280ms urgent -> 650ms gentle nudge)
    const repeatIntervalMs = Math.round(650 - magnitude * 350);
    const intensity = Number((0.55 + magnitude * 0.45).toFixed(2));
    const actor = referenceSource === 'free-hand' ? 'Move Hand' : 'Aim Phone';

    if (deltaX > 0) {
      // Target is to the RIGHT -> 1 vibrate
      return {
        signal: 'move-right',
        pulseCount: 1,
        repeatIntervalMs,
        intensity,
        referenceSource,
        deltaX,
        deltaY,
        estimatedDistanceM: Number(effectiveDistanceM.toFixed(2)),
        instruction: `${actor} RIGHT (1 Vibrate)`,
        detail: `${target.label} is ${Math.round(Math.abs(deltaX) * 100)}% to the right of ${
          referenceSource === 'free-hand' ? 'your hand' : 'phone center'
        }.`,
      };
    } else {
      // Target is to the LEFT -> 2 vibrates
      return {
        signal: 'move-left',
        pulseCount: 2,
        repeatIntervalMs,
        intensity,
        referenceSource,
        deltaX,
        deltaY,
        estimatedDistanceM: Number(effectiveDistanceM.toFixed(2)),
        instruction: `${actor} LEFT (2 Vibrates)`,
        detail: `${target.label} is ${Math.round(Math.abs(deltaX) * 100)}% to the left of ${
          referenceSource === 'free-hand' ? 'your hand' : 'phone center'
        }.`,
      };
    }
  }

  // Horizontally aligned within deadband! Guide forward with proximity heartbeat
  const proximityFactor = Math.max(0, Math.min(1, 1 - (effectiveDistanceM - 0.15) / 1.2));
  const repeatIntervalMs = Math.round(620 - proximityFactor * 420); // 620ms far -> 200ms close

  return {
    signal: 'aligned',
    pulseCount: 0,
    repeatIntervalMs,
    intensity: Number((0.4 + proximityFactor * 0.45).toFixed(2)),
    referenceSource,
    deltaX,
    deltaY,
    estimatedDistanceM: Number(effectiveDistanceM.toFixed(2)),
    instruction: `Aligned with ${target.label} — Reach Forward`,
    detail: `Centered on ${target.label} (~${Math.round(effectiveDistanceM * 100)} cm away). Steady pulse speeds up as you get closer.`,
  };
}

/**
 * Computes walking obstacle avoidance & critical threat guidance from Left / Center / Right corridors:
 * - Immediate Emergency Stop Alarm (rapid continuous heavy buzz + voice alert) for:
 *   1. Traffic / Road hazards ('traffic-road')
 *   2. Hole / Stairs / Drop-off ('hole-dropoff')
 *   3. Walking into a Wall / Dead-end ('wall' or all corridors blocked)
 * - 1 vibrate = Steer Right to avoid obstacle
 * - 2 vibrates = Steer Left to avoid obstacle
 */
export function computeWalkGuidance(
  corridors: CorridorObstacles,
  config: WalkControllerConfig = {}
): GuidanceDecision {
  const obstacleThreshold = config.obstacleThreshold ?? 0.45;
  const stopThreshold = config.stopThreshold ?? 0.78;

  const { left, center, right, nearestLabel, criticalHazard } = corridors;
  const hazardName = nearestLabel ? ` (${nearestLabel})` : '';
  const estimatedDistanceM = Number(Math.max(0.3, (1.0 - center) * 3.0).toFixed(2));

  // 1. Check explicit Critical Threats (Traffic/Road, Hole/Drop-off, Wall)
  if (criticalHazard === 'traffic-road') {
    return {
      signal: 'stop-hazard',
      pulseCount: 4,
      repeatIntervalMs: 260,
      intensity: 1.0,
      referenceSource: 'phone-reticle',
      deltaX: 0,
      deltaY: 0,
      estimatedDistanceM,
      criticalHazard: 'traffic-road',
      urgentVoiceAlert: `Stop immediately! Traffic or road hazard ahead${hazardName}.`,
      instruction: `🛑 STOP IMMEDIATELY — TRAFFIC / ROAD AHEAD${hazardName.toUpperCase()}`,
      detail:
        'Vehicle or active roadway detected ahead! Emergency rapid vibration active — do not step forward.',
    };
  }

  if (criticalHazard === 'hole-dropoff') {
    return {
      signal: 'stop-hazard',
      pulseCount: 4,
      repeatIntervalMs: 260,
      intensity: 1.0,
      referenceSource: 'phone-reticle',
      deltaX: 0,
      deltaY: 0,
      estimatedDistanceM,
      criticalHazard: 'hole-dropoff',
      urgentVoiceAlert: 'Stop immediately! Hole, drop-off, or stairs ahead.',
      instruction: '🛑 STOP IMMEDIATELY — HOLE / DROP-OFF AHEAD',
      detail:
        'Ground drop-off, pothole, or stairs detected in walking path! Stop and probe with cane or pan phone.',
    };
  }

  if (criticalHazard === 'wall') {
    return {
      signal: 'stop-hazard',
      pulseCount: 4,
      repeatIntervalMs: 280,
      intensity: 1.0,
      referenceSource: 'phone-reticle',
      deltaX: 0,
      deltaY: 0,
      estimatedDistanceM,
      criticalHazard: 'wall',
      urgentVoiceAlert: 'Stop immediately! Wall directly ahead.',
      instruction: '🛑 STOP IMMEDIATELY — WALL AHEAD',
      detail:
        'Walking into a wall or solid barrier right in front of you. Stop and turn 90 degrees to scan for a clear path.',
    };
  }

  // 2. Hard stop if center is critically blocked AND both sides are also tight
  if (
    center >= stopThreshold &&
    left >= obstacleThreshold * 1.15 &&
    right >= obstacleThreshold * 1.15
  ) {
    return {
      signal: 'stop-hazard',
      pulseCount: 4,
      repeatIntervalMs: 300,
      intensity: 1.0,
      referenceSource: 'phone-reticle',
      deltaX: 0,
      deltaY: 0,
      estimatedDistanceM,
      criticalHazard: 'blocked-path',
      urgentVoiceAlert: `Stop immediately! Path blocked ahead${hazardName}.`,
      instruction: `🛑 STOP IMMEDIATELY — PATH BLOCKED${hazardName.toUpperCase()}`,
      detail: 'All forward corridors blocked within safe distance. Stop and turn to find an open path.',
    };
  }

  // Center corridor has an obstacle -> steer toward the clearer side!
  if (center >= obstacleThreshold) {
    const urgency = Math.min(1.0, (center - obstacleThreshold) / (1.0 - obstacleThreshold));
    const repeatIntervalMs = Math.round(620 - urgency * 340);
    const intensity = Number((0.6 + urgency * 0.4).toFixed(2));

    // Compare right vs left obstacle closeness (lower value = more open space)
    if (right <= left) {
      return {
        signal: 'move-right',
        pulseCount: 1,
        repeatIntervalMs,
        intensity,
        referenceSource: 'phone-reticle',
        deltaX: 0.35,
        deltaY: 0,
        estimatedDistanceM,
        instruction: `Steer RIGHT (1 Vibrate) — Avoid Obstacle${hazardName}`,
        detail: `Obstacle in center path (~${estimatedDistanceM}m). Right corridor is clearer (${Math.round(
          (1 - right) * 100
        )}% open).`,
      };
    } else {
      return {
        signal: 'move-left',
        pulseCount: 2,
        repeatIntervalMs,
        intensity,
        referenceSource: 'phone-reticle',
        deltaX: -0.35,
        deltaY: 0,
        estimatedDistanceM,
        instruction: `Steer LEFT (2 Vibrates) — Avoid Obstacle${hazardName}`,
        detail: `Obstacle in center path (~${estimatedDistanceM}m). Left corridor is clearer (${Math.round(
          (1 - left) * 100
        )}% open).`,
      };
    }
  }

  // Check if user is drifting too close to a side wall/obstacle
  if (left >= stopThreshold && right < obstacleThreshold) {
    return {
      signal: 'move-right',
      pulseCount: 1,
      repeatIntervalMs: 600,
      intensity: 0.65,
      referenceSource: 'phone-reticle',
      deltaX: 0.25,
      deltaY: 0,
      estimatedDistanceM,
      instruction: 'Nudge RIGHT (1 Vibrate) — Obstacle on Left',
      detail: 'Close obstacle on your left side. Step slightly right.',
    };
  }

  if (right >= stopThreshold && left < obstacleThreshold) {
    return {
      signal: 'move-left',
      pulseCount: 2,
      repeatIntervalMs: 600,
      intensity: 0.65,
      referenceSource: 'phone-reticle',
      deltaX: -0.25,
      deltaY: 0,
      estimatedDistanceM,
      instruction: 'Nudge LEFT (2 Vibrates) — Obstacle on Right',
      detail: 'Close obstacle on your right side. Step slightly left.',
    };
  }

  return {
    signal: 'clear-path',
    pulseCount: 0,
    repeatIntervalMs: 1200,
    intensity: 0.3,
    referenceSource: 'phone-reticle',
    deltaX: 0,
    deltaY: 0,
    estimatedDistanceM,
    instruction: 'Path Ahead Clear — Walk Forward',
    detail: `Center corridor is clear (~${estimatedDistanceM}m visibility).`,
  };
}
