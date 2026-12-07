// Local listening: speech recognition on the CPU, no account and no network
// once the models are downloaded (about 640 MB, on first use).
//
// The page streams microphone audio to WS /stt and gets transcripts back in
// the same message shapes ElevenLabs' realtime endpoint uses, so the page's
// recogniser code (src/ears-scribe.ts) drives either one:
//   page -> server  {message_type:"input_audio_chunk", audio_base_64, sample_rate}
//   server -> page  {message_type:"session_started"}
//                   {message_type:"partial_transcript", text}
//                   {message_type:"committed_transcript", text, segment_index}
//                   {message_type:"diarized_transcript", segment_index, text, words:[{text, speaker_id}]}
//
// How it works: Silero VAD finds where speech starts and stops; each finished
// stretch is transcribed by NVIDIA's Parakeet model (v3: 25 European languages,
// recognised without being told which), which writes punctuation
// and capitals. While someone is still talking, what they have said so far is
// transcribed every half second for the interim text. A speaker model then
// gives each stretch a speaker label, by comparing voices, so the page can
// follow one person.
//
// Other languages: Parakeet works out the language of each stretch by itself and cannot be
// told what to expect. A short answer ("oui"), or a learner's word said with an English accent
// ("bonjour"), it takes for English and writes down as English words. So when the conversation
// is not in English, or an app says the person is about to speak another language (a tutor),
// each stretch is also read by Whisper, which can be told the language. That reading is what
// the person sees; the agent is given Parakeet's as well when the two differ, because people
// drop back into English without warning.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { WebSocket, type WebSocketServer } from 'ws';
import { LANGUAGES, type Language } from './g2p/index.js';
import { expectedLanguage, onConversationLanguage, onSecondLanguage } from './language.js';
import { MODEL_THREADS, modelFile, modelFolder, sherpa } from './models.js';

const RATE = 16000;
/** Silence that ends a stretch of speech. Mirrors STT_SILENCE_SECS for the cloud recogniser. */
const SILENCE_SECS = Number(process.env.STT_SILENCE_SECS ?? 0.5);
/** How alike two voices must be (cosine similarity of their voice prints) to count as the same person. */
const SAME_SPEAKER = Number(process.env.STT_SAME_SPEAKER ?? 0.45);
/** Stretches shorter than this are too brief to tell voices apart, and are not labelled. */
const MIN_LABEL_SECS = 1.6;
/**
 * A voice that matches nobody heard so far only counts as a new person after this much speech.
 * A shorter stretch that matches nobody is left unlabelled: one word ("stop") is too little to
 * tell voices apart, and mistaking the listener for a stranger gets them ignored.
 */
const NEW_SPEAKER_SECS = 2.5;
type Sherpa = typeof sherpa;
interface Engine {
  sherpa: Sherpa;
  recognizer: InstanceType<Sherpa['OfflineRecognizer']>;
  speaker?: InstanceType<Sherpa['SpeakerEmbeddingExtractor']>;
  vadFile: string;
}

let engine: Promise<Engine> | undefined;

/** Loads the models once, downloading them on first use. */
export function loadLocalStt(): Promise<Engine> {
  engine ??= (async () => {
    const started = Date.now();
    const [vadFile, asrDir, speakerFile] = await Promise.all([
      modelFile('asr-models', 'silero_vad.onnx'),
      modelFolder('asr-models', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', 'tokens.txt', 'the speech recognition model, about 640 MB'),
      // Optional: without it everything still works, with no speaker labels. ("recongition" is the release's own spelling.)
      modelFile('speaker-recongition-models', 'nemo_en_titanet_small.onnx').catch((err) => {
        console.warn('[ears] no speaker model, voices will not be told apart:', err instanceof Error ? err.message : err);
        return undefined;
      }),
    ]);
    const recognizer = await sherpa.OfflineRecognizer.createAsync({
      featConfig: { sampleRate: RATE, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: join(asrDir, 'encoder.int8.onnx'), decoder: join(asrDir, 'decoder.int8.onnx'), joiner: join(asrDir, 'joiner.int8.onnx') },
        tokens: join(asrDir, 'tokens.txt'),
        modelType: 'nemo_transducer',
        numThreads: MODEL_THREADS,
        provider: 'cpu',
      },
    });
    const speaker = speakerFile ? new sherpa.SpeakerEmbeddingExtractor({ model: speakerFile, numThreads: 1, provider: 'cpu' }) : undefined;
    console.log(`[ears] local recognition ready in ${((Date.now() - started) / 1000).toFixed(1)}s${speaker ? '' : ' (no speaker model)'}`);
    return { sherpa, recognizer, speaker, vadFile };
  })();
  engine.catch(() => {
    engine = undefined;
  });
  return engine;
}

type Recognizer = Engine['recognizer'];

async function transcribe(recognizer: Recognizer, samples: Float32Array): Promise<string> {
  const stream = recognizer.createStream();
  stream.acceptWaveform({ samples, sampleRate: RATE });
  return (await recognizer.decodeAsync(stream)).text.trim();
}

