// Games the person and the agent can play together inside the window.
//
// A game is a folder holding a web page and a game.json that describes it. The page runs in
// a sandboxed frame on the avatar page and never talks to this server for anything but its
// own files: what the agent sees of it, and the moves the agent makes, pass through the
// avatar page (src/games.ts) and the hub. See docs/games.md.
//
// Every game is a folder directly under `games/` in the project, which is packed with the app.
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Game {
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
  dir: string;
}

const GAMES_DIR = fileURLToPath(new URL('../games/', import.meta.url));
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ORIGIN = /^(https|wss):\/\/[a-z0-9.-]+(:\d+)?$/i;
/** The script every game page loads to talk to the app. */
const LINK_SCRIPT = 'familiar-game.js';

const words = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function readGame(dir: string, id: string): Game | undefined {
  if (!ID.test(id)) return undefined;
  try {
    const about = JSON.parse(readFileSync(join(dir, 'game.json'), 'utf8')) as Record<string, unknown>;
    const entry = words(about.entry, 200) || 'index.html';
    if (!words(about.name, 60) || !existsSync(join(dir, entry))) return undefined;
    return {
      id,
      name: words(about.name, 60),
      description: words(about.description, 300),
      guide: words(about.guide, 4000),
      entry,
      network: Array.isArray(about.network) ? about.network.filter((o): o is string => typeof o === 'string' && ORIGIN.test(o)).slice(0, 8) : [],
      dir,
    };
  } catch {
    return undefined;
  }
}

/** Every game that can be played. Read afresh each time, so a folder added while the app runs is found. */
export function listGames(): Game[] {
  if (!existsSync(GAMES_DIR)) return [];
  const found: Game[] = [];
  for (const entry of readdirSync(GAMES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const game = readGame(join(GAMES_DIR, entry.name), entry.name);
    if (game) found.push(game);
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
}

export const findGame = (id: string): Game | undefined => listGames().find((g) => g.id === id);

/** The address the avatar page opens the game at. */
export const gameUrl = (game: Game): string => `/games/${game.id}/${game.entry}`;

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
  const own = `${here}/games/${game.id}/`;
  const net = game.network.join(' ');
  return [
    "default-src 'none'",
    `script-src ${own} ${here}/games/${LINK_SCRIPT} 'unsafe-inline' 'wasm-unsafe-eval'`,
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

/** Serves /games/…: the link script and the files of each game. Returns false for any other path. */
export function handleGames(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  if (!path.startsWith('/games/')) return false;
  const refuse = (status: number) => {
    res.writeHead(status);
    res.end();
    return true;
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') return refuse(405);
  let rest: string;
  try {
    rest = decodeURIComponent(path.slice('/games/'.length));
  } catch {
    return refuse(400);
  }
  let file: string;
  let game: Game | undefined;
  if (rest === LINK_SCRIPT) file = join(GAMES_DIR, LINK_SCRIPT);
  else {
    const cut = rest.indexOf('/');
    game = cut > 0 ? findGame(rest.slice(0, cut)) : undefined;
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
