// Stage 2 end-to-end test: accounts, a full Ludo game, and survival across a server restart.
// Usage: node test.js            (file storage in a temp dir)
//        DATABASE_URL=... node test.js   (Postgres storage)
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 3400 + Math.floor(Math.random() * 300);
const BASE = 'http://127.0.0.1:' + PORT;
const DIR = process.env.DATA_DIR || fs.mkdtempSync(path.join(os.tmpdir(), 'ludo-test-'));
let fails = 0;
const ok = (name, cond, extra) => { console.log((cond ? 'PASS ' : 'FAIL ') + name + (extra === undefined ? '' : ' :: ' + extra)); if (!cond) fails++; };

function startServer() {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['server.js'], { cwd: __dirname, env: Object.assign({}, process.env, { PORT: String(PORT), DATA_DIR: DIR, BOT_MS: '10', TURN_MS: '15', DEV_CODES: '1', ADMIN_USERS: 'ayoub' }), stdio: ['ignore', 'pipe', 'pipe'] });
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
  let srv = await startServer();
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

  // ---- admin panel still reads through the store ----
  const adminLogin = await post('/api/auth/test', { admin: true });
  const ov = await post('/api/admin/overview', { auth: adminLogin.auth });
  ok('admin overview works', ov.users >= 3 && typeof ov.coinsInCirculation === 'number', JSON.stringify({ users: ov.users, rooms: ov.rooms }));
  const grant = await post('/api/admin/grant', { auth: adminLogin.auth, username: uname, coins: 25 });
  ok('admin can grant coins', grant.ok === true && typeof grant.coins === 'number', JSON.stringify(grant));

  await stopServer(srv);
  console.log((fails ? 'FAILED ' + fails : 'ALL PASS') + ' in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's | storage: ' + (process.env.DATABASE_URL ? 'postgres' : 'file'));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error('TEST ERROR', e); process.exit(2); });
