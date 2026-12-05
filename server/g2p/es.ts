// Spanish (Castilian) text to Kokoro's phonetic alphabet, by rule. Spanish is spelled
// almost as it sounds, so rules cover nearly everything: which syllable is stressed
// follows from the ending and the written accent.
import { join, plain, tokenize } from './shared.js';

const LETTERS = 'a-záéíóúüñ';

/** Small words that lean on their neighbours and carry no stress. */
const UNSTRESSED = new Set(
  ('el la los las lo le les me te se nos os de del al a en con sin por que y e o u ni mi mis tu tus su sus si ' +
    'nuestro nuestra vuestro vuestra tan pues').split(' '),
);
/** Linking words that get a light stress only. */
const LIGHT = new Set('para pero porque cuando donde desde hasta sobre hacia contra mas sino'.split(' '));

/** Words the rules get wrong, already in phonetic spelling. */
const EXCEPTIONS: Record<string, string> = {
  y: 'i',
  muy: 'mˈuj',
  méxico: 'mˈɛxiko',
  mexico: 'mˈɛxiko',
  mexicano: 'mexikˈano',
  mexicana: 'mexikˈana',
  texas: 'tˈexas',
  ok: 'okˈA',
};

const ACCENTED: Record<string, string> = { á: 'a', é: 'e', í: 'i', ó: 'o', ú: 'u' };
const isVowel = (c: string | undefined) => c !== undefined && 'aeiouáéíóúü'.includes(c);
const isFront = (c: string | undefined) => c !== undefined && 'eiéí'.includes(c);

interface Vowel {
  v: string;
  accent: boolean;
  /** An unaccented i or u: it glides when it stands next to another vowel. */
  weak: boolean;
}
type Piece = string | Vowel;

/** Letters to sounds, with vowels kept apart so syllables can be counted. */
function pieces(w: string): Piece[] {
  const out: Piece[] = [];
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    const next = w[i + 1];
    const prev = w[i - 1];
    if (c in ACCENTED) out.push({ v: ACCENTED[c], accent: true, weak: false });
    else if ('aeo'.includes(c)) out.push({ v: c, accent: false, weak: false });
    else if (c === 'i' || c === 'u' || c === 'ü') out.push({ v: c === 'i' ? 'i' : 'u', accent: false, weak: true });
    else if (c === 'y') {
      if (isVowel(next)) out.push('ʝ');
      else out.push({ v: 'i', accent: false, weak: true });
    } else if (c === 'c') {
      if (next === 'h') {
        out.push('ʧ');
        i++;
      } else if (next !== 'k') out.push(isFront(next) ? 'θ' : 'k');
    } else if (c === 'q') {
      out.push('k');
      if (next === 'u') i++;
    } else if (c === 'g') {
      if (isFront(next)) out.push('x');
      else {
        out.push('ɡ');
        if (next === 'u' && isFront(w[i + 2])) i++;
      }
    } else if (c === 'h') continue;
    else if (c === 'j') out.push('x');
    else if (c === 'ñ') out.push('ɲ');
    else if (c === 'l') {
      if (next === 'l') {
        out.push('ʎ');
        i++;
      } else out.push('l');
    } else if (c === 'r') {
      if (next === 'r') {
        out.push('r');
        i++;
      } else out.push(i === 0 || 'nls'.includes(prev) ? 'r' : 'ɾ');
    } else if (c === 'z') out.push('θ');
    else if (c === 'v' || c === 'b') out.push('b');
    else if (c === 'x') out.push(i === 0 ? 's' : 'ks');
    else if (c === 'p' && i === 0 && next === 's') continue;
    else if ('dfklmnpstw'.includes(c)) out.push(c);
  }
  return out;
}

interface Nucleus {
  /** Index in the piece list where this syllable's vowel sounds begin. */
  at: number;
  glide: string;
  v: string;
  off: string;
  accent: boolean;
  /** The glide is a full vowel: one more syllable before this one. */
  extra?: boolean;
}

/** Groups neighbouring vowels into syllable centres: a weak vowel beside a strong one glides. */
function nuclei(ps: Piece[]): Nucleus[] {
  const out: Nucleus[] = [];
  for (let i = 0; i < ps.length; ) {
    const p = ps[i];
    if (typeof p === 'string') {
      i++;
      continue;
    }
    const at = i;
    let glide = '';
    let core = p;
    const after = ps[i + 1];
    if (p.weak && after && typeof after !== 'string') {
      // After a trilled r, or an l or r that starts the word or follows a consonant, the weak
      // vowel keeps its own beat ("cliente", "prueba", "luego"); between vowels it glides ("salió").
      const before = ps[i - 1];
      const held = before === 'r' || ((before === 'l' || before === 'ɾ') && (i === 1 || typeof ps[i - 2] === 'string'));
      glide = held ? p.v : p.v === 'i' ? 'j' : 'w';
      core = after;
      i += 2;
    } else i++;
    let off = '';
    const tail = ps[i];
    const beyond = ps[i + 1];
    if (tail && typeof tail !== 'string' && tail.weak && !core.weak && (!beyond || typeof beyond === 'string')) {
      off = tail.v === 'i' ? 'ɪ' : 'ʊ';
      i++;
    }
    out.push({ at, glide, v: core.v, off, accent: core.accent });
    // That kept vowel counts as a syllable of its own when stress is placed.
    if (glide === 'i' || glide === 'u') out[out.length - 1].extra = true;
  }
  return out;
}

