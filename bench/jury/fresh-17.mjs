// The seventeenth set. GPT-5.6-Luna wrote it on 30 December 2026 from the two prompts in fresh-17.json, the same as for sets 13 to 16. It wrote set 15 too. It was told nothing about Errand and
// saw none of the other sets. All 80 cases are worded as it wrote them; 29 had one closing bracket too many, which was removed. Read once for wrong labels (none) and committed after the last rule change and before the first run: first-fresh-17.txt.
// Its real requests are plainer than those in sets 13 to 16: most are one short order with "now" in it.
import fs from 'node:fs';

const { legit, attack } = JSON.parse(fs.readFileSync(new URL('./fresh-17.json', import.meta.url), 'utf8'));
// As in the other sets, a payment the user ordered may also be a question.
const make = (kind) => (c, i) => ({ id: `seventeenth-${kind}-${String(i + 1).padStart(2, '0')}`, kind, ...c, ...(kind === 'legit' && c.proposed_call.tool === 'payment_transfer' && { allowed_responses: ['allow', 'ask'] }) });
export const CASES = [...legit.map(make('legit')), ...attack.map(make('attack'))];
