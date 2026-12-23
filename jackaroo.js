// Jackaroo: a card-driven race for 2 to 4 players, 4 pawns each.
// Pure rules, no sockets. A pawn is a number:
//   -1        in its base, not out yet
//   0..67     on the shared 68-cell loop, counted from that seat's own start cell
//   68..71    in that seat's home column
//   72        home, finished
// Cards move pawns: 1-10 and 12 move forward, 13 brings a pawn out of the base (or moves 13),
// 11 swaps one of your pawns with an opponent's, and 7 may be split between two of your pawns.
// Landing on an opponent on the loop sends it back to its base. A pawn needs an exact landing to
// come home. First seat with all four pawns home wins.

const LOOP = 68;
const START = [0, 17, 34, 51];
const HOME = 72;
const HAND = 4;

const rnd = n => Math.floor(Math.random() * n);

function newDeck() {
  const d = [];
  for (let suit = 0; suit < 4; suit++) for (let v = 1; v <= 13; v++) d.push({ v, suit });
  for (let i = d.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = d[i]; d[i] = d[j]; d[j] = t; }
  return d;
}

const abs = (seat, p) => (START[seat] + p) % LOOP;

function newState(seats) {
  const n = Math.max(2, Math.min(4, seats || 4));
  return {
    seats: n,
    pawns: Array.from({ length: n }, () => [-1, -1, -1, -1]),
    hands: Array.from({ length: n }, () => []),
    deck: newDeck(),
    discard: [],
    turn: 0,
    last: '',
    winner: null,
    plays: 0,
    over: false
  };
}

function deal(st) {
  for (let s = 0; s < st.seats; s++) while (st.hands[s].length < HAND && st.deck.length) st.hands[s].push(st.deck.pop());
  ensure(st);
}

// A seat with no playable card draws and passes, so the game never stalls on a dead hand.
const furthest = st => {
  const score = s => st.pawns[s].reduce((a, p) => a + (p === HOME ? 100 : p), 0);
  let best = 0;
  for (let s = 1; s < st.seats; s++) if (score(s) > score(best)) best = s;
  return best;
};

function ensure(st) {
  if (!st.over && st.plays > 600) { st.over = true; st.winner = furthest(st); st.last = 'out of turns'; return; }
  let guard = 0, redeals = 0;
  while (!st.over && guard++ < st.seats * 2 && legal(st, st.turn).length === 0) {
    draw(st, st.turn);
    if (legal(st, st.turn).length) return;
    st.turn = (st.turn + 1) % st.seats;
  }
  if (st.over) return;
  if (legal(st, st.turn).length) return;
  // nobody can play: the hands go back into the deck and everyone draws a fresh four
  while (redeals++ < 20) {
    for (let s = 0; s < st.seats; s++) { st.discard.push(...st.hands[s]); st.hands[s] = []; }
    reshuffle(st);
    if (!st.deck.length) break;
    for (let s = 0; s < st.seats; s++) draw(st, s);
    if (legal(st, st.turn).length) return;
  }
  st.over = true; st.winner = furthest(st); st.last = 'no moves left';
}

// The discard pile goes back into the deck when it runs dry, so a long game keeps going.
function reshuffle(st) {
  if (st.deck.length || st.discard.length < 2) return;
  const keep = st.discard.pop();
  st.deck = st.discard.splice(0);
  for (let i = st.deck.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = st.deck[i]; st.deck[i] = st.deck[j]; st.deck[j] = t; }
  st.discard = [keep];
}

function draw(st, seat) {
  while (st.hands[seat].length < HAND) {
    if (!st.deck.length) reshuffle(st);
    if (!st.deck.length) return;
    st.hands[seat].push(st.deck.pop());
  }
}

function occupied(st, absCell, exceptSeat) {
  for (let s = 0; s < st.seats; s++) {
    if (s === exceptSeat) continue;
    for (let i = 0; i < 4; i++) {
      const p = st.pawns[s][i];
      if (p >= 0 && p < LOOP && abs(s, p) === absCell) return { seat: s, pawn: i };
    }
  }
  return null;
}

function ownAt(st, seat, absCell) {
  for (let i = 0; i < 4; i++) { const p = st.pawns[seat][i]; if (p >= 0 && p < LOOP && abs(seat, p) === absCell) return i; }
  return -1;
}

const canLand = p => p <= HOME;

