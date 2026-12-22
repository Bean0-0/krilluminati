const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const script = fs.readFileSync(path.join(__dirname, '../dist/krillion-io-helper.user.js'), 'utf8');
const token = 'github_pat_' + 'x'.repeat(64);
const api = 'https://api.github.com/repos/Bean0-0/krilluminati/';
const file = 'data/learned-answers.json';

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors = [], requests = [], uploads = [];
    let head = null, remote = [], pending, commits = 0, offline = true, conflict = false;
    const tree = 'a'.repeat(40);
    page.on('pageerror', error => errors.push(error.message));
    await page.exposeFunction('github', ({ url, headers, method, data }) => {
      if (!url.startsWith(api)) {
        assert.equal(headers.Authorization, undefined);
        const base = 'https://krilluminati-community.bnasse2000.chatgpt.site/v1/';
        const permit = 'a'.repeat(36);
        if (url === 'https://raw.githubusercontent.com/Bean0-0/krilluminati/answer-data/data/community-answers.json') {
          return [200, { version: 1, banks: [{ source: 'sheet', prompt: 'Minerals', answers: [['Malachite', 'rare']] }] }];
        }
        assert.equal(method, 'POST');
        if (url === base + 'permit') return [200, { token: permit }];
        assert.equal(url, base + 'answers');
        assert.equal(headers['X-Upload-Permit'], permit);
        const { rows } = JSON.parse(data);
        uploads.push(...rows);
        return [200, { ok: true, received: rows.length }];
      }
      assert.equal(headers.Authorization, 'Bearer ' + token);
      assert(url.startsWith(api));
      const endpoint = method + ' ' + url.slice(api.length);
      requests.push(endpoint);
      if (offline) return null;
      const payload = data && JSON.parse(data);
      switch (endpoint) {
        case 'GET git/ref/heads/answer-data':
          return head ? [200, { object: { sha: head } }] : [404, {}];
        case 'GET contents/' + file + '?ref=' + head:
          assert.equal(headers.Accept, 'application/vnd.github.raw+json');
          return [200, remote];
        case 'GET git/commits/' + head:
          return [200, { tree: { sha: tree } }];
        case 'POST git/trees':
          assert.equal(payload.base_tree, head ? tree : undefined);
          assert.equal(payload.tree.length, 1);
          assert.equal(payload.tree[0].path, file);
          pending = JSON.parse(payload.tree[0].content);
          return [201, { sha: tree }];
        case 'POST git/commits':
          assert.deepEqual(payload.parents, head ? [head] : []);
          assert.equal(payload.tree, tree);
          return [201, { sha: String(++commits).repeat(40) }];
        case 'POST git/refs':
          assert.equal(head, null);
          assert.equal(payload.ref, 'refs/heads/answer-data');
          head = payload.sha;
          remote = pending;
          return [201, { object: { sha: head } }];
        case 'PATCH git/refs/heads/answer-data':
          assert.equal(payload.force, false);
          if (conflict) {
            conflict = false;
            head = 'b'.repeat(40);
            remote.push({ prompt: 'Other tab', source: 'sheet', answers: [['Café', 'rare']] });
            return [422, { message: 'Stale update' }];
          }
          head = payload.sha;
          remote = pending;
          return [200, { object: { sha: head } }];
        default: throw new Error('Unexpected GitHub request: ' + endpoint);
      }
    });
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({ contentType: 'text/html', body: '<body><div class="ds-card"><div class="prompt">Minerals</div></div><input class="ds-input" aria-label="Your answer">' })
      : route.fulfill({ json: { prompts: [] } }));
    await page.addInitScript({ content: `
      window.WebSocket = class extends EventTarget {};
      const append = Element.prototype.append;
      Element.prototype.append = function(node, ...rest) {
        if (node?.tagName === 'SCRIPT') window.pageCode = node.textContent;
        return append.call(this, node, ...rest);
      };
      const nativeTimeout = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...args) => nativeTimeout(fn, ms === 5000 ? 100 : ms === 60000 ? 400 : ms, ...args);
      const values = new Map();
      if (sessionStorage.hasOwnProperty('communitySync')) values.set('communitySync', JSON.parse(sessionStorage.communitySync));
      const GM_getValue = (key, fallback) => values.get(key) ?? fallback;
      const GM_setValue = (key, val) => {
        if (key === 'communitySync') sessionStorage.communitySync = JSON.stringify(val);
        if (key !== 'githubNextSync' && key !== 'communityNextSync') values.set(key, val);
      };
      const GM_registerMenuCommand = (name, action) => {
        if (name.includes('GitHub')) window.setToken = action;
        if (name.includes('community sync')) window.toggleCommunity = action;
      };
      const GM_xmlhttpRequest = req => window.github({ url:req.url, method:req.method, headers:req.headers, data:req.data })
        .then(result => {
          if (!result) return req.onerror();
          req.onload({status:result[0],response:result[1]});
          if (result[1]?.received) window.uploaded = true;
        });
      ${script}
    ` });
    const configure = value => page.evaluate(input => { window.prompt = () => input; window.setToken(); }, value);
    const pass = (word, tier) => page.evaluate(([answer, rarity]) => {
      const socket = new WebSocket('wss://party.krillion.io/rooms/KRLP/ws');
      const room = { code: 'KRLP', gameId: 'private-' + answer, version: 1, category: { index: 1, text: 'Minerals' },
        events: [{ seq: 1, kind: 'category', index: 1 }, { seq: 2, kind: 'pass', answer, tier: rarity, player: 'unknown' }] };
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'snap', room }) }));
    }, [word, tier]);
    const status = page.locator('#krillion-io-tab-helper .status');
    const synced = async word => {
      await page.waitForFunction(w => window.lastAck === w, word);
    };
    const shared = page.locator('#krillion-io-tab-helper .list .candidate').filter({ hasText: 'malachite' });
    await page.goto('https://krillion.io/party/KRLP');
    await shared.waitFor();
    await status.filter({ hasText: 'Community sync on (public)' }).waitFor();
    await pass('Quartz', 'plankton');
    await status.filter({ hasText: '1 observed used' }).waitFor();
    await page.waitForFunction(() => window.uploaded);
    assert.deepEqual(uploads.splice(0), [{ prompt: 'Minerals', source: 'puffer', answer: 'Quartz', tier: 'plankton' }]);
    await page.evaluate(() => { window.alert = () => {}; window.toggleCommunity(); });
    await page.reload();
    await status.waitFor();
    assert.doesNotMatch(await status.textContent(), /Community sync/);
    assert.equal(await shared.count(), 0, 'An explicit opt-out survives a reload');
    assert.equal(requests.length, 0);
    await configure(token);
    await status.filter({ hasText: 'GitHub connection failed' }).waitFor();
    assert.equal(commits, 0);
    offline = false;
    await page.reload();
    await page.evaluate(() => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function(bank, key) {
        if (bank.githubSynced) this.transaction.addEventListener('complete', () => {
          window.lastAck = bank.answers.map(([answer]) => answer).join(',');
        });
        return put.call(this, bank, key);
      };
    });
    await configure(token);
    await synced('Quartz');
    assert.deepEqual(remote, [{ prompt: 'Minerals', source: 'puffer', answers: [['Quartz', 'plankton']] }]);
    assert.equal(commits, 1);
    conflict = true;
    await pass('Amber', 'rare');
    await synced('Quartz,Amber');
    assert.equal(commits, 3);
    assert.deepEqual(remote, [
      { prompt: 'Minerals', source: 'puffer', answers: [['Amber', 'rare'], ['Quartz', 'plankton']] },
      { prompt: 'Other tab', source: 'sheet', answers: [['Café', 'rare']] },
    ]);
    assert(!JSON.stringify(remote).includes(token));
    assert(!(await page.evaluate(() => window.pageCode + JSON.stringify({ ...localStorage }))).includes(token));
    await configure('');
    const before = requests.length;
    await pass('Gold', 'rare');
    await page.waitForTimeout(250);
    assert.equal(requests.length, before);
    assert.equal(uploads.length, 0);
    await page.evaluate(() => {
      window.confirm = () => true;
      window.toggleCommunity();
    });
    await shared.waitFor();
    assert.match(await shared.innerText(), /community \?/);
    await status.filter({ hasText: 'Community sync on' }).waitFor();
    assert.deepEqual(uploads, ['Amber', 'Gold', 'Quartz'].map((answer, i) => ({
      prompt: 'Minerals', source: 'puffer', answer, tier: i === 2 ? 'plankton' : 'rare',
    })));
    await page.evaluate(() => { window.alert = () => {}; window.toggleCommunity(); });
    await shared.waitFor({ state: 'hidden' });
    await pass('Iron', 'rare');
    await page.waitForTimeout(250);
    assert.equal(uploads.length, 3);
    assert.equal(requests.length, before);
    // Simulate an upgrade from a version with an existing log and no stored preference.
    await page.evaluate(() => new Promise((resolve, reject) => {
      sessionStorage.removeItem('communitySync');
      const open = indexedDB.open('krillion-helper-answers');
      open.onsuccess = () => {
        const tx = open.result.transaction('banks', 'readwrite');
        tx.objectStore('banks').put({ prompt: 'Minerals', source: 'puffer', answers: [['Private', 'rare']] }, ['minerals', 'puffer']);
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    }));
    await page.reload();
    await shared.waitFor();
    await pass('Beryl', 'rare');
    await page.waitForFunction(() => window.uploaded);
    assert.deepEqual(uploads.slice(3), [{ prompt: 'Minerals', source: 'puffer', answer: 'Beryl', tier: 'rare' }]);
    await status.filter({ hasText: 'Community sync on' }).waitFor();
    await page.reload();
    await shared.waitFor();
    await page.waitForTimeout(250);
    assert.equal(uploads.length, 4, 'No backfill or duplicate upload on reload');
    console.log('PASS Community sync defaults on, preserves opt-outs, protects old logs and resumes after reload.');
    assert.deepEqual(errors, []);
    console.log('PASS Standalone GitHub sync: opt-in, no local receiver, offline recovery, new data branch, conflict merge, credential isolation and disable.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
