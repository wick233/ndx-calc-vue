const test = require('node:test');
const assert = require('node:assert/strict');

test('checkin import rejects malformed input and resets the file picker on read errors', async () => {
  const { useCheckinCsv } = await import('../src/components/useCheckinCsv.js');
  const error = {}, feedbackArea = {};
  const csv = useCheckinCsv({ error, feedbackArea, pending: {}, status: {} });
  csv.csvImportText.value = 'bad';
  await csv.submitCsvImport();
  assert.match(error.value, /未解析/);
  assert.equal(feedbackArea.value, 'checkins');
  assert.equal(csv.importingCsv.value, false);
  const target = { value: 'test.csv', files: [{ text: async () => { throw Error(); } }] };
  await csv.handleCsvFile({ target });
  assert.match(error.value, /读取 CSV/);
  assert.equal(target.value, '');
  assert.equal(csv.csvImportText.value, 'bad');
});
