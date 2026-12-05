// What the person sets in the app's Settings: the ElevenLabs key and which voice
// each character speaks with. Kept in settings.json beside tuning.json.
//
//   GET  /settings      what is set (never the key itself, only its last four characters)
//   POST /settings      { elevenlabsKey } to set or clear the key, { character, voice } to give a character a voice,
//                       { listening } to choose local or cloud speech recognition, { language } for the conversation's language
//   GET  /voices        voices to choose from: ?source=local | mine | library, with &search=
//   POST /voices/add    copies a voice from the public library into the person's ElevenLabs account
//
// The key stays on this side: the page asks this server to look voices up for it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { isLanguage, type Language } from './g2p/index.js';
import { setConversationLanguage } from './language.js';
import { kokoroVoices } from './tts-kokoro.js';

const FILE = resolve('settings.json');
const API = 'https://api.elevenlabs.io';

export interface CharacterVoice {
  provider: 'kokoro' | 'elevenlabs';
  voice: string;
  /** What to call it in the app. */
  name?: string;
  /** What it sounds like, in a few words: told to the agent so it can play the part. */
  about?: string;
}

/** The voice the person chose for a character, if any. */
export function chosenVoice(character: string): CharacterVoice | undefined {
  return settings.voices?.[character];
}

interface Settings {
  elevenlabsKey?: string;
  listening?: 'local' | 'elevenlabs';
  /** The language of the conversation: what the local voice speaks and the local recogniser expects. */
  language?: Language;
  voices?: Record<string, CharacterVoice>;
  /** The character on screen when the app was last used, so it comes back next time. */
  lastCharacter?: string;
}

let settings: Settings = {};
try {
  if (existsSync(FILE)) settings = JSON.parse(readFileSync(FILE, 'utf8')) as Settings;
} catch (err) {
  console.warn('[settings] settings.json could not be read, starting empty:', err instanceof Error ? err.message : err);
}

if (isLanguage(settings.language)) setConversationLanguage(settings.language);

/** Changes the conversation's language and keeps the choice. */
export function chooseLanguage(lang: Language): void {
  settings.language = lang;
  setConversationLanguage(lang);
  save();
}

function save(): void {
  writeFileSync(FILE, `${JSON.stringify(settings, null, 2)}\n`);
}

/** The ElevenLabs key entered in Settings. Empty when there is none. */
export function elevenKey(): string {
  return settings.elevenlabsKey ?? '';
}

/** Which speech recognition is used unless something asks otherwise. The cloud one needs a key. */
export function listeningDefault(): 'local' | 'elevenlabs' {
  return settings.listening === 'elevenlabs' && elevenKey() ? 'elevenlabs' : 'local';
}

function summary(): object {
  const key = elevenKey();
  return {
    hasKey: Boolean(key),
    // Enough to recognise which key it is, and no more.
    keyHint: key ? `…${key.slice(-4)}` : '',
    listening: listeningDefault(),
    language: settings.language ?? 'en',
    voices: settings.voices ?? {},
    lastCharacter: settings.lastCharacter,
  };
}

/** Which recogniser the page last connected to, and when: what is really in use, not just what is set. */
let earsLive: { provider: string; at: number } | null = null;
export function noteEars(provider: string): void {
  earsLive = { provider, at: Date.now() };
}

/** What the app is using right now, and the ElevenLabs account's usage, in plain lines for the agent. */
export async function statusReport(): Promise<string> {
  const lines: string[] = [];
  const name = (p: string) => (p === 'local' ? 'local (on this computer)' : 'ElevenLabs (cloud)');
  lines.push(`Speech recognition set to: ${name(listeningDefault())}.`);
  if (earsLive) lines.push(`Last recognition connection: ${name(earsLive.provider)}, ${Math.round((Date.now() - earsLive.at) / 1000)} seconds ago.`);
  for (const [who, v] of Object.entries(settings.voices ?? {})) lines.push(`Voice chosen for ${who}: ${v.name ?? v.voice} (${v.provider === 'kokoro' ? 'local' : 'ElevenLabs'}).`);
  if (!elevenKey()) {
    lines.push('No ElevenLabs key is saved, so nothing is being spent there: voices and listening are local.');
    return lines.join('\n');
  }
  try {
    const sub = await eleven('/v1/user/subscription');
    const used = Number(sub?.character_count ?? 0);
    const limit = Number(sub?.character_limit ?? 0);
    lines.push(`ElevenLabs plan: ${sub?.tier ?? 'unknown'} (${sub?.status ?? 'status unknown'}).`);
    lines.push(`Credits used this period: ${used.toLocaleString('en-US')} of ${limit.toLocaleString('en-US')}${limit ? ` (${Math.round((used / limit) * 100)}%)` : ''}; ${Math.max(0, limit - used).toLocaleString('en-US')} left.`);
    if (sub?.next_character_count_reset_unix) lines.push(`Resets on ${new Date(sub.next_character_count_reset_unix * 1000).toISOString().slice(0, 10)}.`);
  } catch (err) {
    lines.push(`ElevenLabs usage could not be read: ${err instanceof Error ? err.message : String(err)}`);
  }
  return lines.join('\n');
}

