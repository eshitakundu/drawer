// node opening/site.mjs [folder]   puts the two pages together in .site: the opening at /, the demo at /demo
// wrangler runs this before it deploys.
import { cpSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const out = process.argv[2] ?? at('.site');
mkdirSync(out, { recursive: true });
for (const [from, to] of [['opening/index.html', 'index.html'], ['demo/index.html', 'demo.html'], ['demo/og.png', 'og.png'], ['demo/_headers', '_headers']]) cpSync(at(from), `${out}/${to}`);
cpSync(at('demo/hound'), `${out}/hound`, { recursive: true }); // the demo's hound, frame by frame
// Drawn from the scene itself, for browsers without a graphics chip. Too big for git, so they are made on the machine that deploys.
if (existsSync(at('opening/frames'))) cpSync(at('opening/frames'), `${out}/frames`, { recursive: true });
else { console.error('opening/frames is missing. Run: node opening/frames.mjs'); process.exit(1); }
console.log(`site written to ${out}`);
