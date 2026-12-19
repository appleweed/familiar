// Lip-sync core: turns timed characters into mouth shapes.
//
// 1. textToVisemes(): letters with timings -> viseme events
// 2. sampleVisemes(): viseme events at time t -> ARKit blendshape weights

import { T } from './tuning';

/** The 15 Oculus viseme codes, used here as the intermediate mouth-shape set. */
export type Viseme =
  | 'PP' | 'FF' | 'TH' | 'DD' | 'kk' | 'CH' | 'SS' | 'nn' | 'RR'
  | 'aa' | 'E' | 'I' | 'O' | 'U';

export interface VisemeEvent {
  viseme: Viseme;
  /** Seconds. Whatever clock the caller uses; sampleVisemes takes the same clock. */
  start: number;
  end: number;
}

type Recipe = Record<string, number>;

/** Shorthand: the same weight on the Left and Right variants of a shape. */
const both = (name: string, w: number): Recipe => ({ [`${name}Left`]: w, [`${name}Right`]: w });

/**
 * Each viseme as a mix of ARKit shapes. These are starting values; a character
 * whose mouth looks off needs these tuned, not the timing code.
 */
export const VISEME_RECIPES: Record<Viseme, Recipe> = {
  // Lips pressed together: m, b, p
  PP: { ...both('mouthPress', 0.6), mouthRollLower: 0.3, mouthRollUpper: 0.3 },
  // Lower lip under upper teeth: f, v
  FF: { mouthRollLower: 0.55, ...both('mouthUpperUp', 0.3), jawOpen: 0.05 },
  // Tongue between teeth: th
  TH: { jawOpen: 0.15, tongueOut: 0.3, ...both('mouthLowerDown', 0.15) },
  // Tongue behind teeth: d, t
  DD: { jawOpen: 0.12, ...both('mouthUpperUp', 0.15), ...both('mouthLowerDown', 0.2) },
  // Back of the mouth: k, g
  kk: { jawOpen: 0.18, ...both('mouthStretch', 0.15) },
  // Rounded and pushed forward: ch, sh, j
  CH: { jawOpen: 0.1, mouthFunnel: 0.45, mouthPucker: 0.2 },
  // Teeth together, lips wide: s, z
  SS: { jawOpen: 0.05, ...both('mouthStretch', 0.35), ...both('mouthSmile', 0.15) },
  // n, l
  nn: { jawOpen: 0.1, ...both('mouthLowerDown', 0.15) },
  // r
  RR: { jawOpen: 0.12, mouthFunnel: 0.3, mouthPucker: 0.25 },
  // Vowels
  aa: { jawOpen: 0.6, ...both('mouthLowerDown', 0.25) },
  E: { jawOpen: 0.3, ...both('mouthStretch', 0.3), ...both('mouthSmile', 0.2) },
  I: { jawOpen: 0.15, ...both('mouthStretch', 0.4), ...both('mouthSmile', 0.3) },
  O: { jawOpen: 0.4, mouthFunnel: 0.6 },
  U: { jawOpen: 0.15, mouthPucker: 0.7, mouthFunnel: 0.2 },
};

const DIGRAPHS: Record<string, Viseme> = {
  th: 'TH', sh: 'CH', ch: 'CH', ph: 'FF', wh: 'U', ng: 'kk', ck: 'kk', qu: 'kk',
  oo: 'U', ou: 'O', ow: 'O', ee: 'I', ea: 'I', ai: 'E', ay: 'E',
};

const SINGLES: Record<string, Viseme> = {
  a: 'aa', e: 'E', i: 'I', o: 'O', u: 'U', y: 'I',
  b: 'PP', p: 'PP', m: 'PP',
  f: 'FF', v: 'FF',
  d: 'DD', t: 'DD',
  n: 'nn', l: 'nn',
  k: 'kk', g: 'kk', c: 'kk', q: 'kk', x: 'kk',
  s: 'SS', z: 'SS',
  j: 'CH',
  r: 'RR',
  w: 'U',
  // h and anything unlisted produce no event: the neighbours blend across.
};

