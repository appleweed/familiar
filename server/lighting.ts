// Lighting setups: where the lamps stand, their colours and strengths, the room's own light and the colour behind the
// character. Two come with the app; the agent can make and name more, and they are kept beside the settings.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** One lamp. It is far away, so only its direction matters: round the character from the front, and above level. */
export interface Lamp {
  /** "#rrggbb" */
  color: string;
  intensity: number;
  /** Degrees round the character from straight in front: positive toward the viewer's right, past 90 is behind. */
  angle: number;
  /** Degrees above level. */
  height: number;
}

export interface Lighting {
  /** The main light, and the one that casts shadows. */
  key: Lamp;
  /** Lightens the shadows the key leaves. */
  fill: Lamp;
  /** From behind: a bright edge that lifts the figure off the background. */
  rim: Lamp;
  /** A second edge light, from behind on the other side. */
  kicker: Lamp;
  /** The soft, even light from all round. 1 is the studio's. */
  room: number;
  /** Brightness of the whole picture. 1 is the studio's. */
  exposure: number;
  /** How soft the edge of the shadow on the floor is. 1 is the studio's. */
  softness: number;
  /** "#rrggbb": the colour behind the character at its brightest, in the middle. It darkens toward the edges. */
  background: string;
}

export const LAMPS = ['key', 'fill', 'rim', 'kicker'] as const;

export const BUILT_IN: Readonly<Record<string, Lighting>> = {
  // Bright and even, for talking: the face is clear from any side.
  studio: {
    key: { color: '#fff0dc', intensity: 2.6, angle: 32, height: 28 },
    fill: { color: '#a9c4ff', intensity: 0.55, angle: -45, height: 2 },
    rim: { color: '#bfd4ff', intensity: 2.4, angle: -145, height: 22 },
    kicker: { color: '#ffd2a8', intensity: 1.4, angle: 137, height: 12 },
    room: 1,
    exposure: 1,
    softness: 1,
    background: '#36425c',
  },
  // A film close-up: the key well round to one side and warm, so the face has a lit side and a shaded one; little
  // fill; one cool edge from behind on the shaded side; a dark room.
  intimate: {
    key: { color: '#ffdcb8', intensity: 2.5, angle: 50, height: 35 },
    fill: { color: '#9fb8e8', intensity: 0.12, angle: -27, height: 4 },
    rim: { color: '#a8c6ff', intensity: 3.0, angle: -138, height: 24 },
    kicker: { color: '#ffd2a8', intensity: 0.35, angle: 137, height: 12 },
    room: 0.2,
    exposure: 0.94,
    softness: 2,
    background: '#1d2130',
  },
};

const FILE = resolve('lighting.json');
const saved = new Map<string, Lighting>();
let current: { name?: string; setup: Lighting } | undefined;

const whole = (l: unknown): l is Lighting => {
  const s = l as Lighting;
  const lamp = (x: Lamp) => Boolean(x) && typeof x.color === 'string' && [x.intensity, x.angle, x.height].every(Number.isFinite);
  return Boolean(s) && LAMPS.every((k) => lamp(s[k])) && [s.room, s.exposure, s.softness].every(Number.isFinite) && typeof s.background === 'string';
};
try {
  if (existsSync(FILE)) {
    const file = JSON.parse(readFileSync(FILE, 'utf8')) as { current?: { name?: string; setup: Lighting }; setups?: Record<string, Lighting> };
    for (const [name, setup] of Object.entries(file.setups ?? {})) if (whole(setup)) saved.set(name, setup);
    if (file.current && whole(file.current.setup)) current = file.current;
  }
} catch {
  // A damaged file: start with the studio's light.
}
function write(): void {
  try {
    writeFileSync(FILE, `${JSON.stringify({ current, setups: Object.fromEntries(saved) }, null, 2)}\n`);
  } catch {
    // Not writable here: it still lasts until the app closes.
  }
}

export const lightingNames = (): string[] => [...Object.keys(BUILT_IN), ...saved.keys()];
export const lightingNamed = (name: string): Lighting | undefined => saved.get(name.trim().toLowerCase()) ?? BUILT_IN[name.trim().toLowerCase()];
/** The lighting in use, which a page that opens later is given. Nothing until one has been chosen: the page starts in the studio's. */
export const lightingNow = (): { name?: string; setup: Lighting } | undefined => current;

export function useLighting(setup: Lighting, name?: string): void {
  current = { name, setup };
  write();
}

export function saveLighting(name: string, setup: Lighting): void {
  saved.set(name.trim().toLowerCase(), setup);
  write();
}

export function describeLighting(l: Lighting): string {
  const lamp = (name: string, x: Lamp) => `${name} ${x.color} at ${x.intensity}, ${x.angle} degrees round and ${x.height} up`;
  return `${LAMPS.map((k) => lamp(k, l[k])).join('; ')}; room ${l.room}; exposure ${l.exposure}; shadow softness ${l.softness}; background ${l.background}`;
}
