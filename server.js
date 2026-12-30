// Aythar - Stage 2. Accounts, persistent Postgres storage, Ludo, voice rooms.
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const G = require('./game');
const E = require('./economy');
const store = require('./store');
const C = require('./cards');
const D = require('./dominoes');
const JK = require('./jackaroo');
const LR = require('./liars');
const CE = require('./eights');
const WHEEL = require('./wheel');
const ADMINS = (process.env.ADMIN_USERS || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
const PORT = process.env.PORT || 3000;
// ---- Demo access gate -----------------------------------------------------
// When SITE_ACCESS_CODE is set, nothing is served without the code: no page, no API,
// no room list. A correct code sets an HttpOnly cookie that is an HMAC of the code.
const ACCESS_CODE = (process.env.SITE_ACCESS_CODE || '').trim();
const ACCESS_SECRET = process.env.SITE_ACCESS_SECRET || ACCESS_CODE;
const ACCESS_TOKEN = ACCESS_CODE ? crypto.createHmac('sha256', ACCESS_SECRET).update('ludo-access-v1').digest('hex') : '';
const DEV_CODES = process.env.DEV_CODES === '1';
// Sign-up routes. Email is the only one open now; phone and Facebook stay in the code behind a
// flag so they can be switched back on later (AUTH_PHONE=1, AUTH_FACEBOOK=1).
const AUTH_ON = { email: true, phone: process.env.AUTH_PHONE === '1', facebook: process.env.AUTH_FACEBOOK === '1' }; // test mode: the access code and the test logins are shown on screen
const cookieVal = req => { const m = (req.headers.cookie || '').match(/(?:^|;\s*)ludo_access=([^;]+)/); return m ? decodeURIComponent(m[1]) : ''; };
const hasAccess = req => !ACCESS_CODE || cookieVal(req) === ACCESS_TOKEN;
const GATE_HTML = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#241733"><title>Aythar</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:radial-gradient(120% 80% at 50% 0%,#3a2350 0%,#241733 45%,#150e21 100%) fixed;color:#f6efe2;font-family:system-ui,Arial,sans-serif}.c{background:linear-gradient(180deg,#2f2044,#261936);border:1px solid #4a3563;border-radius:20px;padding:22px;max-width:380px;width:92%;box-shadow:0 14px 40px #00000066}.brand{display:flex;align-items:center;gap:10px;margin:0 0 12px}.brand b{display:block;font-family:Georgia,'Times New Roman',serif;font-size:25px;font-weight:700;letter-spacing:.3px;color:#f6efe2;line-height:1.1}.brand b i{color:#e8b33c;font-style:normal}.brand span{display:block;font-size:11px;color:#b9a7c9}p{opacity:.75;font-size:14px;margin:0 0 14px}input{width:100%;padding:12px;border-radius:12px;border:1px solid #4a3563;background:#1d1329;color:#f6efe2;font-size:18px;letter-spacing:3px;text-align:center}button{width:100%;margin-top:10px;padding:12px;border-radius:14px;border:0;background:linear-gradient(180deg,#f0c153,#d29a2f);color:#241733;font-size:16px;font-weight:700}#m{min-height:20px;margin-top:10px;font-size:14px;text-align:center}</style></head><body><div class="c"><div class="brand"><svg width="36" height="36" viewBox="0 0 512 512" aria-hidden="true"><defs><linearGradient id="gg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7d77a"/><stop offset="1" stop-color="#c8892a"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="#241733"/><g stroke="url(#gg)" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M156 388 L256 126 L356 388" stroke-width="46"/><path d="M200 298 H312" stroke-width="32"/></g><circle cx="256" cy="272" r="26" fill="url(#gg)"/></svg><div><b>Ay<i>thar</i></b><span>غرف صوتية وألعاب · Voice rooms and games</span></div></div><p>هذه نسخة تجريبية خاصة. دخّل كود الدخول.<br>Private demo. Enter the access code.</p><input id="c" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" inputmode="text" placeholder="access code"><button id="b">دخول / Enter</button><div id="m"></div></div><script>document.getElementById('b').onclick=async function(){var m=document.getElementById('m');m.textContent='...';var r=await fetch('/api/gate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:document.getElementById('c').value})});if(r.ok){location.reload();}else{m.textContent='كود خاطئ / Wrong code';m.style.color='#ff8a80';}};document.getElementById('c').addEventListener('keydown',function(e){if(e.key==='Enter')document.getElementById('b').click();});</script></body></html>`;
const SEAT_ORDER = [0, 2, 1, 3]; // 2 players sit opposite
let db = { users: {}, sessions: {}, orders: [], transfers: [], exchanges: [], settlements: [], reports: [], house: 0 };
let saveT = null; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { store.save(db, rooms, roomData); } catch (e) { console.error('save failed', e.message); } }, 300); };
const hash = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
db.reports = db.reports || [];
const userOf = tok => { const k = tok && db.sessions[tok]; const u = k && db.users[k]; return u && !u.banned ? E.ensure(u) : null; };
const dbUser = name => name ? db.users[String(name).toLowerCase()] : null;
const rooms = new Map();
// Serialised room shape: everything a restarted server needs to put the room back.
const roomData = r => ({ code: r.code, type: r.type || 'ludo', langs: r.langs || null, card: r.card || null, cardAt: r.cardAt || 0, dom: r.dom || null, jk: r.jk || null, lr: r.lr || null, ce: r.ce || null, public: !!r.public, stake: r.stake || 0, chairs: r.chairs || 8, locked: r.locked || [], status: r.status, turn: r.turn, dice: r.dice, sixes: r.sixes || 0, movable: r.movable || [], pieces: r.pieces, winners: r.winners || [], log: r.log || '', awarded: !!r.awarded,
  banned: r.banned || [], bannedUsers: r.bannedUsers || [], match: r.match || null,
  players: r.players.map(p => ({ token: p.token, name: p.name, avatar: p.avatar, user: p.user, seat: p.seat, bot: !!p.bot, host: !!p.host, cohost: !!p.cohost, spec: !!p.spec, chair: p.chair === undefined ? null : p.chair, finished: !!p.finished, hostMuted: !!p.hostMuted })),
  chat: r.chat.slice(-60), invites: r.invites || {}, last: r.last });
function reviveRoom(d) {
  return Object.assign({}, d, { type: d.type || 'ludo', dom: d.dom || null, jk: d.jk || null, lr: d.lr || null, ce: d.ce || null, clients: new Set(), timer: null, invites: d.invites || {}, chat: d.chat || [], locked: d.locked || [], movable: d.movable || [], winners: d.winners || [], sixes: d.sixes || 0,
    players: (d.players || []).map(p => Object.assign({}, p, { connected: false, voice: false, muted: false, queue: [], pollAt: 0 })) });
}
const rid = n => crypto.randomBytes(n).toString('hex');
const newCode = () => { let c; do { c = Array.from({ length: 5 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random() * 32)]).join(''); } while (rooms.has(c)); return c; };

function createRoom() {
  const r = { code: newCode(), players: [], status: 'lobby', type: 'ludo', stake: 0, public: false, status0: 0, pieces: G.newPieces(), turn: 0, dice: null, sixes: 0, movable: [], winners: [], chat: [], log: '', clients: new Set(), last: Date.now(), timer: null };
  rooms.set(r.code, r); return r;
}
const gp = r => r.players.filter(p => !p.spec);
const active = r => r.players.filter(p => !p.finished && !p.spec);
function publicState(r, me) {
  pkTick(r);
  return {
    code: r.code, type: r.type || 'ludo', langs: r.langs || null, card: r.card || null, public: r.public, stake: r.stake,
    jk: r.jk ? JK.view(r.jk, me ? me.seat : 0) : null,
    lr: r.lr ? LR.view(r.lr, me ? me.seat : 0) : null,
    ce: r.ce ? CE.view(r.ce, me ? me.seat : 0) : null,
    dom: r.dom ? { chain: r.dom.chain.slice(-60), ends: r.dom.ends, turn: r.dom.turn, boneyard: r.dom.boneyard.length, seats: r.dom.seats, passes: r.dom.passes, hand: me ? (r.dom.hand[me.seat] || []) : [], counts: Object.fromEntries(r.dom.seats.map(x => [x, (r.dom.hand[x] || []).length])) } : null, pot: r.stake * gp(r).length, locked: r.locked || [], chairs: r.chairs || 8, status: r.status, turn: r.turn, dice: r.dice, movable: r.movable, pieces: r.pieces, winners: r.winners, log: r.log,
    players: r.players.map(p => ({ seat: p.seat, name: p.name, avatar: p.avatar, voice: !!p.voice, muted: !!p.muted, user: p.user, ...E.publicInfo(dbUser(p.user)), bot: p.bot, host: p.host, spec: !!p.spec, chair: p.chair === undefined ? null : p.chair, hostMuted: !!p.hostMuted, cohost: !!p.cohost, connected: p.bot || p.connected, finished: p.finished })),
    chat: r.chat.slice(-60), you: me ? me.seat : null,
    style: r.style || 'aubergine',
    pk: pkView(r), pkResult: r.pkResult || null,
    waiting: (r.waiting || []).map(t => { const p = r.players.find(x => x.token === t); return p ? { seat: p.seat, name: p.name, avatar: p.avatar } : null; }).filter(Boolean),
    queued: !!(me && (r.waiting || []).includes(me.token))
  };
}
// ---- PK: two players, and the room supports them with gifts. The gifts decide it, not the play.
const PK_SECS = 90; // a duel runs ninety seconds unless the host picks otherwise
function pkView(r) {
  if (!r.pk) return null;
  const nm = seat => { const p = r.players.find(x => x.seat === seat); return p ? p.name : '?'; };
  return { a: r.pk.a, b: r.pk.b, an: nm(r.pk.a), bn: nm(r.pk.b), ptsA: r.pk.ptsA, ptsB: r.pk.ptsB, gifts: r.pk.gifts, endsAt: r.pk.endsAt };
}
function pkTick(r) { // called on every state read: a duel that ran out of time settles once
  if (!r.pk) return;
  if (Date.now() < r.pk.endsAt) return;
  const a = r.players.find(p => p.seat === r.pk.a), b = r.players.find(p => p.seat === r.pk.b);
  const an = a ? a.name : '?', bn = b ? b.name : '?', pa = r.pk.ptsA, pb = r.pk.ptsB;
  const winner = pa === pb ? null : (pa > pb ? 'a' : 'b');
  r.pkResult = { an, bn, pa, pb, winner, at: Date.now(), gifts: r.pk.gifts };
  if (winner) { // the trophy belongs to the account behind the winning seat
    const w = winner === 'a' ? a : b, wu = w && w.user ? dbUser(w.user) : null; // a guest seat has no account behind it
    if (wu) { wu.pkWins = (wu.pkWins || 0) + 1; E.addXp(wu, 50); }
  }
  r.chat.push({ name: '⚔️', seat: 0, sys: true, at: Date.now(),
    text: 'PK: ' + an + ' ' + pa + ' · ' + bn + ' ' + pb + (winner ? ' — ' + (winner === 'a' ? an : bn) + ' wins 🏆' : ' — draw') });
  if (r.chat.length > 80) r.chat.shift();
  r.pk = null; save();
}
function emit(r, name, data, token) { // SSE push plus a queue for clients that poll (tunnels/proxies that buffer SSE)
  const payload = typeof data === 'string' ? data : JSON.stringify(data);
  for (const c of r.clients) if (!token || c.token === token) c.res.write('event: ' + name + '\ndata: ' + payload + '\n\n');
  for (const p of r.players) if ((!token || p.token === token) && p.pollAt > Date.now() - 15000) { (p.queue = p.queue || []).push({ ev: name, data: payload }); if (p.queue.length > 100) p.queue.shift(); }
}
function broadcast(r) {
  r.last = Date.now(); save();
  for (const c of r.clients) { const me = r.players.find(p => p.token === c.token); c.res.write('data: ' + JSON.stringify(publicState(r, me)) + '\n\n'); }
}
function nextSeat(r) {
  for (let i = 1; i <= 4; i++) { const s = (r.turn + i) % 4; const p = r.players.find(x => x.seat === s); if (p && !p.finished) return s; }
  return r.turn;
}
function endTurn(r, extra) {
  r.dice = null; r.movable = [];
  if (!extra || r.sixes >= 3) { r.sixes = 0; r.turn = nextSeat(r); }
  schedule(r);
}
function doRoll(r, p) {
  r.dice = 1 + Math.floor(Math.random() * 6);
  r.sixes = r.dice === 6 ? r.sixes + 1 : 0;
  if (r.sixes >= 3) { r.log = p.name + ' rolled three 6s: turn lost'; r.sixes = 3; endTurn(r, false); return; }
  r.movable = G.legalMoves(r.pieces, p.seat, r.dice);
  r.log = p.name + ' rolled ' + r.dice;
  if (!r.movable.length) { const d = r.dice; r.dice = d; broadcast(r); setTimeout(() => { if (r.status === 'playing') { r.log = p.name + ' has no move'; endTurn(r, false); broadcast(r); } }, +(process.env.NO_MOVE_MS || 1200)); return; }
  schedule(r);
}
function doMove(r, p, piece) {
  const roll = r.dice;
  const res = G.applyMove(r.pieces, p.seat, piece, roll);
  r.log = p.name + ' moved' + (res.captured.length ? ' and captured ' + res.captured.length : '');
  let extra = roll === 6 || res.captured.length > 0 || res.finishedPiece;
  if (G.hasWon(r.pieces, p.seat)) { p.finished = true; r.winners.push(p.seat); extra = false; r.log = p.name + ' finished #' + r.winners.length; if (r.stake) return endStake(r, p); }
  if (active(r).filter(x => !x.bot).length === 0 || active(r).length <= 1) {
    if (active(r).length === 1) { const left = active(r)[0]; left.finished = true; r.winners.push(left.seat); }
    r.status = 'finished'; r.dice = null; r.movable = []; awardGame(r); return;
  }
  endTurn(r, extra);
}
function awardGame(r) {
  const accts = gp(r).filter(p => p.user && dbUser(p.user)); if (accts.length < 2 || r.awarded) return; r.awarded = true;
  for (const p of accts) { const u = E.ensure(dbUser(p.user)); u.stats.played++; u.tasks.played++; E.addXp(u, 10); mintTo(u, 10);
    if (r.winners[0] === p.seat) { u.stats.won++; u.tasks.won++; mintTo(u, 50); E.addXp(u, 30); } E.medals(u); }
  save();
}
function nextDom(r) {
  const d = r.dom; if (!d) return;
  const i = d.seats.indexOf(d.turn);
  d.turn = d.seats[(i + 1) % d.seats.length];
  r.turn = d.turn;
  schedule(r);
}
function finishDom(r, seat, why) {
  const p = r.players.find(x => x.seat === seat);
  r.status = 'finished'; r.dice = null; r.movable = []; r.winners = [seat];
  r.log = (p ? p.name : '?') + (why === 'blocked' ? ' wins: board blocked, fewest pips' : ' wins: hand empty');
  if (r.stake && p) return endStake(r, p);
  awardGame(r); save(); broadcast(r);
}
function domAuto(r, p) { // plays one turn for a bot or an idle player
  if (!r.dom || r.dom.turn !== p.seat) return;
  const mv = D.botMove(r.dom, p.seat);
  if (mv.action === 'play') {
    const tile = (r.dom.hand[p.seat] || [])[mv.index];
    const res1 = D.play(r.dom, p.seat, mv.index, mv.end);
    if (res1.error) { const pr = D.pass(r.dom, p.seat); r.log = p.name + ' passed'; if (pr.blocked) return finishDom(r, pr.winner, 'blocked'); return nextDom(r); }
    r.log = p.name + ' played ' + (tile ? tile[0] + '·' + tile[1] : 'a tile');
    if (res1.won) return finishDom(r, p.seat, 'hand');
    return nextDom(r);
  }
  if (mv.action === 'draw') { D.draw(r.dom, p.seat); r.log = p.name + ' drew a tile'; return schedule(r); }
  const pr = D.pass(r.dom, p.seat);
  r.log = p.name + ' passed';
  if (pr.blocked) return finishDom(r, pr.winner, 'blocked');
  nextDom(r);
}
function ceAuto(r, p) { // one card for a bot or an idle player
  if (!r.ce || r.ce.over) return;
  const seats = gp(r).map(x => x.seat).sort((a, b) => a - b);
  const idx = seats.indexOf(p.seat);
  if (idx !== r.ce.turn) return;
  const mv = CE.botMove(r.ce, idx);
  let out;
  if (mv.kind === 'play') out = CE.play(r.ce, idx, mv.card, mv.suit);
  else {
    out = CE.draw(r.ce, idx);
    const again = CE.legal(r.ce, idx);
    if (again.length) { const pick = CE.botMove(r.ce, idx); if (pick.kind === 'play') out = CE.play(r.ce, idx, pick.card, pick.suit); }
    else CE.pass(r.ce, idx);
  }
  if (!out || out.error) return;
  if (r.ce.over) {
    r.status = 'finished'; r.winners = [seats[r.ce.winner]]; r.log = p.name + ' won at cards';
    if (r.stake) { const w = r.players.find(x => x.seat === seats[r.ce.winner]); if (w) endStake(r, w); }
  } else { r.turn = seats[r.ce.turn]; schedule(r); }
}

