// The tutor's page: shows the course and each step of a lesson, keeps the learner's progress,
// and tells the agent what to do next. The agent is the teacher's voice and ears; this page
// is the lesson plan and the record. What is taught is in course.js; how a lesson is put
// together and when a phrase comes back is in tutor.js.
import { connect } from '../familiar-app.js';
import { COURSE } from './course.js';
import { dayName, due, grade, hint, lessons, markDay, newProgress, nextDue, nextLesson, planLesson, planReview, readProgress, streak } from './tutor.js';

const ALL = lessons(COURSE);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

let progress = newProgress();
/**
 * The lesson or review in progress, or null on the course screen:
 * { lesson?, steps, at, hinted, revealed, right, missed: [phrases], again: ids already brought back, graded: ids already marked }
 */
let session = null;

const step = () => session?.steps[session.at];
const keep = () => familiar.save(progress);

// ---------------------------------------------------------------------------
// Moving through a lesson. Every change goes through here, whether the agent asked for it
// or the learner clicked.

function begin(number) {
  session = { lesson: ALL[number], steps: planLesson(COURSE, progress, number, dayName()), at: 0, hinted: false, revealed: false, right: 0, missed: [], again: new Set(), graded: new Set() };
  draw();
}

function beginReview() {
  const steps = planReview(COURSE, progress, dayName());
  if (!steps.length) {
    const next = nextDue(progress);
    throw new Error(next ? `Nothing is due for review until ${next}. Send "start" for a lesson instead.` : 'Nothing has been learned yet, so there is nothing to review. Send "start" for the first lesson.');
  }
  session = { steps, at: 0, hinted: false, revealed: false, right: 0, missed: [], again: new Set(), graded: new Set() };
  draw();
}

function advance() {
  session.at++;
  session.hinted = false;
  session.revealed = false;
  if (step().type === 'done') {
    // Reaching the end is what counts as finishing.
    if (session.lesson && !progress.done.includes(session.lesson.number)) progress.done.push(session.lesson.number);
    markDay(progress, dayName());
    keep();
  }
  draw();
}

/** The learner got the phrase, or did not. Only a first, unprompted answer moves a phrase up. */
function answer(right) {
  const { item } = step();
  const clean = right && !session.hinted;
  // A phrase is marked once a session, by the first answer; a later miss still counts against it.
  if (!session.graded.has(item.id)) {
    session.graded.add(item.id);
    grade(progress, item.id, clean, dayName());
    if (clean) session.right++;
  } else if (!clean) grade(progress, item.id, false, dayName());
  if (!right) session.revealed = true;
  if (!clean) {
    if (!session.missed.includes(item)) session.missed.push(item);
    // A missed phrase comes back once more before the lesson ends.
    if (!session.again.has(item.id)) {
      session.again.add(item.id);
      const end = session.steps.findIndex((s, i) => i > session.at && (s.type === 'roleplay' || s.type === 'done'));
      session.steps.splice(end, 0, { type: 'recall', item, review: step().review, again: true });
    }
  }
  markDay(progress, dayName());
  keep();
  if (right) advance();
  else draw();
}

function leave() {
  session = null;
  draw();
}

/** The highest lesson number (from 1) that may be started: everything done, and the one after. */
const unlocked = () => nextLesson(COURSE, progress).number + 1;

/**
 * Carries out what the agent sent, and answers with what happened and what to do next.
 * Throws, with the reason and what would be accepted, for anything that does not fit.
 */
