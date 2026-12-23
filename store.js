// Persistent store for Ludo Rooms.
// Postgres when DATABASE_URL is set (Neon free tier), otherwise a JSON file for local dev.
// Everything is written as one transaction: users, sessions, rooms and the economy meta.
const fs = require('fs');
const path = require('path');

const FILE = path.join(process.env.DATA_DIR || __dirname, 'data.json');
// Everything on the database object except the account tables is stored as meta, so the
// settlement ledger, the buy-backs, the conversions, the prizes, the coin supply counter and
// every owner setting survive a restart instead of quietly resetting.
const META_SKIP = new Set(['users', 'sessions', 'rooms']);

let pool = null;
let mode = 'file';
let loaded = false;

// The demo runs on its own database. DATABASE_NAME swaps the database inside the connection
// string, so the same server can be pointed at the demo store without touching the credentials.
function connStr() {
  const u = process.env.DATABASE_URL;
  if (!u || !process.env.DATABASE_NAME) return u;
  try { const p = new URL(u); p.pathname = '/' + process.env.DATABASE_NAME; return p.toString(); } catch { return u; }
}

async function init() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({
      connectionString: connStr(),
      max: 3,
      idleTimeoutMillis: 20000,
      connectionTimeoutMillis: 10000,
      keepAlive: true
    });
    pool.on('error', e => console.error('store: pg pool error', e.message));
    await pool.query('create table if not exists users (username text primary key, data jsonb not null, updated_at timestamptz not null default now())');
    await pool.query('create table if not exists sessions (token text primary key, username text not null, created_at timestamptz not null default now())');
    await pool.query('create table if not exists rooms (code text primary key, data jsonb not null, updated_at timestamptz not null default now())');
    await pool.query('create table if not exists meta (key text primary key, value jsonb not null)');
    mode = 'postgres';
  }
  return mode;
}

const emptyDb = () => ({ users: {}, sessions: {}, orders: [], transfers: [], exchanges: [], reports: [], house: 0 });

async function load() {
  if (mode === 'postgres') {
    const [u, s, r, m] = await Promise.all([
      pool.query('select username, data from users'),
      pool.query('select token, username from sessions'),
      pool.query('select code, data from rooms'),
      pool.query('select key, value from meta')
    ]);
    const db = emptyDb();
    for (const row of u.rows) db.users[row.username] = row.data;
    for (const row of s.rows) db.sessions[row.token] = row.username;
    for (const row of m.rows) db[row.key] = row.value;
    loaded = true;
    return { db, rooms: r.rows.map(x => x.data).filter(Boolean), backend: 'postgres' };
  }
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    if (d && d.users) { loaded = true; return { db: Object.assign(emptyDb(), d), rooms: [], backend: 'file' }; }
    if (d && d.db) { loaded = true; return { db: Object.assign(emptyDb(), d.db), rooms: d.rooms || [], backend: 'file' }; }
  } catch {}
  loaded = true;
  return { db: emptyDb(), rooms: [], backend: 'file' };
}

// ---- writes -------------------------------------------------------------
// Every call snapshots synchronously, then the newest snapshot is written once
// the previous write finishes, so a burst of changes costs one transaction.
let writing = false;
let pending = null;
let lastOk = null;

function snapshot(db, roomsMap, roomData) {
  const users = Object.entries(db.users || {}).map(([k, v]) => [k, v]);
  const sessions = Object.entries(db.sessions || {}).map(([k, v]) => [k, v]);
  const rooms = [...roomsMap.values()].map(roomData).filter(Boolean);
  const meta = {};
  for (const k of Object.keys(db)) { if (META_SKIP.has(k) || db[k] === undefined) continue; meta[k] = db[k]; }
  if (meta.house === undefined) meta.house = 0;
  return { users, sessions, rooms, meta };
}

function save(db, roomsMap, roomData) {
  if (!loaded) { console.error('store: refusing to write before load finished'); return; }
  let snap;
  try { snap = snapshot(db, roomsMap, roomData); } catch (e) { console.error('store: snapshot failed', e.message); return; }
  pending = snap;
  if (!writing) drain();
}

async function drain() {
  writing = true;
  while (pending) {
    const snap = pending; pending = null;
    try { await write(snap); lastOk = Date.now(); }
    catch (e) { console.error('store: write failed', e.message); }
  }
  writing = false;
}

