// Runs in the Violentmonkey sandbox. Only the fixed data branch is writable here.
const githubURL = 'https://api.github.com/repos/Bean0-0/krilluminati/';
const answerBranch = 'answer-data';
const answerPath = 'data/learned-answers.json';
const githubToken = () => GM_getValue('githubToken', '');
// An explicit opt-out survives upgrades. Only an explicit opt-in includes old local logs.
const syncMode = () => githubToken() ? 'github' : GM_getValue('communitySync', true) === true ? 'community' : '';
const communityURL = 'https://krilluminati-community.bnasse2000.chatgpt.site/v1/';
GM_registerMenuCommand('Krillion: toggle community sync', () => {
  if (githubToken()) {
    window.alert('Direct GitHub sync is active. Remove the token first to switch to community sync.');
    return;
  }
  const enabled = syncMode() !== 'community';
  if (enabled && !window.confirm('Share past and future scored categories, answers, sources and rarity tiers publicly, and receive community suggestions? Custom words, chat and AI guesses are excluded.')) return;
  GM_setValue('communitySync', enabled);
  post({ kind: 'sync-config', mode: syncMode() });
  if (enabled) loadCommunity();
  else window.alert('Community sync disabled. Previously shared data remains public.');
});
GM_registerMenuCommand('Krillion: set/remove GitHub sync token', () => {
  const input = window.prompt('Sync scored prompts, answers and tiers to the PUBLIC Bean0-0/krilluminati repository. Enter a fine-grained token for this repository with Contents read/write. Leave blank to disable sync.');
  if (input === null) return;
  const token = input.trim();
  if (token && !/^github_pat_[A-Za-z0-9_]{20,300}$/.test(token)) {
    window.alert('Expected a fine-grained GitHub token. Existing settings unchanged.');
    return;
  }
  GM_setValue('githubToken', token);
  GM_setValue('communitySync', false);
  post({ kind: 'sync-config', mode: syncMode() });
});

function communityRequest(route, body, permit) {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error('Community sync unavailable'));
    const reading = route === 'download';
    GM_xmlhttpRequest({
      url: reading ? 'https://raw.githubusercontent.com/Bean0-0/krilluminati/answer-data/data/community-answers.json'
        : communityURL + route,
      method: reading ? 'GET' : 'POST', anonymous: true, timeout: 15000, responseType: 'json',
      headers: reading ? {} : { 'Content-Type': 'application/json', 'X-Krilluminati': '1',
        ...(permit ? { 'X-Upload-Permit': permit } : {}) },
      data: reading ? undefined : JSON.stringify(body),
      onload(result) {
        if (result.status !== 200) return fail();
        try { resolve(typeof result.response === 'string' ? JSON.parse(result.response) : result.response); }
        catch { fail(); }
      },
      onerror: fail, ontimeout: fail, onabort: fail,
    });
  });
}

async function loadCommunity() {
  if (syncMode() !== 'community') return;
  try {
    const data = await communityRequest('download');
    if (syncMode() !== 'community' || data?.version !== 1 || !Array.isArray(data.banks)) return;
    const banks = mergeAnswers([], [{ version: 2, banks: data.banks }]);
    post({ kind: 'community', banks });
  } catch { /* Local suggestions and uploads work independently of the public feed. */ }
}

async function submitCommunity(banks) {
  const rows = banks.flatMap(({ prompt, source, answers }) => answers.map(([answer, tier]) => ({ prompt, source, answer, tier })));
  if (rows.length > 50) throw new Error('Community batch too large');
  const { token } = await communityRequest('permit', {});
  if (typeof token !== 'string' || !/^[a-f0-9-]{36}$/.test(token) || syncMode() !== 'community') throw new Error('No permit');
  const result = await communityRequest('answers', { rows }, token);
  if (!result?.ok || result.received !== rows.length) throw new Error('Unconfirmed submission');
}

