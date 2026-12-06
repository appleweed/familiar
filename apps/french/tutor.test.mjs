// Checks the course for mistakes and the lesson and review logic for the cases that matter.
//   node apps/french/tutor.test.mjs
import assert from 'node:assert/strict';
import { COURSE } from './course.js';
import { dayNumber, due, grade, hint, INTERVALS, lessons, markDay, newProgress, nextLesson, phrases, planLesson, planReview, readProgress, streak } from './tutor.js';

const all = lessons(COURSE);

// The course: every phrase has an id of its own and both languages, and every lesson is whole.
const ids = all.flatMap((l) => l.items.map((i) => i.id));
assert.equal(new Set(ids).size, ids.length, 'a phrase id is used twice');
for (const lesson of all) {
  assert.ok(lesson.title && lesson.goal && lesson.note, `lesson ${lesson.number + 1} is missing its title, goal or note`);
  assert.ok(lesson.items.length >= 4 && lesson.items.length <= 7, `lesson ${lesson.number + 1} should teach four to seven phrases`);
  assert.ok(lesson.roleplay.scene && lesson.roleplay.goals.length === 3, `lesson ${lesson.number + 1} needs a scene with three goals`);
  for (const item of lesson.items) assert.ok(/^[a-z0-9-]+$/.test(item.id) && item.fr && item.en, `bad phrase in lesson ${lesson.number + 1}`);
}
assert.equal(phrases(COURSE).size, ids.length);

// A first lesson: introduction, every phrase met, every phrase recalled, a scene, the end.
const p = newProgress();
let steps = planLesson(COURSE, p, 0, '2026-12-06');
assert.equal(steps[0].type, 'intro');
assert.deepEqual(steps.slice(-2).map((s) => s.type), ['roleplay', 'done']);
for (const item of all[0].items) {
  assert.ok(steps.some((s) => s.type === 'learn' && s.item === item));
  assert.ok(steps.some((s) => s.type === 'recall' && s.item === item));
}
assert.ok(!steps.some((s) => s.review), 'nothing to review on the first day');
// Every phrase is met before it is asked for.
for (const [i, s] of steps.entries()) if (s.type !== 'learn' && s.item) assert.ok(steps.findIndex((x) => x.type === 'learn' && x.item === s.item) < i);

// Right answers move a phrase up and further off; a miss brings it straight back.
grade(p, 'bonjour', true, '2026-12-06');
assert.deepEqual(p.items.bonjour, { box: 1, due: dayNumber('2026-12-06') + INTERVALS[1] });
grade(p, 'bonjour', true, '2026-12-07');
assert.deepEqual(p.items.bonjour, { box: 2, due: dayNumber('2026-12-07') + INTERVALS[2] });
grade(p, 'bonjour', false, '2026-12-10');
assert.deepEqual(p.items.bonjour, { box: 1, due: dayNumber('2026-12-10') });
for (let i = 0; i < 9; i++) grade(p, 'merci', true, '2026-12-06');
assert.equal(p.items.merci.box, 5, 'the last box is the fifth');

// What is due comes back, in a later lesson and in a review, and not before its day.
assert.deepEqual(due(COURSE, p, '2026-12-09').map((i) => i.id), []);
assert.deepEqual(due(COURSE, p, '2026-12-10').map((i) => i.id), ['bonjour']);
steps = planLesson(COURSE, p, 2, '2026-12-10');
assert.ok(steps.some((s) => s.review && s.item.id === 'bonjour'));
assert.deepEqual(planReview(COURSE, p, '2026-12-09'), []);
assert.deepEqual(planReview(COURSE, p, '2026-12-10').map((s) => s.type), ['recall', 'done']);

// Lessons open in order.
assert.equal(nextLesson(COURSE, p).number, 0);
p.done.push(0, 1);
assert.equal(nextLesson(COURSE, p).number, 2);

// Days in a row, counted from today or, before today's practice, from yesterday.
for (const day of ['2026-12-04', '2026-12-05', '2026-12-06']) markDay(p, day);
assert.equal(streak(p, '2026-12-06'), 3);
assert.equal(streak(p, '2026-12-07'), 3);
assert.equal(streak(p, '2026-12-08'), 0);

// A damaged or foreign save file gives a clean start, not a crash.
assert.deepEqual(readProgress(null), newProgress());
assert.deepEqual(readProgress({ done: ['x', 2], items: { a: { box: 9, due: 3 }, b: 'no' }, days: ['yesterday'] }), { version: 1, done: [2], items: { a: { box: 5, due: 3 } }, days: [] });

// A hint gives the shape of the phrase without the phrase.
assert.equal(hint('Bonsoir'), 'B····');
assert.equal(hint("S'il vous plaît"), "S'i· v··· p····");

console.log(`The course (${all.length} lessons, ${ids.length} phrases) and the tutor's logic check out.`);