function act(text) {
  const said = text.trim().toLowerCase().replace(/[."']/g, '');
  if (!session) {
    const pick = /^(?:start|lesson)\s+(\d+)$/.exec(said);
    if (pick) {
      const n = Number(pick[1]);
      if (n < 1 || n > unlocked()) throw new Error(`Lesson ${n} is not open yet. Lessons 1 to ${unlocked()} can be started.`);
      begin(n - 1);
    } else if (/^(start|lesson|begin)$/.test(said)) begin(nextLesson(COURSE, progress).number);
    else if (said === 'review') beginReview();
    else throw new Error(`"${text}" is not something the course screen takes. Send "start", "start N" (1 to ${unlocked()}) or "review".`);
    return brief();
  }
  if (/^(quit|stop|leave|home|exit)$/.test(said)) {
    leave();
    return `The lesson is closed; what was answered so far is saved.\n\n${brief()}`;
  }
  const { type } = step();
  const right = /^(right|correct|yes|good)$/.test(said);
  const wrong = /^(wrong|incorrect|no|miss|missed)$/.test(said);
  const next = /^(next|ok|done|continue)$/.test(said);
  if (type === 'recall' || type === 'listen') {
    if (session.revealed) {
      if (!next && !right) throw new Error('The answer is on screen. Have the learner say it, then send "next".');
      advance();
    } else if (right) answer(true);
    else if (wrong) answer(false);
    else if (said === 'hint' && type === 'recall') {
      session.hinted = true;
      draw();
      return `The first letters are on screen: ${hint(step().item.fr)}. Let them try again, then send "right" or "wrong".`;
    } else throw new Error(`This step takes "right", "wrong"${type === 'recall' ? ', "hint"' : ''} or "quit".`);
  } else if (type === 'done') {
    if (!next && said !== 'home') throw new Error('The lesson is finished. Send "next" to go back to the course screen.');
    leave();
  } else if (next || right) advance();
  else throw new Error('This step takes "next" (or "quit" to leave the lesson).');
  return brief();
}

// ---------------------------------------------------------------------------
// What the agent is told: where things stand, and exactly what to do about it.

const SAY = 'in a speak call of its own with language "fr" and nothing but the French in it';

function brief() {
  if (!session) return homeBrief();
  const s = step();
  const where = `${session.lesson ? `Lesson ${session.lesson.number + 1} "${session.lesson.title}"` : 'Review'}, step ${session.at + 1} of ${session.steps.length}.`;
  const item = s.item;
  const tip = item?.tip ? `\nTip for you: ${item.tip}` : '';
  if (s.type === 'intro') {
    const l = session.lesson;
    return [
      `${where} INTRODUCTION. Unit ${l.unitNumber} "${l.unit}", lesson ${l.inUnit}.`,
      `On screen: the lesson's title and goal: ${l.goal}`,
      `New phrases in this lesson: ${l.items.map((i) => `${i.fr} = ${i.en}`).join('; ')}`,
      'Do: tell the learner in one English sentence what they will be able to do. Put the note below in a panel on the left with show_panel, and say the one most useful thing in it, not all of it. Then send "next".',
      `Note (title it "${l.title}"):\n${l.note}`,
    ].join('\n');
  }
  if (s.type === 'learn') {
    return [
      `${where} NEW PHRASE.`,
      'On screen: the French and the English.',
      `French: "${item.fr}"   English: "${item.en}"${tip}`,
      `Do: say what it means, then say the French ${SAY}, and ask them to repeat it. If their try was close, send "next". If not, say it again more slowly, let them try once more, and send "next" either way.`,
    ].join('\n');
  }
  if (s.type === 'listen') {
    if (session.revealed) return `${where} LISTEN, missed. The phrase and its meaning are now on screen: "${item.fr}" = "${item.en}". Have them say it once, then send "next". It will come back later.`;
    return [
      `${where} LISTEN${s.review ? ' (review of an earlier lesson)' : ''}.`,
      'On screen: only the word "Listen". The learner cannot see the phrase.',
      `French: "${item.fr}"   Meaning: "${item.en}"`,
      `Do: say only the French, ${SAY}, then ask in English what it means. Right: send "right". Not right: say it once more; if still not, tell them and send "wrong".`,
    ].join('\n');
  }
  if (s.type === 'recall') {
    if (session.revealed) return `${where} RECALL, missed. The answer is now on screen: "${item.fr}". Say it ${SAY}, have them repeat it, then send "next". It will come back ${s.again ? 'in a later lesson' : 'before the lesson ends'}.`;
    return [
      `${where} RECALL${s.again ? ' (second try at one they missed)' : s.review ? ' (review of an earlier lesson)' : ''}.`,
      `On screen: the English only: "${item.en}"${session.hinted ? `, with the first letters: ${hint(item.fr)}` : ''}.`,
      `Answer: "${item.fr}"${tip}`,
      'Do: ask them to say it in French from memory. Right (an accent or a small slip is fine): send "right". Wrong or stuck: do not give the answer. Prompt them (the first sound, or "almost, the ending again") and let them try again; send "hint" to put the first letters on screen. Right after that: "right". Still wrong: send "wrong", which shows the answer.',
    ].join('\n');
  }
  if (s.type === 'roleplay') {
    const l = session.lesson;
    return [
      `${where} ROLE-PLAY.`,
      `On screen: the scene and what to do in it.`,
      `Scene: ${l.roleplay.scene}`,
      `The learner should: ${l.roleplay.goals.map((g, i) => `${i + 1}) ${g}`).join(' ')}`,
      `Phrases from this lesson: ${l.items.map((i) => i.fr).join('; ')}`,
      `Do: set the scene in one English sentence, then play the other person in French (each line ${SAY}; short lines, mostly phrases they know). Stay in character, and help in English only if they are stuck. When they have done the three things, or had a fair try, step out of character, name one thing they did well, and send "next".`,
    ].join('\n');
  }
  const missed = session.missed.map((i) => i.fr);
  const next = nextLesson(COURSE, progress);
  return [
    `${where} FINISHED.`,
    `On screen: the summary. Right first time: ${session.right}. ${missed.length ? `Needed help with: ${missed.join('; ')}.` : 'Nothing missed.'}`,
    `Progress is saved. Days in a row: ${streak(progress, dayName())}. ${session.lesson && progress.done.length < ALL.length ? `Next is lesson ${next.number + 1} "${next.title}".` : ''}`,
    'Do: congratulate them in a sentence (a cheer suits), name the one phrase worth another go if there is one, and close the note with hide_panel. Send "next" to go back to the course screen, then ask whether they want another lesson or to stop for today.',
  ].join('\n');
}

function homeBrief() {
  const next = nextLesson(COURSE, progress);
  const waiting = due(COURSE, progress, dayName()).length;
  const finished = progress.done.length >= ALL.length;
  return [
    `${COURSE.language} tutor, the course screen. ${COURSE.level}. ${progress.done.length} of ${ALL.length} lessons done. Days in a row: ${streak(progress, dayName())}. Phrases due for review: ${waiting}.`,
    finished ? 'Every lesson is done. Reviews keep the phrases alive.' : `Next: lesson ${next.number + 1} "${next.title}" (unit ${next.unitNumber} "${next.unit}"). Goal: ${next.goal}`,
    `Send "start" for the next lesson, "start N" to do lesson N again (1 to ${unlocked()}), or "review" to practise what is due. The learner can also press these on screen.`,
    progress.done.length
      ? `Do: welcome them back, say what is next${waiting ? ' and that a few phrases are due for review (suggest the review first if there are five or more)' : ''}, and ask what they would like.`
      : 'Do: welcome them, say in a sentence or two how a lesson goes (a few minutes, all spoken: hear a phrase, say it, recall it, then act out a short scene), and ask if they are ready to start.',
  ].join('\n');
}

const familiar = connect({ status: brief, action: act });

// ---------------------------------------------------------------------------
// What the learner sees. Drawn from the state, every time.

/** True when the learner's next words should be French: Familiar then listens for French as well. */
function wantsFrench() {
  if (!session) return false;
  const type = step().type;
  return type === 'learn' || type === 'recall' || type === 'roleplay' || (type === 'listen' && session.revealed);
}

function draw() {
  familiar.expect(wantsFrench() ? 'fr' : null);
  const view = $('view');
  if (!session) return drawHome(view);
  const s = step();
  const item = s.item;
  const bar = `<div class="bar"><i style="width:${Math.round((session.at / (session.steps.length - 1)) * 100)}%"></i></div>`;
  const head = `<div class="top"><span>${session.lesson ? `Lesson ${session.lesson.number + 1} · ${esc(session.lesson.title)}` : 'Review'}</span><button class="link" id="leave" type="button">Leave</button></div>${bar}`;
  let body;
  if (s.type === 'intro') {
    body = `<p class="tag">Unit ${session.lesson.unitNumber} · ${esc(session.lesson.unit)}</p><h1>${esc(session.lesson.title)}</h1><p class="lead">${esc(session.lesson.goal)}</p><p class="quiet">${session.lesson.items.length} new phrases, then a short scene to act out.</p>`;
  } else if (s.type === 'learn') {
    body = `<p class="tag">New phrase · listen and repeat</p><p class="fr">${esc(item.fr)}</p><p class="en">${esc(item.en)}</p>`;
  } else if (s.type === 'listen') {
    body = session.revealed
      ? `<p class="tag">Listen</p><p class="fr">${esc(item.fr)}</p><p class="en">${esc(item.en)}</p>`
      : `<p class="tag">Listen</p><p class="ear" aria-hidden="true">${EAR}</p><p class="lead">What does it mean?</p>`;
  } else if (s.type === 'recall') {
    const shown = session.revealed ? esc(item.fr) : session.hinted ? esc(hint(item.fr)) : '?';
    body = `<p class="tag">${s.review ? 'Do you remember?' : 'Say it in French'}</p><p class="en big">${esc(item.en)}</p><p class="fr ${session.revealed ? '' : 'hidden'}">${shown}</p>${session.revealed ? '' : '<button class="act" id="show" type="button">Show answer</button>'}`;
  } else if (s.type === 'roleplay') {
    const r = session.lesson.roleplay;
    body = `<p class="tag">Act it out</p><p class="lead">${esc(r.scene)}</p><ol class="goals">${r.goals.map((g) => `<li>${esc(g)}</li>`).join('')}</ol><p class="quiet">Answer in French. Your familiar plays the other person.</p>`;
  } else {
    body = `<p class="tag">${session.lesson ? 'Lesson complete' : 'Review complete'}</p><h1>Bravo !</h1><p class="lead">${session.right} right first time${session.missed.length ? `, ${session.missed.length} to practise` : ''}.</p>${session.missed.length ? `<ul class="missed">${session.missed.map((i) => `<li><b>${esc(i.fr)}</b> ${esc(i.en)}</li>`).join('')}</ul>` : ''}<button class="act main" id="home" type="button">Back to the course</button>`;
  }
  view.innerHTML = `${head}<div class="card">${body}</div>`;
  $('leave').addEventListener('click', () => {
    leave();
    familiar.report('The learner left the lesson and is back at the course screen. What they answered is saved.');
  });
  $('show')?.addEventListener('click', () => {
    answer(false);
    familiar.report(`The learner pressed "Show answer" for "${item.en}". The answer, "${item.fr}", is on screen and will come back later. Say it, have them repeat it, then send "next".`);
  });
  $('home')?.addEventListener('click', () => {
    leave();
    familiar.report('The learner went back to the course screen. Ask whether they want another lesson or to stop for today.');
  });
}

const EAR = '<svg viewBox="0 0 24 24" width="72" height="72" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 5.5a9 9 0 0 1 0 13"/></svg>';

function drawHome(view) {
  const next = nextLesson(COURSE, progress);
  const finished = progress.done.length >= ALL.length;
  const waiting = due(COURSE, progress, dayName()).length;
  const run = streak(progress, dayName());
  const units = COURSE.units
    .map((unit, u) => {
      const mine = ALL.filter((l) => l.unitNumber === u + 1);
      const dots = mine
        .map((l) => {
          const state = progress.done.includes(l.number) ? 'done' : l.number === next.number && !finished ? 'next' : 'locked';
          return `<li class="${state}" title="Lesson ${l.number + 1}: ${esc(l.title)}"><span>${l.number + 1}</span>${esc(l.title)}</li>`;
        })
        .join('');
      return `<section class="unit"><h2>${esc(unit.title)} <small>${esc(unit.about)}</small></h2><ol>${dots}</ol></section>`;
    })
    .join('');
  view.innerHTML =
    `<div class="top"><span>${esc(COURSE.language)} · ${esc(COURSE.level)}</span></div>` +
    `<div class="stats"><div><b>${progress.done.length}</b> of ${ALL.length} lessons</div><div><b>${run}</b> day${run === 1 ? '' : 's'} in a row</div><div><b>${waiting}</b> to review</div></div>` +
    `<div class="go"><button class="act main" id="start" type="button">${finished ? 'Repeat the last lesson' : `Start lesson ${next.number + 1}`}</button>` +
    `<button class="act" id="review" type="button" ${waiting ? '' : 'disabled'}>Review${waiting ? ` (${waiting})` : ''}</button></div>${units}`;
  $('start').addEventListener('click', () => {
    begin(next.number);
    familiar.report(`The learner pressed Start: lesson ${next.number + 1} "${next.title}" has begun. Read app_status and begin.`);
  });
  $('review').addEventListener('click', () => {
    beginReview();
    familiar.report('The learner pressed Review: a review session has begun. Read app_status and begin.');
  });
}

// What was saved last time arrives a moment after the page opens.
draw();
familiar.load().then((saved) => {
  progress = readProgress(saved);
  draw();
});
