// Local voice: Kokoro-82M running on the CPU through sherpa-onnx, no account and
// no network once the model is downloaded (about 350 MB, on first use).
//
// It speaks the same protocol to the page as the ElevenLabs proxy in tts.ts:
// {audio: base64 16-bit PCM at 24 kHz, alignment: {chars, charStartTimesMs,
// charDurationsMs}} per piece of speech, so the page cannot tell them apart.
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { MODEL_THREADS, modelFolder, sherpa } from './models.js';

export const KOKORO_DEFAULT_VOICE = process.env.KOKORO_VOICE ?? 'af_heart';

/**
 * The English voices, in the model's own order: a voice is chosen by its position.
 * a/b is American or British, f/m female or male. (The model also holds voices for
 * other languages after these; they need their own pronunciation tables.)
 */
const VOICES = [
  'af_alloy', 'af_aoede', 'af_bella', 'af_heart', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
];

interface Engine {
  voices: Record<string, number>;
  generate(text: string, options: { voice: string; speed?: number }): Promise<{ audio: Float32Array; sampling_rate: number }>;
}

let engine: Promise<Engine> | undefined;

/** Loads the model once; later callers share it. Downloads it on first use. */
export function loadKokoro(): Promise<Engine> {
  engine ??= (async () => {
    const started = Date.now();
    const dir = await modelFolder('tts-models', 'kokoro-multi-lang-v1_0', 'voices.bin', 'the local voice, about 350 MB');
    const tts = await sherpa.OfflineTts.createAsync({
      model: {
        kokoro: { model: join(dir, 'model.onnx'), voices: join(dir, 'voices.bin'), tokens: join(dir, 'tokens.txt'), lexicon: join(dir, 'lexicon-us-en.txt') },
        numThreads: MODEL_THREADS,
        provider: 'cpu',
      },
      maxNumSentences: 1,
    });
    const voices = Object.fromEntries(VOICES.map((name, id) => [name, id]));
    console.log(`[kokoro] ready in ${((Date.now() - started) / 1000).toFixed(1)}s (${VOICES.length} voices)`);
    return {
      voices,
      async generate(text, { voice, speed }) {
        // Electron does not allow buffers that live outside its own memory, so ask for a copy.
        const out = await tts.generateAsync({ text, sid: voices[voice] ?? voices.af_heart, speed: speed ?? 1, enableExternalBuffer: false });
        return { audio: Float32Array.from(out.samples), sampling_rate: out.sampleRate };
      },
    };
  })();
  engine.catch(() => {
    engine = undefined;
  });
  return engine;
}

/**
 * Cuts text into pieces to synthesise one at a time. The first piece is kept
 * short so speech starts quickly; the rest go sentence by sentence.
 */
