const fs = require('node:fs');
const path = require('node:path');

const mergeAnswers = require('./src/merge-answers.js');

const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
function saveAnswers(target, logs) {
  const existing = read(target);
  const result = mergeAnswers(existing, logs);
  if (JSON.stringify(existing) === JSON.stringify(result)) return { result, changed: false };
  const temporary = target + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  fs.renameSync(temporary, target);
  return { result, changed: true };
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (!files.length) throw new Error('Usage: npm run import:answers -- path/to/krillion-answers.json');
  const target = path.join(__dirname, 'data', 'learned-answers.json');
  const { result } = saveAnswers(target, files.map(read));
  console.log(`Saved ${result.reduce((sum, bank) => sum + bank.answers.length, 0)} scored answers across ${result.length} banks.`);
}

module.exports = mergeAnswers;
module.exports.saveAnswers = saveAnswers;
