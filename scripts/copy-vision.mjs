// Puts what the camera tracking needs into public/vision/, where the page can fetch it:
// the MediaPipe runtime from the npm package, and the face and hand models from Google.
// Everything is served from this machine, so tracking works with no network.
//
// Licences: the runtime is Apache-2.0. So are the face models and the hand tracker, as
// stated on Google's model cards (BlazeFace, Face Mesh V2, Blendshape V2, Hand Tracking).
// The gesture classifier inside gesture_recognizer.task has no licence on its model card;
// Google's download page for it (huggingface.co/litert-community/MediaPipe-GestureRecognizer)
// states Apache-2.0.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'vision');
const wasm = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');

mkdirSync(out, { recursive: true });
if (existsSync(wasm)) cpSync(wasm, join(out, 'wasm'), { recursive: true });
else console.warn(`copy-vision: missing ${wasm}`);

const MODELS = {
  'face_landmarker.task': 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  'gesture_recognizer.task': 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
};

for (const [name, url] of Object.entries(MODELS)) {
  const file = join(out, name);
  if (existsSync(file)) continue;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    console.log(`copy-vision: downloaded ${name}`);
  } catch (err) {
    // Not fatal: the app runs without a camera. Run this script again when online.
    console.warn(`copy-vision: could not download ${name} (${err instanceof Error ? err.message : err})`);
  }
}
