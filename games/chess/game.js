// The chess page: draws the board, takes the person's clicks, and tells Familiar what
// the agent needs to know. The rules live in rules.js; this file never judges a move.
import { connect } from '../familiar-game.js';
import { colorOf, find, fromFen, inCheck, moves, name, outcome, play, positionKey, san, START, toFen } from './rules.js';

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' };
const SIDE = { w: 'White', b: 'Black' };
const other = (color) => (color === 'w' ? 'b' : 'w');
const $ = (id) => document.getElementById(id);

// The game. `person` is the colour the person plays; the agent has the other.
let person = 'w';
let position = fromFen(START);
/** The key of every position so far, to spot a repetition. */
let seen = [positionKey(position)];
/** Every move so far, in standard notation. */
let record = [];
/** The last move played, for the highlight. */
let last;
/** How the game ended, or undefined while it goes on. */
let result;
// The person's move in the making.
let picked = -1;

const agent = () => other(person);

function resultText() {
  if (!result) return '';
  if (result.result === 'checkmate') return `checkmate, ${SIDE[result.winner]} wins`;
  if (result.result === 'resignation') return `${SIDE[other(result.winner)]} resigned, ${SIDE[result.winner]} wins`;
  return result.result;
}

function newGame(personColor) {
  person = personColor;
  position = fromFen(START);
  seen = [positionKey(position)];
  record = [];
  last = undefined;
  result = undefined;
  picked = -1;
  draw();
}

/** Plays a move the referee has already found legal, and returns how it is written. */
function apply(move) {
  const written = san(position, move);
  position = play(position, move);
  seen.push(positionKey(position));
  record.push(written);
  last = move;
  result = outcome(position, seen);
  picked = -1;
  draw();
  return written;
}

/** '1. e4 e5 2. Nf3' */
const moveText = () => record.map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ');

// ---------------------------------------------------------------------------
// What the agent is told.

function diagram() {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = `${r + 1} `;
    for (let f = 0; f < 8; f++) row += ` ${position.board[f + 8 * r] || '.'}`;
    rows.push(row);
  }
  return `${rows.join('\n')}\n   a b c d e f g h`;
}

function status() {
  const lines = [`Chess. You play ${SIDE[agent()]}; the person plays ${SIDE[person]}.`];
  if (result) lines.push(`The game is over: ${resultText()}. Send "new game" as a move to play again.`);
  else {
    const whose = position.turn === agent() ? 'it is your turn' : "it is the person's turn";
    lines.push(`Move ${position.full}, ${SIDE[position.turn]} to move: ${whose}.${inCheck(position) ? ` ${SIDE[position.turn]} is in check.` : ''}`);
  }
  if (record.length) lines.push(`Last move: ${SIDE[other(position.turn)]} played ${record.at(-1)}.`);
  lines.push('Board (capitals are White, small letters Black, a dot is an empty square):', diagram(), `FEN: ${toFen(position)}`);
  lines.push(`Moves so far: ${moveText() || 'none'}`);
  if (!result) lines.push(`${position.turn === agent() ? 'Your legal moves' : "The person's legal moves"}: ${legalText()}`);
  return lines.join('\n');
}

function legalText() {
  const legal = moves(position);
  return legal.map((m) => san(position, m, legal)).join(', ');
}

/**
 * A move that came through the agent: its own, or one the person asked for aloud
 * ("pawn to e4", "I resign") instead of clicking.
 */
function toldMove(text, by) {
  const said = text.trim();
  const mine = by !== 'person';
  const side = mine ? agent() : person;
  if (/^new(\s+game)?$/i.test(said)) {
    if (!result) throw new Error('A game is in progress. It has to be finished or resigned before another starts.');
    newGame(person);
    return `A new game has started. You play ${SIDE[agent()]}. ${agent() === 'w' ? 'Make the first move.' : 'The person moves first.'}`;
  }
  if (result) throw new Error(`The game is over: ${resultText()}. Send "new game" to play again.`);
  if (/^(resign(s|ed)?|quit)$/i.test(said)) {
    result = { result: 'resignation', winner: other(side) };
    draw();
    return mine ? 'You resigned. The person wins.' : 'The person resigned. You win.';
  }
  if (position.turn !== side) {
    throw new Error(mine ? "It is the person's turn, not yours. Wait for their move." : 'It is your turn, not the person\'s. Make your own move first.');
  }
  const move = find(position, said);
  if (!move) {
    throw new Error(`"${said}" is not a legal move here (or could mean two moves). ${mine ? 'Your legal moves' : "The person's legal moves"}: ${legalText()}`);
  }
  const written = apply(move);
  const who = mine ? 'You played' : 'Played for the person:';
  if (result) return `${who} ${written}. The game is over: ${resultText()}.`;
  const check = inCheck(position) ? (mine ? ' The person is in check.' : ' You are in check.') : '';
  return `${who} ${written}.${check} It is ${mine ? "the person's" : 'your'} turn.`;
}

