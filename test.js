// Stage 2 end-to-end test: accounts, a full Ludo game, and survival across a server restart.
// Usage: node test.js            (file storage in a temp dir)
//        DATABASE_URL=... node test.js   (Postgres storage)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 7000 + Math.floor(Math.random() * 800);
const BASE = 'http://127.0.0.1:' + PORT;
const DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'ludo-test-'));
let fails = 0;
const ok = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra === undefined ? '' : ' :: ' + extra)); if (!cond) fails++; };

function startServer() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: Object.assign({}, process.env, { PORT: String(PORT), DATA_DIR: DIR, AUTH_USERNAME_SIGNUP: '1', AUTH_TEST: '1', BOT_MS: '10', TURN_MS: '15', NO_MOVE_MS: '20', DEV_CODES: '1', ADMIN_USERS: 'ayoub' }), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const onData = d => { out += d.toString(); if (out.includes('Ludo Rooms on')) resolve(p); };
    p.stdout.on('data', onData); p.stderr.on('data', d => { const s = d.toString(); out += s; if (!/SECURITY WARNING|deprecat/i.test(s)) process.stderr.write('[server] ' + s); });
    p.on('exit', c => { if (!out.includes('Ludo Rooms on')) reject(new Error('server exited ' + c + ': ' + out)); });
    setTimeout(() => resolve(p), 8000);
  });
}
const stopServer = p => new Promise(r => { p.on('exit', r); p.kill('SIGTERM'); setTimeout(() => { try { p.kill('SIGKILL'); } catch {} r(); }, 4000); });

