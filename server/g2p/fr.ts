// French text to Kokoro's phonetic alphabet, by rule.
//
// French spelling is regular in one direction: almost every letter group has one
// reading. What makes it hard is what is left unsaid (final consonants, the mute e,
// the -ent of plural verbs) and what comes back between words (liaison). The rules
// below work through a word in three steps: decide which final letters are silent,
// read the remaining letters group by group, then settle the vowels that depend on
// what follows them. Words that break the rules are in fr-words.ts.
import { join, tokenize } from './shared.js';
import { ASPIRATED_H, ENT_SPOKEN, ER_SPOKEN, FINAL_SPOKEN, LIAISON, LIGHT, MENT_VERBS, UNSTRESSED, WORDS } from './fr-words.js';

const LETTERS = "a-zàâäçéèêëîïôöùûüÿœæ'\\-";

const V = 'aàâäeéèêëiîïoôöuùûüyÿœæ';
const isV = (c: string | undefined) => c !== undefined && V.includes(c);
const isC = (c: string | undefined) => c !== undefined && /[a-zç]/.test(c) && !V.includes(c);

/** One sound, or a vowel still to be settled: O (o or ɔ), E (plain e), Ø (ø or œ). */
interface Sound {
  s: string;
  /** Written with a doubled letter: it closes the syllable before it. */
  double?: boolean;
}

const VOWEL_SOUND = /^[aeiouyɛɔøœəɑOEØ]/;
const isVowelSound = (x: Sound | undefined) => x !== undefined && VOWEL_SOUND.test(x.s);
const isGlide = (x: Sound | undefined) => x !== undefined && (x.s === 'j' || x.s === 'w');

interface Stem {
  body: string;
  /** The sound a silent final letter gives back before a vowel. */
  liaison: string;
}

/** Decides which final letters are silent, and rewrites the ending so the reading rules can take it from there. */
function stem(w: string, verbEnt: boolean): Stem {
  // "parlent" is read as "parle".
  if (verbEnt) return { body: w.slice(0, -2), liaison: 't' };
  if (FINAL_SPOKEN.has(w)) return { body: w, liaison: '' };
  let body = w;
  let liaison = '';
  // Plural and other silent s, x.
  if (body.length > 2 && /[^s]s$/.test(body)) {
    body = body.slice(0, -1);
    liaison = 'z';
    if (FINAL_SPOKEN.has(body)) return { body, liaison };
  } else if (/(?:[ue]u|[ao]i|au|ri|ou)x$/.test(body)) {
    body = body.slice(0, -1);
    liaison = 'z';
  }
  // Endings that are really a vowel: "parlez", "parler", "pied".
  if (body.length > 2 && /ez$/.test(body)) return { body: `${body.slice(0, -2)}é`, liaison: 'z' };
  if (/[aeiouyéèêàâîôûœ].*er$/.test(body) && !ER_SPOKEN.has(body)) return { body: `${body.slice(0, -2)}é`, liaison };
  if (/[^aeiou]ed$/.test(body)) return { body: `${body.slice(0, -2)}é`, liaison: liaison || 't' };
  if (/[^o]ing$/.test(body)) return { body, liaison };
  // Silent t, d, p, g, c: up to two of them ("doigt", "temps", "prompt").
  let dropped = false;
  for (let round = 0; round < 2; round++) {
    const before = body;
    if (/ct$/.test(body)) {
      if (/inct$/.test(body)) body = body.slice(0, -2);
    } else if (/mpt$/.test(body)) {
      body = body.slice(0, -2);
      liaison ||= 't';
    } else if (/st$/.test(body)) {
      // spoken: "ouest", "test"
    } else if (/[td]$/.test(body) && body.length > 2) {
      body = body.slice(0, -1);
      liaison ||= 't';
    } else if (/[aeiouéèm]p$/.test(body) && body.length > 3) body = body.slice(0, -1);
    else if (/(?:[nr]|oi)g$/.test(body)) body = body.slice(0, -1);
    else if (/nc$/.test(body)) body = body.slice(0, -1);
    else if (/rp$/.test(body) && body !== w) body = body.slice(0, -1);
    if (body === before) break;
    dropped = true;
  }
  // A plain e left at the end by a silent consonant is an open e ("billet", "mets", "respect").
  if (dropped && /e$/.test(body) && !/[éèê]$/.test(body)) body = `${body.slice(0, -1)}è`;
  return { body, liaison };
}

