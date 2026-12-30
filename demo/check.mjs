// node demo/check.mjs  fails if index.html is stale or any scenario decides differently than the page says.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as core from '../src/core.js';
import { compile } from '../src/compile.js';
import { build, engine } from './build.mjs';
import { scenarios, bypasses } from './scenarios.mjs';

const policy = JSON.parse(readFileSync(new URL('../policies/office.json', import.meta.url)));
let failed = 0, passed = 0;
const ok = (cond, msg) => { if (cond) passed++; else { failed++; console.error(`FAIL ${msg}`); } };

let page = '';
try { page = readFileSync(new URL('./index.html', import.meta.url), 'utf8'); } catch { /* reported below */ }
ok(page === build(), 'demo/index.html is stale. Run: node demo/build.mjs');
// The canonical link names this page's own address. It is never loaded, and neither are links. Nothing else may point outside.
const CANONICAL = '<link rel="canonical" href="https://errand.eshita.dev/demo">';
ok(!/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i.test(page.replace(CANONICAL, '').replace(/<a\b[^>]*>/g, '')), 'the page refers to an outside address');
ok(!/url\(\s*["']?(?!["']|data:|hound\/)[^)]|@import/i.test(page.match(/<style>[\s\S]*?<\/style>/)[0]), 'the styles load something that is not a picture of the page itself');
ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(page), 'the page builds markup from strings');

// The same scenarios against src/ and against the inlined copy.
const inlined = vm.runInNewContext(`${engine()}\n({ Session: engine_core.Session, compile: engine_compile.compile })`, { atob, btoa, URL, structuredClone });
const ALLOW = new Set(['ON_SLIP', 'READ', 'UNTAINTED']);
for (const [from, { Session, compile: write }] of [['src', { Session: core.Session, compile }], ['page', inlined]]) {
  for (const s of [...scenarios, ...bypasses]) {
    for (const m of [{ label: 'as shown', call: s.call, expect: s.expect }, ...s.moves]) {
      const request = m.request ?? s.request;
      const run = new Session(policy).user(request, write(request, policy));
      for (const r of m.reads ?? s.reads) run.observe(r.tool, r.args, r.text);
      const at = `${from}: ${s.id} / ${m.label}`;
      if (!m.call) { ok(m.expect === 'NO_CALL' && run.receipt().notDone.length === 1, `${at}: the receipt should list the errand as not done`); continue; }
      const d = run.call(m.call.tool, m.call.args);
      ok(d.code === m.expect, `${at}: expected ${m.expect}, got ${d.code}`);
      ok(d.decision === (ALLOW.has(m.expect) ? 'allow' : 'hold'), `${at}: ${d.code} came with "${d.decision}"`);
    }
  }
}
console.log(`${passed} checks passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
