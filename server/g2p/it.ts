// Italian text to Kokoro's phonetic alphabet, by rule.
//
// Italian spelling gives the sounds reliably but hides two things: which syllable is
// stressed (usually the one before last, often not) and whether a stressed e or o is
// open or closed. Rules below make the usual choice; words that differ are listed in
// it-words.ts the way a dictionary marks them, with an accent on the stressed vowel
// (è ò open, é ó closed).
import { join, plain, tokenize } from './shared.js';
import { CLOSED_RHYMES, EARLY_ENDINGS, MARKED } from './it-words.js';

const LETTERS = "a-zàèéìíòóùú'";

/** Small words that lean on their neighbours and carry no stress. */
const UNSTRESSED = new Set(
  ('il lo la i gli le l un di a da in con su per tra fra e ed o od ma se che non mi ti si ci vi ne me te ce ve ' +
    'del dello della dei degli delle dell al allo alla ai agli alle all dal dallo dalla dai dagli dalle dall ' +
    'nel nello nella nei negli nelle nell sul sullo sulla sui sugli sulle sull col è ho ha hai c d m t s v n ' +
    'più mai').split(' '),
);
/** Linking words that get a light stress only. */
const LIGHT = new Set('una come sono questo questa questi queste ogni perché senza mio mia tuo tua suo sua noi lui sei'.split(' '));

/** Whole words in phonetic spelling, where the rules cannot get there. */
const EXCEPTIONS: Record<string, string> = {
  ok: 'okˈɛi',
  po: 'pˈɔ',
};

const VOWEL: Record<string, [string, Vowel['accent']]> = {
  a: ['a', ''], e: ['e', ''], i: ['i', ''], o: ['o', ''], u: ['u', ''],
  à: ['a', 'stress'], è: ['e', 'open'], é: ['e', 'closed'], ì: ['i', 'stress'], í: ['i', 'stress'],
  ò: ['o', 'open'], ó: ['o', 'closed'], ù: ['u', 'stress'], ú: ['u', 'stress'],
};
const isVowel = (c: string | undefined) => c !== undefined && c in VOWEL;
const isFront = (c: string | undefined) => c !== undefined && 'eièéìí'.includes(c);
/** An i that only softens the consonant before it: "ciao", "già", "lascia". */
const silentI = (w: string, i: number) => w[i] === 'i' && w[i + 1] !== undefined && 'aouàòóùúeèé'.includes(w[i + 1]);

interface Vowel {
  v: string;
  accent: '' | 'stress' | 'open' | 'closed';
  /** An unaccented i or u: it glides when it stands next to another vowel. */
  weak: boolean;
  /** Where the letter is in the word. */
  src: number;
}
type Piece = string | Vowel;

/** zz is voiced in these stems; elsewhere it is "ts". */
const VOICED_ZZ = /^(mezz|azzurr|rozz|gazz|dozzin|bizz|orizzont|razz[oi]$|olezz)|izz(?!a$|e$|o$|i$|ett|in)/;

