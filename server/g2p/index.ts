// Text to the phonetic spelling the local voice reads, for the languages it speaks
// besides English (English goes through the model's own word list).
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
