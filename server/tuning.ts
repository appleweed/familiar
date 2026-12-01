// Keeps live animation adjustments in tuning.json, so they survive a page
// reload and a server restart, and can be committed once they look right.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TUNING_DEFAULTS, isTuningKey } from '../src/tuning.js';

const FILE = resolve('tuning.json');

function read(): Record<string, number> {
  if (!existsSync(FILE)) return {};
  try {
    const raw = JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => isTuningKey(k) && typeof v === 'number')) as Record<string, number>;
  } catch {
    return {};
  }
}

const saved = read();

/** Every adjustment that differs from the defaults. */
export function tuningOverrides(): Record<string, number> {
  return { ...saved };
}

/** Records one adjustment; null removes it. Returns false for an unknown key. */
export function setTuning(key: string, value: number | null): boolean {
  if (!isTuningKey(key)) return false;
  if (value === null) delete saved[key];
  else saved[key] = value;
  const sorted = Object.fromEntries(Object.entries(saved).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(FILE, `${JSON.stringify(sorted, null, 2)}\n`);
  return true;
}

/** A listing for the agent: each setting with its value and default, then the bone corrections. */
export function describeTuning(): string {
  const lines = Object.entries(TUNING_DEFAULTS).map(([key, def]) =>
    key in saved ? `${key} = ${saved[key]} (default ${def})` : `${key} = ${def}`,
  );
  const bones = Object.entries(saved).filter(([key]) => key.startsWith('bone.'));
  return [...lines, bones.length ? 'Bone corrections:' : 'No bone corrections set.', ...bones.map(([k, v]) => `${k} = ${v}`)].join('\n');
}