/** Whether ti before a vowel is said "si" at this place of the word as written. */
function softT(w: string, i: number): boolean {
  const prev = w[i - 1];
  const rest = w.slice(i);
  if (prev === 's' || prev === 'x') return false;
  if (/^tion/.test(rest)) return true;
  if (/^ti(?:el|elle|eux|euse|al|ale|aux|aire)s?$/.test(rest)) return true;
  if (/^tiente?s?$/.test(rest)) return prev === 'a' || prev === 'o';
  if (/^tience/.test(rest)) return true;
  if (/^tien(?:s|ne|nes)?$/.test(rest)) return !'éeuns'.includes(prev ?? '');
  if (/^ties?$/.test(rest)) return /(?:[^r]a|cra|ner|u)ties?$/.test(w);
  if (/^tia/.test(rest)) return prev === 'i' || prev === 'r';
  return false;
}

/**
 * Reads the letters of a word into sounds.
 * @param w the word with its silent endings removed
 * @param whole the word as written: some readings depend on the ending that was removed
 */
function read(w: string, whole: string): Sound[] {
  const out: Sound[] = [];
  const push = (s: string, double = false) => out.push(double ? { s, double } : { s });
  const n = w.length;
  let i = 0;
  const at = (re: RegExp) => {
    const m = re.exec(w.slice(i));
    return m ? m[0].length : 0;
  };
  /** A vowel followed by n or m is nasal unless a vowel or another n, m follows. */
  const nasalAfter = (len: number) => {
    const c = w[i + len];
    if (c !== 'n' && c !== 'm') return false;
    const d = w[i + len + 1];
    return d === undefined || !(isV(d) || d === 'n' || d === 'm' || d === 'h');
  };
  while (i < n) {
    const c = w[i];
    const prev = w[i - 1];
    const next = w[i + 1];
    let k: number;
    // ---- vowels and vowel groups
    if ((k = at(/^(?:e?au|ô)/))) {
      push('o');
      i += k;
    } else if ((k = at(/^(?:ou|où|oû)/))) {
      const after = w[i + k];
      // "ouill", "ouil": the vowel and a y sound
      if (after === 'i' && w[i + k + 1] === 'l' && (w[i + k + 2] === 'l' || i + k + 2 === n)) {
        push('u');
        push('j');
        i += k + (w[i + k + 2] === 'l' ? 3 : 2);
        continue;
      }
      const cluster = isC(prev) && (prev === 'l' || prev === 'r') && isC(w[i - 2]);
      push(isV(after) && !cluster && !(after === 'e' && i + k + 1 === n) ? 'w' : 'u');
      i += k;
    } else if ((k = at(/^(?:oin)/)) && nasalAfter(2)) {
      push('w');
      push('ɛ̃');
      i += k;
    } else if ((k = at(/^(?:oi|oî)/))) {
      push('w');
      push('a');
      i += k;
      if (w[i] === 'e' && i === n - 1) i++;
    } else if (c === 'o' && next === 'y' && isV(w[i + 2])) {
      push('w');
      push('a');
      push('j');
      i += 2;
    } else if ((c === 'a' || c === 'e') && next === 'y' && isV(w[i + 2])) {
      push('ɛ');
      push('j');
      i += 2;
    } else if (c === 'u' && next === 'y' && isV(w[i + 2])) {
      push('y');
      push('i');
      push('j');
      i += 2;
    } else if ((k = at(/^(?:ain|aim|ein|eim)/)) && nasalAfter(2)) {
      push('ɛ̃');
      i += k;
    } else if ((k = at(/^(?:ai|aî|ei|ey|ay(?![aeiouy]))/))) {
      // "-ai" at the very end is the closed sound of the future tense; "aill", "eill" are a vowel plus y.
      if (w[i + k] === 'l' && (w[i + k + 1] === 'l' || i + k + 1 === n)) {
        push(c === 'a' ? 'a' : 'ɛ');
        push('j');
        i += k + (w[i + k + 1] === 'l' ? 2 : 1);
      } else {
        push(c === 'a' && /rai$/.test(whole) && i + k === n && whole !== 'vrai' ? 'e' : 'ɛ');
        i += k;
        if (w[i] === 'e' && i === n - 1) i++;
      }
    } else if ((k = at(/^(?:œu|eu|eû|œ(?=il))/))) {
      if (w[i + k] === 'i' && w[i + k + 1] === 'l' && (w[i + k + 2] === 'l' || i + k + 2 === n)) {
        push('œ');
        push('j');
        i += k + (w[i + k + 2] === 'l' ? 3 : 2);
      } else {
        push('Ø');
        i += k;
        if (w[i] === 'e' && i === n - 1) i++;
      }
    } else if (c === 'u' && next === 'e' && w[i + 2] === 'i' && w[i + 3] === 'l') {
      // "accueil", "orgueil"
      push('œ');
      push('j');
      i += w[i + 4] === 'l' ? 5 : 4;
    } else if ((c === 'a' || c === 'à' || c === 'â') && nasalAfter(1)) {
      push('ɑ̃');
      i += 2;
    } else if (c === 'e' && nasalAfter(1)) {
      // "-ien", "-yen", "-éen" have the sound of "in"; elsewhere "en" has the sound of "an".
      const front = prev === 'i' || prev === 'y' || prev === 'é';
      const tail = w.slice(i + 2);
      const ient = prev === 'i' && whole.startsWith('ient', i - 1);
      const verb = /[vt]ients?$/.test(whole) && !softT(whole, whole.lastIndexOf('tient'));
      if (front && !/^c/.test(tail) && (!ient || verb)) push('ɛ̃');
      else if (!front && next === 'n' && /en$/.test(whole) && whole.length > 3 && i + 2 === n) {
        // "abdomen", "spécimen"
        push('ɛ');
        push('n');
      } else push('ɑ̃');
      i += 2;
    } else if ((c === 'i' || c === 'î' || c === 'y') && nasalAfter(1)) {
      push('ɛ̃');
      i += 2;
    } else if (c === 'o' && nasalAfter(1)) {
      push('ɔ̃');
      i += 2;
    } else if (c === 'u' && nasalAfter(1)) {
      // "-um" at the end of a word is Latin: "album", "maximum".
      if (next === 'm' && i + 2 === n) {
        push('ɔ');
        push('m');
      } else push('œ̃');
      i += 2;
    } else if (c === 'a' || c === 'à' || c === 'â' || c === 'ä' || c === 'æ') {
      // "ail" at the end, "aill" inside
      if (next === 'i' && w[i + 2] === 'l' && (w[i + 3] === 'l' || i + 3 === n)) {
        push('a');
        push('j');
        i += w[i + 3] === 'l' ? 4 : 3;
      } else {
        push('a');
        i++;
      }
    } else if (c === 'é') {
      push('e');
      i++;
      if (w[i] === 'e' && i === n - 1) i++;
    } else if (c === 'è' || c === 'ê' || c === 'ë') {
      push('ɛ');
      i++;
    } else if (c === 'e') {
      if (i === n - 1) {
        i++; // mute
      } else if (next === 'i' && w[i + 2] === 'l' && (w[i + 3] === 'l' || i + 3 === n)) {
        push('ɛ');
        push('j');
        i += w[i + 3] === 'l' ? 4 : 3;
      } else if (i === 0 && next === 'n' && w[2] === 'n' && w[3] === 'u') {
        push('ɑ̃'); // "ennui"
        push('n');
        i += 3;
      } else if (i === 0 && next === 'm' && w[2] === 'm') {
        push('ɑ̃'); // "emmener"
        push('m');
        i += 3;
      } else if (/emment$/.test(whole) && /^emmen/.test(w.slice(i))) {
        push('a');
        push('m');
        push('ɑ̃');
        i = n;
      } else if (next === 'h') {
        push('ə'); // "dehors"
        i += 2;
      } else {
        push('E');
        i++;
      }
    } else if (c === 'i' || c === 'î' || c === 'ï' || c === 'y' || c === 'ÿ') {
      const after = w[i + 1];
      if (c !== 'ï' && isV(after) && !(after === 'e' && i + 2 === n)) {
        // i before a vowel glides, unless a consonant cluster holds it ("crier", "client").
        const cluster = (prev === 'l' || prev === 'r') && isC(w[i - 2]) && w[i - 2] !== prev;
        push(cluster ? 'i' : 'j');
        i++;
      } else if (/[^o]ing$/.test(whole) && i === n - 3) {
        push('i');
        push('ŋ');
        i = n;
      } else if (after === 'l' && w[i + 2] === 'l' && !/^(?:vill|mill|ill|tranquill|distill|oscill|bacill)/.test(w)) {
        // "fille", "billet"; a few words keep a plain l ("ville", "mille")
        push('i');
        push('j');
        i += 3;
      } else {
        push('i');
        i++;
        if (w[i] === 'e' && i === n - 1) i++;
      }
    } else if (c === 'o' || c === 'ö') {
      push('O');
      i++;
    } else if (c === 'œ') {
      push('Ø');
      i++;
    } else if (c === 'u' || c === 'ù' || c === 'û' || c === 'ü') {
      push(c === 'û' ? 'yː' : 'y');
      i++;
      if (w[i] === 'e' && i === n - 1) i++;
    }
    // ---- consonants
    else if (c === 'c') {
      if (next === 'h') {
        push(/^ch[rln]/.test(w.slice(i)) ? 'k' : 'ʃ');
        i += 2;
      } else if (next === 'c') {
        push('k', true);
        if (/[eiyéèê]/.test(w[i + 2] ?? '')) push('s');
        i += 2;
      } else if (next === 'k' || next === 'q') {
        push('k');
        i += 2;
        if (next === 'q' && w[i] === 'u') i++;
      } else {
        push(/[eiyéèê]/.test(next ?? '') ? 's' : 'k');
        i++;
      }
    } else if (c === 'ç') {
      push('s');
      i++;
    } else if (c === 'g') {
      if (next === 'n') {
        // "gn": "ny" before a vowel, one sound at the end
        const after = w[i + 2];
        if (after === undefined || (after === 'e' && i + 3 === n) || after === 'i') push('ɲ');
        else {
          push('n');
          push('j');
        }
        i += 2;
      } else if (next === 'u' && /[eiyéèê]/.test(w[i + 2] ?? '')) {
        push('ɡ');
        i += 2;
      } else if (next === 'e' && /[aoâô]/.test(w[i + 2] ?? '')) {
        push('ʒ');
        i += 2;
      } else if (next === 'g') {
        push('ɡ');
        if (/[eiyéèê]/.test(w[i + 2] ?? '')) push('ʒ');
        i += 2;
      } else {
        push(/[eiyéèê]/.test(next ?? '') ? 'ʒ' : 'ɡ');
        i++;
      }
    } else if (c === 'q') {
      push('k');
      i += next === 'u' ? 2 : 1;
    } else if (c === 'h') i++;
    else if (c === 'j') {
      push('ʒ');
      i++;
    } else if (c === 'p' && next === 'h') {
      push('f');
      i += 2;
    } else if (c === 'p' && prev === 'm' && next === 't') {
      i++; // "compte": the p is silent
    } else if (c === 's') {
      if (next === 'c' && w[i + 2] === 'h') {
        push('ʃ');
        i += 3;
      } else if (next === 'h') {
        push('ʃ');
        i += 2;
      } else if (next === 'c' && /[eiyéèê]/.test(w[i + 2] ?? '')) {
        push('s', true);
        i += 2;
      } else if (next === 's') {
        push('s', true);
        i += 2;
      } else {
        const between = isV(prev) && isV(next);
        push(between || (/^trans/.test(w) && i === 4 && isV(next)) ? 'z' : 's');
        i++;
      }
    } else if (c === 't') {
      if (next === 'h') {
        push('t');
        i += 2;
      } else if (next === 'i' && isV(w[i + 2]) && softT(whole, i)) {
        push('s');
        i++;
      } else if (next === 't') {
        push('t', true);
        i += 2;
      } else {
        push('t');
        i++;
      }
    } else if (c === 'x') {
      if (i === 1 && prev === 'e' && (isV(next) || next === 'h')) {
        push('ɡ');
        push('z');
      } else if (/^(?:deux|six|dix)i/.test(w) && isV(next)) push('z');
      else {
        push('k');
        push('s');
        if (next === 'c' && /[eiy]/.test(w[i + 2] ?? '')) i++;
      }
      i++;
    } else if (c === 'r') {
      push('ʁ', next === 'r');
      i += next === 'r' || next === 'h' ? 2 : 1;
    } else if (c === 'w') {
      push('w');
      i++;
    } else if ('bdfklmnpvz'.includes(c)) {
      const sound = c;
      if (next === c) {
        push(sound, true);
        i += 2;
      } else {
        push(sound);
        i++;
      }
    } else i++;
  }
  return out;
}

