// Microphone listening through ElevenLabs realtime speech recognition.
// The page captures audio itself and streams it over a WebSocket, which buys
// two things the browser's recognition cannot do: a tunable end-of-phrase
// pause, and a speaker label on every word, so one voice can be followed
// while others in the room are left out.
import type { EarsHandlers, Listener } from './ears';
import { T } from './tuning';

const SAMPLE_RATE = 16000;
/** Audio is sent in pieces of this many samples (100 ms). */
const CHUNK = 1600;
/** A voice other than the followed one takes over after this many phrases in a row. */
const SWITCH_AFTER = 3;

/** How long to wait for speaker labels on a finished phrase before passing it on unfiltered. */
const LABEL_WAIT_MS = 700;

interface Word {
  text: string;
  type?: string;
  speaker_id?: string | null;
}
interface ServerMessage {
  message_type?: string;
  text?: string;
  words?: Word[] | null;
  segment_index?: number;
  from_speaker_id?: string;
  to_speaker_id?: string;
  error?: string;
  warning?: string;
}

/** Runs on the audio thread: hands raw samples to the page. */
const WORKLET = `
registerProcessor('familiar-tap', class extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) this.port.postMessage(channel.slice(0));
    return true;
  }
});`;

/** A phrase that reads as finished: it ends a sentence. Anything else may be a pause for thought. */
const COMPLETE = /[.!?…]["')\]]*$/;
/**
 * A last word that leaves a sentence hanging ("maybe we could", "and then the"), whatever
 * punctuation follows it: some recognisers put a full stop on every phrase.
 */
const DANGLING = /\b(and|or|but|so|because|to|the|a|an|of|for|with|that|if|when|could|would|should|like|maybe|um|uh|my|your)[.,…]*$/i;

/** Errors where trying again will not help. */
const FATAL = new Set(['auth_error', 'quota_exceeded', 'unaccepted_terms', 'invalid_request']);

export class ScribeEars implements Listener {
  private wanted = false;
  private ctx: AudioContext | undefined;
  private socket: WebSocket | undefined;
  private connecting = false;
  private retryMs = 500;
  private echoMuted = false;
  private userMuted = false;

  private readonly pending = new Int16Array(CHUNK);
  private filled = 0;

  private focusOn = false;
  /** The voice being followed, once one has been heard. */
  private focus: string | null = null;
  /** How many phrases running came from one other voice while the followed one stayed silent. */
  private passedOver = 0;
  private passedOverVoice = '';
  /** Finished phrases waiting for their speaker labels, by segment. */
  private readonly held = new Map<number, { text: string; timer: number }>();

  private provider: string | undefined;

  /** Switches between the local recogniser and the cloud one ("local", "elevenlabs", or "" for the server's default). */
  setProvider(provider: string): void {
    this.provider = provider || undefined;
    this.retryMs = 200;
    // Dropping the connection makes it reconnect, which asks the server afresh.
    this.socket?.close();
  }

  /** A phrase that stopped mid-sentence, kept back in case the person goes on. */
  private heldPhrase = '';
  private holdTimer: number | undefined;

  constructor(private readonly handlers: EarsHandlers) {}

  /**
   * Passes on a finished phrase, unless it stops mid-sentence ("it would be good to have").
   * The recogniser ends a phrase after a short silence, which is right for a complete
   * sentence but cuts people off when they pause to think. An unfinished one waits a
   * little longer and is joined to whatever comes next.
   */
  private finish(text: string): void {
    clearTimeout(this.holdTimer);
    const phrase = `${this.heldPhrase} ${text}`.trim();
    if ((COMPLETE.test(phrase) && !DANGLING.test(phrase)) || T.unfinished_phrase_wait_seconds <= 0) {
      this.heldPhrase = '';
      this.handlers.onFinal(phrase);
      return;
    }
    this.heldPhrase = phrase;
    this.holdTimer = window.setTimeout(() => this.releaseHeld(), T.unfinished_phrase_wait_seconds * 1000);
  }

  private releaseHeld(): void {
    clearTimeout(this.holdTimer);
    const phrase = this.heldPhrase;
    this.heldPhrase = '';
    if (phrase) this.handlers.onFinal(phrase);
  }

  static get supported(): boolean {
    return Boolean(navigator.mediaDevices?.getUserMedia) && 'AudioWorkletNode' in window;
  }

  private get muted(): boolean {
    return this.echoMuted || this.userMuted;
  }

  /** Must be called from a click: the browser asks for microphone permission. */
  start(): void {
    if (this.wanted) return;
    this.wanted = true;
    void this.openMic();
  }

  /** While muted the service is sent silence, so the avatar's own voice never reaches it. */
  setEchoMuted(muted: boolean): void {
    this.echoMuted = muted;
    this.report();
  }

  /** The person's own mute button: nothing they say leaves the page. */
  setUserMuted(muted: boolean): void {
    this.userMuted = muted;
    this.report();
  }

  setFocus(on: boolean): void {
    this.focusOn = on;
    this.focus = null;
  }

  private report(): void {
    const running = this.socket?.readyState === WebSocket.OPEN && this.ctx?.state === 'running';
    this.handlers.onMic(!running ? 'off' : this.userMuted ? 'muted' : this.echoMuted ? 'paused' : 'on');
  }

  private async openMic(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const tap = new AudioWorkletNode(ctx, 'familiar-tap', { numberOfOutputs: 0 });
      tap.port.onmessage = (ev) => this.onSamples(ev.data as Float32Array);
      ctx.createMediaStreamSource(stream).connect(tap);
      this.ctx = ctx;
      void this.connect();
    } catch (err) {
      this.wanted = false;
      const name = err instanceof DOMException ? err.name : '';
      this.handlers.onError(
        name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it for this page and press Start again.'
          : name === 'NotFoundError'
            ? 'No microphone was found.'
            : `Could not start the microphone: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private onSamples(samples: Float32Array): void {
    const silent = this.muted;
    for (let i = 0; i < samples.length; i++) {
      const s = silent ? 0 : Math.max(-1, Math.min(1, samples[i]));
      this.pending[this.filled++] = s < 0 ? s * 32768 : s * 32767;
      if (this.filled === CHUNK) {
        this.filled = 0;
        this.sendChunk();
      }
    }
  }

  private sendChunk(): void {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    const bytes = new Uint8Array(this.pending.buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    this.socket.send(
      JSON.stringify({ message_type: 'input_audio_chunk', audio_base_64: btoa(binary), commit: false, sample_rate: SAMPLE_RATE }),
    );
  }

  private async connect(): Promise<void> {
    if (!this.wanted || this.connecting || this.socket) return;
    this.connecting = true;
    try {
      // The agent's choice, then ?ears=local or ?ears=elevenlabs on the page address; otherwise the server decides.
      const asked = this.provider ?? new URLSearchParams(location.search).get('ears');
      const res = await fetch(asked === 'local' || asked === 'elevenlabs' ? `/stt-token?provider=${asked}` : '/stt-token');
      const info = (await res.json()) as { provider?: string; token?: string; model?: string; silenceSecs?: number; error?: string };
      const local = info.provider === 'local';
      if (!res.ok || (!local && !info.token)) throw new Error(info.error ?? `token request failed (HTTP ${res.status})`);
      const query = new URLSearchParams({
        model_id: info.model ?? 'scribe_v3_live',
        token: info.token ?? '',
        audio_format: `pcm_${SAMPLE_RATE}`,
        commit_strategy: 'vad',
        vad_silence_threshold_secs: String(info.silenceSecs ?? 0.6),
        diarize: 'true',
      });
      // The local recogniser on this app's own server speaks the same messages as the cloud one.
      const ws = new WebSocket(
        local
          ? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/stt`
          : `wss://api.elevenlabs.io/v1/speech-to-text/realtime?${query}`,
      );
      this.socket = ws;
      ws.onmessage = (ev) => this.onMessage(ws, String(ev.data));
      ws.onclose = () => {
        if (this.socket !== ws) return;
        this.socket = undefined;
        this.flushHeld();
        // Speaker labels belong to a session; a new one starts counting again.
        this.focus = null;
        this.report();
        this.retry();
      };
    } catch (err) {
      this.handlers.onError(`Speech recognition is unavailable: ${err instanceof Error ? err.message : String(err)}`);
      this.retry();
    } finally {
      this.connecting = false;
    }
  }

  private retry(): void {
    if (!this.wanted) return;
    setTimeout(() => void this.connect(), this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, 8000);
  }

  private onMessage(ws: WebSocket, raw: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const type = msg.message_type ?? '';
    if (type === 'session_started') {
      this.retryMs = 500;
      this.report();
    } else if (type === 'partial_transcript') {
      const text = (msg.text ?? '').trim();
      if (!text || this.muted) return;
      // Draft labels: stay quiet only when every labelled word is someone else's.
      if (this.focusOn && this.focus && msg.words?.length) {
        const labelled = msg.words.filter((w) => w.speaker_id);
        if (labelled.length && labelled.every((w) => w.speaker_id !== this.focus)) return;
      }
      // Still talking: start the wait again. It is restarted, not cancelled, because a stray noise
      // can raise an interim transcript that never becomes a phrase, and the held words must still go out.
      if (this.heldPhrase) {
        clearTimeout(this.holdTimer);
        this.holdTimer = window.setTimeout(() => this.releaseHeld(), T.unfinished_phrase_wait_seconds * 1000);
      }
      this.handlers.onPartial(this.heldPhrase ? `${this.heldPhrase} ${text}` : text);
    } else if (type === 'committed_transcript' || type === 'committed_transcript_with_timestamps') {
      const text = (msg.text ?? '').trim();
      if (!text || this.muted) return;
      const segment = msg.segment_index;
      if (!this.focusOn || segment === undefined) {
        this.finish(text);
        return;
      }
      // Hold the phrase until its speaker labels arrive, but not for long.
      const timer = window.setTimeout(() => {
        this.held.delete(segment);
        this.finish(text);
      }, LABEL_WAIT_MS);
      this.held.set(segment, { text, timer });
    } else if (type === 'diarized_transcript') {
      const held = msg.segment_index === undefined ? undefined : this.held.get(msg.segment_index);
      if (!held) return;
      clearTimeout(held.timer);
      this.held.delete(msg.segment_index!);
      this.deliver(held.text, msg.words ?? []);
    } else if (type === 'speakers_merged') {
      if (this.focus && this.focus === msg.from_speaker_id && msg.to_speaker_id) this.focus = msg.to_speaker_id;
    } else if (type === 'warning') {
      console.warn('[ears]', msg.warning);
    } else if (type === 'error' || type.endsWith('_error') || msg.error) {
      console.warn('[ears]', type, msg.error);
      if (FATAL.has(type)) {
        this.wanted = false;
        this.handlers.onError(`Speech recognition stopped: ${msg.error ?? type}`);
        ws.close();
      }
    }
  }

  /** Passes on the followed voice's words from a finished phrase. */
  private deliver(text: string, words: Word[]): void {
    const labels = words.map((w) => w.speaker_id).filter((id): id is string => Boolean(id));
    if (!labels.length) {
      // Nobody identified, usually because the phrase was too short for a voice print.
      // Better to hear it than to lose it, unless the camera shows the person's lips never moved.
      if (this.focus && this.handlers.lipsStill?.()) this.handlers.onIgnored?.(text);
      else this.finish(text);
      return;
    }
    // Whoever said most of this phrase.
    const counts = new Map<string, number>();
    for (const id of labels) counts.set(id, (counts.get(id) ?? 0) + 1);
    const loudest = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    if (!this.focus) {
      // The first voice heard is the one to follow, unless the camera shows the person at the
      // screen kept their mouth shut: then it was someone else in the room, and following them
      // would shut the real listener out.
      if (this.handlers.lipsStill?.()) {
        this.handlers.onIgnored?.(text);
        return;
      }
      this.focus = loudest;
    } else if (loudest !== this.focus) {
      // Another voice. It takes over when the camera sees the person at the screen talking, or,
      // with no camera to ask, when it has spoken several times running while the followed voice
      // said nothing: the wrong voice was picked at the start.
      this.passedOver = this.passedOverVoice === loudest ? this.passedOver + 1 : 1;
      this.passedOverVoice = loudest;
      if (this.handlers.lipsMoving?.() || (this.passedOver >= SWITCH_AFTER && !this.handlers.lipsStill?.())) {
        this.focus = loudest;
        this.passedOver = 0;
      }
    } else {
      this.passedOver = 0;
    }
    let mine = '';
    let others = '';
    let keeping = true;
    for (const w of words) {
      // Unlabelled words and the spaces between words go with the voice before them.
      if (w.speaker_id) keeping = w.speaker_id === this.focus;
      if (keeping) mine += w.text;
      else others += w.text;
    }
    mine = mine.trim();
    others = others.trim();
    if (others) this.handlers.onIgnored?.(others);
    if (mine) this.finish(mine);
  }

  private flushHeld(): void {
    for (const { text, timer } of this.held.values()) {
      clearTimeout(timer);
      this.finish(text);
    }
    this.held.clear();
  }
}
