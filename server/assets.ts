// Files the agent brings into the scene: 3D models, sounds and backdrop images
// made with whatever tools it has (Blender, a 3D generator, an image model).
// The agent names a file on this machine; the page fetches it from here.
// Only files the agent has registered are served, and only these types.
import { elevenKey } from './settings.js';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';

export type AssetKind = 'model' | 'sound' | 'image';

const TYPES: Record<AssetKind, Record<string, string>> = {
  model: { '.glb': 'model/gltf-binary' },
  sound: { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4' },
  image: { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' },
};
const MAX_BYTES = 150 * 1024 * 1024;

/** Thrown for a file the agent should fix or replace. */
export class AssetError extends Error {}

const served = new Map<string, { path: string; contentType: string }>();

/** Makes a local file fetchable by the page and returns its URL path. */
export function registerAsset(file: string, kind: AssetKind): string {
  const path = resolve(file);
  const ext = extname(path).toLowerCase();
  const contentType = TYPES[kind][ext];
  if (!contentType) {
    throw new AssetError(`A ${kind} must be one of ${Object.keys(TYPES[kind]).join(', ')}; got "${ext || 'no extension'}".`);
  }
  if (!existsSync(path) || !statSync(path).isFile()) throw new AssetError(`No file at ${path}. Give a full path.`);
  const { size, mtimeMs } = statSync(path);
  if (size > MAX_BYTES) throw new AssetError(`${path} is ${Math.round(size / 1e6)} MB; the limit is ${MAX_BYTES / 1024 / 1024} MB.`);
  // The modified time is part of the id, so a re-exported file is not served from the browser's cache.
  const id = createHash('sha1').update(`${path}|${mtimeMs}`).digest('hex').slice(0, 16) + ext;
  served.set(id, { path, contentType });
  return `/asset/${id}`;
}

export function handleAsset(req: IncomingMessage, res: ServerResponse, urlPath: string): void {
  const entry = served.get(urlPath.slice('/asset/'.length));
  if (!entry || req.method !== 'GET' || !existsSync(entry.path)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.writeHead(200, { 'content-type': entry.contentType, 'content-length': statSync(entry.path).size, 'cache-control': 'no-store' });
  createReadStream(entry.path).pipe(res);
}

const SFX_DIR = resolve('.cache', 'sfx');

/**
 * Makes a sound effect from a description with ElevenLabs and returns the file.
 * The same description and length is generated once and reused afterwards.
 */
export async function generateSound(prompt: string, seconds: number | undefined): Promise<string> {
  const key = elevenKey();
  if (!key) throw new AssetError('No ElevenLabs key is set (add one in Settings), so sounds cannot be generated. Pass a file instead.');
  const name = createHash('sha1').update(`${prompt}|${seconds ?? 'auto'}`).digest('hex').slice(0, 16) + '.mp3';
  const path = join(SFX_DIR, name);
  if (existsSync(path)) return path;
  const res = await fetch('https://api.elevenlabs.io/v1/sound-generation', {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({ text: prompt, ...(seconds ? { duration_seconds: seconds } : {}) }),
  });
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 200);
    throw new AssetError(`ElevenLabs could not make that sound (HTTP ${res.status}): ${detail}`);
  }
  mkdirSync(SFX_DIR, { recursive: true });
  writeFileSync(path, Buffer.from(await res.arrayBuffer()));
  return path;
}