const WHISPER = 'sherpa-onnx-whisper-small';
const seconds = new Map<Language, Promise<Recognizer>>();
/** Those that have finished loading: the interim text uses one only when it is there already. */
const loaded = new Map<Language, Recognizer>();

/** The recogniser that reads everything as one given language. Loaded when first wanted (about 375 MB on disk). */
export function loadSecondLanguage(language: Language): Promise<Recognizer> {
  let job = seconds.get(language);
  if (!job) {
    job = (async () => {
      const started = Date.now();
      const dir = await modelFolder('asr-models', WHISPER, 'small-tokens.txt', 'the model for hearing a second language, about 600 MB');
      // The archive also holds a larger copy of the model that is not used.
      for (const spare of ['small-encoder.onnx', 'small-decoder.onnx', 'test_wavs']) rmSync(join(dir, spare), { recursive: true, force: true });
      const recognizer = await sherpa.OfflineRecognizer.createAsync({
        featConfig: { sampleRate: RATE, featureDim: 80 },
        modelConfig: {
          whisper: { encoder: join(dir, 'small-encoder.int8.onnx'), decoder: join(dir, 'small-decoder.int8.onnx'), language, task: 'transcribe' },
          tokens: join(dir, 'small-tokens.txt'),
          numThreads: MODEL_THREADS,
          provider: 'cpu',
        },
      });
      console.log(`[ears] ready to hear ${LANGUAGES[language]} as well, in ${((Date.now() - started) / 1000).toFixed(1)}s`);
      loaded.set(language, recognizer);
      return recognizer;
    })();
    seconds.set(language, job);
    job.catch((err) => {
      console.error('[ears] second language:', err instanceof Error ? err.message : err);
      seconds.delete(language);
    });
  }
  return job;
}

// Get it ready when an app asks for it, not at the first phrase. Only once local listening is in use.
onSecondLanguage((language) => {
  if (engine) void loadSecondLanguage(language).catch(() => undefined);
});
onConversationLanguage(() => {
  const language = expectedLanguage();
  if (engine && language) void loadSecondLanguage(language).catch(() => undefined);
});

/** The same words, whatever the capitals, accents and punctuation. */
const plain = (s: string) => s.normalize('NFD').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/**
 * What was said. While a second language is expected, the reading in that language comes first,
 * as what the person most likely meant and what they see written; the ordinary reading follows
 * in brackets when it differs, for the agent, because they may have spoken the conversation's
 * language after all. The page leaves the bracketed part out of what it shows (src/main.ts).
 */
async function transcribeBoth(e: Engine, samples: Float32Array): Promise<string> {
  const language = expectedLanguage();
  const [text, other] = await Promise.all([
    transcribe(e.recognizer, samples),
    language
      ? loadSecondLanguage(language)
          .then((r) => transcribe(r, samples))
          .catch((err) => (console.error('[ears] second reading:', err instanceof Error ? err.message : err), ''))
      : '',
  ]);
  if (!text || !language || !other || plain(other) === plain(text)) return text;
  return `${other} (otherwise heard as: ${text})`;
}

function voicePrint(e: Engine, samples: Float32Array, spokenSecs: number): Float32Array | undefined {
  if (!e.speaker || spokenSecs < MIN_LABEL_SECS) return undefined;
  const stream = e.speaker.createStream();
  stream.acceptWaveform({ samples, sampleRate: RATE });
  if (!e.speaker.isReady(stream)) return undefined;
  const v = Float32Array.from(e.speaker.compute(stream, false));
  let norm = 0;
  for (const x of v) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return v.map((x) => x / norm);
}

const dot = (a: Float32Array, b: Float32Array) => a.reduce((sum, x, i) => sum + x * b[i], 0);

