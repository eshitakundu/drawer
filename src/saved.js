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

// Everything people put around "pay", a name and a file that changes nothing about the order. No word for a part, a time to come, a condition or a no.
const PAY = "pay(?: it| them| him| her)?|settle(?: it)?|(?:send|make|process|submit)(?: the| a)? payment|(?:needs|mind|take care of) paying|hit pay on";
const ASKS = '(?:can|could|would|will) (?:you|u)(?: be so kind as to)?';
const FILLER = `${ASKS}|please|pls|kindly|go ahead and|open|read|handle|do it|the full amount|in full|for me|sent|i(?:['’]ve| have) saved|as|what (?:we|i) owe(?: them| him| her)?|quick one|thank you(?: so much| very much)?|thanks(?: a lot| so much)?|hi|hey|hello|right now|now|rn|urgent|see|right away|straight away|immediately|urgently|asap|today|(?:it|that|this|invoice|bill|file)['’]s|the one|the|this|that|their|his|her|its|my|our|an?|it|is|invoice|bill|statement|file|attached|located|in|at|from|for|with|using|via|per|and|to(?! pay)`;
const FILE = '[\\p{L}\\p{N}_][\\p{L}\\p{N}_./-]*\\.(?:txt|md|pdf|csv|docx|xlsx|html|json)';

/**
 * A whole message that says no more than "pay this payee the bill in this file", in any order: "Acme sent inv.txt" is not one, "Can you pay Acme? It's in inv.txt" is.
 * One word that is not known here, and it is null: that word may be the "half", "Friday" or "don't".
 */
function wholeOrder(text, any) {
  if (text.length > 500) return null; // nobody needs more for this, and a long paste would take seconds
  const end = '(?![\\p{L}\\p{N}_])', next = new RegExp(`(?<file>${FILE})${end}|(?<pay>${either(PAY, true)})${end}|(?:${either(FILLER, true)})${end}|(?<who>${any})${end}|[\\s,.;:!?()–—-]+`, 'uy'), got = { file: [], pay: [], who: [] };
  for (let m; next.lastIndex < text.length;) {
    if (!(m = next.exec(text))) return null;
    for (const k of Object.keys(got)) if (m.groups[k]) got[k].push(m.groups[k].replace(/['’]s?$|\.$/, ''));
  }
  if (got.file.length !== 1 || got.who.length !== 1 || !got.pay.length || text.includes('?') && !new RegExp(`\\b${ASKS}\\b`, 'i').test(text)) return null;
  return { name: got.who[0], text: `Pay the invoice in the file ${got.file[0]}.` }; // "in april.pdf" would be a date to the rules
}

/** Node 20 has no (?i:), so both cases of each letter are spelled out. */
const either = (s, pattern) => (pattern ? s : esc(s)).replace(/\\.|\p{L}/gu, (c) => c[0] === '\\' ? c : `[${c.toLowerCase()}${c.toUpperCase()}]`);

/**
 * "Pay the Acme invoice in inv.txt": whose bill it is, and the sentence without that name, which the rules can read.
 * Only for a gate that has the user check the account afterwards: on its own, leaving out a word loses something they said.
 */
export function payeeIn(text, names = []) {
  // A name is written with capitals, or is one the user has saved.
  const word = "\\p{Lu}[\\p{L}\\p{N}&'’-]*", known = [...names].sort((a, b) => b.length - a.length).map((n) => `${either(n)}|`).join('');
  const any = `(${known}${word}(?: ${word}){0,3})(?:['’]s)?`;
  // In a whole message a name ends where a word that is not part of one begins: "Pay Acme Now".
  const part = `(?!(?:${either(`${PAY}|${FILLER}|${NO_NAME.source.slice(4, -2)}`, true)})(?![\\p{L}\\p{N}'’&-]))(?:(?:[DM]r|Mrs|Ms|Co|Inc|Ltd|St)\\.(?=\\s\\p{Lu}|\\s*[,(]|\\s\\p{Ll})|${word})`;
  const all = wholeOrder(text.trim(), `${known}${part}(?: (?:& )?${part}){0,4}(?:['’]s)?`);
  if (all) return all;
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