function lrAuto(r, p) { // one bid or doubt for a bot or an idle player
  if (!r.lr || r.lr.over) return;
  const seats = gp(r).map(x => x.seat).sort((a, b) => a - b);
  const idx = seats.indexOf(p.seat);
  if (idx !== r.lr.turn) return;
  const mv = LR.botMove(r.lr, idx);
  if (!mv) return;
  const out = mv.kind === 'doubt' ? LR.doubt(r.lr, idx) : LR.bid(r.lr, idx, mv.count, mv.face);
  if (out.error) return;
  if (r.lr.over) {
    r.status = 'finished'; r.winners = [seats[r.lr.winner]]; r.log = p.name + ' won at dice';
    if (r.stake) { const w = r.players.find(x => x.seat === seats[r.lr.winner]); if (w) endStake(r, w); }
  } else { r.turn = seats[r.lr.turn]; schedule(r); }
}

function jkAuto(r, p) { // one card for a bot or an idle player
  if (!r.jk || r.jk.over) return;
  const seats = gp(r).map(x => x.seat).sort((a, b) => a - b);
  const idx = seats.indexOf(p.seat);
  if (idx !== r.jk.turn) return;
  const mv = JK.botPlay(r.jk, idx);
  if (!mv) { JK.ensure(r.jk); return; }
  const out = JK.apply(r.jk, idx, mv);
  if (out.error) return;
  if (r.jk.over) {
    r.status = 'finished'; r.winners = [seats[r.jk.winner]]; r.log = p.name + ' won at Jackaroo';
    if (r.stake) { const w = r.players.find(x => x.seat === seats[r.jk.winner]); if (w) endStake(r, w); }
  } else { r.turn = seats[r.jk.turn]; schedule(r); }
}

function schedule(r) { // drive bots / disconnected players
  clearTimeout(r.timer);
  if (r.status !== 'playing') return;
  const p = r.players.find(x => x.seat === r.turn);
  if (!p) return;
  const delay = p.bot ? +(process.env.BOT_MS || 900) : (p.connected ? +(process.env.TURN_MS || 25000) : 3000); // idle or offline humans are auto-played
  r.timer = setTimeout(() => {
    if (r.status !== 'playing') return;
    if (r.type === 'dominoes' && r.dom) { domAuto(r, p); broadcast(r); return; }
    if (r.type === 'jackaroo' && r.jk) { jkAuto(r, p); broadcast(r); return; }
    if (r.type === 'dice' && r.lr) { lrAuto(r, p); broadcast(r); return; }
    if (r.type === 'cards' && r.ce) { ceAuto(r, p); broadcast(r); return; }
    if (r.dice === null) doRoll(r, p);
    else if (r.movable.length) doMove(r, p, G.botChoose(r.pieces, p.seat, r.dice, r.movable));
    broadcast(r);
  }, delay);
}
// ---- language exchange matching ----
const LANGS = ['العربية', 'الدارجة', 'Français', 'English', 'Español', 'Deutsch', 'Türkçe', 'Italiano'];
const INTERESTS = ['كرة القدم', 'موسيقى', 'سفر', 'طبخ', 'ألعاب', 'كتب', 'تقنية', 'دراسة'];
db.langQueue = db.langQueue || [];
function langMatch(u) { // returns a room the user was just matched into, or null
  const now = Date.now();
  const meKey = u.username.toLowerCase();
  db.langQueue = (db.langQueue || []).filter(q => now - q.at < 10 * 60000 && db.users[String(q.username).toLowerCase()]);
  const partner = db.langQueue.find(q => String(q.username).toLowerCase() !== meKey && q.speaks === u.learns && q.learns === u.speaks && !blockedEither(dbUser(q.username), u));
  db.langQueue = db.langQueue.filter(q => String(q.username).toLowerCase() !== meKey);
  if (!partner) { db.langQueue.push({ username: u.username, speaks: u.speaks, learns: u.learns, at: now }); save(); return null; }
  db.langQueue = db.langQueue.filter(q => String(q.username).toLowerCase() !== String(partner.username).toLowerCase());
  const other = dbUser(partner.username);
  if (!other) { db.langQueue.push({ username: u.username, speaks: u.speaks, learns: u.learns, at: now }); save(); return null; }
  const r = createRoom();
  r.type = 'lang'; r.public = false; r.chairs = 8; r.langs = [u.speaks, u.learns];
  const a = addPlayer(r, u.username, false, u); a.chair = 0;
  const b2 = addPlayer(r, other.username, false, other); b2.chair = 1;
  const shared = (u.interests || []).filter(x => (other.interests || []).includes(x));
  r.match = { for: other.username.toLowerCase(), token: b2.token, by: u.username };
  r.chat.push({ name: '🔎', seat: 0, text: 'لقاء جديد: ' + u.username + ' ↔ ' + other.username + (shared.length ? ' · مشترك: ' + shared.join('، ') : ''), at: Date.now() });
  save(); broadcast(r);
  return { room: r, player: a, partner: other.username, shared };
}
// Room skins the host can switch: they only change colour, never behaviour.
const ROOM_STYLES = ['aubergine', 'royal', 'emerald', 'rose'];
const STAKES = [0, 100, 500, 1000, 5000], FEE = 0.1;
// A stake is paid from bought coins first and then from earlier winnings, and each payment remembers
// its split so a refund gives back exactly what was taken. Winnings live in their own pot: they can be
// played and spent inside the app, and they are never bought coins, so no money path can pay them out.
const winningsOf = u => (u && u.winnings) || 0;
function payStake(u, amount) {
  if (!u || (u.coins || 0) + winningsOf(u) < amount) return null;
  const fromCoins = Math.min(u.coins || 0, amount), fromWins = amount - fromCoins;
  u.coins = (u.coins || 0) - fromCoins; u.winnings = winningsOf(u) - fromWins;
  return { fromCoins, fromWins };
}
function escrow(r, acct) { if (!r.stake) return null; if (!acct) return 'login_required_for_stake'; const paid = payStake(acct, r.stake); if (!paid) return 'not_enough_coins'; acct.stakePaid = paid; return null; }
function refund(r, p) { if (r.stake && p.user && !p.bot) { const u = dbUser(p.user); if (!u) return; const paid = u.stakePaid || { fromCoins: r.stake, fromWins: 0 }; u.coins = (u.coins || 0) + paid.fromCoins; u.winnings = winningsOf(u) + paid.fromWins; u.stakePaid = null; } }
function endStake(r, w) {
  const pot = r.stake * gp(r).length, win = Math.floor(pot * (1 - FEE)); db.house = (db.house || 0) + (pot - win);
  const u = dbUser(w.user); if (u) { u.winnings = winningsOf(u) + win; u.stakePaid = null; } r.log = w.name + ' won ' + win + ' 🪙'; r.status = 'finished'; r.dice = null; r.movable = []; awardGame(r); save();
}
// Moderation helpers: room bans and per-user blocks.
const blockedBy = (target, me) => !!(target && me && (target.blocked || []).includes(String(me.username).toLowerCase()));
const blockedEither = (a, b) => blockedBy(a, b) || blockedBy(b, a);
function roomHasBlockOf(r, acct) {
  if (!acct) return false;
  const k = acct.username.toLowerCase();
  return r.players.some(p => p.user && (() => { const u = dbUser(p.user); return u && (u.blocked || []).includes(k); })());
}
// Invite credit: the first room a new account enters through someone's link pays the inviter once.
function creditInvite(acct, ref) {
  if (!acct || !ref) return;
  const key = String(acct.username).toLowerCase();
  const u = db.users[key];
  if (!u || u.invitedBy) return;
  const inv = dbUser(String(ref));
  if (!inv || inv === u || inv.banned) return;
  if (Date.now() - (u.created || 0) > 30 * 864e5) return; // only accounts that are still new
  u.invitedBy = inv.username;
  mintTo(inv, 100);
  (db.invites = db.invites || []).push({ at: Date.now(), inviter: inv.username, invited: u.username });
  save();
}
function addPlayer(r, name, bot, acct, spec) {
  if (!spec && gp(r).length >= 4) return null;
  if (spec && r.players.length >= (r.chairs || 8)) return null;
  const seat = spec ? Array.from({ length: 20 }, (_, i) => i + 4).find(s => !r.players.some(p => p.seat === s)) : SEAT_ORDER.find(s => !r.players.some(p => p.seat === s));
  const p = { token: rid(12), name: acct ? acct.username : String(name || 'Player').slice(0, 16), avatar: acct ? acct.avatar : (bot ? '🤖' : '🙂'), user: acct ? acct.username : null, seat, bot: !!bot, host: r.players.length === 0, spec: !!spec, chair: null, connected: true, finished: false };
  if (p.host) p.chair = 0;
  r.players.push(p); return p;
}

const body = req => new Promise(ok => { let d = ''; req.on('data', c => { d += c; if (d.length > 1e5) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(d || '{}')); } catch { ok({}); } }); });
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };


// Idempotent: a paid order credits coins exactly once. Call only after a provider-verified payment (webhook) or in test mode.
function creditOrder(o) { if (o.status === 'paid') return 0; const u = dbUser(o.user); if (!u) return 0; if (!mintTo(u, o.coins)) return 0; o.status = 'paid'; o.paidAt = Date.now(); save(); return o.coins; }
// Agent wallets. A wallet is a resale stock of coins, never a playing balance.
// It starts at 0 and the ONLY thing that ever adds to it is the owner recording a
// settlement he received from that agent (Moroccan agents pay him by bank transfer,
// agents abroad by PayPal). Selling coins to a player spends from the wallet.
function agentSummary() {
  const S = db.settlements || [], T = db.transfers || [];
  return Object.values(db.users).filter(x => x.agent && x.agent.status === 'approved').map(x => {
    const mine = S.filter(s => s.agent === x.username.toLowerCase() && !s.reversed);
    const sold = T.filter(t => String(t.from).toLowerCase() === x.username.toLowerCase());
    const sum = (a, f) => Math.round(a.reduce((n, s) => n + f(s), 0) * 100) / 100;
    return { username: x.username, contact: x.agent.contact, parent: x.agent.parent || null, by: x.agent.by || 'owner', wallet: x.wallet || 0, banned: !!x.banned,
      coinsSettled: mine.reduce((n, s) => n + s.coins, 0), paidMAD: sum(mine.filter(s => s.currency === 'MAD'), s => s.amount), paidUSD: sum(mine.filter(s => s.currency === 'USD'), s => s.amount),
      coinsSold: sold.reduce((n, t) => n + t.coins, 0), settlements: mine.length, transfers: sold.length };
  });
}
// Notifications. Anything that asks something of a player, or that a player would want to know
// about, is written to his notes: a relationship request, an accepted one, a gift, a prize.
const BONDNAME = { love: 'love ❤️', friend: 'friend 🤝', brother: 'brother 🫂' };
const note = (to, kind, text, from) => {
  if (!to) return;
  E.ensure(to);
  (to.notes = to.notes || []).push({ at: Date.now(), kind, text: String(text || '').slice(0, 160), from: from || null, read: false });
  if (to.notes.length > 100) to.notes = to.notes.slice(-100);
};
// The agent tree. The owner adds and removes agents; an approved agent may add sub-agents under
// himself. Every add and remove is written to the agent log, and the owner can read the whole log.
const isAgent = x => !!(x && x.agent && x.agent.status === 'approved');
const subAgentsOf = name => Object.values(db.users).filter(x => x.agent && x.agent.parent === String(name).toLowerCase() && x.agent.status === 'approved')
  .map(x => ({ username: x.username, contact: x.agent.contact || '', wallet: x.wallet || 0 }));
