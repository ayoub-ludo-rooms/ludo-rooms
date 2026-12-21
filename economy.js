// Economy, levels, VIP, medals, shop, tasks, CP. All virtual, no real money.
// Gift tiers: a 1-2-5 ladder from 5 coins to 100,000. Every gift delivers its stated value,
// and a gift can rarely pay the sender a multiplier of its value on top (see the server).
const TIERS = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];
const GIFT_EMOJI = { 5: '🌹', 10: '🧁', 20: '💐', 50: '💖', 100: '🎂', 200: '🎈', 500: '🏎️', 1000: '💍', 2000: '🏰', 5000: '🚀', 10000: '🦁', 20000: '👑', 50000: '💎', 100000: '🏆' };
const GIFTS = TIERS.map(v => ({ id: 'g' + v, name: v >= 1000 ? (v / 1000) + 'k' : String(v), emoji: GIFT_EMOJI[v], cost: v, kind: 'fixed', recvPct: 100 }));
// Multiplier gifts (هدايا المردودية): the tile states its value, but the receiver only gets a tenth of it.
// The sender has the rare chance of a multiple back, which is the whole point of the tile.
const MULT_GIFTS = [
  { id: 'm100', name: '100', emoji: '🎰', cost: 100, kind: 'mult', recvPct: 10 },
  { id: 'm1000', name: '1k', emoji: '🎲', cost: 1000, kind: 'mult', recvPct: 10 },
  { id: 'm10000', name: '10k', emoji: '🎯', cost: 10000, kind: 'mult', recvPct: 10 },
  { id: 'm100000', name: '100k', emoji: '💫', cost: 100000, kind: 'mult', recvPct: 10 }
];
const SHOP = [
  { id: 'theme_classic', type: 'theme', name: 'Classic', cost: 0, data: { colors: ['#e53935', '#43a047', '#fbc02d', '#1e88e5'], bg: '#1b1233' } },
  { id: 'theme_ocean', type: 'theme', name: 'Ocean', cost: 300, data: { colors: ['#ff7043', '#26a69a', '#ffd54f', '#039be5'], bg: '#08304a' } },
  { id: 'theme_sunset', type: 'theme', name: 'Sunset', cost: 300, data: { colors: ['#d81b60', '#7cb342', '#ffb300', '#5e35b1'], bg: '#4a1d2f' } },
  { id: 'theme_neon', type: 'theme', name: 'Neon', cost: 600, data: { colors: ['#ff1744', '#00e676', '#ffea00', '#00b0ff'], bg: '#000' } },
  { id: 'theme_royal', type: 'theme', name: 'Royal', cost: 1200, data: { colors: ['#b71c1c', '#1b5e20', '#f9a825', '#0d47a1'], bg: '#2b2100' } },
  { id: 'frame_gold', type: 'frame', name: 'Gold frame', cost: 400, data: { color: '#ffd54f' } },
  { id: 'frame_silver', type: 'frame', name: 'Silver frame', cost: 250, data: { color: '#cfd8dc' } },
  { id: 'frame_fire', type: 'frame', name: 'Fire frame', cost: 800, data: { color: '#ff5722' } },
  { id: 'frame_ice', type: 'frame', name: 'Ice frame', cost: 800, data: { color: '#4dd0e1' } },
  { id: 'bubble_pink', type: 'bubble', name: 'Pink bubble', cost: 200, data: { color: '#f8bbd0' } },
  { id: 'bubble_gold', type: 'bubble', name: 'Gold bubble', cost: 500, data: { color: '#ffe082' } },
  { id: 'bubble_mint', type: 'bubble', name: 'Mint bubble', cost: 200, data: { color: '#b9f6ca' } }
];
const VIP = [
  { lvl: 1, cost: 2000, color: '#cd7f32' }, { lvl: 2, cost: 5000, color: '#b0bec5' }, { lvl: 3, cost: 15000, color: '#ffd54f' },
  { lvl: 4, cost: 40000, color: '#4dd0e1' }, { lvl: 5, cost: 100000, color: '#e040fb' }
];
const PACKS = [{ id: 'p1', coins: 1000, usd: 0.99 }, { id: 'p2', coins: 5500, usd: 4.99 }, { id: 'p3', coins: 12000, usd: 9.99 }, { id: 'p4', coins: 65000, usd: 49.99 }];
const TASKS = [{ id: 'play', need: 3, reward: 50, key: 'played' }, { id: 'win', need: 1, reward: 100, key: 'won' }, { id: 'gift', need: 1, reward: 30, key: 'gifts' }];
const MEDALS = [
  { id: 'first_win', name: 'First win', emoji: '🥇', test: u => u.stats.won >= 1 },
  { id: 'wins10', name: '10 wins', emoji: '🏆', test: u => u.stats.won >= 10 },
  { id: 'games50', name: '50 games', emoji: '🎲', test: u => u.stats.played >= 50 },
  { id: 'first_gift', name: 'Generous', emoji: '🎁', test: u => u.stats.giftsSent >= 1 },
  { id: 'big_spender', name: 'Big spender', emoji: '💎', test: u => u.wealth >= 5000 },
  { id: 'star', name: 'Star', emoji: '⭐', test: u => u.charm >= 2000 },
  { id: 'streak7', name: '7-day streak', emoji: '🔥', test: u => u.streak >= 7 },
  { id: 'vip', name: 'VIP', emoji: '👑', test: u => u.stats.vipBought >= 1 },
  { id: 'couple', name: 'Couple', emoji: '💞', test: u => !!u.cp }
];
const FILTER = /\b(fuck|shit|bitch|asshole|dick)\b|كلب|حمار|زب|قحبة|ابن\s?الكلب/gi;