function concat(chunks: Float32Array[], total: number): Float32Array {
  const out = new Float32Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export function attachLocalStt(wss: WebSocketServer): void {
  wss.on('connection', (client) => {
    const send = (payload: object) => {
      if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(payload));
    };
    let closed = false;
    client.on('close', () => {
      closed = true;
    });

    void (async () => {
      let e: Engine;
      try {
        e = await loadLocalStt();
      } catch (err) {
        send({ message_type: 'error', error: `Local recognition could not start: ${err instanceof Error ? err.message : String(err)}` });
        client.close();
        return;
      }
      if (closed) return;
      const expected = expectedLanguage();
      if (expected) void loadSecondLanguage(expected).catch(() => undefined);
      const vad = new e.sherpa.Vad(
        {
          sileroVad: { model: e.vadFile, threshold: 0.5, minSpeechDuration: 0.2, minSilenceDuration: SILENCE_SECS, windowSize: 512, maxSpeechDuration: 25 },
          sampleRate: RATE,
          numThreads: 1,
          provider: 'cpu',
        },
        60,
      );

      /** Audio not yet handed to the detector: it takes 512 samples at a time. */
      let pending = new Float32Array(0);
      /** What has been said so far in the stretch in progress, for interim text, with a little audio from just before it. */
      let ongoing: Float32Array[] = [];
      let ongoingLength = 0;
      const lead: Float32Array[] = [];
      let wasSpeaking = false;
      let interimBusy = false;
      let lastInterim = 0;
      let segment = 0;
      /** One running average voice print per speaker heard on this connection. */
      const speakers: Array<{ print: Float32Array; count: number }> = [];
      // Finished stretches are transcribed one after another, in order.
      let chain: Promise<void> = Promise.resolve();

      const label = (print: Float32Array | undefined, spokenSecs: number): string | null => {
        if (!print) return null;
        let best = -1;
        let score = -1;
        speakers.forEach((s, i) => {
          const d = dot(s.print, print);
          if (d > score) {
            score = d;
            best = i;
          }
        });
        if (best >= 0 && score >= SAME_SPEAKER) {
          // Fold this stretch into what is known of that voice.
          const s = speakers[best];
          let norm = 0;
          for (let i = 0; i < s.print.length; i++) {
            s.print[i] = (s.print[i] * s.count + print[i]) / (s.count + 1);
            norm += s.print[i] * s.print[i];
          }
          norm = Math.sqrt(norm) || 1;
          for (let i = 0; i < s.print.length; i++) s.print[i] /= norm;
          s.count = Math.min(s.count + 1, 20);
          return `speaker_${best}`;
        }
        if (speakers.length > 0 && spokenSecs < NEW_SPEAKER_SECS) return null;
        speakers.push({ print: Float32Array.from(print), count: 1 });
        return `speaker_${speakers.length - 1}`;
      };

      /** @param spokenSecs how much of it the detector counted as speech, without the quiet either side */
      const finish = (samples: Float32Array, spokenSecs: number) => {
        const index = segment++;
        chain = chain
          .then(async () => {
            const text = await transcribeBoth(e, samples);
            if (!text || closed) return;
            send({ message_type: 'committed_transcript', text, segment_index: index });
            const speaker = label(voicePrint(e, samples, spokenSecs), spokenSecs);
            // One "word" carrying the whole stretch: one voice per stretch is all this can tell.
            send({ message_type: 'diarized_transcript', segment_index: index, text, words: [{ text, type: 'word', speaker_id: speaker }] });
          })
          .catch((err) => console.error('[ears]', err));
      };

      const interim = () => {
        if (interimBusy || ongoingLength < RATE * 0.35) return;
        interimBusy = true;
        lastInterim = Date.now();
        // The last fifteen seconds are plenty for showing progress.
        const audio = concat(ongoing, ongoingLength).slice(-RATE * 15);
        // The words appearing as the person speaks are in the language expected of them.
        const expected = expectedLanguage();
        transcribe((expected && loaded.get(expected)) || e.recognizer, audio)
          .then((text) => {
            if (text && wasSpeaking && !closed) send({ message_type: 'partial_transcript', text });
          })
          .catch(() => undefined)
          .finally(() => {
            interimBusy = false;
          });
      };

      client.on('message', (raw) => {
        let msg: { message_type?: string; audio_base_64?: string };
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.message_type !== 'input_audio_chunk' || !msg.audio_base_64) return;
        const bytes = Buffer.from(msg.audio_base_64, 'base64');
        const chunk = new Float32Array(bytes.length >> 1);
        for (let i = 0; i < chunk.length; i++) chunk[i] = bytes.readInt16LE(i * 2) / 32768;

        const joined = new Float32Array(pending.length + chunk.length);
        joined.set(pending);
        joined.set(chunk, pending.length);
        let at = 0;
        for (; at + 512 <= joined.length; at += 512) vad.acceptWaveform(joined.subarray(at, at + 512));
        pending = joined.slice(at);

        const speaking = vad.isDetected();
        if (speaking) {
          if (!wasSpeaking) {
            // Start the interim audio with the moment just before speech was noticed.
            ongoing = [...lead];
            ongoingLength = ongoing.reduce((n, c) => n + c.length, 0);
          }
          ongoing.push(chunk);
          ongoingLength += chunk.length;
          if (Date.now() - lastInterim > 500) interim();
        } else {
          lead.push(chunk);
          if (lead.length > 5) lead.shift();
        }
        wasSpeaking = speaking;

        while (!vad.isEmpty()) {
          const done = vad.front(false);
          vad.pop();
          // Transcribe our own copy when there is one: it starts a moment before the detector
          // noticed speech, and the detector's cut can clip the first sound of a short word.
          const audio = ongoingLength >= done.samples.length ? concat(ongoing, ongoingLength) : Float32Array.from(done.samples);
          ongoing = [];
          ongoingLength = 0;
          finish(audio, done.samples.length / RATE);
        }
      });

      send({ message_type: 'session_started', session_id: 'local', config: { model_id: 'parakeet-tdt-0.6b-v3 (local)', vad_silence_threshold_secs: SILENCE_SECS } });
    })();
  });
}