const familiar = connect({ status, move: toldMove });

// ---------------------------------------------------------------------------
// The person's side: click a piece, then where it goes.

function personMove(move) {
  const written = apply(move);
  familiar.report(
    result
      ? `The person played ${written}. The game is over: ${resultText()}.`
      : `The person played ${written}.${inCheck(position) ? ' You are in check.' : ''} It is your turn.`,
  );
}

function click(sq) {
  if (result || position.turn !== person) return;
  const choices = picked >= 0 ? moves(position).filter((m) => m.from === picked && m.to === sq) : [];
  if (choices.length === 1) personMove(choices[0]);
  else if (choices.length > 1) askPromotion(choices);
  else {
    picked = colorOf(position.board[sq]) === person && sq !== picked ? sq : -1;
    draw();
  }
}

/** A pawn reaching the last rank: the person picks what it becomes. */
function askPromotion(choices) {
  const box = $('promote');
  box.replaceChildren(
    ...choices.map((move) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `act sq ${person}`;
      button.textContent = GLYPH[move.promotion];
      button.setAttribute('aria-label', { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[move.promotion]);
      button.addEventListener('click', () => {
        box.hidden = true;
        personMove(move);
      });
      return button;
    }),
  );
  box.hidden = false;
  box.querySelector('button').focus();
}

$('new-white').addEventListener('click', () => {
  newGame('w');
  familiar.note('The person started a new game. They play White and move first; you play Black.');
});
$('new-black').addEventListener('click', () => {
  newGame('b');
  familiar.report('The person started a new game and took Black. You play White: make the first move.');
});
$('resign').addEventListener('click', () => {
  if (result) return;
  result = { result: 'resignation', winner: agent() };
  draw();
  familiar.report('The person resigned. You win.');
});

// ---------------------------------------------------------------------------
// Drawing. Everything on screen is made from the position, every time.

const PIECE_NAME = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

function draw() {
  const board = $('board');
  const promote = $('promote');
  promote.hidden = true;
  const targets = picked >= 0 ? new Set(moves(position).filter((m) => m.from === picked).map((m) => m.to)) : new Set();
  const checked = !result || result.result === 'checkmate' ? (inCheck(position) ? position.board.indexOf(position.turn === 'w' ? 'K' : 'k') : -1) : -1;
  const myTurn = !result && position.turn === person;
  const squares = [];
  // The person's own side is at the bottom.
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const file = person === 'w' ? col : 7 - col;
      const rank = person === 'w' ? 7 - row : row;
      const sq = file + 8 * rank;
      const piece = position.board[sq];
      const el = document.createElement('button');
      el.type = 'button';
      el.className = `sq ${(file + rank) % 2 ? 'light' : 'dark'}`;
      if (piece) {
        el.classList.add(colorOf(piece));
        el.textContent = GLYPH[piece.toLowerCase()];
        if (myTurn && colorOf(piece) === person) el.classList.add('mine');
      }
      if (last && (sq === last.from || sq === last.to)) el.classList.add('last');
      if (sq === picked) el.classList.add('picked');
      if (targets.has(sq)) el.classList.add('target');
      if (sq === checked) el.classList.add('check');
      el.setAttribute('aria-label', `${name(sq)}${piece ? `, ${SIDE[colorOf(piece)]} ${PIECE_NAME[piece.toLowerCase()]}` : ''}`);
      el.addEventListener('click', () => click(sq));
      if (row === 7) el.insertAdjacentHTML('beforeend', `<span class="coord file">${name(sq)[0]}</span>`);
      if (col === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${name(sq)[1]}</span>`);
      squares.push(el);
    }
  }
  board.replaceChildren(...squares, promote);

  const seat = (color) => `<b>${color === person ? 'You' : 'Your familiar'}</b> <span class="${!result && position.turn === color ? 'turn' : ''}">${SIDE[color]}${!result && position.turn === color ? ' to move' : ''}</span>`;
  $('top').innerHTML = seat(agent());
  $('bottom').innerHTML = seat(person);
  $('status').textContent = result
    ? `Game over: ${resultText()}.`
    : `${myTurn ? 'Your move' : 'Your familiar is thinking'}${inCheck(position) ? ' (check)' : ''}`;
  const movesEl = $('moves');
  movesEl.textContent = moveText();
  movesEl.scrollTop = movesEl.scrollHeight;
  $('resign').disabled = Boolean(result);
}

draw();