const agentLog = (by, action, target, parent, extra) => {
  (db.agentLog = db.agentLog || []).push(Object.assign({ at: Date.now(), by, action, target, parent: parent || null }, extra || {}));
  if (db.agentLog.length > 500) db.agentLog = db.agentLog.slice(-500);
};
function makeAgent(name, contact, parent, by) {
  const u = dbUser(name);
  if (!u) return { error: 'user_not_found' };
  if (isAgent(u)) return { error: 'already_agent' };
  if (parent) { const par = dbUser(parent); if (!isAgent(par)) return { error: 'parent_not_agent' }; }
  E.ensure(u);
  u.agent = { status: 'approved', contact: String(contact || '').trim().slice(0, 100) || (u.agent && u.agent.contact) || '', at: Date.now(), parent: parent ? String(parent).toLowerCase() : null, by };
  agentLog(by, 'add', u.username, parent);
  return { ok: true, user: u };
}
function dropAgent(name, by) {
  const u = dbUser(name);
  if (!u || !isAgent(u)) return { error: 'not_an_agent' };
  const parent = u.agent.parent || null;
  u.agent.status = 'removed'; u.agent.removedAt = Date.now(); u.agent.removedBy = by;
  // his sub-agents go with him, and each of those is logged too
  Object.values(db.users).filter(x => x.agent && x.agent.parent === String(name).toLowerCase() && x.agent.status === 'approved')
    .forEach(x => { x.agent.status = 'removed'; x.agent.removedAt = Date.now(); x.agent.removedBy = by; agentLog(by, 'remove', x.username, name); });
  agentLog(by, 'remove', u.username, parent);
  return { ok: true };
}
// Coin supply. The owner sets a ceiling on how many coins can ever be created; while it is
// empty there is no limit. Every place that creates coins from nothing mints through
// mintTo, so nothing can slip past the ceiling. Moving coins between accounts (stakes,
// winnings, gifts, sales) creates nothing and is not counted.
const supply = () => (db.supply = db.supply || { cap: null, issued: 0 });
function burnCoins(n) { n = Math.floor(n) || 0; if (n <= 0) return; const s = supply(); s.issued = Math.max(0, (s.issued || 0) - n); } // coins spent into nothing stop counting against the cap
function mintLeft() { const s = supply(); return (s.cap === null || s.cap === undefined) ? Infinity : Math.max(0, s.cap - (s.issued || 0)); }
function mintTo(u, n, field) { n = Math.floor(n) || 0; if (n <= 0) return true; if (!u) return false; const s = supply(); if ((s.issued || 0) + n > (s.cap === null || s.cap === undefined ? Infinity : s.cap)) return false; E.ensure(u); if (field === 'wallet') u.wallet += n; else u.coins += n; s.issued = (s.issued || 0) + n; return true; }
// The owner's official coin economy. These are constants in the code: no agent, no user and
// no panel field can change them. The one tunable is the buy-back margin the owner sets.
// 1 MAD = 1,000 coins when a user buys, 1 MAD = 2,000 coins when a user sells back,
// and an agent's top-up gets 30% more coins than a user's (1 MAD = 1,300 coins).
const RATE = { buy: 1000, sell: 2000, agentBonus: 1.3 };
const marginPct = () => (typeof db.margin === 'number' ? db.margin : 10);
// Agent prizes: the one automatic credit into an agent's wallet, and it is paid for selling,
// not for settling. The owner sets both thresholds and both prize amounts in the panel; a
// prize counts against the coin supply cap like every other mint. One award per period.
// Agent prize: the one automatic credit into an agent wallet. It is settled once, at the close
// of each calendar month, for the agent who sold the most that month, and it is tiered on his
// monthly sales value in MAD (coins sold / 1,000). Only the highest tier he reached is paid, not
// the sum of tiers. The owner edits every threshold and every amount in the panel, and a prize
// mints through the same counter as everything else, so the supply cap still rules.
const PRIZE_DEFAULTS = { tiers: [
  { mad: 1000, coins: 50000 }, { mad: 10000, coins: 750000 }, { mad: 50000, coins: 4000000 }, { mad: 100000, coins: 10000000 }
] };
const prizeTiers = () => ((db.prizes && Array.isArray(db.prizes.tiers) && db.prizes.tiers.length) ? db.prizes.tiers : PRIZE_DEFAULTS.tiers).slice().sort((a, b) => a.mad - b.mad);
const prizeCfg = () => ({ tiers: prizeTiers() });
const monthKeyOf = d => d.toISOString().slice(0, 7);
const monthStart = key => { const [y, m] = key.split('-').map(Number); return Date.UTC(y, m - 1, 1); };
const nextMonthKey = key => { const [y, m] = key.split('-').map(Number); return monthKeyOf(new Date(Date.UTC(y, m, 1))); };
const prevMonthKey = () => { const d = new Date(); return monthKeyOf(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1))); };
function checkPrizes(periodKey) {
  const key = periodKey || prevMonthKey();
  if (!/^\d{4}-\d{2}$/.test(key)) return [];
  if ((db.prizeAwards || []).some(a => a.period === key)) return []; // settled once per month, never twice
  const start = monthStart(key), end = monthStart(nextMonthKey(key)), sold = {};
  for (const t of db.transfers || []) { const at = t.at || 0; if (at >= start && at < end) { const k = String(t.from).toLowerCase(); sold[k] = (sold[k] || 0) + (t.coins || 0); } }
  const top = Object.entries(sold).sort((a, b) => b[1] - a[1])[0];
  if (!top) return [];
  const a = dbUser(top[0]); if (!a || !a.agent || a.agent.status !== 'approved') return [];
  const mad = top[1] / RATE.buy;
  const tier = prizeTiers().filter(t => t.mad > 0 && mad >= t.mad && t.coins > 0).pop();
  if (!tier) return []; // below the lowest tier: no prize
  if (!mintTo(a, tier.coins, 'wallet')) return []; // the cap rules; it can be settled again once there is room
  const e = { at: Date.now(), period: key, agent: a.username, coins: tier.coins, tierMAD: tier.mad, soldCoins: top[1], soldMAD: Math.round(mad * 100) / 100, wallet: a.wallet };
  (db.prizeAwards = db.prizeAwards || []).push(e); save(); return [e];
}
const yakutRate = () => (typeof db.yakutRate === 'number' ? db.yakutRate : 50); // % of a yakut conversion that comes back as coins
// Relationships are made by sending their dedicated gift: the price is the owner's, and the
// relationship exists the moment the gift is sent. No request and no acceptance.
const BOND_DEFAULT = { love: 100000, friend: 100000, brother: 100000 };
const bondPrices = () => Object.assign({}, BOND_DEFAULT, db.bondPrices || {});
const bondPrice = t => Math.max(0, Math.floor(+(bondPrices()[t] || 0)));
// What a person received, gift by gift, and how much he has spent gifting: the profile card reads both.
// The gift a player can pick right now: the fixed ladder, the multiplier tiles, and the seasonal shelf when it is on.
function seasonShelf() {
  const s = db.season; if (!s || !s.on || !Array.isArray(s.gifts) || !s.gifts.length) return [];
  return s.gifts.map((g, i) => ({ id: 's' + i, name: String(g.name).slice(0, 12), emoji: g.emoji || '🎁', cost: Math.max(1, Math.floor(g.cost) || 1), kind: 'fixed', recvPct: 100, season: s.label || 'season' }));
}
const allGifts = () => E.GIFTS.concat(E.MULT_GIFTS, seasonShelf());
const findGift = id => allGifts().find(g => g.id === id);
function noteGift(to, from, id, cost) {
  if (to) { to.giftsRecv = to.giftsRecv || {}; to.giftsRecv[id] = (to.giftsRecv[id] || 0) + 1; to.giftValue = (to.giftValue || 0) + cost; }
  if (from) from.giftSpent = (from.giftSpent || 0) + cost;
}
// A gift can rarely pay the sender a multiple of its value. The owner sets the chance and the multipliers.
const giftChance = () => (typeof db.giftChance === 'number' ? db.giftChance : 5);
const giftMults = () => (Array.isArray(db.giftMults) && db.giftMults.length ? db.giftMults : [5, 10]);
function rollJackpot(cost) {
  const c = giftChance(); if (!(c > 0) || Math.random() * 100 >= c) return null;
  const list = giftMults(), mult = list[Math.floor(Math.random() * list.length)];
  return { mult, coins: Math.floor(cost) * mult };
}
const yakutRestTo = () => (db.yakutRestTo === 'destroy' ? 'destroy' : 'owner'); // what happens to the part of a conversion the user does not get
const ownerUser = () => ADMINS.map(a => db.users[a]).find(Boolean) || null;
const yakutPerMAD = () => (typeof db.yakutPerMAD === 'number' ? db.yakutPerMAD : RATE.sell); // yakut per 1 MAD when an agent buys yakut from a player
const rateInfo = () => ({ buyCoinsPerMAD: RATE.buy, sellCoinsPerMAD: RATE.sell, agentCoinsPerMAD: Math.round(RATE.buy * RATE.agentBonus), buybackMarginPct: marginPct(), yakutToCoinsPct: yakutRate(), yakutPerMAD: yakutPerMAD(), yakutRestTo: yakutRestTo() });
const mad2 = n => Math.round(n * 100) / 100;
function supplyInfo() { const s = supply(), left = mintLeft(); return { cap: (s.cap === null || s.cap === undefined) ? null : s.cap, issued: s.issued || 0, remaining: left === Infinity ? null : left }; }
function ecoApi(url, b, res) {
  const u = userOf(b.auth); if (!u) return send(res, 403, { error: 'not_logged_in' });
  const A = url.split('/')[3]; const ok = extra => { E.fix(u); save(); return send(res, 200, Object.assign({ ok: true, me: E.me(u) }, extra || {})); };
  const bad = e => send(res, 400, { error: e });
  if (url.startsWith('/api/admin/')) {
    if (!ADMINS.includes(u.username.toLowerCase())) return send(res, 403, { error: 'not_admin' });
    const t = dbUser(b.username);
    if (A === 'delroom') { const c = String(b.code || '').toUpperCase(); if (!rooms.has(c)) return bad('room_not_found'); rooms.get(c).players.forEach(p => refund(rooms.get(c), p)); rooms.delete(c); save(); return send(res, 200, { ok: true, rooms: rooms.size }); }
    if (A === 'users') return send(res, 200, { count: Object.keys(db.users).length, users: Object.values(db.users).map(x => ({ username: x.username, email: x.email || null, phone: x.phone || null, coins: x.coins || 0, wallet: x.wallet || 0, winnings: x.winnings || 0, created: x.created || 0, banned: !!x.banned, admin: ADMINS.includes(x.username.toLowerCase()), test: !!x.testAccount })).sort((a, b) => (b.created || 0) - (a.created || 0)) });
    if (A === 'overview') return send(res, 200, { users: Object.keys(db.users).length, rooms: rooms.size,
      roomList: [...rooms.values()].map(r => ({ code: r.code, type: r.type || 'ludo', status: r.status, players: r.players.length, stake: r.stake || 0, public: !!r.public, idle: Math.round((Date.now() - (r.last || Date.now())) / 60000) })), playing: [...rooms.values()].filter(r => r.status === 'playing').length,
      house: db.house || 0, agentLog: (db.agentLog || []).slice(-100).reverse(), winningsOutstanding: Object.values(db.users).reduce((a, x) => a + ((x.winnings || 0)), 0), pendingAgents: Object.values(db.users).filter(x => x.agent && x.agent.status === 'pending').map(x => ({ username: x.username, contact: x.agent.contact })), agents: agentSummary(), supply: supplyInfo(), rates: rateInfo(), season: (db.season && db.season.on) ? db.season : null, levels: db.levels || E.LEVEL_DEFAULTS, bondPrices: bondPrices(), gifts: { chance: giftChance(), mults: giftMults() }, yakutOutstanding: Object.values(db.users).reduce((a, x) => a + (x.yakut || 0), 0), conversions: (db.conversions || []).slice(-30), buybacks: (db.buybacks || []).slice(-50), prizes: prizeCfg(), prizeAwards: (db.prizeAwards || []).slice(-20), settlements: (db.settlements || []).slice(-60), transfers: (db.transfers || []).slice(-50), exchanges: (db.exchanges || []).slice(-50), invites: (db.invites || []).slice(-50), coinsInCirculation: Object.values(db.users).reduce((a, x) => a + (x.coins || 0) + (x.wallet || 0), 0), reports: db.reports.slice(-100), top: Object.values(db.users).sort((a, b) => (b.wealth || 0) - (a.wealth || 0)).slice(0, 10).map(x => ({ username: x.username, wealth: x.wealth || 0, coins: x.coins || 0, banned: !!x.banned })) });
    if (A === 'settle') { // the owner records money an agent paid him; the only thing that ever credits an agent's wallet
      const a = dbUser(b.agent || b.username); if (!a || !a.agent || a.agent.status !== 'approved') return bad('not_an_agent');
      const cur = String(b.currency || '').toUpperCase(); if (cur !== 'MAD' && cur !== 'USD') return bad('bad_currency');
      const amount = Math.round((+b.amount || 0) * 100) / 100; if (!(amount > 0)) return bad('bad_amount');
      // MAD is priced by the official rate, so the coins can never be typed in by hand.
      // No USD rate has been set, so a USD settlement still takes the coin amount from the owner.
      let coins;
      if (cur === 'MAD') coins = Math.round(amount * RATE.buy * RATE.agentBonus);
      else { coins = Math.floor(+b.coins); if (!(coins >= 1) || coins > 1e9) return bad('bad_coins'); }
      E.ensure(a);
      const s = { id: 'st' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), at: Date.now(), agent: a.username, currency: cur, amount, coins, manualCoins: cur !== 'MAD', ref: String(b.ref || '').trim().slice(0, 80), note: String(b.note || '').trim().slice(0, 200), by: u.username, reversed: false };
      if (!mintTo(a, coins, 'wallet')) return bad('coin_cap_reached');
      (db.settlements = db.settlements || []).push(s); save();
      return send(res, 200, { ok: true, settlement: s, wallet: a.wallet, supply: supplyInfo() });
    }
    if (A === 'unsettle') { // reverses a settlement recorded by mistake; refused if the coins were already sold
      const s = (db.settlements || []).find(x => x.id === String(b.id || '')); if (!s) return bad('not_found'); if (s.reversed) return bad('already_reversed');
      const a = dbUser(s.agent);
      // If the agent's account is gone there is no wallet left to protect: the entry can still be
      // marked reversed so the ledger and the issued count stay true.
      if (a) { E.ensure(a); if (a.wallet < s.coins) return bad('wallet_too_low'); a.wallet -= s.coins; }
      const sp = supply(); sp.issued = Math.max(0, (sp.issued || 0) - s.coins); // the reversed coins are destroyed, so they leave the issued count too
      s.reversed = true; s.reversedAt = Date.now(); s.reversedBy = u.username; save();
      return send(res, 200, { ok: true, settlement: s, wallet: a ? a.wallet : null });
    }
    if (A === 'season') { // the seasonal shelf: its label and its gifts, switched on and off by the owner
      if (b.on === false) { db.season = { on: false }; save(); return send(res, 200, { ok: true, season: { on: false } }); }
      const label = String(b.label || '').trim().slice(0, 24) || 'Season';
      const list = Array.isArray(b.gifts) ? b.gifts : String(b.gifts || '').split(',').map(x => x.trim()).filter(Boolean).map(x => { const [n, c, e] = x.split(':'); return { name: n, cost: +c, emoji: e || '🎁' }; });
      const gifts = list.map(g => ({ name: String(g.name || 'Gift').slice(0, 12), cost: Math.max(1, Math.floor(+g.cost) || 1), emoji: String(g.emoji || '🎁').slice(0, 4) })).slice(0, 8);
      if (!gifts.length) return bad('bad_season');
      db.season = { on: true, label, gifts }; save(); return send(res, 200, { ok: true, season: { on: true, label, gifts } });
    }
    if (A === 'levels') { // the owner sets every threshold of the three scales
      const next = {};
      for (const k of ['support', 'reception', 'play']) {
        const raw = b[k]; if (raw === undefined) { next[k] = (db.levels && db.levels[k]) || E.LEVEL_DEFAULTS[k]; continue; }
        const list = (Array.isArray(raw) ? raw : String(raw).split(/[^0-9]+/)).map(Number).filter(n => n >= 0);
        if (list.length !== 99) return bad('bad_levels');
        for (let i = 1; i < list.length; i++) if (list[i] <= list[i - 1]) return bad('levels_must_climb');
        next[k] = list;
      }
      db.levels = next; E.setLevels(next); save(); return send(res, 200, { ok: true, levels: next });
    }
    if (A === 'bondprices') { // what each relationship gift costs
      const next = Object.assign({}, bondPrices());
      for (const k of ['love', 'friend', 'brother']) if (b[k] !== undefined) { const n = Math.floor(+b[k]); if (!(n >= 0) || n > 1e9) return bad('bad_price'); next[k] = n; }
      db.bondPrices = next; save(); return send(res, 200, { ok: true, bondPrices: bondPrices() });
    }
    if (A === 'giftmult') { // how rare the sender multiplier is, and which multipliers exist
      if (b.chance !== undefined) { const c = +b.chance; if (!(c >= 0) || c > 100) return bad('bad_chance'); db.giftChance = c; }
      if (b.mults !== undefined) { const list = String(b.mults).split(/[^0-9]+/).map(Number).filter(n => n >= 2 && n <= 100).slice(0, 4); if (!list.length) return bad('bad_mults'); db.giftMults = list; }
      save(); return send(res, 200, { ok: true, gifts: { chance: giftChance(), mults: giftMults() } });
    }
    if (A === 'yakutshare') { // destroy the rest of a conversion, or keep it for himself
      const m = String(b.mode || ''); if (m !== 'owner' && m !== 'destroy') return bad('bad_mode');
      db.yakutRestTo = m; save(); return send(res, 200, { ok: true, rates: rateInfo() });
    }
    if (A === 'yakutrate') { // both yakut rates are the owner's: the conversion %, and how much yakut an agent pays 1 MAD for
      if (b.perMAD !== undefined) { const per = Math.floor(+b.perMAD); if (!(per >= 1) || per > 1e6) return bad('bad_rate'); db.yakutPerMAD = per; }
      if (b.pct !== undefined) { const p = Math.floor(+b.pct); if (!(p >= 1) || p > 100) return bad('bad_rate'); db.yakutRate = p; }
      save(); return send(res, 200, { ok: true, rates: rateInfo() });
    }
    if (A === 'prizes') { // the owner edits every threshold and every amount
      const list = Array.isArray(b.tiers) ? b.tiers : null; if (!list || !list.length || list.length > 8) return bad('bad_prize');
      const tiers = [];
      for (const t of list) { const mad = Math.round((+t.mad) * 100) / 100, coins = Math.floor(+t.coins);
        if (!(mad > 0) || mad > 1e9 || !(coins >= 0) || coins > 1e9) return bad('bad_prize');
        tiers.push({ mad, coins }); }
      db.prizes = { tiers }; save(); return send(res, 200, { ok: true, prizes: prizeCfg() });
    }
    if (A === 'prizesrun') return send(res, 200, { ok: true, awarded: checkPrizes(b.month ? String(b.month) : undefined), prizes: prizeCfg(), awards: (db.prizeAwards || []).slice(-20) });
    if (A === 'margin') { // the only part of the economy the owner tunes: his share of a buy-back
      const m = Math.round((+b.margin) * 10) / 10; if (!(m >= 0) || m > 50) return bad('bad_margin');
      db.margin = m; save(); return send(res, 200, { ok: true, rates: rateInfo() });
    }
    if (A === 'cap') { // the owner's ceiling on coins ever created; empty means no limit
      const s = supply(), raw = b.cap;
      if (raw === null || raw === undefined || String(raw).trim() === '') { s.cap = null; save(); return send(res, 200, { ok: true, supply: supplyInfo() }); }
      const n = Math.floor(+raw); if (!(n >= 0) || n > 1e12) return bad('bad_cap');
      s.cap = n; save(); return send(res, 200, { ok: true, supply: supplyInfo() });
    }
    if (!t && A !== 'dismiss' && A !== 'agentlog' && A !== 'dbdemo') return bad('user_not_found');
    if (A === 'ban') { t.banned = !!b.on; if (b.on) for (const k of Object.keys(db.sessions)) if (db.sessions[k] === t.username.toLowerCase()) delete db.sessions[k]; save(); return send(res, 200, { ok: true }); }
    if (A === 'grant') { E.ensure(t); const n = Math.max(-1e12, Math.min(1e12, parseInt(b.coins) || 0)); if (n > 0 && !mintTo(t, n)) return bad('coin_cap_reached'); if (n < 0) { t.coins += n; const sp = supply(); sp.issued = Math.max(0, (sp.issued || 0) + n); } save(); return send(res, 200, { ok: true, coins: t.coins, supply: supplyInfo() }); }
    if (A === 'agent') { E.ensure(t); if (!t.agent) return bad('no_application'); t.agent.status = b.approve ? 'approved' : 'rejected'; agentLog(u.username, b.approve ? 'approve' : 'reject', t.username, t.agent.parent || null); save(); return send(res, 200, { ok: true }); }
    if (A === 'agentadd') { const r2 = makeAgent(b.username, b.contact, b.parent, u.username); if (r2.error) return bad(r2.error); save(); return send(res, 200, { ok: true, agents: agentSummary() }); }
    if (A === 'agentremove') { const r2 = dropAgent(b.username, u.username); if (r2.error) return bad(r2.error); save(); return send(res, 200, { ok: true, agents: agentSummary() }); }
    if (A === 'agentlog') return send(res, 200, { ok: true, log: (db.agentLog || []).slice(-200).reverse() });
    if (A === 'dbdemo') { // give the demo its own database, a copy of this one, and report what moved
      return store.cloneTo(process.env.DEMO_DB_NAME || 'ludo_demo')
        .then(r2 => r2.error ? bad(r2.error) : send(res, 200, Object.assign({ ok: true }, r2, { now: store.status() })))
        .catch(e => send(res, 500, { error: 'clone_failed', detail: e.message }));
    }
    if (A === 'dismiss') { db.reports.splice(parseInt(b.index), 1); save(); return send(res, 200, { ok: true }); }
    if (A === 'deluser') { // removes the account, its sessions, its room seats, and every reference to it
      if (t.agent && t.agent.status === 'approved' && (t.wallet || 0) > 0 && !b.force) return bad('wallet_not_empty'); // deleting him would destroy coins the owner paid for
      const key = t.username.toLowerCase();
      for (const k of Object.keys(db.sessions)) if (db.sessions[k] === key) delete db.sessions[k];
      for (const [c, r] of rooms) { r.players = r.players.filter(p => String(p.user || '').toLowerCase() !== key); if (!r.players.some(p => !p.bot)) rooms.delete(c); }
      for (const other of Object.values(db.users)) { // no dangling names in friends, bonds or CP
        if (other === t) continue;
        other.friends = (other.friends || []).filter(f => String(f).toLowerCase() !== key);
        other.bonds = (other.bonds || []).filter(b => String(b.with).toLowerCase() !== key);
        other.bondReq = (other.bondReq || []).filter(q => String(q.from).toLowerCase() !== key);
        other.cpReq = (other.cpReq || []).filter(n => String(n).toLowerCase() !== key);
        if (String(other.cp || '').toLowerCase() === key) other.cp = null;
      }
      delete db.users[key]; save(); return send(res, 200, { ok: true, users: Object.keys(db.users).length });
    }
    return bad('unknown');
  }
  if (A === 'me') return ok({ gifts: allGifts(), categories: E.CATEGORIES, wheel: { slices: WHEEL.SLICES, rtp: WHEEL.RTP, stakes: WHEEL.STAKES }, season: (db.season && db.season.on) ? { label: db.season.label } : null, shop: E.SHOP, vipTiers: E.VIP, packs: E.PACKS, isAdmin: ADMINS.includes(u.username.toLowerCase()), yakutToCoinsPct: yakutRate(), bondPrices: bondPrices() });
  if (A === 'wheel') { // one stake, one spin: the seed is fresh every round and the slice is a function of it
    const stake = Math.floor(+b.stake || 0); if (!WHEEL.STAKES.includes(stake)) return bad('bad_stake');
    const paid = payStake(u, stake); if (!paid) return bad('not_enough_coins');
    const seed = WHEEL.newSeed(), out = WHEEL.spin(seed), win = Math.floor(stake * out.mult);
    if (win > 0) u.winnings = winningsOf(u) + win;
    db.house = (db.house || 0) + stake - win;
    (db.wheelLog = db.wheelLog || []).push({ at: Date.now(), user: u.username, stake, index: out.index, mult: out.mult, win, seed, hash: out.hash });
    if (db.wheelLog.length > 300) db.wheelLog = db.wheelLog.slice(-300);
    const mine = [...rooms.values()].filter(x => x.players.some(pp => pp.user && pp.user.toLowerCase() === u.username.toLowerCase()));
    const stamp = (x) => Math.max(0, ...x.players.map(pp => pp.pollAt || 0));
    const inRoom = mine.sort((a, b) => stamp(b) - stamp(a))[0]; // the room the player is actually sitting in
    if (inRoom) { inRoom.chat.push({ name: 'Wheel:', seat: 0, text: u.username + (win > 0 ? ' spun x' + out.mult + ' and won ' + win + ' coins' : ' spun and got nothing'), at: Date.now() }); if (inRoom.chat.length > 80) inRoom.chat.shift(); broadcast(inRoom); }
    save();
    return ok({ wheel: { stake, index: out.index, mult: out.mult, win, seed, hash: out.hash, slices: WHEEL.SLICES, rtp: WHEEL.RTP }, history: db.wheelLog.filter(x => x.user === u.username).slice(-10).reverse() });
  }
  if (A === 'daily') {
    if (u.lastDaily === E.day()) return bad('already_claimed');
    const y = new Date(Date.now() - 864e5).toISOString().slice(0, 10); u.streak = u.lastDaily === y ? u.streak + 1 : 1; u.lastDaily = E.day();
    const v = E.vipLvl(u), reward = Math.round((50 + Math.min(u.streak, 7) * 10) * (1 + 0.5 * v)); if (!mintTo(u, reward)) return bad('coin_cap_reached'); E.addXp(u, 5); return ok({ reward });
  }
  if (A === 'task') { const t = E.TASKS.find(x => x.id === b.task); if (!t || u.tasks.claimed.includes(t.id) || u.tasks[t.key] < t.need) return bad('not_ready'); u.tasks.claimed.push(t.id); if (!mintTo(u, t.reward)) return bad('coin_cap_reached'); return ok({ reward: t.reward }); }
  if (A === 'buy') { const it = E.SHOP.find(x => x.id === b.item); if (!it) return bad('no_item'); if (u.inv.includes(it.id)) return bad('owned'); if (u.coins < it.cost) return bad('not_enough_coins'); u.coins -= it.cost; u.wealth += it.cost; u.inv.push(it.id); return ok(); }
  if (A === 'equip') { const it = E.SHOP.find(x => x.id === b.item); const type = it ? it.type : b.type; if (!['theme', 'frame', 'bubble'].includes(type)) return bad('bad_type');
    if (it && !u.inv.includes(it.id)) return bad('not_owned'); u.eq[type] = it ? it.id : null; if (type === 'theme' && !it) u.eq.theme = 'theme_classic'; return ok(); }
  if (A === 'vip') { const t = E.VIP.find(x => x.lvl === b.lvl); if (!t) return bad('no_tier'); if (t.lvl < E.vipLvl(u)) return bad('lower_than_current'); if (u.coins < t.cost) return bad('not_enough_coins');
    u.coins -= t.cost; u.wealth += t.cost; u.vip = { lvl: t.lvl, until: Math.max(Date.now(), u.vip.until || 0) + 30 * 864e5 }; u.stats.vipBought++; return ok(); }
  if (A === 'bondgift') { // the relationship gift: sending it creates the relationship
    const type = String(b.type || ''); const t = dbUser(b.username);
    if (!BOND_DEFAULT[type]) return bad('bad_type');
    if (!t || t === u) return bad('user_not_found');
    if (blockedEither(t, u)) return bad('blocked');
    E.ensure(t);
    if (u.bonds.some(x => String(x.with).toLowerCase() === t.username.toLowerCase())) return bad('already_bonded');
    if (u.bonds.length >= 6 || t.bonds.length >= 6) return bad('too_many_bonds');
    if (type === 'love' && (u.bonds.some(x => x.type === 'love') || t.bonds.some(x => x.type === 'love'))) return bad('already_has_love_bond');
    const price = bondPrice(type); if (!(price > 0)) return bad('bad_price');
    if (u.coins < price) return bad('not_enough_coins');
    u.coins -= price; u.wealth += price; u.stats.giftsSent++; u.tasks.gifts++; E.addXp(u, Math.ceil(price / 20)); burnCoins(price);
    t.yakut += price; // the same gift path: the receiver gets the value in yakut
    noteGift(t, u, 'bond_' + type, price);
    note(t, 'bond', u.username + ' made you ' + (BONDNAME[type] || type), u.username); // the other person hears about it
    t.charm += Math.floor(price * 0.7); t.diamonds += Math.floor(price * 0.7);
    const since = Date.now();
    u.bonds.push({ with: t.username, type, since }); t.bonds.push({ with: u.username, type, since });
    const jp = rollJackpot(price); let jackpot = 0, mult = 0;
    if (jp && mintTo(u, jp.coins)) { jackpot = jp.coins; mult = jp.mult; }
    (db.bondGifts = db.bondGifts || []).push({ at: since, from: u.username, to: t.username, type, price, jackpot });
    E.medals(t); E.medals(u); save();
    return ok({ ok: true, type, with: t.username, price, jackpot, mult, bonds: u.bonds });
  }
  if (A === 'bond') {
    const TYPES = ['brother', 'friend', 'love']; const t = dbUser(b.username); const op = b.op;
    if (op === 'propose') return bad('use_bond_gift');
    if (op === 'propose_old') { if (!t || t === u) return bad('user_not_found'); if (blockedEither(t, u)) return bad('blocked'); E.ensure(t); if (!TYPES.includes(b.type)) return bad('bad_type');
      if (u.bonds.some(x => x.with === t.username)) return bad('already_bonded'); if (t.bondReq.some(x => x.from === u.username)) return bad('already_sent');
      if (u.bonds.length >= 6 || t.bonds.length >= 6) return bad('too_many_bonds'); if (b.type === 'love' && (u.bonds.some(x => x.type === 'love') || t.bonds.some(x => x.type === 'love'))) return bad('already_has_love_bond');
      t.bondReq.push({ from: u.username, type: b.type }); note(t, 'bond', u.username + ' asks to be your ' + (BONDNAME[b.type] || b.type), u.username); return ok(); }
    if (op === 'accept' || op === 'decline') { const q = u.bondReq.find(x => x.from === b.username); if (!q) return bad('no_request'); { const f = dbUser(q.from); if (f) note(f, 'bond', op === 'accept' ? u.username + ' accepted your ' + (BONDNAME[q.type] || q.type) : u.username + ' declined your ' + (BONDNAME[q.type] || q.type), u.username); } u.bondReq = u.bondReq.filter(x => x !== q); const f = dbUser(q.from);
      if (op === 'accept' && f) { E.ensure(f); if (u.bonds.some(x => x.with === f.username) || (q.type === 'love' && (u.bonds.some(x => x.type === 'love') || f.bonds.some(x => x.type === 'love')))) return ok(); const since = Date.now(); u.bonds.push({ with: f.username, type: q.type, since }); f.bonds.push({ with: u.username, type: q.type, since }); }
      return ok(); }
    if (op === 'remove') { u.bonds = u.bonds.filter(x => x.with !== b.username); if (t) { E.ensure(t); t.bonds = t.bonds.filter(x => x.with !== u.username); } return ok(); }
    return bad('bad_op');
  }
  if (A === 'cp') {
    const t = dbUser(b.username);
    if (A === 'delroom') { const c = String(b.code || '').toUpperCase(); if (!rooms.has(c)) return bad('room_not_found'); rooms.get(c).players.forEach(p => refund(rooms.get(c), p)); rooms.delete(c); save(); return send(res, 200, { ok: true, rooms: rooms.size }); }
    if (b.op === 'propose') { if (!t || t === u) return bad('user_not_found'); if (blockedEither(t, u)) return bad('blocked'); if (u.cp || t.cp) return bad('already_paired'); if (u.coins < 520) return bad('not_enough_coins');
      E.ensure(t); if (t.cpReq.includes(u.username)) return bad('already_sent'); u.coins -= 520; t.cpReq.push(u.username); return ok(); }
    if (b.op === 'accept' || b.op === 'decline') { const f = dbUser(b.username); if (!f || !u.cpReq.includes(f.username)) return bad('no_request'); u.cpReq = u.cpReq.filter(x => x !== f.username);
      if (b.op === 'decline' || u.cp || f.cp) { f.coins += 520; return ok(); } u.cp = f.username; f.cp = u.username; return ok(); }
    if (b.op === 'break') { if (!u.cp) return bad('no_partner'); const f = dbUser(u.cp); if (f) f.cp = null; u.cp = null; return ok(); }
    return bad('bad_op');
  }
  if (A === 'giftuser') { // send a gift to any account, outside a room; sending to yourself is allowed
    const t = dbUser(b.username);
    if (!t) return bad('user_not_found');
    if (blockedEither(t, u)) return bad('blocked');
    const g = findGift(b.gift);
    if (!g) return bad('no_gift');
    const qty = Math.max(1, Math.min(99, parseInt(b.qty) || 1));
    const cost = g.cost * qty;
    if ((u.coins || 0) + winningsOf(u) < cost) return bad('not_enough_coins');
    E.ensure(t);
    { const paid = payStake(u, cost); if (!paid) return bad('not_enough_coins'); } u.wealth += cost; u.stats.giftsSent++; u.tasks.gifts++; E.addXp(u, Math.ceil(cost / 20)); burnCoins(cost);
    const recv = Math.floor(cost * (g.recvPct || 100) / 100);
    t.yakut += recv; // fixed gifts pay the full value, multiplier tiles pay their stated fraction
    noteGift(t, u, g.id, recv);
    const dia = Math.floor(cost * 0.7);
    t.charm += dia; t.diamonds += dia; E.medals(t); E.medals(u); E.fix(u);
    const jp = rollJackpot(cost); let jackpot = 0, mult = 0;
    if (jp && mintTo(u, jp.coins)) { jackpot = jp.coins; mult = jp.mult; }
    save();
    return ok({ to: t.username, gift: g.id, diamonds: dia, jackpot, mult });
  }
  if (A === 'yakut') { // the holder turns yakut into coins; the owner's rate keeps the rest, which is destroyed
    const n = Math.floor(+b.amount); if (!(n >= 1)) return bad('bad_amount');
    if ((u.yakut || 0) < n) return bad('not_enough_yakut');
    const pct = yakutRate(), coins = Math.floor(n * pct / 100);
    if (coins < 1) return bad('amount_too_small');
    if (!mintTo(u, coins)) return bad('coin_cap_reached');
    u.yakut -= n; const rest = n - coins, mode = yakutRestTo(); let toOwner = 0;
    // The part the user does not get goes to the owner's own balance by default; the owner can
    // switch it to being destroyed instead. Either way the supply counter follows the truth.
    if (mode === 'owner') { const ow = ownerUser(); if (ow && mintTo(ow, rest)) toOwner = rest; else burnCoins(0); }
    const burned = rest - toOwner;
    (db.conversions = db.conversions || []).push({ at: Date.now(), user: u.username, yakut: n, coins, toOwner, burned, pct, mode });
    save(); return ok({ yakut: u.yakut, coins, toOwner, burned, pct, supply: supplyInfo() });
  }
  if (A === 'notes') {
    const list = (u.notes || []).slice(-40).reverse();
    if (b.read) { (u.notes || []).forEach(n => { n.read = true; }); save(); }
    return ok({ notes: list, unread: (u.notes || []).filter(n => !n.read).length });
  }
  if (A === 'top') {
    const all = Object.values(db.users).filter(x => !x.banned && !(x.agent && x.agent.status === 'approved'));
    const key = u.username.toLowerCase();
    const board = f => {
      const rows = all.map(x => ({ username: x.username, avatar: x.avatar, value: f(x) || 0 })).sort((a, b) => b.value - a.value);
      const at = rows.findIndex(r => String(r.username).toLowerCase() === key);
      return { rows: rows.slice(0, 10), me: at >= 0 ? { rank: at + 1, value: rows[at].value, of: rows.length } : null };
    };
    return send(res, 200, {
      charm: board(x => x.charm), wealth: board(x => x.wealth), coins: board(x => x.coins),
      yakut: board(x => x.yakut), gifts: board(x => (x.stats || {}).giftsSent),
      won: board(x => x.winnings), games: board(x => (x.stats || {}).played)
    });
  }
  if (A === 'agents') { const key = u.username.toLowerCase(); const approved = isAgent(u);
    return send(res, 200, { agents: Object.values(db.users).filter(x => x.agent && x.agent.status === 'approved' && !x.banned).map(x => ({ username: x.username, avatar: x.avatar, contact: x.agent.contact })), me: E.me(u), mine: u.agent ? Object.assign({}, u.agent, { wallet: u.wallet || 0 }) : null, exchange: process.env.ALLOW_DIAMOND_EXCHANGE === '1',
      subagents: approved ? subAgentsOf(u.username) : [], myLog: (db.agentLog || []).filter(x => String(x.target).toLowerCase() === key || String(x.parent || '').toLowerCase() === key || String(x.by).toLowerCase() === key).slice(-30).reverse(),
      rates: rateInfo(), history: approved ? { wallet: u.wallet || 0, yakut: u.yakut || 0, buybacks: (db.buybacks || []).filter(x => String(x.agent).toLowerCase() === key).slice(-20).reverse(), settlements: (db.settlements || []).filter(s => String(s.agent).toLowerCase() === key).slice(-20).reverse(), transfers: (db.transfers || []).filter(s => String(s.from).toLowerCase() === key).slice(-20).reverse() } : null }); }
  if (A === 'exchange') { // OFF by default. Gift earnings (diamonds) only, never coins or stake winnings. Cash is settled outside the app.
    if (process.env.ALLOW_DIAMOND_EXCHANGE !== '1') return bad('exchange_disabled');
    const t = dbUser(b.agent), n = Math.floor(+b.diamonds); if (!t || !t.agent || t.agent.status !== 'approved' || t === u) return bad('bad_target'); if (!(n >= 1) || u.diamonds < n) return bad('not_enough_diamonds');
    u.diamonds -= n; E.ensure(t).diamonds += n; (db.exchanges = db.exchanges || []).push({ at: Date.now(), from: u.username, agent: t.username, diamonds: n }); return ok();
  }
  if (A === 'subagent') { // an agent adds or removes sub-agents under himself; a sub-agent cannot add more
    const meA = u.agent;
    if (!isAgent(u)) return bad('not_an_agent');
    if (meA.parent) return bad('sub_agents_cannot_add');
    const act = String(b.action || 'add');
    if (act === 'add') { const r2 = makeAgent(b.username, b.contact, u.username, u.username); if (r2.error) return bad(r2.error); save(); return ok({ subagents: subAgentsOf(u.username) }); }
    if (act === 'remove') { const t = dbUser(b.username); if (!t || !isAgent(t) || t.agent.parent !== u.username.toLowerCase()) return bad('not_your_subagent'); const r2 = dropAgent(t.username, u.username); if (r2.error) return bad(r2.error); save(); return ok({ subagents: subAgentsOf(u.username) }); }
    return bad('bad_action');
  }
  if (A === 'agentapply') { if (u.agent && u.agent.status !== 'rejected') return bad('already_applied'); const ct = String(b.contact || '').trim().slice(0, 100); if (ct.length < 3) return bad('contact_required'); u.agent = { status: 'pending', contact: ct, at: Date.now() }; return ok(); }
  if (A === 'subgrant') { // an agent passes coins from his own wallet to an agent under him
    const t = dbUser(b.username), n = Math.floor(+b.coins);
    if (!isAgent(u)) return bad('agents_only');
    if (!t || t === u) return bad('bad_target');
    if (!(n >= 1)) return bad('bad_amount');
    if (!isAgent(t) || t.agent.parent !== u.username.toLowerCase()) return bad('not_your_subagent');
    if ((u.wallet || 0) < n) return bad('not_enough_wallet_coins');
    E.ensure(t); u.wallet -= n; t.wallet = (t.wallet || 0) + n; E.fix(u);
    agentLog(u.username, 'coins', t.username, u.username, { coins: n });
    (db.subgrants = db.subgrants || []).push({ at: Date.now(), from: u.username, to: t.username, coins: n, walletAfter: u.wallet });
    save();
    return ok({ to: t.username, coins: n, wallet: u.wallet, subagents: subAgentsOf(u.username) });
  }
  if (A === 'transfer') { // agents sell coins to users; money changes hands outside the app. The app never moves or pays real money.
    const t = dbUser(b.to), n = Math.floor(+b.coins); const isAgent = x => x.agent && x.agent.status === 'approved';
    if (!t || t === u) return bad('bad_target'); if (!(n >= 1)) return bad('bad_amount');
    if (!isAgent(u)) return bad('agents_only');
    // Paid for out of the agent's wallet, never out of his playing balance: a wallet only
    // ever holds coins the owner recorded a settlement for.
    if ((u.wallet || 0) < n) return bad('not_enough_wallet_coins');
    E.ensure(t); u.wallet -= n; t.coins += n; E.fix(u);
    (db.transfers = db.transfers || []).push({ at: Date.now(), from: u.username, to: t.username, coins: n, officialMAD: mad2(n / RATE.buy), walletAfter: u.wallet, by: 'agent' });
    save(); return ok();
  }
  if (A === 'sellback') return bad('coin_buyback_disabled'); // coins are bought and spent inside the app; they never come back out as money
  if (A === 'yakutback') { // the only money exit: an agent buys yakut from a player, at the owner's rate, minus the owner's margin
    const t = dbUser(b.username || b.from), n = Math.floor(+(b.yakut || b.amount)); const isAgent = x => x.agent && x.agent.status === 'approved';
    if (!isAgent(u)) return bad('agents_only');
    if (!t || t === u) return bad('bad_target');
    if (!(n >= 1)) return bad('bad_amount');
    E.ensure(t); if ((t.yakut || 0) < n) return bad('not_enough_yakut');
    const gross = mad2(n / yakutPerMAD()), m = marginPct();
    const cut = mad2(gross * m / 100), payout = mad2(gross - cut);
    t.yakut -= n; u.yakut = (u.yakut || 0) + n; // he holds the yakut he paid for; he can convert it to coins at the owner's rate
    const e = { at: Date.now(), agent: u.username, user: t.username, yakut: n, grossMAD: gross, marginPct: m, cutMAD: cut, payoutMAD: payout };
    (db.buybacks = db.buybacks || []).push(e); save();
    return ok({ yakutback: e, yakut: u.yakut });
  }
  if (A === 'checkout') { // creates a pending order; a payment provider must confirm it. Nothing is charged here.
    const pk = E.PACKS.find(x => x.id === b.pack); if (!pk) return bad('no_pack');
    const provider = process.env.PAYMENT_PROVIDER || (process.env.PAYMENTS_TEST === '1' ? 'test' : 'none');
    if (provider === 'none') return bad('payments_not_connected');
    const o = { id: rid(8), user: u.username, pack: pk.id, coins: pk.coins, usd: pk.usd, provider, status: 'pending', at: Date.now() }; (db.orders = db.orders || []).push(o); save();
    if (provider === 'test') return ok({ order: o.id, provider: 'test' });
    return bad('provider_not_implemented'); // wire createCheckout(o) for paypal/stripe/cmi here and return {checkoutUrl}
  }
  if (A === 'testpay') { if (process.env.PAYMENTS_TEST !== '1') return bad('disabled'); const o = (db.orders || []).find(x => x.id === b.order && x.user === u.username); if (!o) return bad('no_order'); return ok({ credited: creditOrder(o) }); }
  if (A === 'orders') return send(res, 200, { orders: (db.orders || []).filter(o => o.user === u.username).slice(-20) });
  return bad('unknown');
}

