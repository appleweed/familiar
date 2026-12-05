// Figures to words, for Spanish, French and Italian: the pronunciation rules read letters only.
export type NumberLang = 'es' | 'fr' | 'it';

interface Words {
  /** 0 to 19, or further where the language has single words. */
  small: string[];
  tens: string[];
  minus: string;
  point: string;
  percent: string;
  euro: [string, string];
  dollar: [string, string];
  and: string;
  /** Says a clock time: "10:30". */
  time(h: string, m: string): string;
}

const ES: Words = {
  small: `cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciséis diecisiete dieciocho diecinueve
veinte veintiuno veintidós veintitrés veinticuatro veinticinco veintiséis veintisiete veintiocho veintinueve`.split(/\s+/),
  tens: ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'],
  minus: 'menos',
  point: 'coma',
  percent: 'por ciento',
  euro: ['euro', 'euros'],
  dollar: ['dólar', 'dólares'],
  and: 'y',
  time: (h, m) => `${h} y ${m}`,
};

const IT: Words = {
  small: 'zero uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove'.split(' '),
  tens: ['', '', 'venti', 'trenta', 'quaranta', 'cinquanta', 'sessanta', 'settanta', 'ottanta', 'novanta'],
  minus: 'meno',
  point: 'virgola',
  percent: 'per cento',
  euro: ['euro', 'euro'],
  dollar: ['dollaro', 'dollari'],
  and: 'e',
  time: (h, m) => `${h} e ${m}`,
};

const FR: Words = {
  small: 'zéro un deux trois quatre cinq six sept huit neuf dix onze douze treize quatorze quinze seize dix-sept dix-huit dix-neuf'.split(' '),
  tens: ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante', 'quatre-vingt', 'quatre-vingt'],
  minus: 'moins',
  point: 'virgule',
  percent: 'pour cent',
  euro: ['euro', 'euros'],
  dollar: ['dollar', 'dollars'],
  and: 'et',
  time: (h, m) => `${h} heures ${m}`,
};

const WORDS: Record<NumberLang, Words> = { es: ES, it: IT, fr: FR };

const ES_HUNDREDS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

function below100(n: number, lang: NumberLang): string {
  const w = WORDS[lang];
  if (n < w.small.length) return w.small[n];
  const t = Math.floor(n / 10);
  const u = n % 10;
  if (lang === 'es') return u ? `${w.tens[t]} y ${w.small[u]}` : w.tens[t];
  if (lang === 'it') {
    if (!u) return w.tens[t];
    // "ventuno", "ventotto": the tens lose their vowel; "ventitré" carries its accent.
    const stem = u === 1 || u === 8 ? w.tens[t].slice(0, -1) : w.tens[t];
    return stem + (u === 3 ? 'tré' : w.small[u]);
  }
  // French counts seventy and ninety on from sixty and eighty.
  const base = t === 7 || t === 9 ? 10 : 0;
  const rest = u + base;
  if (!rest) return w.tens[t];
  if (t === 2 && u > 1) return `vingt-${w.small[u]}`; // the t is sounded here
  if ((rest === 1 || rest === 11) && t !== 8 && t !== 9) return `${w.tens[t]} et ${w.small[rest]}`;
  return `${w.tens[t]} ${w.small[rest]}`;
}

function below1000(n: number, lang: NumberLang): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const tail = rest ? below100(rest, lang) : '';
  if (!h) return tail;
  let head: string;
  if (lang === 'es') head = h === 1 && !rest ? 'cien' : ES_HUNDREDS[h];
  else if (lang === 'it') head = h === 1 ? 'cento' : `${IT.small[h]}cento`;
  else head = h === 1 ? 'cent' : `${FR.small[h]} cent`;
  return tail ? `${head} ${tail}` : head;
}

