// node opening/site.mjs [folder]   puts the site together in .site: the home page at /, the demo at /demo, the docs at /docs
// wrangler runs this before it deploys.
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { docs } from './docs.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const out = process.argv[2] ?? at('.site');
if (!process.argv[2]) rmSync(out, { recursive: true, force: true }); // only our own folder, never one that was passed in
mkdirSync(out, { recursive: true });
for (const [from, to] of [['opening/home.html', 'index.html'], ['demo/index.html', 'demo.html'], ['demo/og.png', 'og.png'], ['demo/_headers', '_headers'], ['demo/fonts/host-grotesk.woff2', 'host-grotesk.woff2'], ['demo/fonts/gloock.woff2', 'gloock.woff2'], ['docs/window.png', 'docs/window.png'], ['docs/before.png', 'docs/before.png'], ['docs/left.png', 'docs/left.png']]) cpSync(at(from), `${out}/${to}`);
// The folder is named after what is in it, so browsers can keep the pictures for good (see demo/_headers) and new ones get a new address.
const hash = createHash('sha256');
for (const f of readdirSync(at('demo/hound')).sort()) hash.update(f).update(readFileSync(at(`demo/hound/${f}`)));
const hound = `hound-${hash.digest('hex').slice(0, 8)}`;
cpSync(at('demo/hound'), `${out}/${hound}`, { recursive: true });
for (const page of ['index.html', 'demo.html']) {
  const html = readFileSync(`${out}/${page}`, 'utf8').replace('/*{PLAYER}*/', () => readFileSync(at('demo/player.js'), 'utf8'));
  if (!html.includes('"hound/')) throw new Error(`${page} no longer loads its pictures from hound/`);
  writeFileSync(`${out}/${page}`, html.replaceAll('"hound/', `"${hound}/`));
}
console.log(`site written to ${out}, with ${docs(out, hound)} docs pages`);
