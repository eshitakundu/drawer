// The study's server: who gets which version, and the answers. No name, address or IP is kept. See PLAN.md.
import { valid, versionOf } from './format.mjs';

const END = Date.UTC(2027, 0, 2, 18, 30), ENOUGH = 30; // 2 January, midnight in India
const say = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

async function full(db) {
  const { results } = await db.prepare('SELECT p, data FROM people WHERE data IS NOT NULL').all(), n = { approve: 0, supply: 0 };
  for (const r of results) if (!JSON.parse(r.data).again) n[versionOf(r.p)]++;
  return Math.min(n.approve, n.supply) >= ENOUGH;
}

export default {
  async fetch(request, { DB, LIMIT }) {
    const path = new URL(request.url).pathname;
    if (request.method !== 'POST' || !['/api/start', '/api/done', '/api/remove'].includes(path)) return say({ error: 'not found' }, 404);
    // The address is only looked at to count requests in the last minute. It is not stored.
    if (path === '/api/start' && !(await LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' })).success) return say({ error: 'too many' }, 429);
    if (path === '/api/start') {
      if (Date.now() > END || await full(DB)) return say({ closed: true });
      const key = crypto.randomUUID();
      // shortcut: 5000 starts in all, so a patient script can end the study but not fill the database. Raise it if that happens.
      const r = await DB.prepare('INSERT INTO people (key) SELECT ? WHERE (SELECT count(*) FROM people) < 5000 RETURNING p').bind(key).first();
      return r ? say({ key, version: versionOf(r.p) }) : say({ closed: true });
    }
    const text = await request.text();
    let d = null;
    try { if (text.length < 4000) d = JSON.parse(text); } catch { /* refused below */ }
    if (typeof d?.key !== 'string') return say({ error: 'bad request' }, 400);
    if (path === '/api/remove') {
      await DB.prepare('UPDATE people SET data = NULL, removed = 1 WHERE key = ?').bind(d.key).run();
      return say({ ok: true });
    }
    if (!valid(d)) return say({ error: 'bad request' }, 400);
    // Sent once more after a lost reply, it keeps the first answers and still says yes.
    await DB.prepare('UPDATE people SET data = ? WHERE key = ? AND data IS NULL AND removed = 0').bind(JSON.stringify({ again: d.again, small: d.small, b: d.b }), d.key).run();
    const r = await DB.prepare('SELECT 1 FROM people WHERE key = ? AND data IS NOT NULL').bind(d.key).first();
    return r ? say({ ok: true }) : say({ error: 'not found' }, 404);
  },
};