class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Calls ElevenLabs with the key and returns the parsed answer, or a readable refusal. */
async function eleven(path: string, init: RequestInit = {}, key = elevenKey()): Promise<any> {
  if (!key) throw new Refused(400, 'No ElevenLabs key is set. Add one in Settings.');
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { ...init, headers: { 'xi-api-key': key, 'content-type': 'application/json', ...init.headers } });
  } catch {
    throw new Refused(502, 'Could not reach ElevenLabs. Check the internet connection.');
  }
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    const detail = body?.detail;
    const said = typeof detail === 'string' ? detail : (detail?.message ?? `HTTP ${res.status}`);
    throw new Refused(res.status === 401 ? 401 : 502, res.status === 401 ? `ElevenLabs did not accept the key: ${said}` : `ElevenLabs: ${said}`);
  }
  return body;
}

interface VoiceRow {
  id: string;
  name: string;
  /** A few words on what it sounds like. */
  about: string;
  /** The longer description its maker wrote, when there is one. */
  detail?: string;
  /** A short recording to listen to, when the service has one. */
  sample?: string;
  /** Library voices: the owner, needed to copy the voice into the account. */
  owner?: string;
  /** Library voices: already usable from this account. */
  added?: boolean;
}

const words = (...parts: Array<string | undefined | null>): string => parts.filter(Boolean).join(' · ');

