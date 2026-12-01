// Speech recognition setup for the page. The page streams microphone audio
// straight to ElevenLabs; this hands it a short-lived token so the API key
// never leaves the server.
import type { IncomingMessage, ServerResponse } from 'node:http';

const API_KEY = process.env.ELEVENLABS_API_KEY ?? '';
/** scribe_v3_live is the only realtime model that labels speakers. */
const MODEL_ID = process.env.ELEVENLABS_STT_MODEL_ID ?? 'scribe_v3_live';
/** Silence that ends a phrase. The service default is 1.5 s, far too slow for conversation;
 * below about 0.4 s a mid-sentence breath splits one request into two. */
const SILENCE_SECS = Number(process.env.STT_SILENCE_SECS ?? 0.5);

export const sttSummary = API_KEY ? `${MODEL_ID}, ${SILENCE_SECS}s end-of-phrase` : 'no key';

export async function handleSttToken(_req: IncomingMessage, res: ServerResponse): Promise<void> {
  const reply = (status: number, body: object) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (!API_KEY) {
    reply(503, { error: 'ELEVENLABS_API_KEY is not set in .env.' });
    return;
  }
  const upstream = await fetch('https://api.elevenlabs.io/v1/single-use-token/realtime_scribe', {
    method: 'POST',
    headers: { 'xi-api-key': API_KEY },
  });
  const body = (await upstream.json().catch(() => ({}))) as { token?: string };
  if (!upstream.ok || !body.token) {
    reply(502, { error: `ElevenLabs refused a recognition token (HTTP ${upstream.status}).` });
    return;
  }
  reply(200, { token: body.token, model: MODEL_ID, silenceSecs: SILENCE_SECS });
}
