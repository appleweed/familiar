// Keeps live animation adjustments, so they survive a page reload and a server restart
// and can be committed once they look right.
//
// Those about how a character moves are kept in a tuning.json in that character's own
// folder, and travel with it. The rest (the camera, the stage) are kept in tuning.json
// beside the settings.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { tuningFiles } from './characters.js';
import { TUNING_DEFAULTS, isCharacterKey, isTuningKey } from '../src/tuning.js';

type Values = Record<string, number>;

const APP_FILE = resolve('tuning.json');

function read(file: string, mine: (key: string) => boolean): Values {
  if (!existsSync(file)) return {};
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => isTuningKey(k) && mine(k) && typeof v === 'number')) as Values;
  } catch {
    return {};
  }
}

function write(file: string, values: Values): void {
  const sorted = Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b)));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(sorted, null, 2)}\n`);
}

const forApp = (): Values => read(APP_FILE, (k) => !isCharacterKey(k));

/** A character's own adjustments: what came with it, then what has been changed on this computer. */
function forCharacter(id: string): Values {
  return Object.assign({}, ...tuningFiles(id).read.map((file) => read(file, isCharacterKey))) as Values;
}

/** Every adjustment in force with this character on screen: the app's, then the character's own. */
export function tuningOverrides(character: string | null): Values {
  return { ...forApp(), ...(character ? forCharacter(character) : {}) };
}

/**
 * Records one adjustment; null removes it. A setting that belongs to a character is saved with
 * the one named. Returns what went wrong, or nothing.
 */
export function setTuning(key: string, value: number | null, character: string | null): string | undefined {
  if (!isTuningKey(key)) return `Unknown key "${key}". Call tune with no arguments to see what can be changed.`;
  if (!isCharacterKey(key)) {
    const values = forApp();
    if (value === null) delete values[key];
    else values[key] = value;
    write(APP_FILE, values);
    return undefined;
  }
  if (!character) return 'That setting belongs to a character, and the app has not said which one is on screen. Is its window open?';
  const files = tuningFiles(character);
  // Where there are two files, only this computer's changes go in the second; putting a setting
  // back takes it out of there, which leaves whatever the character came with.
  const own = read(files.write, isCharacterKey);
  if (value === null) delete own[key];
  else own[key] = value;
  write(files.write, own);
  return undefined;
}

/** A listing for the agent: each setting with its value and default, then the bone corrections. */
export function describeTuning(character: string | null, name: string | undefined): string {
  const saved = tuningOverrides(character);
  const who = name ?? 'the character on screen';
  const line = (key: string, def: number) => (key in saved ? `${key} = ${saved[key]} (default ${def})` : `${key} = ${def}`);
  const named = Object.entries(TUNING_DEFAULTS);
  const bones = Object.entries(saved).filter(([key]) => key.startsWith('bone.'));
  return [
    `Kept with ${who}, in its own folder:`,
    ...named.filter(([key]) => isCharacterKey(key)).map(([key, def]) => line(key, def)),
    bones.length ? 'Bone corrections:' : 'No bone corrections set.',
    ...bones.map(([k, v]) => `${k} = ${v}`),
    '',
    'Kept for the whole app:',
    ...named.filter(([key]) => !isCharacterKey(key)).map(([key, def]) => line(key, def)),
  ].join('\n');
}
