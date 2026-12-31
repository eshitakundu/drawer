// The /docs pages and the 404 page, made from the Markdown files in this repo, so the site and GitHub never say different things.
// site.mjs calls this. Needs marked: npm --prefix opening i
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => readFileSync(at(p), 'utf8').replaceAll('\r\n', '\n');
const REPO = 'https://github.com/eshitakundu/drawer', SITE = 'https://errand.eshita.dev';
const slug = (s) => s.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'); // as GitHub does it, so old #links still land

/** One section of a file, up to the next heading of the same or a higher level. */
function section(md, title) {
  const lines = md.split('\n'), from = lines.findIndex((l) => /^#+ /.test(l) && l.replace(/^#+ /, '') === title);
  if (from < 0) throw new Error(`docs/OVERVIEW.md has no section "${title}"`);
  const level = lines[from].indexOf(' ');
  let to = from + 1, code = false;
  for (; to < lines.length; to++) { if (lines[to].startsWith('```')) code = !code; if (!code && /^#+ /.test(lines[to]) && lines[to].indexOf(' ') <= level) break; }
  return [`## ${title}`, ...lines.slice(from + 1, to)].join('\n');
}
const start = () => ['# Get started', ...['Use it', 'Project overview', 'Run it yourself', 'Limitations', 'Related work'].map((t) => section(read('docs/OVERVIEW.md'), t))].join('\n\n');

const PAGES = [
  ['docs/OVERVIEW.md', '/docs', 'Get started', 'What Errand does, how to try it and how to add it to your own agent.', start],
  ['docs/OWN-RECORDS.md', '/docs/records', 'Your records', 'How Errand checks who a call goes to, and what it cannot see.'],
  ['examples/claude-code/README.md', '/docs/claude-code', 'Claude Code', 'Set Errand up as a hook in Claude Code.'],
  ['examples/mcp/README.md', '/docs/mcp', 'MCP servers', 'Put Errand in front of any MCP server that runs as a local command.'],
  ['docs/HOW-IT-WORKS.md', '/docs/how-it-works', 'How it works', 'The threat model, the slip, the ledger, the receipt and how each call is decided.'],
  ['docs/EVIDENCE.md', '/docs/evidence', 'Evidence', 'Every test result, how to rerun it, and the 50 attacks that still work.'],
  ['SECURITY.md', '/docs/report', 'Report a bypass', 'Found a way past Errand? Where to send it.'],
];
const page = (file) => PAGES.find(([f]) => f === file)?.[1];

/** A link in one of our files: to another page of the site if there is one, otherwise to that file on GitHub. */
function link(href, from) {
  if (/^(?:https?:|#)/.test(href)) return href.replace(SITE, '') || '/';
  const [path, hash] = href.split('#'), file = posix.join(posix.dirname(from), path);
  if (!existsSync(at(file))) throw new Error(`${from} links to ${href}, which does not exist`);
  return (page(file) ?? `${REPO}/blob/HEAD/${file}`) + (hash ? `#${hash}` : '');
}

/** A picture in docs/ is on the site at the same address. site.mjs copies them. */
function image(href, from) {
  const file = posix.join(posix.dirname(from), href);
  if (!/^docs\/[\w-]+\.png$/.test(file) || !existsSync(at(file))) throw new Error(`${from} shows ${href}, which is not a picture in docs/`);
  return `/${file}`;
}

const FOLD = ['docs/EVIDENCE.md', 'docs/HOW-IT-WORKS.md']; // each is many screens long
/** Every ## section behind its title. The id moves inside, because a browser opens a closed section only for a link to something in it. */
const fold = (html) => html.split(/(?=<h2 )/).map((s) => s.replace(/^<h2 id="([^"]+)"><a [^>]*>(.*?)<\/a><\/h2>([^]*)$/, (_, id, title, rest) => `<details><summary><h2>${title}</h2></summary><span class="at" id="${id}"></span>${rest}</details>`)).join('');

function render(md, from) {
  const heads = [];
  const marked = new Marked({
    walkTokens(t) { if (t.type === 'link' && !t.href.startsWith('mailto:')) t.href = link(t.href, from); if (t.type === 'image') t.href = image(t.href, from); },
    renderer: {
      link({ href, tokens }) { return href.startsWith('mailto:') && this.parser.parseInline(tokens); }, // the addresses are made up; false means the usual link
      heading({ tokens, depth, text }) {
        const id = slug(text), html = this.parser.parseInline(tokens);
        if (heads.some((h) => h.id === id)) throw new Error(`${from} has two headings called "${text}"`);
        heads.push({ id, html, depth });
        return depth === 1 ? `<h1>${html}</h1>` : `<h${depth} id="${id}"><a href="#${id}">${html}</a></h${depth}>`;
      },
    },
  });
  const html = marked.parse(md).replaceAll('<table>', '<div class="wide" tabindex="0" role="region" aria-label="Table"><table>').replaceAll('</table>', '</table></div>').replaceAll('<pre>', '<pre tabindex="0">');
  return { html: FOLD.includes(from) ? fold(html) : html, heads };
}

export function docs(out, HOUND) {
  const shell = read('opening/docs.html'), write = (name, slots) => {
    const [, H1] = slots.BODY.match(/^<h1>(.*?)<\/h1>/); // the title goes on the cover
    slots = { HOUND, ...slots, H1, BODY: slots.BODY.replace(/^<h1>.*?<\/h1>/, '') };
    writeFileSync(`${out}/${name}.html`, shell.replace(/\{\{(\w+)\}\}/g, (_, k) => slots[k]));
  };
  mkdirSync(`${out}/docs`, { recursive: true });
  const built = PAGES.map(([file, url, name, about, md]) => ({ url, name, about, ...render(md?.() ?? read(file), file) }));

  // every link between the pages must land on something
  for (const { url, html } of built) for (const [, to, hash] of html.matchAll(/href="(\/docs[^"#]*)?#([^"]+)"/g))
    if (!built.find((p) => p.url === (to ?? url))?.heads.some((h) => h.id === hash)) throw new Error(`${url} links to ${to ?? ''}#${hash}, which does not exist`);

  built.forEach((p, i) => {
    const nav = built.map((q) => q === p
      ? `<li><a href="${q.url}" aria-current="page">${q.name}</a><ul>${p.heads.filter((h) => h.depth === 2).map((h) => `<li><a href="#${h.id}">${h.html.replace(/<[^>]+>/g, '')}</a></li>`).join('')}</ul></li>`
      : `<li><a href="${q.url}">${q.name}</a></li>`).join('');
    const next = built[i + 1];
    write(p.url.slice(1), { HERE: ` aria-current="${p.url === '/docs' ? 'page' : 'true'}"`, TITLE: `${p.name} · Errand`, ABOUT: p.about, HEAD: `<link rel="canonical" href="${SITE}${p.url}">`, NAV: `<nav class="side" aria-label="Docs"><ul>${nav}</ul></nav>`, BODY: p.html + (next ? `<p class="next"><a href="${next.url}">Next: ${next.name}</a></p>` : '') });
  });
  write('404', { HERE: '', TITLE: 'Page not found · Errand', ABOUT: 'This page does not exist.', HEAD: '<meta name="robots" content="noindex">', NAV: '', BODY: '<h1>Nothing here</h1><p>This page does not exist, or it has moved.</p><p><a href="/">Home</a> · <a href="/demo">Demo</a> · <a href="/docs">Docs</a></p>' });
  return built.length;
}
