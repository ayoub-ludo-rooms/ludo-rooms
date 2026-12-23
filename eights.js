// Crazy Eights (كارطة): a 52-card deck, five cards each, and a face-up pile. Play a card that
// matches the suit or the rank on top, or play an 8 on anything and name the suit that follows.
// With nothing to play you draw until you can, then pass. First hand empty wins the pot.
// Pure rules, no sockets.

const SUITS = ['S', 'H', 'D', 'C'];
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const WILD = '8';
const HAND = 5;

const rnd = n => Math.floor(Math.random() * n);

function newDeck() {
  const d = [];
  for (const s of SUITS) for (const r of RANKS) d.push({ s, r });
  for (let i = d.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = d[i]; d[i] = d[j]; d[j] = t; }
  return d;
}

function newGame(seats) {
  const n = Math.max(2, Math.min(4, seats || 2));
  const deck = newDeck();
  const hands = Array.from({ length: n }, () => deck.splice(0, HAND));
  let top = deck.pop();
  while (top.r === WILD) { deck.unshift(top); top = deck.pop(); } // never start on a wild
  return { seats: n, hands, deck, pile: [top], suit: top.s, turn: 0, last: '', over: false, winner: null, passes: 0 };
}

const topCard = st => st.pile[st.pile.length - 1];

function canPlay(st, card) {
  if (!card) return false;
  if (card.r === WILD) return true;
  const t = topCard(st);
  return card.s === st.suit || card.r === t.r;
}

function legal(st, seat) {
  if (st.over || st.turn !== seat) return [];
  return (st.hands[seat] || []).map((c, i) => ({ card: i, value: c })).filter(x => canPlay(st, x.value));
}

function reshuffle(st) {
  if (st.deck.length || st.pile.length < 2) return;
  const keep = st.pile.pop();
  st.deck = st.pile.splice(0);
  for (let i = st.deck.length - 1; i > 0; i--) { const j = rnd(i + 1); const t = st.deck[i]; st.deck[i] = st.deck[j]; st.deck[j] = t; }
  st.pile = [keep];
}

// play a card by its index in hand; an 8 needs the suit to name next
function play(st, seat, index, suit) {
  if (st.over || st.turn !== seat) return { error: 'not_your_turn' };
  const card = (st.hands[seat] || [])[index];
  if (!card || !canPlay(st, card)) return { error: 'not_allowed' };
  if (card.r === WILD && !SUITS.includes(suit)) return { error: 'pick_suit' };
  st.hands[seat].splice(index, 1);
  st.pile.push(card);
  st.suit = card.r === WILD ? suit : card.s;
  st.last = (card.r + card.s) + (card.r === WILD ? ' → ' + suit : '');
  if (st.hands[seat].length === 0) { st.over = true; st.winner = seat; return { ok: true, over: true, winner: seat }; }
  st.turn = (seat + 1) % st.seats;
  ensure(st);
  return { ok: true, turn: st.turn };
}

function draw(st, seat) {
  if (st.over || st.turn !== seat) return { error: 'not_your_turn' };
  reshuffle(st);
  if (!st.deck.length) { pass(st, seat); return { ok: true, drawn: null, passed: true }; }
  const c = st.deck.pop();
  st.hands[seat].push(c);
  return { ok: true, drawn: c };
}

function pass(st, seat) {
  if (st.over || st.turn !== seat) return { error: 'not_your_turn' };
  if (legal(st, seat).length) return { error: 'you_can_play' };
  st.passes++;
  st.turn = (seat + 1) % st.seats;
  ensure(st);
  return { ok: true, turn: st.turn };
}

// A seat that cannot play draws one card and passes, so nobody is ever stuck holding the turn.
function ensure(st) {
  let guard = 0;
  while (!st.over && guard++ < st.seats * 3 && legal(st, st.turn).length === 0) {
    reshuffle(st);
    if (!st.deck.length) { st.turn = (st.turn + 1) % st.seats; continue; }
    st.hands[st.turn].push(st.deck.pop());
    if (legal(st, st.turn).length) return;
    st.turn = (st.turn + 1) % st.seats;
  }
}

// A bot plays a matching card when it has one, keeps its wilds for later, and otherwise draws.
function botMove(st, seat) {
  const opts = legal(st, seat);
  if (!opts.length) return { kind: 'draw' };
  const plain = opts.filter(o => o.value.r !== WILD);
  const pick = (plain.length ? plain : opts)[0];
  if (pick.value.r === WILD) {
    const counts = {};
    for (const c of st.hands[seat]) counts[c.s] = (counts[c.s] || 0) + 1;
    const suit = SUITS.slice().sort((a, b) => (counts[b] || 0) - (counts[a] || 0))[0];
    return { kind: 'play', card: pick.card, suit };
  }
  return { kind: 'play', card: pick.card };
}

function view(st, seat) {
  return {
    seats: st.seats, turn: st.turn, hand: st.hands[seat] || [], counts: st.hands.map(h => h.length),
    top: topCard(st), suit: st.suit, deck: st.deck.length, over: st.over, winner: st.winner, last: st.last,
    playable: legal(st, seat).map(o => o.card)
  };
}

module.exports = { newGame, play, draw, pass, legal, botMove, view, canPlay, SUITS, RANKS, WILD, HAND };
