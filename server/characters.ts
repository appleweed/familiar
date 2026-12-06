// The characters the agent can speak through.
//
// Each is a folder directly under characters/ holding a model and a character.json that
// describes it, found afresh each time so one added while the app runs appears in the list.
// There are two such places: the characters that come with the app, and a characters folder
// beside the settings, where a person can add their own without touching the app's files.
// See docs/characters.md.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTRAS, type Listed } from '../src/characters.js';

const APP = fileURLToPath(new URL('../', import.meta.url));
/** Beside the settings first, so a character there replaces one of the same name that came with the app. */
const DIRS = [...new Set([resolve('characters'), join(APP, 'characters')])];
/** The folder a character is in, or nothing when there is no such character. */
const folderOf = (id: string): string | undefined =>
  ID.test(id) ? DIRS.map((dir) => join(dir, id)).find((dir) => existsSync(join(dir, 'character.json'))) : undefined;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FILE = /^[\w][\w.-]*\.glb$/i;
const FOLDER = /^[\w][\w-]*$/;

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function read(id: string): Listed | undefined {
  const dir = folderOf(id);
  if (!dir) return undefined;
  try {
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
  const names = new Set<string>();
  for (const dir of DIRS) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) names.add(entry.name);
  }
  for (const name of [...names].sort()) {
    const character = read(name);
    if (character) found.push(character);
  }
  // A folder may not take the place of a character that is not part of the public project.
  return [...found.filter((c) => !EXTRAS.some((e) => e.id === c.id)), ...EXTRAS];
}

export const findCharacter = (id: string | null | undefined): Listed | undefined => listCharacters().find((c) => c.id === id);

/**
 * Where a character's tuning is: the files to read, later ones winning, and the one to write.
 *
 * It belongs in the character's folder. That folder is written to when it is beside the settings,
 * as it is for someone working on the project or on a character of their own. A folder inside an
 * installed app is not: it may not be writable and is replaced by the next update, so changes made
 * there are kept beside the settings instead and laid over what the character came with.
 */
export function tuningFiles(id: string): { read: string[]; write: string } {
  const local = resolve('character-tuning', `${ID.test(id) ? id : 'other'}.json`);
  const here = resolve('.') + sep;
  // Run from the project, the app's folder is the project. Packaged, it is the installed copy.
  const installed = resolve(APP) + sep !== here;
  const kept = (folder: string) => {
    const file = join(folder, 'tuning.json');
    const mine = file.startsWith(here) && !(installed && file.startsWith(resolve(APP) + sep));
    return mine ? { read: [file], write: file } : { read: [file, local], write: local };
  };
  const folder = folderOf(id);
  if (folder) return kept(folder);
  if (EXTRAS.some((e) => e.id === id)) {
    // A character that is not part of the public project has a folder for its tuning alone.
    const source = resolve('private', 'characters', id);
    return existsSync(resolve('private', 'src')) ? kept(source) : { read: [join(APP, 'dist-private', 'characters', id, 'tuning.json'), local], write: local };
  }
  return { read: [local], write: local };
}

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
  const dir = folderOf(id) ?? join(APP, 'characters', id);
  const file = join(dir, normalize(rest.slice(cut + 1)));
  // Models and clips only, and nothing outside the character's own folder.
  if (!ID.test(id) || !file.startsWith(dir + sep) || !/\.glb$/i.test(file) || !existsSync(file) || !statSync(file).isFile()) return refuse(404);
  res.writeHead(200, { 'content-type': 'model/gltf-binary', 'content-length': statSync(file).size, 'cache-control': 'no-cache' });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
  return true;
}
