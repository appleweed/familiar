// Microphone listening through the browser's built-in speech recognition
// (Chrome and Edge). The fallback: ears-scribe.ts is the default and can tell
// speakers apart. Open the page with ?ears=browser to use this one.

interface RecognitionResult {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((ev: RecognitionEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}

export type MicStatus = 'off' | 'on' | 'paused' | 'muted';

export interface EarsHandlers {
  /** A finished phrase. */
  onFinal(text: string): void;
  /** Words so far in the phrase being spoken; fires repeatedly. */
  onPartial(text: string): void;
  onError(message: string): void;
  /** on: hearing the person. paused: ignoring sound while the avatar talks. muted: the person pressed Mute. off: not running. */
  onMic(status: MicStatus): void;
  /** Speech from someone other than the person being listened to was left out. */
  onIgnored?(text: string): void;
  /** True when a camera shows the person's mouth has stayed shut: speech just heard was not theirs. */
  lipsStill?(): boolean;
  /** True when the camera has just seen the person's mouth moving: whoever is talking, it is probably them. */
  lipsMoving?(): boolean;
}

/** What the page needs from a recogniser; both implementations provide it. */
export interface Listener {
  start(): void;
  setEchoMuted(muted: boolean): void;
  setUserMuted(muted: boolean): void;
  /** Listen to one voice only: the first one heard after this is turned on. */
  setFocus(on: boolean): void;
  /** Switches recogniser, where there is more than one to choose from. */
  setProvider?(provider: string): void;
}

/** A phrase that began while muted is dropped; give up waiting for it to end after this long. */
const TAINT_LIMIT_MS = 2500;

export class Ears implements Listener {
  private rec: Recognition | undefined;
  private running = false;
  private wanted = false;
  /** Either mute below is on. */
  private muted = false;
  private echoMuted = false;
  private userMuted = false;
  /** Set while the phrase in progress contains the avatar's own voice. */
  private taintedUntil = 0;
  private watchdog: number | undefined;

  constructor(private readonly handlers: EarsHandlers) {}

  static get supported(): boolean {
    return 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window;
  }

  /** The browser's recognition has no idea who is talking. */
  setFocus(): void {}

  /** Must be called from a click: the browser asks for microphone permission. */
  start(): void {
    this.wanted = true;
    this.open();
    // Recognition ends on its own after silence or errors; make sure it always comes back.
    this.watchdog ??= window.setInterval(() => {
      if (this.wanted && !this.rec) this.open();
    }, 1000);
  }

  /**
   * Set while the avatar talks, so it does not transcribe its own voice.
   * While muted, everything heard is discarded. Recognition itself keeps
   * running: stopping and restarting it around every sentence proved unreliable.
   */
  setEchoMuted(muted: boolean): void {
    this.echoMuted = muted;
    this.applyMute();
  }

  /** The person's own mute button: nothing they say is transcribed or sent anywhere. */
  setUserMuted(muted: boolean): void {
    this.userMuted = muted;
    this.applyMute();
  }

  private applyMute(): void {
    const muted = this.echoMuted || this.userMuted;
    if (this.muted !== muted) {
      this.muted = muted;
      // A phrase still open at unmute began while muted; taintedUntil bounds how long it is ignored.
      if (!muted && this.taintedUntil) this.taintedUntil = performance.now() + TAINT_LIMIT_MS;
    }
    this.report();
  }

  private report(): void {
    this.handlers.onMic(!this.running ? 'off' : this.userMuted ? 'muted' : this.echoMuted ? 'paused' : 'on');
  }

  private open(): void {
    if (this.rec) return;
    const Ctor = ((window as unknown as Record<string, unknown>).SpeechRecognition ??
      (window as unknown as Record<string, unknown>).webkitSpeechRecognition) as (new () => Recognition) | undefined;
    if (!Ctor) {
      this.wanted = false;
      this.handlers.onError('This browser has no speech recognition. Use Chrome or Edge.');
      return;
    }
    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = navigator.language || 'en-US';

    rec.onstart = () => {
      this.running = true;
      this.report();
    };

    rec.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const result = ev.results[i];
        if (this.muted) {
          // Echo. Remember whether a phrase is still open when the mute lifts.
          this.taintedUntil = result.isFinal ? 0 : Number.POSITIVE_INFINITY;
          continue;
        }
        if (this.taintedUntil) {
          if (performance.now() < this.taintedUntil) {
            // Tail of a phrase that began as echo: drop it through to its end.
            if (result.isFinal) this.taintedUntil = 0;
            continue;
          }
          this.taintedUntil = 0;
        }
        const text = result[0].transcript.trim();
        if (!text) continue;
        if (result.isFinal) this.handlers.onFinal(text);
        else this.handlers.onPartial(text);
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        this.wanted = false;
        this.handlers.onError('Microphone access was blocked. Allow it for this page and press Start again.');
      } else if (ev.error === 'audio-capture') {
        this.wanted = false;
        this.handlers.onError('No microphone was found.');
      } else if (ev.error === 'network') {
        this.handlers.onError('Speech recognition lost its network connection; retrying.');
      }
      // "no-speech" and "aborted" are routine; the watchdog restarts recognition.
    };

    rec.onend = () => {
      if (this.rec !== rec) return;
      this.rec = undefined;
      this.running = false;
      this.taintedUntil = 0;
      this.report();
      if (this.wanted) setTimeout(() => this.open(), 150);
    };

    this.rec = rec;
    try {
      rec.start();
    } catch (err) {
      this.rec = undefined;
      this.handlers.onError(`Could not start the microphone: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}
