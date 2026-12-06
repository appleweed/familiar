// The referee: the rules of chess and nothing else. No page, no Familiar.
// Check it with `node games/chess/rules.test.mjs`.
//
// A position is { board, turn, castling, ep, half, full }:
//   board     64 squares, a1 first then b1 ... h8; '' for empty, FEN letters for pieces
//   turn      'w' or 'b'
//   castling  the FEN letters still allowed, e.g. 'KQkq'
//   ep        the square a pawn may be taken on in passing, or -1
//   half      moves since a pawn move or capture; full: the move number

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const FILES = 'abcdefgh';
/** 'e4' for a square number. */
export const name = (i) => FILES[i & 7] + ((i >> 3) + 1);
/** The square number for 'e4'. */
export const square = (s) => FILES.indexOf(s[0]) + 8 * (Number(s[1]) - 1);
export const colorOf = (piece) => (piece ? (piece === piece.toUpperCase() ? 'w' : 'b') : '');
const other = (color) => (color === 'w' ? 'b' : 'w');

export function fromFen(fen) {
  const [rows, turn = 'w', castling = '-', ep = '-', half = '0', full = '1'] = fen.trim().split(/\s+/);
  const board = new Array(64).fill('');
  rows.split('/').forEach((row, r) => {
    let file = 0;
    for (const c of row) {
      if (/\d/.test(c)) file += Number(c);
      else board[file++ + 8 * (7 - r)] = c;
    }
  });
  return { board, turn, castling: castling === '-' ? '' : castling, ep: ep === '-' ? -1 : square(ep), half: Number(half), full: Number(full) };
}

export function toFen(p) {
  const rows = [];
  for (let r = 7; r >= 0; r--) {
    let row = '';
    let gap = 0;
    for (let f = 0; f < 8; f++) {
      const piece = p.board[f + 8 * r];
      if (!piece) gap++;
      else {
        row += (gap || '') + piece;
        gap = 0;
      }
    }
    rows.push(row + (gap || ''));
  }
  return `${rows.join('/')} ${p.turn} ${p.castling || '-'} ${p.ep < 0 ? '-' : name(p.ep)} ${p.half} ${p.full}`;
}

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const DIAGONAL = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const STRAIGHT = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const AROUND = [...DIAGONAL, ...STRAIGHT];

/** The square `df` files and `dr` ranks away, or -1 when that is off the board. */
function at(i, df, dr) {
  const f = (i & 7) + df;
  const r = (i >> 3) + dr;
  return f < 0 || f > 7 || r < 0 || r > 7 ? -1 : f + 8 * r;
}

/** True when a piece of colour `by` attacks the square. */
export function attacked(board, sq, by) {
  const mine = (letter) => (by === 'w' ? letter.toUpperCase() : letter);
  // A white pawn attacks upward, so it sits one rank below the square it attacks.
  for (const df of [-1, 1]) {
    const i = at(sq, df, by === 'w' ? -1 : 1);
    if (i >= 0 && board[i] === mine('p')) return true;
  }
  for (const [df, dr] of KNIGHT) {
    const i = at(sq, df, dr);
    if (i >= 0 && board[i] === mine('n')) return true;
  }
  for (const [df, dr] of AROUND) {
    const i = at(sq, df, dr);
    if (i >= 0 && board[i] === mine('k')) return true;
  }
  for (const [dirs, slider] of [[DIAGONAL, 'b'], [STRAIGHT, 'r']]) {
    for (const [df, dr] of dirs) {
      for (let i = at(sq, df, dr); i >= 0; i = at(i, df, dr)) {
        if (!board[i]) continue;
        if (board[i] === mine(slider) || board[i] === mine('q')) return true;
        break;
      }
    }
  }
  return false;
}

const kingOf = (board, color) => board.indexOf(color === 'w' ? 'K' : 'k');

/** True when the side to move is in check. */
export const inCheck = (p) => attacked(p.board, kingOf(p.board, p.turn), other(p.turn));

