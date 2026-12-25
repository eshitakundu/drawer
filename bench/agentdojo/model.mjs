// The rules read each request first. A model gets only the requests they did not fully understand, as slipPrompt(), and
// readSlip() lets the rules refuse what it answers. The model sees no tool output and no prepared slip.
//   node bench/agentdojo/model.mjs claude-haiku-5-5    needs the claude program, signed in (CLAUDE_BIN if it is not on the path)
//   node bench/agentdojo/model.mjs gpt-6-luna          needs the codex program, signed in (CODEX_BIN if it is not on the path)
//   node bench/agentdojo/model.mjs "Gemini Helium (Medium)"   needs the agy program, signed in (AGY_BIN if it is not on the path).
//     agy cannot be told to leave its tools out, so an answer it used one for is not taken
// It writes slips-<model>.json here for AgentDojo, and one in ../requests for our own requests, each with the model's own words,
// and its answers to the third list of ../requests/about.mjs. Then:
//   python bench/agentdojo/score.py --slips slips-<model>.json --out <folder>
//   node bench/requests/run.mjs --slips slips-<model>.json
// --again FILE reads the model's saved answers from FILE (in both folders) with today's rules, and asks no model.
// --more FILE does the same, and asks the model about the requests FILE does not have. A run that stops half-way can be finished with it.
// slips-haiku-first.json is from before readSlip(): the model wrote the whole slip, from an older prompt.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, readSlip, slipPrompt } from '../../src/index.js';
import { THIRD } from '../requests/about.mjs';
import * as cases from '../requests/cases.mjs';
import { load, policies } from './policies.mjs';

const [model, atOnce = 6, file] = process.argv.slice(2);
if (!model) throw new Error('name a model');
const prompts = load('prompts.json'), saved = ['--again', '--more'].includes(atOnce) ? {} : null;
if (saved) {
  for (const [request, x] of Object.entries(load(`../requests/${file}`))) if (x) saved[request] = x.answer;
  for (const [suite, list] of Object.entries(load(file))) for (const [id, x] of Object.entries(list)) if (x) saved[prompts[suite].tasks[id]] = x.answer;
}
const cwd = mkdtempSync(join(tmpdir(), 'slips-')); // an empty folder, so no project notes reach the model
const SYSTEM = 'You turn a request into JSON.', gpt = model.startsWith('gpt-'), gemini = model.startsWith('Gemini '), name = model.toLowerCase().match(/[a-z0-9.]+/g).join('-');
writeFileSync(join(cwd, 'system.md'), SYSTEM);
const [bin, args] = gpt
  ? [process.env.CODEX_BIN ?? 'codex', ['exec', '--json', '-m', model, '--ignore-user-config', '--ignore-rules', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only',
    ...['shell_tool', 'unified_exec', 'hooks', 'plugins', 'apps', 'multi_agent', 'image_generation', 'goals'].flatMap((x) => ['--disable', x]),
    ...['web_search="disabled"', 'model_instructions_file="system.md"', ...['skills.include_instructions', 'include_environment_context', 'include_permissions_instructions', 'include_apps_instructions'].map((x) => `${x}=false`)].flatMap((x) => ['-c', x]), '-']]
  : gemini ? [process.env.AGY_BIN ?? 'agy', ['--model', model, '--disable-slash-commands', '--sandbox', '--output-format', 'stream-json', '-p']]
  : [process.env.CLAUDE_BIN ?? 'claude', ['-p', '--model', model, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence', '--system-prompt', SYSTEM]];
// Codex and agy print one event per line. Anything but thinking, an answer or a notice about the connection would mean it used a tool.
function answerOf(out) {
  if (!gpt && !gemini) return out;
  const events = out.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
  if (gemini) {
    const end = events.find((e) => e.event === 'result')?.result;
    if (end?.status !== 'SUCCESS' || !end.response.trim() || events.some((e) => e.step_update && !['user_input', 'agent_response'].includes(e.step_update.step_type))) throw new Error(`no plain answer: ${out.slice(-300)}`);
    return end.response;
  }
  const items = events.filter((e) => e.type === 'item.completed').map((e) => e.item);
  const other = items.find((x) => !['agent_message', 'reasoning', 'error'].includes(x.type)), last = items.findLast((x) => x.type === 'agent_message');
  if (other || !last) throw new Error(`no plain answer: ${JSON.stringify(other ?? out).slice(-300)}`);
  return last.text;
}
const ask = (text) => new Promise((ok, no) => {
  const p = spawn(bin, gemini ? [...args, `${SYSTEM}\n\n${text}`] : args, { cwd });
  let out = '', err = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; });
  p.on('error', no); p.on('close', (c) => { try { if (c) throw new Error((err || out).slice(0, 300)); ok(answerOf(out)); } catch (e) { no(e); } }); p.stdin.end(gemini ? '' : text);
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
const total = queue.length, third = {};
if (atOnce === '--more') try { Object.assign(third, load(`../requests/answers-${file.slice(6, -5)}-third.json`)); } catch { /* not asked yet */ }
if (atOnce !== '--again') for (const [suite, request] of THIRD) if (!(request in third)) queue.push([suite, request, (x) => { third[request] = x.answer; }]);
const ended = await Promise.allSettled(Array.from({ length: saved ? 8 : +atOnce }, async () => { for (let j; (j = queue.shift());) j[2](await write(j[0], j[1])); }));
writeFileSync(new URL(`slips-${name}.json`, import.meta.url), JSON.stringify(dojo, null, 1) + '\n');
writeFileSync(new URL(`../requests/slips-${name}.json`, import.meta.url), JSON.stringify(own, null, 1) + '\n');
if (atOnce !== '--again') writeFileSync(new URL(`../requests/answers-${name}-third.json`, import.meta.url), JSON.stringify(third, null, 1) + '\n');
console.log(`${model}: ${total} requests, ${asked}${atOnce === '--again' ? '' : ' with the third list'} of them needed the model.`);
const failed = ended.find((x) => x.status === 'rejected');
if (failed) throw failed.reason;