/** Letters to sounds, with vowels kept apart so syllables can be counted. */
function pieces(w: string): Piece[] {
  const out: Piece[] = [];
  const voicedZZ = VOICED_ZZ.test(plain(w));
  for (let i = 0; i < w.length; i++) {
    const c = w[i];
    const next = w[i + 1];
    const prev = w[i - 1];
    if (c in VOWEL) {
      const [v, accent] = VOWEL[c];
      out.push({ v, accent, weak: !accent && (v === 'i' || v === 'u'), src: i });
    } else if (c === 'y') out.push({ v: 'i', accent: '', weak: true, src: i });
    else if (c === 'c') {
      if (next === 'c' && w[i + 2] === 'h') {
        out.push('kː');
        i += 2;
      } else if (next === 'c' && isFront(w[i + 2])) {
        out.push('ʧː');
        i += silentI(w, i + 2) ? 2 : 1;
      } else if (next === 'h') {
        out.push('k');
        i++;
      } else if (next === 'q') {
        out.push('qː');
        i++;
      } else if (next === 'c' || next === 'k') {
        out.push('kː');
        i++;
      } else if (isFront(next)) {
        out.push('ʧ');
        if (silentI(w, i + 1)) i++;
      } else out.push('k');
    } else if (c === 'g') {
      if (next === 'g' && w[i + 2] === 'h') {
        out.push('ɡː');
        i += 2;
      } else if (next === 'g' && isFront(w[i + 2])) {
        out.push('ʤː');
        i += silentI(w, i + 2) ? 2 : 1;
      } else if (next === 'h') {
        out.push('ɡ');
        i++;
      } else if (next === 'l' && w[i + 2] === 'i' && !(i === 0 && w.length > 3 && !isVowel(w[i + 3]))) {
        out.push('ʎ');
        i += isVowel(w[i + 3]) ? 2 : 1;
      } else if (next === 'n') {
        out.push('ɲ');
        i++;
      } else if (next === 'g') {
        out.push('ɡː');
        i++;
      } else if (isFront(next)) {
        out.push('ʤ');
        if (silentI(w, i + 1)) i++;
      } else out.push('ɡ');
    } else if (c === 's') {
      if (next === 'c' && isFront(w[i + 2])) {
        out.push('ʃ');
        i += silentI(w, i + 2) ? 2 : 1;
      } else if (next === 's') {
        out.push('S');
        i++;
      } else if (next !== undefined && 'bdglmnrv'.includes(next)) out.push('z');
      else out.push(isVowel(prev) && isVowel(next) ? 'z' : 's');
    } else if (c === 'z') {
      if (next === 'z') {
        out.push(voicedZZ ? 'ʣː' : 'ʦː');
        i++;
      } else out.push(i === 0 ? 'ʣ' : 'ʦ');
    } else if (c === 'q') out.push('q');
    else if (c === 'n') out.push(next === 'g' && !isFront(w[i + 2]) && w[i + 2] !== 'n' && !(w[i + 2] === 'l' && w[i + 3] === 'i') ? 'ŋ' : 'n');
    else if (c === 'h') continue;
    else if (c === 'r') {
      if (next === 'r') {
        out.push('rɾ');
        i++;
      } else out.push(prev === 'a' && (next === 'a' || next === 'à') ? 'ɾ' : 'r');
    } else if ('bdpt'.includes(c)) {
      if (next === c) {
        out.push(`${c}ː`);
        i++;
      } else out.push(c);
    } else if ('flmv'.includes(c)) out.push(c);
    else if (c === 'x') out.push('ks');
    else if (c === 'j') out.push('j');
    else if (c === 'k' || c === 'w') out.push(c);
  }
  return out;
}

interface Nucleus {
  /** Index in the piece list where this syllable's vowel sounds begin. */
  at: number;
  /** How many pieces it takes up. */
  span: number;
  glide: string;
  v: string;
  off: string;
  accent: Vowel['accent'];
  /** Where the vowel's letter is in the word. */
  src: number;
}

/** Groups neighbouring vowels into syllable centres: a weak vowel beside a strong one glides. */
function nuclei(ps: Piece[]): Nucleus[] {
  const out: Nucleus[] = [];
  const vowelAt = (i: number) => (typeof ps[i] === 'object' ? (ps[i] as Vowel) : undefined);
  for (let i = 0; i < ps.length; ) {
    const p = vowelAt(i);
    if (!p) {
      i++;
      continue;
    }
    const at = i;
    const before = ps[i - 1];
    const hard = before === 'q' || before === 'qː' || before === 'ɡ' || before === 'ɡː';
    let glide = '';
    let core = p;
    const after = vowelAt(i + 1);
    // "lui", "cui": the u is the vowel and the i trails it.
    const uThenI = p.v === 'u' && after?.v === 'i' && after.weak && !vowelAt(i + 2) && i + 2 >= ps.length && !hard;
    if (p.weak && after && !uThenI) {
      if (p.v === 'i') glide = 'j';
      else glide = hard || i === 0 ? 'w' : 'ʊ';
      core = after;
      i += 2;
    } else i++;
    let off = '';
    const tail = vowelAt(i);
    if (tail && tail.weak && !vowelAt(i + 1) && (!core.weak || uThenI)) {
      off = tail.v;
      i++;
    }
    out.push({ at, span: i - at, glide, v: core.v, off, accent: core.accent, src: core.src });
  }
  return out;
}

