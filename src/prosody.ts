// Where the stress falls in what is being said, worked out ahead of the sound.
//
// The voice sends each piece of a line with the time of every character, a little before that
// piece is heard. That is enough to see the stressed words coming, so a hand can set off early
// and arrive on the word, the way a person's does, and not start once the word is already loud.
//
// This is a guess from spelling and timing, not a parse: a word that carries meaning, is said
// slowly for its length, or closes a phrase is taken to be stressed.

export interface Cue {
  /** Seconds, on the clock the character times were given on: the middle of the word's stressed vowel. */
  at: number;
  /** 0..1: how strongly the word is stressed. */
  weight: number;
  /** The word closes a phrase: a pause follows it. */
  last: boolean;
  /** Set by whoever acts on the cue, once it has. */
  done?: boolean;
}

/** Small words that carry grammar, not meaning, in the languages the app speaks. They are not gestured on. */
const SMALL = new Set(
  (
    'a an the and or but if so as at by for from in into of on onto to up with than that this these those there here ' +
    'i you he she it we they me him her us them my your his its our their is am are was were be been being do does did ' +
    'have has had will would can could shall should may might must not no yes just very too also then when where which ' +
    'who whom what how why about over under out off some any each ' +
    'el la los las un una unos unas y o pero si de del al en con por para que se lo le su sus mi tu es son era fue ser ' +
    'le les des du et ou mais dans sur pour par avec que qui ce cette ces il elle nous vous ils elles est sont une ' +
    'il lo gli i un uno e ma se di da del della dei nel nella con per che chi non sono era'
  ).split(' '),
);

const VOWELS = 'aeiouyáéíóúàèìòùâêîôûäëïöü';
const isLetter = (c: string): boolean => /\p{L}|['’]/u.test(c);
/** Marks a pause follows: the end of a phrase. */
const CLOSES = /[.,;:!?…—–)\n]/;

interface Letter {
  char: string;
  start: number;
  dur: number;
}

export class Prosody {
  /** Stresses still to come or just past, in time order. */
  readonly cues: Cue[] = [];
  private word: Letter[] = [];
  /** How long a letter takes in this voice, averaged as the line goes. */
  private pace = 0.065;
  /** The next word that carries meaning opens a phrase. */
  private opening = true;
  private lastCue: Cue | undefined;

  /**
   * Takes the next piece of a line.
   * @param chars  one entry per character
   * @param starts start time of each character, in seconds
   * @param durs   duration of each character, in seconds
   */
  feed(chars: string[], starts: number[], durs: number[]): void {
    for (let i = 0; i < chars.length; i++) {
      const char = chars[i];
      if (isLetter(char)) {
        this.word.push({ char, start: starts[i], dur: durs[i] });
        continue;
      }
      this.closeWord();
      if (CLOSES.test(char)) {
        // The last stressed word before a pause carries the phrase: it gains weight.
        if (this.lastCue && !this.lastCue.last && starts[i] - this.lastCue.at < 1.2) {
          this.lastCue.last = true;
          this.lastCue.weight = Math.min(1, this.lastCue.weight + (char === '!' || char === '?' ? 0.25 : 0.15));
        }
        this.opening = true;
      }
    }
  }

  /** The line is complete: its last word may not have been followed by anything. */
  flush(): void {
    this.closeWord();
    if (this.lastCue) this.lastCue.last = true;
    this.lastCue = undefined;
    this.opening = true;
  }

  clear(): void {
    this.cues.length = 0;
    this.word = [];
    this.lastCue = undefined;
    this.opening = true;
  }

  /** Drops stresses that are well past. */
  prune(now: number): void {
    let n = 0;
    while (n < this.cues.length && this.cues[n].at < now - 2) n++;
    if (n > 0) this.cues.splice(0, n);
  }

  private closeWord(): void {
    const word = this.word;
    if (!word.length) return;
    this.word = [];
    const text = word.map((l) => l.char).join('');
    const lower = text.toLowerCase();
    const letters = word.filter((l) => l.char !== "'" && l.char !== '’');
    if (!letters.length) return;
    const first = word[0];
    const end = word[word.length - 1].start + word[word.length - 1].dur;
    const pace = (end - first.start) / letters.length;
    // Compared with the pace so far, before this word joins the average.
    const slow = this.pace > 0 ? pace / this.pace - 1 : 0;
    if (pace > 0.02 && pace < 0.4) this.pace += (pace - this.pace) * 0.15;

    const shouted = letters.length > 1 && text === text.toUpperCase() && text !== lower;
    const carries = shouted || (letters.length > 3 && !SMALL.has(lower)) || (letters.length === 3 && !SMALL.has(lower) && slow > 0.15);
    if (!carries) return;

    let weight = 0.42 + 0.3 * Math.max(-0.5, Math.min(1, slow / 0.5));
    if (letters.length >= 7) weight += 0.08;
    if (this.opening) weight += 0.12;
    if (shouted) weight += 0.3;
    this.opening = false;

    // The stressed vowel is the one the voice dwells on. Where no vowel stands out, the first.
    let at = first.start + first.dur / 2;
    let longest = 0;
    for (let i = 0; i < word.length; i++) {
      if (!VOWELS.includes(word[i].char.toLowerCase())) continue;
      let dur = word[i].dur;
      const from = word[i].start;
      while (i + 1 < word.length && VOWELS.includes(word[i + 1].char.toLowerCase())) dur += word[++i].dur;
      // A final vowel is often drawn out by the pause after it, not by stress.
      const counted = i === word.length - 1 ? dur * 0.7 : dur;
      if (counted > longest * 1.15) {
        longest = counted;
        at = from + Math.min(dur, 0.12) / 2;
      }
    }
    const cue: Cue = { at, weight: Math.max(0, Math.min(1, weight)), last: false };
    this.cues.push(cue);
    this.lastCue = cue;
  }
}
