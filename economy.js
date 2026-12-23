// Economy, levels, VIP, medals, shop, tasks, CP. All virtual, no real money.
// Gift catalogue. Every gift carries a name in Arabic and English, a category, a coin price and
// an icon the app draws itself. The original 1-2-5 ladder keeps its ids and prices, so anything
// already bought or recorded still resolves; the extra gifts fill the categories around it.
const CATEGORIES = [
  { id: 'flowers', ar: 'زهور', en: 'Flowers' },
  { id: 'sweets', ar: 'حلويات', en: 'Sweets' },
  { id: 'coffee', ar: 'قهوة وأتاي', en: 'Coffee and tea' },
  { id: 'jewellery', ar: 'مجوهرات', en: 'Jewellery' },
  { id: 'cars', ar: 'سيارات', en: 'Cars' },
  { id: 'fantasy', ar: 'خيال', en: 'Fantasy' },
  { id: 'multiplier', ar: 'مردودية', en: 'Multiplier' }
];
// id, English name, Arabic name, category, price in coins, emoji (kept for the room animation), icon
const G = (id, en, ar, cat, cost, emoji, icon) => ({ id, name: en, nameAr: ar, category: cat, cost, emoji, icon, kind: 'fixed', recvPct: 100 });
const GIFTS = [
  G('g5', 'Rose', 'وردة', 'flowers', 5, '🌹', 'bloom'),
  G('n_jasmine', 'Jasmine', 'ياسمين', 'flowers', 8, '🌼', 'bloom'),
  G('g10', 'Cupcake', 'كب كيك', 'sweets', 10, '🧁', 'cupcake'),
  G('n_macarons', 'Macarons', 'ماكارون', 'sweets', 15, '🍪', 'candy'),
  G('g20', 'Rose bouquet', 'باقة ورد', 'flowers', 20, '💐', 'bouquet'),
  G('n_minttea', 'Mint tea', 'أتاي بالنعناع', 'coffee', 25, '🍵', 'cup'),
  G('n_sunflower', 'Sunflower', 'عبّاد الشمس', 'flowers', 30, '🌻', 'bloom'),
  G('n_coffee', 'Coffee', 'قهوة', 'coffee', 35, '☕', 'cup'),
  G('n_dates', 'Premium dates', 'تمر فاخر', 'sweets', 40, '🌴', 'dates'),
  G('g50', 'Chocolate box', 'علبة شوكولا', 'sweets', 50, '🍫', 'box'),
  G('n_halwa', 'Moroccan halwa', 'حلوة مغربية', 'sweets', 60, '🍮', 'cake'),
  G('n_baklava', 'Baklava', 'بقلاوة', 'sweets', 90, '🍯', 'box'),
  G('g100', 'Birthday cake', 'كيكة عيد ميلاد', 'sweets', 100, '🎂', 'cake'),
  G('n_dallah', 'Coffee dallah', 'دلّة قهوة', 'coffee', 150, '🏺', 'pot'),
  G('g200', 'Candy jar', 'جرّة بونبون', 'sweets', 200, '🍬', 'candy'),
  G('n_scooter', 'Scooter', 'سكوتر', 'cars', 250, '🛵', 'bike'),
  G('n_orchid', 'Orchid', 'أوركيد', 'flowers', 300, '🌸', 'bloom'),
  G('n_espresso', 'Coffee set', 'طقم قهوة', 'coffee', 400, '☕', 'pot'),
  G('g500', 'Race car', 'سيارة سباق', 'cars', 500, '🏎️', 'car'),
  G('n_bracelet', 'Bracelet', 'سوار', 'jewellery', 600, '📿', 'ring'),
  G('n_lamp', 'Magic lamp', 'قنديل سحري', 'fantasy', 700, '🧞', 'lamp'),
  G('n_flowercrown', 'Flower crown', 'إكليل زهور', 'flowers', 800, '🌺', 'wreath'),
  G('n_earrings', 'Earrings', 'حلق', 'jewellery', 900, '💠', 'gem'),
  G('g1000', 'Gold ring', 'خاتم ذهب', 'jewellery', 1000, '💍', 'ring'),
  G('n_motorbike', 'Motorbike', 'موتور', 'cars', 1200, '🏍️', 'bike'),
  G('n_necklace', 'Necklace', 'قلادة', 'jewellery', 1500, '📿', 'gem'),
  G('g2000', 'Castle', 'قلعة', 'fantasy', 2000, '🏰', 'castle'),
  G('n_falcon', 'Falcon', 'صقر', 'fantasy', 2500, '🦅', 'falcon'),
  G('n_watch', 'Gold watch', 'ساعة ذهبية', 'jewellery', 3000, '⌚', 'watch'),
  G('n_dragon', 'Dragon', 'تنين', 'fantasy', 4000, '🐉', 'dragon'),
  G('g5000', 'Luxury car', 'سيارة فخمة', 'cars', 5000, '🚗', 'car'),
  G('n_horse', 'Arabian horse', 'حصان عربي', 'fantasy', 6000, '🐎', 'horse'),
  G('n_suv', 'SUV', 'سيارة دفع رباعي', 'cars', 8000, '🚙', 'car'),
  G('g10000', 'Lion', 'أسد', 'fantasy', 10000, '🦁', 'lion'),
  G('n_carpet', 'Flying carpet', 'بساط الريح', 'fantasy', 12000, '🧞', 'carpet'),
  G('g20000', 'Crown', 'تاج', 'jewellery', 20000, '👑', 'crown'),
  G('n_sportscar', 'Sports car', 'سيارة رياضية', 'cars', 25000, '🏎️', 'car'),
  G('g50000', 'Diamond', 'ألماسة', 'jewellery', 50000, '💎', 'gem'),
  G('n_rocket', 'Rocket', 'صاروخ', 'fantasy', 60000, '🚀', 'rocket'),
  G('g100000', 'Legend trophy', 'كأس الأسطورة', 'fantasy', 100000, '🏆', 'trophy'),
  G('n_palace', 'Palace', 'قصر', 'fantasy', 150000, '🏯', 'castle')
];
// Multiplier gifts (هدايا المردودية): the tile states its value, but the receiver only gets a tenth of it.
// The sender has the rare chance of a multiple back, which is the whole point of the tile.
const MULT_GIFTS = [
  { id: 'm100', name: 'Multiplier 100', nameAr: 'مردودية ١٠٠', category: 'multiplier', icon: 'dice', emoji: '🎰', cost: 100, kind: 'mult', recvPct: 10 },
  { id: 'm1000', name: 'Multiplier 1k', nameAr: 'مردودية ١٠٠٠', category: 'multiplier', icon: 'dice', emoji: '🎲', cost: 1000, kind: 'mult', recvPct: 10 },
  { id: 'm10000', name: 'Multiplier 10k', nameAr: 'مردودية ١٠٠٠٠', category: 'multiplier', icon: 'dice', emoji: '🎯', cost: 10000, kind: 'mult', recvPct: 10 },
  { id: 'm100000', name: 'Multiplier 100k', nameAr: 'مردودية ١٠٠٠٠٠', category: 'multiplier', icon: 'dice', emoji: '💫', cost: 100000, kind: 'mult', recvPct: 10 }
];
const TIERS = GIFTS.filter(g => g.id.startsWith('g')).map(g => g.cost);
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
  // Cumulative thresholds, 99 steps: step n unlocks level n+1. The step from level 1 to 2 costs
  // 5,000 coins and every step after it costs more in coins than the one before (7,000, 12,000,
  // 18,000, 25,000, 50,000, 100,000, 150,000, then a steady climb that eases off in percent
  // terms and tops out at 1.5M coins a step). The owner can edit every number.
  support: [5000,  12000,  24000,  42000,  67000,  117000,  217000,  367000,  520844,  678630,  840460,  1006437,  1176667,  1351259,  1530325,  1713980,  1902342,  2095531,  2293670,  2496887,  2705311,  2919076,  3138319,  3363181,  3593805,  3830339,  4072934,  4321746,  4576934,  4838662,  5107097,  5382411,  5664780,  5954385,  6251411,  6556049,  6868493,  7188944,  7517607,  7854692,  8200415,  8554998,  8918667,  9291656,  9674203,  10066553,  10468957,  10881673,  11304966,  11739106,  12184371,  12641047,  13109425,  13589806,  14082497,  14587814,  15106080,  15637627,  16182796,  16741935,  17315403,  17903566,  18506801,  19125495,  19760044,  20410854,  21078341,  21762933,  22465068,  23185196,  23923778,  24681287,  25458208,  26255039,  27072289,  27910482,  28770154,  29651856,  30556153,  31483623,  32434861,  33410475,  34411090,  35437347,  36489903,  37569432,  38676624,  39812189,  40976854,  42171365,  43396487,  44653003,  45941719,  47263460,  48619071,  50009421,  51435400,  52897921,  54397921],
  reception: [5000,  12000,  24000,  42000,  67000,  117000,  217000,  367000,  520844,  678630,  840460,  1006437,  1176667,  1351259,  1530325,  1713980,  1902342,  2095531,  2293670,  2496887,  2705311,  2919076,  3138319,  3363181,  3593805,  3830339,  4072934,  4321746,  4576934,  4838662,  5107097,  5382411,  5664780,  5954385,  6251411,  6556049,  6868493,  7188944,  7517607,  7854692,  8200415,  8554998,  8918667,  9291656,  9674203,  10066553,  10468957,  10881673,  11304966,  11739106,  12184371,  12641047,  13109425,  13589806,  14082497,  14587814,  15106080,  15637627,  16182796,  16741935,  17315403,  17903566,  18506801,  19125495,  19760044,  20410854,  21078341,  21762933,  22465068,  23185196,  23923778,  24681287,  25458208,  26255039,  27072289,  27910482,  28770154,  29651856,  30556153,  31483623,  32434861,  33410475,  34411090,  35437347,  36489903,  37569432,  38676624,  39812189,  40976854,  42171365,  43396487,  44653003,  45941719,  47263460,  48619071,  50009421,  51435400,  52897921,  54397921],
  play: [2,  5,  10,  18,  30,  50,  85,  145,  207,  270,  335,  401,  469,  539,  611,  684,  759,  836,  915,  996,  1079,  1165,  1253,  1343,  1435,  1530,  1627,  1727,  1829,  1934,  2041,  2151,  2264,  2380,  2499,  2621,  2746,  2874,  3005,  3140,  3278,  3420,  3565,  3714,  3867,  4024,  4185,  4350,  4519,  4693,  4871,  5054,  5241,  5433,  5630,  5832,  6039,  6252,  6470,  6694,  6923,  7158,  7399,  7646,  7900,  8160,  8427,  8701,  8982,  9270,  9565,  9868,  10179,  10498,  10825,  11160,  11504,  11857,  12219,  12590,  12970,  13360,  13760,  14171,  14592,  15024,  15467,  15921,  16387,  16865,  17355,  17858,  18373,  18902,  19444,  20000,  20570,  21155,  21755]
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
  ensure(u);
  if (u.locked) { u.winnings = (u.winnings || 0) + u.locked; u.locked = 0; } const v = vipLvl(u), fr = SHOP.find(s => s.id === u.eq.frame), bu = SHOP.find(s => s.id === u.eq.bubble);
  const supLvl = levelOf(u.giftSpent, LEVELS.support), supSpent = u.giftSpent || 0, supNext = LEVELS.support[supLvl - 1];
  return { level: levelOf((u.stats || {}).played, LEVELS.play), supportLvl: supLvl, support: { level: supLvl, spent: supSpent, next: supNext == null ? null : supNext, left: supNext == null ? 0 : Math.max(0, supNext - supSpent) }, recvLvl: levelOf(u.giftValue, LEVELS.reception), wealthLvl: lvlOf(u.wealth, 500), charmLvl: lvlOf(u.charm, 500), vip: v, vipColor: v ? VIP[v - 1].color : null, frame: fr ? fr.data.color : null, bubble: bu ? bu.data.color : null, cp: u.cp, bonds: u.bonds, medals: u.medals.length, agent: !!(u.agent && u.agent.status === 'approved') };
}
function me(u) {
  ensure(u); medals(u);
  const supLvl = levelOf(u.giftSpent, LEVELS.support), supSpent = u.giftSpent || 0, supNext = LEVELS.support[supLvl - 1];
  return { unread: (u.notes || []).filter(n => !n.read).length, winnings: u.winnings || 0, support: { level: supLvl, spent: supSpent, next: supNext == null ? null : supNext, left: supNext == null ? 0 : Math.max(0, supNext - supSpent) }, coins: u.coins, yakut: u.yakut, locked: u.locked, diamonds: u.diamonds, xp: u.xp, level: lvlOf(u.xp, 50), nextXp: 50 * Math.pow(lvlOf(u.xp, 50), 2), wealth: u.wealth, wealthLvl: lvlOf(u.wealth, 500), charm: u.charm, charmLvl: lvlOf(u.charm, 500),
    streak: u.streak, dailyDone: u.lastDaily === day(), vip: { lvl: vipLvl(u), until: u.vip.until }, medals: u.medals.map(id => { const m = MEDALS.find(x => x.id === id); return { id, name: m.name, emoji: m.emoji }; }),
    allMedals: MEDALS.map(m => ({ id: m.id, name: m.name, emoji: m.emoji })), inv: u.inv, eq: u.eq, cp: u.cp, cpReq: u.cpReq, bonds: u.bonds, bondReq: u.bondReq, stats: u.stats,
    tasks: TASKS.map(t => ({ id: t.id, need: t.need, reward: t.reward, have: Math.min(u.tasks[t.key], t.need), claimed: u.tasks.claimed.includes(t.id) })),
    theme: (SHOP.find(s => s.id === u.eq.theme) || SHOP[0]).data };
}
module.exports = { fix, GIFTS, CATEGORIES, MULT_GIFTS, TIERS, LEVEL_DEFAULTS, setLevels, levelOf, SHOP, VIP, PACKS, TASKS, MEDALS, FILTER, day, lvlOf, ensure, vipLvl, medals, addXp, publicInfo, me };