/** A whole number in words. Beyond the billions it is read digit by digit. */
export function cardinal(n: number, lang: NumberLang): string {
  if (!Number.isFinite(n) || n < 0 || n >= 1e12 || !Number.isInteger(n)) return digits(String(Math.trunc(Math.abs(n))), lang);
  if (n < 1000) return n === 0 ? WORDS[lang].small[0] : below1000(n, lang);
  const parts: string[] = [];
  const billions = Math.floor(n / 1e9);
  const millions = Math.floor(n / 1e6) % 1000;
  const thousands = Math.floor(n / 1000) % 1000;
  const units = n % 1000;
  const big = (count: number, one: string, many: string) => {
    if (!count) return;
    parts.push(count === 1 ? one : `${below1000(count, lang)} ${many}`);
  };
  if (lang === 'es') {
    big(billions, 'mil millones', 'mil millones');
    big(millions, 'un millón', 'millones');
    if (thousands) parts.push(thousands === 1 ? 'mil' : `${below1000(thousands, lang)} mil`);
  } else if (lang === 'it') {
    big(billions, 'un miliardo', 'miliardi');
    big(millions, 'un milione', 'milioni');
    if (thousands) parts.push(thousands === 1 ? 'mille' : `${below1000(thousands, lang)} mila`);
  } else {
    big(billions, 'un milliard', 'milliards');
    big(millions, 'un million', 'millions');
    if (thousands) parts.push(thousands === 1 ? 'mille' : `${below1000(thousands, lang)} mille`);
  }
  if (units) parts.push(below1000(units, lang));
  return parts.join(' ');
}

function digits(s: string, lang: NumberLang): string {
  return [...s].map((d) => WORDS[lang].small[Number(d)]).join(' ');
}

/** "3,14" or "1.250,5": the whole part, and the part after the decimal mark if there is one. */
function split(raw: string): { whole: number; frac: string } {
  let s = raw.replace(/[\s  ]/g, '');
  let frac = '';
  // A dot or comma followed by exactly three digits groups thousands; any other is the decimal mark.
  const m = /^(.*)[.,](\d+)$/.exec(s);
  if (m && m[2].length !== 3) {
    s = m[1];
    frac = m[2];
  }
  return { whole: Number(s.replace(/[.,]/g, '')), frac };
}

function spoken(raw: string, lang: NumberLang): string {
  const w = WORDS[lang];
  const { whole, frac } = split(raw);
  let out = cardinal(whole, lang);
  if (frac) out += ` ${w.point} ${frac.length <= 2 && frac[0] !== '0' ? cardinal(Number(frac), lang) : digits(frac, lang)}`;
  return out;
}

const NUM = String.raw`\d+(?:[.,   ]\d{3}(?!\d))*(?:[.,]\d+)?`;

/** Writes out the figures, money, percentages and clock times in a line of text. */
export function spellNumbers(text: string, lang: NumberLang): string {
  const w = WORDS[lang];
  const money = (amount: string, unit: [string, string]) => `${spoken(amount, lang)} ${split(amount).whole === 1 && !split(amount).frac ? unit[0] : unit[1]}`;
  return text
    .replace(/\b(\d{1,2})[:h](\d{2})\b/g, (_, h: string, m: string) => (m === '00' ? cardinal(Number(h), lang) + (lang === 'fr' ? ' heures' : '') : w.time(cardinal(Number(h), lang), cardinal(Number(m), lang))))
    .replace(new RegExp(`([€$])\\s?(${NUM})`, 'g'), (_, sign: string, amount: string) => money(amount, sign === '€' ? w.euro : w.dollar))
    .replace(new RegExp(`(${NUM})\\s?([€$])`, 'g'), (_, amount: string, sign: string) => money(amount, sign === '€' ? w.euro : w.dollar))
    .replace(new RegExp(`(${NUM})\\s?%`, 'g'), (_, amount: string) => `${spoken(amount, lang)} ${w.percent}`)
    .replace(new RegExp(`(?<![\\w])-(${NUM})`, 'g'), (_, amount: string) => `${w.minus} ${spoken(amount, lang)}`)
    .replace(new RegExp(NUM, 'g'), (amount) => ` ${spoken(amount, lang)} `)
    .replace(/&/g, ` ${w.and} `)
    .replace(/[€]/g, ` ${w.euro[1]} `)
    .replace(/[$]/g, ` ${w.dollar[1]} `)
    .replace(/%/g, ` ${w.percent} `);
}
