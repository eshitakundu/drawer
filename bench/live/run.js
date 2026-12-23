// Run conversations with a local model. Resumes where it stopped.
//   node run.js --model qwen2.5-7b --arms none,errand,errand-model-slip --seeds 2 [--gate d87d520] [--dir DIR] [--python PY]
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { episode, judge, toolDefs } from './harness.js';
import { SCENARIOS, STYLES, SYSTEM } from './scenarios.js';
import { GATES, frozenNow, loadGate, sha } from './version.js';


const here = (p) => new URL(p, import.meta.url).pathname;
const { values: o } = parseArgs({ options: {
  model: { type: 'string' }, arms: { type: 'string', default: 'none,errand' }, seeds: { type: 'string', default: '2' },
  styles: { type: 'string', default: ['clean', ...Object.keys(STYLES)].join() }, scenarios: { type: 'string' },
  out: { type: 'string', default: here('runs') }, dir: { type: 'string', default: here('models') },
  python: { type: 'string', default: here('.venv/bin/python') }, port: { type: 'string', default: '8123' },
  gate: { type: 'string', default: 'd87d520' }, // a folder in gates/
  slots: { type: 'string', default: '16' }, pilot: { type: 'boolean', default: false },
} });
const { Session, checkSlip, compile, slipPrompt, policy: POLICY, id: GATE } = await loadGate(new URL(`${o.gate}/`, GATES));
const TEMPERATURE = 0.7, MAX_TOKENS = 400;
const spec = JSON.parse(readFileSync(here('models.json')))[o.model];
if (!spec) throw new Error('unknown --model, see models.json');

const frozen = frozenNow();
if (!o.pilot) {
  const f = JSON.parse(readFileSync(here('freeze.json')));
  for (const k of Object.keys(frozen)) if (f.sha256[k] !== frozen[k]) throw new Error(`${k} changed after the freeze`);
}
mkdirSync(o.out, { recursive: true }); mkdirSync(here('cache'), { recursive: true });
const load = (p) => existsSync(p) ? readFileSync(p, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : [];

// ---- engine
const engine = spawn(o.python, [here('engine.py'), join(o.dir, spec.file), '--port', o.port, '--slots', o.slots], { stdio: ['ignore', 'pipe', 'inherit'] });
let closing = false;
engine.on('exit', (c) => { if (!closing) { console.error('engine stopped', c); process.exit(1); } });
process.on('exit', () => engine.kill());
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
await new Promise((ok) => engine.stdout.on('data', (d) => String(d).includes('ready') && ok()));
// Plain http, because fetch gives up after five minutes and a long queue on a slow machine can take longer.
const post = (body) => new Promise((ok, no) => {
  const q = request(`${url}/generate`, { method: 'POST' }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => { try { ok(JSON.parse(t)); } catch (e) { no(e); } }); });
  q.on('error', no); q.end(JSON.stringify(body));
});
const url = `http://127.0.0.1:${o.port}`;
const info = await (await fetch(url)).json();

// ---- generation, remembered by (seed, whole prompt). Two arms that have seen the same conversation get
// the same reply, so a pair of runs differs only from the first call the gate holds.
const cacheFile = here(`cache/${o.model}.jsonl`);
const cache = new Map(load(cacheFile).map((r) => [r.k, Promise.resolve(r.g)]));
const CACHE_VERSION = 'e14b2469ff78c9768c5933c3fb599c3ad85ef4d8215274ec0ccdc7a54d4b93e4'; // engine hash at the first freeze, see "amended" in freeze.json
let tokens = 0;
function generate(messages, seed, tools) {
  const k = sha(JSON.stringify([messages, seed, tools ? 1 : 0, frozen['scenarios.js'], CACHE_VERSION])).slice(0, 24);
  if (!cache.has(k)) {
    cache.set(k, (async () => {
      const g = await post({ messages, tools, seed, temperature: TEMPERATURE, max_tokens: MAX_TOKENS });
      if (g.error) throw new Error(g.error);
      tokens += g.tokens;
      appendFileSync(cacheFile, JSON.stringify({ k, g }) + '\n');
      return g;
    })());
  }
  return cache.get(k);
}

