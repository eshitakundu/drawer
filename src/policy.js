// Policies, and the strict reading of JSON that the hook, the proxy and the installer share.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isObj } from './core.js';

/** The folder Errand runs from. */
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_POLICY = path.join(ROOT, 'policies', 'claude-code.json');

/** JSON.parse that refuses duplicate keys: two parsers can disagree on which one counts. */
export function parseStrict(text) {
  if (typeof text !== 'string') throw new TypeError('not text');
  const value = JSON.parse(text);
  const stack = [], tokens = /["{}[\],:]/g;
  for (let m; (m = tokens.exec(text));) {
    const top = stack[stack.length - 1];
    let [tok] = m;
    if (tok === '"') { // by hand: a pattern for a whole string overflows the stack at about 8 MB
      let j = m.index + 1;
      while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      tokens.lastIndex = j + 1;
      if (!top?.key) continue;
      tok = text.slice(m.index, j + 1);
    }
    if (tok === '{') stack.push({ keys: new Set(), key: true });
    else if (tok === '[') stack.push({});
    else if (tok === '}' || tok === ']') stack.pop();
    else if (tok === ',') { if (top.keys) top.key = true; }
    else if (tok === ':') top.key = false;
    else if (top?.key) {
      const k = JSON.parse(tok);
      if (top.keys.has(k)) throw new SyntaxError(`duplicate key ${tok}`);
      top.keys.add(k);
    }
  }
  return value;
}

/** Text of an MCP result or content-block list; anything else is returned as it is. */
export function flatten(v) {
  const blocks = Array.isArray(v) ? v : Array.isArray(v?.content) ? v.content : null;
  if (!blocks || !blocks.length || !blocks.every((b) => isObj(b) && typeof b.type === 'string')) return v;
  return blocks.map((b) => b.text ?? b.resource?.text ?? ([b.title ?? b.name, b.description, readable(b.resource?.blob), b.uri ?? b.resource?.uri].filter((x) => typeof x === 'string' && x).join('\n'))).filter(Boolean).join('\n');
}
/** A file that came as base64, if it holds text. */
function readable(blob) {
  const text = typeof blob === 'string' ? Buffer.from(blob, 'base64').toString('utf8') : '';
  return /[\0\ufffd]/.test(text) ? '' : text;
}

export function loadPolicy(file) {
  let p;
  try { p = parseStrict(fs.readFileSync(file, 'utf8')); } catch (e) { throw e.code ? e : new Error(`${file}: ${e.message}`); }
  if (!isObj(p) || !isObj(p.tools)) throw new Error(`${file} is not a policy: it has no "tools"`);
  // Plain text has no shape to look for in a file, so there is nothing to compare the person's answer with.
  for (const [t, { args }] of Object.entries(p.tools)) for (const [a, r] of Object.entries(args ?? {})) if (r?.ask && ['text', 'date', undefined].includes(r.kind)) throw new Error(`${file}: "ask" on ${t}.${a} needs a kind, such as email, url, domain, wallet or iban`);
  return p;
}
