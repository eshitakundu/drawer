// Load a gate, and say exactly which one it is. The runs use a frozen copy in gates/,
// made by snapshot.sh from one commit.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export const sha = (s) => createHash('sha256').update(s).digest('hex');
export const LIVE = new URL('../../', import.meta.url), GATES = new URL('gates/', import.meta.url);

export async function loadGate(root) {
  const files = ['src/core.js', 'src/compile.js', 'src/index.js', 'policies/office.json'];
  const text = Object.fromEntries(files.map((f) => [f, readFileSync(new URL(f, root), 'utf8')]));
  const c = new URL('COMMIT', root);
  return {
    ...await import(new URL('src/index.js', root)), policy: JSON.parse(text['policies/office.json']),
    id: { commit: existsSync(c) ? readFileSync(c, 'utf8').trim() : 'working tree', sha256: sha(files.map((f) => `${f}\n${text[f]}`).join('\n')).slice(0, 16) },
  };
}
export const FROZEN = ['scenarios.js', 'harness.js', 'engine.py'];
export const frozenNow = () => Object.fromEntries(FROZEN.map((f) => [f, sha(readFileSync(new URL(f, import.meta.url)))]));
