const tiers = new Set(['krillion', 'deepcut', 'rare', 'schooler', 'tooclever', 'plankton']);
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = status => json({ ok: false }, status);

function clean(text, max) {
  if (typeof text !== 'string') return '';
  const value = text.normalize('NFKC').toLowerCase().trim().replace(/ +/g, ' ');
  if (value.length > max || /[\p{Cc}\p{Cf}]|https?:\/\/|www\.|github_pat_|ghp_|sk-or-|\S+@\S+\.\S+/iu.test(value)) return '';
  return value;
}

async function handle(request, db) {
  const { pathname, searchParams } = new URL(request.url);
  if (request.method === 'GET' && pathname === '/') {
    return json({ service: 'Krilluminati community answers', version: 1, feed: '/v1/answers', batchSize: 50 });
  }
  if (request.method === 'GET' && pathname === '/v1/answers') {
    const after = Number(searchParams.get('after') || 0);
    if (!Number.isSafeInteger(after) || after < 0) return fail(400);
    const { results } = await db.prepare(
      'SELECT id, prompt, source, answer, tier FROM answers WHERE id > ? ORDER BY id LIMIT 500'
    ).bind(after).all();
    return json({ version: 1, rows: results });
  }
  if (request.method !== 'POST' || !['/v1/permit', '/v1/answers'].includes(pathname)) return fail(404);
  if (request.headers.get('X-Krilluminati') !== '1' || request.headers.get('Content-Type') !== 'application/json') return fail(415);
  const size = Number(request.headers.get('Content-Length') ?? -1);
  if (size < 0 || size > 131072) return fail(413);
  const now = Math.floor(Date.now() / 1000);
  if (pathname === '/v1/permit') {
    // Short-lived, single-use upload permits. No user identity, cookies or IP addresses stored.
    const token = crypto.randomUUID();
    const [, issued] = await db.batch([
      db.prepare('DELETE FROM permits WHERE expires <= ?').bind(now),
      db.prepare('INSERT INTO permits(token, expires) SELECT ?, ? WHERE (SELECT count(*) FROM permits) < 60')
        .bind(token, now + 60),
    ]);
    return issued.meta.changes ? json({ token }) : fail(429);
  }
  const token = request.headers.get('X-Upload-Permit');
  if (!token || token.length !== 36) return fail(403);
  const permit = await db.prepare('UPDATE permits SET used=1 WHERE token=? AND used=0 AND expires>?').bind(token, now).run();
  if (!permit.meta.changes) return fail(403);
  let rows;
  try { rows = (await request.json()).rows; } catch { return fail(400); }
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 50) return fail(400);
  const statements = [];
  for (const row of rows) {
    const prompt = clean(row?.prompt, 400), answer = clean(row?.answer, 256);
    if (!prompt || !answer || !tiers.has(row.tier) || !['sheet', 'puffer'].includes(row.source)) return fail(400);
    // Anonymous reports are append-only. Replays cannot change a previously recorded tier.
    statements.push(db.prepare('INSERT OR IGNORE INTO answers(prompt,source,answer,tier) VALUES(?,?,?,?)')
      .bind(prompt, row.source, answer, row.tier));
  }
  await db.batch(statements);
  return json({ ok: true, received: rows.length });
}

export default {
  async fetch(request, env) {
    try { return await handle(request, env.DB); }
    catch { return fail(503); }
  },
};
