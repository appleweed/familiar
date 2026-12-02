import { defineConfig } from 'vite';

const serverPort = Number(process.env.TTS_PORT ?? 8787);
const target = `ws://127.0.0.1:${serverPort}`;

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/tts': { target, ws: true },
      '/avatar': { target, ws: true },
      '/stt': { target, ws: true },
      '/asset': { target: `http://127.0.0.1:${serverPort}` },
      '/stt-token': { target: `http://127.0.0.1:${serverPort}` },
    },
  },
});
