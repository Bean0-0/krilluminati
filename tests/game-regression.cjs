const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const installer = require('./install-mock.cjs');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const mergeAnswers = require('../import-answers.cjs');

async function downloadLog(page) {
  const downloaded = page.waitForEvent('download');
  await page.locator('#krillion-io-tab-helper .export').click();
  const file = await downloaded;
  assert.equal(file.suggestedFilename(), 'krillion-answers.json');
  return JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
}

function checkImport(log) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'krillion-import-'));
  try {
    const data = path.join(root, 'data');
    fs.mkdirSync(data);
    for (const file of ['import-answers.cjs', 'build.py', 'src']) {
      fs.cpSync(path.join(__dirname, '..', file), path.join(root, file), { recursive: true });
    }
    fs.writeFileSync(path.join(data, 'puffer-source.json'), '[]');
    const target = path.join(data, 'learned-answers.json');
    fs.writeFileSync(target, '[]');
    fs.writeFileSync(path.join(root, 'export.json'), JSON.stringify(log));
    const run = () => execFileSync(process.execPath, ['import-answers.cjs', 'export.json'], { cwd: root });
    run();
    const first = fs.readFileSync(target, 'utf8');
    run();
    assert.equal(fs.readFileSync(target, 'utf8'), first, 'Repeated imports are idempotent');
    assert.deepEqual(JSON.parse(first), mergeAnswers([], [log]));
    assert.doesNotMatch(first, /popularity|Private custom|Wrong|Other|NoTier/);
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['build.py'], { cwd: root });
    const script = fs.readFileSync(path.join(root, 'dist', 'krillion-io-helper.user.js'), 'utf8');
    assert(script.includes('["Opal","rare"]'));
    assert(script.includes('["Café","deepcut"]'));
    assert(!script.includes('Private custom'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

const date = '2026-12-21';
const prompt = { id: 'p1', text: 'Name a fixture mineral' };
const html = '<!doctype html><body><div class="ds-card"><div class="prompt"></div></div>' +
  '<input class="ds-input" aria-label="Your answer" maxlength="60"></body>';
const mocks = `
  window.WebSocket = class extends EventTarget {};
  window.bankSorts = 0;
  const sort = Array.prototype.sort;
  Array.prototype.sort = function (...args) {
    if (this[0]?.answer && this[0]?.source) window.bankSorts++;
    return sort.apply(this, args);
  };
`;

async function fixture(browser, path, api, configured = false) {
  const page = await browser.newPage();
  page.setDefaultTimeout(4000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: html });
    if (url.pathname.startsWith('/api/')) return api(route, url.pathname);
    return route.abort();
  });
  await page.addInitScript({ content: installer(mocks, configured) });
  await page.goto('https://krillion.io' + path);
  const helper = page.locator('#krillion-io-tab-helper');
  const list = helper.locator('.list .candidate');
  const input = page.locator('input');
  const setPrompt = text => page.locator('.prompt').evaluate((element, value) => { element.textContent = value; }, text);
  return { page, helper, list, input, setPrompt };
}

