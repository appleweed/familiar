// English words the voice model's own word list does not have.
//
// The model reads English from a list of words and their sounds, and says nothing at all for
// a word that is not on it. The list has "get" and "character" but not "gets", "characters" or
// "that's", and no numbers or names it has never seen: about one word in sixteen of ordinary
// writing. (The model's usual answer is a pronunciation engine that we do not ship.) So a line
// with such a word in it is turned into sounds here: the list for the words it has, and for the
// rest an ending added to a word it has, two listed words joined, letters spelled out, or as a
// last resort the spelling read by rule. A line where every word is listed is left to the model.
import { readFileSync } from 'node:fs';
import { join as joinSounds, tokenize } from './shared.js';

type Lexicon = Map<string, string>;
const lexicons = new Map<string, Lexicon>();

/** Reads the model's word list ("word s o u n d s" per line), once per file. */
function load(file: string): Lexicon {
  let lexicon = lexicons.get(file);
  if (!lexicon) {
    lexicon = new Map();
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const at = line.indexOf(' ');
      if (at > 0 && !lexicon.has(line.slice(0, at))) lexicon.set(line.slice(0, at), line.slice(at + 1).replace(/\s+/g, ''));
    }
    lexicons.set(file, lexicon);
  }
  return lexicon;
}

const lastSound = (sounds: string) => sounds.replace(/[ˈˌː]/g, '').slice(-1);

/** The sound of an added -s: "cats", "dogs", "boxes". */
const plural = (stem: string) => stem + ('szʃʒʧʤ'.includes(lastSound(stem)) ? 'ᵻz' : 'ptkfθ'.includes(lastSound(stem)) ? 's' : 'z');
/** The sound of an added -ed: "wanted", "walked", "opened". */
const past = (stem: string) => stem + ('td'.includes(lastSound(stem)) ? 'ᵻd' : 'pkfθsʃʧ'.includes(lastSound(stem)) ? 't' : 'd');

