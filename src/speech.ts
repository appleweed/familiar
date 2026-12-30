// Speaks text through the voice proxy and keeps a viseme timeline on the same
// clock as the audio, so the mouth cannot drift from the sound.
import { Prosody, type Cue } from './prosody';
import type { RigProfile } from './rigs';
import { MouthFollower, pruneVisemes, sampleVisemes, textToVisemes, type VisemeEvent } from './visemes';

const SAMPLE_RATE = 24000; // must match OUTPUT_FORMAT in server/tts.ts

interface Alignment {
  chars?: string[];
  charStartTimesMs?: number[];
  charDurationsMs?: number[];
  // Older responses use snake_case for the same fields.
  char_start_times_ms?: number[];
  char_durations_ms?: number[];
}

interface TtsMessage {
  type?: string;
  message?: string;
  error?: string;
  audio?: string | null;
  alignment?: Alignment | null;
  normalizedAlignment?: Alignment | null;
  isFinal?: boolean | null;
}

export interface SpeakResult {
  /** Milliseconds from the request to the first audio chunk arriving. */
  firstAudioMs: number | null;
  /** True when no audio came back and the mouth ran on estimated timings. */
  silentPreview: boolean;
  /** True when stop() cut this utterance short. */
  interrupted: boolean;
  /** When it was cut short and the voice gave timings: the text whose sound had started by then, as the voice wrote it. */
  heard?: string;
  error?: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class Speaker {
  private ctx: AudioContext | undefined;
  private analyser: AnalyserNode | undefined;
  private levelBuf: Float32Array<ArrayBuffer> | undefined;
  private readonly events: VisemeEvent[] = [];
  private readonly sources = new Set<AudioBufferSourceNode>();
  private socket: WebSocket | undefined;
  /** Audio-clock time at which the next chunk should start. */
  private nextTime = 0;
  /** Bumped by stop(); in-flight utterances compare against it to know they were cut. */
  private generation = 0;
  /** Every character of the line being said and the audio-clock time its sound starts, for telling where a line was cut. */
  private readonly said: { chars: string[]; starts: number[] } = { chars: [], starts: [] };
  /** What had been said of the line when stop() last cut one short. */
  private cutAfter: string | undefined;

  private rig: RigProfile | undefined;

  /**
   * Which voice to ask the server for, from the page address: ?voice=kokoro for the local
   * voice, ?voice=kokoro:af_bella for one of its voices, ?voice=elevenlabs or
   * ?voice=elevenlabs:<voice id> for the cloud one. Without it the server's default is used.
   */
  private voiceQuery = Speaker.query(...((new URLSearchParams(location.search).get('voice') ?? '').split(':') as [string, string?]));

  private static query(provider: string, voice?: string): string {
    if (provider !== 'kokoro' && provider !== 'elevenlabs') return '';
    return `?provider=${provider}${voice ? `&voice=${encodeURIComponent(voice)}` : ''}`;
  }

  /** Changes the voice for everything said from now on. An empty provider goes back to the server's default. */
  setVoice(provider: string, voice?: string): void {
    this.voiceQuery = Speaker.query(provider, voice);
  }

  /** Says one line in another voice, then goes back: for trying a voice before choosing it. */
  sample(provider: string, voice: string, text: string): Promise<SpeakResult> {
    const keep = this.voiceQuery;
    this.voiceQuery = Speaker.query(provider, voice);
    // The voice is read as the line is started, so it can be put back straight away.
    const said = this.speak(text);
    this.voiceQuery = keep;
    return said;
  }

  /** Mouth shapes come out in this rig's own shape names; undefined means ARKit. */
  setRig(rig: RigProfile | undefined): void {
    this.rig = rig;
  }

  /** Must first be called from a click or key press: browsers block audio otherwise. */
  unlock(): void {
    this.audio();
  }

  private audio(): { ctx: AudioContext; analyser: AnalyserNode } {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 512;
      this.analyser.connect(this.ctx.destination);
      this.levelBuf = new Float32Array(this.analyser.fftSize);
    }
    void this.ctx.resume();
    return { ctx: this.ctx, analyser: this.analyser! };
  }

