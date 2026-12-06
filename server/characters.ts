// The characters the agent can speak through.
//
// Each is a folder directly under characters/ holding a model and a character.json that
// describes it, found afresh each time so one added while the app runs appears in the list.
// See docs/characters.md.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRAS, type Listed } from '../src/characters.js';

const DIR = fileURLToPath(new URL('../characters/', import.meta.url));
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FILE = /^[\w][\w.-]*\.glb$/i;
const FOLDER = /^[\w][\w-]*$/;

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function read(id: string): Listed | undefined {
  if (!ID.test(id)) return undefined;
  try {
    const dir = join(DIR, id);
    const about = JSON.parse(readFileSync(join(dir, 'character.json'), 'utf8')) as Record<string, unknown>;
    const file = words(about.model, 80);
    const name = words(about.name, 40);
    if (!name || !FILE.test(file) || !existsSync(join(dir, file))) return undefined;
    const voice = about.voice as { provider?: unknown; voice?: unknown } | undefined;
    const provider = voice?.provider === 'kokoro' || voice?.provider === 'elevenlabs' ? voice.provider : undefined;
    const animations = FOLDER.test(words(about.animations, 40)) ? words(about.animations, 40) : undefined;
    return {
      id,
      name,
      file,
      model: `/characters/${id}/${file}`,
      animations,
      clips: animations ? `/characters/${id}/${animations}` : undefined,
      walk: about.walk === 'male' || about.walk === 'female' ? about.walk : undefined,
      credit: words(about.credit, 300) || undefined,
      voice: provider ? { provider, voice: words(voice?.voice, 80) || undefined } : undefined,
    };
  } catch {
    return undefined;
  }
}

/** Every character there is, the ones in characters/ first, in the order of their folder names. */
export function listCharacters(): Listed[] {
  const found: Listed[] = [];
  if (existsSync(DIR)) {
    for (const entry of readdirSync(DIR, { withFileTypes: true })) {
      const character = entry.isDirectory() ? read(entry.name) : undefined;
      if (character) found.push(character);
    }
  }
  // A folder may not take the place of a character that is not part of the public project.
  return [...found.filter((c) => !EXTRAS.some((e) => e.id === c.id)), ...EXTRAS];
}

export const findCharacter = (id: string | null | undefined): Listed | undefined => listCharacters().find((c) => c.id === id);

/** Serves the list (/characters.json) and each character's models and clips. Returns false for any other path. */
export function handleCharacters(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  if (path !== '/characters.json' && !path.startsWith('/characters/')) return false;
  const refuse = (status: number) => {
    res.writeHead(status);
    res.end();
    return true;
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(405);
  if (path === '/characters.json') {
    const body = JSON.stringify(listCharacters());
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  }
  let rest: string;
  try {
    rest = decodeURIComponent(path.slice('/characters/'.length));
  } catch {
    return refuse(400);
  }
  const cut = rest.indexOf('/');
  const id = cut > 0 ? rest.slice(0, cut) : '';
  const dir = join(DIR, id);
  const file = join(dir, normalize(rest.slice(cut + 1)));
  // Models and clips only, and nothing outside the character's own folder.
  if (!ID.test(id) || !file.startsWith(dir + sep) || !/\.glb$/i.test(file) || !existsSync(file) || !statSync(file).isFile()) return refuse(404);
  res.writeHead(200, { 'content-type': 'model/gltf-binary', 'content-length': statSync(file).size, 'cache-control': 'no-cache' });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
  return true;
}
