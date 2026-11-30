// Voice proxy: the page opens a WebSocket here, and this relays it to
// ElevenLabs' streaming text-to-speech endpoint with the API key attached.
// This file is the seam where another voice service would plug in.
//
// Page -> server:  {type:"text", text, flush?}   then   {type:"end"}
// Server -> page:  ElevenLabs messages verbatim ({audio, alignment, isFinal...})
//                  or {type:"error", message}
import { WebSocket, type WebSocketServer } from 'ws';

const API_KEY = process.env.ELEVENLABS_API_KEY ?? '';
const VOICE_ID = process.env.ELEVENLABS_VOICE_ID ?? '21m00Tcm4TlvDq8ikWAM';
const MODEL_ID = process.env.ELEVENLABS_MODEL_ID ?? 'eleven_flash_v2_5';

// 24 kHz 16-bit mono PCM: no decoding step in the browser, so chunks can be
// scheduled the moment they arrive.
const OUTPUT_FORMAT = 'pcm_24000';

export const ttsSummary = `model ${MODEL_ID}, key ${API_KEY ? 'loaded' : 'MISSING'}`;

export function attachTts(wss: WebSocketServer): void {
  wss.on('connection', (client) => {
    const fail = (message: string) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(JSON.stringify({ type: 'error', message }));
        client.close();
      }
    };

    if (!API_KEY) {
      fail('ELEVENLABS_API_KEY is not set. Copy .env.example to .env and add your key.');
      return;
    }

    const url =
      `wss://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(VOICE_ID)}/stream-input` +
      `?model_id=${encodeURIComponent(MODEL_ID)}&output_format=${OUTPUT_FORMAT}&sync_alignment=true`;
    const upstream = new WebSocket(url, { headers: { 'xi-api-key': API_KEY } });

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