  /** True while queued speech is still playing. */
  get playing(): boolean {
    return !!this.ctx && this.ctx.currentTime < this.nextTime;
  }

  /** Cuts off speech immediately: used when the person starts talking. */
  stop(): void {
    if (this.ctx && this.playing && this.said.chars.length) {
      // What has left the speakers lags the clock by the output delay, so that much less has been heard.
      const now = this.ctx.currentTime - (this.ctx.outputLatency || 0);
      let n = 0;
      while (n < this.said.starts.length && this.said.starts[n] <= now) n++;
      this.cutAfter = this.said.chars.slice(0, n).join('');
    }
    this.generation++;
    this.socket?.close();
    this.socket = undefined;
    for (const src of this.sources) {
      try {
        src.stop();
      } catch {
        // already ended
      }
    }
    this.sources.clear();
    this.events.length = 0;
    this.prosody.clear();
    this.nextTime = 0;
  }

  private readonly prosody = new Prosody();

  /** The stressed words coming up in what is being said, with times on the clock `clock` reads. For timing gestures. */
  get cues(): readonly Cue[] {
    return this.prosody.cues;
  }

  /** The time the sound is at, in seconds. */
  get clock(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** Blendshape weights for the mouth right now. Call once per frame. */
  mouthWeights(): Map<string, number> {
    if (!this.ctx) return new Map();
    const now = this.ctx.currentTime;
    pruneVisemes(this.events, now);
    this.prosody.prune(now);
    const gain = this.jawGain();
    const dt = now - this.mouthTime;
    this.mouthTime = now;
    const ahead = now + MouthFollower.LEAD;
    return this.rig
      ? this.mouth.step(sampleVisemes(this.events, ahead, gain, this.rig.visemes, this.rig.loudnessShapes), dt, this.rig.loudnessShapes, this.rig.closureShapes)
      : this.mouth.step(sampleVisemes(this.events, ahead, gain), dt);
  }

  private readonly mouth = new MouthFollower();
  private mouthTime = 0;

  /** Loudness of the voice right now (RMS, roughly 0 to 0.3). Updated by mouthWeights(). */
  level = 0;

  /** Louder audio opens the jaw wider; silence (preview mode) leaves it neutral. */
  private jawGain(): number {
    if (!this.analyser || !this.levelBuf) return 1;
    this.analyser.getFloatTimeDomainData(this.levelBuf);
    let sum = 0;
    for (const s of this.levelBuf) sum += s * s;
    const rms = Math.sqrt(sum / this.levelBuf.length);
    this.level = rms;
    if (rms < 0.001) return 1;
    return Math.min(1.3, 0.7 + rms * 4);
  }

  /** Like speak(), but resolves only when the last word has finished playing. */
  async speakAndWait(text: string): Promise<SpeakResult> {
    const generation = this.generation;
    const result = await this.speak(text);
    while (this.generation === generation && this.playing) await sleep(40);
    const interrupted = this.generation !== generation;
    return { ...result, interrupted, heard: interrupted ? this.cutAfter : undefined };
  }

  /** Resolves once all audio has been received and queued (not once it has played). */
  speak(text: string): Promise<SpeakResult> {
    const { ctx, analyser } = this.audio();
    const generation = this.generation;
    const requestedAt = performance.now();
    this.said.chars.length = 0;
    this.said.starts.length = 0;
    this.cutAfter = undefined;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/tts${this.voiceQuery}`);
    this.socket = ws;

    return new Promise<SpeakResult>((resolve) => {
      let firstAudioMs: number | null = null;
      let utteranceStart = 0;
      let error: string | undefined;
      let settled = false;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (this.socket === ws) this.socket = undefined;
        if (generation === this.generation) this.prosody.flush();
        if (generation !== this.generation) {
          resolve({ firstAudioMs, silentPreview: false, interrupted: true, error });
        } else if (firstAudioMs === null) {
          // No audio (missing key, network, bad voice): still move the mouth so
          // the character and recipes can be checked without the voice service.
          this.previewSilently(text, ctx);
          resolve({ firstAudioMs, silentPreview: true, interrupted: false, error: error ?? 'No audio received.' });
        } else {
          resolve({ firstAudioMs, silentPreview: false, interrupted: false, error });
        }
      };

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'text', text, flush: true }));
        ws.send(JSON.stringify({ type: 'end' }));
      };

      ws.onmessage = (ev) => {
        if (generation !== this.generation) return;
        let msg: TtsMessage;
        try {
          msg = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        if (msg.type === 'error' || msg.error) {
          error = msg.message ?? msg.error ?? 'Voice service error.';
          return;
        }
        if (msg.audio) {
          const samples = decodePcm16(msg.audio);
          if (samples.length > 0) {
            if (firstAudioMs === null) {
              firstAudioMs = Math.round(performance.now() - requestedAt);
              // A small lead so the first chunk is never scheduled in the past.
              this.nextTime = Math.max(this.nextTime, ctx.currentTime + 0.06);
              utteranceStart = this.nextTime;
            }
            // After a network stall, restart from "now" instead of playing late chunks on top of each other.
            const chunkStart = Math.max(this.nextTime, ctx.currentTime + 0.02);
            // The mouth's times count from the start of the line as if the sound never paused. When a
            // piece arrives after the one before it has finished playing, the sound is late by that
            // much, and so must the mouth be, or it runs ahead and stops before the voice does.
            utteranceStart += chunkStart - this.nextTime;
            const buffer = ctx.createBuffer(1, samples.length, SAMPLE_RATE);
            buffer.copyToChannel(samples, 0);
            const src = ctx.createBufferSource();
            src.buffer = buffer;
            src.connect(analyser);
            src.onended = () => this.sources.delete(src);
            this.sources.add(src);
            src.start(chunkStart);
            this.nextTime = chunkStart + buffer.duration;

            const align = msg.normalizedAlignment ?? msg.alignment;
            if (align) this.addAlignment(align, utteranceStart);
          }
        }
      };

      ws.onerror = () => {
        error ??= 'Could not reach the voice server. Is `npm run dev` running?';
      };
      ws.onclose = finish;
    });
  }

  private addAlignment(align: Alignment, utteranceStart: number): void {
    const chars = align.chars;
    const startsMs = align.charStartTimesMs ?? align.char_start_times_ms;
    const dursMs = align.charDurationsMs ?? align.char_durations_ms;
    if (!chars?.length || !startsMs?.length || !dursMs?.length) return;

    // ElevenLabs counts character times from the start of the utterance, not
    // from the start of each audio chunk (checked against live responses).
    const starts = startsMs.map((ms) => utteranceStart + ms / 1000);
    const durs = dursMs.map((ms) => ms / 1000);
    this.events.push(...textToVisemes(chars, starts, durs));
    this.prosody.feed(chars, starts, durs);
    this.said.chars.push(...chars);
    this.said.starts.push(...starts);
  }

  /** Mouth-only playback at a typical speaking rate, with no sound. */
  private previewSilently(text: string, ctx: AudioContext): void {
    const PER_CHAR = 0.065;
    const chars = [...text];
    const t0 = Math.max(this.nextTime, ctx.currentTime + 0.1);
    const starts = chars.map((_, i) => t0 + i * PER_CHAR);
    const durs = chars.map(() => PER_CHAR);
    this.events.push(...textToVisemes(chars, starts, durs));
    this.prosody.feed(chars, starts, durs);
    this.prosody.flush();
    this.nextTime = t0 + chars.length * PER_CHAR;
  }
}

/** base64 of 16-bit little-endian mono PCM -> floats in [-1, 1]. */
function decodePcm16(b64: string): Float32Array<ArrayBuffer> {
  const bin = atob(b64);
  const n = bin.length >> 1;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lo = bin.charCodeAt(i * 2);
    const hi = bin.charCodeAt(i * 2 + 1);
    const v = (hi << 8) | lo;
    out[i] = (v >= 0x8000 ? v - 0x10000 : v) / 32768;
  }
  return out;
}