async function daily(browser) {
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const { page, helper, list, input, setPrompt } = await fixture(browser, '/', async (route, path) => {
    if (path === '/api/today') return route.fulfill({ json: { date, prompts: [prompt] } });
    if (path === '/api/reveal') return route.fulfill({ status: 404 });
    assert.equal(path, '/api/answer-popularity');
    await delayed;
    return route.fulfill({ json: { date, prompts: {
      p1: { Quartz: 12, Amber: 74, ' amber ': 4, Opal: 30, Invalid: -1, Zero: 0, Bad: '70', ['a'.repeat(61)]: 90 },
      p2: { Wrong: 1000 },
    } } });
  }, true);
  const reveal = page.waitForResponse(response => response.url().includes('/api/reveal?'));
  await page.evaluate(() => fetch('/api/today').then(r => r.json()));
  await reveal;
  await setPrompt(prompt.text);
  await helper.getByText('Loading suggestions…').waitFor();
  release();
  await list.first().filter({ hasText: '74 uses' }).waitFor();
  assert.deepEqual(await list.locator('span').allTextContents(), ['amber', 'opal', 'quartz']);
  assert.match(await list.first().innerText(), /\? · popularity only/);
  assert.equal(await helper.locator('.rarest').isVisible(), false);
  assert.equal(await page.evaluate(() => window.__aiTestRequests.length), 0);

  const sorts = await page.evaluate(() => window.bankSorts);
  assert(sorts > 0);
  await input.press('Tab');
  assert.equal(await input.inputValue(), 'amber');
  await input.press('Tab');
  assert.equal(await input.inputValue(), 'opal');
  await input.press('Shift+Tab');
  assert.equal(await input.inputValue(), 'amber');
  await input.fill('q');
  await input.press('Tab');
  assert.equal(await input.inputValue(), 'quartz');
  assert.equal(await page.evaluate(() => window.bankSorts), sorts, 'Typing and cycling reuse the ranking');

  // The field can survive between cards. The key handler must work before the next animation frame.
  const gap = await input.evaluate(field => {
    document.querySelector('.prompt').textContent = '';
    field.value = '';
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    field.dispatchEvent(tab);
    return { value: field.value, consumed: tab.defaultPrevented };
  });
  assert.deepEqual(gap, { value: '', consumed: false });
  await setPrompt(prompt.text);
  await list.first().waitFor();
  await input.evaluate(field => { field.maxLength = 4; });
  await list.first().filter({ hasText: 'opal' }).waitFor();
  assert.equal(await list.count(), 1);
  const log = await downloadLog(page);
  const counts = log.banks.find(bank => bank.source === 'popularity');
  assert.deepEqual(counts.answers.find(row => row[0] === 'Amber'), ['Amber', null, 74]);
  assert.equal(counts.answers.length, 4, 'Log includes valid answers longer than the current input limit');
  assert.deepEqual(mergeAnswers([], [log]), [], 'Counts alone do not create scored entries');
  await page.close();
  console.log('PASS Daily popularity fallback, no premature AI, ranked cache, keyboard transitions and length changes.');
}

async function wrongDate(browser) {
  const { page, list, setPrompt } = await fixture(browser, '/', (route, path) => {
    if (path === '/api/today') return route.fulfill({ json: { date, prompts: [prompt] } });
    if (path === '/api/reveal') return route.fulfill({ status: 404 });
    return route.fulfill({ json: { date: '2026-12-20', prompts: { p1: { Wrong: 100 } } } });
  }, true);
  const counts = page.waitForResponse(response => response.url().includes('/api/answer-popularity?'));
  await page.evaluate(() => fetch('/api/today').then(r => r.json()));
  await counts;
  await setPrompt(prompt.text);
  await list.first().filter({ hasText: 'AI guess ?' }).waitFor();
  assert.deepEqual(await list.locator('span').allTextContents(), ['painite', 'benitoite']);
  assert.equal(await page.evaluate(() => window.__aiTestRequests.length), 1);
  await page.close();
  console.log('PASS Mismatched Daily date ignores unrelated counts and allows AI fallback.');
}

async function sheet(browser) {
  const answers = [
    { answer: 'Quartz', tier: 'plankton' }, { answer: 'Opal', tier: 'rare' },
    { answer: 'Amber', tier: 'plankton' },
  ];
  const { page, helper, list, setPrompt } = await fixture(browser, '/', (route, path) => {
    if (path === '/api/today') return route.fulfill({ json: { date, prompts: [prompt] } });
    if (path === '/api/reveal') return route.fulfill({ json: { prompts: [
      { ...prompt, answers }, { text: 'Another prompt', answers: [{ answer: 'Café', tier: 'deepcut' }, { answer: 'NoTier' }] },
    ] } });
    return route.fulfill({ json: { date, prompts: { p1: { Amber: 23, Quartz: 3, Opal: 80, Other: 100 } } } });
  });
  const reveal = page.waitForResponse(response => response.url().includes('/api/reveal?'));
  await page.evaluate(() => fetch('/api/today').then(r => r.json()));
  await reveal;
  await setPrompt(prompt.text);
  await list.first().filter({ hasText: 'verified sheet · 23 uses' }).waitFor();
  assert.deepEqual(await list.locator('span').allTextContents(), ['amber', 'quartz', 'opal']);
  assert.equal(await helper.locator('.rarest span').innerText(), 'opal');
  await helper.locator('.edit').click();
  await helper.locator('textarea').fill('Private custom');
  await helper.locator('.save').click();
  await page.reload();
  await setPrompt(prompt.text);
  await list.first().filter({ hasText: 'saved sheet' }).waitFor();
  const log = await downloadLog(page);
  assert.deepEqual(log.custom['name a fixture mineral'], ['Private custom']);
  assert.equal(log.banks.filter(bank => bank.source === 'sheet').length, 2);
  assert.deepEqual(log.banks.find(bank => bank.prompt === 'Another prompt').answers[1], ['NoTier', null]);
  assert(!JSON.stringify(log).includes('sk-or-'));
  checkImport(log);
  await page.close();
  console.log('PASS Verified sheet ranking, persisted multi-prompt export, safe repeat import and offline rebuild.');
}

