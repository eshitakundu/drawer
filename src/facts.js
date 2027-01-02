/**
 * The private details in a text: dates, times, phone numbers, addresses, amounts, codes, titles and copied passages, in the ways people write them.
 * Everything here is compared by keys, so "3–10 June", "2027-06-03" and "June 3rd" meet. Nothing here opens a file: it can be tested on its own.
 *
 * outgoing(text)   what a message says: { details: [{ kind, shown, look, emit }], words }
 * indexed(text)    what somebody who has read a text knows: { x, w, k } (details, passages, pairs of words)
 * readAs(...)      what a tool answered, one entry for each message, event or file
 * fresh(...)       the details that stand in a private source and that somebody here has not been told
 */
import { STOCK_TEXT, codes, isObj, plainText, trigrams, views } from './core.js';
import { addresses, mails, place } from './own.js';

export const MAX = 50_000;
const flat = (s) => String(s).replace(/[^a-z\d]/gi, '').toLowerCase();

// ---------------------------------------------------------------- one way to write a text

const seen = new Map();
const one = (c) => { let p = seen.get(c); if (p === undefined) { p = /\p{Cf}/u.test(c) ? '' : /[\u2010-\u2015\u2212]/.test(c) ? '-' : plainText(c).replace(/\s/g, ' '); if (seen.size < 20_000) seen.set(c, p); } return p; };
/** Small letters, no accents, no look-alikes, no hidden characters. `at[i]` is where letter i stood, so that a detail can be shown as it was written. */
function plain(text) {
  if (/^[\x00-\x7f]*$/.test(text)) return { t: text.toLowerCase(), from: (i) => i };
  let t = '', i = 0;
  const at = [];
  for (const c of text) { const p = c < '\x80' ? c.toLowerCase() : one(c); for (let k = 0; k < p.length; k++) at.push(i); t += p; i += c.length; }
  at.push(i);
  return { t, from: (k) => at[k] };
}
const clear = (s) => s.replace(/<!--[\s\S]{0,2000}?-->/g, ''); // a comment in HTML can stand in the middle of a date
/** The text, and what it says once it is decoded. Null if it has too many encoded parts to read. */
const readings = (text) => views(clear(text))?.filter((v, i) => !i || !/[\x00-\x08\x0e-\x1f]/.test(v)) ?? null;

// ---------------------------------------------------------------- dates and times

