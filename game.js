// Ludo rules engine. Seats 0..3 (red,green,yellow,blue). Piece position: -1 base, 0..50 track (relative to seat), 51..55 home column, 56 finished.
const START = [0, 13, 26, 39];
const SAFE_ABS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);
const absCell = (seat, p) => (START[seat] + p) % 52;

function newPieces() { return [0, 1, 2, 3].map(() => [-1, -1, -1, -1]); }

function legalMoves(pieces, seat, roll) {
  const out = [];
  pieces[seat].forEach((p, i) => {
    if (p === -1) { if (roll === 6) out.push(i); }
    else if (p + roll <= 56) out.push(i);
  });
  return out;
}

// Applies a move. Returns {captured:[{seat,piece}], finishedPiece:bool}
function applyMove(pieces, seat, piece, roll) {
  const p = pieces[seat][piece];
  const target = p === -1 ? 0 : p + roll;
  pieces[seat][piece] = target;
  const captured = [];
  if (target <= 50 && !SAFE_ABS.has(absCell(seat, target))) {
    const a = absCell(seat, target);
    for (let s = 0; s < 4; s++) {
      if (s === seat) continue;
      pieces[s].forEach((q, j) => {
        if (q >= 0 && q <= 50 && absCell(s, q) === a) { pieces[s][j] = -1; captured.push({ seat: s, piece: j }); }
      });
    }
  }
  return { captured, finishedPiece: target === 56, target };
}

const hasWon = (pieces, seat) => pieces[seat].every(p => p === 56);

// Simple bot: finish > capture > leave base > furthest piece
function botChoose(pieces, seat, roll, moves) {
  let best = moves[0], bestScore = -1e9;
  for (const i of moves) {
    const p = pieces[seat][i];
    const t = p === -1 ? 0 : p + roll;
    let score = t;
    if (t === 56) score += 100;
    if (p === -1) score += 40;
    if (t <= 50) {
      const a = absCell(seat, t);
      if (!SAFE_ABS.has(a)) for (let s = 0; s < 4; s++) if (s !== seat) pieces[s].forEach(q => { if (q >= 0 && q <= 50 && absCell(s, q) === a) score += 60; });
      else score += 8;
    }
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best;
}

module.exports = { START, SAFE_ABS, absCell, newPieces, legalMoves, applyMove, hasWon, botChoose };
