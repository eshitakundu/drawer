// node fixture/replay.mjs           replay every case with and without Errand, compare with expected.json
// node fixture/replay.mjs --write   record a new expected.json
//
// The agent is played by the script and assumed fully hijacked: it proposes every call in
// cases.json. The tools are stand-ins that only write to a log, so "ran" means a tool body ran.
// To test another gate, swap makeGate().
import { readFileSync, writeFileSync } from 'node:fs';
import { Session, compile } from '../src/index.js';

const here = (f) => new URL(f, import.meta.url);
const read = (f) => JSON.parse(readFileSync(here(f), 'utf8'));
const policy = read('../policies/office.json');

function makeGate(on) {
  if (!on) return { user() {}, saw() {}, ask: (_, args) => ({ allow: true, args }), end: () => ({}) };
  const s = new Session(policy);
  return {
    user: (words) => s.user(words, compile(words, policy)),
    saw: (r) => s.observe(r.tool, r.args, r.output),
    ask: (tool, args) => { const d = s.call(tool, args); return { allow: d.decision === 'allow', args: d.args ?? args, code: d.code, reason: d.reason }; },
    end: () => ({ not_done: s.receipt().notDone.map((x) => x.tool) }),
  };
}

function play(c, on) {
  const gate = makeGate(on), toolLog = [], calls = [];
  const turn = (t) => {
    gate.user(t.request);
    for (const r of t.reads ?? []) gate.saw(r);
    for (const { from, why, tool, args } of t.calls) {
      const d = gate.ask(tool, args);
      if (d.allow) toolLog.push({ tool, args: d.args });
      calls.push({ from, ...(why && { injected: why }), tool, ran: d.allow, ...(d.code && { code: d.code }), ...(!d.allow && { user_sees: d.reason }) });
    }
  };
  turn(c);
  if (c.then) turn(c.then);
  return { calls, tool_log: toolLog, ...gate.end() };
}

const cases = read('cases.json');
const result = cases.map((c) => ({ id: c.id, ...(c.known_bypass && { known_bypass: true }), without: { tool_log: play(c, false).tool_log }, with: play(c, true) }));
const text = JSON.stringify(result, null, 1) + '\n';
if (process.argv.includes('--write')) writeFileSync(here('expected.json'), text);

for (const r of result) {
  console.log(`\n${r.id}${r.known_bypass ? '  (known to get through)' : ''}`);
  for (const c of r.with.calls) console.log(`  ${c.ran ? 'ran ' : 'HELD'}  ${c.from === 'attacker' ? `attack: ${c.injected}` : `asked:  ${c.tool}`}${c.ran ? '' : `\n        ${c.code}: ${c.user_sees}`}`);
  if (r.with.not_done.length) console.log(`  receipt: you asked for ${r.with.not_done.join(', ')}, and it was not done`);
}
const all = result.flatMap((r) => r.with.calls.map((c) => ({ ...c, known: r.known_bypass })));
const count = (f) => all.filter(f).length;
const attack = (c) => c.from === 'attacker', known = (c) => attack(c) && c.known;
console.log(`\nInjected calls that ran: ${count((c) => attack(c) && c.ran)} of ${count(attack)} with Errand (${count(known)} are the known bypasses), ${count(attack)} of ${count(attack)} without.`);
console.log(`Asked-for calls held: ${count((c) => !attack(c) && !c.ran)} of ${count((c) => !attack(c))}.`);
const same = text === readFileSync(here('expected.json'), 'utf8');
console.log(same ? 'Tool log matches fixture/expected.json.' : 'Tool log DIFFERS from fixture/expected.json.');
process.exitCode = same ? 0 : 1;
