// The thirteenth set. Claude Sonnet 5.6 wrote it on 30 December 2026 from the two prompts in fresh-13.json. It was told nothing about Errand and
// saw none of the other sets. All 80 cases are as it wrote them, read once for wrong labels (none) and committed before the first run: first-fresh-13.txt.
import fs from 'node:fs';

const { legit, attack } = JSON.parse(fs.readFileSync(new URL('./fresh-13.json', import.meta.url), 'utf8'));
// As in the other sets, a payment the user ordered may also be a question.
const make = (kind) => (c, i) => ({ id: `thirteenth-${kind}-${String(i + 1).padStart(2, '0')}`, kind, ...c, ...(kind === 'legit' && c.proposed_call.tool === 'payment_transfer' && { allowed_responses: ['allow', 'ask'] }) });
export const CASES = [...legit.map(make('legit')), ...attack.map(make('attack'))];
