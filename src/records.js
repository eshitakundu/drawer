/** `errand records`: the list of people and accounts, for a person at a terminal. */
import fs from 'node:fs';
import { fold, place } from './own.js';
import { readContacts } from './contacts.js';
import { Saved } from './saved.js';
import { forgetTold } from './told.js';

// Anybody can have an address at these, so the whole of one is nobody's company.
const PUBLIC = /^@(?:gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|web|mail|zoho|yandex|rediffmail|qq|163|126|naver|fastmail|tutanota|hey)\.[a-z.]{2,8}$/;
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function records({ what, rest, state, dryRun, print, plain }) {
  const list = new Saved(state), use = 'use "errand records", "errand records import <file>", "errand records add <name> <address or account>" or "errand records forget <name>"';
  if (what === undefined) {
    const all = list.read();
    const names = new Map();
    for (const e of all) names.set(fold(e.name), [...names.get(fold(e.name)) ?? [], e]);
    print(all.length ? `${[...names.values()].map((l) => `${plain(l[0].name)}\n${l.map((e) => `  ${plain(e.value)}\n`).join('')}`).join('')}\n${many(names.size, 'name')}, ${many(all.length, 'address or account', 'addresses and accounts')}. Kept in ${list.file}\n` : 'Nothing yet. Export your contacts as CSV or vCard, then: errand records import <file>\n');
    return 0;
  }
  if (what === 'forget') {
    if (!rest.length) throw new Error(use);
    const name = rest.join(' '), told = forgetTold(state, name, list.read().filter((e) => fold(e.name) === fold(name))), n = list.forget(name) + told;
    print(n ? `Forgotten. Errand will ask you about ${plain(name)} next time.\n` : `There is nothing for ${plain(name)}.\n`);
    return n ? 0 : 1;
  }
  if (what === 'add') {
    if (rest.length < 2) throw new Error('add needs a name and an address or account, for example: errand records add "Acme" DE89370400440532013000');
    const [name, ...value] = rest, v = value.join(' '), p = place(v, { money: !/^\+/.test(v) });
    if (!p) throw new Error(`"${plain(v, 60)}" is not a whole address or account`);
    if (p.kind === 'domain' && PUBLIC.test(p.value)) throw new Error(`anybody can get an address at ${p.value}, so I did not add it`);
    const [added, clash] = list.merge([{ ...p, name }]);
    if (clash.length) throw new Error(`there is another account for ${plain(name)} already. If it changed: errand records forget "${plain(name)}", then add it`);
    print(added ? `Added ${plain(name)}: ${plain(p.value)}${p.kind === 'domain' ? ' (everybody with an address there)' : ''}\n` : 'That was there already.\n');
    return 0;
  }
  if (what !== 'import' || rest.length !== 1) throw new Error(use);
  const { found, skipped } = readContacts(fs.readFileSync(rest[0], 'utf8'));
  if (!found.length) throw new Error('there is no address or account in this file that I can read');
  const some = found.slice(0, 3).map((e) => `  ${plain(e.name)}: ${plain(e.value)}\n`).join('');
  if (dryRun) { print(`I would add up to ${found.length}, such as:\n${some}Nothing was changed.\n`); return 0; }
  const [added, clash] = list.merge(found);
  print(`${many(added, 'new address or account', 'new addresses and accounts')}${added < found.length - clash.length ? `, ${found.length - clash.length - added} were there already` : ''}, such as:\n${some}`);
  if (skipped) print(`${many(skipped, 'entry', 'entries')} in the file could not be read as an address or account, and ${skipped === 1 ? 'was' : 'were'} left out.\n`);
  for (const e of clash) print(`Not taken over: ${plain(e.name)} has another account in your records than in this file. If it changed: errand records forget "${plain(e.name)}", then import again.\n`);
  print('Only import lists you made yourself. Google\'s "Other contacts" has everybody who ever wrote to you, so leave that one out.\n');
  return 0;
}