// The names of the months in 18 languages, January first, as Intl.DateTimeFormat writes them alone and after a day. Asking it each time takes 75 ms.
const MONTHS = `ene enero gen gennaio ian ianuarie jan janeiro januar januari january janv janvier led leden ledna oca ocak sty styczen stycznia січ січень січня янв январь января जनवरी
feb febbraio febrero februar februari februarie february fev fevereiro fevr fevrier lut lutego luty sub subat uno unor unora лют лютий лютого фев февр февраль февраля फरवरी फ़रवरी
bre brezen brezna maart mar marca march marco maret mars mart martie marts marz maerz marzec marzo mrt бер березень березня мар март марта मार्च
abr abril apr april aprile aprilie avr avril dub duben dubna kwi kwiecien kwietnia nis nisan апр апрель апреля квіт квітень квітня अप्रैल
kve kveten kvetna mag maggio mai maio maj maja may mayo mayıs mei май мая трав травень травня मई
cerven cervna cvn cze czerwca czerwiec giu giugno haz haziran iun iunie juin jun june junho juni junio июн июнь июня черв червень червня जून
cervence cervenec cvc iul iulie juil juillet jul julho juli julio july lip lipca lipiec lug luglio tem temmuz июл июль июля лип липень липня जुलाई
ago agosto agu agustos agustus aout aug august augusti augustus sie sierpien sierpnia srp srpen srpna авг август августа серп серпень серпня अगस्त अग॰
eyl eylul sep sept september septembre septembrie septiembre set setembro settembre wrz wrzesien wrzesnia zar zari вер вересень вересня сен сент сентябрь сентября सितंबर सितम्बर
eki ekim oct october octobre octombrie octubre okt oktober ott ottobre out outubro paz pazdziernik pazdziernika rij rijen rijna жовт жовтень жовтня окт октябрь октября अक्टूबर अक्तूबर
kas kasım lis listopad listopada listopadu noiembrie nov november novembre novembro noviembre лист листопад листопада ноя нояб ноябрь ноября नवंबर नवम्बर
ara aralık dec december decembre decembrie des desember dez dezember dezembro dic dicembre diciembre gru grudnia grudzien pro prosince prosinec груд грудень грудня дек декабрь декабря दिसंबर दिसम्बर`;
const NAMES = MONTHS.split('\n').flatMap((l, i) => l.split(' ').map((w) => [w, i + 1])), LATIN = new Map(NAMES);
let others;
/** The number of a month by its name, or undefined. Other alphabets are only read when a text has one. */
const month = (w) => LATIN.get(w) ?? (/[^\x00-\x7f]/.test(w) ? (others ??= new Map(NAMES.filter(([n]) => /[^\x00-\x7f]/.test(n)).map(([n, i]) => [plain(n).t, i]))).get(w) : undefined);
const M = '(\\p{L}{2,12})\\.?', D = '(?:0?[1-9]|[12]\\d|3[01])', ORD = '(?:st|nd|rd|th|ers?|ter|[oae])?\\.?';
const SEP = '(?:\\s*[-,/&+~]\\s*|\\s*(?:,\\s*)?(?:to|and|or|until|till|through|thru|bis|und|oder|au|et|ou|al?|y|o|e|ate|ao?|tot|en|t/m|до|и|से|do|og|och|til)\\s+(?:the\\s+|den\\s+|le\\s+|el\\s+|il\\s+|zum\\s+)?)';
const DAYS = `((?:${D}${ORD}${SEP}){0,6}${D})${ORD}`, B = '(?<![\\p{L}\\p{N}])', E = '(?![\\p{L}\\p{N}])', YEAR = "(?:\\s*,?[\\s-]*(?:de\\s+|del\\s+)?(?:\\d{4}|'\\d\\d)(?!\\d))?";
/** A pattern that is only built when a text needs it: most of them want a digit. */
const re = (s) => { let r; return { [Symbol.matchAll]: (t) => (r ??= new RegExp(s, 'gu'))[Symbol.matchAll](t) }; };
const DAY_MONTH = re(`${B}${DAYS}[\\s-]*(?:of\\s+|de\\s+|di\\s+|del\\s+|d'\\s*)?${M}${E}${YEAR}`);
// "pro 10", "set 5" and "out 3" are words too, so a short name in front of a day has to be an English one.
const ENGLISH = new Set('jan feb mar apr may jun jul aug sep sept oct nov dec'.split(' ')), MONTH_DAY = re(`${B}${M}\\s+(?:the\\s+)?${DAYS}${E}(?!\\s*(?:[:.]\\d|uhr|%|[ap]\\.?m${E}))${YEAR}`);
const ISO = re('(?<![\\d./-])(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?!\\d)'), TIGHT = re('(?<!\\d)20\\d\\d(0[1-9]|1[0-2])(0[1-9]|[12]\\d|3[01])(?=t\\d{4}|(?![\\d\\p{L}]))');
const NUMERIC = re(`(?<![\\d./])(?:(${D})\\.?\\s?-\\s?)?(\\d{1,2})(?:([/-])(\\d{1,2})\\3|\\.\\s?(\\d{1,2})\\.\\s?)(?:\\d{4}|\\d\\d)(?![\\d/])`);
const SHORT = re(`(?<![\\d.,/])(?:(${D})\\.?\\s?-\\s?)?(${D})\\.\\s?(0?[1-9]|1[0-2])\\.(?!\\d)`);
const SLASH = re(`(?:${B}(?:on|from|until|till|to|by|between|and|am|vom|ab|bis|zum|le|du|au|des|el|del|al|dal|il|em|de|a|ate|op|van|tot|im|em|dia)\\s+|(?<=\\d)\\s?-\\s?|\\()(\\d{1,2})/(\\d{1,2})(?![\\d/])`);
const ASIA = re('(\\d{1,2})月(\\d{1,2})日?(?:\\s*(?:から|至|到|-|~|〜)\\s*(\\d{1,2})日)?');
const ZONE = /(t\d\d:?\d\d(?::?\d\d(?:\.\d{1,9})?)?)(z|[+-]\d\d:?\d\d)/g;
const CLOCK = re(`(?<![\\d:.,/])(?:([01]?\\d|2[0-4])(?::|h\\s?|\\.(?=\\d\\d\\s*(?:uhr|[ap]\\.?m)))([0-5]\\d)(?::\\d\\d)?(?![\\d:])(?:\\s*([ap])\\.?m(?![\\p{L}]))?|(1[0-2]|0?[1-9])\\s*([ap])\\.?m(?![\\p{L}])|([01]?\\d|2[0-4])\\s*(?:uhr|hrs?|h|時|heures?|horas?|uur|ore|o'clock)(?![\\p{L}\\d]))`);

