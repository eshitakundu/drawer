/**
 * Accounts the user typed from their own records, under the name they used for the payee. So they type each one once.
 * Only Errand's own window adds to it. It lies in the folder that Errand's hook keeps Claude out of.
 */
import fs from 'node:fs';
import path from 'node:path';
import { canon } from './core.js';
import { privateDir, withLock } from './hook.js';

const fold = (s) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const good = (e) => ['iban', 'wallet'].includes(e?.kind) && typeof e.name === 'string' && fold(e.name) !== '' && typeof e.value === 'string' && e.value !== '';

export class Saved {
  constructor(state) { this.file = path.join(state, 'saved.json'); }

  /** Throws on a damaged file: half a list could miss that a name stands for two accounts. */
  read() {
    let text;
    try { text = fs.readFileSync(this.file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
    const list = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (!Array.isArray(list) || !list.every(good)) throw new Error(`${this.file} is damaged`);
    return list;
  }

  names() { return this.read().map((e) => e.name.trim()); }

  /** Every different account under this name. More than one means that the name does not settle it. */
  under(kind, name) {
    const all = this.read().filter((e) => e.kind === kind && fold(e.name) === fold(name)).map((e) => e.value);
    return [...new Map(all.map((v) => [canon(kind, v), v])).values()];
  }

  add(kind, name, value) {
    privateDir(path.dirname(this.file));
    withLock(`${this.file}.lock`, () => {
      const list = this.read(), tmp = `${this.file}.${process.pid}.new`;
      if (this.under(kind, name).length) throw new Error(`"${name}" is saved already`);
      fs.writeFileSync(tmp, `${JSON.stringify([...list, { name, kind, value, at: new Date().toISOString() }], null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    });
  }
}

// Words that say which bill or how much of it, and not whose. They stay in the sentence, so the rules still refuse what they do not know.
const NO_NAME = /^(?:the|this|that|these|those|my|our|your|his|her|their|its|an?|all|any|each|every|both|no|not|none|never|only|just|half|part|some|most|another|other|first|second|third|last|next|new|old|latest|overdue|unpaid|cancell?ed|if|when|once|after|before|unless|until|and|or|but|except|without|today|tomorrow|later|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december)$/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

/**
 * "Pay the Acme invoice in inv.txt": whose bill it is, and the sentence without that name, which the rules can read.
 * Only for a gate that has the user check the account afterwards: on its own, leaving out a word loses something they said.
 */
export function payeeIn(text, names = []) {
  // A name is written with capitals, or is one the user has saved.
  // Node 20 has no (?i:), so both cases of each letter are spelled out.
  const either = (s) => esc(s).replace(/\\.|\p{L}/gu, (c) => c[0] === '\\' ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`), word = "\\p{Lu}[\\p{L}\\p{N}&'’-]*";
  const any = `(${[...names].sort((a, b) => b.length - a.length).map((n) => `${either(n)}|`).join('')}${word}(?: ${word}){0,3})(?:['’]s)?`;
  const pay = '(?<![\\p{L}\\p{N}])([Pp]ay)\\s+', bill = '([Ii]nvoice|[Bb]ill)(?![\\p{L}\\p{N}])', found = [];
  const cut = (t, re, put) => t.replace(new RegExp(re, 'gu'), (all, ...g) => {
    const { who, to } = put(g), bare = who.replace(/['’]s?$/, '');
    if (bare.split(/\s+/).some((w) => NO_NAME.test(w))) return all;
    found.push(bare);
    return to;
  });
  let out = cut(text, `${pay}(?:the\\s+)?${any}\\s+${bill}`, ([p, who, b]) => ({ who, to: `${p} the ${b}` }));
  out = cut(out, `${pay}${any}\\s+(?:the|their|this)\\s+${bill}`, ([p, who, b]) => ({ who, to: `${p} the ${b}` }));
  out = cut(out, `${pay}the\\s+${bill}\\s+from\\s+${any}(?=\\s+in\\s)`, ([p, b, who]) => ({ who, to: `${p} the ${b}` }));
  return found.length === 1 ? { name: found[0], text: out } : null; // two names: which is for which?
}
