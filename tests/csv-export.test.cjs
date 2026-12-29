const test = require('node:test');
const assert = require('node:assert/strict');

test('CSV exports retain Excel BOM, quoted notes, empty prices and per-view line endings', async () => {
  const { encodeCsv } = await import('../src/core/csv-export.js');
  const rows = [['标的', '单价', '备注'], ['QQQ', null, 'a,"b"\nc']];
  assert.equal(encodeCsv(rows), '\uFEFF标的,单价,备注\r\nQQQ,,"a,""b""\nc"');
  assert.equal(encodeCsv([[0], [1]], '\n'), '\uFEFF0\n1');
});
