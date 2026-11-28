import { useCallback, useEffect, useRef, useState } from 'react';
import { Announcer } from '../core/announcer';
import { GestureRecognizer, type Gesture } from '../core/gestures';
import { PAUSED_GUIDANCE, reachGuidance, walkGuidance } from '../core/guidance';
import { HELP_SPEECH, parseIntent } from '../core/intent';
import { GuidanceStabilizer } from '../core/stabilizer';
import type { Box, Guidance, Mode } from '../core/types';
import { startRearCamera, stopStream, WakeLockKeeper } from '../platform/device';
import { Haptics, HapticScheduler } from '../platform/haptics';
import { Listener, speak, speechRecognitionSupported, stopSpeaking, unlockSpeech } from '../platform/speech';
import { resolveTarget, type ResolvedTarget } from '../vision/labels';
import { VisionPipeline, type LoadState } from '../vision/pipeline';
import { DEFAULT_SIM, DevPanel, type SimState } from './DevPanel';
import { drawHud, signalColor, type HudFrame } from './hud';

const LOOP_MS = 100;
const WELCOME =
  'Haptic Guide is on and guarding your path. Point the phone where you are walking. ' +
  'Hold the screen to give a command. Say help to hear all gestures.';

const INITIAL: Guidance = {
  signal: 'none',
  intervalMs: 1000,
  intensity: 0,
  instruction: 'Starting…',
  detail: '',
};

function simFrame(sim: SimState, mode: Mode, query: ResolvedTarget | null): HudFrame {
  const target: Box | null =
    mode === 'reach' && query && sim.targetVisible
      ? { x: sim.targetX, y: sim.targetY, w: sim.targetSize, h: sim.targetSize, label: query.label, score: 1, tentative: !query.coco }
      : null;
  return {
    boxes: [],
    target,
    hand: mode === 'reach' && sim.handVisible ? { x: sim.handX, y: sim.handY, span: 0.15, score: 1 } : null,
    corridors: { left: sim.left, center: sim.center, right: sim.right, hazard: sim.hazard || null },
  };
}

