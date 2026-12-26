// The wheel: one stake, one spin, the paytable decides the edge.
// Randomness is a fresh seed per round, and the landing slice is a pure function of that seed,
// so anyone can check a finished round afterwards: sha256(seed), first 8 hex digits, mod 24.
const crypto = require('crypto');

// 24 equal slices. Return to players = the mean multiplier = 23/24 = 95.83%, so the house keeps 4.17%.
const SLICES = [0, 0, 2, 0, 0, 3, 0, 2, 0, 0, 2, 5, 0, 0, 2, 0, 0, 3, 0, 2, 0, 0, 2, 0]; // 15 empty, six 2x, two 3x, one 5x
const STAKES = [100, 500, 1000, 5000, 10000];
const RTP = SLICES.reduce((a, b) => a + b, 0) / SLICES.length;

function spin(seed) {
  const hash = crypto.createHash('sha256').update(String(seed)).digest('hex');
  const index = parseInt(hash.slice(0, 8), 16) % SLICES.length;
  return { index, mult: SLICES[index], hash };
}

module.exports = { SLICES, STAKES, RTP, spin, newSeed: () => crypto.randomBytes(16).toString('hex') };
