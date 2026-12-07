// One local server for everything the app needs:
//   POST /mcp     MCP endpoint an agent connects to (see mcp.ts for its tools)
//   WS   /avatar  control link to the avatar page
//   WS   /tts     voice proxy the page streams speech through
//   GET  /stt-token  which recogniser the page should use, with a short-lived token for the cloud one
//   WS   /stt        local speech recognition: the page streams microphone audio, transcripts come back
//   GET  /asset/…    models, sounds and images the agent has put in the scene
//   GET  /characters… the list of characters, and each one's model
//   GET  /games/…    the pages of the games that can be played in the window
//   GET  /apps/…     the pages of the apps that can be used in it
//   GET  /…          the built avatar page, when there is one (the desktop app uses this;
//                    in development Vite serves the page and proxies the rest here)
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { WebSocketServer } from 'ws';
import { handleAsset } from './assets.js';
import { handleGames } from './games.js';
import { handleCharacters } from './characters.js';
import { Hub } from './hub.js';
import { handleMcp } from './mcp.js';
import { handleSttToken, sttSummary } from './stt.js';
import { attachLocalStt } from './stt-local.js';
import { handleSettings } from './settings.js';
import { attachTts, ttsSummary } from './tts.js';

const PORT = Number(process.env.TTS_PORT ?? 8787);
const PAGE_URL = process.env.AVATAR_PAGE_URL ?? 'http://localhost:5173';

const hub = new Hub(PAGE_URL);

const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

const STATIC_DIR = resolve(process.env.FAMILIAR_STATIC ?? 'dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.bin': 'application/octet-stream',
};

/** Serves a file of the built page. Returns false when there is no such file. */
function serveStatic(path: string, res: ServerResponse, headOnly = false): boolean {
  const file = join(STATIC_DIR, normalize(decodeURIComponent(path === '/' ? '/index.html' : path)));
  // Nothing outside the built page's folder.
  if (!file.startsWith(STATIC_DIR) || !existsSync(file) || !statSync(file).isFile()) return false;
  res.writeHead(200, { 'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream', 'content-length': statSync(file).size });
  // HEAD asks only whether the file is there and how big it is.
  if (headOnly) res.end();
  else createReadStream(file).pipe(res);
  return true;
}

const http = createServer((req, res) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  if (path === '/mcp') {
    handleMcp(hub, req, res).catch((err) => {
      console.error('[mcp]', err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
    return;
  }
  if (path.startsWith('/asset/')) {
    handleAsset(req, res, path);
    return;
  }
  if (handleGames(req, res, path)) return;
  if (handleCharacters(req, res, path)) return;
  if (handleSettings(req, res, path, new URL(req.url ?? '/', 'http://localhost').searchParams)) return;
  if (path === '/stt-token' && req.method === 'GET') {
    handleSttToken(req, res).catch((err) => {
      console.error('[stt]', err);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    return;
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(path, res, req.method === 'HEAD')) return;
  res.writeHead(404);
  res.end();
});

const ttsWss = new WebSocketServer({ noServer: true });
const avatarWss = new WebSocketServer({ noServer: true });
const sttWss = new WebSocketServer({ noServer: true });
attachLocalStt(sttWss);
attachTts(ttsWss);
hub.attach(avatarWss);

http.on('upgrade', (req, socket, head) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  const wss = path === '/tts' ? ttsWss : path === '/avatar' ? avatarWss : path === '/stt' ? sttWss : null;
  // Only the app's own page. A browser lets any site open a socket to this computer, and a game
  // runs in a frame with no origin of its own: neither may speak, listen or pose as the page.
  const origin = req.headers.origin;
  const ours = !origin || LOCAL_ORIGIN.test(origin);
  if (!wss || !ours) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

// Loopback only: nothing here should be reachable from the network.
http.listen(PORT, '127.0.0.1', () => {
  console.log(`[server] http://127.0.0.1:${PORT}  (mcp at /mcp; voice ${ttsSummary}; ears ${sttSummary})`);
});
