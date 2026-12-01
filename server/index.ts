// One local server, three jobs:
//   POST /mcp     MCP endpoint an agent connects to (speak, listen)
//   WS   /avatar  control link to the avatar page
//   WS   /tts     voice proxy the page streams speech through
//   GET  /stt-token  short-lived speech recognition token for the page
//   GET  /asset/…    models, sounds and images the agent has put in the scene
import 'dotenv/config';
import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { handleAsset } from './assets.js';
import { Hub } from './hub.js';
import { handleMcp } from './mcp.js';
import { handleSttToken, sttSummary } from './stt.js';
import { attachTts, ttsSummary } from './tts.js';

const PORT = Number(process.env.TTS_PORT ?? 8787);
const PAGE_URL = process.env.AVATAR_PAGE_URL ?? 'http://localhost:5173';

const hub = new Hub(PAGE_URL);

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
  if (path === '/stt-token' && req.method === 'GET') {
    handleSttToken(req, res).catch((err) => {
      console.error('[stt]', err);
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

const ttsWss = new WebSocketServer({ noServer: true });
const avatarWss = new WebSocketServer({ noServer: true });
attachTts(ttsWss);
hub.attach(avatarWss);

http.on('upgrade', (req, socket, head) => {
  const path = new URL(req.url ?? '/', 'http://localhost').pathname;
  const wss = path === '/tts' ? ttsWss : path === '/avatar' ? avatarWss : null;
  if (!wss) {
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

// Loopback only: nothing here should be reachable from the network.
http.listen(PORT, '127.0.0.1', () => {
  console.log(`[server] http://127.0.0.1:${PORT}  (mcp at /mcp; voice ${ttsSummary}; ears ${sttSummary})`);
});