function githubRequest(token, method, path, body, raw = false) {
  return new Promise((resolve, reject) => {
    if (!token || token !== githubToken()) return reject(new Error('GitHub sync disabled'));
    let control;
    const deadline = setTimeout(() => {
      reject(new Error('GitHub timed out'));
      try { control?.abort?.(); } catch {}
    }, 21000);
    const fail = () => { clearTimeout(deadline); reject(new Error('GitHub connection failed')); };
    try {
      control = GM_xmlhttpRequest({
        method, url: githubURL + path, anonymous: true, timeout: 20000, responseType: 'json',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
          'Content-Type': 'application/json', 'Cache-Control': 'no-cache',
        },
        data: body === undefined ? undefined : JSON.stringify(body),
        onload(result) {
          clearTimeout(deadline);
          const status = result.status;
          if (status === 404 && method === 'GET' && path === 'git/ref/heads/' + answerBranch) return resolve(null);
          if (status < 200 || status >= 300) {
            const hint = status === 401 ? 'check token' : status === 403 ? 'check permissions or rate limit'
              : status === 409 || status === 422 ? 'will recheck branch' : 'retrying';
            return reject(new Error(`GitHub ${status} (${hint})`));
          }
          try {
            const data = typeof result.response === 'string' ? JSON.parse(result.response) : result.response;
            if (!data || typeof data !== 'object') throw new Error();
            resolve(data);
          } catch { reject(new Error('Invalid GitHub response')); }
        },
        onerror: fail, onabort: fail, ontimeout: fail,
      });
    } catch { fail(); }
  });
}

function objectId(value) {
  if (typeof value !== 'string' || !/^[a-f0-9]{40,64}$/.test(value)) throw new Error('Invalid GitHub object');
  return value;
}

async function publishAnswers(token, banks) {
  const request = (...args) => githubRequest(token, ...args);
  const ref = await request('GET', 'git/ref/heads/' + answerBranch);
  const parent = ref && objectId(ref.object?.sha);
  // Read the exact commit we will build on, including for datasets larger than 1 MB.
  const existing = parent ? await request('GET', 'contents/' + answerPath + '?ref=' + parent, undefined, true) : [];
  if (!Array.isArray(existing)) throw new Error('Unexpected GitHub dataset');
  const merged = mergeAnswers(existing, [{ version: 2, banks }]);
  if (JSON.stringify(merged) === JSON.stringify(existing)) return;
  const base = parent && await request('GET', 'git/commits/' + parent);
  const tree = await request('POST', 'git/trees', {
    ...(base ? { base_tree: objectId(base.tree?.sha) } : {}),
    tree: [{ path: answerPath, mode: '100644', type: 'blob', content: JSON.stringify(merged, null, 2) + '\n' }],
  });
  const identity = { name: 'Krilluminati Sync', email: 'sync@krilluminati.invalid' };
  const commit = await request('POST', 'git/commits', {
    message: 'Sync scored Krillion answers', tree: objectId(tree.sha), parents: parent ? [parent] : [],
    author: identity, committer: identity,
  });
  const sha = objectId(commit.sha);
  // A stale update fails instead of overwriting another tab's commit. Retry from the new tip.
  const updated = parent
    ? await request('PATCH', 'git/refs/heads/' + answerBranch, { sha, force: false })
    : await request('POST', 'git/refs', { sha, ref: 'refs/heads/' + answerBranch });
  if (updated.object?.sha !== sha) throw new Error('GitHub update unconfirmed');
}

let publishing = false;
document.addEventListener(channel + ':sync', async event => {
  if (typeof event.detail !== 'string' || event.detail.length > 4000000) return;
  let value;
  try { value = JSON.parse(event.detail); } catch { return; }
  const { id, banks, mode } = value || {};
  if (typeof id !== 'string' || id.length > 80 || !Array.isArray(banks) || !banks.length) return;
  const reply = error => post({ kind: 'synced', id, ok: !error, error });
  if (!mode || mode !== syncMode()) return reply('Sync settings changed. Reload this tab.');
  const community = mode === 'community';
  const next = community ? 'communityNextSync' : 'githubNextSync';
  if (publishing || Date.now() < GM_getValue(next, 0)) return reply(community ? 'Community sync queued' : 'GitHub sync queued');
  let scored;
  try {
    // Treat all page data as untrusted. Rebuild the exact allowed schema before sending.
    scored = mergeAnswers([], [{ version: 2, banks }]);
    if (!scored.length) return reply('No scored answers');
  } catch { return reply('Invalid answer data'); }
  publishing = true;
  GM_setValue(next, Date.now() + (community ? 5000 : 60000));
  try {
    if (community) await submitCommunity(scored);
    else await publishAnswers(githubToken(), scored);
    reply('');
  } catch (error) {
    // Never pass raw network responses or credentials back to the page.
    reply(community ? 'Community sync queued, retrying' : error.message?.startsWith('GitHub ') ? error.message : 'GitHub sync failed');
  } finally { publishing = false; }
});