/** A listed word, or a listed word with a common ending. */
function known(word: string, lexicon: Lexicon, depth = 0): string | undefined {
  const listed = lexicon.get(word);
  if (listed !== undefined || depth > 1) return listed;
  const stem = (s: string) => (s.length > 1 ? known(s, lexicon, depth + 1) : undefined);
  const first = (candidates: string[], add: (sounds: string) => string) => {
    for (const candidate of candidates) {
      const sounds = stem(candidate);
      if (sounds !== undefined) return add(sounds);
    }
    return undefined;
  };
  const undoubled = (s: string) => (/([b-df-hj-np-tv-z])\1$/.test(s) ? [s.slice(0, -1)] : []);
  let m: RegExpExecArray | null;
  if ((m = /^(.+)'s$/.exec(word))) return first([m[1]], plural);
  if ((m = /^(.+s)'$/.exec(word))) return first([m[1]], (s) => s);
  if ((m = /^(.+)'(ll|re|ve|d)$/.exec(word))) return first([m[1]], (s) => s + { ll: 'əl', re: 'ɚ', ve: 'v', d: 'd' }[m![2] as 'll']);
  if ((m = /^(.+)ies$/.exec(word))) return first([`${m[1]}y`], plural) ?? first([`${m[1]}ie`], plural);
  if ((m = /^(.+)es$/.exec(word))) return first([m[1], `${m[1]}e`], plural);
  if ((m = /^(.+[^s])s$/.exec(word))) return first([m[1]], plural);
  if ((m = /^(.+)ied$/.exec(word))) return first([`${m[1]}y`], past);
  if ((m = /^(.+)ed$/.exec(word))) return first([m[1], `${m[1]}e`, ...undoubled(m[1])], past);
  if ((m = /^(.+)ing$/.exec(word))) return first([m[1], `${m[1]}e`, ...undoubled(m[1])], (s) => `${s}ɪŋ`);
  if ((m = /^(.+)ily$/.exec(word))) return first([`${m[1]}y`], (s) => `${s.replace(/i$/, 'ə')}li`);
  if ((m = /^(.+)ly$/.exec(word))) return first([m[1]], (s) => `${s}li`);
  return undefined;
}

/** Two listed words written as one: "localhost", "webcam". The longest first part wins. */
function compound(word: string, lexicon: Lexicon): string | undefined {
  for (let i = word.length - 3; i >= 3; i--) {
    const a = known(word.slice(0, i), lexicon);
    const b = a !== undefined ? known(word.slice(i), lexicon) : undefined;
    if (a !== undefined && b !== undefined) return a + b.replace(/ˈ/g, 'ˌ');
  }
  return undefined;
}

/** Spelling to sound, read left to right; the longest spelling that matches is taken. Rough, but it is said. */
const SPELLINGS: Array<[RegExp, string]> = [
  [/^tion/, 'ʃən'], [/^sion/, 'ʒən'], [/^ough/, 'O'], [/^igh/, 'I'], [/^tch/, 'ʧ'], [/^dge/, 'ʤ'], [/^sch/, 'sk'],
  [/^ch/, 'ʧ'], [/^sh/, 'ʃ'], [/^th/, 'θ'], [/^ph/, 'f'], [/^ck/, 'k'], [/^ng/, 'ŋ'], [/^qu/, 'kw'], [/^wh/, 'w'], [/^kn/, 'n'], [/^wr/, 'ɹ'], [/^gh/, 'ɡ'],
  [/^ee/, 'i'], [/^ea/, 'i'], [/^oo/, 'u'], [/^ou/, 'W'], [/^ow/, 'O'], [/^oi/, 'Y'], [/^oy/, 'Y'], [/^ai/, 'A'], [/^ay/, 'A'], [/^au/, 'ɔ'], [/^aw/, 'ɔ'],
  [/^oa/, 'O'], [/^ie/, 'i'], [/^ei/, 'A'], [/^ey/, 'i'], [/^ue/, 'u'], [/^eu/, 'ju'], [/^ew/, 'ju'],
  [/^er/, 'ɚ'], [/^ir/, 'ɚ'], [/^ur/, 'ɚ'], [/^ar/, 'ɑɹ'], [/^or/, 'ɔɹ'],
  [/^c(?=[eiy])/, 's'], [/^g(?=[ei]$)/, 'ʤ'], [/^e$/, ''], [/^y$/, 'i'], [/^y/, 'j'],
  [/^a/, 'æ'], [/^e/, 'ɛ'], [/^i/, 'ɪ'], [/^o/, 'ɑ'], [/^u/, 'ʌ'],
  [/^c/, 'k'], [/^g/, 'ɡ'], [/^j/, 'ʤ'], [/^q/, 'k'], [/^r/, 'ɹ'], [/^x/, 'ks'],
];
const VOWEL_SOUNDS = /[AIOWYiuæɑɔəɚɛɪʌ]/;

function bySpelling(word: string): string {
  let rest = word.replace(/'/g, '').replace(/([b-df-hj-np-tv-z])\1/g, '$1');
  let out = '';
  // A vowel, a consonant and a final e: the vowel says its name ("mode", "byte").
  const long = /^(.*)([aiou])([b-df-hj-np-tv-z])e$/.exec(rest);
  while (rest) {
    if (long && rest.length === 3 && rest === long[2] + long[3] + 'e') {
      out += { a: 'A', i: 'I', o: 'O', u: 'ju' }[long[2] as 'a'] + (SPELLINGS.find(([re]) => re.test(long[3]))?.[1] ?? long[3]);
      break;
    }
    const rule = SPELLINGS.find(([re]) => re.test(rest));
    const taken = rule ? rule[0].exec(rest)![0].length : 1;
    out += rule ? rule[1] : rest[0];
    rest = rest.slice(taken);
  }
  // The stress goes on the first vowel: right more often than not for a short unknown word.
  const at = out.search(VOWEL_SOUNDS);
  return at < 0 ? out : `${out.slice(0, at)}ˈ${out.slice(at)}`;
}

/** The sounds of one word, wherever they have to come from. */
function sounds(word: string, lexicon: Lexicon): string {
  word = word.replace(/^'+|'+$/g, '');
  if (!word) return '';
  const found = known(word, lexicon) ?? compound(word, lexicon);
  if (found !== undefined) return found;
  // No vowel to say ("npm", "mcp", "html"): the letters, one by one.
  if (!/[aeiouy]/.test(word) && word.length <= 6) return [...word].map((letter) => lexicon.get(letter) ?? '').filter(Boolean).join(' ');
  return bySpelling(word);
}

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINALS: Record<string, string> = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' };

function cardinal(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred${n % 100 ? ` ${cardinal(n % 100)}` : ''}`;
  for (const [size, name] of [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']] as const) {
    if (n >= size) return `${cardinal(Math.floor(n / size))} ${name}${n % size ? ` ${cardinal(n % size)}` : ''}`;
  }
  return '';
}

const digits = (s: string) => [...s].map((d) => ONES[Number(d)]).join(' ');

function number(text: string): string {
  const [whole, fraction] = text.replace(/,/g, '').split('.');
  // Too long to be read as a quantity, or written with a leading zero: a code, said digit by digit.
  const spoken = whole.length > 15 || (whole.length > 1 && whole.startsWith('0')) ? digits(whole) : cardinal(Number(whole));
  return fraction ? `${spoken} point ${digits(fraction)}` : spoken;
}

function ordinal(text: string): string {
  const words = number(text).split(' ');
  const last = words.pop()!;
  words.push(ORDINALS[last] ?? (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`));
  return words.join(' ');
}

/** Writes figures out as words: "3", "1,250", "0.5", "2nd", "$5", "40%". */
export function spellEnglishNumbers(text: string): string {
  const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
  return text
    .replace(new RegExp(String.raw`\$(${NUM})`, 'g'), (_, n: string) => `${number(n)} ${Number(n.replace(/,/g, '')) === 1 ? 'dollar' : 'dollars'}`)
    .replace(new RegExp(String.raw`(${NUM})\s?%`, 'g'), (_, n: string) => `${number(n)} percent`)
    .replace(/(\d+)(?:st|nd|rd|th)\b/g, (_, n: string) => ordinal(n))
    .replace(new RegExp(NUM, 'g'), (n) => ` ${number(n)} `);
}

/**
 * The sounds of a line of English, when the model would leave part of it out.
 * @param lexiconFile the model's own word list
 * @returns the phonetic spelling, or null when the model can read the line itself
 */
export function english(text: string, lexiconFile: string): string | null {
  const lexicon = load(lexiconFile);
  const tokens = tokenize(spellEnglishNumbers(text), "a-z'");
  const missing = /\d/.test(text) || tokens.some((t) => 'word' in t && t.word.replace(/^'+|'+$/g, '') && !lexicon.has(t.word));
  if (!missing) return null;
  return joinSounds(tokens.map((t) => ('word' in t ? { ph: sounds(t.word, lexicon) } : t)));
}