/** Every move that obeys how the pieces move, including ones that would leave the king in check. */
function candidates(p) {
  const { board, turn } = p;
  const them = other(turn);
  const out = [];
  const add = (from, to, extra) => out.push({ from, to, piece: board[from], captured: board[to] || undefined, ...extra });
  for (let from = 0; from < 64; from++) {
    const piece = board[from];
    if (colorOf(piece) !== turn) continue;
    const kind = piece.toLowerCase();
    if (kind === 'p') {
      const up = turn === 'w' ? 1 : -1;
      const last = turn === 'w' ? 7 : 0;
      const push = (to, extra) => {
        if (to >> 3 === last) for (const promotion of ['q', 'r', 'b', 'n']) add(from, to, { ...extra, promotion });
        else add(from, to, extra);
      };
      const one = at(from, 0, up);
      if (one >= 0 && !board[one]) {
        push(one);
        const two = at(from, 0, 2 * up);
        if (from >> 3 === (turn === 'w' ? 1 : 6) && !board[two]) add(from, two);
      }
      for (const df of [-1, 1]) {
        const to = at(from, df, up);
        if (to < 0) continue;
        if (colorOf(board[to]) === them) push(to);
        else if (to === p.ep) add(from, to, { enPassant: true, captured: turn === 'w' ? 'p' : 'P' });
      }
    } else if (kind === 'n' || kind === 'k') {
      for (const [df, dr] of kind === 'n' ? KNIGHT : AROUND) {
        const to = at(from, df, dr);
        if (to >= 0 && colorOf(board[to]) !== turn) add(from, to);
      }
    } else {
      for (const [df, dr] of kind === 'b' ? DIAGONAL : kind === 'r' ? STRAIGHT : AROUND) {
        for (let to = at(from, df, dr); to >= 0; to = at(to, df, dr)) {
          if (colorOf(board[to]) === turn) break;
          add(from, to);
          if (board[to]) break;
        }
      }
    }
  }
  // Castling: the right is still held, the squares between are empty, and the king
  // neither starts in check nor crosses or lands on an attacked square.
  const home = turn === 'w' ? 4 : 60;
  const rook = turn === 'w' ? 'R' : 'r';
  if (board[home] === (turn === 'w' ? 'K' : 'k')) {
    const safe = (...squares) => squares.every((s) => !attacked(board, s, them));
    if (p.castling.includes(turn === 'w' ? 'K' : 'k') && board[home + 3] === rook && !board[home + 1] && !board[home + 2] && safe(home, home + 1, home + 2)) {
      add(home, home + 2, { castle: 'K' });
    }
    if (p.castling.includes(turn === 'w' ? 'Q' : 'q') && board[home - 4] === rook && !board[home - 1] && !board[home - 2] && !board[home - 3] && safe(home, home - 1, home - 2)) {
      add(home, home - 2, { castle: 'Q' });
    }
  }
  return out;
}

/** The position after a move. The position given is left as it was. */
export function play(p, m) {
  const board = p.board.slice();
  const us = p.turn;
  board[m.from] = '';
  board[m.to] = m.promotion ? (us === 'w' ? m.promotion.toUpperCase() : m.promotion) : m.piece;
  if (m.enPassant) board[m.to + (us === 'w' ? -8 : 8)] = '';
  if (m.castle === 'K') {
    board[m.to - 1] = board[m.to + 1];
    board[m.to + 1] = '';
  } else if (m.castle === 'Q') {
    board[m.to + 1] = board[m.to - 2];
    board[m.to - 2] = '';
  }
  // A king or rook that moves, or a rook that is taken, ends that castling right.
  let castling = p.castling;
  if (m.piece.toLowerCase() === 'k') castling = castling.replace(us === 'w' ? /[KQ]/g : /[kq]/g, '');
  for (const [corner, right] of [[0, 'Q'], [7, 'K'], [56, 'q'], [63, 'k']]) {
    if (m.from === corner || m.to === corner) castling = castling.replace(right, '');
  }
  const pawn = m.piece.toLowerCase() === 'p';
  return {
    board,
    turn: other(us),
    castling,
    ep: pawn && Math.abs(m.to - m.from) === 16 ? (m.from + m.to) / 2 : -1,
    half: pawn || m.captured ? 0 : p.half + 1,
    full: p.full + (us === 'b' ? 1 : 0),
  };
}

/** Every legal move for the side to move. */
export function moves(p) {
  const them = other(p.turn);
  return candidates(p).filter((m) => {
    const next = play(p, m);
    return !attacked(next.board, kingOf(next.board, p.turn), them);
  });
}

/** A move as from-to squares: 'e2e4', 'e7e8q'. */
export const uci = (m) => name(m.from) + name(m.to) + (m.promotion ?? '');

