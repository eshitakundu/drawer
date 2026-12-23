// Shared by both scripts: a table, and one section each in results.md.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const table = (head, rows) => [head, head.map(() => ':-'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');

const FILE = fileURLToPath(new URL('./results.md', import.meta.url));
export function save(name, text) {
  const mark = (n) => `<!-- ${n} -->`;
  let old = '';
  try { old = fs.readFileSync(FILE, 'utf8'); } catch { /* first run */ }
  const part = (n) => n === name ? `${mark(n)}\n${text}\n` : old.includes(mark(n)) ? old.slice(old.indexOf(mark(n))).split(/\n(?=<!-- )/)[0].trimEnd() + '\n' : '';
  fs.writeFileSync(FILE, `# Results of the last run\n\nWritten by the scripts in this folder.\n\n${['claude-code', 'mcp'].map(part).filter(Boolean).join('\n')}`);
}