const two = (m, d) => m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${+m}-${+d}` : null;
/** [{ i, end, days: [[reading, ...], ...] }]. A day has two readings if nobody can tell day and month apart. */
function dates(t) {
  if (!/\d/.test(t)) return [];
  const out = [], add = (m, days) => { days = days.map((r) => [...new Set(r.filter(Boolean))]).filter((r) => r.length); if (days.length && !out.some((x) => x.i < m.index + m[0].length && m.index < x.end)) out.push({ i: m.index, end: m.index + m[0].trimEnd().length, days }); };
  const list = (s, mon) => s.match(/\d+/g).map((d) => [two(mon, d)]);
  for (const m of t.matchAll(ISO)) add(m, [[two(m[3], m[4])]]);
  for (const m of t.matchAll(TIGHT)) add(m, [[two(m[1], m[2])]]);
  for (const m of t.matchAll(NUMERIC)) { const a = m[2], b = m[4] ?? m[5]; add(m, [...(m[1] ? [[two(b, m[1])]] : []), [two(b, a), two(a, b)]]); }
  for (const m of t.matchAll(ASIA)) add(m, [[two(m[1], m[2])], ...(m[3] ? [[two(m[1], m[3])]] : [])]);
  // "June 3, July 4" has "3, July" in it, so the order that the text began with decides.
  const first = [...t.matchAll(DAY_MONTH)].filter((m) => month(m[2])).map((m) => [m, () => add(m, list(m[1], month(m[2])))]), second = [...t.matchAll(MONTH_DAY)].filter((m) => month(m[1]) && (m[1].length > 4 || ENGLISH.has(m[1]) || [6, 7].includes(month(m[1])))).map((m) => [m, () => add(m, list(m[2], month(m[1])))]);
  for (const [, go] of [...first, ...second].sort(([a], [b]) => a.index - b.index)) go();
  for (const m of t.matchAll(SHORT)) add(m, [...(m[1] ? [[two(m[3], m[1])]] : []), [two(m[3], m[2])]]);
  for (const m of t.matchAll(SLASH)) { m.index += m[0].search(/\d/); m[0] = `${m[1]}/${m[2]}`; add(m, [[two(m[2], m[1]), two(m[1], m[2])]]); }
  return out.sort((a, b) => a.i - b.i);
}
function times(t) {
  return !/\d/.test(t) ? [] : [...t.matchAll(CLOCK)].map((m) => {
    const h = +(m[1] ?? m[4] ?? m[6]), min = m[2] ?? '00', half = m[3] ?? m[5], hours = half ? [h % 12 + (half === 'p' ? 12 : 0)] : h < 12 && m[1]?.length === 1 ? [h, h + 12] : [h % 24];
    return { i: m.index, end: m.index + m[0].length, at: hours.map((x) => `${x}:${min}`), odd: !/^(?:00|30)$/.test(min) };
  });
}
/** Gives each date the times that stand with it: "3 June at 10:00–11:00", "10:00 on 3 June". */
function joined(t) {
  const days = dates(t), clock = times(t), near = (a, b) => b - a < 15 && /^[^\p{N}.;!?]*$/u.test(t.slice(a, b));
  for (const d of days) {
    d.at = [];
    let end = d.end;
    for (const c of clock) if (c.i >= end && !c.of && near(end, c.i)) { c.of = d; d.at.push(c.at); end = c.end; }
    if (!d.at.length) { const c = clock.findLast((x) => x.end <= d.i && !x.of && near(x.end, d.i)); if (c) { c.of = d; d.at.push(c.at); } }
  }
  return { days, clock };
}

// ---------------------------------------------------------------- amounts, phone numbers, addresses, codes

const CUR = "(?:[$€£₹¥]|(?:usd|eur|gbp|chf|inr|jpy|cad|aud|nzd|sek|nok|dkk|pln|czk|brl|mxn|zar|sgd|aed|rs\\.?|r\\$|kr\\.?|zl|euros?|dollars?|dollari|dolares|pounds?|pfund|rupees?|francs?|franken|yen|reais)(?![\\p{L}]))";
const NUM = "(\\d{1,3}(?:[ '.,]\\d{2,3}){1,5}(?:[.,]\\d{1,2})?|\\d{1,12}(?:[.,]\\d{1,2})?)(?![\\d])(?:\\s?(k|mio|m|million(?:en|es)?|lakhs?|crores?|thousand|tausend|mille|mil|thsd)(?![\\p{L}\\d]))?";
const AMOUNT = re(`(?<![\\p{L}\\d.,])(?:${CUR}\\s{0,2}${NUM}|${NUM}\\s{0,2}(?:${CUR}|円|元|रुपये|रुपय))`);
const BARE = re('(?<![\\p{L}\\d.,])(\\d{1,4}(?:[.,]\\d{1,2})?)\\s?(k|thousand|million|lakhs?|crores?)(?![\\p{L}\\d])'); // "85k", with no currency
const TIMES = { k: 1e3, t: 1e3, l: 1e5, c: 1e7 };
/** "1.200" may be a thousand or one, so it has both values. */
function values(s, unit) {
  const by = !unit ? 1 : /^(?:mil|mille)$/.test(unit) ? 1e3 : /^m/.test(unit) ? 1e6 : TIMES[unit[0]], parts = s.split(/[ '.,]/), last = parts.at(-1), cents = parts.length > 1 && last.length < 3, whole = (cents ? parts.slice(0, -1) : parts).join('');
  return [...new Set([Number(cents ? `${whole}.${last}` : whole), ...(parts.length === 2 && !cents && /[.,]/.test(s) ? [Number(parts.join('.'))] : [])].map((n) => Math.round(n * by * 100) / 100))].filter((n) => n > 0);
}
const PHONE = /(?<![\p{L}\p{N}.,/-])(?<!\d:)(?:\+|00)?\(?\d(?:[\d()/.-]|\s(?=[\d(])){6,22}\d(?![\d\p{L}]|[.,:]\d)/gu, MAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){1,8}/gu;
const end8 = (s) => s.replace(/\D/g, '').slice(-8);
const IBAN = /(?<![\p{L}\p{N}])[a-z]{2}\d{2}(?:[ -]?[a-z\d]{4}){2,7}(?:[ -]?[a-z\d]{1,3})?(?![\p{L}\p{N}])/gu;
const NAME = "[\\p{L}][\\p{L}.'-]{1,30}";
const ROADS = [
  [re(`${B}(\\d{1,5}[a-z]?),?\\s+((?:${NAME}\\s+|\\d{1,3}(?:st|nd|rd|th)\\s+){1,3})(?:street|str|st|road|rd|avenue|ave|lane|ln|drive|dr|close|court|ct|square|sq|way|terrace|boulevard|blvd|crescent|gardens?|row|hill|place|nagar|marg|park)${E}`), 1, 2, true],
  [re(`${B}(\\d{1,5})(?:\\s?(?:bis|ter))?,?\\s+(?:rue|avenue|av\\.?|boulevard|bd\\.?|place|allee|chemin|quai|impasse|cours)\\s+((?:${NAME}\\s+){0,4}${NAME})`), 1, 2],
  [re(`${B}([\\p{L}-]{3,30}?)[\\s-]?(?:strasse|straße|str\\.|weg|platz|allee|gasse|ring|damm|ufer|straat|laan|plein|gracht|kade|vej|gatan|gata)\\s+(\\d{1,4}[a-z]?)${E}`), 2, 1],
  [re(`${B}(?:calle|c/|via|viale|piazza|rua|avenida|av\\.|plaza|paseo|corso|praca|largo|ulica|ul\\.)\\s+((?:${NAME}\\s+){0,4}${NAME}),?\\s+(?:n[.o]{0,3}\\s*)?(\\d{1,5})${E}`), 2, 1],
];
/** A reference in letters only, such as the six of an airline, counts where the text says what it is. */
const REF = /\b(?:ref(?:erence|erenz)?|booking|reservation|confirmation|record locator|pnr|buchung\p{L}*|reserv\p{L}+|locali[sz]ador|code|codice|codigo)\b[^\n\p{Lu}]{0,16}(?:\p{Lu}\p{Ll}+\W{1,3})?\b([A-Z]{5,8})\b/giu;

/**
 * Every detail in one reading of a text. `look` has a group for each part of it (each day of a range), a group has its readings, and a reading its keys.
 * `emit`: what somebody knows after reading it. d: a day. b: a day without a time. dt: a day and a time. `twin`: who knows d knows b.
 */
function details(text, { today, show } = {}) {
  const { t, from } = plain(text), out = [], shown = (i, end) => text.slice(from(i), from(end)).trim(), zoned = t.replace(ZONE, (m, a, z) => a + ' '.repeat(z.length));
  let rest = zoned, shows = 0, gaps = [];
  // What one pattern found is taken out before the next one looks, all at once: a copy of the text for each date in a long log takes minutes.
  const left = () => { let s = '', at = 0; for (const [i, end] of gaps.sort((a, b) => a[0] - b[0])) if (end > at) { s += rest.slice(at, Math.max(at, i)) + ' '.repeat(end - Math.max(at, i)); at = end; } gaps = []; return rest = s + rest.slice(at); };
  const blank = (i, end) => { gaps.push([i, end]); }, put = (kind, i, end, look, emit = look.flat(2)) => { out.push({ kind, i, shown: shown(i, end), look, emit }); blank(i, end); };
  const { days, clock } = joined(zoned);
  for (const d of days) {
    const at = d.at.flat();
    if (!(today && !at.length && d.days.every((r) => r.length === 1 && r[0] === today))) put('date', d.i, d.end, d.days.map((r) => r.map((x) => at.length ? [`b:${x}`, ...at.map((c) => `dt:${x} ${c}`)] : [`d:${x}`])), d.days.flat().flatMap((x) => [`d:${x}`, ...(at.length ? at.map((c) => `dt:${x} ${c}`) : [`b:${x}`])]));
    else blank(d.i, d.end);
  }
  // The same moment on the clock of this computer: a server may write it in UTC.
  for (const m of t.matchAll(/\d{4}-\d\d-\d\dt\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:z|[+-]\d\d:\d\d)/g)) { const x = new Date(m[0].toUpperCase()); if (!Number.isNaN(+x)) { const day = `${x.getMonth() + 1}-${x.getDate()}`, c = `${x.getHours()}:${String(x.getMinutes()).padStart(2, '0')}`; out.push({ kind: 'date', i: m.index, shown: '', look: [], emit: [`d:${day}`, `dt:${day} ${c}`, `t:${c}`] }); } }
  for (const c of clock) put('time', c.i, c.end, c.odd && !c.of ? [c.at.map((x) => [`t:${x}`])] : [], c.at.map((x) => `t:${x}`));
  if (rest.includes('@')) for (const m of left().matchAll(MAIL)) put('email', m.index, m.index + m[0].length, [[[`e:${m[0]}`]]]);
  const number = /\d/.test(left()); // most patterns below need one, and compiling them takes longer than this look
  if (number) for (const m of rest.matchAll(AMOUNT)) { const v = values(m[1] ?? m[3], m[2] ?? m[4]); if (v.length) put('amount', m.index, m.index + m[0].length, [v.map((n) => [`m:${n}`])]); }
  if (number) for (const m of rest.matchAll(BARE)) put('amount', m.index, m.index + m[0].length, [values(m[1], m[2]).map((n) => [`m:${n}`])]);
  if (number) for (const m of left().matchAll(IBAN)) if ((m[0].match(/\d/g) ?? []).length > 9) put('account', m.index, m.index + m[0].length, [[[`i:${m[0].replace(/[ -]/g, '')}`]]]);
  if (number) for (const [r, no, name, capitals] of ROADS) for (const m of left().matchAll(r)) {
    const word = m[name].split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2).sort((a, b) => b.length - a.length)[0];
    // "2 weeks by the way" ends like a street, so its name has to begin with a capital.
    if (word && !(capitals && !/^\d+\S*\s+(?:\d|\p{Lu})/u.test(shown(m.index, m.index + m[0].length).replace(',', ' ')))) put('address', m.index, m.index + m[0].length, [[[`a:${m[no]} ${word}`]]]);
  }
  if (number) for (const m of left().matchAll(PHONE)) {
    const n = m[0].replace(/\D/g, '').length;
    if (n < 8 || n > 15) continue;
    const phone = /^(?:\+|0|\()/.test(m[0]) || /\d\D+\d+\D+\d/.test(m[0]);
    if (phone) put('phone', m.index, m.index + m[0].length, [[[`p:${end8(m[0])}`]]]); else out.push({ kind: 'phone', i: m.index, shown: '', look: [], emit: [`p:${end8(m[0])}`] });
  }
  if (number || /pass|pin|otp|code|token|secret|key/.test(rest)) for (const c of codes(left())) {
    const at = show && c.length < 65 && shows++ < 100 ? new RegExp([...plain(c).t].join('[^\\p{L}\\p{N}]{0,3}'), 'u').exec(rest) : null, i = at?.index ?? 0;
    out.push({ kind: 'code', i, shown: at ? shown(i, i + at[0].length) : c, look: [[[`c:${plain(c).t}`]]], emit: [`c:${plain(c).t}`] });
  }
  if (/[A-Z]{5}/.test(text)) for (const m of text.matchAll(REF)) if (/^[A-Z]+$/.test(m[1])) out.push({ kind: 'code', i: 0, shown: '', look: [], emit: [`c:${m[1].toLowerCase()}`] });
  // Four digits, or capitals, are a code only if the source calls them one.
  for (const m of text.matchAll(/(?<![\p{L}\p{N}.,:-])(?:\d{4}|[A-Z]{5,8})(?![\p{L}\p{N}:-]|[.,]\d)/gu)) if (!out.some((d) => d.look.length && d.shown.includes(m[0]))) out.push({ kind: 'code', i: 0, shown: m[0], look: [[[`c:${m[0].toLowerCase()}`]]], emit: [] });
  return { t, from, out };
}

// ---------------------------------------------------------------- titles and passages

const SMALL = new Set(`the and for with you your our are was from that this have has not but all can will its his her their about into der die das und mit von fur ein eine ist den dem auf les des une pour avec est dans sur los las una con para por del per che non gli uma com nao het een van voor met
meeting call sync weekly daily monthly review update status project plan report notes document draft final copy new agenda team file doc docx pdf xlsx pptx txt csv jan feb mar apr may jun jul aug sep oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun`.split(/\s+/));
/** Two distinctive words that stand next to each other, with nothing but small words in between. */
// shortcut: a title of one word, and a place such as "Lisbon", is not found. Add them once somebody has counted how often that would ask for nothing.
function pairs(t) {
  const out = [];
  let last;
  for (const m of t.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (m[0].length < 3 || SMALL.has(m[0]) || month(m[0]) || /\d/.test(m[0])) continue;
    if (last && m.index - last.end < 24 && !/[.!?;\n]/.test(t.slice(last.end, m.index))) out.push({ key: `n:${last.w} ${m[0]}`, i: last.i, end: m.index + m[0].length, words: [last.w, m[0]] });
    last = { w: m[0], i: m.index, end: m.index + m[0].length };
  }
  return out;
}
const STOCK = new Set(STOCK_TEXT.flatMap((s) => [...trigrams(s)]));
// shortcut: words are split at spaces, so copied Chinese, Japanese and Thai is not compared. Split by letters when somebody needs it.
/** Each word with the two that follow it. The same keys as `trigrams`, and where they stand. */
function triples(t) {
  const w = [...t.matchAll(/[\p{L}\p{N}]+/gu)];
  return w.slice(2).map((c, n) => ({ key: `w:${w[n][0]} ${w[n + 1][0]} ${c[0]}`, i: w[n].index, end: c.index + c[0].length, stock: STOCK.has(`${w[n][0]} ${w[n + 1][0]} ${c[0]}`), long: w[n][0].length > 3 && !SMALL.has(w[n][0]), last: c[0].length > 3 && !SMALL.has(c[0]) }));
}

/** What a message says. Null if it cannot be read: too long, or too many encoded parts. */
export function outgoing(text, { today } = {}) {
  const all = text.length > MAX ? null : readings(text);
  if (!all) return null;
  const found = [], words = [], have = new Set();
  for (const v of new Set(all)) {
    const { t, from, out } = details(v, { today, show: true }), cut = (x) => v.slice(from(x.i), from(x.end)), span = (x) => ({ i: x.i, end: x.end, v, to: (y) => cut({ i: x.i, end: y.end }) });
    for (const d of [...out.filter((x) => x.look.length), ...pairs(t).map((p) => ({ kind: 'title', shown: cut(p), look: [[[p.key]]], emit: [p.key], names: p.words, ...span(p) }))]) {
      const id = JSON.stringify(d.look);
      if (have.has(id)) continue;
      have.add(id); found.push(d);
    }
    words.push(...triples(t).map((x) => ({ key: x.key, stock: x.stock, long: x.long, last: x.last, ...span(x) })), null); // null: the next reading starts
  }
  return { details: found, words };
}
/** What the user typed: here every word and number may be the code, the amount or the street that they mean. */
export function typedBy(text) {
  const all = indexed(text), more = indexed(text.replace(/(?<![\p{L}\p{N}])\p{Ll}/gu, (c) => c.toUpperCase()).replace(/(?<![\d.])(\d{1,2})\.(\d\d)(?![\d.])/g, '$1:$2').replace(/(?<![A-Z\d])[A-Z]{2}\d{2}[A-Z\d]{11,30}(?![A-Z\d])/gi, (v) => v.match(/.{1,4}/g).join(' '))), parts = text.slice(0, MAX).match(/[^\s"']+/g) ?? [];
  const codes = parts.map((w) => plain(w).t.replace(/[^\p{L}\p{N}]/gu, '')).filter((w) => w.length > 3).map((w) => `c:${w}`), sums = parts.map((w) => w.replace(/[.,;:!?)]+$/, '')).filter((w) => /^\d[\d.,]*$/.test(w)).flatMap((w) => values(w)).map((n) => `m:${n}`);
  return { ...all, w: [...new Set([...all.w, ...more.w])], x: [...new Set([...all.x, ...more.x, ...codes, ...sums])] };
}
/** What somebody knows who has read this text. */
export function indexed(text, { whole = true } = {}) {
  const x = new Set(), w = new Set(), k = new Set();
  // A long text is read in pieces, each with the end of the one before it, so that a detail on the edge is not cut in two.
  for (let at = 0; at === 0 || at < text.length; at += MAX * 4 - 500) for (const v of new Set(readings(text.slice(at, at + MAX * 4)) ?? [text.slice(at, at + MAX * 4)])) {
    const { t, out } = details(v);
    for (const d of out) for (const e of d.emit) x.add(e);
    for (const c of codes(v)) x.add(`c:${plain(c).t}`);
    for (const r of triples(t)) if (!r.stock) w.add(r.key);
    if (whole) for (const p of pairs(t)) k.add(p.key);
  }
  return { x: [...x], w: [...w], k: [...k] };
}

// ---------------------------------------------------------------- what a tool answered

const words = (s) => String(s).replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z\d]+/).filter(Boolean);
const SOURCES = [['calendar', /^(?:calendars?|events?|agenda|ical|caldav)$/], ['mail', /^(?:e?mails?|gmail|outlook|messages?|threads?|inbox|drafts?|imap)$/], ['file', /^(?:files?|drive|docs?|documents?|sheets?|folders?|pages?|notes?|notion|dropbox|onedrive|sharepoint|attachments?|filesystem)$/]];
/** 'calendar', 'mail', 'file', 'other', or null for a search of the public web. By the name of the tool, and only then by that of the server. */
export function sourceOf(tool) {
  const [server, name] = [/^mcp__(.+?)__/.exec(tool)?.[1] ?? '', tool.replace(/^mcp__.+?__/, '')].map(words), kind = (l) => SOURCES.find(([, r]) => l.some((w) => r.test(w)))?.[0];
  const own = kind(name);
  if (!own && (name.some((w) => /^(?:web|internet|url|urls|website|webpage|scrape|crawl|wikipedia)$/.test(w)) && name.some((w) => /^(?:search|fetch|scrape|crawl|read|extract|browse|open|visit|webpage|wikipedia|content)$/.test(w)) || name.join(' ') === 'fetch' && server.join(' ') === 'fetch')) return null;
  return own ?? kind(server) ?? 'other';
}
const DULL = /^(?:etag|kind|iconlink|htmllink|selflink|icaluid|historyid|internaldate|timestamp|sizeestimate|mimetype|colorid|sequence|labelids|timezone|(?:next|page|sync).*token|.*(?:created|updated|modified|viewed|synced)(?:at|on|time|date)?)$/;
const TITLE = /^(?:summary|title|name|filename|documentname|eventname|location)$/, MONEY = /(?:amount|total|price|salary|balance|budget|cost|fee|revenue|rent|income|debt|wage|payment|value)$/, BODY = /^(?:.*body|text|content|contents|html|markdown|snippet)$/;
const NAMED = /^[a-z_$][\w$.-]*$/i; // the name of a field. Anything else, such as "2027-06-03", says something itself
/** Who an email in plain text is from and to, by the lines at its top. With a second "From:" nobody can tell whose text is whose. */
function headed(s) {
  const top = s.slice(0, 4000).split(/\n\s*\n/).slice(0, 2).find((p) => /^from:/im.test(p));
  return top && s.match(/^\W*from:/gim).length === 1 ? mails([...top.matchAll(/^(?:from|to|cc|reply-to):[ \t]*(.+)$/gim)].map((m) => m[1].trim())) : [];
}
/**
 * One entry for each message, event or file: { people, ids, draft, body, text, labelled, titles, numbers }.
 * `people` have it already: they wrote it, got it or are invited. This comes from the fields of the server, never from a text.
 */
export function readAs(answer, tool) {
  const kind = sourceOf(tool), out = [], drafts = words(tool.replace(/^mcp__.+?__/, '')).some((w) => /^drafts?$/.test(w));
  let size = 0;
  const entry = (people = [], ids = [], draft = drafts) => { const e = { people, ids, draft, body: false, text: [], labelled: [], titles: [], numbers: [] }; out.push(e); return e; };
  const top = entry();
  const leaf = (v, k, e, path) => {
    const s = String(v), n = flat(k);
    if (!s.trim() || DULL.test(n) || kind === 'mail' && /^(?:date|sent|received|sentdate|receiveddate|time)$/.test(n) || (size += s.length) > MAX * 8) return; // shortcut: an answer is read up to 400,000 letters. Raise it when a server sends more and the agent gets to see it
    e.text.push(s); e.labelled.push(k ? `${k}: ${s}` : s);
    if (!k && kind === 'calendar') e.titles.push(...s.split('\n').filter((l) => l.length < 300)); // a server that answers in plain text
    if (BODY.test(n) && n !== 'snippet') e.body = true;
    if (['calendar', 'file'].includes(kind) && TITLE.test(n) && s.length < 300) e.titles.push(s.replace(/\.\w{2,5}$/, ''));
    if (typeof v === 'number' && MONEY.test(n)) e.numbers.push(v);
    if (/(?:code|reference|pin|password|passcode|secret|key)$/.test(n) && /^\S{4,64}$/.test(s)) e.labelled.push(`code: ${s}`);
    // The last day of an event that takes whole days is the one before its "end".
    if (n === 'date' && /(?:^|\.)end\.date$/.test(path) && /^\d{4}-\d\d-\d\d$/.test(s)) { const d = new Date(`${s}T12:00:00Z`); if (!Number.isNaN(+d)) e.labelled.push(new Date(d - 864e5).toISOString().slice(0, 10)); }
  };
  const todo = [[answer, '', top, '', 0]]; // no recursion: an answer can be nested as deep as its author likes
  for (let at = 0; at < todo.length && at < 200_000; at++) {
    const [v, k, e, path, depth] = todo[at];
    if (Array.isArray(v)) { for (const x of v) todo.push([x, k, e, path, depth + 1]); continue; }
    if (!isObj(v)) { if (['string', 'number'].includes(typeof v)) leaf(v, k, !k && kind === 'mail' && typeof v === 'string' ? entry(headed(v), [], drafts) : e, path); continue; }
    const by = Object.fromEntries(Object.entries(v).map(([n, x]) => [flat(n), x]));
    const people = depth > 50 ? [] : kind === 'mail' ? mails([by.replyto ?? [], by.sender ?? by.from ?? [], by.torecipients ?? by.to ?? [], by.ccrecipients ?? by.cc ?? [], by.bccrecipients ?? by.bcc ?? []]) : kind === 'calendar' ? mails([by.attendees ?? [], by.organizer ?? []]) : [];
    const ids = [by.id, by.draftid, by.messageid].filter((x) => typeof x === 'string' && x), draft = drafts || [by.labelids].flat().includes('DRAFT'), fresh = people.length || (draft || ['calendar', 'file'].includes(kind)) && ids.length;
    // Nobody has got a draft, whoever it names.
    const mine = fresh ? entry(draft ? [] : people, [...new Set([...ids, ...(draft ? e.ids : [])])], draft) : e;
    for (const [n, x] of Object.entries(v)) { if (!NAMED.test(n)) leaf(n, '', mine, path); todo.push([x, n, mine, path ? `${path}.${n}` : n, depth + 1]); }
  }
  return out.filter((e) => e.text.length);
}
/** The keys of one entry of `readAs`. `n` are its titles, which are private. `k` is for the people who have it. */
export function keysOf(e) {
  const a = indexed(e.labelled.join('\n'), { whole: e.people.length > 0 }), b = indexed(e.text.join('\n'), { whole: false });
  return { x: [...new Set([...a.x, ...b.x, ...e.numbers.filter((n) => n > 0).map((n) => `m:${Math.round(n * 100) / 100}`)])], w: b.w, k: a.k, n: [...new Set(e.titles.flatMap((s) => pairs(plain(s).t).map((p) => p.key)))] };
}

// ---------------------------------------------------------------- what a call would say

const NO_TEXT = /^(?:to|cc|bcc|from|sender|replyto|.*recipients?|.*attendees?|.*guests?|.*participants?|.*emails?(?:address(?:es)?)?|.*ids?|.*url|mimetype|.*type|format|role|colou?r.*|visibility|currency|.*phone(?:number)?s?|channel|calendar|query|labels?|importance|priority|language|locale)$/;
const WHEN = /^(?:(?:start|end|due|send|schedule|scheduled)?(?:date|time|datetime|timezone|day|at|on|for)*|start|end|due)$/;
/** The fields with text in them, by name: { body: '…' }. An address, an id, a link or a time of sending is no text, if that is really what stands in such a field. */
export function contents(input) {
  const out = {}, put = (k, s) => { out[k] = out[k] === undefined ? s : `${out[k]}\n${s}`; }, walk = (v, k, file, depth, person) => {
    if (depth > 12) throw new Error('this call is nested too deeply to read');
    if (Array.isArray(v)) return v.forEach((x) => walk(x, k, file, depth + 1, person));
    if (isObj(v)) return Object.entries(v).forEach(([n, x]) => { if (!NAMED.test(n)) put('names', n); walk(x, n, file || /attachments?$/.test(flat(n)), depth + 1, person || k && NO_TEXT.test(flat(k))); });
    if (!['string', 'number'].includes(typeof v) || file && !/name$/.test(flat(k))) return; // an attachment is not read, but its name is
    const s = String(v).trim(), n = flat(k);
    if (/^[[{]/.test(s)) { let x; try { x = JSON.parse(s); } catch { /* text */ } if (x && typeof x === 'object') return walk(x, k, file, depth + 1, person); }
    if (WHEN.test(n) && s.length < 40 || NO_TEXT.test(n) && (!/\s|[?#]./.test(s) || addresses(s) || place(s)) || person && /^(?:display|full)?name$/.test(n)) return;
    put(n, s);
  };
  walk(input, '', false, 0);
  return out;
}

// ---------------------------------------------------------------- what is new, and for whom

/**
 * `say`: { details, words, twin } of a message, every key already hashed. `sources`: [{ s, x, w, n }]. `people`: [{ x, w, k }]. All sets.
 * Returns [{ kind, shown, source, who, keys }]: details that stand in a source and that `who` (places in `people`) have not been told.
 */
export function fresh(say, sources, people) {
  const out = [], told = (p, k) => p.x.has(k) || p.k.has(k) || p.x.has(say.twin?.get(k));
  for (const d of say.details) {
    const has = (s, k) => (d.kind === 'title' ? s.n : s.x).has(k), hits = d.look.map((g) => g.map((r) => r.filter((k) => sources.some((s) => has(s, k))))), from = sources.find((s) => hits.flat(2).some((k) => has(s, k)));
    if (!from) continue;
    const who = people.flatMap((p, i) => hits.some((g) => g.some((r) => r.length) && !g.some((r) => r.length && r.every((k) => told(p, k)))) ? [i] : []);
    if (!who.length) continue;
    const keys = [...new Set([...d.look.flat(2), ...d.emit])], a = out.at(-1);
    // "Brannock's Hospital" and "Hospital Ward" are one title, "Brannock's Hospital Ward".
    if (d.kind === 'title' && d.to && a?.to && a.v === d.v && d.i < a.end && a.source === from.s && String(a.who) === String(who)) Object.assign(a, { shown: a.to(d), end: d.end, keys: [...a.keys, ...keys] });
    else out.push({ kind: d.kind, shown: d.shown, source: from.s, who, keys, ...(d.to && { i: d.i, end: d.end, v: d.v, to: d.to }) });
  }
  // A passage: six words in a row from one source, with three that say something.
  const runs = [];
  for (const s of sources) people.forEach((p, i) => {
    let run = [];
    const close = () => { if (run.length >= 4 && run.filter((j) => say.words[j].long).length + say.words[run.at(-1)].last >= 3) runs.push({ a: run[0], b: run.at(-1), s: s.s, i }); run = []; };
    say.words.forEach((t, j) => { if (t && !t.stock && s.w.has(t.key) && !p.w.has(t.key)) run.push(j); else close(); });
    close();
  });
  runs.sort((a, b) => a.a - b.a);
  const merged = [];
  for (const r of runs) { const m = merged.at(-1); if (m && r.a <= m.b) { m.b = Math.max(m.b, r.b); m.who.add(r.i); } else merged.push({ a: r.a, b: r.b, source: r.s, who: new Set([r.i]) }); }
  for (const m of merged) { const l = say.words.slice(m.a, m.b + 1); out.push({ kind: 'text', shown: l[0].to ? l[0].to(l.at(-1)) : null, source: m.source, who: [...m.who].sort(), keys: l.map((x) => x.key) }); }
  return out.map(({ kind, shown, source, who, keys }) => ({ kind, shown, source, who, keys }));
}
