interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
}
interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechRecognitionSupported = () => typeof window !== 'undefined' && recognitionCtor() !== null;

let voice: SpeechSynthesisVoice | null = null;
function pickVoice(): SpeechSynthesisVoice | null {
  if (voice || typeof speechSynthesis === 'undefined') return voice;
  const voices = speechSynthesis.getVoices();
  voice = voices.find((v) => v.lang.startsWith('en') && v.localService) ?? voices.find((v) => v.lang.startsWith('en')) ?? null;
  return voice;
}

const isIOS = () =>
  typeof navigator !== 'undefined' &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/** Speak text, cancelling anything already queued (newest message wins). */
export function speak(text: string, { rate = 1.05, urgent = false } = {}): void {
  if (typeof speechSynthesis === 'undefined' || !text) return;
  try {
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.lang = v?.lang ?? 'en-US';
    u.rate = urgent ? Math.max(rate, 1.15) : rate;
    u.volume = 1;
    if (speechSynthesis.speaking || speechSynthesis.pending) {
      speechSynthesis.cancel();
      // WebKit silently drops an utterance queued in the same tick as cancel().
      if (isIOS()) {
        setTimeout(() => speechSynthesis.speak(u), 60);
        return;
      }
    }
    speechSynthesis.speak(u);
  } catch {
    /* ignore */
  }
}

export function stopSpeaking(): void {
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}

/** iOS only allows speech after it has been started inside a user gesture once. */
export function unlockSpeech(): void {
  if (typeof speechSynthesis === 'undefined') return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
    pickVoice();
  } catch {
    /* ignore */
  }
}

/**
 * Push-to-talk listener. start() on hold, stop() on release; onResult fires once
 * with the best transcript (empty string if nothing was heard).
 */
export class Listener {
  private rec: RecognitionLike | null = null;
  private transcript = '';
  private done = false;
  private fallback: number | null = null;

  constructor(
    private readonly onResult: (text: string) => void,
    private readonly onError: (message: string) => void
  ) {}

  get active(): boolean {
    return this.rec !== null;
  }

  start(): boolean {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      this.onError('Voice commands are not supported in this browser.');
      return false;
    }
    this.abort();
    this.transcript = '';
    this.done = false;
    const rec = new Ctor();
    rec.lang = 'en-US';
    // iOS Safari's continuous mode repeats/duplicates results; single-utterance mode is reliable.
    const ios = isIOS();
    rec.continuous = !ios;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let text = '';
      if (ios) text = e.results[e.results.length - 1]?.[0]?.transcript ?? '';
      else for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      if (text.trim()) this.transcript = text.trim();
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.onError('Microphone permission is blocked. Allow it in Settings.');
      }
    };
    rec.onend = () => this.finish();
    try {
      rec.start();
      this.rec = rec;
      return true;
    } catch {
      this.onError('Could not start listening. Try again.');
      return false;
    }
  }

  stop(): void {
    if (!this.rec) return;
    try {
      this.rec.stop();
    } catch {
      /* ignore */
    }
    this.fallback = window.setTimeout(() => this.finish(), 2500);
  }

  abort(): void {
    if (this.fallback !== null) window.clearTimeout(this.fallback);
    this.fallback = null;
    if (this.rec) {
      this.done = true;
      this.rec.onend = null;
      try {
        this.rec.abort();
      } catch {
        /* ignore */
      }
      this.rec = null;
    }
  }

  private finish(): void {
    if (this.done) return;
    this.done = true;
    if (this.fallback !== null) window.clearTimeout(this.fallback);
    this.fallback = null;
    this.rec = null;
    this.onResult(this.transcript);
  }
}
