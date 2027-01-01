// Camera shots the agent has made and named, kept beside the settings so they are there next time.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const FRAMINGS = ['face', 'close', 'waist', 'full'] as const;

/** A spot in the room: metres across and toward the viewer, as objects on the floor are placed, and metres above the floor. */
export interface Spot {
  x: number;
  z: number;
  height: number;
}

/** A camera shot: what it looks at, how tightly, and from where. */
export interface Shot {
  /** "me" (the speaking character), "room" (everything), another character's id, an object's name, or "spot" (then `at` says where). */
  on: string;
  /** The spot in the room it looks at, when `on` is "spot". */
  at?: Spot;
  /** Where the camera stands in the room. With it the camera keeps its place and turns to its subject, and angle, tilt, zoom and framing are not used. */
  from?: Spot;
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

/** One stop of a camera path: a shot, and how long the camera takes to reach it from the stop before. */
export interface Stop extends Shot {
  seconds: number;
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

// Camera paths the agent has made and named, in a file of their own so an older copy of the app still reads its shots.
const PATHS = resolve('camera-paths.json');
export const EASES = ['in-out', 'in', 'out', 'linear'] as const;
export type Ease = (typeof EASES)[number];
/** A saved path: its stops, and how the whole move gathers and loses speed. */
export interface Path {
  stops: Stop[];
  ease?: Ease;
}
const paths = new Map<string, Path>();
try {
  if (existsSync(PATHS))
    for (const [name, path] of Object.entries(JSON.parse(readFileSync(PATHS, 'utf8')) as Record<string, Path | Stop[]>)) {
      // A path saved as a bare list of stops, as the first version wrote them, is still read.
      if (Array.isArray(path)) paths.set(name, { stops: path });
      else if (Array.isArray(path?.stops)) paths.set(name, path);
    }
} catch {
  // A damaged file: start with none.
}

export const savedPaths = (): string[] => [...paths.keys()];
export const savedPath = (name: string): Path | undefined => paths.get(name.trim().toLowerCase());

export function savePath(name: string, path: Path): void {
  paths.set(name.trim().toLowerCase(), path);
  try {
    writeFileSync(PATHS, `${JSON.stringify(Object.fromEntries(paths), null, 2)}\n`);
  } catch {
    // Not writable here: the path still lasts until the app closes.
  }
}

const spot = (s: Spot): string => `x ${s.x}, z ${s.z}, height ${s.height}`;

export function describeShot(shot: Shot): string {
  const bits = [shot.on === 'spot' && shot.at ? `on the spot at ${spot(shot.at)}` : `on ${shot.on}`];
  if (shot.from) bits.push(`from ${spot(shot.from)}`);
  if (shot.framing) bits.push(shot.framing);
  if (shot.angle) bits.push(`angle ${shot.angle}`);
  if (shot.tilt) bits.push(`tilt ${shot.tilt}`);
  if (shot.zoom && shot.zoom !== 1) bits.push(`zoom ${shot.zoom}`);
  if (shot.raise) bits.push(`raise ${shot.raise}`);
  return bits.join(', ');
}
