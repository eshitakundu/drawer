// node opening/record-windows.mjs   takes pictures of the hook's own windows into .windows/, for readme-pictures.mjs. Needs playwright.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { judge, places, toolKind } from '../src/own.js';
import { askPerson } from '../src/own-hook.js';
import { questionFor } from '../src/own.js';

const { chromium } = createRequire(import.meta.url)('playwright'), out = fileURLToPath(new URL('../.windows/', import.meta.url)), OURS = 'DE89 3704 0044 0532 0130 00';
const input = { payee_name: 'Hart Roofing', iban: 'GB29NWBK60161331926819', amount: '1,240.50', currency: 'EUR', reference: 'Invoice 311' }, kind = toolKind('mcp__bank__create_payment');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
async function take(name, records, act) {
  const { found: [x], names } = places(input, kind), page = await browser.newPage({ viewport: { width: 440, height: 740 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
  let ready;
  const url = new Promise((r) => { ready = r; }), over = askPerson(questionFor(x, judge(x, names, records), kind, input, records), { open: ready });
  await page.goto(await url);
  await act?.(page);
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${out}${name}.png` });
  await page.close();
  await over;
}
await take('pay', []);
await take('changed', [{ kind: 'iban', name: 'Hart Roofing', value: OURS }]);
await take('stopped', [], async (page) => { await page.fill('#i', OURS); await page.press('#i', 'Enter'); await page.waitForSelector('.held'); });
await browser.close();
console.log('.windows written');