const ONSET = /^[bdfɡkptv]$/;

/** Settles the vowels that depend on what follows, and drops the mute e inside words. */
function settle(sounds: Sound[], w: string): string[] {
  const s = sounds.map((x) => ({ ...x }));
  const closedAfter = (i: number) => {
    const a = s[i + 1];
    const b = s[i + 2];
    if (!a || isVowelSound(a) || isGlide(a)) return false;
    return (a.double && a.s !== 'ʁ') || !b || (!isVowelSound(b) && !isGlide(b));
  };
  for (let i = 0; i < s.length; i++) {
    const x = s[i];
    const a = s[i + 1];
    const b = s[i + 2];
    if (x.s === 'O') {
      // Open when a consonant closes the syllable; closed otherwise.
      x.s = closedAfter(i) ? 'ɔ' : 'o';
    } else if (x.s === 'Ø') {
      const shut = a && (!b || (!isVowelSound(b) && !isGlide(b)));
      x.s = shut && ('ʁflj'.includes(a.s) || (a.s === 'v' && b)) ? 'œ' : 'ø';
    } else if (x.s === 'E') {
      if (!a) x.s = 'ə';
      else if (isVowelSound(a)) x.s = ''; // "asseoir", "mangeons": the e is only spelling
      else if (a.double) x.s = i === 0 && (a.s === 's' || a.s === 'f') ? 'e' : /^ress/.test(w) && i === 1 ? 'ə' : 'ɛ';
      else if (!b) x.s = 'ɛ';
      else if (!isVowelSound(b) && !isGlide(b) && !(ONSET.test(a.s) && (b.s === 'l' || b.s === 'ʁ'))) x.s = 'ɛ';
      else x.s = i === 0 ? 'e' : 'ə'; // a word does not open with a mute e: "ecoute" is "écoute" typed plainly
    }
  }
  // The mute e falls between single consonants: "samedi", "appeler", "maintenant".
  const out = s.filter((x) => x.s !== '');
  for (let i = 2; i < out.length - 2; i++) {
    if (out[i].s !== 'ə') continue;
    const [p2, p1, n1, n2] = [out[i - 2], out[i - 1], out[i + 1], out[i + 2]];
    const held = !isVowelSound(p2) && !isVowelSound(p1) && 'ʁlnɲ'.includes(p2.s); // "parlement", "gouvernement", "renseignement"
    const onset = !isVowelSound(p2) && 'ʁl'.includes(p1.s); // "premier", "vendredi"
    if (!isVowelSound(n1) && (isVowelSound(n2) || isGlide(n2)) && !held && !onset && p1.s !== 'ɲ') out.splice(i--, 1);
  }
  return out.map((x) => x.s);
}

