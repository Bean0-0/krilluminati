const mergeAnswers = require('../src/merge-answers.js');

const feed = 'https://krilluminati-community.bnasse2000.chatgpt.site/v1/answers';
const repo = 'https://api.github.com/repos/Bean0-0/krilluminati/';
const branch = 'answer-data';
const path = 'data/community-answers.json';

function sha(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{40,64}$/.test(value)) throw new Error('Invalid GitHub object');
  return value;
}

async function publish(token, request = fetch) {
  if (!token) throw new Error('Missing Actions credential');
  async function github(method, route, body, optional = false) {
    const response = await request(repo + route, {
      method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
        Accept: route.startsWith('contents/') ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' },
      body: body && JSON.stringify(body),
    });
    if (optional && response.status === 404) return null;
    if (!response.ok) throw new Error('GitHub returned HTTP ' + response.status);
    return response.json();
  }
  const ref = await github('GET', 'git/ref/heads/' + branch, undefined, true);
  const parent = ref && sha(ref.object?.sha);
  const prior = parent && await github('GET', 'contents/' + path + '?ref=' + parent, undefined, true);
  if (prior && (prior.version !== 1 || !Number.isSafeInteger(prior.cursor) || prior.cursor < 0 || !Array.isArray(prior.banks))) {
    throw new Error('Invalid remote community dataset');
  }
  let cursor = prior?.cursor ?? 0;
  const additions = [];
  // Only read plain JSON. The public endpoint receives no GitHub credentials.
  for (let page = 0; page < 10; page++) {
    const response = await request(feed + '?after=' + cursor, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error('Community feed returned HTTP ' + response.status);
    const { version, rows } = await response.json();
    if (version !== 1 || !Array.isArray(rows) || rows.length > 500) throw new Error('Invalid community page');
    for (const { id, prompt, source, answer, tier } of rows) {
      if (!Number.isSafeInteger(id) || id <= cursor || !['sheet', 'puffer'].includes(source) || !tier) {
        throw new Error('Invalid community row');
      }
      additions.push({ prompt, source, answers: [[answer, tier]] });
      cursor = id;
    }
    if (rows.length < 500) break;
  }
  if (prior && !additions.length) return;
  const banks = mergeAnswers(prior?.banks || [], [{ version: 2, banks: additions }]);
  const content = JSON.stringify({ version: 1, cursor, banks }) + '\n';
  const tree = [{ path, mode: '100644', type: 'blob', content }];
  // Both owner and community sync can initialize the branch. Never replace the owner's file.
  if (!parent) tree.push({ path: 'data/learned-answers.json', mode: '100644', type: 'blob', content: '[]\n' });
  const base = parent && await github('GET', 'git/commits/' + parent);
  const next = await github('POST', 'git/trees', { tree, ...(base ? { base_tree: sha(base.tree?.sha) } : {}) });
  const commit = await github('POST', 'git/commits', {
    message: 'Sync community answer reports', tree: sha(next.sha), parents: parent ? [parent] : [],
  });
  // Non-fast-forward conflicts leave the previous cursor intact for the next run.
  if (parent) await github('PATCH', 'git/refs/heads/' + branch, { sha: sha(commit.sha), force: false });
  else await github('POST', 'git/refs', { ref: 'refs/heads/' + branch, sha: sha(commit.sha) });
  console.log('Merged %d community reports.', additions.length);
}

if (require.main === module) publish(process.env.GITHUB_TOKEN).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
module.exports = publish;