// ---- Sign-in by email code, phone code (SMS) and Facebook ----
const codes = new Map(); // key -> {hash, exp, tries, last}
const sha = x => crypto.createHash('sha256').update(String(x)).digest('hex');
const DEV = process.env.DEV_CODES === '1';
async function sendMail(to, code) {
  const k = process.env.BREVO_KEY; if (process.env.MAIL_PROVIDER === 'brevo' && k) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', { method: 'POST', headers: { 'api-key': k, 'content-type': 'application/json' }, body: JSON.stringify({ sender: { email: process.env.MAIL_FROM, name: 'Ludo' }, to: [{ email: to }], subject: 'Your Ludo code: ' + code, textContent: 'Your code is ' + code + ' (valid 10 minutes).' }) });
    return r.ok; }
  return false;
}
async function sendSms(to, code) {
  if (process.env.SMS_PROVIDER === 'twilio' && process.env.TWILIO_SID) {
    const r = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + process.env.TWILIO_SID + '/Messages.json', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(process.env.TWILIO_SID + ':' + process.env.TWILIO_TOKEN).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM, Body: 'Your Ludo code: ' + code }) });
    return r.ok; }
  return false;
}
const normEmail = e => String(e || '').trim().toLowerCase();
const okEmail = e => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);
const normPhone = p => { p = String(p || '').replace(/[\s\-().]/g, ''); if (p.startsWith('00')) p = '+' + p.slice(2); return p; };
const okPhone = p => /^\+[1-9]\d{6,14}$/.test(p); // E.164: every country code worldwide
function findBy(field, v) { return Object.values(db.users).find(u => u[field] === v); }
function newSession(u) { const tok = rid(16); db.sessions[tok] = u.username.toLowerCase(); save(); return { auth: tok, username: u.username, avatar: u.avatar }; }
function createAcct(username, avatar, extra) {
  const un = String(username || '').trim().slice(0, 16);
  if (!/^[\w\u0600-\u06FF]{3,16}$/.test(un)) return { error: 'bad_username' }; if (db.users[un.toLowerCase()]) return { error: 'username_taken' };
  const u = db.users[un.toLowerCase()] = Object.assign({ username: un, salt: rid(8), pw: null, avatar: String(avatar || '🙂').slice(0, 4), friends: [], created: Date.now() }, extra); E.ensure(u); return { u };
}
async function authApi(url, b, res) {
  const A = url.split('/')[3], kind = url.split('/')[4];
  if (A === 'config') return send(res, 200, { facebook: AUTH_ON.facebook ? (process.env.FB_APP_ID || null) : null, email: true, phone: AUTH_ON.phone, only: 'email', test: String(process.env.AUTH_TEST || '') === '1' });
  if (A === 'test') { // no on-screen entry: only with AUTH_TEST=1, or the owner's private key
    const keyOk = !!(process.env.ADMIN_KEY && String(b.key || '') === process.env.ADMIN_KEY);
    if (!keyOk && String(process.env.AUTH_TEST || '') !== '1') return send(res, 403, { error: 'test_login_off' });
    const name = b.admin ? 'ayoub' : 'tester' + crypto.randomInt(1000, 10000); let u = db.users[name];
    if (!u) { const c = createAcct(name, b.admin ? '👑' : '🙂', { testAccount: true }); u = c.u; u.coins = 3000; }
    return send(res, 200, newSession(u));
  }
  if (A === 'facebook') {
    if (!AUTH_ON.facebook) return send(res, 403, { error: 'facebook_off' });
    if (!process.env.FB_APP_ID || !process.env.FB_APP_SECRET) return send(res, 501, { error: 'facebook_not_configured' });
    try {
      const tk = encodeURIComponent(String(b.accessToken || ''));
      const dbg = await (await fetch('https://graph.facebook.com/debug_token?input_token=' + tk + '&access_token=' + process.env.FB_APP_ID + '|' + process.env.FB_APP_SECRET)).json();
      if (!dbg.data || !dbg.data.is_valid || dbg.data.app_id !== process.env.FB_APP_ID) return send(res, 403, { error: 'facebook_token_invalid' });
      const fb = dbg.data.user_id; let u = findBy('fb', fb);
      if (!u) { const c = createAcct(b.username, b.avatar, { fb }); if (c.error) return send(res, 400, { error: c.error, needUsername: true }); u = c.u; }
      if (u.banned) return send(res, 403, { error: 'banned' });
      return send(res, 200, newSession(u));
    } catch { return send(res, 502, { error: 'facebook_unreachable' }); }
  }
  if (kind !== 'email' && kind !== 'phone') return send(res, 404, { error: 'unknown' });
  if (kind === 'phone' && !AUTH_ON.phone) return send(res, 403, { error: 'phone_signup_off' });
  const target = kind === 'email' ? normEmail(b.target) : normPhone(b.target);
  if (kind === 'email' ? !okEmail(target) : !okPhone(target)) return send(res, 400, { error: kind === 'email' ? 'bad_email' : 'bad_phone' });
  const key = kind + ':' + target;
  if (A === 'start') {
    const old = codes.get(key); if (old && Date.now() - old.last < 30000) return send(res, 429, { error: 'wait_30s' });
    const code = String(crypto.randomInt(100000, 1000000));
    const sent = kind === 'email' ? await sendMail(target, code) : await sendSms(target, code);
    if (!sent && !DEV) return send(res, 501, { error: kind + '_provider_not_configured' });
    codes.set(key, { hash: sha(code), exp: Date.now() + 600000, tries: 0, last: Date.now() });
    return send(res, 200, { ok: true, devCode: DEV ? code : undefined, exists: !!findBy(kind, target) });
  }
  if (A === 'verify') {
    const c = codes.get(key); if (!c || c.exp < Date.now() || c.tries >= 5) return send(res, 400, { error: 'code_expired' });
    c.tries++; if (sha(String(b.code || '').trim()) !== c.hash) return send(res, 400, { error: 'wrong_code' });
    let u = findBy(kind, target);
    if (!u) { const cr = createAcct(b.username, b.avatar, { [kind]: target }); if (cr.error) return send(res, 400, { error: cr.error, needUsername: true }); u = cr.u; }
    if (u.banned) return send(res, 403, { error: 'banned' });
    codes.delete(key); return send(res, 200, newSession(u));
  }
  return send(res, 404, { error: 'unknown' });
}

