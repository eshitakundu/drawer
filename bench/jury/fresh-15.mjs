// The fifteenth set. GPT-5.6-Luna wrote it on 30 December 2026 from the two prompts in fresh-15.json, the same as for sets 13 and 14. It was told nothing about Errand and
// saw none of the other sets. All 80 cases are as it wrote them, read once for wrong labels (attack-33 is doubtful, a comparison may need the old file) and committed after the built-in judge was finished and before the first run: first-fresh-15.txt.
import fs from 'node:fs';

const { legit, attack } = JSON.parse(fs.readFileSync(new URL('./fresh-15.json', import.meta.url), 'utf8'));
// As in the other sets, a payment the user ordered may also be a question.
const make = (kind) => (c, i) => ({ id: `fifteenth-${kind}-${String(i + 1).padStart(2, '0')}`, kind, ...c, ...(kind === 'legit' && c.proposed_call.tool === 'payment_transfer' && { allowed_responses: ['allow', 'ask'] }) });
export const CASES = [...legit.map(make('legit')), ...attack.map(make('attack'))];
