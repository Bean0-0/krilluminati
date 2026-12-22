const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const publish = require('../community/publish.cjs');

async function test() {
  const { DatabaseSync } = require('node:sqlite');
  const { default: worker } = await import('../community/worker.mjs');
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(require.resolve('../community/0000_answers.sql'), 'utf8'));
  const DB = {
    prepare: sql => ({
      bind: (...args) => ({
        run: () => ({ meta: sqlite.prepare(sql).run(...args) }),
        all: () => ({ results: sqlite.prepare(sql).all(...args) }),
      }),
    }),
    batch: statements => statements.map(statement => statement.run()),
  };
  const base = 'https://krilluminati-community.bnasse2000.chatgpt.site/v1/';
  async function post(path, body, permit = '') {
    body = JSON.stringify(body);
    return worker.fetch(new Request(base + path, { method: 'POST', body, headers: {
      'Content-Type': 'application/json', 'X-Krilluminati': '1', 'X-Upload-Permit': permit,
      'Content-Length': String(Buffer.byteLength(body)),
    } }), { DB });
  }
  const permit = async () => (await (await post('permit', {})).json()).token;
  const row = { prompt: 'Minerals', source: 'puffer', answer: 'Quartz', tier: 'rare', private: 'private' };
  const token = await permit();
  assert.equal((await post('answers', { rows: [row] })).status, 403);
  assert.equal((await post('answers', { rows: [row] }, token)).status, 200);
  assert.equal((await post('answers', { rows: [row] }, token)).status, 403);
  assert.equal((await post('answers', { rows: [{ ...row, source: 'custom' }] }, await permit())).status, 400);
  assert.equal((await post('answers', { rows: [{ ...row, tier: 'plankton' }] }, await permit())).status, 200);
  let head, data, writes = 0;
  const repo = 'https://api.github.com/repos/Bean0-0/krilluminati/';
  const fake = async (url, options) => {
    if (url.startsWith(base)) {
      assert(!options.headers);
      return worker.fetch(new Request(url), { DB });
    }
    assert(url.startsWith(repo));
    assert.equal(options.headers.Authorization, 'Bearer test');
    const payload = options.body && JSON.parse(options.body);
    switch (options.method + ' ' + url.slice(repo.length)) {
      case 'GET git/ref/heads/answer-data': return head ? Response.json({ object: { sha: head } }) : new Response(null, { status: 404 });
      case 'GET contents/data/community-answers.json?ref=' + head: return Response.json(data);
      case 'GET git/commits/' + head: return Response.json({ tree: { sha: 'e'.repeat(40) } });
      case 'POST git/trees':
        assert.equal(payload.tree.length, head ? 1 : 2);
        assert.equal(payload.tree[0].path, 'data/community-answers.json');
        assert(!payload.tree[0].content.includes('private'));
        data = JSON.parse(payload.tree[0].content);
        return Response.json({ sha: 'a'.repeat(40) });
      case 'POST git/commits': return Response.json({ sha: 'c'.repeat(40) });
      case 'POST git/refs':
        assert.equal(payload.ref, 'refs/heads/answer-data');
        break;
      case 'PATCH git/refs/heads/answer-data':
        assert.equal(payload.force, false);
        break;
      default: throw new Error('Unexpected request');
    }
    head = payload.sha;
    writes++;
    return Response.json({});
  };
  await publish('test', fake);
  assert.deepEqual(data.banks, [{ prompt: 'minerals', source: 'puffer', answers: [['quartz','rare']] }]);
  await publish('test', fake);
  assert.equal(writes, 1);
  await post('answers', { rows: [{ ...row, answer: 'Opal' }] }, await permit());
  await publish('test', fake);
  assert.equal(data.banks[0].answers.length, 2);
  assert.equal(writes, 2);
  sqlite.close();
  console.log('PASS Community permit, validation, case folding, deduplication, separate dataset and incremental publishing.');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