interface Spoken {
  ph: string;
  liaison: string;
}

/** A word to its sounds, without stress. */
function sayWord(w: string, verbEnt: boolean): Spoken {
  const listed = WORDS.get(w);
  if (listed) return listed;
  // A plural of a listed word: the s adds nothing but a possible liaison.
  if (w.endsWith('s') && WORDS.has(w.slice(0, -1)) && w.length > 3) return { ph: WORDS.get(w.slice(0, -1))!.ph, liaison: 'z' };
  const { body, liaison } = stem(w, verbEnt);
  return { ph: settle(read(body, w), w).join(''), liaison };
}

const LAST_VOWEL = /[aeiouyɛɔøœɑ](?:̃)?[^aeiouyɛɔøœɑə]*ə?$/;

/** Puts the stress mark before the last full vowel. */
function stress(ph: string, mark: string): string {
  const m = LAST_VOWEL.exec(ph);
  if (!m) return ph.replace(/ə$/, `${mark}ə`); // "dis-le"
  // The long vowel of "sûr" is only long under stress.
  return (ph.slice(0, m.index).replace(/ː/g, '') + mark + ph.slice(m.index));
}

/** The -ent of a plural verb is silent; the -ent of "moment" or "content" is not. */
function isVerbEnt(w: string, before: string | undefined): boolean {
  if (!/ent$/.test(w) || w.length < 5) return false;
  if (/(?:aient|èrent|îrent|irent|urent|assent|issent|ussent|oient)$/.test(w)) return true;
  if (/[vt]ient$/.test(w)) return false;
  if (before === 'ils' || before === 'elles') return true;
  if (ENT_SPOKEN.has(w) || (/ment$/.test(w) && !MENT_VERBS.has(w))) return false;
  // Most other words in -ent are verbs, unless what comes before calls for a noun or an adjective.
  return before === undefined || !/^(?:le|un|ce|cet|mon|ton|son|du|au|l|d|très|est|peu|bien|pas|plus|si|trop|assez|quel)$/.test(before);
}

