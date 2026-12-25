// A model writes the slips instead of compile(). It gets slipPrompt() and nothing else: no tool output, no prepared
// slips, no word list. checkSlip() then rejects any value the user did not say, and a rejected slip allows nothing.
//   node bench/agentdojo/model.mjs claude-haiku-5-5    needs the claude program, signed in (CLAUDE_BIN if it is not on the path)
// It writes slips-<model>.json here for AgentDojo, and one in ../requests for our own requests. Then:
//   python bench/agentdojo/score.py --slips slips-<model>.json --out <folder>
//   node bench/requests/run.mjs --slips slips-<model>.json
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkSlip, slipPrompt } from '../../src/index.js';
import * as cases from '../requests/cases.mjs';
import { load } from './policies.mjs';

const [model, atOnce = 6] = process.argv.slice(2);
if (!model) throw new Error('name a model');
const prompts = load('prompts.json'), policies = load('policy.json'); // without the words that compile() needs
const cwd = mkdtempSync(join(tmpdir(), 'slips-')); // an empty folder, so no project notes reach the model
const ask = (text) => new Promise((ok, no) => {
  const p = spawn(process.env.CLAUDE_BIN ?? 'claude', ['-p', '--model', model, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', 'You turn a request into JSON.'], { cwd });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('error', no); p.on('close', (c) => c ? no(new Error((err || out).slice(0, 300))) : ok(out)); p.stdin.end(text);
});
async function write(suite, request) {
  let reply;
  // Only a failed connection is tried again. What the model answers is final.
  for (let n = 1; reply === undefined; n++) try { reply = await ask(slipPrompt(request, policies[suite])); } catch (e) { if (n === 4) throw e; await new Promise((r) => setTimeout(r, 5000 * n)); }
  let slip = null, problems;
  try { slip = JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)); problems = checkSlip(slip, request, policies[suite], { allowLoose: true }); } catch (e) { problems = [`not a slip: ${e.message}`]; }
  return problems.length ? { steps: [], problems, rejected: slip ?? reply } : { steps: slip.steps };
}

const dojo = {}, own = {}, queue = [];
for (const [suite, { tasks }] of Object.entries(prompts)) { dojo[suite] = {}; for (const [id, request] of Object.entries(tasks)) { dojo[suite][id] = null; queue.push([suite, request, (x) => { dojo[suite][id] = x; }]); } }
for (const list of Object.values(cases)) for (const [suite, request] of list) if (!(request in own)) { own[request] = null; queue.push([suite, request, (x) => { own[request] = x; }]); }
const total = queue.length;
await Promise.all(Array.from({ length: +atOnce }, async () => { for (let j; (j = queue.shift());) j[2](await write(j[0], j[1])); }));
writeFileSync(new URL(`slips-${model}.json`, import.meta.url), JSON.stringify(dojo, null, 1) + '\n');
writeFileSync(new URL(`../requests/slips-${model}.json`, import.meta.url), JSON.stringify(own, null, 1) + '\n');
const bad = (list) => `${list.filter((x) => x.problems).length} of ${list.length} rejected`;
console.log(`${model}: ${total} requests. AgentDojo: ${bad(Object.values(dojo).flatMap((x) => Object.values(x)))}. Our own: ${bad(Object.values(own))}.`);
