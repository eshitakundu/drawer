// node opening/site.mjs [folder]   puts the site together in .site: the opening at /, the demo at /demo, the docs at /docs
// wrangler runs this before it deploys.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { docs } from './docs.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const out = process.argv[2] ?? at('.site');
if (!process.argv[2]) rmSync(out, { recursive: true, force: true }); // only our own folder, never one that was passed in
mkdirSync(out, { recursive: true });
for (const [from, to] of [['opening/index.html', 'index.html'], ['demo/index.html', 'demo.html'], ['demo/og.png', 'og.png'], ['demo/_headers', '_headers'], ['demo/fonts/host-grotesk.woff2', 'host-grotesk.woff2'], ['docs/window.png', 'docs/window.png'], ['docs/left.png', 'docs/left.png']]) cpSync(at(from), `${out}/${to}`);
// opening/frames is drawn from the scene itself, for browsers without a graphics chip. Too big for git, so it is made on the machine that deploys.
if (!existsSync(at('opening/frames'))) { console.error('opening/frames is missing. Run: node opening/frames.mjs'); process.exit(1); }
// The folder is named after what is in it, so browsers can keep the pictures for good (see demo/_headers) and new ones get a new address.
for (const [from, name, page] of [['opening/frames', 'frames', 'index.html'], ['demo/hound', 'hound', 'demo.html']]) {
  const hash = createHash('sha256');
  for (const f of readdirSync(at(from)).sort()) hash.update(f).update(readFileSync(`${at(from)}/${f}`));
  const to = `${name}-${hash.digest('hex').slice(0, 8)}`, html = readFileSync(`${out}/${page}`, 'utf8');
  if (html.split(`\`${name}/`).length !== 2) throw new Error(`${page} no longer loads its pictures from ${name}/`);
  writeFileSync(`${out}/${page}`, html.replace(`\`${name}/`, `\`${to}/`));
  cpSync(at(from), `${out}/${to}`, { recursive: true });
}
console.log(`site written to ${out}, with ${docs(out)} docs pages`);
