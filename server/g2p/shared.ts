// Shared pieces for the pronunciation rules (text to Kokoro's phonetic alphabet).
//
// Kokoro was trained on phonetic spellings in a particular style for each language
// (which sounds are written, where the stress mark goes). The rules in this folder
// write that style directly from ordinary text, so no pronunciation engine has to be
// shipped. They are our own work; nothing here is derived from GPL code.

/** Punctuation the voice model understands: it shapes pauses and intonation. */
const PUNCT = ';:,.!?—…';

export type Token = { word: string } | { punct: string };

/**
 * Cuts a line of text into words and punctuation marks.
 * @param letters a character class body (without brackets) of what counts as part of a word
 */
export function tokenize(text: string, letters: string): Token[] {
  const clean = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[’‘`´]/g, "'")
    .replace(/[«»“”"()[\]{}]/g, ' ')
    .replace(/\.{3}/g, '…')
    .replace(/\s[-–]\s/g, ' — ')
    .replace(/[¿¡]/g, ' ');
  const out: Token[] = [];
  const re = new RegExp(`[${letters}]+|[${PUNCT}]`, 'gu');
  for (const m of clean.matchAll(re)) {
    const s = m[0];
    if (PUNCT.includes(s)) {
      // One mark per pause: the first of a run ("?!" or "…,") is enough.
      if (out.length && 'word' in out[out.length - 1]) out.push({ punct: s });
    } else out.push({ word: s });
  }
  return out;
}

/** Joins spoken words and punctuation the way the model expects: marks sit against the word before them. */
export function join(parts: Array<{ ph: string } | { punct: string }>): string {
  let out = '';
  for (const p of parts) {
    if ('punct' in p) out += p.punct;
    else if (p.ph) out += (out ? ' ' : '') + p.ph;
  }
  return out;
}

/** Removes accents and other marks from a letter: for letters a language does not use itself. */
export function plain(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}