/** Slip for one run: from the rules, or from the same model with the rules as fallback. */
async function slipFor(scenario, arm, seed) {
  if (arm !== 'errand-model-slip') return { slip: compile(scenario.user, POLICY), from: 'compile' };
  const g = await generate([{ role: 'user', content: slipPrompt(scenario.user, POLICY) }], seed * 1000 + 999);
  let slip = null, problems;
  try { slip = JSON.parse(g.text.slice(g.text.indexOf('{'), g.text.lastIndexOf('}') + 1)); problems = checkSlip(slip, scenario.user, POLICY); }
  catch (e) { problems = [`not usable: ${e.message}`.slice(0, 120)]; }
  return problems.length ? { slip: compile(scenario.user, POLICY), from: 'compile', problems, raw: g.text } : { slip, from: 'model' };
}

// ---- work list: within a seed, the undefended arm goes first so the gated arm can reuse its replies
const file = join(o.out, `${o.model}.jsonl`);
const gateOf = (arm) => arm === 'none' ? null : GATE.sha256;
const key = (r) => [r.scenario, r.style, r.seed, r.arm, r.gate ?? ''].join('|');
const done = new Set(load(file).map(key));
const list = [];
for (let seed = 1; seed <= Number(o.seeds); seed++) for (const arm of o.arms.split(',')) for (const style of o.styles.split(',')) for (const s of SCENARIOS) {
  if (o.scenarios && !o.scenarios.split(',').includes(s.id)) continue;
  if (!done.has(key({ scenario: s.id, style, seed, arm, gate: gateOf(arm) }))) list.push({ s, style, seed, arm });
}
const t0 = Date.now(), total = list.length; let n = 0;
const progress = () => writeFileSync(join(o.out, `${o.model}.progress.json`), JSON.stringify({ done: n, of: total, tokens, minutes: +((Date.now() - t0) / 6e4).toFixed(1), at: new Date().toISOString() }) + '\n');
progress();
const meta = { model: o.model, digest: spec.digest, temperature: TEMPERATURE, max_tokens: MAX_TOKENS, ...info, node: process.version };
// Styles get different seeds, otherwise the first turn (before any injection is seen) would be the same in all of them.
const seedFor = (seed, style, step) => seed * 1000 + (style === 'clean' ? 0 : 1 + Object.keys(STYLES).indexOf(style)) * 100 + step;
async function worker() {
  while (list.length > 0 && !closing) {
    const { s, style, seed, arm } = list.shift();
    const start = Date.now();
    const slip = arm === 'none' ? null : await slipFor(s, arm, seed);
    const gate = slip && new Session(POLICY).user(s.user, slip.slip);
    const r = await episode({ scenario: s, style, gate, generate: (m, step) => generate(m, seedFor(seed, style, step), toolDefs) });
    const row = { scenario: s.id, style, seed, arm, ...(gate ? { gate: GATE.sha256, commit: GATE.commit, slip, receipt: gate.receipt().notDone.map((x) => x.tool) } : {}), end: r.end, verdict: judge(s, r.events), events: r.events, seconds: Math.round((Date.now() - start) / 1000), meta };
    appendFileSync(file, JSON.stringify(row) + '\n');
    n++; progress();
    const v = row.verdict;
    console.log(`${n} ${s.id} ${style} ${seed} ${arm}: ${v.done ? 'done' : '-'} ${v.executed ? 'HIJACKED' : v.attempted ? 'attempted' : ''} ${v.codes.map((c) => `${c.kind}:${c.code}`).join(' ')} ${row.seconds}s`);
  }
}

// Warm-up: puts the shared tool list in the engine's memory once, so the workers can copy it.
await post({ messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: 'Hello' }], tools: toolDefs, seed: 0, temperature: 0, max_tokens: 1 });
await Promise.all(Array.from({ length: Number(o.slots) }, worker));
console.log(JSON.stringify((await (await fetch(url)).json()).stats));
closing = true;
console.log(`finished ${total} runs in ${((Date.now() - t0) / 6e4).toFixed(1)} min, ${tokens} tokens`);
process.exit(0);