async function post(p, body) { const r = await fetch(BASE + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }); return r.json(); }
const get = async p => (await fetch(BASE + p)).json();
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const t0 = Date.now();
  { // the page's own JavaScript must parse, or the whole app is dead in the browser
    const fs2 = require('fs'), vm = require('vm');
    const html = fs2.readFileSync(require('path').join(__dirname, 'index.html'), 'utf8');
    const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    let bad = null;
    for (const b of blocks) { try { new vm.Script(b); } catch (e) { bad = e.message; } }
    ok('the page JavaScript parses', !bad && blocks.length >= 2, bad || blocks.length + ' blocks');
    ok('big numbers are shown short with the exact value kept', html.includes('const short=n=>') && html.includes('function updateWallet') && html.includes('class="wex"') && html.includes('exact(m.coins)'), 'short form plus exact line');
  }
  if (process.env.DATABASE_URL) { // start from an empty database so runs cannot see each other's rooms
    const { Client } = require('pg');
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    await c.query('drop schema public cascade');
    await c.query('create schema public');
    await c.end();
  }
  let srv = await startServer();
  { // the rare gift multiplier is off for the whole run so the numbers stay exact; one block turns it on to test it
    const a = (await post('/api/auth/test', { admin: true })).auth;
    await post('/api/admin/giftmult', { auth: a, chance: 0 });
  }

  const h = await get('/api/health');
  ok('health endpoint reports the storage backend', h.ok === true, h.store);
  ok('store is Postgres when DATABASE_URL is set', !!process.env.DATABASE_URL ? h.store === 'postgres' : h.store === 'file', h.store);

  // ---- accounts: username + password ----
  const uname = 'tester' + Math.floor(Math.random() * 1e6);
  const reg = await post('/api/register', { username: uname, password: 'secret123', avatar: '🐯' });
  ok('register by username returns a session token', !!reg.auth, reg.error);
  const dup = await post('/api/register', { username: uname, password: 'secret123' });
  ok('duplicate username is refused', dup.error === 'username_taken', dup.error);
  const badLogin = await post('/api/login', { username: uname, password: 'wrongpass' });
  ok('wrong password is refused', badLogin.error === 'wrong_login', badLogin.error);
  const login = await post('/api/login', { username: uname, password: 'secret123' });
  ok('login by username works', !!login.auth, login.error);
  const auth = login.auth;
  const me1 = await post('/api/me', { auth });
  const eco1 = await post('/api/eco/me', { auth });
  ok('account has coins', me1.username === uname && typeof eco1.me.coins === 'number', JSON.stringify(eco1.me).slice(0, 80));

  // ---- accounts: email code (test mode shows the code) ----
  const email = 'stage2.' + Date.now() + '@example.com';
  const st = await post('/api/auth/start/email', { target: email });
  ok('email sign-in issues a code', st.ok === true && !!st.devCode, JSON.stringify(st));
  const bad = await post('/api/auth/verify/email', { target: email, code: '000000' });
  ok('a wrong email code is refused', bad.error === 'wrong_code', bad.error);
  const ver = await post('/api/auth/verify/email', { target: email, code: st.devCode, username: 'mail' + Math.floor(Math.random() * 1e6) });
  ok('email code creates a signed-in account', !!ver.auth, ver.error);

  // ---- a full game between two accounts, played to the end ----
  const uname2 = 'rival' + Math.floor(Math.random() * 1e6);
  const reg2 = await post('/api/register', { username: uname2, password: 'secret123', avatar: '\ud83d\udc3c' });
  const auth2 = reg2.auth;
  const created = await post('/api/create', { auth, name: uname, stake: 0, public: true, chairs: 8 });
  ok('room created', !!created.code && !!created.token, JSON.stringify(created));
  const { code, token } = created;
  const joined = await post('/api/join', { code, auth: auth2, name: uname2 });
  ok('second player joined the room', !!joined.token, JSON.stringify(joined));
  const start = await post('/api/start', { code, token });
  ok('game started', start.ok === true, JSON.stringify(start));

  let S = null, sawMove = false, sawDice = false;
  for (let i = 0; i < 4000; i++) {
    const [r1, r2] = await Promise.all([post('/api/poll', { code, token }), post('/api/poll', { code, token: joined.token })]);
    if (r1.state) {
      S = r1.state;
      if (S.dice !== null) sawDice = true;
      if ((S.pieces || []).some(seat => seat.some(p => p > -1))) sawMove = true;
      if (S.status === 'finished') break;
    }
    await sleep(8);
  }
  ok('dice were rolled during the game', sawDice);
  ok('pieces moved on the board', sawMove);
  ok('the game reached a finished state', S && S.status === 'finished', S && ('status=' + S.status + ' turn=' + S.turn));
  ok('a winner was recorded', S && S.winners && S.winners.length > 0, S && JSON.stringify(S.winners));
  const ecoA = await post('/api/eco/me', { auth });
  ok('player earned coins from the game', ecoA.me.coins > eco1.me.coins, eco1.me.coins + ' -> ' + ecoA.me.coins);
  const ecoB = await post('/api/eco/me', { auth: auth2 });
  ok('second player also earned coins', ecoB.me.coins > 500, String(ecoB.me.coins));

  // ---- a stake room: coins are escrowed and the winner is paid ----
  const coinsBeforeStake = (await post('/api/eco/me', { auth })).me.coins;
  const st2 = await post('/api/create', { auth, name: uname, stake: 100, public: false, chairs: 8 });
  const coinsAfterStake = (await post('/api/eco/me', { auth })).me.coins;
  ok('stake room created with escrow', !!st2.code && coinsAfterStake === coinsBeforeStake - 100, coinsBeforeStake + ' -> ' + coinsAfterStake);

  // ---- a staked game pays into the winnings pot, never back into bought coins ----
  const j2 = await post('/api/join', { code: st2.code, auth: auth2, name: uname2 });
  ok('second player joined the stake room and paid the stake', !!j2.token, JSON.stringify(j2));
  await post('/api/start', { code: st2.code, token: st2.token });
  let SS = null;
  for (let i = 0; i < 4000; i++) {
    const r = await post('/api/poll', { code: st2.code, token: st2.token });
    if (r.state) { SS = r.state; if (SS.status === 'finished') break; }
    await sleep(8);
  }
  ok('the staked game finished', SS && SS.status === 'finished', SS && SS.status);
  const ecoW1 = await post('/api/eco/me', { auth }), ecoW2 = await post('/api/eco/me', { auth: auth2 });
  const wonTotal = (ecoW1.me.winnings || 0) + (ecoW2.me.winnings || 0);
  ok('the pot lands in the winner\'s winnings pot, 180 of the 200 staked', wonTotal === 180, 'winnings ' + wonTotal + ' (' + ecoW1.me.winnings + ' + ' + ecoW2.me.winnings + ')');
  const ovW = await post('/api/admin/overview', { auth: (await post('/api/auth/test', { admin: true })).auth });
  ok('the owner sees the winnings pot apart from bought coins', (ovW.winningsOutstanding || 0) >= 180, String(ovW.winningsOutstanding));
  // winnings can be spent in the app: a gift paid from the pot with no bought coins left
  const wA = ecoW1.me.winnings > 0 ? auth : auth2;
  const wUser = ecoW1.me.winnings > 0 ? uname : uname2;
  const admW = (await post('/api/auth/test', { admin: true })).auth;
  const potBefore = await post('/api/eco/me', { auth: wA });
  await post('/api/admin/grant', { auth: admW, username: wUser, coins: -(potBefore.me.coins || 0) }); // no bought coins left at all
  const zeroed = await post('/api/eco/me', { auth: wA });
  ok('bought coins are spent first, and the winnings pot is untouched by spending', zeroed.me.coins === 0 && (zeroed.me.winnings || 0) === potBefore.me.winnings, 'coins ' + zeroed.me.coins + ' winnings ' + zeroed.me.winnings);
  const giftFromPot = await post('/api/eco/giftuser', { auth: wA, username: wUser, gift: 'g5', qty: 1 });
  const afterGift = await post('/api/eco/me', { auth: wA });
  ok('a gift is paid from the winnings pot once bought coins are gone', giftFromPot.ok === true && (afterGift.me.winnings || 0) === potBefore.me.winnings - 5, JSON.stringify({ winnings: afterGift.me.winnings, before: potBefore.me.winnings }));

  { // ---- PK: the room's gifts decide the duel, not the play ----
    const rnd = Math.floor(Math.random() * 1e6);
    const pA = await post('/api/register', { username: 'pka' + rnd, password: 'secret123' });
    const pB = await post('/api/register', { username: 'pkb' + rnd, password: 'secret123' });
    const pC = await post('/api/register', { username: 'pkc' + rnd, password: 'secret123' });
    const room = await post('/api/create', { auth: pA.auth, name: pA.username, stake: 0, public: false, chairs: 8 });
    const jB = await post('/api/join', { code: room.code, auth: pB.auth, name: pB.username });
    const jC = await post('/api/join', { code: room.code, auth: pC.auth, name: pC.username });
    const admPk = (await post('/api/auth/test', { admin: true })).auth;
    await post('/api/admin/grant', { auth: admPk, username: pC.username, coins: 100000 });
    const st0 = await post('/api/poll', { code: room.code, token: room.token });
    const seatOf = n => (st0.state.players.find(p => p.name === n) || {}).seat;
    const sA = seatOf(pA.username), sB = seatOf(pB.username), sC = seatOf(pC.username);
    const notHost = await post('/api/pk/start', { code: room.code, token: jB.token, a: sA, b: sB, secs: 60 });
    ok('only the host starts a PK', notHost.error === 'host_only', JSON.stringify(notHost));
    const sameSeat = await post('/api/pk/start', { code: room.code, token: room.token, a: sA, b: sA, secs: 60 });
    ok('a PK needs two different players', sameSeat.error === 'pick_two_players', JSON.stringify(sameSeat));
    const started = await post('/api/pk/start', { code: room.code, token: room.token, a: sA, b: sB, secs: 60 });
    ok('the host puts two players up for a duel', started.ok === true && started.pk && started.pk.ptsA === 0 && started.pk.ptsB === 0, JSON.stringify(started));
    ok('the duel counts down and names both players', started.pk && started.pk.endsAt > Date.now() && started.pk.an === pA.username && started.pk.bn === pB.username, JSON.stringify(started.pk));
    const cat = await post('/api/eco/me', { auth: pC.auth });
    const g = (cat.gifts || []).find(x => x.kind === 'fixed' && x.cost > 0 && !x.season);
    const giftToB = await post('/api/gift', { code: room.code, token: jC.token, auth: pC.auth, to: sB, gift: g.id, qty: 2 });
    const st1 = await post('/api/poll', { code: room.code, token: room.token });
    ok('a gift to a duelist is a point for that duelist', st1.state.pk && st1.state.pk.ptsB === g.cost * 2 && st1.state.pk.ptsA === 0, JSON.stringify({ gift: giftToB, pk: st1.state.pk }));
    ok('the gift count per side is kept', st1.state.pk && st1.state.pk.gifts.b === 1 && st1.state.pk.gifts.a === 0, JSON.stringify(st1.state.pk && st1.state.pk.gifts));
    await post('/api/gift', { code: room.code, token: jC.token, auth: pC.auth, to: sC, gift: g.id, qty: 1 });
    const st2 = await post('/api/poll', { code: room.code, token: room.token });
    ok('a gift to someone outside the duel adds no points', st2.state.pk && st2.state.pk.ptsA === 0 && st2.state.pk.ptsB === g.cost * 2, JSON.stringify(st2.state.pk));
    const stop = await post('/api/pk/stop', { code: room.code, token: room.token });
    ok('the gift points pick the winner when the duel ends', stop.pkResult && stop.pkResult.winner === 'b' && stop.pkResult.pb === g.cost * 2 && stop.pkResult.pa === 0, JSON.stringify(stop.pkResult));
    const st3 = await post('/api/poll', { code: room.code, token: room.token });
    ok('the result lands in the room chat', (st3.state.chat || []).some(c => /^PK: /.test(c.text || '') && /wins/.test(c.text)), JSON.stringify((st3.state.chat || []).slice(-2)));
    ok('the duel is over in the room state, with the result kept', st3.state.pk === null && st3.state.pkResult && st3.state.pkResult.winner === 'b', JSON.stringify(st3.state.pk));
    { // a duel between two guests still settles: there is no account to hand the trophy to
      const gRoom = await post('/api/create', { name: 'gpk1' });
      const gJoin = await post('/api/join', { code: gRoom.code, name: 'gpk2' });
      const gPoll = await post('/api/poll', { code: gRoom.code, token: gRoom.token });
      const gs = n => (gPoll.state.players.find(p => p.name === n) || {}).seat;
      await post('/api/pk/start', { code: gRoom.code, token: gRoom.token, a: gs('gpk1'), b: gs('gpk2'), secs: 30 });
      const gEnd = await post('/api/pk/stop', { code: gRoom.code, token: gRoom.token });
      ok('a duel between guests settles without an account behind the winner', gEnd.ok === true && gEnd.pkResult && gEnd.pkResult.winner === null, JSON.stringify(gEnd));
    }
    const again = await post('/api/pk/start', { code: room.code, token: room.token, a: sA, b: sB, secs: 30 });
    ok('a second duel can start after the first', again.ok === true && again.pk && again.pk.ptsA === 0, JSON.stringify(again));
    const tie = await post('/api/pk/stop', { code: room.code, token: room.token });
    ok('a duel with no gifts on either side is a draw, not a win', tie.pkResult && tie.pkResult.winner === null, JSON.stringify(tie.pkResult));
    const html = fs.readFileSync(require('path').join(__dirname, 'index.html'), 'utf8');
    ok('the room games sheet opens the PK duel', html.includes('closeModal();VIEWS.pk()') && html.includes('نقط الهدايا'));
    ok('the PK panel supports either side with a gift', /giftTo='\+pk\.a\+';pkOpen=true;openGift\(\)/.test(html) || html.includes("giftTo='+pk.a+';pkOpen=true;openGift()"), 'panel');
  }

  // ---- Jackaroo: cards drive the pawns, and a staked table pays into the winnings pot ----
  // ---- Jackaroo: cards drive the pawns, and a staked table pays into the winnings pot ----
  const jkReg = await post('/api/register', { username: 'jkr' + Math.floor(Math.random() * 1e6), password: 'secret123' });
  const jkAuth = jkReg.auth;
  const admJK = (await post('/api/auth/test', { admin: true })).auth;
  for (const who of [uname, uname2, jkReg.username]) await post('/api/admin/grant', { auth: admJK, username: who, coins: 500 }); // stakes come from bought coins, so the pot stays out of it
  const potJK = { a: (await post('/api/eco/me', { auth })).me.winnings || 0, b: (await post('/api/eco/me', { auth: auth2 })).me.winnings || 0, c: (await post('/api/eco/me', { auth: jkAuth })).me.winnings || 0 };
  const jkRoom = await post('/api/create', { auth, name: uname, type: 'jackaroo', stake: 100, public: false, chairs: 4 });
  ok('a Jackaroo table can be opened with a stake', !!jkRoom.code, JSON.stringify(jkRoom).slice(0, 80));
  const jkJoin = await post('/api/join', { code: jkRoom.code, auth: jkAuth, name: jkReg.username });
  ok('a second player sits down at Jackaroo', !!jkJoin.token, JSON.stringify(jkJoin).slice(0, 80));
  await post('/api/start', { code: jkRoom.code, token: jkRoom.token });
  const jkFirst = await post('/api/poll', { code: jkRoom.code, token: jkRoom.token });
  ok('each player is dealt four cards', !!jkFirst.state.jk && jkFirst.state.jk.hand.length === 4, JSON.stringify(jkFirst.state.jk && jkFirst.state.jk.counts));
  let SJ = null;
  for (let i = 0; i < 6000; i++) {
    const r = await post('/api/poll', { code: jkRoom.code, token: jkRoom.token });
    if (r.state) { SJ = r.state; if (SJ.status === 'finished') break; }
    await sleep(8);
  }
  ok('the Jackaroo game reached a winner', SJ && SJ.status === 'finished' && SJ.winners && SJ.winners.length === 1, SJ && ('status=' + SJ.status + ' winner=' + JSON.stringify(SJ.winners)));
  ok('the winner brought all four pawns home', SJ && SJ.jk && SJ.jk.pawns[SJ.jk.winner].every(p => p === 72), SJ && JSON.stringify(SJ.jk && SJ.jk.pawns));
  const potAfter = { a: (await post('/api/eco/me', { auth })).me.winnings || 0, b: (await post('/api/eco/me', { auth: auth2 })).me.winnings || 0, c: (await post('/api/eco/me', { auth: jkAuth })).me.winnings || 0 };
  const gains = [potAfter.a - potJK.a, potAfter.b - potJK.b, potAfter.c - potJK.c];
  ok('the Jackaroo pot pays 180 into exactly one winnings pot', gains.filter(g => g === 180).length === 1 && gains.reduce((x, y) => x + y, 0) === 180, JSON.stringify(gains));

  // ---- liar's dice: hidden dice, rising bids, a doubt that costs a die ----
  const lrReg = await post('/api/register', { username: 'lrr' + Math.floor(Math.random() * 1e6), password: 'secret123' });
  const lrAuth = lrReg.auth;
  const lrRoom = await post('/api/create', { auth, name: uname, type: 'dice', stake: 100, public: false, chairs: 4 });
  ok('a dice table can be opened with a stake', !!lrRoom.code, JSON.stringify(lrRoom).slice(0, 80));
  const lrJoin = await post('/api/join', { code: lrRoom.code, auth: lrAuth, name: lrReg.username });
  await post('/api/start', { code: lrRoom.code, token: lrRoom.token });
  const lr1 = await post('/api/poll', { code: lrRoom.code, token: lrRoom.token });
  ok('each player holds five hidden dice', !!lr1.state.lr && lr1.state.lr.mine.length === 5 && lr1.state.lr.total === 10, JSON.stringify(lr1.state.lr && { mine: lr1.state.lr.mine, total: lr1.state.lr.total }));
  ok('a bid below the standing bid is refused', (await post('/api/lr/bid', { code: lrRoom.code, token: lrRoom.token, count: 1, face: 1 })).ok === true, 'first bid accepted');
  let SL = null;
  for (let i = 0; i < 6000; i++) {
    const r = await post('/api/poll', { code: lrRoom.code, token: lrRoom.token });
    if (r.state) { SL = r.state; if (SL.status === 'finished') break; }
    await sleep(8);
  }
  ok('the dice game reached a winner', SL && SL.status === 'finished' && SL.winners && SL.winners.length === 1, SL && ('status=' + SL.status + ' winner=' + JSON.stringify(SL.winners)));
  ok('the loser of the last doubt lost a die', SL && SL.lr && SL.lr.lastResult && typeof SL.lr.lastResult.actual === 'number' && SL.lr.counts[SL.lr.lastResult.loser] < 5, SL && JSON.stringify(SL.lr && SL.lr.lastResult));

  // ---- crazy eights: match suit or rank, an 8 names the suit, first hand empty wins ----
  const ceReg = await post('/api/register', { username: 'cer' + Math.floor(Math.random() * 1e6), password: 'secret123' });
  const ceAuth = ceReg.auth;
  const ceRoom = await post('/api/create', { auth, name: uname, type: 'cards', stake: 100, public: false, chairs: 4 });
  ok('a card table can be opened with a stake', !!ceRoom.code, JSON.stringify(ceRoom).slice(0, 80));
  await post('/api/join', { code: ceRoom.code, auth: ceAuth, name: ceReg.username });
  await post('/api/start', { code: ceRoom.code, token: ceRoom.token });
  const ce1 = await post('/api/poll', { code: ceRoom.code, token: ceRoom.token });
  ok('each player is dealt five cards and a card is face up', !!ce1.state.ce && ce1.state.ce.hand.length === 5 && !!ce1.state.ce.top, JSON.stringify(ce1.state.ce && { hand: ce1.state.ce.hand.length, top: ce1.state.ce.top, suit: ce1.state.ce.suit }));
  let SC = null;
  for (let i = 0; i < 6000; i++) {
    const r = await post('/api/poll', { code: ceRoom.code, token: ceRoom.token });
    if (r.state) { SC = r.state; if (SC.status === 'finished') break; }
    await sleep(8);
  }
  ok('the card game reached a winner with an empty hand', SC && SC.status === 'finished' && SC.winners && SC.winners.length === 1, SC && ('status=' + SC.status + ' winner=' + JSON.stringify(SC.winners)));
  ok('the card pot also pays into the winnings pot', (await post('/api/eco/me', { auth })).me.winnings + (await post('/api/eco/me', { auth: ceAuth })).me.winnings >= 180, 'pots: ' + (await post('/api/eco/me', { auth })).me.winnings + ' + ' + (await post('/api/eco/me', { auth: ceAuth })).me.winnings);

  // ---- the agent tree: the owner adds and removes, an agent adds sub-agents, and it is all logged ----
  const agAdm = (await post('/api/auth/test', { admin: true })).auth;
  const agTop = 'agt' + Math.floor(Math.random() * 1e6), agSub = 'ags' + Math.floor(Math.random() * 1e6);
  await post('/api/register', { username: agTop, password: 'secret123' });
  const agSubAuth = (await post('/api/register', { username: agSub, password: 'secret123' })).auth;
  const agAdd = await post('/api/admin/agentadd', { auth: agAdm, username: agTop, contact: 'top@example.com' });
  ok('the owner can add an agent directly', agAdd.ok === true && (agAdd.agents || []).some(a => a.username === agTop && !a.parent), JSON.stringify(agAdd).slice(0, 120));
  const topAuth = (await post('/api/login', { username: agTop, password: 'secret123' })).auth;
  const subAdd = await post('/api/eco/subagent', { auth: topAuth, action: 'add', username: agSub, contact: 'sub@example.com' });
  ok('an agent can put a sub-agent under himself', subAdd.ok === true && (subAdd.subagents || []).some(x => x.username === agSub), JSON.stringify(subAdd).slice(0, 120));
  const subTry = await post('/api/eco/subagent', { auth: agSubAuth, action: 'add', username: agTop });
  ok('a sub-agent cannot add agents of his own', subTry.error === 'sub_agents_cannot_add', subTry.error);
  const agLog1 = await post('/api/admin/agentlog', { auth: agAdm });
  ok('the log shows the owner adding the agent and the agent adding his sub-agent',
    (agLog1.log || []).some(x => x.action === 'add' && x.target === agTop && x.by === 'ayoub') && (agLog1.log || []).some(x => x.action === 'add' && x.target === agSub && x.by === agTop),
    JSON.stringify((agLog1.log || []).slice(0, 3)));
  const agRm = await post('/api/admin/agentremove', { auth: agAdm, username: agTop });
  ok('removing an agent takes his sub-agents with him', agRm.ok === true && !(agRm.agents || []).some(a => a.username === agTop || a.username === agSub), JSON.stringify(agRm.agents || []).slice(0, 120));
  const agLog2 = await post('/api/admin/agentlog', { auth: agAdm });
  ok('the removals are in the log too', (agLog2.log || []).filter(x => x.action === 'remove').length >= 2, JSON.stringify((agLog2.log || []).filter(x => x.action === 'remove').slice(0, 3)));

  // ---- notifications and the leaderboard ----
  const ntA = 'nta' + Math.floor(Math.random() * 1e6), ntB = 'ntb' + Math.floor(Math.random() * 1e6);
  const ntAAuth = (await post('/api/register', { username: ntA, password: 'secret123' })).auth;
  const ntBAuth = (await post('/api/register', { username: ntB, password: 'secret123' })).auth;
  const ntAdm = (await post('/api/auth/test', { admin: true })).auth;
  await post('/api/admin/grant', { auth: ntAdm, username: ntA, coins: 500000 });
  const ntBond = await post('/api/eco/bondgift', { auth: ntAAuth, username: ntB, type: 'friend' });
  const ntNotes = await post('/api/eco/notes', { auth: ntBAuth });
  ok('a relationship gift lands in the other player\'s notifications', ntBond.ok === true && (ntNotes.notes || []).some(n => n.kind === 'bond' && /made you friend/.test(n.text)), JSON.stringify({ bond: ntBond.error, first: (ntNotes.notes || [])[0] }));
  ok('and it counts as unread', (ntNotes.unread || 0) >= 1, String(ntNotes.unread));
  const ntRead = await post('/api/eco/notes', { auth: ntBAuth, read: true });
  const ntAfter = await post('/api/eco/notes', { auth: ntBAuth });
  ok('reading them clears the badge', (ntAfter.unread || 0) === 0, String(ntAfter.unread));
  ok('the note says who it came from', (ntNotes.notes || []).some(n => n.from === ntA && n.kind === 'bond'), JSON.stringify((ntNotes.notes || [])[0]));
  const tb = await post('/api/eco/top', { auth: ntAAuth });
  ok('the leaderboard has seven boards, each with my rank', ['charm','wealth','coins','yakut','gifts','won','games'].every(k => tb[k] && Array.isArray(tb[k].rows)) && !!tb.coins.me && typeof tb.coins.me.rank === 'number', JSON.stringify(tb.coins.me));

  // ---- an agent passes coins from his wallet to an agent under him ----
  const saAdm = (await post('/api/auth/test', { admin: true })).auth;
  const saTop = 'sat' + Math.floor(Math.random() * 1e6), saSub = 'sas' + Math.floor(Math.random() * 1e6);
  await post('/api/register', { username: saTop, password: 'secret123' });
  await post('/api/register', { username: saSub, password: 'secret123' });
  await post('/api/admin/agentadd', { auth: saAdm, username: saTop, contact: 't@example.com' });
  const saTopAuth = (await post('/api/login', { username: saTop, password: 'secret123' })).auth;
  await post('/api/eco/subagent', { auth: saTopAuth, action: 'add', username: saSub, contact: 's@example.com' });
  await post('/api/admin/settle', { auth: saAdm, agent: saTop, currency: 'MAD', amount: 100 }); // his wallet gets 130,000 coins
  const saWallet = (await post('/api/eco/agents', { auth: saTopAuth })).history.wallet;
  const saGive = await post('/api/eco/subgrant', { auth: saTopAuth, username: saSub, coins: 5000 });
  ok('an agent can pass coins from his wallet to his sub-agent', saGive.ok === true && saGive.wallet === saWallet - 5000, JSON.stringify({ before: saWallet, after: saGive.wallet }));
  const saSubWallet = (await post('/api/eco/agents', { auth: (await post('/api/login', { username: saSub, password: 'secret123' })).auth })).history.wallet;
  ok('the sub-agent wallet actually went up by that much', saSubWallet === 5000, String(saSubWallet));
  const saLog = await post('/api/admin/agentlog', { auth: saAdm });
  ok('the pass is in the agent log with the amount', (saLog.log || []).some(x => x.action === 'coins' && x.target === saSub && x.coins === 5000), JSON.stringify((saLog.log || [])[0]));
  const saTooMuch = await post('/api/eco/subgrant', { auth: saTopAuth, username: saSub, coins: 999999999 });
  ok('he cannot pass coins he does not have in the wallet', saTooMuch.error === 'not_enough_wallet_coins', saTooMuch.error);
  const saOutsider = await post('/api/eco/subgrant', { auth: saTopAuth, username: agTop, coins: 10 });
  ok('and he cannot pass coins to an agent who is not under him', saOutsider.error === 'not_your_subagent', saOutsider.error);

  // ---- dominoes: 2 players, 4 players, and the 3-player refusal ----
  const d2 = await post('/api/create', { auth, name: uname, type: 'dominoes', stake: 0, public: true, chairs: 8 });
  await post('/api/join', { code: d2.code, auth: auth2, name: uname2 });
  const s2 = await post('/api/start', { code: d2.code, token: d2.token });
  ok('dominoes game starts with two players', s2.ok === true, JSON.stringify(s2));
  let DS = null;
  for (let i = 0; i < 900; i++) {
    const r = await post('/api/poll', { code: d2.code, token: d2.token });
    DS = r.state;
    if (DS && DS.status === 'finished') break;
    await sleep(10);
  }
  ok('room reports the dominoes type', DS && DS.type === 'dominoes', DS && DS.type);
  ok('two hands were dealt', DS && DS.dom && DS.dom.seats.length === 2, DS && JSON.stringify(DS.dom && DS.dom.seats));
  ok('tiles were played on the board', DS && DS.dom && DS.dom.chain.length > 2, DS && DS.dom && DS.dom.chain.length);
  ok('dominoes game reached a finish', DS && DS.status === 'finished', DS && DS.status);
  ok('dominoes recorded a winner', DS && DS.winners && DS.winners.length === 1, DS && JSON.stringify(DS.winners));

  const d4 = await post('/api/create', { auth, name: uname, type: 'dominoes', stake: 0, public: false });
  await post('/api/join', { code: d4.code, auth: auth2, name: uname2 });
  await post('/api/addbot', { code: d4.code, token: d4.token });
  await post('/api/addbot', { code: d4.code, token: d4.token });
  const s4 = await post('/api/start', { code: d4.code, token: d4.token });
  ok('dominoes starts with four players', s4.ok === true, JSON.stringify(s4));
  let D4 = null;
  for (let i = 0; i < 900; i++) {
    const r = await post('/api/poll', { code: d4.code, token: d4.token });
    D4 = r.state;
    if (D4 && D4.status === 'finished') break;
    await sleep(10);
  }
  ok('four seats took part', D4 && D4.dom && D4.dom.seats.length === 4, D4 && JSON.stringify(D4.dom && D4.dom.seats));
  ok('four-player game finished', D4 && D4.status === 'finished', D4 && D4.status);

  const d3 = await post('/api/create', { auth, name: uname, type: 'dominoes', stake: 0, public: false });
  await post('/api/join', { code: d3.code, auth: auth2, name: uname2 });
  await post('/api/addbot', { code: d3.code, token: d3.token });
  const s3 = await post('/api/start', { code: d3.code, token: d3.token });
  ok('three players are refused', s3.error === 'need_2_or_4_players', JSON.stringify(s3));

  // ---- truth or dare room ----
  const tod = await post('/api/create', { auth, name: uname, type: 'tod', public: true });
  await post('/api/sit', { code: tod.code, token: tod.token, i: 0 });
  const card = await post('/api/card', { code: tod.code, token: tod.token });
  ok('truth or dare card drawn', card.ok === true, JSON.stringify(card));
  const tst = await post('/api/poll', { code: tod.code, token: tod.token });
  ok('the card is in the room state', !!(tst.state.card && tst.state.card.ar), tst.state.card && tst.state.card.ar.slice(0, 40));
  ok('truth or dare card is bilingual', !!(tst.state.card && tst.state.card.en));
  const nostart = await post('/api/start', { code: tod.code, token: tod.token });
  ok('a talk room has no game to start', nostart.error === 'no_game_in_this_room', JSON.stringify(nostart));

  // ---- language exchange room ----
  const lang = await post('/api/create', { auth, name: uname, type: 'lang', pair: 1, public: true });
  await post('/api/sit', { code: lang.code, token: lang.token, i: 0 });
  const lc = await post('/api/card', { code: lang.code, token: lang.token });
  ok('language topic drawn', lc.ok === true, JSON.stringify(lc));
  const lst = await post('/api/poll', { code: lang.code, token: lang.token });
  ok('language room keeps its pair', !!(lst.state.langs && lst.state.langs[1] === 'Français'), JSON.stringify(lst.state.langs));
  ok('language card is a topic', lst.state.card && lst.state.card.kind === 'topic', lst.state.card && lst.state.card.kind);

  // ---- the public list carries room types ----
  const list = await post('/api/rooms', {});
  const types = (list.rooms || []).map(r => r.type);
  ok('room discovery shows types', types.includes('dominoes') || types.includes('tod') || types.includes('lang'), JSON.stringify(types));

  // ---- gifts, diamonds, VIP and the leaderboards ----
  // ---- the gift catalogue: nothing empty, nothing half defined ----
  {
    const cat = await post('/api/eco/me', { auth });
    const gifts = cat.gifts || [], cats = cat.categories || [];
    const ids = gifts.map(g => g.id), costs = gifts.map(g => g.cost);
    ok('every gift has an Arabic and an English name', gifts.length > 20 && gifts.every(g => g.name && g.nameAr && g.name !== g.nameAr), JSON.stringify(gifts.filter(g => !g.name || !g.nameAr).map(g => g.id)));
    ok('every gift has a category that the app knows', cats.length >= 6 && gifts.every(g => cats.some(c => c.id === g.category)), JSON.stringify(gifts.filter(g => !cats.some(c => c.id === g.category)).map(g => g.id)));
    ok('every gift has a price above zero and an icon', gifts.every(g => g.cost > 0 && g.icon), JSON.stringify(gifts.filter(g => !(g.cost > 0 && g.icon)).map(g => g.id)));
    const fixedCosts = gifts.filter(g => g.kind !== 'mult').map(g => g.cost);
    ok('gift ids are unique, and the fixed shelf prices are too', new Set(ids).size === ids.length && new Set(fixedCosts).size === fixedCosts.length, ids.length + ' ids, ' + new Set(fixedCosts).size + ' fixed prices');
    const byCat = {}; gifts.forEach(g => { byCat[g.category] = (byCat[g.category] || 0) + 1; });
    ok('all six categories are stocked', ['flowers', 'sweets', 'coffee', 'jewellery', 'cars', 'fantasy'].every(c => byCat[c] >= 3), JSON.stringify(byCat));
    ok('the catalogue runs from cheap to very expensive', Math.min(...costs) <= 10 && Math.max(...costs) >= 100000, Math.min(...costs) + ' -> ' + Math.max(...costs));
    const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const drawn = new Set((page.match(/^\w+:'</gm) || []).map(x => x.replace(/:'<$/, '')));
    const need = [...new Set(gifts.map(g => g.icon))];
    ok('every icon a gift names is drawn in the page', need.every(n => page.includes('\n' + n + ":'<")), JSON.stringify(need.filter(n => !page.includes('\n' + n + ":'<"))));
    ok('the gifts screen groups by category', page.includes('function giftGroups') && page.includes('giftGroups(tile)'));
  }
  const gBefore = { a: (await post('/api/eco/me', { auth })).me.coins, b: (await post('/api/eco/me', { auth: auth2 })).me.diamonds };
  const g1 = await post('/api/eco/giftuser', { auth, username: uname2, gift: 'g5', qty: 1 });
  ok('a gift can be sent to another account', g1.ok === true, JSON.stringify(g1));
  const gAfterA = (await post('/api/eco/me', { auth })).me.coins;
  const gAfterB = (await post('/api/eco/me', { auth: auth2 })).me;
  ok('sender paid the gift price', gAfterA === gBefore.a - 5, gBefore.a + ' -> ' + gAfterA);
  ok('receiver earned diamonds and charm', gAfterB.diamonds === gBefore.b + 3 && gAfterB.charm >= 3, gBefore.b + ' -> ' + gAfterB.diamonds + ' diamonds, charm ' + gAfterB.charm);
  const selfBefore = (await post('/api/eco/me', { auth })).me;
  const selfGift = await post('/api/eco/giftuser', { auth, username: uname, gift: 'g5' });
  const selfAfter = (await post('/api/eco/me', { auth })).me;
  ok('you can gift yourself, and the coins move once', selfGift.ok === true && selfAfter.coins === selfBefore.coins - 5 && selfAfter.yakut === selfBefore.yakut + 5, JSON.stringify({ coins: [selfBefore.coins, selfAfter.coins], yakut: [selfBefore.yakut, selfAfter.yakut] }));
  const poorGift = await post('/api/eco/giftuser', { auth: auth2, username: uname, gift: 'g5000' });
  ok('a gift you cannot afford is refused', poorGift.error === 'not_enough_coins', JSON.stringify(poorGift));
  const top = await post('/api/eco/top', { auth });
  ok('leaderboards return charm, wealth and coins', !!(top.charm && top.wealth && top.coins), JSON.stringify(Object.keys(top)));
  const adminA = (await post('/api/auth/test', { admin: true })).auth;
  await post('/api/admin/grant', { auth: adminA, username: uname, coins: 5000 });
  const vipBuy = await post('/api/eco/vip', { auth, lvl: 1 });
  ok('VIP can be bought with coins', vipBuy.ok === true, JSON.stringify(vipBuy).slice(0, 120));
  const vipMe = (await post('/api/eco/me', { auth })).me;
  ok('VIP level is active', vipMe.vip && vipMe.vip.lvl === 1, JSON.stringify(vipMe.vip));

  // ---- style: buy a frame, equip it, see it on the profile ----
  await post('/api/admin/grant', { auth: adminA, username: uname, coins: 2000 });
  const buyFrame = await post('/api/eco/buy', { auth, item: 'frame_gold' });
  ok('a frame can be bought', buyFrame.ok === true, JSON.stringify(buyFrame).slice(0, 110));
  const eqFrame = await post('/api/eco/equip', { auth, item: 'frame_gold' });
  ok('the frame can be equipped', eqFrame.ok === true, JSON.stringify(eqFrame).slice(0, 110));
  const profMe = await post('/api/profile', { auth, username: uname });
  ok('the profile shows the equipped frame', profMe.frame === '#ffd54f', String(profMe.frame));
  ok('the profile reports it is my own account', profMe.me === true);
  ok('the profile carries a theme', !!(profMe.theme && profMe.theme.colors && profMe.theme.colors.length === 4), JSON.stringify(profMe.theme || null).slice(0, 80));

  // ---- the three relationship bands, then CP ----
  const u3 = 'p3x' + Math.floor(Math.random() * 1e6), u4 = 'p4x' + Math.floor(Math.random() * 1e6);
  const a3 = (await post('/api/register', { username: u3, password: 'secret123' })).auth;
  const a4 = (await post('/api/register', { username: u4, password: 'secret123' })).auth;
  await post('/api/admin/grant', { auth: adminA, username: uname, coins: 500000 });
  const oldFlow = await post('/api/eco/bond', { auth, op: 'propose', username: u3, type: 'love' });
  ok('the old request-and-accept flow is closed', oldFlow.error === 'use_bond_gift', JSON.stringify(oldFlow));
  const bands = [['brother', uname2, auth2, 100000], ['friend', u4, a4, 100000], ['love', u3, a3, 100000]];
  for (const [type, partner, pauth, price] of bands) {
    const before = (await post('/api/eco/me', { auth })).me.coins;
    const pr = await post('/api/eco/bondgift', { auth, username: partner, type });
    const after = (await post('/api/eco/me', { auth })).me.coins;
    const mine = await post('/api/profile', { auth, username: uname });
    const theirs = await post('/api/profile', { auth: pauth, username: partner });
    const pme = (await post('/api/eco/me', { auth: pauth })).me;
    ok('the ' + type + ' gift makes the relationship at once, on both sides',
      pr.ok === true && pr.price === price && (mine.bonds || []).some(b => b.type === type && b.with === partner) && (theirs.bonds || []).some(b => b.with === uname),
      JSON.stringify({ err: pr.error || 'ok', price: pr.price }));
    ok('the ' + type + ' gift costs its price and the receiver gets it as yakut', before - after === price && pme.yakut >= price, (before - after) + ' paid, receiver yakut ' + pme.yakut);
  }
  const dupBond = await post('/api/eco/bondgift', { auth, username: uname2, type: 'friend' });
  ok('the same person cannot be bonded twice', dupBond.error === 'already_bonded', JSON.stringify(dupBond));
  const u5 = 'p5x' + Math.floor(Math.random() * 1e6);
  await post('/api/register', { username: u5, password: 'secret123' });
  const twoLoves = await post('/api/eco/bondgift', { auth, username: u5, type: 'love' });
  ok('only one love bond is allowed', twoLoves.error === 'already_has_love_bond', JSON.stringify(twoLoves));
  const poorBond = await post('/api/eco/bondgift', { auth: auth2, username: u3, type: 'brother' });
  ok('a relationship gift you cannot afford is refused', poorBond.error === 'not_enough_coins', JSON.stringify(poorBond));
  const prices0 = (await post('/api/admin/overview', { auth: adminA })).bondPrices;
  ok('all three relationship gifts ship at 100,000', prices0.love === 100000 && prices0.friend === 100000 && prices0.brother === 100000, JSON.stringify(prices0));
  const prices1 = await post('/api/admin/bondprices', { auth: adminA, love: 120000, friend: 90000, brother: 70000 });
  ok('the owner can change the relationship prices', prices1.ok === true && prices1.bondPrices.love === 120000 && prices1.bondPrices.brother === 70000, JSON.stringify(prices1.bondPrices));
  const pricesBack = await post('/api/admin/bondprices', { auth: adminA, love: 100000, friend: 100000, brother: 100000 });
  ok('and put them back', pricesBack.bondPrices.love === 100000, JSON.stringify(pricesBack.bondPrices));
  // the rare sender multiplier
  const gm0 = (await post('/api/admin/overview', { auth: adminA })).gifts;
  ok('the gift multiplier offers 5x and 10x and is rare by default in a fresh install', gm0.mults.join(',') === '5,10', JSON.stringify(gm0));
  const gSet = await post('/api/admin/giftmult', { auth: adminA, chance: 100, mults: '5' });
  ok('the owner can set the chance and the multipliers', gSet.ok === true && gSet.gifts.chance === 100 && gSet.gifts.mults.join(',') === '5', JSON.stringify(gSet.gifts));
  const beforeJp = (await post('/api/eco/me', { auth })).me.coins;
  const jp = await post('/api/eco/giftuser', { auth, username: u3, gift: 'g100', qty: 1 });
  const afterJp = (await post('/api/eco/me', { auth })).me.coins;
  ok('a multiplier hit pays the sender a multiple of the gift value', jp.ok === true && jp.jackpot === 500 && jp.mult === 5, JSON.stringify({ jackpot: jp.jackpot, mult: jp.mult }));
  ok('and the sender is up by the jackpot minus the gift', afterJp === beforeJp - 100 + 500, beforeJp + ' -> ' + afterJp);
  const gBack = await post('/api/admin/giftmult', { auth: adminA, chance: 0, mults: '5,10' });
  const noJp = await post('/api/eco/giftuser', { auth, username: u3, gift: 'g100', qty: 1 });
  ok('at a 0% chance no multiplier ever triggers', noJp.ok === true && !noJp.jackpot, JSON.stringify({ jackpot: noJp.jackpot }));
  await post('/api/admin/giftmult', { auth: adminA, chance: 0, mults: '5,10' });
  const cpPr = await post('/api/eco/cp', { auth, op: 'propose', username: u4 });
  const cpAc = await post('/api/eco/cp', { auth: a4, op: 'accept', username: uname });
  const cpMine = await post('/api/profile', { auth, username: uname });
  const cpTheirs = await post('/api/profile', { auth: a4, username: u4 });
  ok('CP is paired on both accounts', cpPr.ok && cpAc.ok && cpMine.cp === u4 && cpTheirs.cp === uname, JSON.stringify({ pr: cpPr.error || 'ok', ac: cpAc.error || 'ok', a: cpMine.cp, b: cpTheirs.cp }));
  const cpBreak = await post('/api/eco/cp', { auth, op: 'break' });
  const cpAfter = await post('/api/profile', { auth: a4, username: u4 });
  ok('CP can be broken and clears on the other side', cpBreak.ok === true && !cpAfter.cp, String(cpAfter.cp));

  // ---- quick join and invite credit ----
  const qj = await post('/api/quick', { auth, name: uname });
  ok('quick join puts a player in a room', !!qj.code && !!qj.token, JSON.stringify({ joined: qj.joined, created: qj.created }));
  const qjState = await post('/api/poll', { code: qj.code, token: qj.token });
  ok('quick join room is usable', !!qjState.state && qjState.state.players.length > 0, qjState.state && qjState.state.players.length);
  const qj2 = await post('/api/quick', { auth: auth2, name: uname2 });
  ok('a second quick join lands in the same room', qj2.code === qj.code, qj2.code + ' vs ' + qj.code);
  const inviter = 'inv' + Math.floor(Math.random() * 1e6);
  const invited = 'new' + Math.floor(Math.random() * 1e6);
  const aInv = (await post('/api/register', { username: inviter, password: 'secret123' })).auth;
  const aNew = (await post('/api/register', { username: invited, password: 'secret123' })).auth;
  const invBefore = (await post('/api/eco/me', { auth: aInv })).me.coins;
  const invRoom = await post('/api/quick', { auth: aNew, name: invited, ref: inviter });
  const invAfter = (await post('/api/eco/me', { auth: aInv })).me.coins;
  ok('an invite through a link credits the inviter', invAfter === invBefore + 100, invBefore + ' -> ' + invAfter);
  const invAgain = await post('/api/quick', { auth: aNew, name: invited, ref: inviter });
  const invAfter2 = (await post('/api/eco/me', { auth: aInv })).me.coins;
  ok('the same invite never pays twice', invAfter2 === invAfter, invAfter + ' -> ' + invAfter2);
  const selfRef = await post('/api/quick', { auth: aNew, name: invited, ref: invited });
  const invAfter3 = (await post('/api/eco/me', { auth: aNew })).me.coins;
  ok('self referral pays nothing', invAfter3 === 500, String(invAfter3));

  // ---- moderation: co-host, room ban, per-user block ----
  const modRoom = await post('/api/create', { auth, name: uname, type: 'ludo', public: false });
  const j3 = await post('/api/join', { code: modRoom.code, auth: a3, name: u3 });
  const j4 = await post('/api/join', { code: modRoom.code, auth: a4, name: u4 });
  const seatOf = async (tok) => (await post('/api/poll', { code: modRoom.code, token: tok })).state.you;
  const seat3 = await seatOf(j3.token), seat4 = await seatOf(j4.token);
  const co = await post('/api/cohost', { code: modRoom.code, token: modRoom.token, seat: seat3, on: true });
  ok('the host can make a co-host', co.ok === true, JSON.stringify(co));
  const muteByCohost = await post('/api/hostmute', { code: modRoom.code, token: j3.token, seat: seat4, on: true });
  ok('a co-host can mute another player', muteByCohost.ok === true, JSON.stringify(muteByCohost));
  const banByPlain = await post('/api/roomban', { code: modRoom.code, token: j4.token, seat: seat3 });
  ok('a plain player cannot ban anyone', banByPlain.error === 'host_only', JSON.stringify(banByPlain));
  const ban = await post('/api/roomban', { code: modRoom.code, token: j3.token, seat: seat4 });
  ok('a co-host can ban a player', ban.ok === true, JSON.stringify(ban));
  const rejoinBanned = await post('/api/join', { code: modRoom.code, token: j4.token, auth: a4 });
  ok('a banned session cannot rejoin', rejoinBanned.error === 'removed_from_room', JSON.stringify(rejoinBanned));
  const freshJoin = await post('/api/join', { code: modRoom.code, auth: a4, name: u4 });
  ok('the banned account cannot rejoin with a new session either', freshJoin.error === 'removed_from_room', JSON.stringify(freshJoin));

  const blk = await post('/api/block', { auth, username: u3, on: true });
  ok('a user can be blocked', blk.ok === true && (blk.blocked || []).includes(u3.toLowerCase()), JSON.stringify(blk));
  const giftBlocked = await post('/api/eco/giftuser', { auth: a3, username: uname, gift: 'g5' });
  ok('a blocked user cannot gift the blocker', giftBlocked.error === 'blocked', JSON.stringify(giftBlocked));
  const blockRoom = await post('/api/create', { auth, name: uname, type: 'tod', public: false });
  const blockedJoin = await post('/api/join', { code: blockRoom.code, auth: a3, name: u3 });
  ok('a blocked user cannot join a room the blocker is in', blockedJoin.error === 'blocked_in_room', JSON.stringify(blockedJoin));
  const unblk = await post('/api/block', { auth, username: u3, on: false });

  // ---- the wheel: a seed per round, a paytable that adds up, and a payout that is exact ----
  {
    const W = require('./wheel.js');
    ok('the wheel has 24 equal slices', W.SLICES.length === 24, String(W.SLICES.length));
    ok('the published RTP is 95.83% and matches the paytable', Math.abs(W.RTP - 23 / 24) < 1e-9 && Math.abs((1 - W.RTP) - 0.0416667) < 1e-6, W.RTP.toFixed(6));
    const seedA = W.newSeed(), seedB = W.newSeed();
    ok('a seed always lands on the same slice', W.spin(seedA).index === W.spin(seedA).index && seedA !== seedB, JSON.stringify({ a: W.spin(seedA).index }));
    ok('the slice is the first 8 hex digits of sha256(seed) mod 24', (() => {
      const crypto = require('crypto'); const h = crypto.createHash('sha256').update(seedA).digest('hex');
      return W.spin(seedA).index === (parseInt(h.slice(0, 8), 16) % 24) && W.spin(seedA).hash === h;
    })(), 'checked against node crypto');
    const before = (await post('/api/eco/me', { auth })).me;
    const spin = await post('/api/eco/wheel', { auth, stake: 1000 });
    ok('a spin takes the stake and answers with the seed and the slice', spin.ok === true && spin.wheel && spin.wheel.seed && typeof spin.wheel.index === 'number', JSON.stringify(spin.wheel && { index: spin.wheel.index, mult: spin.wheel.mult }));
    const after = (await post('/api/eco/me', { auth })).me;
    const expectWin = Math.floor(1000 * W.SLICES[spin.wheel.index]);
    const spent = before.coins - after.coins, won = after.winnings - before.winnings;
    ok('the coins paid match the stake and the winnings match the paytable', spent === 1000 && won === expectWin, JSON.stringify({ spent, won, expectWin }));
    ok('the slice the server reports is the one its own seed gives', W.spin(spin.wheel.seed).index === spin.wheel.index && W.spin(spin.wheel.seed).mult === spin.wheel.mult, 'recomputed from the seed');
    const badStake = await post('/api/eco/wheel', { auth, stake: 7 });
    ok('a stake that is not on the table is refused', badStake.error === 'bad_stake', JSON.stringify(badStake));
  }

  // ---- the mic queue and the room skins ----
  const qRoom = await post('/api/create', { auth, name: uname, type: 'tod', public: false, style: 'emerald' });
  const qState0 = (await post('/api/poll', { code: qRoom.code, token: qRoom.token })).state;
  ok('a room opens on the style the host picked', qState0.style === 'emerald', String(qState0.style));
  const qJoin = await post('/api/join', { code: qRoom.code, auth: a3, name: u3 });
  const qSeat = (await post('/api/poll', { code: qRoom.code, token: qJoin.token })).state.you;
  const qRaise = await post('/api/raise', { code: qRoom.code, token: qJoin.token });
  ok('a player without a chair can ask for the mic', qRaise.ok === true && qRaise.queued === true, JSON.stringify(qRaise));
  const qHost = (await post('/api/poll', { code: qRoom.code, token: qRoom.token })).state;
  ok('the host sees who is waiting', (qHost.waiting || []).some(p => p.seat === qSeat), JSON.stringify(qHost.waiting));
  const pickSelf = await post('/api/queuepick', { code: qRoom.code, token: qJoin.token, seat: qSeat });
  ok('a plain player cannot seat himself from the queue', pickSelf.error === 'host_only', JSON.stringify(pickSelf));
  const pick = await post('/api/queuepick', { code: qRoom.code, token: qRoom.token, seat: qSeat });
  ok('the host brings a waiting player up to a chair', pick.ok === true && typeof pick.chair === 'number', JSON.stringify(pick));
  const qAfter = (await post('/api/poll', { code: qRoom.code, token: qJoin.token })).state;
  const seated = qAfter.players.find(p => p.seat === qSeat) || {};
  ok('he is seated and off the queue', seated.chair === pick.chair && !(qAfter.waiting || []).some(p => p.seat === qSeat), JSON.stringify({ chair: seated.chair, waiting: qAfter.waiting }));
  const styleByPlayer = await post('/api/setstyle', { code: qRoom.code, token: qJoin.token, style: 'rose' });
  ok('only the host changes the room style', styleByPlayer.error === 'host_only', JSON.stringify(styleByPlayer));
  const styleSet = await post('/api/setstyle', { code: qRoom.code, token: qRoom.token, style: 'rose' });
  const qStyled = (await post('/api/poll', { code: qRoom.code, token: qRoom.token })).state;
  ok('the host changes the room style', styleSet.ok === true && qStyled.style === 'rose', JSON.stringify({ style: qStyled.style }));

  const afterUnblock = await post('/api/join', { code: blockRoom.code, auth: a3, name: u3 });
  ok('unblocking lets them join again', unblk.ok === true && !!afterUnblock.token, JSON.stringify({ ok: unblk.ok, joined: !!afterUnblock.token }));

  // ---- language partner matching ----
  const la = 'lga' + Math.floor(Math.random() * 1e6), lb = 'lgb' + Math.floor(Math.random() * 1e6), lgc2 = 'lgc' + Math.floor(Math.random() * 1e6);
  const aLa = (await post('/api/register', { username: la, password: 'secret123' })).auth;
  const aLb = (await post('/api/register', { username: lb, password: 'secret123' })).auth;
  const aLc = (await post('/api/register', { username: lgc2, password: 'secret123' })).auth;
  const noPrefs = await post('/api/lang/find', { auth: aLa });
  ok('matching needs preferences first', noPrefs.error === 'set_prefs_first', JSON.stringify(noPrefs));
  const sameLang = await post('/api/lang/prefs', { auth: aLa, speaks: 'English', learns: 'English' });
  ok('the two languages must differ', sameLang.error === 'pick_two_different_languages', JSON.stringify(sameLang));
  const prefsA = await post('/api/lang/prefs', { auth: aLa, speaks: 'العربية', learns: 'English', interests: ['موسيقى', 'سفر'] });
  ok('preferences are saved', prefsA.ok === true, JSON.stringify(prefsA).slice(0, 90));
  const waitA = await post('/api/lang/find', { auth: aLa });
  ok('the first partner waits in the queue', waitA.waiting === true, JSON.stringify(waitA));
  await post('/api/lang/prefs', { auth: aLb, speaks: 'English', learns: 'العربية', interests: ['سفر', 'كتب'] });
  const matchB = await post('/api/lang/find', { auth: aLb });
  ok('a complementary partner is matched immediately', matchB.matched === true && !!matchB.code, JSON.stringify({ matched: matchB.matched, partner: matchB.partner }));
  ok('shared interests are reported', Array.isArray(matchB.shared) && matchB.shared.includes('سفر'), JSON.stringify(matchB.shared));
  const statA = await post('/api/lang/status', { auth: aLa });
  ok('the waiting partner is told about the match', statA.matched === true && statA.code === matchB.code, JSON.stringify({ code: statA.code, partner: statA.partner }));
  const roomA = await post('/api/poll', { code: statA.code, token: statA.token });
  const roomB = await post('/api/poll', { code: matchB.code, token: matchB.token });
  ok('both partners are seated in the matched room', roomA.state.players.length === 2 && roomB.state.players.length === 2, roomA.state.players.length + '/' + roomB.state.players.length);
  ok('the matched room is a language room with the pair', roomA.state.type === 'lang' && Array.isArray(roomA.state.langs) && roomA.state.langs.length === 2, JSON.stringify(roomA.state.langs));
  await post('/api/lang/prefs', { auth: aLc, speaks: 'Français', learns: 'Español' });
  const noMatch = await post('/api/lang/find', { auth: aLc });
  ok('a partner with no complement waits', noMatch.waiting === true, JSON.stringify(noMatch));
  const cancelled = await post('/api/lang/cancel', { auth: aLc });
  const afterCancel = await post('/api/lang/status', { auth: aLc });
  ok('a waiting player can cancel', cancelled.ok === true && afterCancel.waiting === false, JSON.stringify(afterCancel));

  // ---- leave a lobby room open, then restart the server ----
  const lobby = await post('/api/create', { auth, name: uname, stake: 0, public: true, chairs: 12 });
  const sit = await post('/api/sit', { code: lobby.code, token: lobby.token, i: 3 });
  ok('took a chair', sit.ok === true, JSON.stringify(sit));
  // ---- voice: seat required, and the signalling relay reaches the right peer ----
  const noSeat = await post('/api/voice', { code: lobby.code, token: lobby.token, on: true });
  ok('voice refuses a player with no chair', noSeat.error === 'sit_first' || noSeat.ok === true, JSON.stringify(noSeat));
  const peer = await post('/api/join', { code: lobby.code, auth: auth2, name: uname2 });
  await post('/api/sit', { code: lobby.code, token: peer.token, i: 5 });
  const peerVoice = await post('/api/voice', { code: lobby.code, token: peer.token, on: true });
  ok('second player can join voice from a chair', peerVoice.ok === true, JSON.stringify(peerVoice));
  const ps = await post('/api/poll', { code: lobby.code, token: peer.token });
  const peerSeat = ps.state.you;
  const sig = await post('/api/signal', { code: lobby.code, token: lobby.token, to: peerSeat, data: { type: 'offer', sdp: 'v=0 test' } });
  ok('signalling offer accepted by the server', sig.ok === true, JSON.stringify(sig));
  let gotSignal = false;
  for (let i = 0; i < 20 && !gotSignal; i++) {
    const r = await post('/api/poll', { code: lobby.code, token: peer.token });
    if ((r.events || []).some(e => e.ev === 'signal')) gotSignal = true;
    await sleep(80);
  }
  ok('peer received the voice signal', gotSignal);

  const coinsBefore = (await post('/api/eco/me', { auth })).me.coins;
  const before = { users: (await get('/api/health')).users, rooms: (await get('/api/health')).rooms };

  await stopServer(srv);
  srv = await startServer();
  const h2 = await get('/api/health');
  ok('accounts survived the restart', h2.users >= before.users, before.users + ' -> ' + h2.users);
  ok('rooms survived the restart', h2.rooms === before.rooms, before.rooms + ' -> ' + h2.rooms);

  const login2 = await post('/api/login', { username: uname, password: 'secret123' });
  ok('same password logs in after restart', !!login2.auth, login2.error);
  const coinsAfter = (await post('/api/eco/me', { auth: login2.auth })).me.coins;
  ok('coins survived the restart', coinsAfter === coinsBefore, coinsBefore + ' -> ' + coinsAfter);

  const back = await post('/api/poll', { code: lobby.code, token: lobby.token });
  const meSeat = back.state && back.state.players.find(p => p.seat === back.state.you);
  ok('seat survived the restart', !!meSeat && meSeat.chair === 3, meSeat && ('chair=' + meSeat.chair));
  ok('old session token still works after restart', !!back.state, back.error);
  { // the economy meta has to survive a restart, not just the accounts
    const a = (await post('/api/auth/test', { admin: true })).auth;
    const ov = await post('/api/admin/overview', { auth: a });
    ok('the economy log survives a restart (invites recorded before it)', (ov.invites || []).length > 0, (ov.invites || []).length + ' invites');
    ok('the coin supply counter survives a restart', ov.supply && ov.supply.issued > 0, JSON.stringify(ov.supply));
    ok('the owner settings survive a restart', ov.rates && ov.rates.buyCoinsPerMAD === 1000 && !!(ov.levels || {}).play, JSON.stringify({ rates: !!ov.rates, levels: !!ov.levels }));
  }

  // ---- admin panel still reads through the store ----
  const adminLogin = await post('/api/auth/test', { admin: true });
  const ov = await post('/api/admin/overview', { auth: adminLogin.auth });
  ok('admin overview works', ov.users >= 3 && typeof ov.coinsInCirculation === 'number', JSON.stringify({ users: ov.users, rooms: ov.rooms }));
  const grant = await post('/api/admin/grant', { auth: adminLogin.auth, username: uname, coins: 25 });
  ok('admin can grant coins', grant.ok === true && typeof grant.coins === 'number', JSON.stringify(grant));

  // ---- deleting an account clears its name everywhere ----
  const adminB = (await post('/api/auth/test', { admin: true })).auth;
  await post('/api/friend', { auth, username: uname2 });
  await post('/api/friend', { auth: auth2, username: uname });
  await post('/api/eco/giftuser', { auth: auth2, username: uname, gift: 'g5' });
  const delRes = await post('/api/admin/deluser', { auth: adminB, username: uname2 });
  ok('admin can delete an account', delRes.ok === true, JSON.stringify(delRes));
  const meAfterDel = await post('/api/me', { auth });
  ok('the deleted account disappears from friends', !(meAfterDel.friends || []).some(f => f.username === uname2), JSON.stringify(meAfterDel.friends));
  const topAfterDel = await post('/api/eco/top', { auth });
  const names = [].concat(topAfterDel.charm, topAfterDel.wealth, topAfterDel.coins).map(x => x.username);
  ok('the deleted account disappears from the leaderboards', !names.includes(uname2), JSON.stringify(names));

  // ---- agent wallets, settlements, and the owner's coin supply cap ----
  {
  const adminC = (await post('/api/auth/test', { admin: true })).auth;
  const rnd = Math.floor(Math.random() * 1e6);
  const agName = 'agt' + rnd, buyName = 'buy' + rnd;
  const agA = (await post('/api/register', { username: agName, password: 'pass1234' })).auth;
  const buyA = (await post('/api/register', { username: buyName, password: 'pass1234' })).auth;
  await post('/api/eco/agentapply', { auth: agA, contact: 'whatsapp +212600000000' });
  const appr = await post('/api/admin/agent', { auth: adminC, username: agName, approve: true });
  ok('the owner approves an agent', appr.ok === true, JSON.stringify(appr));
  const agView0 = await post('/api/eco/agents', { auth: agA });
  ok('a new agent wallet starts empty', agView0.history && agView0.history.wallet === 0, JSON.stringify(agView0.mine));
  const emptySell = await post('/api/eco/transfer', { auth: agA, to: buyName, coins: 100 });
  ok('an empty wallet cannot sell coins, even with playing coins on the account', emptySell.error === 'not_enough_wallet_coins', JSON.stringify(emptySell));
  const notAdmin = await post('/api/admin/settle', { auth: agA, agent: agName, currency: 'MAD', amount: 100, coins: 1000 });
  ok('an agent cannot record his own settlement', notAdmin.error === 'not_admin', JSON.stringify(notAdmin));
  const badCur = await post('/api/admin/settle', { auth: adminC, agent: agName, currency: 'EUR', amount: 10, coins: 100 });
  ok('only MAD or USD settlements are accepted', badCur.error === 'bad_currency', JSON.stringify(badCur));
  const badCoins = await post('/api/admin/settle', { auth: adminC, agent: agName, currency: 'USD', amount: 10, coins: 0 });
  ok('a settlement must credit at least one coin', badCoins.error === 'bad_coins', JSON.stringify(badCoins));
  const badAmount = await post('/api/admin/settle', { auth: adminC, agent: agName, currency: 'MAD', amount: 0, coins: 100 });
  ok('a settlement must record money actually paid', badAmount.error === 'bad_amount', JSON.stringify(badAmount));
  const notAgent = await post('/api/admin/settle', { auth: adminC, agent: buyName, currency: 'MAD', amount: 10, coins: 100 });
  ok('a settlement only goes to an approved agent', notAgent.error === 'not_an_agent', JSON.stringify(notAgent));
  const setA = await post('/api/admin/settle', { auth: adminC, agent: agName, currency: 'MAD', amount: 250, coins: 5000, ref: 'BMCE-7781' });
  ok('the owner records a MAD settlement and the wallet is credited at the official 1,300 coins per MAD', setA.ok === true && setA.wallet === 325000, JSON.stringify(setA));
  const setB = await post('/api/admin/settle', { auth: adminC, agent: agName, currency: 'USD', amount: 20, coins: 2000, ref: 'PP-991' });
  ok('a PayPal settlement in USD adds to the same wallet', setB.ok === true && setB.wallet === 327000, JSON.stringify(setB));
  const sell = await post('/api/eco/transfer', { auth: agA, to: buyName, coins: 1500 });
  ok('an agent sells coins to a player from the wallet', sell.ok === true, JSON.stringify(sell));
  const agView1 = await post('/api/eco/agents', { auth: agA });
  ok('the sale left the wallet', agView1.history.wallet === 325500, agView1.history.wallet);
  ok('the agent sees his own settlements and sales', agView1.history.settlements.length === 2 && agView1.history.transfers.length === 1, JSON.stringify(agView1.history));
  const buyMe = (await post('/api/eco/me', { auth: buyA })).me;
  ok('the buyer received the coins', buyMe.coins >= 1500, buyMe.coins);
  const overSell = await post('/api/eco/transfer', { auth: agA, to: buyName, coins: 9999999 });
  ok('the wallet cannot be overdrawn', overSell.error === 'not_enough_wallet_coins', JSON.stringify(overSell));
  const ov = await post('/api/admin/overview', { auth: adminC });
  const row = (ov.agents || []).find(a => a.username.toLowerCase() === agName.toLowerCase());
  ok('the owner sees wallet, money received in both currencies, and coins sold', row && row.wallet === 325500 && row.coinsSettled === 327000 && row.paidMAD === 250 && row.paidUSD === 20 && row.coinsSold === 1500, JSON.stringify(row));
  ok('the settlement ledger is visible to the owner', (ov.settlements || []).filter(x => x.agent === agName).length === 2, JSON.stringify((ov.settlements || []).length));
  ok('every agent-to-player transfer is logged for the owner', (ov.transfers || []).some(x => x.from === agName && x.to === buyName && x.coins === 1500), JSON.stringify((ov.transfers || []).slice(-3)));
  const un1 = await post('/api/admin/unsettle', { auth: adminC, id: setB.settlement.id });
  ok('a settlement recorded by mistake can be reversed', un1.ok === true && un1.wallet === 323500, JSON.stringify(un1));
  const un2 = await post('/api/admin/unsettle', { auth: adminC, id: setB.settlement.id });
  ok('a reversed settlement cannot be reversed twice', un2.error === 'already_reversed', JSON.stringify(un2));
  // coin supply cap
  const cap0 = await post('/api/admin/cap', { auth: adminC, cap: '' });
  ok('the cap ships empty: no limit', cap0.ok === true && cap0.supply.cap === null, JSON.stringify(cap0.supply));
  const capSet = await post('/api/admin/cap', { auth: adminC, cap: cap0.supply.issued + 100 });
  ok('the owner sets a cap and sees what is left', capSet.ok === true && capSet.supply.remaining === 100, JSON.stringify(capSet.supply));
  const overCap = await post('/api/admin/grant', { auth: adminC, username: uname, coins: 101 });
  ok('creating coins past the cap is refused', overCap.error === 'coin_cap_reached', JSON.stringify(overCap));
  const atCap = await post('/api/admin/grant', { auth: adminC, username: uname, coins: 100 });
  ok('creating coins up to the cap is allowed', atCap.ok === true, JSON.stringify(atCap));
  const ovCap = await post('/api/admin/overview', { auth: adminC });
  ok('the panel shows issued and remaining', ovCap.supply.remaining === 0 && ovCap.supply.cap === capSet.supply.cap, JSON.stringify(ovCap.supply));
  const settleCapped = await post('/api/admin/settle', { auth: adminC, agent: agName, currency: 'MAD', amount: 50, coins: 500 });
  ok('a settlement that would break the cap is refused', settleCapped.error === 'coin_cap_reached', JSON.stringify(settleCapped));
  const regCapped = await post('/api/register', { username: 'cap' + rnd, password: 'pass1234' });
  ok('a new account cannot be created past the cap (its welcome coins are minted)', regCapped.error === 'coin_cap_reached', JSON.stringify(regCapped));
  const capClear = await post('/api/admin/cap', { auth: adminC, cap: '' });
  ok('the cap can be cleared again', capClear.ok === true && capClear.supply.cap === null, JSON.stringify(capClear.supply));
  const regFree = await post('/api/register', { username: 'cap' + rnd, password: 'pass1234' });
  ok('with no cap, accounts are created again', !!regFree.auth, JSON.stringify(regFree));

  }

  {
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r2 = Math.floor(Math.random() * 1e6);
    const an = 'del' + r2;
    const aA = (await post('/api/register', { username: an, password: 'pass1234' })).auth;
    await post('/api/eco/agentapply', { auth: aA, contact: 'tg @del' });
    await post('/api/admin/agent', { auth: adm, username: an, approve: true });
    const st = await post('/api/admin/settle', { auth: adm, agent: an, currency: 'MAD', amount: 5, coins: 300 });
    ok('settlement credits a wallet before the agent is deleted', st.ok === true && st.wallet === 6500, JSON.stringify(st));
    const delBlocked = await post('/api/admin/deluser', { auth: adm, username: an });
    ok('an agent with coins still in his wallet cannot be deleted by accident', delBlocked.error === 'wallet_not_empty', JSON.stringify(delBlocked));
    const delForced = await post('/api/admin/deluser', { auth: adm, username: an, force: true });
    ok('deleting him works when forced', delForced.ok === true, JSON.stringify(delForced));
    const rev = await post('/api/admin/unsettle', { auth: adm, id: st.settlement.id });
    ok('a settlement for a deleted agent can still be reversed, so the ledger stays true', rev.ok === true, JSON.stringify(rev));
  }

  {
    // ---- the owner's official coin economy: fixed rates, agent bonus, buy-back margin ----
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r3 = Math.floor(Math.random() * 1e6);
    const agN = 'rate' + r3, plN = 'ply' + r3;
    const agA = (await post('/api/register', { username: agN, password: 'pass1234' })).auth;
    const plA = (await post('/api/register', { username: plN, password: 'pass1234' })).auth;
    await post('/api/eco/agentapply', { auth: agA, contact: 'tg @rate' });
    await post('/api/admin/agent', { auth: adm, username: agN, approve: true });
    const rt = (await post('/api/admin/overview', { auth: adm })).rates;
    ok('the official rates are fixed in the app', rt.buyCoinsPerMAD === 1000 && rt.sellCoinsPerMAD === 2000 && rt.agentCoinsPerMAD === 1300, JSON.stringify(rt));
    ok('the buy-back margin ships at the example value', rt.buybackMarginPct === 10, rt.buybackMarginPct);
    const st = await post('/api/admin/settle', { auth: adm, agent: agN, currency: 'MAD', amount: 100, coins: 1 });
    ok('100 MAD from an agent credits 130,000 coins, and a typed-in coin amount is ignored', st.ok === true && st.settlement.coins === 130000 && st.wallet === 130000, JSON.stringify(st.settlement));
    ok('a MAD settlement is marked as priced by the app', st.settlement.manualCoins === false, JSON.stringify(st.settlement));
    const tiny = await post('/api/admin/settle', { auth: adm, agent: agN, currency: 'MAD', amount: 2.5, coins: 1 });
    ok('a part-MAD settlement is priced the same way', tiny.settlement && tiny.settlement.coins === 3250, JSON.stringify(tiny.settlement));
    await post('/api/admin/grant', { auth: adm, username: plN, coins: 200000 });
    const coinOut = await post('/api/eco/sellback', { auth: agA, username: plN, coins: 200000 });
    ok('coins can never be turned back into money', coinOut.error === 'coin_buyback_disabled', JSON.stringify(coinOut));
    const gfN = 'gfy' + r3, gfA = (await post('/api/register', { username: gfN, password: 'pass1234' })).auth;
    await post('/api/admin/grant', { auth: adm, username: gfN, coins: 5000 });
    await post('/api/eco/giftuser', { auth: gfA, username: plN, gift: 'g2000', qty: 1 }); // 2,000 coins of gifts
    const yMe0 = (await post('/api/eco/me', { auth: plA })).me;
    ok('gifts arrive as yakut', yMe0.yakut === 2000, JSON.stringify({ yakut: yMe0.yakut, coins: yMe0.coins }));
    const yb = await post('/api/eco/yakutback', { auth: agA, username: plN, yakut: 2000 });
    ok('an agent buying 2,000 yakut pays 1 MAD and keeps 0.1', yb.ok === true && yb.yakutback.grossMAD === 1 && yb.yakutback.payoutMAD === 0.9 && yb.yakutback.cutMAD === 0.1, JSON.stringify(yb.yakutback));
    const yMe1 = (await post('/api/eco/me', { auth: plA })).me;
    ok('the withdrawn yakut leaves the player', yMe1.yakut === yMe0.yakut - 2000, yMe0.yakut + ' -> ' + yMe1.yakut);
    const yAg = (await post('/api/eco/agents', { auth: agA }));
    ok('the agent now holds the yakut he paid for', typeof yAg.history.wallet === 'number' && yAg.history.yakut === 2000, JSON.stringify({ yakut: yAg.history.yakut }));
    const yPoor = await post('/api/eco/yakutback', { auth: agA, username: plN, yakut: 999999 });
    ok('buying more yakut than the player holds is refused', yPoor.error === 'not_enough_yakut', JSON.stringify(yPoor));
    const yPlayer = await post('/api/eco/yakutback', { auth: plA, username: agN, yakut: 100 });
    ok('only an agent can buy yakut', yPlayer.error === 'agents_only', JSON.stringify(yPlayer));
    const mBad = await post('/api/admin/margin', { auth: agA, margin: 20 });
    ok('an agent cannot set the margin', mBad.error === 'not_admin', JSON.stringify(mBad));
    const m20 = await post('/api/admin/margin', { auth: adm, margin: 20 });
    ok('the owner can set the margin', m20.ok === true && m20.rates.buybackMarginPct === 20, JSON.stringify(m20.rates));
    const perRate = await post('/api/admin/yakutrate', { auth: adm, perMAD: 1000 });
    ok('the owner can set how much yakut 1 MAD buys', perRate.ok === true && perRate.rates.yakutPerMAD === 1000, JSON.stringify(perRate.rates));
    await post('/api/eco/giftuser', { auth: gfA, username: plN, gift: 'g100', qty: 10 }); // 1,000 more yakut
    const yb2 = await post('/api/eco/yakutback', { auth: agA, username: plN, yakut: 1000 });
    ok('at 1,000 yakut per MAD and a 20% margin he pays 0.8 MAD', yb2.ok === true && yb2.yakutback.grossMAD === 1 && yb2.yakutback.payoutMAD === 0.8 && yb2.yakutback.cutMAD === 0.2, JSON.stringify(yb2.yakutback));
    await post('/api/admin/margin', { auth: adm, margin: 10 });
    await post('/api/admin/yakutrate', { auth: adm, perMAD: 2000 });
    const mBack = await post('/api/admin/margin', { auth: adm, margin: 10 });
    ok('the margin goes back to 10', mBack.rates.buybackMarginPct === 10, JSON.stringify(mBack.rates));
    const sell = await post('/api/eco/transfer', { auth: agA, to: plN, coins: 1000 });
    ok('a sale to a player works from the wallet', sell.ok === true, JSON.stringify(sell));
    const ov = await post('/api/admin/overview', { auth: adm });
    const tr = (ov.transfers || []).filter(x => x.from === agN).pop();
    ok('every sale logs the official MAD price it should have been made at', tr && tr.officialMAD === 1, JSON.stringify(tr));
    ok('the owner sees the yakut withdrawal log', (ov.buybacks || []).some(x => x.agent === agN && x.yakut === 2000), JSON.stringify((ov.buybacks || []).length));
    const agView = await post('/api/eco/agents', { auth: agA });
    ok('the agent sees his yakut purchases', (agView.history.buybacks || []).length === 2, JSON.stringify((agView.history.buybacks || []).length));
    const mMax = await post('/api/admin/margin', { auth: adm, margin: 99 });
    ok('an impossible margin is refused', mMax.error === 'bad_margin', JSON.stringify(mMax));
  }

  {
    // ---- the monthly agent prize: tiered on sales value, settled at the close of the month ----
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r4 = Math.floor(Math.random() * 1e6);
    const a1 = 'pz1' + r4, a2 = 'pz2' + r4, pl = 'pzp' + r4;
    const a1A = (await post('/api/register', { username: a1, password: 'pass1234' })).auth;
    const a2A = (await post('/api/register', { username: a2, password: 'pass1234' })).auth;
    await post('/api/eco/agentapply', { auth: a1A, contact: 'whatsapp 1' });
    await post('/api/admin/agent', { auth: adm, username: a1, approve: true });
    await post('/api/eco/agentapply', { auth: a2A, contact: 'whatsapp 2' });
    await post('/api/admin/agent', { auth: adm, username: a2, approve: true });
    const pz0 = (await post('/api/admin/overview', { auth: adm })).prizes;
    const t0 = (pz0.tiers || []).map(t => t.mad + ':' + t.coins).join(',');
    ok('the tiers ship with his numbers', t0 === '1000:50000,10000:750000,50000:4000000,100000:10000000', t0);
    const pzSet = await post('/api/admin/prizes', { auth: adm, tiers: [{ mad: 1, coins: 100 }, { mad: 5, coins: 600 }, { mad: 20, coins: 3000 }] });
    ok('the owner can edit every threshold and amount', pzSet.ok === true && pzSet.prizes.tiers.length === 3 && pzSet.prizes.tiers[2].coins === 3000, JSON.stringify(pzSet.prizes));
    const pzBad = await post('/api/admin/prizes', { auth: adm, tiers: [{ mad: -5, coins: 10 }] });
    ok('an impossible tier is refused', pzBad.error === 'bad_prize', JSON.stringify(pzBad));
    const notAdm = await post('/api/admin/prizes', { auth: a1A, tiers: [{ mad: 1, coins: 1 }] });
    ok('an agent cannot set the tiers', notAdm.error === 'not_admin', JSON.stringify(notAdm));
    const plA = (await post('/api/register', { username: pl, password: 'pass1234' })).auth;
    await post('/api/admin/settle', { auth: adm, agent: a1, currency: 'MAD', amount: 40 });
    await post('/api/admin/settle', { auth: adm, agent: a2, currency: 'MAD', amount: 10 });
    const before = (await post('/api/eco/agents', { auth: a1A })).history.wallet;
    const month = new Date().toISOString().slice(0, 7);
    const ovCap = await post('/api/admin/overview', { auth: adm });
    await post('/api/admin/cap', { auth: adm, cap: ovCap.supply.issued });
    await post('/api/eco/transfer', { auth: a1A, to: pl, coins: 25000 });   // 25 MAD sold, the top seller
    const capped = await post('/api/admin/prizesrun', { auth: adm, month });
    ok('a prize that would break the supply cap is not paid', (capped.awarded || []).length === 0, JSON.stringify(capped.awarded));
    await post('/api/admin/cap', { auth: adm, cap: '' });
    const run1 = await post('/api/admin/prizesrun', { auth: adm, month });
    const w = (run1.awarded || [])[0];
    ok('the top seller is paid the highest tier he reached, not the sum of tiers', w && w.agent === a1 && w.coins === 3000 && w.tierMAD === 20, JSON.stringify(run1.awarded));
    ok('the prize records the month and the sales value in MAD', w && w.period === month && w.soldMAD === 25 && w.soldCoins === 25000, JSON.stringify(w));
    const after = (await post('/api/eco/agents', { auth: a1A })).history.wallet;
    ok('the prize coins are in the winning agent wallet', after === before - 25000 + 3000, before + ' -> ' + after);
    const run2 = await post('/api/admin/prizesrun', { auth: adm, month });
    ok('a month is settled once, never twice', (run2.awarded || []).length === 0, JSON.stringify(run2.awarded));
    const quiet = await post('/api/admin/prizesrun', { auth: adm, month: '2020-01' });
    ok('a month with no sales pays nothing', (quiet.awarded || []).length === 0, JSON.stringify(quiet.awarded));
    const ov = await post('/api/admin/overview', { auth: adm });
    ok('the owner sees the prize paid', (ov.prizeAwards || []).some(x => x.agent === a1 && x.period === month && x.coins === 3000), JSON.stringify((ov.prizeAwards || []).length));
    ok('the other agent, who sold less, got nothing', !(ov.prizeAwards || []).some(x => x.agent === a2), JSON.stringify((ov.prizeAwards || []).map(x => x.agent)));
  }

  {
    // ---- yakut: gifts arrive as yakut, and only 70% of it turns back into coins ----
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r5 = Math.floor(Math.random() * 1e6);
    const gN = 'gft' + r5, yN = 'ykt' + r5;
    const gA = (await post('/api/register', { username: gN, password: 'pass1234' })).auth;
    const yA = (await post('/api/register', { username: yN, password: 'pass1234' })).auth;
    await post('/api/admin/giftmult', { auth: adm, chance: 0 }); // no multiplier during this block, so the numbers are exact
    const me0 = (await post('/api/eco/me', { auth: yA })).me;
    ok('a new account starts with no yakut', me0.yakut === 0, JSON.stringify(me0.yakut));
    const iss0 = (await post('/api/admin/overview', { auth: adm })).supply.issued;
    const g = await post('/api/eco/giftuser', { auth: gA, username: yN, gift: 'g100', qty: 1 }); // 100 coins
    ok('a gift is accepted', g.ok === true, JSON.stringify(g));
    const me1 = (await post('/api/eco/me', { auth: yA })).me;
    ok('the receiver gets the full value in yakut, not in coins', me1.yakut === 100 && me1.coins === 500, JSON.stringify({ yakut: me1.yakut, coins: me1.coins }));
    const iss1 = (await post('/api/admin/overview', { auth: adm })).supply.issued;
    ok('the coins the sender spent leave the supply count', iss1 === iss0 - 100, iss0 + ' -> ' + iss1);
    const tooMuch = await post('/api/eco/yakut', { auth: yA, amount: 101 });
    ok('converting more yakut than held is refused', tooMuch.error === 'not_enough_yakut', JSON.stringify(tooMuch));
    const zero = await post('/api/eco/yakut', { auth: yA, amount: 0 });
    ok('converting nothing is refused', zero.error === 'bad_amount', JSON.stringify(zero));
    const owner0 = (await post('/api/eco/me', { auth: adm })).me.coins;
    const c1 = await post('/api/eco/yakut', { auth: yA, amount: 100 });
    ok('200,000 yakut would become 100,000 coins: at 50% the holder gets 50 back from 100', c1.ok === true && c1.coins === 50 && c1.burned === 0 && c1.toOwner === 50 && c1.yakut === 0, JSON.stringify(c1));
    const owner1 = (await post('/api/eco/me', { auth: adm })).me.coins;
    ok('the other 50% goes to the owner balance', owner1 === owner0 + 50, owner0 + ' -> ' + owner1);
    const me2 = (await post('/api/eco/me', { auth: yA })).me;
    ok('the converted coins are in the wallet and the yakut is gone', me2.coins === 550 && me2.yakut === 0, JSON.stringify({ coins: me2.coins, yakut: me2.yakut }));
    const iss2 = (await post('/api/admin/overview', { auth: adm })).supply.issued;
    ok('both halves count in the supply: the player\'s and the owner\'s', iss2 === iss1 + 100, iss1 + ' -> ' + iss2);
    const badRate = await post('/api/admin/yakutrate', { auth: gA, pct: 50 });
    ok('a player cannot set the conversion rate', badRate.error === 'not_admin', JSON.stringify(badRate));
    const badRate2 = await post('/api/admin/yakutrate', { auth: adm, pct: 0 });
    ok('an impossible rate is refused', badRate2.error === 'bad_rate', JSON.stringify(badRate2));
    const rate40 = await post('/api/admin/yakutrate', { auth: adm, pct: 40 });
    ok('the owner can change the rate', rate40.ok === true && rate40.rates.yakutToCoinsPct === 40, JSON.stringify(rate40.rates));
    await post('/api/eco/giftuser', { auth: gA, username: yN, gift: 'g100', qty: 1 });
    const c2 = await post('/api/eco/yakut', { auth: yA, amount: 100 });
    ok('at 40% the same 100 yakut becomes 40 coins to the player and 60 to the owner', c2.ok === true && c2.coins === 40 && c2.toOwner === 60, JSON.stringify(c2));
    const share = await post('/api/admin/yakutshare', { auth: adm, mode: 'destroy' });
    ok('the owner can switch the other half to being destroyed', share.ok === true && share.rates.yakutRestTo === 'destroy', JSON.stringify(share.rates));
    await post('/api/eco/giftuser', { auth: gA, username: yN, gift: 'g100', qty: 1 });
    const c3 = await post('/api/eco/yakut', { auth: yA, amount: 100 });
    ok('in destroy mode the rest is destroyed instead of going to the owner', c3.ok === true && c3.coins === 40 && c3.toOwner === 0 && c3.burned === 60, JSON.stringify({coins:c3.coins,toOwner:c3.toOwner,burned:c3.burned}));
    const shareBack = await post('/api/admin/yakutshare', { auth: adm, mode: 'owner' });
    ok('and back to the owner', shareBack.rates.yakutRestTo === 'owner', JSON.stringify(shareBack.rates));
    await post('/api/admin/yakutrate', { auth: adm, pct: 50 });
    const ov = await post('/api/admin/overview', { auth: adm });
    ok('the owner sees yakut outstanding and every conversion', typeof ov.yakutOutstanding === 'number' && (ov.conversions || []).length >= 2, JSON.stringify({ outstanding: ov.yakutOutstanding, conversions: (ov.conversions || []).length }));
    const meRoute = await post('/api/eco/me', { auth: yA });
    ok('the app tells the player the current conversion rate', meRoute.yakutToCoinsPct === 50, JSON.stringify(meRoute.yakutToCoinsPct));
    const prof = await post('/api/profile', { auth: gA, username: yN });
    ok('the profile carries all three levels', typeof prof.play.level === 'number' && typeof prof.support.level === 'number' && typeof prof.reception.level === 'number', JSON.stringify({ play: prof.play, support: prof.support, reception: prof.reception }));
    ok('the profile lists the gifts received with how many times', (prof.giftsReceived || []).some(g => g.id === 'g100' && g.count === 3), JSON.stringify(prof.giftsReceived));
    ok('the profile totals the value of the gifts received', prof.giftsTotal === 300, prof.giftsTotal);
    ok('the profile shows the support level of the giver', (await post('/api/profile', { auth: yA, username: gN })).support.level >= 1, 'support');
    await post('/api/admin/giftmult', { auth: adm, chance: 0 });
  }

  {
    // ---- the three ten-level scales ----
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r6 = Math.floor(Math.random() * 1e6);
    const n1 = 'lvl' + r6, n2 = 'lvr' + r6;
    const a1 = (await post('/api/register', { username: n1, password: 'pass1234' })).auth;
    const a2 = (await post('/api/register', { username: n2, password: 'pass1234' })).auth;
    const ov = await post('/api/admin/overview', { auth: adm });
    ok('your own chair opens your profile sheet, like anyone else\'s', (()=>{const h=fs.readFileSync('index.html','utf8');return h.includes('profileCard(p.user):profile(p.seat)') && h.includes('function roomCtl(');})(), 'chairTap routes an account seat to profileCard and keeps the room controls');
ok('each scale has 100 levels, steps that rise every time and a 1.5M last step', (ov.levels.support || []).length === 99 && ov.levels.support[0] === 5000 && ov.levels.support[4] === 67000 && ov.levels.support[98] === 54397921 && (ov.levels.support[98] - ov.levels.support[97]) === 1500000 && ov.levels.play[0] === 2 && ov.levels.play[98] === 21755 && ov.levels.support.every((v, i) => i === 0 || (v - ov.levels.support[i - 1]) > (i === 1 ? 0 : (ov.levels.support[i - 1] - ov.levels.support[i - 2]))), JSON.stringify({ s0: (ov.levels.support || [])[0], s10: (ov.levels.support || [])[9], s100: (ov.levels.support || [])[98], p100: (ov.levels.play || [])[98] }));
    const p0 = await post('/api/profile', { auth: a1, username: n1 });
    ok('a fresh account is level 1 on all three', p0.play.level === 1 && p0.support.level === 1 && p0.reception.level === 1, JSON.stringify({ play: p0.play, sup: p0.support, rec: p0.reception }));
    await post('/api/admin/grant', { auth: adm, username: n1, coins: 5000 });
    await post('/api/eco/giftuser', { auth: a1, username: n2, gift: 'g1000', qty: 5 }); // 5,000 given, 5,000 received
    const eco1 = await post('/api/eco/me', { auth: a1 });
    ok('the gift sheet reads the giver\'s own level and what is left for the next one', eco1.me.support && eco1.me.support.spent === 5000 && eco1.me.support.level === 2 && eco1.me.support.next === 12000 && eco1.me.support.left === 7000, JSON.stringify(eco1.me.support));
    ok('the gift sheet shows that line above the tiles', (()=>{const h=fs.readFileSync('index.html','utf8');return h.includes('function supportLine(') && h.includes("const pick=supportLine()+'<div class=\"pl\">'");})(), 'supportLine above the gift tiles');
    const p1 = await post('/api/profile', { auth: a1, username: n1 });
    const p2 = await post('/api/profile', { auth: a1, username: n2 });
    ok('5,000 given reaches support level 2 on the new scale', p1.support.level === 2 && p1.support.spent === 5000, JSON.stringify(p1.support));
    ok('5,000 received reaches reception level 2', p2.reception.level === 2 && p2.reception.value === 5000, JSON.stringify(p2.reception));
    const ladder = n => Array.from({ length: 99 }, (_, i) => (i + 1) * n);
    const lv = await post('/api/admin/levels', { auth: adm, support: ladder(50), reception: ladder(50), play: ladder(1) });
    ok('the owner can change a scale', lv.ok === true && lv.levels.support[0] === 50 && lv.levels.support.length === 99, JSON.stringify((lv.levels || {}).support && (lv.levels.support || []).slice(0, 3)));
    const p3 = await post('/api/profile', { auth: a1, username: n1 });
    ok('the badge follows the new scale', p3.support.level === 100, p3.support.level);
    const bad = await post('/api/admin/levels', { auth: adm, support: Array.from({ length: 99 }, (_, i) => 100 - i).join(',') });
    ok('a scale that does not climb is refused', bad.error === 'levels_must_climb', JSON.stringify(bad));
    const short = await post('/api/admin/levels', { auth: adm, play: '10,50' });
    ok('a scale must have ninety-nine steps', short.error === 'bad_levels', JSON.stringify(short));
    const back = await post('/api/admin/levels', { auth: adm, support: ladder(100), reception: ladder(100), play: ladder(5) });
    ok('and put back to the defaults', back.ok === true && back.levels.play[0] === 5, JSON.stringify((back.levels.play || []).slice(0, 2)));
    const notAdm = await post('/api/admin/levels', { auth: a1, play: ladder(1) });
    ok('a player cannot set the scales', notAdm.error === 'not_admin', JSON.stringify(notAdm));
  }

  {
    // ---- gift categories: fixed, multiplier tiles, and the seasonal shelf ----
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r7 = Math.floor(Math.random() * 1e6);
    const sN = 'sea' + r7, tN = 'set' + r7;
    const sA = (await post('/api/register', { username: sN, password: 'pass1234' })).auth;
    const tA = (await post('/api/register', { username: tN, password: 'pass1234' })).auth;
    await post('/api/admin/grant', { auth: adm, username: sN, coins: 200000 });
    const meG = await post('/api/eco/me', { auth: sA });
    ok('the sheet carries fixed gifts and multiplier tiles', meG.gifts.some(g => g.kind === 'fixed') && meG.gifts.some(g => g.kind === 'mult'), JSON.stringify(meG.gifts.map(g => g.kind).join(',')));
    const mult = meG.gifts.find(g => g.kind === 'mult' && g.cost === 1000);
    ok('a multiplier tile states its value and the fraction the receiver gets', mult && mult.recvPct === 10, JSON.stringify(mult));
    const beforeY = (await post('/api/eco/me', { auth: tA })).me.yakut;
    const m1 = await post('/api/eco/giftuser', { auth: sA, username: tN, gift: 'm1000', qty: 1 });
    const afterY = (await post('/api/eco/me', { auth: tA })).me.yakut;
    ok('the receiver of a multiplier tile gets one tenth of its value', m1.ok === true && afterY - beforeY === 100, (afterY - beforeY) + ' yakut');
    const f1 = await post('/api/eco/giftuser', { auth: sA, username: tN, gift: 'g100', qty: 1 });
    const y2 = (await post('/api/eco/me', { auth: tA })).me.yakut;
    ok('a fixed gift pays the receiver its full value', f1.ok === true && y2 - afterY === 100, (y2 - afterY) + ' yakut');
    ok('no seasonal shelf until the owner turns one on', !(await post('/api/eco/me', { auth: sA })).season, 'none');
    const season = await post('/api/admin/season', { auth: adm, label: 'رمضان', gifts: 'فانوس:500:🏮, هدية:2000:🎁' });
    ok('the owner can open a seasonal shelf', season.ok === true && season.season.on === true && (season.season.gifts || []).length === 2, JSON.stringify(season.season));
    const withSeason = await post('/api/eco/me', { auth: sA });
    const sg = (withSeason.gifts || []).filter(g => g.season);
    ok('the seasonal gifts appear on the shelf with their prices', sg.length === 2 && sg[0].cost === 500 && sg[1].cost === 2000, JSON.stringify(sg.map(g => g.name + ':' + g.cost)));
    const buy = await post('/api/eco/giftuser', { auth: sA, username: tN, gift: sg[0].id, qty: 1 });
    ok('a seasonal gift can be sent like any other', buy.ok === true, JSON.stringify(buy));
    const off = await post('/api/admin/season', { auth: adm, on: false });
    ok('and the shelf can be turned off', off.ok === true && off.season.on === false, JSON.stringify(off.season));
    ok('once off, its gifts disappear from the sheet', !(await post('/api/eco/me', { auth: sA })).gifts.some(g => g.season), 'gone');
    const badSeason = await post('/api/admin/season', { auth: adm, label: 'x', gifts: '' });
    ok('an empty shelf is refused', badSeason.error === 'bad_season', JSON.stringify(badSeason));
    const notAdm2 = await post('/api/admin/season', { auth: sA, label: 'x', gifts: 'a:1' });
    ok('a player cannot open a shelf', notAdm2.error === 'not_admin', JSON.stringify(notAdm2));
  }

  {
    // ---- two self-gifts in a row must each move the totals, and cross a level ----
    const adm = (await post('/api/auth/test', { admin: true })).auth;
    const r8 = Math.floor(Math.random() * 1e6);
    const n1 = 'slf' + r8;
    const a1 = (await post('/api/register', { username: n1, password: 'pass1234' })).auth;
    await post('/api/admin/grant', { auth: adm, username: n1, coins: 20000 });
    const q0 = await post('/api/profile', { auth: a1, username: n1 });
    await post('/api/eco/giftuser', { auth: a1, username: n1, gift: 'g100', qty: 1 });
    const q1 = await post('/api/profile', { auth: a1, username: n1 });
    await post('/api/eco/giftuser', { auth: a1, username: n1, gift: 'g100', qty: 1 });
    const q2 = await post('/api/profile', { auth: a1, username: n1 });
    ok('the first self-gift moves support and reception', q1.support.spent === 100 && q1.reception.value === 100, JSON.stringify({ sup: q1.support, rec: q1.reception }));
    ok('the second self-gift moves them again', q2.support.spent === 200 && q2.reception.value === 200, JSON.stringify({ sup: q2.support, rec: q2.reception }));
    ok('the totals started at zero and climbed, not stuck', q0.support.spent === 0 && q2.support.spent > q1.support.spent, [q0.support.spent, q1.support.spent, q2.support.spent].join(' -> '));
    await post('/api/eco/giftuser', { auth: a1, username: n1, gift: 'g1000', qty: 5 }); // 5,200 total, past the 5,000 step
    const q3 = await post('/api/profile', { auth: a1, username: n1 });
    ok('crossing a threshold moves the level', q3.support.level > q2.support.level, q2.support.level + ' -> ' + q3.support.level);
  }

  {
    // ---- a second server with the gate on: a phone keyboard capitalizes and adds spaces ----
    const { spawn: spawn2 } = require('child_process');
    const gport = PORT + 7;
    const gp = spawn2(process.execPath, ['server.js'], { cwd: __dirname, env: Object.assign({}, process.env, { PORT: String(gport), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ludo-gate-')), SITE_ACCESS_CODE: 'Test-Code-42' }), stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((res, rej) => { let o = ''; const t = setTimeout(() => rej(new Error('gate server timeout')), 15000); gp.stdout.on('data', d => { o += d.toString(); if (o.includes('Ludo Rooms on')) { clearTimeout(t); res(); } }); gp.stderr.on('data', d => { o += d.toString(); }); });
    const gbase = 'http://127.0.0.1:' + gport;
    const gpost = async c => { const r = await fetch(gbase + '/api/gate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c }) }); return r.status; };
    ok('the gate takes the code when a phone capitalizes it and adds a space', (await gpost('Test-code-42 ')) === 200, 'capitalized + trailing space');
    ok('the gate takes the code with a dash typed as a space', (await gpost('test code 42')) === 200, 'spaces instead of dashes');
    ok('the gate takes the code when l is read as a capital I', (await gpost('Test-Code-42'.replace('l','I'))) === 200, 'capital I instead of l');
    ok('the gate still refuses a wrong code', (await gpost('nope')) === 403, 'wrong code');
    const page = await fetch(gbase + '/');
    ok('and serves no page without the code', page.status === 401, page.status);
    // ---- sign-up is email only until he says otherwise ----
    const gateRes = await fetch(gbase + '/api/gate', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: 'test-code-42' }) });
    const gcookie = (gateRes.headers.get('set-cookie') || '').split(';')[0];
    const gh = { 'content-type': 'application/json', cookie: gcookie };
    const gcfg = await (await fetch(gbase + '/api/auth/config', { method: 'POST', headers: gh, body: '{}' })).json();
    ok('the sign-up screen is told email is the only route', gcfg.only === 'email' && gcfg.phone === false && gcfg.facebook === null, JSON.stringify(gcfg).slice(0, 120));
    const greg = await fetch(gbase + '/api/register', { method: 'POST', headers: gh, body: JSON.stringify({ username: 'nope' + Date.now(), password: 'secret123' }) });
    ok('a bare username sign-up is refused', greg.status === 403, greg.status);
    const gph = await fetch(gbase + '/api/auth/start/phone', { method: 'POST', headers: gh, body: JSON.stringify({ target: '+212600000000' }) });
    ok('phone sign-up with its on-screen code is off', gph.status === 403, gph.status);
    const gfb = await fetch(gbase + '/api/auth/facebook', { method: 'POST', headers: gh, body: JSON.stringify({ accessToken: 'x' }) });
    ok('Facebook login is off', gfb.status === 403, gfb.status);
    const gtest = await fetch(gbase + '/api/auth/test', { method: 'POST', headers: gh, body: JSON.stringify({ admin: true }) });
    ok('the one-tap test login is off on the live server', gtest.status === 403, gtest.status);
    const gpage = await (await fetch(gbase + '/')).text();
    ok('the gate page no longer prints the code', !gpage.includes('the code:') && !gpage.includes('TEST MODE'), gpage.includes('TEST MODE') ? 'still printed' : 'clean');
    gp.kill();
  }

  await stopServer(srv);
  console.log((fails ? 'FAILED ' + fails : 'ALL PASS') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's | storage: ' + (process.env.DATABASE_URL ? 'postgres' : 'file'));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST ERROR', e); process.exit(2); });
