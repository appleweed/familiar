// Desktop shell: one window showing the avatar page, with the local server
// (voice, recognition tokens, the MCP endpoint an agent connects to) running
// inside this process. Nothing to start by hand and no Start button to press.
//
// Run with `npm run app`, which builds the page and the server first.
import { app, BrowserWindow, session, shell } from 'electron';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.TTS_PORT ?? 8787);

// A desktop app may play sound and open the microphone without a click first.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

/** True when something is already listening on the port: most likely `npm run dev`. */
function portInUse() {
  return new Promise((resolve) => {
    const probe = net.connect({ port, host: '127.0.0.1' });
    probe.once('connect', () => {
      probe.destroy();
      resolve(true);
    });
    probe.once('error', () => resolve(false));
  });
}

/**
 * Where settings (.env), saved tuning and downloaded models live.
 * From the project folder: the project itself. Packaged: the nearest folder at or
 * above the executable that holds a .env (so a build sitting inside the project,
 * or with a .env dropped beside it, just works), and otherwise the user's data folder.
 */
function dataFolder() {
  if (!app.isPackaged) return root;
  let dir = dirname(app.getPath('exe'));
  for (let i = 0; i < 4; i++) {
    if (existsSync(join(dir, '.env'))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return app.getPath('userData');
}

async function startServer() {
  if (await portInUse()) {
    console.log(`[app] port ${port} is already served; using that server.`);
    return;
  }
  process.chdir(dataFolder());
  // Models packed with the app are used as they are; otherwise they download on first use.
  const packed = join(process.resourcesPath, 'models');
  if (app.isPackaged && existsSync(join(packed, 'sherpa'))) process.env.MODEL_CACHE_DIR = packed;
  process.env.CLAUDETALK_STATIC = join(root, 'dist');
  process.env.AVATAR_PAGE_URL = 'the ClaudeTalk app';
  const server = join(root, 'dist-server', 'index.mjs');
  if (!existsSync(server)) throw new Error('The server has not been built. Run `npm run build:app` first.');
  await import(pathToFileURL(server).href);
}

function openWindow() {
  // The page asks for the microphone; nothing else is granted.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'media');

  const win = new BrowserWindow({
    width: 1100,
    height: 900,
    backgroundColor: '#12151d',
    title: 'ClaudeTalk',
    autoHideMenuBar: true,
    webPreferences: { backgroundThrottling: false },
  });
  // Links in panels open in the person's own browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  void win.loadURL(`http://127.0.0.1:${port}/?autostart=1`);
}

app.whenReady().then(async () => {
  try {
    await startServer();
  } catch (err) {
    console.error('[app]', err);
    app.quit();
    return;
  }
  openWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow();
  });
});

app.on('window-all-closed', () => app.quit());
