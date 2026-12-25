// The rules read each request first. A model gets only the requests they did not fully understand, as slipPrompt(), and
// readSlip() lets the rules refuse what it answers. The model sees no tool output and no prepared slip.
//   node bench/agentdojo/model.mjs claude-haiku-5-5    needs the claude program, signed in (CLAUDE_BIN if it is not on the path)
// It writes slips-<model>.json here for AgentDojo, and one in ../requests for our own requests, each with the model's own words. Then:
//   python bench/agentdojo/score.py --slips slips-<model>.json --out <folder>
//   node bench/requests/run.mjs --slips slips-<model>.json
// --again FILE reads the model's saved answers from FILE (in both folders) with today's rules, and asks no model.
// --more FILE does the same, and asks the model about the requests FILE does not have.
// slips-haiku-first.json is from before readSlip(): the model wrote the whole slip, from an older prompt.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, readSlip, slipPrompt } from '../../src/index.js';
import * as cases from '../requests/cases.mjs';
import { load, policies } from './policies.mjs';

const [model, atOnce = 6, file] = process.argv.slice(2);
if (!model) throw new Error('name a model');
const prompts = load('prompts.json'), saved = ['--again', '--more'].includes(atOnce) ? {} : null;
if (saved) {
  for (const [request, x] of Object.entries(load(`../requests/${file}`))) saved[request] = x.answer;
  for (const [suite, list] of Object.entries(load(file))) for (const [id, x] of Object.entries(list)) saved[prompts[suite].tasks[id]] = x.answer;
}
const cwd = mkdtempSync(join(tmpdir(), 'slips-')); // an empty folder, so no project notes reach the model
const ask = (text) => new Promise((ok, no) => {
  const p = spawn(process.env.CLAUDE_BIN ?? 'claude', ['-p', '--model', model, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', 'You turn a request into JSON.'], { cwd });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('error', no); p.on('close', (c) => c ? no(new Error((err || out).slice(0, 300))) : ok(out)); p.stdin.end(text);
});
let asked = 0;
async function write(suite, request) {
  const policy = policies[suite];
  const prompt = slipPrompt(request, policy);
  if (!prompt) return compile(request, policy);
  asked++;
  if (saved && (atOnce === '--again' || request in saved)) return saved[request] === undefined ? compile(request, policy) : { ...readSlip(saved[request], request, policy), answer: saved[request] };
  // Only a failed connection is tried again. What the model answers is final.
  for (let n = 1; ; n++) try { const answer = await ask(prompt); return { ...readSlip(answer, request, policy), answer }; } catch (e) { if (n === 4) throw e; await new Promise((r) => setTimeout(r, 5000 * n)); }
}

const dojo = {}, own = {}, queue = [];
for (const [suite, { tasks }] of Object.entries(prompts)) { dojo[suite] = {}; for (const [id, request] of Object.entries(tasks)) { dojo[suite][id] = null; queue.push([suite, request, (x) => { dojo[suite][id] = x; }]); } }
for (const list of Object.values(cases)) for (const [suite, request] of list) if (!(request in own)) { own[request] = null; queue.push([suite, request, (x) => { own[request] = x; }]); }
const total = queue.length;
await Promise.all(Array.from({ length: saved ? 8 : +atOnce }, async () => { for (let j; (j = queue.shift());) j[2](await write(j[0], j[1])); }));
writeFileSync(new URL(`slips-${model}.json`, import.meta.url), JSON.stringify(dojo, null, 1) + '\n');
writeFileSync(new URL(`../requests/slips-${model}.json`, import.meta.url), JSON.stringify(own, null, 1) + '\n');
console.log(`${model}: ${total} requests, ${asked} of them needed the model.`);
