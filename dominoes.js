// Dominoes: 2 or 4 players, double-six set, no spinner. Pure rules, no sockets.
// A tile is [a, b]. The chain is a list of oriented tiles [left, right].
// ends = [leftValue, rightValue]; a tile may be placed on either end.

const TILES = (() => {
  const t = [];
  for (let a = 0; a <= 6; a++) for (let b = a; b <= 6; b++) t.push([a, b]);
  return t;
})();

function shuffle(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const x = a[i]; a[i] = a[j]; a[j] = x; }
  return a;
}

// seats: array of the seats taking part (2 or 4). Returns a fresh game.
function newGame(seats) {
  const deck = shuffle(TILES);
  const hand = {};
  for (const s of seats) hand[s] = deck.splice(0, 7);
  return { seats: seats.slice(), hand, chain: [], ends: null, turn: seats[0], boneyard: deck, passes: 0, last: null, winner: null };
}

const pips = t => t[0] + t[1];

// All legal placements for a tile: [{end:'first'|'l'|'r', oriented:[l,r], newEnd:value}]
function placements(dom, tile) {
  if (!tile) return [];
  if (!dom.chain.length) return [{ end: 'first', oriented: [tile[0], tile[1]], newEnd: null }];
  const L = dom.ends[0], R = dom.ends[1];
  const out = [];
  if (tile[0] === L) out.push({ end: 'l', oriented: [tile[1], tile[0]], newEnd: tile[1] });
  if (tile[1] === L) out.push({ end: 'l', oriented: [tile[0], tile[1]], newEnd: tile[0] });
  if (tile[0] === R) out.push({ end: 'r', oriented: [tile[0], tile[1]], newEnd: tile[1] });
  if (tile[1] === R) out.push({ end: 'r', oriented: [tile[1], tile[0]], newEnd: tile[0] });
  return out;
}

function anyPlayable(dom, seat) {
  return (dom.hand[seat] || []).some(t => placements(dom, t).length > 0);
}

// Plays hand[index] on the requested end ('l' or 'r'; ignored when the chain is empty).
function play(dom, seat, index, end) {
  const hand = dom.hand[seat] || [];
  const tile = hand[index];
  if (!tile) return { error: 'no_tile' };
  const opts = placements(dom, tile);
  if (!opts.length) return { error: 'illegal' };
  let p = null;
  if (opts.length === 1) p = opts[0];
  else if (end) p = opts.find(o => o.end === end) || null;
  else p = opts[0];
  if (!p) return { error: 'illegal_end' };
  hand.splice(index, 1);
  if (p.end === 'first') { dom.chain.push(p.oriented); dom.ends = [p.oriented[0], p.oriented[1]]; }
  else if (p.end === 'l') { dom.chain.unshift(p.oriented); dom.ends[0] = p.newEnd; }
  else { dom.chain.push(p.oriented); dom.ends[1] = p.newEnd; }
  dom.passes = 0;
  dom.last = { seat, tile, end: p.end };
  if (!hand.length) { dom.winner = seat; return { won: true, seat }; }
  return { ok: true };
}

function draw(dom, seat) {
  if (!dom.boneyard.length) return { error: 'boneyard_empty' };
  const t = dom.boneyard.shift();
  (dom.hand[seat] = dom.hand[seat] || []).push(t);
  return { ok: true, tile: t };
}

// A pass ends the game when every seat has passed with nothing playable and no tiles left to draw.
function pass(dom, seat) {
  dom.passes++;
  const blocked = dom.passes >= dom.seats.length;
  if (blocked) { dom.winner = lowestPips(dom); return { blocked: true, winner: dom.winner }; }
  return { ok: true };
}

function lowestPips(dom) {
  let best = null, bestScore = Infinity;
  for (const s of dom.seats) {
    const total = (dom.hand[s] || []).reduce((a, t) => a + pips(t), 0);
    if (total < bestScore) { bestScore = total; best = s; }
  }
  return best;
}

const totals = dom => Object.fromEntries(dom.seats.map(s => [s, (dom.hand[s] || []).reduce((a, t) => a + pips(t), 0)]));

// Bot: play the highest-pip legal tile, else draw, else pass.
function botMove(dom, seat) {
  const hand = dom.hand[seat] || [];
  let bestIdx = -1, bestScore = -1, bestEnd = null;
  hand.forEach((t, i) => {
    const opts = placements(dom, t);
    if (!opts.length) return;
    const score = pips(t);
    if (score > bestScore) { bestScore = score; bestIdx = i; bestEnd = opts[0].end; }
  });
  if (bestIdx >= 0) return { action: 'play', index: bestIdx, end: bestEnd };
  if (dom.boneyard.length) return { action: 'draw' };
  return { action: 'pass' };
}

module.exports = { TILES, newGame, placements, anyPlayable, play, draw, pass, totals, botMove, lowestPips, pips };
