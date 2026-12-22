const tiers = new Set(['krillion', 'deepcut', 'rare', 'schooler', 'tooclever', 'plankton']);
const norm = value => value.normalize('NFKC').toLocaleLowerCase('en')
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
const valid = (value, limit) => typeof value === 'string' && value.trim() && value.length <= limit
  && !/[\u0000-\u001f]/.test(value);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;

function mergeAnswers(existing, logs) {
  const banks = new Map();
  function add({ prompt, source, answers }) {
    if (!valid(prompt, 400) || !['sheet', 'puffer'].includes(source) || !Array.isArray(answers)) {
      throw new Error('Invalid answer bank');
    }
    const key = JSON.stringify([norm(prompt), source]);
    for (const row of answers) {
      if (Array.isArray(row) && row[1] === null) continue;
      if (!Array.isArray(row) || !valid(row[0], 256) || !tiers.has(row[1])) {
        throw new Error('Invalid answer or rarity tier');
      }
      // Reconstruct just the public fields. Never copy arbitrary data from an export.
      if (!banks.has(key)) banks.set(key, { prompt: prompt.trim(), source, words: new Map() });
      banks.get(key).words.set(norm(row[0]), [row[0].trim(), row[1]]);
    }
  }
  existing.forEach(add);
  for (const data of logs) {
    if (data?.version !== 2 || (!Array.isArray(data.banks) && !data.learned)) {
      throw new Error('Expected a Krillion answer log or learned export');
    }
    for (const bank of data.banks || []) {
      if (bank.source === 'sheet' || bank.source === 'puffer') add(bank);
    }
    // Also accept the older Export learned format, including pre-log passes.
    for (const [prompt, words] of Object.entries(data.learned || {})) {
      add({ prompt, source: 'puffer', answers: Object.values(words) });
    }
  }
  return [...banks].sort(([a], [b]) => compare(a, b)).map(([, { prompt, source, words }]) => ({
    prompt, source, answers: [...words].sort(([a], [b]) => compare(a, b)).map(([, row]) => row),
  }));
}

module.exports = mergeAnswers;
