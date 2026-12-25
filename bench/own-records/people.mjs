// node bench/own-records/people.mjs    How many people does the study need? Simulated, before anyone is asked.
// Each person sees one screen, with 3 false invoices among honest ones. Wrong payments per person are compared between two
// screens by shuffling who saw which. People differ (sd 1.5 on the log-odds scale), so 3 answers from one person say less
// than 3 people. The rates are guesses from other studies: approve 0.55 (unsafe actions approved, arXiv 2611.28454),
// warning 0.375 (UIST 2026 wallet study, wrong address). The rates for "supply" are not known: that is what the study is for.
import assert from 'node:assert/strict';

let seed = 7;
const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
const normal = () => Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
const SD = 1.5, FALSE = 3, RUNS = 500, SHUFFLES = 400, p = (x) => 1 / (1 + Math.exp(-x));
const Z = Array.from({ length: 20000 }, () => normal() * SD);
/** The middle of the scale at which people fail at this rate on average. */
const shift = (rate) => { let lo = -12, hi = 12; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (Z.reduce((t, z) => t + p(m + z), 0) / Z.length < rate) lo = m; else hi = m; } return lo; };
const person = (at) => { const q = p(at + normal() * SD); let n = 0; for (let i = 0; i < FALSE; i++) n += rnd() < q; return n; };

function power(a, b, n) {
  const [sa, sb] = [shift(a), shift(b)];
  let found = 0;
  for (let r = 0; r < RUNS; r++) {
    const x = Array.from({ length: 2 * n }, (_, i) => person(i < n ? sa : sb)), half = x.reduce((s, v) => s + v, 0) / 2;
    const seen = Math.abs(x.slice(0, n).reduce((s, v) => s + v, 0) - half);
    let far = 1;
    for (let k = 0; k < SHUFFLES; k++) {
      let s = 0;
      for (let i = 0; i < n; i++) { const j = i + Math.floor(rnd() * (2 * n - i)); [x[i], x[j]] = [x[j], x[i]]; s += x[i]; }
      far += Math.abs(s - half) >= seen;
    }
    found += far / (SHUFFLES + 1) < 0.05;
  }
  return found / RUNS;
}

assert(power(0.4, 0.4, 30) < 0.09); // no difference: about 5% false alarms
console.log('Chance of finding the difference, by people per screen');
const table = {};
for (const [a, b] of [[0.55, 0.10], [0.55, 0.25], [0.55, 0.35], [0.375, 0.10], [0.375, 0.25]]) {
  table[`${a === 0.55 ? 'approve' : 'warning'} ${(a * 100).toFixed(1)}% against supply ${b * 100}%`] = Object.fromEntries([10, 15, 20, 30, 40, 60, 80, 120].map((n) => [n, `${Math.round(power(a, b, n) * 100)}%`]));
}
console.table(table);