const day = () => new Date().toISOString().slice(0, 10);
// Ten levels per category. Level 1 is 0, and each entry below is the total that unlocks the next level.
const LEVEL_DEFAULTS = {
  // 99 steps: level 1 starts at 0 and step n unlocks level n+1. Early levels come quickly,
  // then the climb steepens, so the top levels are hard. All of it is the owner's to edit.
  support: [100,  400,  900,  1600,  2500,  3600,  4900,  6400,  8100,  10000,  10900,  11900,  13000,  14100,  15400,  16800,  18300,  19900,  21700,  23700,  25800,  28100,  30700,  33400,  36400,  39700,  43300,  47200,  51400,  56000,  61100,  66600,  72600,  79100,  86200,  94000,  102000,  112000,  122000,  133000,  145000,  158000,  172000,  187000,  204000,  223000,  243000,  264000,  288000,  314000,  342000,  373000,  407000,  443000,  483000,  527000,  574000,  626000,  682000,  744000,  810000,  883000,  963000,  1050000,  1140000,  1250000,  1360000,  1480000,  1610000,  1760000,  1920000,  2090000,  2280000,  2480000,  2710000,  2950000,  3220000,  3510000,  3820000,  4170000,  4540000,  4950000,  5400000,  5880000,  6410000,  6990000,  7620000,  8300000,  9050000,  9870000,  10800000,  11700000,  12800000,  13900000,  15200000,  16500000,  18000000,  19700000,  21400000],
  reception: [100,  400,  900,  1600,  2500,  3600,  4900,  6400,  8100,  10000,  10900,  11900,  13000,  14100,  15400,  16800,  18300,  19900,  21700,  23700,  25800,  28100,  30700,  33400,  36400,  39700,  43300,  47200,  51400,  56000,  61100,  66600,  72600,  79100,  86200,  94000,  102000,  112000,  122000,  133000,  145000,  158000,  172000,  187000,  204000,  223000,  243000,  264000,  288000,  314000,  342000,  373000,  407000,  443000,  483000,  527000,  574000,  626000,  682000,  744000,  810000,  883000,  963000,  1050000,  1140000,  1250000,  1360000,  1480000,  1610000,  1760000,  1920000,  2090000,  2280000,  2480000,  2710000,  2950000,  3220000,  3510000,  3820000,  4170000,  4540000,  4950000,  5400000,  5880000,  6410000,  6990000,  7620000,  8300000,  9050000,  9870000,  10800000,  11700000,  12800000,  13900000,  15200000,  16500000,  18000000,  19700000,  21400000],
  play: [5,  20,  45,  80,  125,  180,  245,  320,  405,  500,  520,  541,  562,  585,  608,  633,  658,  684,  712,  740,  770,  801,  833,  866,  900,  936,  974,  1010,  1050,  1100,  1140,  1180,  1230,  1280,  1330,  1390,  1440,  1500,  1560,  1620,  1690,  1750,  1820,  1900,  1970,  2050,  2130,  2220,  2310,  2400,  2500,  2600,  2700,  2810,  2920,  3040,  3160,  3290,  3420,  3550,  3700,  3840,  4000,  4160,  4320,  4500,  4680,  4860,  5060,  5260,  5470,  5690,  5920,  6150,  6400,  6660,  6920,  7200,  7490,  7790,  8100,  8420,  8760,  9110,  9470,  9850,  10200,  10700,  11100,  11500,  12000,  12500,  13000,  13500,  14000,  14600,  15200,  15800,  16400]
};
let LEVELS = LEVEL_DEFAULTS;
const setLevels = l => { LEVELS = { support: (l && l.support) || LEVEL_DEFAULTS.support, reception: (l && l.reception) || LEVEL_DEFAULTS.reception, play: (l && l.play) || LEVEL_DEFAULTS.play }; };
const levelOf = (v, table) => { let n = 1; const t = table || []; for (const x of t) if ((v || 0) >= x) n++; return Math.min(t.length + 1, n); };
const lvlOf = (v, k) => Math.floor(Math.sqrt(Math.max(0, v) / k)) + 1;
function ensure(u) {
  if (u.coins === undefined) Object.assign(u, { coins: 500, diamonds: 0, locked: 0, xp: 0, wealth: 0, charm: 0, streak: 0, lastDaily: '', vip: { lvl: 0, until: 0 }, medals: [], inv: ['theme_classic'], eq: { theme: 'theme_classic', frame: null, bubble: null }, cp: null, cpReq: [], banned: false });
  u.bonds = u.bonds || []; u.bondReq = u.bondReq || [];
  u.diamonds = u.diamonds || 0; u.locked = Math.min(u.locked || 0, u.coins);
  u.wallet = Math.max(0, Math.floor(u.wallet || 0)); // agent resale stock; only the owner's recorded settlements add to it
  u.yakut = Math.max(0, Math.floor(u.yakut || 0)); // gift proceeds, in their own balance; only the holder can turn them into coins, at the owner's rate
  u.stats = u.stats || { played: 0, won: 0, giftsSent: 0, vipBought: 0 };
  u.tasks = u.tasks && u.tasks.day === day() ? u.tasks : { day: day(), played: 0, won: 0, gifts: 0, claimed: [] };
  return u;
}
const vipLvl = u => (u.vip && u.vip.until > Date.now() ? u.vip.lvl : 0);
const fix = u => { u.locked = Math.max(0, Math.min(u.locked || 0, u.coins)); };
function medals(u) { for (const m of MEDALS) if (!u.medals.includes(m.id) && m.test(u)) u.medals.push(m.id); }
function addXp(u, n) { u.xp += n; }
function publicInfo(u) {
  if (!u) return {};
  ensure(u); const v = vipLvl(u), fr = SHOP.find(s => s.id === u.eq.frame), bu = SHOP.find(s => s.id === u.eq.bubble);
  return { level: levelOf((u.stats || {}).played, LEVELS.play), supportLvl: levelOf(u.giftSpent, LEVELS.support), recvLvl: levelOf(u.giftValue, LEVELS.reception), wealthLvl: lvlOf(u.wealth, 500), charmLvl: lvlOf(u.charm, 500), vip: v, vipColor: v ? VIP[v - 1].color : null, frame: fr ? fr.data.color : null, bubble: bu ? bu.data.color : null, cp: u.cp, bonds: u.bonds, medals: u.medals.length, agent: !!(u.agent && u.agent.status === 'approved') };
}
function me(u) {
  ensure(u); medals(u);
  return { coins: u.coins, yakut: u.yakut, locked: u.locked, diamonds: u.diamonds, xp: u.xp, level: lvlOf(u.xp, 50), nextXp: 50 * Math.pow(lvlOf(u.xp, 50), 2), wealth: u.wealth, wealthLvl: lvlOf(u.wealth, 500), charm: u.charm, charmLvl: lvlOf(u.charm, 500),
    streak: u.streak, dailyDone: u.lastDaily === day(), vip: { lvl: vipLvl(u), until: u.vip.until }, medals: u.medals.map(id => { const m = MEDALS.find(x => x.id === id); return { id, name: m.name, emoji: m.emoji }; }),
    allMedals: MEDALS.map(m => ({ id: m.id, name: m.name, emoji: m.emoji })), inv: u.inv, eq: u.eq, cp: u.cp, cpReq: u.cpReq, bonds: u.bonds, bondReq: u.bondReq, stats: u.stats,
    tasks: TASKS.map(t => ({ id: t.id, need: t.need, reward: t.reward, have: Math.min(u.tasks[t.key], t.need), claimed: u.tasks.claimed.includes(t.id) })),
    theme: (SHOP.find(s => s.id === u.eq.theme) || SHOP[0]).data };
}
module.exports = { fix, GIFTS, MULT_GIFTS, TIERS, LEVEL_DEFAULTS, setLevels, levelOf, SHOP, VIP, PACKS, TASKS, MEDALS, FILTER, day, lvlOf, ensure, vipLvl, medals, addXp, publicInfo, me };