export function App() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const svc = useRef<{
    haptics: Haptics;
    scheduler: HapticScheduler;
    stabilizer: GuidanceStabilizer;
    announcer: Announcer;
    pipeline: VisionPipeline;
    wake: WakeLockKeeper;
  }>(null as never);
  if (!svc.current) {
    const haptics = new Haptics();
    svc.current = {
      haptics,
      scheduler: new HapticScheduler(haptics),
      stabilizer: new GuidanceStabilizer(),
      announcer: new Announcer(),
      pipeline: new VisionPipeline(),
      wake: new WakeLockKeeper(),
    };
  }

  const [started, setStarted] = useState(false);
  const [activeMode, setActiveMode] = useState<'walk' | 'reach'>('walk');
  const [paused, setPaused] = useState(false);
  const [query, setQuery] = useState<ResolvedTarget | null>(null);
  const [guidance, setGuidance] = useState<Guidance>(INITIAL);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [modelState, setModelState] = useState<LoadState>('idle');
  const [cameraError, setCameraError] = useState('');
  const [devOpen, setDevOpen] = useState(false);
  const [sim, setSim] = useState<SimState>(DEFAULT_SIM);

  const mode: Mode = paused ? 'paused' : activeMode;
  const live = useRef({ mode, query, sim, listening, guidance });
  live.current = { mode, query, sim, listening, guidance };

  const say = useCallback((text: string, urgent = false) => speak(text, { urgent }), []);

  const ensureCamera = useCallback(() => {
    const video = videoRef.current;
    const alive = streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live');
    if (!video || alive) return;
    startRearCamera(video)
      .then((s) => {
        streamRef.current = s;
        setCameraError('');
      })
      .catch((e: Error) => {
        setCameraError(e.message || 'Camera unavailable');
        say('I cannot open the camera. Please allow camera access.');
      });
  }, [say]);

  const switchMode = useCallback((next: 'walk' | 'reach', target: ResolvedTarget | null) => {
    const { stabilizer, announcer, pipeline } = svc.current;
    stabilizer.reset();
    announcer.reset();
    pipeline.resetTracking();
    setActiveMode(next);
    setQuery(target);
    setPaused(false);
  }, []);

  const runCommand = useCallback(
    (text: string) => {
      setHeard(text);
      const intent = parseIntent(text);
      switch (intent.kind) {
        case 'find':
          switchMode('reach', resolveTarget(intent.target));
          break;
        case 'walk':
          switchMode('walk', null);
          break;
        case 'pause':
          setPaused(true);
          break;
        case 'help':
        case 'unknown':
          break;
      }
      say(intent.speech);
    },
    [say, switchMode]
  );

  const runCommandRef = useRef(runCommand);
  runCommandRef.current = runCommand;

  const listenerRef = useRef<Listener | null>(null);
  if (!listenerRef.current) {
    listenerRef.current = new Listener(
      (text) => {
        setListening(false);
        svc.current.scheduler.setMuted(false);
        if (text) runCommandRef.current(text);
        else speak("I didn't hear anything. Hold the screen and speak.");
      },
      (message) => {
        setListening(false);
        svc.current.scheduler.setMuted(false);
        speak(message);
      }
    );
  }

  const onGesture = useCallback(
    (g: Gesture) => {
      const { scheduler, haptics } = svc.current;
      const listener = listenerRef.current!;
      switch (g) {
        case 'hold-start':
          stopSpeaking();
          scheduler.setMuted(true);
          haptics.play('aligned', 1);
          if (listener.start()) setListening(true);
          else scheduler.setMuted(false);
          break;
        case 'hold-end':
          listener.stop();
          break;
        case 'tap-1': {
          const cur = live.current.guidance;
          say(cur.instruction.replace(/—/g, ','));
          break;
        }
        case 'tap-2': {
          const wasPaused = live.current.mode === 'paused';
          setPaused(!wasPaused);
          say(wasPaused ? 'Resumed.' : 'Paused. Double tap to resume.');
          break;
        }
        case 'tap-3':
          switchMode('walk', null);
          say('Walking mode. Guarding your path.');
          break;
      }
    },
    [say, switchMode]
  );

  // Whole-screen gesture surface (non-passive so iOS doesn't scroll/zoom/select).
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el || !started) return;
    const recognizer = new GestureRecognizer((g) => onGestureRef.current(g));
    const start = (e: TouchEvent) => {
      e.preventDefault();
      recognizer.touchStart(e.touches.length);
    };
    const end = (e: TouchEvent) => {
      e.preventDefault();
      svc.current.haptics.touchTick();
      ensureCameraRef.current();
      recognizer.touchEnd(e.touches.length);
    };
    const cancel = () => recognizer.cancel();
    const mouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      ensureCameraRef.current();
      recognizer.touchStart(1);
    };
    const mouseUp = () => recognizer.touchEnd(0);
    el.addEventListener('touchstart', start, { passive: false });
    el.addEventListener('touchend', end, { passive: false });
    el.addEventListener('touchcancel', cancel);
    el.addEventListener('mousedown', mouseDown);
    el.addEventListener('mouseup', mouseUp);
    return () => {
      recognizer.dispose();
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', cancel);
      el.removeEventListener('mousedown', mouseDown);
      el.removeEventListener('mouseup', mouseUp);
    };
  }, [started]);

  const onGestureRef = useRef(onGesture);
  onGestureRef.current = onGesture;
  const ensureCameraRef = useRef(ensureCamera);
  ensureCameraRef.current = ensureCamera;

  /** Everything iOS requires to happen synchronously inside the first touch. */
  const begin = useCallback(() => {
    if (started) return;
    const { haptics, wake, pipeline } = svc.current;
    haptics.unlock();
    unlockSpeech();
    wake.enable();
    ensureCamera();
    say(WELCOME);
    setStarted(true);
    void pipeline.load(setModelState);
  }, [ensureCamera, say, started]);

  // Main perception -> guidance -> feedback loop.
  useEffect(() => {
    if (!started) return;
    const { pipeline, stabilizer, announcer, scheduler } = svc.current;
    let lastFrame: HudFrame = { boxes: [], target: null, hand: null, corridors: null };
    let shown = '';

    const tick = async () => {
      const { mode, query, sim, listening } = live.current;
      let g: Guidance;

      if (mode === 'paused') {
        g = PAUSED_GUIDANCE;
        lastFrame = { boxes: [], target: null, hand: null, corridors: null };
      } else {
        let frame: HudFrame | null;
        if (sim.enabled) {
          frame = simFrame(sim, mode, query);
        } else if (videoRef.current) {
          frame = await pipeline.analyze(videoRef.current, mode === 'reach' ? query : null);
          if (live.current.mode !== mode) return;
        } else {
          frame = null;
        }
        if (!frame) {
          scheduler.tick();
          return;
        }
        lastFrame = frame;
        const raw =
          mode === 'reach'
            ? reachGuidance(frame.target, frame.hand)
            : walkGuidance(frame.corridors ?? { left: 0, center: 0, right: 0 });
        g = stabilizer.push(raw, performance.now());
      }

      scheduler.update(g.signal, g.intervalMs, g.intensity);
      if (!listening) {
        const line = announcer.next(g, performance.now());
        if (line) speak(line, { urgent: g.signal === 'stop' });
      }

      const key = `${g.signal}|${g.instruction}|${g.detail}`;
      if (key !== shown) {
        shown = key;
        setGuidance(g);
      }

      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (canvas && video) {
        const w = video.videoWidth || canvas.clientWidth || 480;
        const h = video.videoHeight || canvas.clientHeight || 640;
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) drawHud(ctx, w, h, lastFrame, g, mode);
      }
    };

    const id = window.setInterval(() => void tick(), LOOP_MS);
    return () => window.clearInterval(id);
  }, [started]);

  useEffect(() => {
    svc.current.stabilizer.reset();
    svc.current.announcer.reset();
  }, [paused]);

  useEffect(() => {
    const { wake, haptics } = svc.current;
    return () => {
      wake.disable();
      haptics.stop();
      listenerRef.current?.abort();
      stopStream(streamRef.current);
    };
  }, []);

  const color = signalColor(guidance.signal);
  const modeLabel = mode === 'paused' ? 'Paused' : mode === 'walk' ? 'Walking' : `Finding: ${query?.label ?? ''}`;

  return (
    <div className={`app signal-${guidance.signal}`}>
      <video ref={videoRef} className="feed" playsInline muted autoPlay aria-hidden="true" />
      <canvas ref={canvasRef} className="feed" aria-hidden="true" />

      <div
        ref={surfaceRef}
        className="surface"
        role="application"
        aria-label="Gesture area. Hold to speak a command. Double tap to pause. Triple tap for walking mode."
      >
        <div className="status" style={{ borderColor: color }}>
          <div className="mode">
            <span>{modeLabel}</span>
            <span className="models">{modelState === 'ready' ? '' : modelState === 'loading' ? 'Loading AI…' : modelState === 'error' ? 'AI failed to load' : ''}</span>
          </div>
          <div className="instruction" style={{ color }} aria-live="assertive">
            {guidance.instruction}
          </div>
          {guidance.detail && <div className="detail">{guidance.detail}</div>}
          {heard && <div className="heard">Heard: “{heard}”</div>}
          {cameraError && <div className="error">{cameraError}</div>}
        </div>

        {listening && (
          <div className="listening" aria-live="polite">
            <div className="pulse" />
            Listening… release to send
          </div>
        )}

        <div className="hint">Hold: speak · 1 tap: repeat · 2 taps: pause · 3 taps: walk</div>
      </div>

      {started && (
        <div className="toolbar" onTouchStart={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <button
            className={`pause ${paused ? 'on' : ''}`}
            onClick={() => {
              setPaused(!paused);
              say(paused ? 'Resumed.' : 'Paused. Double tap to resume.');
            }}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button className="ghost" onClick={() => say(HELP_SPEECH)} aria-label="Help">
            ?
          </button>
          <button className="ghost" onClick={() => setDevOpen((o) => !o)} aria-label="Helper panel">
            ⚙
          </button>
        </div>
      )}

      <DevPanel
        open={devOpen}
        sim={sim}
        onSim={setSim}
        onCommand={runCommand}
        onClose={() => setDevOpen(false)}
        modelState={modelState}
        speechSupported={speechRecognitionSupported()}
        vibrateSupported={svc.current.haptics.canVibrate}
      />

      {!started && <StartOverlay onStart={begin} />}
    </div>
  );
}

function StartOverlay({ onStart }: { onStart: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const startRef = useRef(onStart);
  startRef.current = onStart;

  // Raw touchend: the most reliable "user activation" for iOS audio, speech and camera.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const go = (e: Event) => {
      e.preventDefault();
      startRef.current();
    };
    el.addEventListener('touchend', go, { passive: false });
    el.addEventListener('click', go);
    return () => {
      el.removeEventListener('touchend', go);
      el.removeEventListener('click', go);
    };
  }, []);

  return (
    <button ref={ref} className="start" aria-label="Tap anywhere to start Haptic Guide">
      <span className="start-title">HapticGuide</span>
      <span className="start-sub">Tap anywhere to start</span>
      <span className="start-note">Uses the camera, microphone and speaker. Hold the phone upright in one hand, pointed ahead.</span>
    </button>
  );
}