async function listVoices(source: string, search: string): Promise<VoiceRow[]> {
  if (source === 'local') {
    const want = search.toLowerCase();
    const KIND: Record<string, string> = { a: 'American', b: 'British', e: 'Spanish', f: 'French', h: 'Hindi', i: 'Italian', j: 'Japanese', p: 'Portuguese', z: 'Chinese' };
    return (await kokoroVoices())
      .map((id) => ({ id, name: id.slice(3).replace(/^./, (c) => c.toUpperCase()), about: words(KIND[id[0]], id[1] === 'f' ? 'female' : id[1] === 'm' ? 'male' : '') }))
      .filter((v) => !want || `${v.id} ${v.name} ${v.about}`.toLowerCase().includes(want));
  }
  const q = new URLSearchParams({ page_size: '40' });
  // Counting every match costs the service time, and the number is not shown.
  if (source !== 'library') q.set('include_total_count', 'false');
  if (search) q.set('search', search);
  if (source === 'library') {
    const body = await eleven(`/v1/shared-voices?${q}`);
    return ((body?.voices ?? []) as any[]).map((v) => ({
      id: String(v.voice_id),
      name: String(v.name ?? 'Unnamed'),
      // Some library voices are closed to free accounts or cost extra credits; say so before it is chosen.
      about: words(v.gender, v.age?.replace('_', ' '), v.accent, v.descriptive, v.use_case?.replace(/_/g, ' '), v.free_users_allowed === false || v.rate > 1 ? 'paid plans only' : ''),
      detail: typeof v.description === 'string' ? v.description.slice(0, 300) : undefined,
      sample: v.preview_url || undefined,
      owner: v.public_owner_id ? String(v.public_owner_id) : undefined,
      added: Boolean(v.is_added_by_user),
    }));
  }
  const body = await eleven(`/v2/voices?${q}`);
  return ((body?.voices ?? []) as any[]).map((v) => ({
    id: String(v.voice_id),
    name: String(v.name ?? 'Unnamed'),
    about: words(v.labels?.gender, v.labels?.age?.replace('_', ' '), v.labels?.accent, v.labels?.descriptive ?? v.labels?.description, v.category),
    detail: typeof v.description === 'string' ? v.description.slice(0, 300) : undefined,
    sample: v.preview_url || undefined,
  }));
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 20_000) throw new Refused(413, 'Too much sent.');
    chunks.push(chunk as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new Refused(400, 'That was not valid JSON.');
  }
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** Only the app's own page may read or change settings: not another site open in the person's browser. */
function fromOurPage(req: IncomingMessage): boolean {
  if (!LOCAL.test(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  if (!origin) return req.method === 'GET' && req.headers['sec-fetch-site'] !== 'cross-site';
  try {
    return LOCAL.test(new URL(origin).host);
  } catch {
    return false;
  }
}

/** Answers the settings and voice requests. Returns false for any other path. */
export function handleSettings(req: IncomingMessage, res: ServerResponse, path: string, query: URLSearchParams): boolean {
  if (path !== '/settings' && path !== '/voices' && path !== '/voices/add') return false;
  const reply = (status: number, body: object) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  (async () => {
    if (!fromOurPage(req)) throw new Refused(403, 'Only the Familiar page may use this.');
    if (path === '/settings' && req.method === 'GET') return reply(200, summary());
    if (path === '/settings' && req.method === 'POST') {
      const body = await readBody(req);
      let account: object | undefined;
      if ('elevenlabsKey' in body) {
        const key = typeof body.elevenlabsKey === 'string' ? body.elevenlabsKey.trim() : '';
        if (key) {
          // Try it before keeping it, so a mistyped key is caught here and not at the first sentence.
          try {
            const user = await eleven('/v1/user/subscription', {}, key);
            account = { tier: user?.tier, used: user?.character_count, limit: user?.character_limit };
          } catch (err) {
            // A key limited to certain uses may not be allowed to read the account. It is still a
            // good key if it can list voices; only when that fails too is it refused.
            await eleven('/v2/voices?page_size=1&include_total_count=false', {}, key).catch(() => {
              throw err;
            });
          }
          settings.elevenlabsKey = key;
        } else {
          delete settings.elevenlabsKey;
        }
        save();
      }
      if (body.listening === 'local' || body.listening === 'elevenlabs') {
        settings.listening = body.listening;
        save();
      }
      if (isLanguage(body.language)) chooseLanguage(body.language);
      if (typeof body.lastCharacter === 'string' && /^[\w-]{1,40}$/.test(body.lastCharacter) && body.lastCharacter !== settings.lastCharacter) {
        settings.lastCharacter = body.lastCharacter;
        save();
      }
      if (typeof body.character === 'string' && /^[\w-]{1,40}$/.test(body.character)) {
        const v = body.voice;
        settings.voices ??= {};
        if (v && (v.provider === 'kokoro' || v.provider === 'elevenlabs') && typeof v.voice === 'string' && /^[\w-]{1,80}$/.test(v.voice)) {
          settings.voices[body.character] = { provider: v.provider, voice: v.voice, name: typeof v.name === 'string' ? v.name.slice(0, 80) : undefined, about: typeof v.about === 'string' ? v.about.slice(0, 400) : undefined };
        } else {
          delete settings.voices[body.character];
        }
        save();
      }
      return reply(200, { ...summary(), account });
    }
    if (path === '/voices' && req.method === 'GET') {
      return reply(200, { voices: await listVoices(query.get('source') ?? 'local', (query.get('search') ?? '').slice(0, 80)) });
    }
    if (path === '/voices/add' && req.method === 'POST') {
      const body = await readBody(req);
      if (!/^[\w-]{1,80}$/.test(body.owner ?? '') || !/^[\w-]{1,80}$/.test(body.id ?? '')) throw new Refused(400, 'Which voice?');
      const added = await eleven(`/v1/voices/add/${body.owner}/${body.id}`, { method: 'POST', body: JSON.stringify({ new_name: String(body.name ?? 'Voice').slice(0, 80) }) });
      return reply(200, { id: String(added?.voice_id ?? body.id) });
    }
    throw new Refused(405, 'Not that way.');
  })().catch((err) => {
    if (!(err instanceof Refused)) console.error('[settings]', err);
    if (!res.headersSent) reply(err instanceof Refused ? err.status : 500, { error: err instanceof Refused ? err.message : 'Something went wrong.' });
  });
  return true;
}
