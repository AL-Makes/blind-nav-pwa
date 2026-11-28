import { useEffect, useRef, useState, useCallback } from 'react';
import {
  GuidanceMode,
  parseVoiceIntent,
  speakFeedback,
} from './services/voiceIntent';
import {
  CorridorObstacles,
  GuidanceDecision,
  HandDetection,
  NormalizedBox,
  computeReachGuidance,
  computeWalkGuidance,
} from './services/guidanceController';
import { hapticEngine } from './services/hapticEngine';
import { visionPipeline } from './services/visionEngine';
import { EyesFreeGesture, EyesFreeGestureRecognizer } from './services/gestureController';

type InputSourceMode = 'camera' | 'simulator';

interface SpeechRecognitionEventLike {
  results: {
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

export function App() {
  // Default state when no command is given: Always active Path Finding & Obstruction Avoidance ('walk')
  const [mode, setMode] = useState<GuidanceMode>('walk');
  const [targetClass, setTargetClass] = useState<string>('fork');
  const [targetLabel, setTargetLabel] = useState<string>('Fork');
  const [sourceMode, setSourceMode] = useState<InputSourceMode>('camera');
  const [cameraActive, setCameraActive] = useState<boolean>(false);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [lastSpokenCommand, setLastSpokenCommand] = useState<string>(
    'Default: Path Finding & Obstruction Guard'
  );
  const [lastGestureBadge, setLastGestureBadge] = useState<string>(
    'Hold Anywhere = Speak • 2 Taps = Pause • 3 Taps = Walk Mode'
  );
  const [pulseFlash, setPulseFlash] = useState<boolean>(false);
  const [aiStatus, setAiStatus] = useState<'loading' | 'ready' | 'fallback-cv'>('loading');
  const [showDevTools, setShowDevTools] = useState<boolean>(false);
  const [manualCommandText, setManualCommandText] = useState<string>('');

  // Simulator state for desktop/dev testing
  const [simTargetPos, setSimTargetPos] = useState<{ x: number; y: number }>({ x: 0.76, y: 0.44 });
  const [simHandEnabled, setSimHandEnabled] = useState<boolean>(true);
  const [simHandPos, setSimHandPos] = useState<{ x: number; y: number }>({ x: 0.34, y: 0.62 });
  const [simCorridors, setSimCorridors] = useState<CorridorObstacles>({
    left: 0.72,
    center: 0.64,
    right: 0.16,
    nearestLabel: 'rock',
    criticalHazard: 'none',
  });

  const [decision, setDecision] = useState<GuidanceDecision>(() =>
    computeWalkGuidance({
      left: 0.72,
      center: 0.64,
      right: 0.16,
      nearestLabel: 'rock',
      criticalHazard: 'none',
    })
  );

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const decisionRef = useRef<GuidanceDecision>(decision);
  const modeRef = useRef<GuidanceMode>(mode);
  const lastVoiceAlertTimeRef = useRef<number>(0);

  decisionRef.current = decision;
  modeRef.current = mode;

  useEffect(() => {
    visionPipeline.initialize().then(() => {
      setAiStatus(visionPipeline.getBackendStatus());
    });
  }, []);

  const startRearCamera = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setSourceMode('simulator');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 640 },
          height: { ideal: 480 },
        },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCameraActive(true);
      setSourceMode('camera');
    } catch {
      setCameraActive(false);
      setSourceMode('simulator');
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    startRearCamera();
    return () => {
      stopCamera();
    };
  }, [startRearCamera, stopCamera]);

  // Process any spoken command (open-ended object or navigation mode)
  const applySpokenCommand = useCallback((transcript: string) => {
    hapticEngine.initFromUserGesture();
    setLastSpokenCommand(transcript);
    const parsed = parseVoiceIntent(transcript);
    setMode(parsed.mode);
    if (parsed.targetObject) {
      setTargetClass(parsed.targetObject);
      setTargetLabel(parsed.displayLabel);
    }
    speakFeedback(parsed.spokenConfirmation, 'assertive');
  }, []);

  // Start listening when user holds finger anywhere on screen
  const startHoldListening = useCallback(() => {
    hapticEngine.initFromUserGesture();
    hapticEngine.trigger('aligned', 0.7);
    setIsListening(true);
    setLastGestureBadge('🎙️ Holding: Speak Command Now...');

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      speakFeedback('Listening. Say what you want to locate or pick up.', 'assertive');
      return;
    }

    try {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
      const recognition = new SpeechRec();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        const spokenText = event.results?.[0]?.[0]?.transcript ?? '';
        setIsListening(false);
        if (spokenText) {
          applySpokenCommand(spokenText);
        }
      };

      recognition.onerror = () => {
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setIsListening(false);
    }
  }, [applySpokenCommand]);

  const stopHoldListening = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setIsListening(false);
    setLastGestureBadge('Hold Anywhere = Speak • 2 Taps = Pause • 3 Taps = Walk Mode');
  }, []);

  // Handle all full-screen eyes-free gestures
  const handleEyesFreeGesture = useCallback(
    (gesture: EyesFreeGesture) => {
      hapticEngine.initFromUserGesture();
      if (!streamRef.current && sourceMode === 'camera') {
        startRearCamera();
      }

      switch (gesture) {
        case 'hold-start':
          startHoldListening();
          break;

        case 'hold-end':
          stopHoldListening();
          break;

        case 'single-tap': {
          // 1 Tap = Speak current status & guidance aloud
          setLastGestureBadge('👆 1 Tap: Spoken Status Readout');
          const cur = decisionRef.current;
          speakFeedback(`${cur.instruction}. ${cur.detail}`, 'assertive');
          break;
        }

        case 'double-tap': {
          // 2 Taps (or 2-Finger Tap) = Toggle Pause / Resume Navigation
          if (modeRef.current === 'idle') {
            setMode('walk');
            setLastGestureBadge('✌️ 2 Taps: Navigation Resumed');
            setLastSpokenCommand('Resumed Path Finding');
            hapticEngine.trigger('aligned', 0.8);
            speakFeedback('Navigation resumed. Path finding active.', 'assertive');
          } else {
            setMode('idle');
            setLastGestureBadge('✌️ 2 Taps: Navigation Paused');
            setLastSpokenCommand('Navigation Paused');
            speakFeedback('Navigation paused. Double tap anywhere to resume.', 'assertive');
          }
          break;
        }

        case 'triple-tap': {
          // 3 Taps (or 3-Finger Tap) = Return to Default Path Finding & Obstruction Guard
          setMode('walk');
          setLastGestureBadge('🤟 3 Taps: Default Path Finding Mode');
          setLastSpokenCommand('Default: Path Finding & Obstruction Guard');
          hapticEngine.trigger('grasp-now', 0.9);
          speakFeedback(
            'Default path finding and obstruction avoidance active.',
            'assertive'
          );
          break;
        }
      }
    },
    [startHoldListening, stopHoldListening, sourceMode, startRearCamera]
  );

  const gestureRecognizerRef = useRef<EyesFreeGestureRecognizer | null>(null);
  if (!gestureRecognizerRef.current) {
    gestureRecognizerRef.current = new EyesFreeGestureRecognizer({
      onGesture: (g) => handleEyesFreeGesture(g),
    });
  }
  useEffect(() => {
    gestureRecognizerRef.current = new EyesFreeGestureRecognizer({
      onGesture: (g) => handleEyesFreeGesture(g),
    });
  }, [handleEyesFreeGesture]);

  // Periodic Haptic Feedback Loop
  useEffect(() => {
    if (mode === 'idle' || isListening) return;
    let timerId: number;
    let cancelled = false;

    const tickHaptic = () => {
      if (cancelled) return;
      const current = decisionRef.current;
      if (current.signal !== 'idle') {
        hapticEngine.trigger(current.signal, current.intensity);
        setPulseFlash(true);
        window.setTimeout(() => {
          if (!cancelled) setPulseFlash(false);
        }, 140);
      }
      const nextDelay = Math.max(180, current.repeatIntervalMs || 550);
      timerId = window.setTimeout(tickHaptic, nextDelay);
    };

    timerId = window.setTimeout(tickHaptic, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [mode, isListening]);

  // Real-time Vision & HUD rendering loop
  useEffect(() => {
    let animId = 0;
    let isCancelled = false;

    const renderLoop = async () => {
      if (isCancelled) return;

      let activeTarget: NormalizedBox | null = null;
      let activeHand: HandDetection | null = null;
      let activeCorridors: CorridorObstacles = simCorridors;

      if (sourceMode === 'camera' && cameraActive && videoRef.current) {
        const analysis = await visionPipeline.analyzeVideoFrame(videoRef.current, targetClass);
        setAiStatus(analysis.aiBackendStatus);
        activeTarget = analysis.matchedTarget;
        activeHand = analysis.hand;
        activeCorridors = analysis.corridors;
      } else {
        activeTarget = {
          x: simTargetPos.x,
          y: simTargetPos.y,
          width: 0.15,
          height: 0.15,
          label: targetClass,
          confidence: 0.98,
        };
        activeHand = simHandEnabled
          ? {
              x: simHandPos.x,
              y: simHandPos.y,
              span: 0.18,
              confidence: 0.96,
            }
          : null;
      }

      let nextDecision: GuidanceDecision;
      if (mode === 'idle') {
        nextDecision = {
          signal: 'idle',
          pulseCount: 0,
          repeatIntervalMs: 1000,
          intensity: 0,
          referenceSource: 'phone-reticle',
          deltaX: 0,
          deltaY: 0,
          estimatedDistanceM: 0,
          instruction: '⏸️ Navigation Paused',
          detail: 'Double-tap anywhere (or tap with 2 fingers) to resume path finding.',
        };
      } else if (mode === 'reach') {
        nextDecision = computeReachGuidance(activeTarget, activeHand);
      } else {
        nextDecision = computeWalkGuidance(activeCorridors);
      }

      if (
        mode !== 'idle' &&
        !isListening &&
        nextDecision.signal === 'stop-hazard' &&
        nextDecision.urgentVoiceAlert
      ) {
        const nowMs = Date.now();
        if (nowMs - lastVoiceAlertTimeRef.current > 3800) {
          lastVoiceAlertTimeRef.current = nowMs;
          speakFeedback(nextDecision.urgentVoiceAlert, 'assertive');
        }
      }

      setDecision(nextDecision);

      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          drawGuidanceHUD(ctx, canvas.width, canvas.height, {
            mode,
            sourceMode,
            targetLabel,
            target: activeTarget,
            hand: activeHand,
            corridors: activeCorridors,
            decision: nextDecision,
          });
        }
      }

      animId = window.setTimeout(renderLoop, sourceMode === 'camera' ? 90 : 50);
    };

    renderLoop();
    return () => {
      isCancelled = true;
      window.clearTimeout(animId);
    };
  }, [
    mode,
    sourceMode,
    cameraActive,
    targetClass,
    targetLabel,
    simTargetPos,
    simHandEnabled,
    simHandPos,
    simCorridors,
    isListening,
  ]);

  return (
    <div className="app-shell">
      {/* FULL-SCREEN EYES-FREE TOUCHPAD SURFACE */}
      <main
        className={`eyes-free-surface signal-${decision.signal} ${
          isListening ? 'listening-active' : ''
        } ${pulseFlash ? 'pulse-active' : ''}`}
        role="button"
        tabIndex={0}
        aria-label="Full screen gesture pad. Press and hold anywhere to speak a command. Double tap or two finger tap to pause or resume. Triple tap or three finger tap for default walking mode. Single tap to hear status."
        onTouchStart={(e) => {
          gestureRecognizerRef.current?.handleTouchStart(e.touches.length);
        }}
        onTouchEnd={(e) => {
          gestureRecognizerRef.current?.handleTouchEnd(e.touches.length);
        }}
        onTouchCancel={() => {
          gestureRecognizerRef.current?.handleCancel();
        }}
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('.dev-drawer')) return;
          if ('ontouchstart' in window) return;
          gestureRecognizerRef.current?.handleTouchStart(1);
        }}
        onMouseUp={(e) => {
          if ((e.target as HTMLElement).closest('.dev-drawer')) return;
          if ('ontouchstart' in window) return;
          gestureRecognizerRef.current?.handleTouchEnd(0);
        }}
      >
        {/* Background Live Camera + Guidance HUD */}
        <div className="viewport-backdrop">
          <video
            ref={videoRef}
            className="camera-video"
            playsInline
            muted
            style={{ display: sourceMode === 'camera' && cameraActive ? 'block' : 'none' }}
          />
          <canvas ref={canvasRef} width={480} height={360} className="hud-canvas" />
        </div>

        {/* High-Contrast Eyes-Free Status Overlay */}
        <div className="surface-overlay">
          <header className="top-status-row">
            <span className="mode-badge">
              {mode === 'walk'
                ? '🚶 PATH & HAZARD GUARD'
                : mode === 'reach'
                ? `🎯 LOCATING: ${targetLabel.toUpperCase()}`
                : '⏸️ PAUSED'}
            </span>
            <span className="ai-badge">
              {sourceMode === 'camera' && cameraActive
                ? aiStatus === 'ready'
                  ? '🟢 Live Camera AI'
                  : '🟢 Live Camera CV'
                : '🎛️ Sim View'}
            </span>
          </header>

          {/* Center Tactile Signal Readout */}
          <div className="center-readout" aria-live="assertive">
            <div className="pulse-dots-large" aria-hidden="true">
              {isListening ? (
                <span className="mic-pulse-ring">🎙️</span>
              ) : (
                <>
                  {decision.pulseCount === 1 && <span className="pulse-orb right-orb" />}
                  {decision.pulseCount === 2 && (
                    <>
                      <span className="pulse-orb left-orb" />
                      <span className="pulse-orb left-orb" />
                    </>
                  )}
                  {decision.pulseCount === 3 && (
                    <>
                      <span className="pulse-orb grasp-orb" />
                      <span className="pulse-orb grasp-orb" />
                      <span className="pulse-orb grasp-orb" />
                    </>
                  )}
                  {decision.pulseCount === 4 && (
                    <>
                      <span className="pulse-orb stop-orb" />
                      <span className="pulse-orb stop-orb" />
                      <span className="pulse-orb stop-orb" />
                      <span className="pulse-orb stop-orb" />
                    </>
                  )}
                </>
              )}
            </div>

            <div className="primary-instruction">
              {isListening ? 'Listening — Speak Your Command...' : decision.instruction}
            </div>
            <div className="secondary-detail">
              {isListening
                ? 'Say anything to find or pick up (e.g. "I am trying to pick up my keys")'
                : decision.detail}
            </div>
            <div className="spoken-transcript-pill">
              🎙️ &ldquo;{lastSpokenCommand}&rdquo;
            </div>
          </div>

          {/* Eyes-Free Gesture Guide Footer */}
          <footer className="gesture-guide-card">
            <div className="gesture-feedback-line">{lastGestureBadge}</div>
            <div className="gesture-legend-grid">
              <div className="gesture-item">
                <strong>HOLD ANYWHERE</strong>
                <span>Speak Any Command</span>
              </div>
              <div className="gesture-item">
                <strong>2 TAPS / 2-FINGER</strong>
                <span>{mode === 'idle' ? 'Resume Guidance' : 'Pause Guidance'}</span>
              </div>
              <div className="gesture-item">
                <strong>3 TAPS / 3-FINGER</strong>
                <span>Default Walk Guard</span>
              </div>
              <div className="gesture-item">
                <strong>1 TAP</strong>
                <span>Speak Status Aloud</span>
              </div>
            </div>
          </footer>
        </div>
      </main>

      {/* Collapsible Developer / Simulator Bar for Testing on PC */}
      <aside className="dev-drawer">
        <button
          type="button"
          className="dev-drawer-toggle"
          onClick={() => setShowDevTools((v) => !v)}
        >
          {showDevTools ? '▼ Hide Simulator & Test Controls' : '▲ Simulator & Test Controls (Dev)'}
        </button>

        {showDevTools && (
          <div className="dev-drawer-body">
            <form
              style={{ display: 'flex', gap: '6px' }}
              onSubmit={(e) => {
                e.preventDefault();
                if (manualCommandText.trim()) {
                  applySpokenCommand(manualCommandText.trim());
                  setManualCommandText('');
                }
              }}
            >
              <input
                type="text"
                value={manualCommandText}
                onChange={(e) => setManualCommandText(e.target.value)}
                placeholder="Simulate voice: e.g. 'pick up my sunglasses' or 'find doorknob'"
                style={{
                  flex: 1,
                  padding: '8px 10px',
                  borderRadius: '8px',
                  border: '1px solid rgba(148,163,184,0.35)',
                  background: '#0f172a',
                  color: '#f8fafc',
                  fontSize: '0.8rem',
                }}
              />
              <button type="submit" className="test-pulse-btn">
                Send
              </button>
            </form>

            {mode === 'walk' ? (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() =>
                    setSimCorridors({
                      left: 0.72,
                      center: 0.64,
                      right: 0.16,
                      nearestLabel: 'rock',
                      criticalHazard: 'none',
                    })
                  }
                >
                  🪨 Steer Right (1x)
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() =>
                    setSimCorridors({
                      left: 0.14,
                      center: 0.66,
                      right: 0.76,
                      nearestLabel: 'obstacle',
                      criticalHazard: 'none',
                    })
                  }
                >
                  🪑 Steer Left (2x)
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() =>
                    setSimCorridors({
                      left: 0.12,
                      center: 0.1,
                      right: 0.15,
                      criticalHazard: 'none',
                    })
                  }
                >
                  ✅ Clear Path
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  style={{ borderColor: '#f43f5e', color: '#fda4af' }}
                  onClick={() => {
                    lastVoiceAlertTimeRef.current = 0;
                    setSimCorridors({
                      left: 0.88,
                      center: 0.94,
                      right: 0.86,
                      nearestLabel: 'wall',
                      criticalHazard: 'wall',
                    });
                  }}
                >
                  🧱 Wall (STOP!)
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  style={{ borderColor: '#f43f5e', color: '#fda4af' }}
                  onClick={() => {
                    lastVoiceAlertTimeRef.current = 0;
                    setSimCorridors({
                      left: 0.35,
                      center: 0.96,
                      right: 0.35,
                      nearestLabel: 'hole',
                      criticalHazard: 'hole-dropoff',
                    });
                  }}
                >
                  🕳️ Hole (STOP!)
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  style={{ borderColor: '#f43f5e', color: '#fda4af' }}
                  onClick={() => {
                    lastVoiceAlertTimeRef.current = 0;
                    setSimCorridors({
                      left: 0.65,
                      center: 0.95,
                      right: 0.7,
                      nearestLabel: 'car',
                      criticalHazard: 'traffic-road',
                    });
                  }}
                >
                  🚗 Traffic (STOP!)
                </button>
              </div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() => {
                    setSimHandPos({ x: 0.68, y: 0.55 });
                    setSimTargetPos({ x: 0.24, y: 0.45 });
                  }}
                >
                  👈 Object Left (2x)
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() => {
                    setSimHandPos({ x: 0.5, y: 0.58 });
                    setSimTargetPos({ x: 0.5, y: 0.35 });
                  }}
                >
                  🎯 Aligned
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() => {
                    setSimHandPos({ x: 0.28, y: 0.55 });
                    setSimTargetPos({ x: 0.76, y: 0.45 });
                  }}
                >
                  👉 Object Right (1x)
                </button>
                <button
                  type="button"
                  className="test-pulse-btn"
                  onClick={() => setSimHandEnabled((v) => !v)}
                >
                  {simHandEnabled ? '✋ Hand ON' : '📱 Reticle'}
                </button>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