export function splitForSpeech(text: string): string[] {
  const sentences = text.match(/[^.!?…]+[.!?…]+["')\]]*|[^.!?…]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
  const first = sentences[0];
  if (first && first.length > 70) {
    // A long opening sentence: break at the first comma or dash that leaves a few words either side.
    const cut = first.slice(18).search(/[,;:—–]\s/);
    if (cut >= 0 && first.length - (cut + 19) > 12) sentences.splice(0, 1, first.slice(0, cut + 19).trim(), first.slice(cut + 19).trim());
  }
  return sentences;
}

const PAUSE = /[.!?…,;:—–]/;

/** How much voiced time a character takes relative to a consonant. Punctuation takes none: it falls in the gaps. */
function weight(ch: string): number {
  if (/\s/.test(ch)) return 0.3;
  if (/[aeiouAEIOU]/.test(ch)) return 1.15;
  if (/[\p{L}\p{N}]/u.test(ch)) return 1;
  return 0;
}

const FRAME_MS = 10;

/**
 * Works out when each character is spoken. The model gives no timings, so they
 * come from the sound itself: the loudness of the audio shows where the voice
 * starts, stops and pauses, and the letters are fitted to the voiced stretches
 * only. When the pauses in the audio match the punctuation in the text one for
 * one, each clause is fitted to its own stretch, which keeps a long sentence
 * from drifting.
 * @returns start and duration of each character in milliseconds from the start of the audio
 */
export function alignToAudio(chars: string[], audio: Float32Array, rate: number): { starts: number[]; durs: number[]; matched: boolean } {
  const hop = Math.round((rate * FRAME_MS) / 1000);
  const frames = Math.max(1, Math.floor(audio.length / hop));
  const rms = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += audio[j] * audio[j];
    rms[i] = Math.sqrt(sum / hop);
  }
  const loud = Float32Array.from(rms).sort()[Math.floor(frames * 0.95)];
  const threshold = Math.max(0.003, loud * 0.1);
  const voiced = Array.from(rms, (v) => v > threshold);
  // Close gaps too short to be a pause (a stop consonant), and drop clicks.
  const runsOf = (mask: boolean[], value: boolean) => {
    const runs: Array<[number, number]> = [];
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] !== value) continue;
      let j = i;
      while (j + 1 < mask.length && mask[j + 1] === value) j++;
      runs.push([i, j]);
      i = j;
    }
    return runs;
  };
  for (const [a, b] of runsOf(voiced, false)) if (a > 0 && b < frames - 1 && b - a + 1 <= 6) voiced.fill(true, a, b + 1);
  for (const [a, b] of runsOf(voiced, true)) if (b - a + 1 <= 2) voiced.fill(false, a, b + 1);

  // Stretches of speech, split wherever the voice stops for 150 ms or more.
  const phrases: Array<[number, number]> = [];
  for (const [a, b] of runsOf(voiced, true)) {
    const last = phrases[phrases.length - 1];
    if (last && a - last[1] - 1 < 15) last[1] = b;
    else phrases.push([a, b]);
  }
  if (!phrases.length) phrases.push([0, frames - 1]);

  // Clauses of the text: each runs up to and including its pause punctuation and the spaces after it.
  const clauses: Array<[number, number]> = [];
  let from = 0;
  for (let i = 0; i < chars.length; i++) {
    const endsClause = PAUSE.test(chars[i]) && (i + 1 >= chars.length || !PAUSE.test(chars[i + 1]));
    if (!endsClause) continue;
    let to = i;
    while (to + 1 < chars.length && /\s/.test(chars[to + 1])) to++;
    if (chars.slice(from, to + 1).some((c) => weight(c) >= 1)) {
      clauses.push([from, to]);
      from = to + 1;
    }
  }
  if (from < chars.length) {
    if (chars.slice(from).some((c) => weight(c) >= 1) || !clauses.length) clauses.push([from, chars.length - 1]);
    else clauses[clauses.length - 1][1] = chars.length - 1;
  }

  const matched = clauses.length === phrases.length;
  const pairs: Array<{ clause: [number, number]; span: [number, number] }> = matched
    ? clauses.map((clause, i) => ({ clause, span: phrases[i] }))
    : [{ clause: [0, chars.length - 1], span: [phrases[0][0], phrases[phrases.length - 1][1]] }];

  const starts = new Array<number>(chars.length).fill(0);
  const durs = new Array<number>(chars.length).fill(0);
  for (const { clause, span } of pairs) {
    // Voiced frames inside this stretch, in order: character k of weight w takes the next w's worth of them.
    const slots: number[] = [];
    for (let i = span[0]; i <= span[1]; i++) if (voiced[i]) slots.push(i);
    if (!slots.length) slots.push(span[0]);
    let total = 0;
    for (let i = clause[0]; i <= clause[1]; i++) total += weight(chars[i]);
    let used = 0;
    for (let i = clause[0]; i <= clause[1]; i++) {
      const at = Math.min(slots.length - 1, Math.floor((used / Math.max(total, 1e-6)) * slots.length));
      starts[i] = slots[at] * FRAME_MS;
      used += weight(chars[i]);
    }
    // After the last voiced frame: the trailing punctuation sits in the silence that follows.
    const end = (span[1] + 1) * FRAME_MS;
    for (let i = clause[1]; i >= clause[0] && weight(chars[i]) === 0; i--) starts[i] = end;
  }
  for (let i = 0; i < chars.length; i++) {
    const next = i + 1 < chars.length ? starts[i + 1] : frames * FRAME_MS;
    durs[i] = Math.max(0, next - starts[i]);
  }
  return { starts, durs, matched };
}

function toPcm16(samples: Float32Array): Buffer {
  const out = Buffer.allocUnsafe(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(s < 0 ? s * 32768 : s * 32767), i * 2);
  }
  return out;
}

// One utterance is synthesised at a time: the model uses every core already.
let queue: Promise<void> = Promise.resolve();

/** Names of the local voices, loading the model if need be. */
export async function kokoroVoices(): Promise<string[]> {
  return Object.keys((await loadKokoro()).voices);
}

/** Handles one page connection: gathers the text, then streams speech back piece by piece. */
export function serveKokoro(client: WebSocket, voice: string): void {
  let text = '';
  let closed = false;
  client.on('close', () => {
    closed = true;
  });
  const fail = (message: string) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ type: 'error', message }));
      client.close();
    }
  };

  const run = async () => {
    const tts = await loadKokoro();
    const chosen = voice in tts.voices ? voice : KOKORO_DEFAULT_VOICE;
    let offsetMs = 0;
    for (const piece of splitForSpeech(text)) {
      if (closed) return;
      const { audio, sampling_rate } = await tts.generate(piece, { voice: chosen });
      if (closed) return;
      const durationMs = (audio.length / sampling_rate) * 1000;
      const chars = [...piece];
      const timing = alignToAudio(chars, audio, sampling_rate);
      const starts = timing.starts.map((ms) => Math.round(offsetMs + ms));
      const durs = timing.durs.map(Math.round);
      client.send(
        JSON.stringify({
          audio: toPcm16(audio).toString('base64'),
          alignment: { chars, charStartTimesMs: starts, charDurationsMs: durs },
        }),
      );
      offsetMs += durationMs;
    }
    if (client.readyState === WebSocket.OPEN) {
      client.send(JSON.stringify({ isFinal: true }));
      client.close();
    }
  };

  client.on('message', (raw) => {
    let msg: { type?: string; text?: string };
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.type === 'text' && typeof msg.text === 'string') text += `${msg.text} `;
    else if (msg.type === 'end') {
      queue = queue.then(run).catch((err) => fail(`Local voice failed: ${err instanceof Error ? err.message : String(err)}`));
    }
  });
}
