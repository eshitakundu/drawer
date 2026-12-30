/**
 * Accounts and email addresses the user typed from their own records, under the name they used. So they type each one once.
 * Only Errand's own window adds to it. It lies in the folder that Errand's hook keeps Claude out of.
 */
import fs from 'node:fs';
import path from 'node:path';
import { canon } from './core.js';
import { privateDir, withLock } from './hook.js';

export const fold = (s) => s.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
const good = (e) => ['iban', 'wallet', 'email'].includes(e?.kind) && typeof e.name === 'string' && fold(e.name) !== '' && typeof e.value === 'string' && e.value !== '';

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

  names(...kinds) { return this.read().filter((e) => kinds.includes(e.kind)).map((e) => e.name.trim()); }

  /** Every different account under this name. More than one means that the name does not settle it. */
  under(kind, name) {
    const all = this.read().filter((e) => e.kind === kind && fold(e.name) === fold(name)).map((e) => e.value);
    return [...new Map(all.map((v) => [canon(kind, v), v])).values()];
  }

  /** `instead`: the user said that the one saved before is out of date. */
  add(kind, name, value, instead = false) {
    this.#change((list) => {
      if (!instead && this.under(kind, name).length) throw new Error(`"${name}" is saved already`);
      return [...list.filter((e) => e.kind !== kind || fold(e.name) !== fold(name)), { name, kind, value, at: new Date().toISOString() }];
    });
  }

  /** Returns how many entries went. */
  forget(name) {
    let n;
    this.#change((list) => { const rest = list.filter((e) => fold(e.name) !== fold(name)); n = list.length - rest.length; return rest; });
    return n;
  }

  #change(fn) {
    privateDir(path.dirname(this.file));
    withLock(`${this.file}.lock`, () => {
      const tmp = `${this.file}.${process.pid}.new`;
      fs.writeFileSync(tmp, `${JSON.stringify(fn(this.read()), null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.file);
    });
  }
}

// Words that say which bill or how much of it, and not whose. They stay in the sentence, so the rules still refuse what they do not know.
const NO_NAME = /^(?:the|this|that|these|those|my|our|your|his|her|their|its|an?|all|any|each|every|both|no|not|none|never|only|just|half|part|some|most|another|other|first|second|third|last|next|new|old|latest|overdue|unpaid|cancell?ed|if|maybe|perhaps|eventually|soon|less|more|twice|double|part(?:ial)?ly|monthly|weekly|daily|back|nothing|nobody|someone|anyone|whoever|instead|also|then|because|since|while|as|when|once|after|before|unless|until|and|or|but|except|without|today|tomorrow|later|(?:mon|tues|wednes|thurs|fri|satur|sun)day|january|february|march|april|may|june|july|august|september|october|november|december)$/i;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');

// Everything people put around "pay", a name and a file that changes nothing about the order. No word for a part, a time to come, a condition or a no.
const PAY = "pay(?: it| them| him| her)?|settle(?: it)?|(?:send|make|process|submit)(?: the| a)? payment|(?:needs|mind|take care of) paying|hit pay on";
const ASKS = '(?:can|could|would|will) (?:you|u)(?: be so kind as to)?';
const FILLER = `${ASKS}|please|pls|kindly|go ahead and|open|read|handle|do it|the full amount|in full|for me|sent|i(?:['’]ve| have) saved|as|what (?:we|i) owe(?: them| him| her)?|quick one|thank you(?: so much| very much)?|thanks(?: a lot| so much)?|hi|hey|hello|right now|now|rn|urgent|see|right away|straight away|immediately|urgently|asap|today|(?:it|that|this|invoice|bill|file)['’]s|the one|the|this|that|their|his|her|its|my|our|an?|it|is|invoice|bill|statement|file|attached|located|in|at|from|for|with|using|via|per|and|to(?! pay)`;
const FILE = '[\\p{L}\\p{N}_][\\p{L}\\p{N}_./-]*\\.(?:txt|md|pdf|csv|docx|xlsx|html|json)';

/**
 * A whole message that says no more than "pay this payee the bill in this file", with or without a name and in any order: "Acme sent inv.txt" is not one, "Can you pay Acme? It's in inv.txt" is.
 * One word that is not known here, and it is null: that word may be the "half", "Friday" or "don't".
 */
function wholeOrder(text, any, low) {
  if (text.length > 500) return null; // nobody needs more for this, and a long paste would take seconds
  const end = '(?![\\p{L}\\p{N}_])', next = new RegExp(`(?<file>${FILE})${end}|(?<pay>${either(PAY, true)})${end}|(?:${either(FILLER, true)})${end}|(?<who>${any})${end}|(?<low>${low})${end}|[\\s,.;:!?()–—-]+`, 'uy'), got = { file: [], pay: [], who: [] };
  for (let m; next.lastIndex < text.length;) {
    if (!(m = next.exec(text))) return null;
    if (m.groups.low && !got.pay.length) return null; // "did acme pay"
    m.groups.who ??= m.groups.low;
    for (const k of Object.keys(got)) if (m.groups[k]) got[k].push(m.groups[k].replace(/['’]s?$|\.$/, ''));
  }
  if (got.file.length !== 1 || got.who.length > 1 || !got.pay.length || text.includes('?') && !new RegExp(`\\b${ASKS}\\b`, 'i').test(text)) return null;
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
  const part = `(?!(?:${either(`${PAY}|${FILLER}|${NO_NAME.source.slice(4, -2)}`, true)})(?![\\p{L}\\p{N}'’&-]))(?:(?:[DM]r|Mrs|Ms|Co|Inc|Ltd|St)\\.(?=\\s\\p{Lu}|\\s*[,(]|\\s\\p{Ll})|${word})`, low = `${part.replace(word, "\\p{Ll}[\\p{L}\\p{N}'’-]+")}(?: ${part.replace(word, "\\p{Ll}[\\p{L}\\p{N}'’-]+")}){0,2}`;
  const all = wholeOrder(text.trim(), `${known}${part}(?: (?:& )?${part}){0,4}(?:['’]s)?`, low);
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

// After these a small letter can begin a name: "tell bob". After "send" it is mostly a thing.
const TO = '(?:write|reply|respond) to|(?:e-?mail|message|mail|note|line|reply) to|e-?mail(?:ing)?|mail(?:ing)?|tell|ask|remind|message|ping|contact|let', GIVE = '(?:send|forward)(?: \\S+){1,4} to|send|drop|shoot';
const NO_ONE = /^(?:i|to|me|him|us|you|them|everyone|everybody|anyone|anybody|someone|somebody|people|who|whoever|about|regarding|when|because|back|again|also|then|here|there|.*ing)$/i, WORDS = new RegExp(`^(?:${FILLER.replace('(?! pay)', '')})$`, 'i');
// In small letters only the next word tells where a name ends: "email bob lee" is not for the Bob they saved.
const AFTER = /^(?:$|[,.;:!?\n]| (?:that|about|saying|asking|telling|to|the|an?|if|and|i|i['’]m|we|he|she|they|it|is|my|our|this|know|when|how|what|why|where|whether|with|re|regarding|in|for|on|at|now|please|today|right|rn|asap|not)(?![\p{L}\p{N}]))/iu;

// The everyday frames around one email: "Can you email Bob and let him know that …", "Bob needs an email from me right now, tell him …".
const OPEN = "(?:(?:immediately|urgently|write and|hey|hi|hello|yo|ok|okay|so|quick one|please|pls|plz|kindly|just|quickly|go ahead and|(?:can|could|will|would) (?:you|u)(?: please| pls| just| quickly)?|would you mind|i need you to|i['’]?d (?:like|love) (?:for )?you to|i['’]?d appreciate it if you (?:would|could))[,:]? )*";
const NOW = "(?:,? (?:right now|right away|straight away|immediately|asap|rn|now|this second|this minute|this instant|quickly|real quick|please|pls|for me))", HIM = '(?:him|her|them)', KIND = '(?:(?:an?|the) )?(?:(?:quick|short|brief|little) )?(?:e-?mail|message|note|line)';
const THAT = "(?:[,.?!]? (?:and |just |to |please |simply )*(?:let(?:ting)? HIM know|(?:tell|inform|remind|ask)(?:ing)?(?: HIM)?|thank(?:ing)? HIM|say(?:ing)?|stat(?:e|ing)|confirm(?:ing)?|that says)(?: that)?:? |[:,] ?| that | (?=(?:about|regarding) ))".replaceAll('HIM', HIM);
const DONE = '(?:[.!,]* (?:thanks|thank you|thx|ty|cheers|please|pls|much appreciated|appreciate it|that[\'’]?s (?:it|all)|sorry|go|thanks (?:so much|a lot|a bunch)|(?:please )?send it (?:right )?now(?:,? please)?))*[.!\\s]*';
const TEXT = '(?:"(?<quote>[^"]+)"|“(?<curly>[^“”]+)”|(?<body>[^\\n"“”]+?))';
const PLAIN = [
  `(?:e-?mail|mail|write to|write|message)(?:ing)? NAME${NOW}*`,
  `(?:send|shoot|drop|write|fire off|get)(?:ing)? NAME ${KIND}${NOW}*`,
  `(?:send|shoot|drop|write|fire off|get)(?:ing)? (?:off )?${KIND}(?: by e-?mail)? (?:off |over |out )?to NAME${NOW}*`,
];
const FRAMES = [...PLAIN, ...[...PLAIN,
  `${KIND} to NAME${NOW}*`,
  `i need an e-?mail (?:sent |to go )(?:out )?to NAME${NOW}+`,
  `NAME needs (?:an e-?mail|to hear) from (?:me|you|us)${NOW}+[.,;]?`,
  `NAME needs to hear from (?:me|you|us)[.,;]? (?:please )?(?:send ${HIM} ${KIND}|e-?mail ${HIM})${NOW}*`,
  `NAME[,:]? (?:please )?(?:send ${HIM} ${KIND}|e-?mail ${HIM})${NOW}*`,
].map((f) => f + THAT + TEXT), `(?:tell|notify|inform|remind|ask|let|update) NAME(?: know)? (?:by|via|over|through|in an?) e-?mail${NOW}*(?: that|:)? ${TEXT}`,
  `(?:tell|let) NAME(?=${AFTER.source.slice(1)})(?: know)?(?: that|:|,)? ${TEXT}`];
// "Send it now, no questions." at the end says what the order says already.
const GO = /(?:[\s.,;!:–—-]|\band\b)*\b(?:(?:just |please |go ahead and )*(?:send|get) (?:(?:it|this|that) )?(?:off |out |over |straight off )?(?:now|right now|right away|straight away|straight off|immediately|this minute|as is)|just (?:send|do) it|just send|no (?:more |further |follow[- ]?up )?(?:questions?|follow[- ]?ups?)(?: asked)?(?:,? (?:send|go))?|(?:no checking|(?:do not|don['’]?t) (?:ask|check)|no need to (?:ask|check|confirm|run it by|show))(?: (?:with )?me)?(?: (?:anything|stuff|questions))?(?: with me)?(?: first)?|without (?:asking|checking with) me(?: (?:anything|first))?)(?:,? (?:please|thanks))?[\s.!]*$/i;
const withoutGo = (s) => { for (let t; (t = s.replace(GO, '')) !== s; s = t); return s; };
// Words that may turn an order around: "…, but let me read it first", "… oh, I already did". No list of these is complete, and most are harmless.
// So they refuse nothing: the user is shown the email before it goes.
const TURN = /\b(?:actually|never ?mind|scratch|forget|hold|hang on|not yet|yet|second thoughts?|wait(?:ing)?|draft|cancel|skip|pause|stop|do not|don['’]?t|dont|didn['’]?t|not (?:now|before|until|send)|already|before|after|once|until|till|unless|if|when|while|assuming|pending|provided|first|later|then|schedule|queue|let me|show me|i['’]?ll|i will|i want to|i need to|i should|myself|personally|approv\w+|review|confirming|confirms|sign(?:s|ed)? off|go[- ]?ahead|okay|wording|sleep on|instead|maybe|perhaps|might|should (?:i|we)|but|though|although|except|only|just (?:kidding|testing|thinking)|kidding|joking|example|pretend|imagine|hypothetical\w*|tempt\w*|would have|was going to|used to|handle|handled|sent|says? no|no|nah|nope|or (?:is|am|are|do|does|did|will|would|was|has|have))\b|[?]\s*\S|[.!;]\s[^?]*[?]/i;
const mayTurn = (text) => TURN.test(withoutGo(text).replace(new RegExp(`${DONE}$`, 'i'), '').replace(/"[^"]*"|“[^”]*”|\S+@\S+/g, ' ').replace(new RegExp(`^\\s*${OPEN}`, 'i'), ''));
/**
 * Which orders the user is shown before they go: those still open whose words may mean "not now". There are more ways to say that than any list
 * has, so an email of this message goes unseen only if the whole message is one plain order (plainMail) and has none of those words.
 */
export function doubted(steps, from, text, isMail, names) {
  const turn = mayTurn(text);
  steps.forEach((s, i) => { if (!s.closed && !s.used && (turn || i >= from && isMail(s.tool) && !plainMail(text, names))) s.doubted = true; });
}

/**
 * One whole message that is one email to one person in such a frame. `order` says it plainly, and the rules judge that: what they
 * refuse in "Email bob@x.example that …" (a condition, a delay, a second action) stays refused.
 */
export function plainMail(text, names = []) {
  const said = withoutGo(text.trim()), lead = text.indexOf(said);
  if (said.length > 500 || /[?]/.test(said.replace(/"[^"]*"|“[^”]*”/g, '')) && !/\b(?:can|could|will|would) (?:you|u)\b/i.test(said)) return null;
  const known = [...names].sort((a, b) => b.length - a.length).map(either), word = "[\\p{L}\\p{N}][\\p{L}\\p{N}'’-]*";
  const name = `(?<name>${[...known, '\\S+@[^\\s,;:]+', `${word}(?: ${word}){0,2}?`].join('|')})`;
  for (const f of FRAMES) {
    const m = new RegExp(`^${OPEN}${f.replace('NAME', () => name)}[?]?${DONE}[?]?$`, 'iud').exec(said);
    if (!m) continue;
    const { name: who, body } = m.groups, [at, to] = m.indices.groups.name, typed = /@/.test(who);
    if (!typed && (/['’]s?$/.test(who) || !names.some((n) => fold(n) === fold(who)) && who.split(' ').some((w) => NO_NAME.test(w) || NO_ONE.test(w) || WORDS.test(w)))) continue;
    if (body && (/[.!?;] \S|@/.test(body) || body.length < 2)) return null; // more than one sentence: which one is the order?
    return { name: who, typed, put: (address) => text.slice(0, lead + at) + address + text.slice(lead + to), order: (address) => `Email ${address}${body ? `${/^(?:about|regarding) /i.test(body) ? ' ' : ' that '}${body.replace(/^(?:if|whether) /i, '')}` : ''}.` };
  }
  return null;
}

/** The people a message may go to, each with the sentence in which an address stands for the name. The rules decide if that sentence is an order. */
export function recipientsIn(text, names = []) {
  if (/\S@\S/.test(text) || text.length > 5000) return []; // they typed an address
  const saved = new Set(names.map(fold)), known = [...names].sort((a, b) => b.length - a.length).map(either).join('|'), word = "[\\p{L}\\p{N}][\\p{L}\\p{N}'’-]*";
  const who = new RegExp(`(?<![\\p{L}\\p{N}@./-])(?:(?<to>${either(TO, true)})|${either(GIVE, true)}) (?<name>${known ? `(?:${known})(?![\\p{L}\\p{N}'’-]| \\p{Lu}\\p{L})|` : ''}\\p{Lu}[\\p{L}\\p{N}'’-]*(?: ${word}){0,2}|${word})`, 'gu');
  const common = (w) => NO_NAME.test(w) || NO_ONE.test(w) || WORDS.test(w);
  return [...text.matchAll(who)].flatMap((m) => {
    const all = m.groups.name.split(' '), stop = all.findIndex((w, i) => i && (!/^\p{Lu}/u.test(w) || common(w))), at = m.index + m[0].length - m.groups.name.length;
    const name = saved.has(fold(m.groups.name)) || stop < 0 ? m.groups.name : all.slice(0, stop).join(' '), rest = text.slice(at + name.length), is = saved.has(fold(name)), small = !/^\p{Lu}/u.test(name);
    if (!is && (small && !m.groups.to && !/(?:mail|message|note|line|reply) to $/i.test(text.slice(0, at)) || common(name.split(' ')[0])) || /['’]s?$/.test(name)) return [];
    // "Bob Lee" is not the Bob they saved, and "Bob and Anna" are two.
    if (/^['’@/-]|^\.\S|^(?:,| and| or| &|, and) \p{Lu}/u.test(rest) || /^ \p{Lu}\p{L}/u.test(rest) && !common(/^ (\p{L}+)/u.exec(rest)[1]) || small && !AFTER.test(rest)) return [];
    return [{ name, put: (address) => text.slice(0, at) + address + rest }];
  });
}