function word(w: string, stressed: 'full' | 'light' | 'none'): string {
  const key = plain(w);
  if (key in EXCEPTIONS) return EXCEPTIONS[key];
  // Only a final accent is written in Italian; the list supplies the rest.
  const marked = /[àèéìíòóùú]/.test(w) ? w : (MARKED.get(key) ?? w);
  const ps = pieces(marked);
  const ns = nuclei(ps);
  if (!ns.length) return ps.filter((p) => typeof p === 'string').join('');

  let main = ns.findIndex((n) => n.accent);
  let lone = false;
  if (main < 0) {
    main = ns.length - 1;
    // A word cut short ("signor", "aver") or ending in a diphthong ("vorrei") is stressed at the end.
    if (ns.length >= 2 && !/[^aeiou]$/.test(key) && !ns[ns.length - 1].off) main = ns.length - 2;
    // Some endings pull the stress one syllable earlier ("parlano", "tavolo"). The longest listed ending decides.
    if (ns.length >= 3 && main === ns.length - 2 && [5, 4, 3].some((k) => key.length > k && EARLY_ENDINGS.has(key.slice(-k)))) main = ns.length - 3;
    // "mio", "zio", "due": one syllable on paper, but the weak vowel takes the stress.
    const only = ns[0];
    lone = ns.length === 1 && (only.glide === 'j' || only.glide === 'ʊ' || only.glide === 'i') && !only.off && only.at + only.span === ps.length;
  }

  let out = '';
  let n = 0;
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    if (typeof p === 'string') {
      // "gn" doubles straight after the stressed vowel.
      const justStressed = n - 1 === main && ns[main].at + ns[main].span === i && stressed !== 'none';
      // A single r between vowels is a light tap before a stressed final vowel ("sarà", "però").
      const nextN = ns[n];
      const tap = p === 'r' && n === main && nextN?.at === i + 1 && nextN.accent && nextN.at + nextN.span === ps.length && typeof ps[i - 1] === 'object';
      out += p === 'ɲ' && justStressed ? 'ɲɲ' : p === 'q' ? 'k' : p === 'qː' ? 'kː' : tap ? 'ɾ' : p;
      continue;
    }
    const nucleus = ns[n];
    if (!nucleus || nucleus.at !== i) continue; // already written with the syllable before
    const isMain = n === main && stressed !== 'none';
    const mark = isMain ? (stressed === 'full' ? 'ˈ' : 'ˌ') : '';
    const last = nucleus.at + nucleus.span === ps.length;
    let v = nucleus.v;
    if (lone) {
      out += mark + (nucleus.glide === 'ʊ' ? 'u' : 'i') + v;
      n++;
      continue;
    }
    if (isMain && (v === 'e' || v === 'o')) {
      let open: boolean;
      if (nucleus.accent === 'open') open = true;
      else if (nucleus.accent === 'closed') open = false;
      // Adverbs in -mente have a closed e, whatever "-ente" does elsewhere.
      else open = !CLOSED_RHYMES.has(key.slice(nucleus.src)) && !(key.length > 7 && key.endsWith('mente'));
      if (open) v = v === 'e' ? 'ɛ' : 'ɔ';
    }
    if (!isMain || stressed === 'light') {
      if (v === 'u') v = 'ʊ';
      if (v === 'i' && last && !nucleus.off && i > 0) v = 'ɪ';
    }
    let glide = nucleus.glide;
    if (glide === 'j') {
      // After the stress, a final "ia" or "io" keeps its i as a vowel ("storia"); so does "zi" before it ("azione").
      // After l or r it always does ("cliente"), and so does "zi" or "si" before a stressed o ("azione").
      const z = ps[i - 1];
      if (z === 'l' || z === 'r' || z === 'rɾ' || z === 'ɾ') glide = 'i';
      else if (n > main) glide = last && (v === 'a' || v === 'o') ? 'i' : 'j';
      else if ((z === 'ʦ' || z === 'z') && v === 'o' && isMain) glide = 'i';
    }
    let off = nucleus.off;
    if (off === 'i') off = v === 'a' && last ? (ns.length > 1 ? 'ɪ' : 'j') : 'i';
    else if (off === 'u') off = 'ʊ';
    out += glide + mark + v + off;
    n++;
  }
  return out;
}

/** One word on its own, fully stressed: for checking the rules. */
export function italianWord(w: string): string {
  return word(w, 'full');
}

/** Italian text (numbers already written out) to phonetic spelling. */
export function italian(text: string): string {
  const tokens = tokenize(text, LETTERS + 'à-ÿ');
  const parts: Array<{ ph: string } | { punct: string }> = [];
  for (const t of tokens) {
    if ('punct' in t) {
      parts.push(t);
      continue;
    }
    // "l'uomo", "dell'acqua": the clipped word runs into the next one.
    const bits = t.word.split("'").filter(Boolean);
    let ph = '';
    bits.forEach((bit, k) => {
      const w = /^[a-zàèéìíòóùú]+$/.test(bit) ? bit : plain(bit);
      const clipped = k < bits.length - 1;
      ph += word(w, clipped || UNSTRESSED.has(w) ? 'none' : LIGHT.has(w) ? 'light' : 'full');
    });
    parts.push({ ph });
  }
  return join(parts);
}