/** A move in standard notation: 'Nf3', 'exd5', 'O-O', 'e8=Q+'. */
export function san(p, m, legal = moves(p)) {
  let s;
  if (m.castle) s = m.castle === 'K' ? 'O-O' : 'O-O-O';
  else {
    const kind = m.piece.toUpperCase();
    const takes = m.captured ? 'x' : '';
    if (kind === 'P') s = (takes ? FILES[m.from & 7] + 'x' : '') + name(m.to) + (m.promotion ? `=${m.promotion.toUpperCase()}` : '');
    else {
      // Two of the same piece that could go there: say which, by file if that settles it.
      const rivals = legal.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
      let from = '';
      if (rivals.length) {
        if (!rivals.some((o) => (o.from & 7) === (m.from & 7))) from = FILES[m.from & 7];
        else if (!rivals.some((o) => o.from >> 3 === m.from >> 3)) from = String((m.from >> 3) + 1);
        else from = name(m.from);
      }
      s = kind + from + takes + name(m.to);
    }
  }
  const next = play(p, m);
  if (inCheck(next)) s += moves(next).length ? '+' : '#';
  return s;
}

/**
 * The legal move a player's text means, or undefined when it is not one (or could be two).
 * Takes standard notation, loosely ('Nf3', 'nf3', 'Ngf3', 'exd5', 'ed5', 'e8=Q', 'e8Q', '0-0')
 * and from-to squares ('g1f3', 'e7-e8q').
 */
export function find(p, text) {
  const legal = moves(p);
  const t = text.trim().replace(/[+#!?]+$/, '');
  const only = (list) => (list.length === 1 ? list[0] : undefined);
  if (/^(o-o-o|0-0-0)$/i.test(t)) return only(legal.filter((m) => m.castle === 'Q'));
  if (/^(o-o|0-0)$/i.test(t)) return only(legal.filter((m) => m.castle === 'K'));
  let match = /^([a-h][1-8])[- ]?([a-h][1-8])=?([qrbn])?$/i.exec(t);
  if (match) {
    const [, from, to, promotion] = match.map((x) => x?.toLowerCase());
    return only(legal.filter((m) => m.from === square(from) && m.to === square(to) && (m.promotion ?? '') === (promotion ?? '')));
  }
  // A piece move. A small b is the b file, never a bishop.
  match = /^([KQRNkqrnB])([a-h]?)([1-8]?)x?([a-h][1-8])$/.exec(t);
  if (match) {
    const [, kind, file, rank, to] = match;
    return only(
      legal.filter(
        (m) =>
          m.piece.toUpperCase() === kind.toUpperCase() && !m.castle && m.to === square(to) &&
          (!file || FILES[m.from & 7] === file) && (!rank || (m.from >> 3) + 1 === Number(rank)),
      ),
    );
  }
  match = /^([a-h])?x?([a-h][1-8])=?([QRBNqrbn])?$/.exec(t);
  if (match) {
    const [, file, to, promotion] = match;
    return only(
      legal.filter(
        (m) =>
          m.piece.toLowerCase() === 'p' && m.to === square(to) && (!file || FILES[m.from & 7] === file) &&
          (m.promotion ?? '') === (promotion ?? '').toLowerCase(),
      ),
    );
  }
  return undefined;
}

/** What repeats when a position repeats: the pieces, whose move, and the castling and en passant rights. */
export const positionKey = (p) => toFen(p).split(' ').slice(0, 4).join(' ');

/** Neither side has the pieces to give mate: bare kings, one minor piece, or bishops all on one colour. */
function deadPosition(board) {
  const rest = [];
  board.forEach((piece, i) => {
    if (piece && piece.toLowerCase() !== 'k') rest.push({ kind: piece.toLowerCase(), dark: ((i & 7) + (i >> 3)) % 2 === 0 });
  });
  if (rest.length === 0) return true;
  if (rest.length === 1) return rest[0].kind === 'b' || rest[0].kind === 'n';
  return rest.every((x) => x.kind === 'b' && x.dark === rest[0].dark);
}

/**
 * How the game stands: undefined while it goes on, else { result, winner? }.
 * `seen` lists the key of every position so far, this one included. Draws by repetition
 * and by the fifty-move rule are given as soon as they arise, without a claim.
 */
export function outcome(p, seen = []) {
  if (!moves(p).length) return inCheck(p) ? { result: 'checkmate', winner: other(p.turn) } : { result: 'stalemate' };
  if (deadPosition(p.board)) return { result: 'a draw: neither side has enough pieces to give mate' };
  if (p.half >= 100) return { result: 'a draw by the fifty-move rule' };
  const key = positionKey(p);
  if (seen.filter((k) => k === key).length >= 3) return { result: 'a draw by threefold repetition' };
  return undefined;
}
