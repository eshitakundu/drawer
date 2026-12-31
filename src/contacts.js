/** Contacts and payees out of a file the user exported: vCard (.vcf) or a table with a header line (.csv). */
import { addresses, place } from './own.js';

/** Quotes, line breaks inside them, and ";" or a tab in place of the comma. */
export function table(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.slice(0, text.search(/\r?\n|$/)), sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0], rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  if (quoted) throw new Error('a quote in this file is never closed, so I took nothing from it');
  rows.at(-1).push(cell);
  return rows.filter((r) => r.some((x) => x.trim()));
}

const FIRST = /^(?:first|given) ?name$/, LAST = /^(?:last|family) ?name$|^surname$/, NAME = /^(?:(?:display|full|payee|beneficiary|recipient|vendor|supplier|customer|contact|account ?holder)? ?name|payee|beneficiary|vendor|supplier)$/, FIRM = /^(?:organi[sz]ation(?: 1)?(?: -)? ?name|company(?: name)?|organi[sz]ation)$/;
const MAIL = /^e-?mail(?: ?address)?(?: \d+)?(?: - value)?$|^e-?mail \d+ address$/, PHONE = /^(?:(?:mobile|home|work|business|primary)? ?phone(?: \d+)?(?: - value)?|mobile)$/;
const ACCOUNT = /^(?:iban|account|bank account|account ?(?:number|no\.?)|beneficiary account(?: number)?|wallet(?: address)?|upi(?: id)?)$/, BANK = /^(?:sort ?code|ifsc(?: code)?|routing(?: number)?|bsb)$/;

function fromTable(text) {
  const [head, ...rows] = table(text), h = head.map((x) => x.trim().toLowerCase().replace(/_/g, ' ')), at = (re) => h.flatMap((x, i) => re.test(x) ? [i] : []);
  const [first, last, name, firm, mail, phone, account, bank] = [FIRST, LAST, NAME, FIRM, MAIL, PHONE, ACCOUNT, BANK].map(at), out = [];
  if (!mail.length && !account.length && !phone.length) throw new Error(`the first line has to name the columns, and none is an email, phone or account. It has: ${head.slice(0, 8).join(', ').slice(0, 200)}`);
  for (const r of rows) {
    const get = (l) => l.map((i) => r[i]?.trim()).filter(Boolean), full = get(name)[0] || [...get(first), ...get(last)].join(' ') || get(firm)[0];
    for (const v of get([...mail, ...phone]).flatMap((x) => x.split(' ::: '))) out.push([full, v, false]);
    for (const v of get(account)) out.push([full, /^[A-Z]{2}\d{2}/i.test(v) || !get(bank).length ? v : `${get(bank)[0]} ${v}`, true]);
  }
  return out;
}
function fromCards(text) {
  const out = [];
  for (const card of text.replace(/\r?\n[ \t]/g, '').split(/BEGIN:VCARD/i).slice(1)) {
    const lines = card.split(/\r?\n/).map((l) => /^(?:[\w-]+\.)?([A-Z-]+)((?:;[^:]*)?):(.*)$/i.exec(l)).filter(Boolean);
    const text1 = (m) => { const v = /QUOTED-PRINTABLE/i.test(m[2]) ? Buffer.from(m[3].replace(/=([\dA-F]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))), 'latin1').toString('utf8') : m[3]; return v.replace(/\\n/gi, ' ').replace(/\\(.)/g, '$1').trim(); };
    const get = (k) => lines.filter((m) => m[1].toUpperCase() === k).map(text1).filter(Boolean), name = get('FN')[0] || get('ORG')[0];
    for (const v of [...get('EMAIL'), ...get('TEL')]) out.push([name, v.replace(/^(?:tel|mailto):/i, ''), false]);
  }
  return out;
}

/** Returns { found: [{ kind, name, value }], skipped } */
export function readContacts(text) {
  const found = [];
  let skipped = 0;
  for (const [name, value, money] of /^\s*(?:\uFEFF)?BEGIN:VCARD/i.test(text) ? fromCards(text) : fromTable(text)) {
    const p = place(value, { money }), title = String(name ?? '').replace(/[\p{C}\s]+/gu, ' ').trim();
    if (!p || p.kind === 'domain') { skipped++; continue; }
    found.push({ kind: p.kind, name: (title || addresses(value)?.[0].name || p.value).slice(0, 120), value: p.value });
  }
  return { found, skipped };
}
