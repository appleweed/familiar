import { createReadStream, existsSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
// @ts-expect-error a plain script shared with the build, without types
import { extrasAssets, extrasEntry } from './scripts/extras.mjs';

const serverPort = Number(process.env.TTS_PORT ?? 8787);
const target = `ws://127.0.0.1:${serverPort}`;

/**
 * While developing, serves the private files as if they sat in public/. A build does not copy
 * them: the private build step locks them instead. Does nothing in a public copy.
 */
function privateAssets(): Plugin {
  const dir: string | null = extrasAssets();
  return {
    name: 'private-assets',
    configureServer(server) {
      if (!dir) return;
      server.middlewares.use((req, res, next) => {
        const path = normalize(decodeURIComponent((req.url ?? '').split('?')[0]));
        const file = join(dir, path);
        if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader('content-length', statSync(file).size);
        if (req.method === 'HEAD') res.end();
        else createReadStream(file).pipe(res);
      });
    },
  };
}

export default defineConfig({
  resolve: { alias: { '@extras': extrasEntry() as string } },
  plugins: [privateAssets()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/tts': { target, ws: true },
      '/avatar': { target, ws: true },
      '/stt': { target, ws: true },
      '/asset': { target: `http://127.0.0.1:${serverPort}` },
      '/characters': { target: `http://127.0.0.1:${serverPort}` },
      '/games': { target: `http://127.0.0.1:${serverPort}` },
      '/apps': { target: `http://127.0.0.1:${serverPort}` },
      '/stt-token': { target: `http://127.0.0.1:${serverPort}` },
      '/settings': { target: `http://127.0.0.1:${serverPort}` },
      '/voices': { target: `http://127.0.0.1:${serverPort}` },
    },
  },
});
