// Voice: the page opens a WebSocket here and gets speech back. Two providers
// sit behind it and speak the same protocol to the page:
//   elevenlabs  relayed to ElevenLabs' streaming endpoint with the API key attached
//   kokoro      a local model on the CPU (tts-kokoro.ts): free, no account
// The local voice is the default; the page asks for the one the person chose for the
// character with ?provider= and ?voice= on the socket address.
//
// Page -> server:  {type:"text", text, flush?}   then   {type:"end"}
// Server -> page:  ElevenLabs messages verbatim ({audio, alignment, isFinal...})
//                  or {type:"error", message}
import { WebSocket, type WebSocketServer } from 'ws';
import { KOKORO_DEFAULT_VOICE, loadKokoro, serveKokoro } from './tts-kokoro.js';

export type TtsProvider = 'elevenlabs' | 'kokoro';
// Local unless the cloud voice is asked for: the app works with no account and no key.
const DEFAULT_PROVIDER = 'kokoro' as TtsProvider;

import { elevenKey } from './settings.js';
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID ?? '21m00Tcm4TlvDq8ikWAM';
const MODEL_ID = process.env.ELEVENLABS_MODEL_ID ?? 'eleven_flash_v2_5';

// 24 kHz 16-bit mono PCM: no decoding step in the browser, so chunks can be
// scheduled the moment they arrive.
const OUTPUT_FORMAT = 'pcm_24000';

export const ttsSummary =
  DEFAULT_PROVIDER === 'kokoro' ? `local Kokoro, voice ${KOKORO_DEFAULT_VOICE}` : `model ${MODEL_ID}, key ${elevenKey() ? 'loaded' : 'MISSING'}`;

// Load the local model before the first sentence is asked for, so that one is not kept waiting.
if (DEFAULT_PROVIDER === 'kokoro') loadKokoro().catch((err) => console.error('[kokoro]', err));

export function attachTts(wss: WebSocketServer): void {
  wss.on('connection', (client, req) => {
    const query = new URL(req.url ?? '/', 'http://localhost').searchParams;
    const asked = query.get('provider');
    const provider: TtsProvider = asked === 'kokoro' || asked === 'elevenlabs' ? asked : DEFAULT_PROVIDER;
    if (provider === 'kokoro') {
      serveKokoro(client, query.get('voice') ?? KOKORO_DEFAULT_VOICE);
      return;
    }

    const fail = (message: string) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'error', message }));
        client.close();
      }
    };

    const key = elevenKey();
    if (!key) {
      fail('No ElevenLabs key is set. Add one in Settings, or choose a local voice.');
      return;
    }

    const url =
      `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(query.get('voice') ?? VOICE_ID)}/stream-input` +
      `?model_id=${encodeURIComponent(MODEL_ID)}&output_format=${OUTPUT_FORMAT}&sync_alignment=true`;
    const upstream = new WebSocket(url, { headers: { 'xi-api-key': key } });

    const pending: string[] = [];
    const sendUpstream = (payload: object) => {
      const data = JSON.stringify(payload);
      if (upstream.readyState === WebSocket.OPEN) upstream.send(data);
      else pending.push(data);
    };

    upstream.on('open', () => {
      // ElevenLabs expects a single space as the opening message.
      upstream.send(JSON.stringify({ text: ' ' }));
      for (const data of pending.splice(0)) upstream.send(data);
    });

    upstream.on('message', (data) => {
      if (client.readyState === WebSocket.OPEN) client.send(data.toString());
    });

    upstream.on('unexpected-response', (_req, res) => {
      fail(`ElevenLabs refused the connection (HTTP ${res.statusCode}). Check the API key and voice ID.`);
    });

    upstream.on('error', (err) => fail(`ElevenLabs connection error: ${err.message}`));

    upstream.on('close', () => {
      if (client.readyState === WebSocket.OPEN) client.close();
    });

    client.on('message', (raw) => {
      let msg: { type?: string; text?: string; flush?: boolean };
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.length > 0) {
        // Text chunks must end with a space so words are not glued together.
        const text = msg.text.endsWith(' ') ? msg.text : `${msg.text} `;
        sendUpstream({ text, flush: Boolean(msg.flush) });
      } else if (msg.type === 'end') {
        // An empty string tells ElevenLabs the utterance is complete.
        sendUpstream({ text: '' });
      }
    });

    client.on('close', () => {
      if (upstream.readyState === WebSocket.OPEN || upstream.readyState === WebSocket.CONNECTING) {
        upstream.close();
      }
    });
  });
}
