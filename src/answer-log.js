  // Keep the complete answer log separate from the size-limited autocomplete preferences.
  // Write all answers for a prompt together, without overwriting other tabs' observations.
  let logWarning = false;
  function warnLog() {
    logWarning = true;
    changed();
  }
  const logDB = new Promise((resolve, reject) => {
    const request = indexedDB.open('krillion-helper-answers', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('banks');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject();
  }).catch(() => { warnLog(); return null; });

  // IndexedDB is the durable queue. Old local receiver acknowledgements do not prove a GitHub write.
  const syncQueue = new Map();
  let syncTimer, syncRunning = false, syncError = '';
  const shareable = value => !/[\p{Cc}\p{Cf}]|https?:\/\/|www\.|github_pat_|ghp_|sk-or-|\S+@\S+\.\S+/iu.test(value.normalize('NFKC'));
  function queueBank(key, bank) {
    if (!BRIDGE.sync || !bank || bank[BRIDGE.sync + 'Synced'] || !['sheet', 'puffer'].includes(bank.source)) return;
    if (typeof bank.prompt !== 'string' || !bank.prompt.trim() || bank.prompt.length > 400 || !shareable(bank.prompt) || norm(bank.prompt).length > 400) return;
    // A pre-upgrade bank has no cursor. Its existing rows stay local under the new default.
    const from = BRIDGE.sync === 'community' && !BRIDGE.shareHistory ? (bank.communityFrom ?? bank.answers.length) : 0;
    const answers = bank.answers.slice(from).filter(([answer, tier]) => typeof answer === 'string' && answer.trim() && answer.length <= 256
      && shareable(answer) && norm(answer).length <= 256 && typeof tier === 'string' && Object.hasOwn(SCORES, tier))
      .map(([answer, tier]) => [answer, tier]);
    if (!answers.length) return;
    syncQueue.set(JSON.stringify(key), { key, bank, answers, offset: 0 });
    if (!syncTimer && !syncRunning) {
      syncTimer = setTimeout(flushAnswers, 5000);
      changed();
    }
  }
  async function resumeSync() {
    const db = await logDB;
    if (!db || !BRIDGE.sync) return;
    const store = db.transaction('banks').objectStore('banks');
    const keys = store.getAllKeys();
    keys.onsuccess = () => {
      for (const key of keys.result) {
        if (!['sheet', 'puffer'].includes(key[1])) continue;
        const read = store.get(key);
        read.onsuccess = () => queueBank(key, read.result);
      }
    };
  }
  if (BRIDGE.sync) resumeSync();
  function configureSync(mode) {
    BRIDGE.sync = ['github', 'community'].includes(mode) ? mode : '';
    BRIDGE.shareHistory = mode === 'community'; // The menu confirmation covers past answers.
    clearTimeout(syncTimer);
    syncTimer = null;
    syncError = '';
    syncQueue.clear();
    if (BRIDGE.sync) resumeSync();
    changed();
  }
  function sendAnswers(banks) {
    return new Promise(resolve => {
      const id = crypto.randomUUID();
      const finish = error => {
        clearTimeout(timeout);
        document.removeEventListener(BRIDGE.toPage, response);
        resolve(error);
      };
      function response(event) {
        let msg;
        try { msg = JSON.parse(event.detail); } catch { return; }
        if (msg?.kind === 'synced' && msg.channel === BRIDGE.channel && msg.id === id) {
          finish(msg.ok === true ? '' : String(msg.error || 'GitHub sync failed').slice(0, 90));
        }
      }
      const timeout = setTimeout(() => finish('Sync timed out'), BRIDGE.sync === 'community' ? 35000 : 130000);
      document.addEventListener(BRIDGE.toPage, response);
      document.dispatchEvent(new CustomEvent(BRIDGE.channel + ':sync', {
        detail: JSON.stringify({ id, mode: BRIDGE.sync, banks }),
      }));
    });
  }
  async function flushAnswers() {
    syncTimer = null;
    syncRunning = true;
    try {
      const db = await logDB;
      // Batch prompts into a single commit, bounding even unusually long Unicode answers.
      const banks = [], sent = [];
      const mode = BRIDGE.sync;
      let remaining = mode === 'community' ? 50 : 6000;
      for (const [name, entry] of syncQueue) {
        const { bank, answers, offset } = entry;
        const batch = answers.slice(offset, offset + remaining);
        banks.push({ prompt: bank.prompt, source: bank.source, answers: batch });
        sent.push({ name, entry, count: batch.length });
        remaining -= batch.length;
        if (!remaining || banks.length >= 200) break;
      }
      const error = await sendAnswers(banks);
      if (mode !== BRIDGE.sync) return;
      syncError = error;
      if (syncError) return;
      for (const { name, entry, count } of sent) {
        if (syncQueue.get(name) !== entry) continue;
        entry.offset += count;
        if (entry.offset < entry.answers.length) continue;
        const { key, bank } = entry;
        const ack = mode === 'community' && !BRIDGE.shareHistory
          ? { communityFrom: bank.answers.length } : { [mode + 'Synced']: true };
        syncQueue.delete(name);
        const tx = db.transaction('banks', 'readwrite');
        tx.onabort = warnLog;
        const store = tx.objectStore('banks');
        const read = store.get(key);
        read.onsuccess = () => {
          if (read.result && read.result.version === bank.version) store.put({ ...read.result, ...ack }, key);
        };
      }
    } catch {
      syncError = 'Sync failed';
    } finally {
      syncRunning = false;
      if (BRIDGE.sync && syncQueue.size) syncTimer = setTimeout(flushAnswers, BRIDGE.sync === 'community' && !syncError ? 5000 : 60000);
      changed();
    }
  }

  let savedBank = null;
  async function restoreAnswers(prompt, puffer) {
    const current = { pending: true };
    savedBank = current;
    const db = await logDB;
    if (savedBank !== current) return;
    if (!db) { current.pending = false; changed(); return; }
    try {
      const tx = db.transaction('banks');
      const store = tx.objectStore('banks');
      for (const source of puffer ? ['sheet', 'puffer'] : ['sheet']) {
        const read = store.get([norm(prompt), source]);
        read.onsuccess = () => { current[source] = read.result?.answers; };
      }
      tx.oncomplete = () => {
        current.pending = false;
        if (savedBank === current) changed();
      };
      tx.onabort = () => { current.pending = false; warnLog(); };
    } catch { current.pending = false; warnLog(); }
  }

  async function logAnswers(prompt, source, answers) {
    if (typeof prompt !== 'string' || !prompt.trim() || !answers.length) return;
    const db = await logDB;
    if (!db) return;
    try {
      const key = [norm(prompt), source];
      const tx = db.transaction('banks', 'readwrite');
      tx.onabort = warnLog;
      const store = tx.objectStore('banks');
      const read = store.get(key);
      read.onsuccess = () => {
        const merged = new Map();
        for (const row of read.result?.answers || []) merged.set(norm(row[0]), row);
        for (const row of answers) {
          const word = norm(row[0]);
          if (row[1] !== null || !merged.get(word)?.[1]) merged.set(word, row);
        }
        const rows = Array.from(merged.values());
        if (read.result && JSON.stringify(rows) === JSON.stringify(read.result.answers)) return;
        const bank = { prompt, source, answers: rows, version: crypto.randomUUID() };
        // Map preserves insertion order, so new words follow all previously logged words.
        if (source !== 'popularity') bank.communityFrom = read.result?.communityFrom ?? read.result?.answers.length ?? 0;
        store.put(bank, key);
        tx.oncomplete = () => queueBank(key, bank);
      };
    } catch { warnLog(); }
  }

  async function exportAnswers() {
    const db = await logDB;
    let banks = [];
    if (db) {
      try {
        // This read queues behind pending writes, including the most recent pass.
        banks = await new Promise((resolve, reject) => {
          const tx = db.transaction('banks');
          const read = tx.objectStore('banks').getAll();
          tx.oncomplete = () => resolve(read.result);
          tx.onabort = () => reject(tx.error);
        });
      } catch { warnLog(); }
    }
    const data = { ...state, banks: banks.map(({ prompt, source, answers }) => ({ prompt, source, answers })) };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'krillion-answers.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
