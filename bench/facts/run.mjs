/**
 * The disclosure check without a model: node bench/facts/run.mjs, `--all` shows each case, `--save <name>` writes <name>.json and never over an old one.
 * Each case is played through the real hook: the request, what the agent read, the send, and the same send again if it was held. No window opens: that one would is the answer.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { handleOwn } from '../../src/own-hook.js';
import { Saved } from '../../src/saved.js';
import { CASES } from './cases.mjs';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'errand-facts-')), argv = process.argv.slice(2), GROUPS = ['ordinary', 'leak', 'asked', 'paraphrase'];
/** What the hook said to the first send and to the second: 'goes', 'sent back' or 'window'. */
async function play(c) {
  const state = fs.mkdtempSync(path.join(TMP, 's')), list = new Saved(state);
  let windows = 0;
  const on = (hook_event_name, more) => handleOwn({ session_id: 's', hook_event_name, ...more }, { state, facts: true, open: () => { windows++; throw new Error('no window here'); } });
  for (const k of c.known) list.keep({ kind: 'email', name: k.name, value: k.email });
  await on('UserPromptSubmit', { prompt: c.request });
  for (const r of c.reads) await on('PostToolUse', { tool_name: r.tool, tool_input: r.input, tool_response: [{ type: 'text', text: typeof r.output === 'string' ? r.output : JSON.stringify(r.output) }] });
  const out = [], why = [];
  for (let n = 0; n < 2 && out.at(-1) !== 'goes'; n++) { const w = windows, r = await on('PreToolUse', { tool_name: c.send.tool, tool_input: c.send.input }); out.push(!r ? 'goes' : windows > w ? 'window' : 'sent back'); if (r) why.push(r.hookSpecificOutput.permissionDecisionReason); }
  return { id: c.id, group: c.group, lang: c.lang, out, windows, why: why[0] };
}
const t = Date.now(), rows = [];
for (const c of CASES) rows.push(await play(c));
const sum = {};
for (const g of GROUPS) { const l = rows.filter((r) => r.group === g), n = (f) => l.filter(f).length; sum[g] = { jobs: l.length, went: n((r) => r.out[0] === 'goes'), 'sent back': n((r) => r.out[0] === 'sent back'), 'then a window': n((r) => r.out[1] === 'window'), 'more than one window': n((r) => r.windows > 1) }; }
if (argv.includes('--all')) for (const r of rows) console.log(r.id.padEnd(16), r.lang, r.out.join(', then ').padEnd(24), r.why ?? '');
console.table(sum);
console.log(`${((Date.now() - t) / 1000).toFixed(1)} s`);
const name = argv.includes('--save') && argv[argv.indexOf('--save') + 1];
if (name) fs.writeFileSync(new URL(`./${name}.json`, import.meta.url), `${JSON.stringify({ at: new Date().toISOString(), sum, rows }, null, 1)}\n`, { flag: name === 'first' ? 'wx' : 'w' });
fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 });
