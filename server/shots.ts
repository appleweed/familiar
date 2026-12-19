// Camera shots the agent has made and named, kept beside the settings so they are there next time.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const FRAMINGS = ['face', 'close', 'waist', 'full'] as const;

/** A camera shot: what it looks at, how tightly, and from where. */
export interface Shot {
  /** "me" (the speaking character), "room" (everything), another character's id, or an object's name. */
  on: string;
  framing?: (typeof FRAMINGS)[number];
  /** Degrees round the subject: 0 is from its front, positive toward the viewer's right. */
  angle?: number;
  /** Degrees above level (looking down), or below when negative. */
  tilt?: number;
  /** Above 1 moves in, below 1 pulls back. */
  zoom?: number;
  /** Metres to lift the middle of the picture, or lower it when negative. */
  raise?: number;
}

const FILE = resolve('shots.json');
const saved = new Map<string, Shot>();
try {
  if (existsSync(FILE)) for (const [name, shot] of Object.entries(JSON.parse(readFileSync(FILE, 'utf8')) as Record<string, Shot>)) saved.set(name, shot);
} catch {
  // A damaged file: start with none.
}

export const savedShots = (): string[] => [...saved.keys()];
export const savedShot = (name: string): Shot | undefined => saved.get(name.trim().toLowerCase());

export function saveShot(name: string, shot: Shot): void {
  saved.set(name.trim().toLowerCase(), shot);
  try {
    writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(saved), null, 2)}\n`);
  } catch {
    // Not writable here: the shot still lasts until the app closes.
  }
}

export function describeShot(shot: Shot): string {
  const bits = [`on ${shot.on}`];
  if (shot.framing) bits.push(shot.framing);
  if (shot.angle) bits.push(`angle ${shot.angle}`);
  if (shot.tilt) bits.push(`tilt ${shot.tilt}`);
  if (shot.zoom && shot.zoom !== 1) bits.push(`zoom ${shot.zoom}`);
  if (shot.raise) bits.push(`raise ${shot.raise}`);
  return bits.join(', ');
}