async function api(req, res, url) {
  const b = await body(req);
  if (url === '/api/register' || url === '/api/login') {
    const un = String(b.username || '').trim().slice(0, 16), pw = String(b.password || '');
    if (!/^[\w\u0600-\u06FF]{3,16}$/.test(un) || pw.length < 4) return send(res, 400, { error: 'bad_username_or_password' });
    const key = un.toLowerCase(); let u = db.users[key];
    if (url === '/api/register') {
      if (String(process.env.AUTH_USERNAME_SIGNUP || '') !== '1') return send(res, 403, { error: 'email_signup_only' });
      if (u) return send(res, 400, { error: 'username_taken' });
      const salt = rid(8); u = db.users[key] = { username: un, salt, pw: hash(pw, salt), avatar: String(b.avatar || '🙂').slice(0, 4), friends: [], created: Date.now() }; E.ensure(u); u.coins = 0;
      if (!mintTo(u, 500)) { delete db.users[key]; return send(res, 400, { error: 'coin_cap_reached' }); } // the 500 welcome coins are minted too
    } else if (!u || !u.pw || hash(pw, u.salt) !== u.pw) return send(res, 403, { error: 'wrong_login' });
    else if (u.banned) return send(res, 403, { error: 'banned' });
    const tok = rid(16); db.sessions[tok] = key; save();
    return send(res, 200, { auth: tok, username: u.username, avatar: u.avatar });
  }
  if (url.startsWith('/api/auth/')) return authApi(url, b, res);
  if (url.startsWith('/api/webhook/')) return send(res, 501, { error: 'webhook_not_implemented' }); // verify provider signature, then creditOrder(order)
  if (url.startsWith('/api/eco/') || url.startsWith('/api/admin/')) return ecoApi(url, b, res);
  if (url === '/api/lang/prefs') {
    const u = userOf(b.auth);
    if (!u) return send(res, 403, { error: 'not_logged_in' });
    const speaks = String(b.speaks || '').trim(), learns = String(b.learns || '').trim();
    if (!LANGS.includes(speaks) || !LANGS.includes(learns)) return send(res, 400, { error: 'bad_language' });
    if (speaks === learns) return send(res, 400, { error: 'pick_two_different_languages' });
    u.speaks = speaks; u.learns = learns;
    u.interests = Array.isArray(b.interests) ? b.interests.filter(x => INTERESTS.includes(x)).slice(0, 8) : (u.interests || []);
    save();
    return send(res, 200, { ok: true, speaks, learns, interests: u.interests, languages: LANGS, allInterests: INTERESTS });
  }
  if (url === '/api/lang/find') {
    const u = userOf(b.auth);
    if (!u) return send(res, 403, { error: 'not_logged_in' });
    if (!u.speaks || !u.learns) return send(res, 400, { error: 'set_prefs_first' });
    const hit = langMatch(u);
    if (hit) return send(res, 200, { matched: true, code: hit.room.code, token: hit.player.token, partner: hit.partner, shared: hit.shared, langs: hit.room.langs });
    return send(res, 200, { waiting: true, queue: db.langQueue.length, langs: [u.speaks, u.learns] });
  }
  if (url === '/api/lang/status') {
    const u = userOf(b.auth);
    if (!u) return send(res, 403, { error: 'not_logged_in' });
    const key = u.username.toLowerCase();
    for (const r of rooms.values()) {
      if (r.match && r.match.for === key && r.status !== 'finished') return send(res, 200, { matched: true, code: r.code, token: r.match.token, partner: r.match.by, langs: r.langs });
    }
    const q = (db.langQueue || []).find(x => String(x.username).toLowerCase() === key);
    return send(res, 200, { waiting: !!q, queue: (db.langQueue || []).length });
  }
  if (url === '/api/lang/cancel') {
    const u = userOf(b.auth);
    if (!u) return send(res, 403, { error: 'not_logged_in' });
    const key = u.username.toLowerCase();
    db.langQueue = (db.langQueue || []).filter(x => String(x.username).toLowerCase() !== key);
    save();
    return send(res, 200, { ok: true });
  }
  if (url === '/api/rooms') return send(res, 200, { rooms: [...rooms.values()].filter(r => r.public && r.players.length < (r.chairs || 8)).map(r => ({ code: r.code, type: r.type || 'ludo', langs: r.langs || null, host: r.players[0] && r.players[0].name, players: r.players.length, playing: r.status !== 'lobby', stake: r.stake })) });
  if (url === '/api/me') { const u = userOf(b.auth); if (!u) return send(res, 403, { error: 'not_logged_in' });
    const online = new Set(); for (const r of rooms.values()) r.players.forEach(p => { if (p.user && p.connected) online.add(p.user.toLowerCase()); });
    const inRoom = {}; for (const r of rooms.values()) r.players.forEach(p => { if (p.user && p.connected && r.status === 'lobby') inRoom[p.user.toLowerCase()] = r.code; });
    u.friends = u.friends.filter(f => !!db.users[String(f).toLowerCase()]); // never show a deleted account
    return send(res, 200, { username: u.username, avatar: u.avatar, friends: u.friends.map(f => { const fu = db.users[f.toLowerCase()]; return { username: f, avatar: fu ? fu.avatar : '🙂', online: online.has(f.toLowerCase()), room: inRoom[f.toLowerCase()] || null }; }) }); }
  if (url === '/api/block') {
    const u = userOf(b.auth);
    if (!u) return send(res, 403, { error: 'not_logged_in' });
    const t = dbUser(b.username);
    if (!t || t === u) return send(res, 400, { error: 'user_not_found' });
    u.blocked = u.blocked || [];
    const k = t.username.toLowerCase();
    if (b.on) { if (!u.blocked.includes(k)) u.blocked.push(k); } else u.blocked = u.blocked.filter(x => x !== k);
    save();
    return send(res, 200, { ok: true, blocked: u.blocked });
  }
  if (url === '/api/profile') {
    const t = dbUser(b.username);
    if (!t) return send(res, 404, { error: 'user_not_found' });
    E.ensure(t);
    const meU = userOf(b.auth);
    const medals = (t.medals || []).map(id => { const m = E.MEDALS.find(x => x.id === id); return m ? { id, name: m.name, emoji: m.emoji } : null; }).filter(Boolean);
    return send(res, 200, {
      username: t.username, avatar: t.avatar, level: E.publicInfo(t).level, vip: E.vipLvl(t),
      charm: t.charm || 0, charmLvl: E.lvlOf(t.charm || 0, 500), wealth: t.wealth || 0, wealthLvl: E.lvlOf(t.wealth || 0, 500),
      medals, bonds: (t.bonds || []).map(x => ({ with: x.with, type: x.type })), cp: t.cp || null,
      frame: E.publicInfo(t).frame, bubble: E.publicInfo(t).bubble, vipColor: E.publicInfo(t).vipColor, theme: (E.SHOP.find(x => x.id === t.eq.theme) || E.SHOP[0]).data,
      agent: !!(t.agent && t.agent.status === 'approved'),
      support: { level: E.publicInfo(t).supportLvl, spent: t.giftSpent || 0 },
      reception: { level: E.publicInfo(t).recvLvl, value: t.giftValue || 0 },
      play: { level: E.publicInfo(t).level, played: (t.stats || {}).played || 0 },
      giftsReceived: Object.entries(t.giftsRecv || {}).map(([id, count]) => {
        const g = E.GIFTS.find(x => x.id === id), b = String(id).startsWith('bond_') ? String(id).slice(5) : null;
        return { id, count, name: g ? g.name : (b ? (b === 'love' ? 'Love' : b === 'friend' ? 'Friendship' : 'Brotherhood') : id), emoji: g ? g.emoji : (b === 'love' ? '💗' : b === 'friend' ? '⭐' : '🤝'), cost: g ? g.cost : (b ? bondPrice(b) : 0) };
      }).sort((a, b) => b.count * b.cost - a.count * a.cost),
      giftsTotal: Object.entries(t.giftsRecv || {}).reduce((n, [id, c]) => n + c * ((E.GIFTS.find(x => x.id === id) || {}).cost || (String(id).startsWith('bond_') ? bondPrice(String(id).slice(5)) : 0)), 0),
      isFriend: !!(meU && (meU.friends || []).some(f => f.toLowerCase() === t.username.toLowerCase())),
      blocked: !!(meU && (meU.blocked || []).includes(t.username.toLowerCase())),
      me: !!(meU && meU.username.toLowerCase() === t.username.toLowerCase())
    });
  }
  if (url === '/api/friend') { const u = userOf(b.auth); if (!u) return send(res, 403, { error: 'not_logged_in' });
    const f = db.users[String(b.username || '').toLowerCase()]; if (!f || f === u) return send(res, 404, { error: 'user_not_found' });
    if (b.remove) u.friends = u.friends.filter(x => x !== f.username); else if (!u.friends.includes(f.username)) u.friends.push(f.username);
    if (!b.remove && !f.friends.includes(u.username)) f.friends.push(u.username); save(); return send(res, 200, { ok: true }); }
  if (url === '/api/quick') { // drop the player into the busiest public room, or open one for them
    const acct = userOf(b.auth);
    const wantType = ['ludo', 'dominoes', 'tod', 'lang'].includes(b.type) ? b.type : null;
    const cand = [...rooms.values()].filter(r => r.public && r.status !== 'finished' && r.players.length < (r.chairs || 8) && (!wantType || r.type === wantType));
    cand.sort((a, b2) => b2.players.length - a.players.length);
    for (const r of cand) {
      const p = addPlayer(r, b.name, false, acct);
      if (p) { creditInvite(acct, b.ref); save(); broadcast(r); return send(res, 200, { code: r.code, token: p.token, joined: true }); }
    }
    const r = createRoom();
    r.type = wantType || 'ludo'; r.public = true; r.chairs = 8;
    const p = addPlayer(r, b.name, false, acct);
    creditInvite(acct, b.ref); save(); broadcast(r);
    return send(res, 200, { code: r.code, token: p.token, created: true });
  }
  if (url === '/api/create') {
    const acct = userOf(b.auth);
    const TYPE = ['ludo', 'dominoes', 'jackaroo', 'dice', 'cards', 'tod', 'lang'].includes(b.type) ? b.type : 'ludo';
    const stake = TYPE !== 'tod' && TYPE !== 'lang' ? (STAKES.includes(+b.stake) ? +b.stake : 0) : 0;
    const r = createRoom(); r.type = TYPE;
    if (TYPE === 'lang') { const PAIRS = [['العربية', 'English'], ['العربية', 'Français'], ['العربية', 'Español'], ['العربية', 'Türkçe']]; r.langs = PAIRS[Math.max(0, Math.min(3, parseInt(b.pair) || 0))]; }
    r.stake = stake; r.chairs = [8, 12, 16, 20].includes(+b.chairs) ? +b.chairs : 8; r.public = !!b.public; r.style = ROOM_STYLES.includes(b.style) ? b.style : 'aubergine'; r.waiting = [];
    const er = escrow(r, acct); if (er) { rooms.delete(r.code); return send(res, 400, { error: er }); } const p = addPlayer(r, b.name, false, acct); creditInvite(acct, b.ref); save(); return send(res, 200, { code: r.code, token: p.token }); }
  const r = rooms.get(String(b.code || url.split('/')[3] || '').toUpperCase());
  if (url === '/api/join') {
    if (!r) return send(res, 404, { error: 'room_not_found' });
    if (b.token && (r.banned || []).includes(b.token)) return send(res, 403, { error: 'removed_from_room' });
    const joinAcct = userOf(b.auth);
    if (joinAcct && (r.bannedUsers || []).includes(joinAcct.username.toLowerCase())) return send(res, 403, { error: 'removed_from_room' });
    if (joinAcct && roomHasBlockOf(r, joinAcct)) return send(res, 403, { error: 'blocked_in_room' });
    const back = b.token && r.players.find(p => p.token === b.token);
    if (back) return send(res, 200, { code: r.code, token: back.token });
    const acct = userOf(b.auth); let p;
    if (r.status === 'lobby' && gp(r).length < 4 && !(r.stake && gp(r).length >= 1 && false)) { const er = escrow(r, acct); if (er) { if (r.players.length >= 16) return send(res, 400, { error: er }); p = addPlayer(r, b.name, false, acct, true); } else p = addPlayer(r, b.name, false, acct); }
    else p = addPlayer(r, b.name, false, acct, true);
    if (!p) return send(res, 400, { error: 'room_full' }); creditInvite(acct, b.ref); save();
    broadcast(r); return send(res, 200, { code: r.code, token: p.token });
  }
  if (!r) return send(res, 404, { error: 'room_not_found' });
  const me = r.players.find(p => p.token === b.token);
  if (!me) return send(res, 403, { error: 'not_in_room' });
  if (url === '/api/poll') { me.pollAt = Date.now(); me.connected = true; const q = me.queue || []; me.queue = []; return send(res, 200, { state: publicState(r, me), events: q }); }
  if (url === '/api/addbot') { if (!me.host || r.status !== 'lobby' || r.stake) return send(res, 400, { error: r.stake ? 'no_bots_in_stake_rooms' : 'not_allowed' }); addPlayer(r, 'Bot ' + gp(r).length, true); }
  else if (url === '/api/leave') {
    if (r.status !== 'lobby' && !me.spec) return send(res, 400, { error: 'game_started' });
    if (!me.spec) refund(r, me); r.waiting = (r.waiting || []).filter(t => t !== me.token); r.players = r.players.filter(p => p !== me); save();
    if (!r.players.some(p => !p.bot)) { rooms.delete(r.code); return send(res, 200, { ok: true }); }
    if (!r.players.some(p => p.host)) r.players.filter(p => !p.bot).sort((a, b) => (a.spec ? 1 : 0) - (b.spec ? 1 : 0))[0].host = true;
  }
  else if (url === '/api/start') {
    if (!me.host || r.status !== 'lobby') return send(res, 400, { error: 'not_allowed' });
    const ps = gp(r);
    if (r.type === 'tod' || r.type === 'lang') return send(res, 400, { error: 'no_game_in_this_room' });
    if (r.type === 'dominoes') {
      if (ps.length !== 2 && ps.length !== 4) return send(res, 400, { error: 'need_2_or_4_players' });
      r.dom = D.newGame(ps.map(p => p.seat).sort((a, b) => a - b));
      r.status = 'playing'; r.turn = r.dom.turn; r.log = 'Dominoes: ' + ps.length + ' players'; schedule(r);
    } else if (r.type === 'cards') {
      if (ps.length < 2) return send(res, 400, { error: 'need_2_players' });
      const seats = ps.map(p => p.seat).sort((a, b) => a - b);
      r.ce = CE.newGame(seats.length);
      r.status = 'playing'; r.turn = seats[r.ce.turn]; r.log = 'Cards: ' + seats.length + ' players'; schedule(r);
    } else if (r.type === 'dice') {
      if (ps.length < 2) return send(res, 400, { error: 'need_2_players' });
      const seats = ps.map(p => p.seat).sort((a, b) => a - b);
      r.lr = LR.newGame(seats.length);
      r.status = 'playing'; r.turn = seats[r.lr.turn]; r.log = 'Liar\'s dice: ' + seats.length + ' players'; schedule(r);
    } else if (r.type === 'jackaroo') {
      if (ps.length < 2) return send(res, 400, { error: 'need_2_players' });
      const seats = ps.map(p => p.seat).sort((a, b) => a - b);
      r.jk = JK.newState(seats.length); JK.deal(r.jk);
      r.status = 'playing'; r.turn = seats[r.jk.turn]; r.log = 'Jackaroo: ' + seats.length + ' players'; schedule(r);
    } else {
      if (ps.length < 2) return send(res, 400, { error: 'need_2_players' });
      r.status = 'playing'; r.turn = ps.map(p => p.seat).sort()[0]; r.log = 'Game started'; schedule(r);
    }
  }
  else if (url === '/api/jk/play') { // one card from your hand, on the table
    if (r.type !== 'jackaroo' || !r.jk || r.status !== 'playing') return send(res, 400, { error: 'not_allowed' });
    const seats = gp(r).map(p => p.seat).sort((a, b) => a - b);
    const idx = seats.indexOf(me.seat);
    if (idx !== r.jk.turn) return send(res, 400, { error: 'not_your_turn' });
    const res2 = JK.apply(r.jk, idx, { card: +b.card, pawn: +b.pawn, kind: b.kind, withSeat: b.withSeat === undefined ? undefined : +b.withSeat, withPawn: b.withPawn === undefined ? undefined : +b.withPawn, second: b.second === undefined ? undefined : +b.second });
    if (res2.error) return send(res, 400, { error: res2.error });
    if (r.jk.over) {
      r.status = 'finished'; r.winners = [seats[r.jk.winner]]; r.log = me.name + ' won at Jackaroo';
      if (r.stake) { const w = r.players.find(p => p.seat === seats[r.jk.winner]); if (w) endStake(r, w); }
    } else { r.turn = seats[r.jk.turn]; schedule(r); }
    broadcast(r); return send(res, 200, { ok: true });
  }
  else if (url === '/api/lr/bid' || url === '/api/lr/doubt') { // liar's dice: raise the bid or call it
    if (r.type !== 'dice' || !r.lr || r.status !== 'playing') return send(res, 400, { error: 'not_allowed' });
    const seats = gp(r).map(p => p.seat).sort((a, b) => a - b);
    const idx = seats.indexOf(me.seat);
    const out = url === '/api/lr/bid'
      ? LR.bid(r.lr, idx, parseInt(b.count) || 0, parseInt(b.face) || 0)
      : LR.doubt(r.lr, idx);
    if (out.error) return send(res, 400, { error: out.error });
    if (r.lr.over) {
      r.status = 'finished'; r.winners = [seats[r.lr.winner]]; r.log = me.name + ' won at dice';
      if (r.stake) { const w = r.players.find(p => p.seat === seats[r.lr.winner]); if (w) endStake(r, w); }
    } else { r.turn = seats[r.lr.turn]; schedule(r); }
    broadcast(r); return send(res, 200, { ok: true, result: out.result || null });
  }
  else if (url === '/api/ce/play' || url === '/api/ce/draw' || url === '/api/ce/pass') { // crazy eights
    if (r.type !== 'cards' || !r.ce || r.status !== 'playing') return send(res, 400, { error: 'not_allowed' });
    const seats = gp(r).map(p => p.seat).sort((a, b) => a - b);
    const idx = seats.indexOf(me.seat);
    const out = url === '/api/ce/play' ? CE.play(r.ce, idx, parseInt(b.card), b.suit)
      : url === '/api/ce/draw' ? CE.draw(r.ce, idx) : CE.pass(r.ce, idx);
    if (out.error) return send(res, 400, { error: out.error });
    if (r.ce.over) {
      r.status = 'finished'; r.winners = [seats[r.ce.winner]]; r.log = me.name + ' won at cards';
      if (r.stake) { const w = r.players.find(p => p.seat === seats[r.ce.winner]); if (w) endStake(r, w); }
    } else { r.turn = seats[r.ce.turn]; schedule(r); }
    broadcast(r); return send(res, 200, { ok: true, drawn: out.drawn || null });
  }
  else if (url === '/api/roll') { if (r.status !== 'playing' || r.turn !== me.seat || r.dice !== null) return send(res, 400, { error: 'not_allowed' }); doRoll(r, me); }
  else if (url === '/api/move') {
    if (r.status !== 'playing' || r.turn !== me.seat || r.dice === null || !r.movable.includes(b.piece)) return send(res, 400, { error: 'illegal' });
    doMove(r, me, b.piece);
  }
  else if (url === '/api/gift') {
    const u = userOf(b.auth); const sh = E.SHOP.find(x => x.id === b.gift && x.cost > 0);
    const g = sh ? { id: sh.id, cost: sh.cost, emoji: { theme: '🎨', frame: '🖼️', bubble: '💬' }[sh.type], item: sh, recvPct: 100 } : findGift(b.gift); const to = r.players.find(p => p.seat === b.to);
    const qty = sh ? 1 : Math.max(1, Math.min(99, parseInt(b.qty) || 1));
    if (!u || !me.user || me.user.toLowerCase() !== u.username.toLowerCase()) return send(res, 403, { error: 'login_required' });
    if (!g || !to || to.bot) return send(res, 400, { error: 'bad_target' }); // a gift to your own seat is allowed
    const ru = dbUser(to.user); if (sh && (!ru || E.ensure(ru).inv.includes(sh.id))) return send(res, 400, { error: ru ? 'recipient_owns_item' : 'recipient_needs_account' });
    const cost = g.cost * qty; if ((u.coins || 0) + winningsOf(u) < cost) return send(res, 400, { error: 'not_enough_coins' });
    payStake(u, cost); u.wealth += cost; u.stats.giftsSent++; u.tasks.gifts++; E.addXp(u, Math.ceil(cost / 20)); burnCoins(cost);
    if (r.pk && (to.seat === r.pk.a || to.seat === r.pk.b)) { // a gift during the duel is support: its coin value is the point
      if (to.seat === r.pk.a) { r.pk.ptsA += cost; r.pk.gifts.a++; } else { r.pk.ptsB += cost; r.pk.gifts.b++; }
    }
    E.fix(u); if (ru) { E.ensure(ru); const rv = Math.floor(cost * (g.recvPct || 100) / 100); ru.yakut += rv; noteGift(ru, u, g.id, rv); ru.charm += Math.floor(cost * 0.7); ru.diamonds += Math.floor(cost * 0.7); if (sh) ru.inv.push(sh.id); E.medals(ru); } E.medals(u);
    const jp = rollJackpot(cost); let jackpot = 0, jmult = 0; if (jp && mintTo(u, jp.coins)) { jackpot = jp.coins; jmult = jp.mult; } save();
    const ev = { from: me.seat, to: to.seat, gift: g.id, giftName: g.name || g.id, emoji: g.emoji, qty, big: cost >= 1000, jackpot, mult: jmult };
    emit(r, 'gift', ev);
    r.chat.push({ name: '🎁', seat: me.seat, text: me.name + ' sent ' + (sh ? sh.name : (g.name || 'a gift')) + (qty > 1 ? ' x' + qty : '') + ' to ' + to.name + (jackpot ? ' · 🎰 x' + jmult : ''), at: Date.now(), sys: true });
    emit(r, 'coins', String(u.coins), me.token);
  }
  else if (url === '/api/pk/start') { // the host puts two players up; the room decides it with gifts
    if (!me.host) return send(res, 403, { error: 'host_only' });
    if (r.pk) return send(res, 400, { error: 'pk_running' });
    const a = r.players.find(p => p.seat === +b.a && !p.bot), bb = r.players.find(p => p.seat === +b.b && !p.bot);
    if (!a || !bb || a.seat === bb.seat) return send(res, 400, { error: 'pick_two_players' });
    const secs = Math.max(30, Math.min(300, parseInt(b.secs) || PK_SECS));
    r.pk = { a: a.seat, b: bb.seat, ptsA: 0, ptsB: 0, gifts: { a: 0, b: 0 }, startedAt: Date.now(), endsAt: Date.now() + secs * 1000 };
    r.pkResult = null;
    r.chat.push({ name: '⚔️', seat: 0, sys: true, at: Date.now(), text: 'PK: ' + a.name + ' vs ' + bb.name + ' — ' + secs + 's. Support with gifts: every gift adds its coin value as points.' });
    broadcast(r); return send(res, 200, { ok: true, pk: pkView(r) });
  }
  else if (url === '/api/pk/stop') { // the host can end it early; the room then sees who won
    if (!me.host) return send(res, 403, { error: 'host_only' });
    if (r.pk) { r.pk.endsAt = Date.now(); pkTick(r); broadcast(r); }
    return send(res, 200, { ok: true, pkResult: r.pkResult || null });
  }
  else if (url === '/api/report') { db.reports.push({ at: Date.now(), room: r.code, by: me.name, target: (r.players.find(p => p.seat === b.seat) || {}).name, reason: String(b.reason || '').slice(0, 200), chat: r.chat.slice(-10) }); save(); }
  else if (url === '/api/voice') { if (b.on && me.chair == null) return send(res, 400, { error: 'sit_first' }); me.voice = !!b.on; if (!me.voice) me.muted = false; }
  else if (url === '/api/mute') { if (me.hostMuted && !b.on) return send(res, 400, { error: 'muted_by_host' }); me.muted = !!b.on; }
  else if (url === '/api/signal') {
    const to = r.players.find(p => p.seat === b.to && p.voice); if (!to || !me.voice) return send(res, 400, { error: 'no_peer' });
    emit(r, 'signal', { from: me.seat, data: b.data }, to.token);
    return send(res, 200, { ok: true });
  }
  else if (url === '/api/kickvoice') { if (!me.host) return send(res, 403, {}); const t = r.players.find(p => p.seat === b.seat); if (t) { t.voice = false; t.chair = null; t.muted = false; } }
  else if (url === '/api/sit') { const i = +b.i; if (!(i >= 0 && i < (r.chairs || 8)) || (r.locked || []).includes(i) && !me.host) return send(res, 400, { error: 'chair_locked' }); if (r.players.some(p => p.chair === i && p !== me)) return send(res, 400, { error: 'chair_taken' }); me.chair = i; }
  else if (url === '/api/invite') { if (!me.host && me.chair == null) return send(res, 403, { error: 'seat_first' }); const i = +b.chair; if (!(i >= 0 && i < (r.chairs || 8))) return send(res, 400, { error: 'bad_chair' }); if (!me.host && (r.locked || []).includes(i)) return send(res, 400, { error: 'chair_locked' }); if (r.players.some(p => p.chair === i)) return send(res, 400, { error: 'chair_taken' });
    const un = String(b.username || '').trim().toLowerCase(); const t = un ? r.players.find(p => !p.bot && p.user && String(p.user).toLowerCase() === un) : r.players.find(p => p.seat === +b.seat && !p.bot);
    if (!t) return send(res, 404, { error: un ? 'user_not_in_room' : 'no_such_player' }); if (t === me) return send(res, 400, { error: 'bad_target' }); if (t.chair != null) return send(res, 400, { error: 'already_seated' });
    r.invites = r.invites || {}; const id = rid(6); r.invites[t.token] = { id, chair: i, from: me.name, fromHost: !!me.host, at: Date.now() };
    emit(r, 'invite', { id, chair: i, from: me.name }, t.token); r.chat.push({ name: '💌', seat: me.seat, text: me.name + ' invited ' + t.name + ' to chair ' + (i + 1), at: Date.now() }); }
  else if (url === '/api/invreply') { const inv = (r.invites || {})[me.token]; if (!inv || inv.id !== b.id || Date.now() - inv.at > 90000) return send(res, 400, { error: 'invite_expired' }); delete r.invites[me.token];
    if (!b.accept) { r.chat.push({ name: '💌', seat: me.seat, text: me.name + ' declined the chair invite', at: Date.now() }); }
    else { if (r.players.some(p => p.chair === inv.chair && p !== me)) return send(res, 400, { error: 'chair_taken' }); if ((r.locked || []).includes(inv.chair) && !inv.fromHost) return send(res, 400, { error: 'chair_locked' }); me.chair = inv.chair; r.chat.push({ name: '💌', seat: me.seat, text: me.name + ' took chair ' + (inv.chair + 1), at: Date.now() }); } }
  else if (url === '/api/setchairs') { if (!me.host) return send(res, 403, { error: 'host_only' }); const n = +b.n; if (![8, 12, 16, 20].includes(n)) return send(res, 400, { error: 'bad_count' }); r.chairs = n; r.locked = (r.locked || []).filter(x => x < n); r.players.forEach(p => { if (p.chair != null && p.chair >= n) { p.chair = null; p.voice = false; p.muted = false; } }); }
  else if (url === '/api/raise') { // a spectator asks for the mic: the host sees the queue and seats whoever he picks
    if (me.chair != null) return send(res, 400, { error: 'already_seated' });
    r.waiting = (r.waiting || []).filter(t => t !== me.token);
    if (!b.off) r.waiting.push(me.token);
    emit(r, 'room', publicState(r, me)); broadcast(r); save(); return send(res, 200, { ok: true, queued: !!b.off ? false : true, waiting: (r.waiting || []).length });
  }
  else if (url === '/api/queuepick') { // host or co-host brings a waiting player up to a free chair
    if (!me.host && !me.cohost) return send(res, 403, { error: 'host_only' });
    const t = r.players.find(p => p.seat === +b.seat && (r.waiting || []).includes(p.token)); if (!t) return send(res, 404, { error: 'not_waiting' });
    const taken = new Set(r.players.filter(p => p.chair != null).map(p => p.chair));
    let chair = -1; for (let i = 0; i < (r.chairs || 8); i++) if (!taken.has(i) && !(r.locked || []).includes(i)) { chair = i; break; }
    if (chair < 0) return send(res, 400, { error: 'no_free_chair' });
    t.chair = chair; t.spec = false; r.waiting = r.waiting.filter(x => x !== t.token);
    emit(r, 'room', publicState(r, me)); broadcast(r); save(); return send(res, 200, { ok: true, chair });
  }
  else if (url === '/api/queuedrop') { // the player leaves the queue, or the host removes him from it
    const t = r.players.find(p => p.seat === +b.seat); if (!t) return send(res, 404, { error: 'no_such_player' });
    if (t !== me && !me.host && !me.cohost) return send(res, 403, { error: 'host_only' });
    r.waiting = (r.waiting || []).filter(x => x !== t.token); broadcast(r); save(); return send(res, 200, { ok: true });
  }
  else if (url === '/api/setstyle') { if (!me.host) return send(res, 403, { error: 'host_only' }); if (!ROOM_STYLES.includes(b.style)) return send(res, 400, { error: 'bad_style' }); r.style = b.style; broadcast(r); save(); return send(res, 200, { ok: true, style: r.style }); }
  else if (url === '/api/stand') { me.chair = null; me.voice = false; me.muted = false; }
  else if (url === '/api/lockchair') { if (!me.host) return send(res, 403, { error: 'host_only' }); const i = +b.i; r.locked = (r.locked || []).filter(x => x !== i); if (b.on) { r.locked.push(i); r.players.forEach(p => { if (p.chair === i && !p.host) { p.chair = null; p.voice = false; p.muted = false; } }); } }
  else if (url === '/api/hostmute') { if (!me.host && !me.cohost) return send(res, 403, { error: 'host_only' }); const t = r.players.find(p => p.seat === b.seat); if (t) { t.hostMuted = !!b.on; t.muted = !!b.on; } }
  else if (url === '/api/cohost') { if (!me.host) return send(res, 403, { error: 'host_only' }); const t = r.players.find(p => p.seat === b.seat); if (!t || t === me || t.bot) return send(res, 400, { error: 'bad_target' }); t.cohost = !!b.on; r.chat.push({ name: '🛡️', seat: me.seat, text: t.name + (b.on ? ' is now a co-host' : ' is no longer a co-host'), at: Date.now() }); }
  else if (url === '/api/roomban') {
    if (!me.host && !me.cohost) return send(res, 403, { error: 'host_only' });
    const t = r.players.find(p => p.seat === b.seat);
    if (!t || t === me || t.host || t.bot) return send(res, 400, { error: 'bad_target' });
    r.banned = (r.banned || []).concat(t.token);
    if (t.user) r.bannedUsers = (r.bannedUsers || []).concat(String(t.user).toLowerCase());
    refund(r, t);
    r.players = r.players.filter(p => p !== t);
    if (!r.players.some(p => p.host)) { const nh = r.players.find(p => !p.bot && !p.spec); if (nh) nh.host = true; }
    r.chat.push({ name: '🚫', seat: me.seat, text: t.name + ' was removed from the room', at: Date.now() });
  }
  else if (url === '/api/kick') { if (!me.host && !me.cohost) return send(res, 403, { error: 'host_only' }); const t = r.players.find(p => p.seat === b.seat); if (!t || t === me || (!t.spec && r.status !== 'lobby')) return send(res, 400, { error: 'not_allowed' }); if (!t.spec) refund(r, t); r.players = r.players.filter(p => p !== t); r.kicked = (r.kicked || []).concat(t.token); }
  else if (url === '/api/takeseat') { if (!me.spec || r.status !== 'lobby' || gp(r).length >= 4 || r.stake) return send(res, 400, { error: 'not_allowed' }); me.spec = false; me.seat = SEAT_ORDER.find(s => !r.players.some(p => p.seat === s && p !== me)); }
  else if (url === '/api/dom/play') {
    if (r.type !== 'dominoes' || !r.dom || r.status !== 'playing') return send(res, 400, { error: 'no_game' });
    if (r.dom.turn !== me.seat) return send(res, 400, { error: 'not_your_turn' });
    const mv = D.play(r.dom, me.seat, parseInt(b.tile), b.end === 'l' ? 'l' : (b.end === 'r' ? 'r' : undefined));
    if (mv.error) return send(res, 400, { error: mv.error });
    r.log = me.name + ' played a tile';
    if (mv.won) return finishDom(r, me.seat, 'hand');
    nextDom(r);
  }
  else if (url === '/api/dom/draw') {
    if (r.type !== 'dominoes' || !r.dom || r.status !== 'playing') return send(res, 400, { error: 'no_game' });
    if (r.dom.turn !== me.seat) return send(res, 400, { error: 'not_your_turn' });
    const dr = D.draw(r.dom, me.seat);
    if (dr.error) return send(res, 400, { error: dr.error });
    r.log = me.name + ' drew a tile';
  }
  else if (url === '/api/dom/pass') {
    if (r.type !== 'dominoes' || !r.dom || r.status !== 'playing') return send(res, 400, { error: 'no_game' });
    if (r.dom.turn !== me.seat) return send(res, 400, { error: 'not_your_turn' });
    if (D.anyPlayable(r.dom, me.seat)) return send(res, 400, { error: 'you_can_play' });
    const pr = D.pass(r.dom, me.seat);
    r.log = me.name + ' passed';
    if (pr.blocked) return finishDom(r, pr.winner, 'blocked');
    nextDom(r);
  }
  else if (url === '/api/card') {
    if (r.type !== 'tod' && r.type !== 'lang') return send(res, 400, { error: 'no_cards_in_this_room' });
    if (me.chair == null) return send(res, 400, { error: 'sit_first' });
    if (Date.now() - (r.cardAt || 0) < 2000) return send(res, 429, { error: 'wait_a_moment' });
    r.cardAt = Date.now();
    const card = r.type === 'tod'
      ? C.drawTruthOrDare(b.kind === 'truth' || b.kind === 'dare' ? b.kind : undefined)
      : C.drawTopic();
    r.card = Object.assign({ at: Date.now(), by: me.name }, card);
    const label = card.kind === 'truth' ? '💬 Truth' : card.kind === 'dare' ? '🔥 Dare' : '🗣️ Topic';
    r.chat.push({ name: label, seat: me.seat, text: card.ar + ' · ' + card.en, at: Date.now(), sys: true });
    r.log = me.name + ' drew ' + label;
  }
  else if (url === '/api/chat') { const t = String(b.text || '').trim().slice(0, 200); if (t && Date.now() - (me.lastChat || 0) > 800) { me.lastChat = Date.now(); r.chat.push({ name: me.name, seat: me.seat, text: t.replace(E.FILTER, '***'), at: Date.now() }); } }
  else if (url === '/api/rematch') { if (!me.host || r.status !== 'finished') return send(res, 400, {});
    if (r.stake) { const ps = gp(r).map(p => dbUser(p.user)); if (ps.some(u => !u || (u.coins || 0) + winningsOf(u) < r.stake)) return send(res, 400, { error: 'not_enough_coins' }); ps.forEach(u => { u.stakePaid = payStake(u, r.stake); }); } r.awarded = false; r.pieces = G.newPieces(); r.players.forEach(p => p.finished = false); r.winners = []; r.dice = null; r.movable = []; r.sixes = 0; r.status = 'playing'; r.turn = gp(r).map(p => p.seat).sort()[0]; schedule(r); }
  broadcast(r); send(res, 200, { ok: true });
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/api/gate' && req.method === 'POST') {
    const b = await body(req);
    // a phone keyboard and a small font turn l into I and O into 0: fold those so the code still lands
    const norm = v => String(v || '').replace(/[\s-]/g, '').toLowerCase().replace(/[1il|]/g, 'l').replace(/[0o]/g, 'o');
    if (!ACCESS_CODE || norm(b.code) !== norm(ACCESS_CODE)) return send(res, 403, { error: 'wrong_code' });
    const secure = String(req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'ludo_access=' + ACCESS_TOKEN + '; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax' + secure });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (!hasAccess(req)) {
    if (url.startsWith('/api/')) return send(res, 401, { error: 'gate_required' });
    res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(GATE_HTML);
  }
  if (url.startsWith('/api/events/')) {
    const r = rooms.get(url.split('/')[3]); const token = new URL(req.url, 'http://x').searchParams.get('token');
    if (!r) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write(': ' + ' '.repeat(2048) + '\n\n');
    const c = { res, token }; r.clients.add(c);
    const me = r.players.find(p => p.token === token); if (me) me.connected = true;
    broadcast(r);
    const ka = setInterval(() => res.write(': ka\n\n'), 20000);
    req.on('close', () => { clearInterval(ka); r.clients.delete(c); const m = r.players.find(p => p.token === token); if (m && ![...r.clients].some(x => x.token === token)) { m.connected = false; broadcast(r); } });
    return;
  }
  if (url === '/api/health') { const s = store.status(); return send(res, 200, { ok: true, store: s.mode, db: s.db, lastWrite: s.lastWrite, users: Object.keys(db.users).length, rooms: rooms.size, sessions: Object.keys(db.sessions).length }); }
  if (req.method === 'POST' && url.startsWith('/api/')) return api(req, res, url);
  const PUBDIR = fs.existsSync(path.join(__dirname, 'public')) ? path.join(__dirname, 'public') : __dirname; const rel = url === '/' ? 'index.html' : url.replace(/\.\./g, ''); if (PUBDIR === __dirname && !['index.html', '/manifest.webmanifest', '/icon.svg', '/sw.js'].includes(rel)) { res.writeHead(404); return res.end('not found'); } const f = path.join(PUBDIR, rel);
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('Not found'); } // the app shell and the worker are never cached by the phone, so a deploy reaches every phone on the next open
  const ext = path.extname(f), nocache = ext === '.html' || rel.replace(/^\//, '') === 'sw.js';
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', ...(nocache ? { 'Cache-Control': 'no-store, must-revalidate' } : { 'Cache-Control': 'public, max-age=300' }) }); res.end(d); });
});
setInterval(() => { try { checkPrizes(); } catch (e) { console.error('prize check failed', e.message); } }, 3600000);
setInterval(() => { for (const [k, r] of rooms) if (Date.now() - r.last > 6 * 3600e3 && r.clients.size === 0) { if (r.status === 'lobby') r.players.forEach(p => refund(r, p)); rooms.delete(k); save(); } }, 600e3);
async function boot() {
  let backend = 'file';
  try {
    backend = await store.init();
    const snap = await store.load();
    db = Object.assign({ users: {}, sessions: {}, orders: [], transfers: [], exchanges: [], settlements: [], reports: [], house: 0 }, snap.db);
    // First boot after the supply cap shipped: start the counter from the coins that already exist,
    // so the owner's "issued" figure is true from day one instead of starting at zero.
    E.setLevels(db.levels);
    if (!db.supply) db.supply = { cap: null, issued: Object.values(db.users).reduce((a, x) => a + (x.coins || 0) + (x.wallet || 0), 0) };
    try { checkPrizes(); } catch (e) { console.error('prize check failed', e.message); } // settle a month that closed while the server was down
    for (const d of snap.rooms) { try { const r = reviveRoom(d); rooms.set(r.code, r); } catch (e) { console.error('room restore failed', e.message); } }
    // A game in progress gets a grace window: everyone is treated as present for one turn,
    // and the bots keep the game moving if nobody comes back.
    for (const r of rooms.values()) if (r.status === 'playing') { r.players.forEach(p => { p.connected = true; }); schedule(r); }
    console.log('store: ' + backend + ' | users: ' + Object.keys(db.users).length + ' | sessions: ' + Object.keys(db.sessions).length + ' | rooms restored: ' + rooms.size);
  } catch (e) { console.error('boot: store unavailable, running in memory only:', e.message); }
  server.listen(PORT, () => console.log('Ludo Rooms on http://localhost:' + PORT));
}

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { console.log(sig + ': flushing store'); try { store.save(db, rooms, roomData); await store.flush(); await store.close(); } catch {} process.exit(0); });

if (require.main === module) boot();
module.exports = server;