async function eviction(browser) {
  const requests = new Map();
  const { page, list, helper, setPrompt } = await fixture(browser, '/unlimited/1', (route, path) => {
    const id = path.split('/')[3];
    const item = { text: 'Fixture ' + id };
    if (path.endsWith('/reveal')) {
      requests.set(id, (requests.get(id) || 0) + 1);
      if (id === '10' && requests.get(id) === 1) return route.fulfill({ status: 503 });
      item.answers = [{ answer: 'Answer ' + id, tier: 'rare' }];
    }
    return route.fulfill({ json: { prompts: [item] } });
  });
  async function load(id) {
    await setPrompt('Fixture ' + id);
    await page.evaluate(n => fetch('/api/unlimited/' + n).then(r => r.json()), id);
  }
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 1]) {
    await load(id);
    await list.filter({ hasText: 'verified sheet' }).getByText('answer ' + id, { exact: true }).waitFor();
  }
  assert.equal(requests.get('1'), 2);
  await load(10);
  await helper.getByText(/HTTP 503/).waitFor();
  await load(10);
  await list.getByText('answer 10').waitFor();
  assert.equal(requests.get('10'), 2);
  await page.close();
  console.log('PASS Evicted and failed sheets reload on revisit.');
}

async function reconnect(browser) {
  const { page, list, setPrompt } = await fixture(browser, '/party/KRLP', route => route.fulfill({ json: { prompts: [] } }));
  await setPrompt('Name a way to prepare eggs');
  await list.first().waitFor();
  const saved = await page.evaluate(() => {
    function snapshot(gameId, index) {
      const socket = new WebSocket('wss://party.krillion.io/rooms/KRLP/ws');
      const room = { code: 'KRLP', gameId, version: 1, category: { index, text: 'Name a way to prepare eggs' },
        events: [{ seq: 1, kind: 'category', index }, { seq: 2, kind: 'pass', answer: 'Omelette', tier: 'plankton' }] };
      socket.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ t: 'snap', room }) }));
      return JSON.parse(localStorage.getItem('krillion-io-tab:v2'));
    }
    const counts = [snapshot('fixture-game', 1), snapshot('fixture-game', 1), snapshot('fixture-game', 2), snapshot('next-game', 1)];
    return counts.map(state => state.learned['name a way to prepare eggs'].omelette[2]);
  });
  assert.deepEqual(saved, [1, 1, 2, 3]);
  await list.getByText('omelette', { exact: true }).waitFor({ state: 'hidden' });
  assert(!JSON.stringify(await page.evaluate(() => ({ ...localStorage }))).includes('fixture-game'));
  const log = await downloadLog(page);
  assert.deepEqual(log.banks, [{ prompt: 'Name a way to prepare eggs', source: 'puffer', answers: [['Omelette', 'plankton']] }]);
  assert(!JSON.stringify(log).includes('fixture-game'));
  assert.deepEqual(mergeAnswers([], [log]), log.banks);
  assert.deepEqual(mergeAnswers([], [{ version: 2, learned: log.learned }])[0].answers, log.banks[0].answers);
  await page.close();
  console.log('PASS Puffer reconnect ignores replayed passes and counts new categories and games.');
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    await daily(browser);
    await wrongDate(browser);
    await sheet(browser);
    await eviction(browser);
    await reconnect(browser);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