const isLetter = (c: string | undefined): boolean => !!c && /[a-z]/.test(c);
const isVowel = (c: string | undefined): boolean => !!c && 'aeiou'.includes(c);

/**
 * Converts timed characters to viseme events. This is spelling-based, not a
 * pronunciation dictionary, so it is approximate ("though" reads as TH-O).
 *
 * @param chars  one entry per character
 * @param starts start time of each character, in seconds
 * @param durs   duration of each character, in seconds
 */
export function textToVisemes(chars: string[], starts: number[], durs: number[]): VisemeEvent[] {
  const events: VisemeEvent[] = [];
  const lower = chars.map((c) => c.toLowerCase());

  const push = (viseme: Viseme, start: number, end: number) => {
    const last = events[events.length - 1];
    // Merge repeats ("ll", "ss") into one held shape.
    if (last && last.viseme === viseme && start - last.end < 0.02) last.end = end;
    else events.push({ viseme, start, end });
  };

  for (let i = 0; i < lower.length; i++) {
    const c = lower[i];
    if (!isLetter(c)) continue;
    const next = lower[i + 1];
    const start = starts[i];

    const pair = DIGRAPHS[c + (next ?? '')];
    if (pair && isLetter(next)) {
      push(pair, start, starts[i + 1] + durs[i + 1]);
      i++;
      continue;
    }

    // Silent trailing "e" ("make", "time"): consonant + e at the end of a word.
    if (c === 'e' && !isLetter(next) && isLetter(lower[i - 1]) && !isVowel(lower[i - 1]) && isLetter(lower[i - 2])) {
      continue;
    }

    const viseme = SINGLES[c];
    if (viseme) push(viseme, start, start + durs[i]);
  }
  return events;
}

/** How early a shape starts forming before its sound, and how long it lingers. */
const ATTACK = 0.07;
const RELEASE = 0.09;

const smooth = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};

/**
 * Blended ARKit weights at time `t`. Neighbouring shapes overlap, so the mouth
 * glides between them; with no event nearby everything falls back to zero.
 *
 * @param jawGain    scales the gain shapes, so louder speech opens the mouth wider
 * @param recipes    viseme -> shape mix; a rig profile supplies its own
 * @param gainShapes the shapes jawGain applies to
 */
export function sampleVisemes(
  events: VisemeEvent[],
  t: number,
  jawGain = 1,
  recipes: Record<Viseme, Recipe> = VISEME_RECIPES,
  gainShapes: readonly string[] = ['jawOpen'],
): Map<string, number> {
  const out = new Map<string, number>();
  let total = 0;
  const soft = Math.max(0.3, T.lip_sync_softness), attack = ATTACK * soft, release = RELEASE * soft;

  for (const ev of events) {
    if (t < ev.start - attack || t > ev.end + release) continue;
    const w = smooth((t - (ev.start - attack)) / attack) * (1 - smooth((t - ev.end) / release));
    if (w <= 0) continue;
    total += w;
    const recipe = recipes[ev.viseme];
    for (const name in recipe) out.set(name, (out.get(name) ?? 0) + recipe[name] * w);
  }

  // Overlapping shapes are averaged, not stacked, so the mouth never over-opens.
  const norm = total > 1 ? 1 / total : 1;
  for (const [name, value] of out) {
    out.set(name, value * norm * T.mouth_size * (gainShapes.includes(name) ? jawGain : 1));
  }
  return out;
}

/** Drops events that ended well before `t`, so long sessions stay cheap to sample. */
export function pruneVisemes(events: VisemeEvent[], t: number): void {
  let n = 0;
  while (n < events.length && events[n].end + RELEASE * 4 < t - 1) n++;
  if (n > 0) events.splice(0, n);
}
