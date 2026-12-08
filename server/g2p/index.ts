// Text to the phonetic spelling the local voice reads, for the languages it speaks
// besides English, and for English lines with a word the model's own word list lacks.
import { english } from './en.js';
import { spanish } from './es.js';
import { french } from './fr.js';
import { italian } from './it.js';
import { spellNumbers } from './numbers.js';

export const LANGUAGES = { en: 'English', es: 'Spanish', fr: 'French', it: 'Italian' } as const;
export type Language = keyof typeof LANGUAGES;

export const isLanguage = (x: unknown): x is Language => typeof x === 'string' && x in LANGUAGES;

/** Every symbol the voice model knows. Anything else would be an error, so it is dropped. */
const KNOWN = new Set([
  ...' ;:,.!?—…"()“”̃ʣʥʦʨᵝꭧAIOQSTWYᵊabcdefghijklmnopqrstuvwxyzɑɐɒæβɔɕçɖðʤəɚɛɜɟɡɥɨɪʝɯɰŋɳɲɴøɸθœɹɾɻʁɽʂʃʈʧʊʋʌɣɤχʎʒʔˈˌːʰʲ↓→↗↘ᵻ',
]);

const RULES = { es: spanish, fr: french, it: italian };

/** The phonetic spelling of a line of text in the given language. */
export function phonemize(text: string, lang: Exclude<Language, 'en'>): string {
  const out = RULES[lang](spellNumbers(text, lang));
  return [...out.normalize('NFD')].filter((c) => KNOWN.has(c)).join('');
}

/**
 * The phonetic spelling of a line of English, or '' when the model can read it itself: it only
 * needs help with a line that has a word its list lacks, which it would otherwise leave out.
 */
export function phonemizeEnglish(text: string, lexiconFile: string): string {
  const out = english(text, lexiconFile);
  return out === null ? '' : [...out.normalize('NFD')].filter((c) => KNOWN.has(c)).join('');
}
