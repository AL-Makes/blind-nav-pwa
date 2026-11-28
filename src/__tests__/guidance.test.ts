import { describe, expect, it } from 'vitest';
import { parseVoiceIntent } from '../services/voiceIntent';
import {
  computeReachGuidance,
  computeWalkGuidance,
} from '../services/guidanceController';

describe('Voice Intent Parser', () => {
  it('parses "I am trying to pick up a fork" into reach mode for fork', () => {
    const res = parseVoiceIntent('I am trying to pick up a fork');
    expect(res.mode).toBe('reach');
    expect(res.targetObject).toBe('fork');
    expect(res.spokenConfirmation).toContain('1 vibrate means move right');
    expect(res.spokenConfirmation).toContain('2 vibrates means move left');
  });

  it('parses any open-ended object command (not just kitchen utensils)', () => {
    const keysRes = parseVoiceIntent('Where did I put my keys on the counter');
    expect(keysRes.mode).toBe('reach');
    expect(keysRes.targetObject).toBe('keys');

    const glassesRes = parseVoiceIntent('I am trying to pick up my sunglasses');
    expect(glassesRes.mode).toBe('reach');
    expect(glassesRes.targetObject).toBe('sunglasses');

    const doorknobRes = parseVoiceIntent('Help me find the doorknob');
    expect(doorknobRes.mode).toBe('reach');
    expect(doorknobRes.targetObject).toBe('doorknob');
  });

  it('parses walking obstacle avoidance commands', () => {
    const res = parseVoiceIntent('Help me walk forward and avoid obstacles');
    expect(res.mode).toBe('walk');
    expect(res.targetObject).toBeNull();
  });
});

describe('Hybrid Reach Guidance Controller (1 Vibrate = Right, 2 Vibrates = Left)', () => {
  it('triggers 1 vibrate (move-right) when fork is to the right of the reaching hand', () => {
    const decision = computeReachGuidance(
      { x: 0.78, y: 0.5, width: 0.12, height: 0.12, label: 'fork', confidence: 0.9 },
      { x: 0.35, y: 0.5, span: 0.15, confidence: 0.9 }
    );
    expect(decision.signal).toBe('move-right');
    expect(decision.pulseCount).toBe(1);
    expect(decision.referenceSource).toBe('free-hand');
    expect(decision.instruction).toContain('1 Vibrate');
  });

  it('triggers 2 vibrates (move-left) when fork is to the left of the reaching hand', () => {
    const decision = computeReachGuidance(
      { x: 0.22, y: 0.5, width: 0.12, height: 0.12, label: 'fork', confidence: 0.9 },
      { x: 0.65, y: 0.5, span: 0.15, confidence: 0.9 }
    );
    expect(decision.signal).toBe('move-left');
    expect(decision.pulseCount).toBe(2);
    expect(decision.referenceSource).toBe('free-hand');
    expect(decision.instruction).toContain('2 Vibrates');
  });

  it('uses phone center reticle (0.5, 0.5) when free hand is not in camera view', () => {
    const decision = computeReachGuidance(
      { x: 0.82, y: 0.5, width: 0.12, height: 0.12, label: 'fork', confidence: 0.9 },
      null
    );
    expect(decision.referenceSource).toBe('phone-reticle');
    expect(decision.signal).toBe('move-right');
    expect(decision.pulseCount).toBe(1);
  });

  it('triggers grasp-now (3 clicks) when hand overlaps target fork', () => {
    const decision = computeReachGuidance(
      { x: 0.52, y: 0.48, width: 0.16, height: 0.16, label: 'fork', confidence: 0.95 },
      { x: 0.5, y: 0.5, span: 0.2, confidence: 0.95 }
    );
    expect(decision.signal).toBe('grasp-now');
    expect(decision.pulseCount).toBe(3);
  });
});

describe('Walking Obstacle Avoidance Controller', () => {
  it('steers RIGHT (1 vibrate) when center is blocked and right corridor is clearer', () => {
    const decision = computeWalkGuidance({
      left: 0.72,
      center: 0.65,
      right: 0.18,
      nearestLabel: 'rock',
    });
    expect(decision.signal).toBe('move-right');
    expect(decision.pulseCount).toBe(1);
  });

  it('steers LEFT (2 vibrates) when center is blocked and left corridor is clearer', () => {
    const decision = computeWalkGuidance({
      left: 0.15,
      center: 0.68,
      right: 0.75,
      nearestLabel: 'chair',
    });
    expect(decision.signal).toBe('move-left');
    expect(decision.pulseCount).toBe(2);
  });

  it('triggers stop-hazard when all three forward corridors are blocked', () => {
    const decision = computeWalkGuidance({
      left: 0.82,
      center: 0.88,
      right: 0.84,
    });
    expect(decision.signal).toBe('stop-hazard');
    expect(decision.pulseCount).toBe(4);
  });

  it('triggers immediate emergency stop-hazard for wall, hole-dropoff, and traffic-road threats', () => {
    const wallDecision = computeWalkGuidance({
      left: 0.85,
      center: 0.92,
      right: 0.85,
      criticalHazard: 'wall',
    });
    expect(wallDecision.signal).toBe('stop-hazard');
    expect(wallDecision.criticalHazard).toBe('wall');
    expect(wallDecision.instruction).toContain('WALL AHEAD');

    const holeDecision = computeWalkGuidance({
      left: 0.2,
      center: 0.95,
      right: 0.2,
      criticalHazard: 'hole-dropoff',
    });
    expect(holeDecision.signal).toBe('stop-hazard');
    expect(holeDecision.criticalHazard).toBe('hole-dropoff');
    expect(holeDecision.instruction).toContain('HOLE / DROP-OFF');

    const trafficDecision = computeWalkGuidance({
      left: 0.4,
      center: 0.95,
      right: 0.4,
      nearestLabel: 'car',
      criticalHazard: 'traffic-road',
    });
    expect(trafficDecision.signal).toBe('stop-hazard');
    expect(trafficDecision.criticalHazard).toBe('traffic-road');
    expect(trafficDecision.instruction).toContain('TRAFFIC / ROAD');
  });

  it('defaults to walk path-finding mode when no command or "done" is given, and pauses on "pause"', () => {
    expect(parseVoiceIntent('').mode).toBe('walk');
    expect(parseVoiceIntent('done').mode).toBe('walk');
    expect(parseVoiceIntent('pause').mode).toBe('idle');
  });
});
