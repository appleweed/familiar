// Games the person and the agent play together inside the window, and apps they use together.
//
// Both are the same thing underneath: a folder holding a web page and a short file that
// describes it (game.json under games/, app.json under apps/). The page runs in
// a sandboxed frame on the avatar page and never talks to this server for anything but its
// own files: what the agent sees of it, and the moves the agent makes, pass through the
// avatar page (src/games.ts) and the hub. See docs/games.md and docs/apps.md.
//
// Every one is a folder directly under `games/` or `apps/` in the project, which are packed
// with the app. What one saves is kept in `app-data/` beside the settings.
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isLanguage, type Language } from './g2p/index.js';

export type Kind = 'game' | 'app';

export interface Game {
  kind: Kind;
  /** The folder name: how the game is asked for. */
  id: string;
  name: string;
  /** One line saying what it is. */
  description: string;
  /** How the agent plays it, in the author's words. */
  guide: string;
  /** The page to open, inside the folder. */
  entry: string;
  /** Other servers the page may talk to, as origins. With none it can reach only its own files. */
  network: string[];
  /** A language the person speaks in it besides the conversation's: what a tutor teaches. */
  language?: Language;
  dir: string;
}

/** Where each kind lives, the file that describes one, and the script its page loads to talk to the app. */
const KINDS: Record<Kind, { dir: string; route: string; about: string; link: string }> = {
  game: { dir: fileURLToPath(new URL('../games/', import.meta.url)), route: 'games', about: 'game.json', link: 'familiar-game.js' },
  app: { dir: fileURLToPath(new URL('../apps/', import.meta.url)), route: 'apps', about: 'app.json', link: 'familiar-app.js' },
};
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ORIGIN = /^(https|wss):\/\/[a-z0-9.-]+(:\d+)?$/i;

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function readGame(kind: Kind, dir: string, id: string): Game | undefined {
  if (!ID.test(id)) return undefined;
  try {
    const about = JSON.parse(readFileSync(join(dir, KINDS[kind].about), 'utf8')) as Record<string, unknown>;
    const entry = words(about.entry, 200) || 'index.html';
    if (!words(about.name, 60) || !existsSync(join(dir, entry))) return undefined;
    return {
      kind,
      id,
      name: words(about.name, 60),
      description: words(about.description, 300),
      guide: words(about.guide, 4000),
      entry,
      language: isLanguage(about.language) ? about.language : undefined,
      network: Array.isArray(about.network) ? about.network.filter((o): o is string => typeof o === 'string' && ORIGIN.test(o)).slice(0, 8) : [],
      dir,
    };
  } catch {
    return undefined;
  }
}

/** Every game, or every app. Read afresh each time, so a folder added while the app runs is found. */
export function listGames(kind: Kind): Game[] {
  const root = KINDS[kind].dir;
  if (!existsSync(root)) return [];
  const found: Game[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const game = readGame(kind, join(root, entry.name), entry.name);
    if (game) found.push(game);
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

export const findGame = (kind: Kind, id: string): Game | undefined => listGames(kind).find((g) => g.id === id);

/** The address the avatar page opens the game at. */
export const gameUrl = (game: Game): string => `/${KINDS[game.kind].route}/${game.id}/${game.entry}`;

// What a game or app has asked to keep: one JSON file each, beside the settings.
const SAVE_DIR = resolve('app-data');
/** The most one may keep. */
export const SAVE_MAX = 256 * 1024;
const saveFile = (game: Pick<Game, 'kind' | 'id'>) => join(SAVE_DIR, `${game.kind}-${game.id}.json`);

/** What the game saved last time, as JSON text, or null. */
export function loadSaved(game: Pick<Game, 'kind' | 'id'>): string | null {
  try {
    const text = readFileSync(saveFile(game), 'utf8');
    JSON.parse(text);
    return text.length <= SAVE_MAX ? text : null;
  } catch {
    return null;
  }
}

/** Keeps what the game asked to save. Returns false when it is not JSON or is too big. */
export function writeSaved(game: Pick<Game, 'kind' | 'id'>, text: string): boolean {
  if (!ID.test(game.id) || text.length > SAVE_MAX) return false;
  try {
    JSON.parse(text);
    mkdirSync(SAVE_DIR, { recursive: true });
    // Written beside and moved into place, so a crash half way never leaves a broken file.
    const file = saveFile(game);
    writeFileSync(`${file}.part`, text);
    renameSync(`${file}.part`, file);
    return true;
  } catch {
    return false;
  }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.glb': 'model/gltf-binary',
  '.txt': 'text/plain; charset=utf-8', '.bin': 'application/octet-stream',
};

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * What a game page may load and reach: its own folder, the link script, and the servers
 * its game.json names. Nothing else on this computer or the internet.
 */
function policy(game: Game, host: string): string {
  const here = LOCAL_HOST.test(host) ? `http://${host}` : 'http://127.0.0.1';
  const own = `${here}/${KINDS[game.kind].route}/${game.id}/`;
  const links = Object.values(KINDS).map((k) => `${here}/${k.route}/${k.link}`).join(' ');
  const net = game.network.join(' ');
  return [
    "default-src 'none'",
    `script-src ${own} ${links} 'unsafe-inline' 'wasm-unsafe-eval'`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `media-src ${own} data: blob:`,
    `worker-src ${own} blob:`,
    `connect-src ${own} ${net}`.trim(),
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
}

/** Serves /games/… and /apps/…: the link scripts and the files of each one. Returns false for any other path. */
export function handleGames(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  const kind = (Object.keys(KINDS) as Kind[]).find((k) => path.startsWith(`/${KINDS[k].route}/`));
  if (!kind) return false;
  const { dir, route, link } = KINDS[kind];
  const refuse = (status: number) => {
    res.writeHead(status);
    res.end();
    return true;
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(405);
  let rest: string;
  try {
    rest = decodeURIComponent(path.slice(route.length + 2));
  } catch {
    return refuse(400);
  }
  let file: string;
  let game: Game | undefined;
  if (rest === link) file = join(dir, link);
  else {
    const cut = rest.indexOf('/');
    game = cut > 0 ? findGame(kind, rest.slice(0, cut)) : undefined;
    if (!game) return refuse(404);
    file = join(game.dir, normalize(rest.slice(cut + 1)));
    // Nothing outside the game's own folder.
    if (!file.startsWith(game.dir + sep)) return refuse(404);
  }
  if (!existsSync(file) || !statSync(file).isFile()) return refuse(404);
  res.writeHead(200, {
    'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'content-length': statSync(file).size,
    // The page runs in a frame with no origin of its own, so its scripts are fetched as if from elsewhere.
    'access-control-allow-origin': '*',
    'x-content-type-options': 'nosniff',
    // A game being written is reloaded often; it must not come from the cache.
    'cache-control': 'no-store',
    ...(game ? { 'content-security-policy': policy(game, req.headers.host ?? '') } : {}),
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
  return true;
}