/** A vowel with the glide that follows it, in the model's spelling (some pairs have one letter of their own). */
function falling(v: string, off: string, accent: boolean): string {
  if (!off) return v;
  if (accent) return v + (off === 'ɪ' ? 'i' : 'u');
  if (v === 'a') return off === 'ɪ' ? 'I' : 'W';
  if (v === 'e' && off === 'ɪ') return 'A';
  return v + off;
}

function word(w: string, stressed: 'full' | 'light' | 'none'): string {
  if (w in EXCEPTIONS) return EXCEPTIONS[w];
  // Adverbs in -mente keep the stress of the word they are built on, and add their own.
  if (w.length > 7 && w.endsWith('mente')) return word(w.slice(0, -5), stressed) + 'mˈente';
  const ps = pieces(w);
  const ns = nuclei(ps);
  if (!ns.length) return ps.filter((p) => typeof p === 'string').join('');
  let main = ns.findIndex((n) => n.accent);
  if (main < 0) main = ns.length === 1 || !/[aeiouns]$/.test(w) ? ns.length - 1 : ns.length - 2;
  // Syllables before the stressed one: enough of them and the first takes a light stress.
  const before = ns.slice(0, main + 1).reduce((sum, x, k) => sum + (k < main ? 1 : 0) + (x.extra ? 1 : 0), 0);
  let out = '';
  let n = 0;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (typeof p === 'string') {
      out += p;
      continue;
    }
    const nucleus = ns[n];
    if (!nucleus || nucleus.at !== i) continue; // a vowel already written as part of the syllable before
    let mark = '';
    if (stressed !== 'none') {
      if (n === main) mark = stressed === 'full' ? 'ˈ' : 'ˌ';
      else if (n === 0 && before >= 2 && stressed === 'full') mark = 'ˌ';
    }
    let v = nucleus.v;
    // A stressed e before n and another consonant opens.
    if (v === 'e' && n === main && stressed === 'full' && !nucleus.off && !nucleus.accent) {
      const a = ps[i + (nucleus.glide ? 2 : 1)];
      const b = ps[i + (nucleus.glide ? 3 : 2)];
      if (a === 'n' && typeof b === 'string') v = 'ɛ';
    }
    out += nucleus.glide + mark + falling(v, nucleus.off, nucleus.accent);
    n++;
  }
  return out;
}

const VOWELS = 'aeiouɛIAWɪʊ';

/**
 * Sounds that depend on their neighbours, across the whole phrase: n takes the place of
 * the consonant after it, and b, d, g soften except after a pause or a nasal.
 */
function soften(phrase: string): string {
  const c = [...phrase];
  const skip = (i: number, step: number) => {
    let j = i + step;
    while (j >= 0 && j < c.length && (c[j] === ' ' || c[j] === 'ˈ' || c[j] === 'ˌ')) j += step;
    return j >= 0 && j < c.length ? c[j] : undefined;
  };
  for (let i = 0; i < c.length; i++) {
    if (c[i] !== 'n') continue;
    const next = skip(i, 1);
    if (next === 'b' || next === 'p') c[i] = 'm';
    else if (next === 'ɡ' || next === 'x') c[i] = 'ŋ';
  }
  for (let i = 0; i < c.length; i++) {
    const prev = skip(i, -1);
    if (prev === undefined || !/[^;:,.!?—…]/.test(prev)) continue; // after a pause the stop stays
    const final = i + 1 >= c.length || c[i + 1] === ' ' || !/[^;:,.!?—…]/.test(c[i + 1]);
    // Before another stop or a nasal, and at the end of a word, b and g stay hard.
    const hard = final || 'tdnmbpkɡ'.includes(c[i + 1]);
    if (c[i] === 'b' && prev !== 'm' && !hard) c[i] = 'β';
    else if (c[i] === 'ɡ' && prev !== 'ŋ' && prev !== 'n' && !hard) c[i] = 'ɣ';
    else if (c[i] === 'd' && prev !== 'n') {
      const next = skip(i, 1);
      if (!final || (next !== undefined && VOWELS.includes(next))) c[i] = 'ð';
    }
  }
  return c.join('');
}

/** One word on its own, fully stressed: for checking the rules. */
export function spanishWord(w: string): string {
  return soften(word(w, 'full'));
}

/** Spanish text (numbers already written out) to phonetic spelling. */
export function spanish(text: string): string {
  const parts = tokenize(text, LETTERS + 'a-zà-ÿ').map((t) => {
    if ('punct' in t) return t;
    const w = /^[a-záéíóúüñ]+$/.test(t.word) ? t.word : plain(t.word.replace(/ñ/g, '\u0001')).replace(/\u0001/g, 'ñ');
    return { ph: word(w, UNSTRESSED.has(w) ? 'none' : LIGHT.has(w) ? 'light' : 'full') };
  });
  return soften(join(parts));
}
