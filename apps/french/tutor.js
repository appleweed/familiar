// How a lesson runs and when a phrase comes back: no page and no Familiar in here, so it
// can be checked with `node apps/french/tutor.test.mjs`.
//
// Progress, which is what gets saved:
//   { version, done: [lesson numbers finished], items: { id: { box, due } }, days: ['2026-12-06', …] }
// A phrase sits in a box from 1 to 5. Each right answer moves it up a box and puts its next
// review further off; a miss sends it back to box 1, due again today.

/** Days until a phrase is due again, by the box it has just reached. */
export const INTERVALS = [0, 1, 3, 7, 16, 35];
/** How many old phrases are mixed into a lesson, and how many make a review session. */
const REVIEW_IN_LESSON = 3;
const REVIEW_SESSION = 10;

export const newProgress = () => ({ version: 1, done: [], items: {}, days: [] });

/** Makes sense of whatever was saved, so an old or damaged file never breaks the app. */
export function readProgress(saved) {
  const p = newProgress();
  if (!saved || typeof saved !== 'object') return p;
  if (Array.isArray(saved.done)) p.done = saved.done.filter((n) => Number.isInteger(n) && n >= 0);
  if (Array.isArray(saved.days)) p.days = saved.days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-400);
  if (saved.items && typeof saved.items === 'object') {
    for (const [id, state] of Object.entries(saved.items)) {
      if (state && Number.isInteger(state.box) && Number.isInteger(state.due)) p.items[id] = { box: Math.min(5, Math.max(1, state.box)), due: state.due };
    }
  }
  return p;
}

/** '2026-12-06' for a date, in the learner's own time zone. */
export const dayName = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** A day as a whole number, so days can be added and compared. */
export function dayNumber(day) {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Every lesson in order, each with its number (from 0), its unit and where it sits in it. */
export function lessons(course) {
  const out = [];
  course.units.forEach((unit, u) =>
    unit.lessons.forEach((lesson, l) => out.push({ ...lesson, number: out.length, unit: unit.title, unitNumber: u + 1, inUnit: l + 1 })),
  );
  return out;
}

/** Every phrase of the course by id. */
export function phrases(course) {
  const out = new Map();
  for (const lesson of lessons(course)) for (const item of lesson.items) out.set(item.id, item);
  return out;
}

/** The first lesson not yet finished, or the last one when all are. */
export function nextLesson(course, progress) {
  const all = lessons(course);
  return all.find((l) => !progress.done.includes(l.number)) ?? all[all.length - 1];
}

/** Records an answer: up a box when right, back to the first when not. */
export function grade(progress, id, right, day) {
  const today = dayNumber(day);
  const was = progress.items[id]?.box ?? 0;
  const box = right ? Math.min(5, was + 1) : 1;
  progress.items[id] = { box, due: today + (right ? INTERVALS[box] : 0) };
}

/** Notes that the learner practised today. */
export function markDay(progress, day) {
  if (!progress.days.includes(day)) progress.days.push(day);
}

/** How many days in a row the learner has practised, counting today or yesterday as the latest. */
export function streak(progress, day) {
  const days = new Set(progress.days.map(dayNumber));
  let at = dayNumber(day);
  if (!days.has(at)) at -= 1;
  let run = 0;
  while (days.has(at)) {
    run++;
    at--;
  }
  return run;
}

/** The phrases due for review, the longest overdue first. */
export function due(course, progress, day) {
  const today = dayNumber(day);
  const known = phrases(course);
  return Object.entries(progress.items)
    .filter(([id, state]) => known.has(id) && state.due <= today)
    .sort((a, b) => a[1].due - b[1].due || a[1].box - b[1].box)
    .map(([id]) => known.get(id));
}

/** The day the next phrase falls due, or null when nothing has been learned yet. */
export function nextDue(progress) {
  const days = Object.values(progress.items).map((s) => s.due);
  if (!days.length) return null;
  const date = new Date(Math.min(...days) * 86_400_000);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

/**
 * The steps of a lesson, in order:
 *   intro     what the lesson is for, and its note
 *   learn     a new phrase: hear it, see it, say it
 *   listen    hear a phrase and say what it means
 *   recall    see the English and say the French from memory
 *   roleplay  a scene that uses the lesson's phrases
 *   done      the summary
 * New phrases are all met first, then practised from memory in a different order with a few
 * older ones mixed in, because recalling and mixing is what makes them stay.
 */
export function planLesson(course, progress, number, day) {
  const lesson = lessons(course)[number];
  const fresh = lesson.items;
  const old = due(course, progress, day)
    .filter((item) => !fresh.includes(item))
    .slice(0, REVIEW_IN_LESSON);
  const steps = [{ type: 'intro' }];
  for (const item of fresh) steps.push({ type: 'learn', item });
  // Understanding first, on the two phrases met longest ago in this lesson.
  for (const item of fresh.slice(0, 2)) steps.push({ type: 'listen', item });
  // Then producing: every new phrase, starting from the middle, with an old one after every second.
  const turned = [...fresh.slice(2), ...fresh.slice(0, 2)];
  turned.forEach((item, i) => {
    steps.push({ type: 'recall', item });
    if (i % 2 === 1 && old.length) steps.push({ type: 'recall', item: old.shift(), review: true });
  });
  for (const item of old) steps.push({ type: 'recall', item, review: true });
  steps.push({ type: 'roleplay' }, { type: 'done' });
  return steps;
}

/** A session of nothing but phrases that are due. Empty when none are. */
export function planReview(course, progress, day) {
  const items = due(course, progress, day).slice(0, REVIEW_SESSION);
  if (!items.length) return [];
  return [...items.map((item, i) => ({ type: i % 3 === 2 ? 'listen' : 'recall', item, review: true })), { type: 'done' }];
}

/** The first letters of each word, the rest left blank: a nudge, not the answer. */
export function hint(phrase) {
  return phrase
    .split(' ')
    .map((word) => {
      if (/^[…?!,.]+$/.test(word)) return word;
      // Past an apostrophe, so "s'il" shows as "s'i" and not just "s".
      const shown = word.includes("'") ? word.indexOf("'") + 2 : 1;
      return word.slice(0, shown) + '·'.repeat(Math.max(1, Math.min(4, word.length - shown)));
    })
    .join(' ');
}
