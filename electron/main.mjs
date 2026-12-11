// Desktop shell: one window showing the avatar page, with the local server
// (voice, recognition tokens, the MCP endpoint an agent connects to) running
// inside this process. Nothing to start by hand and no Start button to press.
//
// Run with `npm run app`, which builds the page and the server first.
import { app, BrowserWindow, ipcMain, Menu, safeStorage, session, shell } from 'electron';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Log lines go to whatever started the app. If that has gone away, a log line must
// not bring the app down with it.
for (const stream of [process.stdout, process.stderr]) stream?.on?.('error', () => {});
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
 * Where settings, saved tuning and downloaded models live.
 * From the project folder: the project itself. Packaged: the nearest folder at or
 * above the executable that holds a .env (so a build sitting inside the project,
 * or with a .env dropped beside it, just works), and otherwise the user's data folder.
 */
function dataFolder() {
  if (!app.isPackaged) return root;
  let dir = dirname(app.getPath('exe'));
  for (let i = 0; i < 4; i++) {
    if (['settings.json', 'tuning.json', '.env'].some((f) => existsSync(join(dir, f)))) return dir;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return app.getPath('userData');
}

/** True once this process has started its own server. */
let serving = false;

async function startServer() {
  if (serving) return;
  if (await portInUse()) {
    console.log(`[app] port ${port} is already served; using that server.`);
    return;
  }
  process.chdir(dataFolder());
  // Models packed with the app are used as they are; otherwise they download on first use.
  const packed = join(process.resourcesPath, 'models');
  if (app.isPackaged && existsSync(join(packed, 'sherpa'))) process.env.MODEL_CACHE_DIR = packed;
  process.env.FAMILIAR_STATIC = join(root, 'dist');
  process.env.AVATAR_PAGE_URL = 'the Familiar app';
  const server = join(root, 'dist-server', 'index.mjs');
  if (!existsSync(server)) throw new Error('The server has not been built. Run `npm run build:app` first.');
  serving = true;
  await import(pathToFileURL(server).href);
  // The server starts listening a moment after it is loaded. Wait for it, so the window's
  // first request is not refused.
  for (let i = 0; i < 100 && !(await portInUse()); i++) await new Promise((r) => setTimeout(r, 50));
}

/**
 * Additions that are not part of the public project (see scripts/extras.mjs). A build
 * that has them puts a module here; one that does not runs exactly as before.
 */
let extras;
async function loadExtras() {
  const file = join(root, 'dist-private', 'main-extras.mjs');
  if (!existsSync(file)) return;
  extras = await import(pathToFileURL(file).href);
  extras.register?.({ app, ipcMain, safeStorage, root, port });
}

function openWindow() {
  // The page asks for the microphone; nothing else is granted.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, allow) => allow(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'media');

  const win = new BrowserWindow({
    width: 1100,
    height: 900,
    backgroundColor: '#12151d',
    title: 'Familiar',
    autoHideMenuBar: true,
    icon: join(root, 'electron', 'icon.png'),
    webPreferences: { backgroundThrottling: false, preload: extras?.preloadPath },
  });
  extras?.protectWindow?.({ app, Menu }, win);
  // F11 fills the screen with the picture and no title bar, and F11 or Escape comes back.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.alt || input.control || input.meta) return;
    if (input.key === 'F11') {
      win.setFullScreen(!win.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'Escape' && win.isFullScreen() && !input.shift) {
      win.setFullScreen(false);
    }
  });
  // The page is told outright, so it does not have to guess from the window's size.
  const tellFull = (on) =>
    win.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('familiar-fullscreen', { detail: ${on} }))`).catch(() => {});
  win.on('enter-full-screen', () => tellFull(true));
  win.on('leave-full-screen', () => tellFull(false));
  win.webContents.on('did-finish-load', () => tellFull(win.isFullScreen()));
  // Links in panels open in the person's own browser, not inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
  // A page that fails to load leaves an empty dark window with nothing to press. The usual
  // cause is a server that was found on the port at launch and then went away (a copy of the
  // app that was still closing, or `npm run dev` being stopped): start our own and try again.
  let tries = 0;
  win.webContents.on('did-fail-load', (_event, code, reason, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !url.startsWith('http')) return; // -3: replaced by another load
    console.error(`[app] the page did not load (${reason}); try ${tries + 1}.`);
    if (++tries > 20) {
      const text = `Familiar could not start: its page did not load (${reason}). Close this window and open Familiar again.`;
      void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<body style="background:#12151d;color:#e8ebf2;font:16px system-ui;padding:3em">${text}</body>`)}`);
      return;
    }
    setTimeout(async () => {
      try {
        await startServer();
      } catch (err) {
        console.error('[app]', err);
      }
      if (!win.isDestroyed()) win.loadURL(url).catch(() => {});
    }, 500);
  });
  win.loadURL(`http://127.0.0.1:${port}/?autostart=1`).catch(() => {}); // did-fail-load deals with it
}

app.whenReady().then(async () => {
  try {
    await startServer();
    await loadExtras();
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
