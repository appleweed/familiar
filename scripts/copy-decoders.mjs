// Copies the texture and mesh decoders that compressed GLB files need
// from the three.js package into public/, where the page can fetch them.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const libs = join(root, 'node_modules', 'three', 'examples', 'jsm', 'libs');

const copies = [
  [join(libs, 'basis'), join(root, 'public', 'decoders', 'basis')],
  [join(libs, 'draco', 'gltf'), join(root, 'public', 'decoders', 'draco')],
];

for (const [from, to] of copies) {
  if (!existsSync(from)) {
    console.warn(`copy-decoders: missing ${from}`);
    continue;
  }
  mkdirSync(to, { recursive: true });
  cpSync(from, to, { recursive: true });
}
