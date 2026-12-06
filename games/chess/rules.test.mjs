// Checks the referee against known move counts and a few named cases.
//   node games/chess/rules.test.mjs
import assert from 'node:assert/strict';
import { find, fromFen, moves, outcome, play, positionKey, san, START, toFen, uci } from './rules.js';

/** How many ways the game can go in `depth` moves: a standard check on a move generator. */
function count(p, depth) {
  if (depth === 0) return 1;
  let n = 0;
  for (const m of moves(p)) n += count(play(p, m), depth - 1);
  return n;
}

const KNOWN = [
  [START, [20, 400, 8902, 197281]],
  ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', [48, 2039, 97862]],
  ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', [14, 191, 2812, 43238]],
  ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', [6, 264, 9467]],
  ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', [44, 1486, 62379]],
];
for (const [fen, counts] of KNOWN) {
  assert.equal(toFen(fromFen(fen)), fen);
  counts.forEach((want, i) => assert.equal(count(fromFen(fen), i + 1), want, `${fen} at depth ${i + 1}`));
}

/** Plays a line given in standard notation and returns the position and what each move was written as. */
function line(text, fen = START) {
  let p = fromFen(fen);
  const seen = [positionKey(p)];
  const written = [];
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const m = find(p, word);
    assert.ok(m, `${word} should be legal`);
    written.push(san(p, m));
    p = play(p, m);
    seen.push(positionKey(p));
  }
  return { p, seen, written };
}

// Mate, and how it is written.
let game = line('f3 e5 g4 Qh4');
assert.equal(game.written.at(-1), 'Qh4#');
assert.deepEqual(outcome(game.p, game.seen), { result: 'checkmate', winner: 'b' });

// Castling, en passant and promotion, written and read both ways.
game = line('e4 e5 Nf3 Nc6 Bc4 Bc5 0-0 Nf6 d4 exd4 e5 d5 exd6');
assert.deepEqual(game.written.slice(-7), ['O-O', 'Nf6', 'd4', 'exd4', 'e5', 'd5', 'exd6']);
assert.equal(uci(find(fromFen('8/P6k/8/8/8/8/8/K7 w - - 0 1'), 'a8=N')), 'a7a8n');
assert.equal(find(fromFen('8/P6k/8/8/8/8/8/K7 w - - 0 1'), 'a8'), undefined, 'a promotion must name its piece');
assert.equal(uci(find(fromFen(START), 'g1-f3')), 'g1f3');
assert.equal(find(fromFen(START), 'Nf6'), undefined);

// Two knights that can reach the same square are told apart.
const knights = fromFen('4k3/8/8/8/8/8/8/1N2KN2 w - - 0 1');
assert.equal(san(knights, find(knights, 'Nbd2')), 'Nbd2');
assert.equal(find(knights, 'Nd2'), undefined, 'ambiguous');

// Draws.
assert.equal(outcome(fromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).result, 'stalemate');
assert.match(outcome(fromFen('8/8/4k3/8/8/3KB3/8/8 w - - 0 1')).result, /enough pieces/);
game = line('Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8');
assert.match(outcome(game.p, game.seen).result, /threefold/);
assert.match(outcome(fromFen('4k3/8/8/8/8/8/4P3/4K3 w - - 100 80')).result, /fifty/);

console.log('The referee agrees with every known count and case.');