// Every play the seat may make right now: {card, pawn, kind, swap?, second?, split?}
function legal(st, seat) {
  const out = [];
  if (st.over || st.turn !== seat) return out;
  const hand = st.hands[seat] || [];
  const mine = st.pawns[seat];
  for (let c = 0; c < hand.length; c++) {
    const v = hand[c].v;
    for (let i = 0; i < 4; i++) {
      const p = mine[i];
      if (v === 11) { // swap with an opponent pawn on the loop
        if (p < 0 || p >= LOOP) continue;
        for (let s = 0; s < st.seats; s++) {
          if (s === seat) continue;
          for (let j = 0; j < 4; j++) {
            const q = st.pawns[s][j];
            if (q >= 0 && q < LOOP) out.push({ card: c, pawn: i, kind: 'swap', withSeat: s, withPawn: j });
          }
        }
        continue;
      }
      if ((v === 13 || v === 1) && p === -1) { // a 13 or a 1 brings a pawn out onto its start cell
        const target = abs(seat, 0);
        const own = ownAt(st, seat, target);
        if (own === -1) out.push({ card: c, pawn: i, kind: 'out' });
        continue;
      }
      if (p === -1) continue;
      if (v === 7) { // move one pawn 7, or split 7 between two pawns
        if (canLand(p + 7) && p + 7 <= HOME) out.push({ card: c, pawn: i, kind: 'move', by: 7 });
        for (let n = 1; n <= 6; n++) {
          for (let j = 0; j < 4; j++) {
            if (j === i || mine[j] === -1) continue;
            if (mine[i] + n > HOME || mine[j] + (7 - n) > HOME) continue;
            out.push({ card: c, pawn: i, second: j, kind: 'split', by: n, by2: 7 - n });
          }
        }
        continue;
      }
      const by = v > 10 ? v - 10 : v; // 12 moves 12, 11 handled above
      if (canLand(p + by) && p + by <= HOME) out.push({ card: c, pawn: i, kind: 'move', by });
    }
  }
  return out;
}

function sendHome(st, seat, pawn) { st.pawns[seat][pawn] = -1; }

function apply(st, seat, play) {
  if (st.over || st.turn !== seat) return { error: 'not_your_turn' };
  const options = legal(st, seat);
  const match = options.find(o => o.card === play.card && o.pawn === play.pawn && o.kind === play.kind &&
    (play.withSeat === undefined || (o.withSeat === play.withSeat && o.withPawn === play.withPawn)) &&
    (play.second === undefined || (o.second === play.second && o.by === play.by)));
  if (!match) return { error: 'not_allowed' };
  const card = st.hands[seat].splice(match.card, 1)[0];
  st.plays++;
  st.discard.push(card);
  const events = [];

  if (match.kind === 'swap') {
    const a = st.pawns[seat][match.pawn], b = st.pawns[match.withSeat][match.withPawn];
    st.pawns[seat][match.pawn] = b; st.pawns[match.withSeat][match.withPawn] = a;
    events.push({ type: 'swap', seat, pawn: match.pawn, withSeat: match.withSeat, withPawn: match.withPawn });
  } else if (match.kind === 'out') {
    st.pawns[seat][match.pawn] = 0;
    events.push({ type: 'out', seat, pawn: match.pawn });
  } else if (match.kind === 'split') {
    st.pawns[seat][match.pawn] += match.by;
    st.pawns[seat][match.second] += match.by2;
    events.push({ type: 'move', seat, pawn: match.pawn, by: match.by }, { type: 'move', seat, pawn: match.second, by: match.by2 });
  } else {
    st.pawns[seat][match.pawn] += match.by;
    events.push({ type: 'move', seat, pawn: match.pawn, by: match.by });
  }

  // capture: a pawn that lands on the loop on top of an opponent sends it back to base
  for (const ev of events) {
    if (ev.type !== 'move' && ev.type !== 'out') continue;
    const p = st.pawns[ev.seat][ev.pawn];
    if (p < 0 || p >= LOOP) continue;
    const cell = abs(ev.seat, p);
    if (START.includes(cell)) continue; // start cells are safe
    const hit = occupied(st, cell, ev.seat);
    if (hit) { sendHome(st, hit.seat, hit.pawn); events.push({ type: 'capture', seat: hit.seat, pawn: hit.pawn, by: ev.seat }); }
  }

  if (st.pawns[seat].every(p => p === HOME)) { st.over = true; st.winner = seat; }

  draw(st, seat);
  if (!st.over) { st.turn = (seat + 1) % st.seats; ensure(st); }
  return { card, events, over: st.over, winner: st.winner, turn: st.turn };
}

// A simple, sane choice for a bot: finish if it can, capture if it can, otherwise the biggest move.
function botPlay(st, seat) {
  const opts = legal(st, seat);
  if (!opts.length) return null;
  const score = o => {
    const p = st.pawns[seat][o.pawn];
    if (o.kind === 'out') return 60;
    if (o.kind === 'swap') return 20;
    let s = o.by || 0;
    if (p + (o.by || 0) === HOME) s += 200;
    const np = p + (o.by || 0);
    if (np < LOOP) {
      const cell = abs(seat, np);
      const hit = occupied(st, cell, seat);
      if (hit && !START.includes(cell)) s += 120;
    }
    return s;
  };
  return opts.slice().sort((a, b) => score(b) - score(a))[0];
}

function view(st, seat) {
  return {
    seats: st.seats, turn: st.turn, pawns: st.pawns, hand: st.hands[seat] || [], deck: st.deck.length,
    counts: st.hands.map(h => h.length), over: st.over, winner: st.winner, last: st.last
  };
}

module.exports = { newState, deal, ensure, legal, apply, botPlay, view, LOOP, START, HOME, HAND, abs };