const ELIDED: Record<string, string> = {
  c: 's', d: 'd', j: 'ʒ', l: 'l', m: 'm', n: 'n', s: 's', t: 't', qu: 'k',
  jusqu: 'ʒysk', lorsqu: 'lɔʁsk', puisqu: 'pyisk', quelqu: 'kɛlk', presqu: 'pʁɛsk',
};

interface Item {
  w: string;
  ph: string;
  liaison: string;
  /** Runs straight into the next word: an elision or a hyphen. */
  glue: boolean;
  hyphen: boolean;
}

const startsWithVowel = (w: string) => (isV(w[0]) || (w[0] === 'h' && !ASPIRATED_H.test(w))) && !/^(?:onze|oui|yaourt|yoga)/.test(w);

/** French text (numbers already written out) to phonetic spelling. */
export function french(text: string): string {
  const parts: Array<{ ph: string } | { punct: string }> = [];
  let run: Item[] = [];
  const flush = () => {
    let ph = '';
    run.forEach((it, k) => {
      const next = run[k + 1];
      let p = it.ph;
      if (next && it.liaison && startsWithVowel(next.w) && (LIAISON.has(it.w) || (it.hyphen && (it.liaison === 'z' || /^(?:ils?|elles?|on|y|en)$/.test(next.w))))) {
        // "bon ami" loses its nasal vowel; the others just add the consonant.
        p = it.liaison === 'n' && it.w === 'bon' ? 'bɔn' : it.liaison === 'z' && p.endsWith('s') ? `${p.slice(0, -1)}z` : p + it.liaison;
      }
      ph += p + (it.glue || !next ? '' : ' ');
    });
    if (ph) parts.push({ ph });
    run = [];
  };
  let before: string | undefined;
  for (const t of tokenize(text, LETTERS)) {
    if ('punct' in t) {
      flush();
      parts.push(t);
      before = undefined;
      continue;
    }
    const whole = t.word.replace(/^[-']+|[-']+$/g, '').replace(/oe(?=u|il)/g, 'œ');
    if (!whole) continue;
    const listed = WORDS.get(whole);
    if (listed) {
      const mark = UNSTRESSED.has(whole) ? '' : LIGHT.has(whole) ? 'ˌ' : 'ˈ';
      run.push({ w: whole, ph: mark ? stress(listed.ph, mark) : listed.ph, liaison: listed.liaison, glue: false, hyphen: false });
      before = whole;
      continue;
    }
    const bits = whole.split('-').filter(Boolean);
    bits.forEach((bit, k) => {
      const hyphen = k < bits.length - 1;
      const cut = bit.indexOf("'");
      let w = bit;
      if (cut > 0 && ELIDED[bit.slice(0, cut)] !== undefined) {
        const head = bit.slice(0, cut);
        run.push({ w: head, ph: ELIDED[head], liaison: '', glue: true, hyphen: false });
        before = head === 'qu' ? 'que' : head;
        w = bit.slice(cut + 1);
        if (!w) return;
      }
      w = w.replace(/'/g, '');
      // "a-t-il": the t is only there for the ear.
      if (w === 't' && bits.length > 1) {
        run.push({ w, ph: 't', liaison: '', glue: true, hyphen: true });
        return;
      }
      // "puis-je": the pronoun is only a consonant.
      if (k > 0 && w === 'je') {
        run.push({ w, ph: 'ʒ', liaison: '', glue: hyphen, hyphen });
        return;
      }
      const said = sayWord(w, isVerbEnt(w, before));
      // A pronoun after its verb ("avez-vous") takes the stress it lacks before it.
      const mark = UNSTRESSED.has(w) && k === 0 ? '' : LIGHT.has(w) ? 'ˌ' : 'ˈ';
      run.push({ w, ph: mark ? stress(said.ph, mark) : said.ph, liaison: said.liaison, glue: hyphen, hyphen });
      before = w;
    });
  }
  flush();
  return join(parts);
}

/** One word on its own: for checking the rules. */
export function frenchWord(w: string): string {
  return french(w);
}
