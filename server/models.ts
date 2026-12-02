// Local models (voice, speech recognition, speaker matching) are downloaded on
// first use from the sherpa-onnx project's releases and kept in one folder.
//
// This file also loads sherpa-onnx itself, once, for everything local: it runs
// all of those models on the CPU through a single copy of the ONNX runtime.
// (Two packages that each bring their own copy cannot share a process on Windows.)
import { execFile } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { cpus } from 'node:os';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import sherpaModule from 'sherpa-onnx-node';

export const sherpa = sherpaModule;
export const MODEL_DIR = resolve(process.env.MODEL_CACHE_DIR ?? join('.cache', 'models'), 'sherpa');
const RELEASES = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';

/** Threads for the heavy models: most of the physical cores, leaving room for the page to render. */
export const MODEL_THREADS = Math.max(2, Math.min(8, Number(process.env.MODEL_THREADS) || Math.floor(cpus().length / 2)));

async function download(url: string, file: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not download ${url} (HTTP ${res.status}).`);
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(`${file}.part`));
  renameSync(`${file}.part`, file);
}

const inFlight = new Map<string, Promise<string>>();

/** Makes sure one model file is present and returns its path. `release` is the release tag it lives under. */
export function modelFile(release: string, name: string): Promise<string> {
  const file = join(MODEL_DIR, name);
  if (existsSync(file)) return Promise.resolve(file);
  let job = inFlight.get(file);
  if (!job) {
    mkdirSync(MODEL_DIR, { recursive: true });
    job = download(`${RELEASES}/${release}/${name}`, file).then(() => file);
    inFlight.set(file, job);
    job.catch(() => inFlight.delete(file));
  }
  return job;
}

/**
 * Makes sure a model that ships as a .tar.bz2 archive is unpacked, and returns its folder.
 * @param marker a file inside the folder whose presence means the unpacking finished
 */
export function modelFolder(release: string, name: string, marker: string, what: string): Promise<string> {
  const dir = join(MODEL_DIR, name);
  if (existsSync(join(dir, marker))) return Promise.resolve(dir);
  let job = inFlight.get(dir);
  if (!job) {
    mkdirSync(MODEL_DIR, { recursive: true });
    job = (async () => {
      console.log(`[models] downloading ${what} (once)…`);
      const archive = join(MODEL_DIR, `${name}.tar.bz2`);
      await download(`${RELEASES}/${release}/${name}.tar.bz2`, archive);
      // tar ships with Windows 10 and later, macOS and Linux, and reads .tar.bz2.
      await promisify(execFile)('tar', ['-xjf', archive, '-C', MODEL_DIR]);
      rmSync(archive);
      return dir;
    })();
    inFlight.set(dir, job);
    job.catch(() => inFlight.delete(dir));
  }
  return job;
}
