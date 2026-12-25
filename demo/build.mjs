// node demo/build.mjs  writes demo/index.html: page.html with the real engine and the fonts inlined.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { scenarios, bypasses } from './scenarios.mjs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const font = (name) => readFileSync(new URL(`./fonts/${name}.woff2`, import.meta.url)).toString('base64');
const image = (name) => readFileSync(new URL(`./${name}.webp`, import.meta.url)).toString('base64');
const film = (name) => readFileSync(new URL(`./${name}.mp4`, import.meta.url)).toString('base64');
const names = (list) => list.split(',').map((s) => s.trim()).filter(Boolean);

/** One ES module as a function scope. Handles named imports and exported declarations, and refuses anything else. */
function wrap(id, src, known) {
  const exported = [];
  let out = src.replace(/^import\s*\{([^}]*)\}\s*from\s*'\.\/([\w-]+)\.js';?[ \t]*$/gm, (_, list, from) => {
    if (!known.includes(from)) throw new Error(`${id}.js imports ${from}.js, which is not inlined`);
    return `const { ${names(list).map((n) => n.replace(/\s+as\s+/, ': ')).join(', ')} } = engine_${from};`;
  });
  out = out.replace(/^export\s+(?=(?:async\s+)?(?:const|let|function\*?|class)\s+([\w$]+))/gm, (_, n) => { exported.push(n); return ''; });
  if (/^\s*(?:import|export)\b/m.test(out)) throw new Error(`${id}.js uses an import or export form that build.mjs does not handle`);
  return `const engine_${id} = (() => {\n${out}\nreturn { ${exported.join(', ')} };\n})();`;
}
// Inside <script>, only these sequences can end or confuse the block. Both escapes mean the same in strings and patterns.
const inScript = (s) => s.replace(/<\/(?=script)/gi, '<\\/').replace(/<!--/g, '<\\!--');
const json = (v) => JSON.stringify(v, null, 1).replace(/</g, '\\u003c');

export function engine() {
  return ['core', 'compile'].map((id, i, all) => wrap(id, read(`../src/${id}.js`), all.slice(0, i))).join('\n');
}

export function build() {
  const fill = {
    ENGINE: inScript(engine()),
    POLICY: json(JSON.parse(read('../policies/office.json'))),
    SCENARIOS: json(scenarios),
    BYPASSES: json(bypasses),
    SANS: font('host-grotesk'),
    MONO: font('atkinson-mono'),
    EYE: image('eye'),
    RING: image('ring'),
    EYEFILM: film('eye'),
    RINGFILM: film('ring'),
  };
  return read('./page.html').replace(/\/\*\{(\w+)\}\*\//g, (_, k) => {
    if (!(k in fill)) throw new Error(`unknown slot ${k}`);
    return fill[k];
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = build();
  writeFileSync(new URL('./index.html', import.meta.url), html);
  console.log(`demo/index.html written, ${Math.round(html.length / 1024)} KB`);
}
