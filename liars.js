// Liar's dice (كذبة): every player rolls five dice under a cup, then bids on how many of a face
// are on the whole table. A bid is "count of face", and each bid must be higher than the last:
// more dice of any face, or the same count on a higher face. Anyone may doubt the standing bid:
// the dice come up, and whoever is wrong loses one die. At zero dice you are out; the last
// player holding dice wins. Pure rules, no sockets.

const FACES = 6;
const START_DICE = 5;

const rnd = n => Math.floor(Math.random() * n);

function roll(n) { return Array.from({ length: n }, () => 1 + rnd(FACES)); }

function newGame(seats) {
  const n = Math.max(2, Math.min(6, seats || 2));
  return {
    seats: n,
    dice: Array.from({ length: n }, () => roll(START_DICE)),
    counts: Array.from({ length: n }, () => START_DICE),
    out: Array.from({ length: n }, () => false),
    turn: 0,
    bid: null,          // { seat, count, face }
    lastResult: null,   // { count, face, actual, loser, challenger }
    round: 1,
    over: false,
    winner: null
  };
}

function rollAll(st) {
  for (let s = 0; s < st.seats; s++) if (!st.out[s]) st.dice[s] = roll(st.counts[s]);
}

function nextSeat(st, from) {
  for (let i = 1; i <= st.seats; i++) { const s = (from + i) % st.seats; if (!st.out[s]) return s; }
  return from;
}

const higher = (bid, count, face) => !bid || count > bid.count || (count === bid.count && face > bid.face);

function legalBid(st, seat, count, face) {
  if (st.over || st.turn !== seat || st.out[seat]) return false;
  if (!(count >= 1 && count <= 30) || !(face >= 1 && face <= FACES)) return false;
  return higher(st.bid, count, face);
}

function bid(st, seat, count, face) {
  if (!legalBid(st, seat, count, face)) return { error: 'bad_bid' };
  st.bid = { seat, count, face };
  st.turn = nextSeat(st, seat);
  return { ok: true, bid: st.bid };
}

function totalOf(st, face) {
  let n = 0;
  for (let s = 0; s < st.seats; s++) if (!st.out[s]) n += st.dice[s].filter(d => d === face).length;
  return n;
}

// Doubt the standing bid: the table is revealed and whoever was wrong loses a die.
function doubt(st, seat) {
  if (st.over || st.turn !== seat || st.out[seat]) return { error: 'not_your_turn' };
  if (!st.bid) return { error: 'no_bid' };
  const actual = totalOf(st, st.bid.face);
  const bidderWrong = actual < st.bid.count;
  const loser = bidderWrong ? st.bid.seat : seat;
  st.counts[loser]--;
  const loserOut = st.counts[loser] <= 0;
  if (loserOut) st.out[loser] = true;
  st.lastResult = { count: st.bid.count, face: st.bid.face, actual, loser, challenger: seat, loserOut };
  const alive = st.out.filter(o => !o).length;
  if (alive <= 1) {
    st.over = true;
    st.winner = st.out.findIndex(o => !o);
    if (st.winner < 0) st.winner = loser;
    return { ok: true, result: st.lastResult, over: true, winner: st.winner };
  }
  // the loser opens the next round, or the player after him if he is out
  st.round++;
  st.bid = null;
  st.turn = st.out[loser] ? nextSeat(st, loser) : loser;
  rollAll(st);
  return { ok: true, result: st.lastResult, over: false, turn: st.turn };
}

// A bot bids the safest raise it can find, or doubts a bid that is clearly too high.
function botMove(st, seat) {
  if (st.over || st.turn !== seat) return null;
  const mine = st.dice[seat] || [];
  const myFace = {};
  mine.forEach(d => { myFace[d] = (myFace[d] || 0) + 1; });
  const totalDice = st.counts.reduce((a, n, s) => a + (st.out[s] ? 0 : n), 0);
  if (st.bid) {
    const expected = totalDice / FACES + (myFace[st.bid.face] || 0) * 0.6;
    if (st.bid.count > expected + 1.2) return { kind: 'doubt' };
    for (let count = st.bid.count; count <= totalDice; count++) {
      for (let face = 1; face <= FACES; face++) {
        if (!higher(st.bid, count, face)) continue;
        const est = totalDice / FACES + (myFace[face] || 0) * 0.9;
        if (count <= est) return { kind: 'bid', count, face };
      }
    }
    return { kind: 'doubt' };
  }
  let face = 1;
  for (let f = 2; f <= FACES; f++) if ((myFace[f] || 0) > (myFace[face] || 0)) face = f;
  const count = Math.max(1, Math.round(totalDice / FACES));
  return { kind: 'bid', count, face };
}

function view(st, seat) {
  return {
    seats: st.seats, turn: st.turn, bid: st.bid, counts: st.counts, out: st.out,
    round: st.round, over: st.over, winner: st.winner, lastResult: st.lastResult,
    mine: st.dice[seat] || [], total: st.counts.reduce((a, n, s) => a + (st.out[s] ? 0 : n), 0)
  };
}

module.exports = { newGame, bid, doubt, legalBid, botMove, view, rollAll, FACES, START_DICE };