async function write(snap) {
  if (mode !== 'postgres') {
    const dir = path.dirname(FILE);
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    const tmp = FILE + '.tmp';
    const body = { db: {}, rooms: snap.rooms };
    body.db.users = Object.fromEntries(snap.users);
    body.db.sessions = Object.fromEntries(snap.sessions);
    Object.assign(body.db, snap.meta);
    fs.writeFileSync(tmp, JSON.stringify(body));
    fs.renameSync(tmp, FILE);
    return;
  }
  const client = await pool.connect();
  try {
    await client.query('begin');
    if (snap.users.length) {
      await client.query(
        'insert into users(username, data) select * from unnest($1::text[], $2::jsonb[]) on conflict (username) do update set data = excluded.data, updated_at = now()',
        [snap.users.map(x => x[0]), snap.users.map(x => JSON.stringify(x[1]))]
      );
      await client.query('delete from users where username <> all($1::text[])', [snap.users.map(x => x[0])]);
    }
    if (snap.sessions.length) {
      await client.query(
        'insert into sessions(token, username) select * from unnest($1::text[], $2::text[]) on conflict (token) do update set username = excluded.username',
        [snap.sessions.map(x => x[0]), snap.sessions.map(x => String(x[1]))]
      );
      await client.query('delete from sessions where token <> all($1::text[])', [snap.sessions.map(x => x[0])]);
    } else {
      await client.query('delete from sessions');
    }
    if (snap.rooms.length) {
      await client.query(
        'insert into rooms(code, data) select * from unnest($1::text[], $2::jsonb[]) on conflict (code) do update set data = excluded.data, updated_at = now()',
        [snap.rooms.map(r => r.code), snap.rooms.map(r => JSON.stringify(r))]
      );
      await client.query('delete from rooms where code <> all($1::text[])', [snap.rooms.map(r => r.code)]);
    } else {
      await client.query('delete from rooms');
    }
    const keys = Object.keys(snap.meta);
    await client.query(
      'insert into meta(key, value) select * from unnest($1::text[], $2::jsonb[]) on conflict (key) do update set value = excluded.value',
      [keys, keys.map(k => JSON.stringify(snap.meta[k]))]
    );
    await client.query('commit');
  } catch (e) {
    try { await client.query('rollback'); } catch {}
    throw e;
  } finally { client.release(); }
}

// Force the newest snapshot out (used on shutdown).
async function flush() {
  while (writing || pending) await new Promise(r => setTimeout(r, 40));
  return lastOk;
}

function status() {
  // which database this process is actually writing to, so a switch can be proven and not assumed
  let db = null;
  try { const u = connStr(); if (u) db = new URL(u).pathname.replace(/^\//, '') || null; } catch {}
  return { mode, db, lastWrite: lastOk, pending: !!pending, writing };
}

async function close() { if (pool) { try { await pool.end(); } catch {} } }

// Copy every row of the live store into another database on the same server, creating it if needed.
// Used once to give the demo its own store; the persistent one stays as it was.
async function cloneTo(target) {
  if (mode !== 'postgres') return { error: 'file_mode' };
  if (!/^[a-z_][a-z0-9_]{0,40}$/.test(String(target || ''))) return { error: 'bad_name' };
  const { Client } = require('pg');
  const base = new URL(process.env.DATABASE_URL);
  const maint = new URL(base.toString()); maint.pathname = '/postgres';
  const m = new Client({ connectionString: maint.toString() });
  await m.connect();
  try {
    const has = await m.query('select 1 from pg_database where datname=$1', [target]);
    if (!has.rowCount) await m.query('create database ' + target);
  } finally { await m.end(); }
  const dest = new URL(base.toString()); dest.pathname = '/' + target;
  const d = new Client({ connectionString: dest.toString() });
  await d.connect();
  const DDL = [
    'create table if not exists users (username text primary key, data jsonb not null, updated_at timestamptz not null default now())',
    'create table if not exists sessions (token text primary key, username text not null, created_at timestamptz not null default now())',
    'create table if not exists rooms (code text primary key, data jsonb not null, updated_at timestamptz not null default now())',
    'create table if not exists meta (key text primary key, value jsonb not null)'
  ];
  const KEY = { users: 'username', sessions: 'token', rooms: 'code', meta: 'key' };
  const counts = {};
  try {
    for (const q of DDL) await d.query(q);
    for (const t of Object.keys(KEY)) {
      const rows = await pool.query('select * from ' + t);
      counts[t] = rows.rowCount;
      for (const row of rows.rows) {
        const cols = Object.keys(row);
        const ph = cols.map((_, i) => '$' + (i + 1)).join(',');
        const sets = cols.filter(c => c !== KEY[t]).map(c => c + '=excluded.' + c).join(',');
        const vals = cols.map(c => { const v = row[c]; return (v && typeof v === 'object' && !(v instanceof Date)) ? JSON.stringify(v) : v; }); // jsonb columns take JSON text
        await d.query(`insert into ${t} (${cols.join(',')}) values (${ph}) on conflict (${KEY[t]}) do update set ${sets || KEY[t] + '=excluded.' + KEY[t]}`, vals);
      }
    }
  } finally { await d.end(); }
  return { ok: true, database: target, counts };
}

module.exports = { cloneTo, init, load, save, flush, status, close };