function drawGuidanceHUD(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: {
    mode: GuidanceMode;
    sourceMode: InputSourceMode;
    targetLabel: string;
    target: NormalizedBox | null;
    hand: HandDetection | null;
    corridors: CorridorObstacles;
    decision: GuidanceDecision;
  }
) {
  ctx.clearRect(0, 0, w, h);

  if (state.sourceMode === 'simulator') {
    ctx.fillStyle = '#060a12';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y < h; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
  }

  if (state.mode === 'walk') {
    const zones = [
      { name: 'LEFT (2x)', val: state.corridors.left, x0: 0, x1: w / 3 },
      { name: 'CENTER', val: state.corridors.center, x0: w / 3, x1: (w * 2) / 3 },
      { name: 'RIGHT (1x)', val: state.corridors.right, x0: (w * 2) / 3, x1: w },
    ];

    for (const z of zones) {
      const zw = z.x1 - z.x0;
      const barH = Math.max(18, z.val * (h * 0.55));
      const isDanger = z.val >= 0.45;
      ctx.fillStyle = isDanger ? 'rgba(244, 63, 94, 0.25)' : 'rgba(34, 197, 94, 0.16)';
      ctx.fillRect(z.x0 + 6, h - barH - 8, zw - 12, barH);
    }
    return;
  }

  if (state.mode === 'reach') {
    const refX = (state.hand ? state.hand.x : 0.5) * w;
    const refY = (state.hand ? state.hand.y : 0.5) * h;

    ctx.strokeStyle = state.hand ? '#38bdf8' : '#94a3b8';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(refX, refY, 20, 0, Math.PI * 2);
    ctx.stroke();

    if (state.target) {
      const tx = state.target.x * w;
      const ty = state.target.y * h;
      const tw = Math.max(48, state.target.width * w);
      const th = Math.max(48, state.target.height * h);

      ctx.strokeStyle =
        state.decision.signal === 'move-right'
          ? '#22c55e'
          : state.decision.signal === 'move-left'
          ? '#facc15'
          : '#38bdf8';
      ctx.lineWidth = 4;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(refX, refY);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 3;
      ctx.strokeRect(tx - tw / 2, ty - th / 2, tw, th);
    }
  }
}
