const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, seed } = require('./backup-fixture.cjs');

test('private snapshot excludes runtime state and includes unpaginated data', async () => {
  const { sql, call } = fixture();
  seed(sql);
  assert.equal((await call('', undefined, '42', false)).status, 401);
  const { status, backup } = await call();
  assert.equal(status, 200);
  assert.equal(backup.executions.length, 201);
  assert.equal(backup.goal.extra_capital, 300);
  assert.equal(backup.watchlist[0].symbol, 'QQQ');
  assert.equal(backup.plans[0].notify_quote, 0);
  assert.doesNotMatch(JSON.stringify(backup), /private|test-only|claim/);
});

test('preview is read-only and bound to account, unchanged file and database; restore is additive', async () => {
  const source = fixture();
  seed(source.sql);
  const { backup } = await source.call();
  const { call, sql } = fixture();
  assert.equal((await call('/preview', { backup }, '77')).status, 400);
  assert.equal((await call('/preview', { backup: { ...backup, goal: null } })).status, 400);
  assert.equal((await call('/confirm', { backup })).status, 409);
  const preview = await call('/preview', { backup });
  assert.deepEqual(preview.add, { plans: 1, executions: 201, watchlist: 1, goal: 1 });
  assert.equal((await call()).backup.plans.length, 0);
  sql.exec("INSERT INTO top100_watchlist VALUES ('META',2)");
  assert.equal((await call('/confirm', { backup, token: preview.token })).status, 409);
  const { token } = await call('/preview', { backup });
  assert.equal((await call('/confirm', { backup, token })).status, 200);
  sql.exec('UPDATE plans SET amount=234; UPDATE goal_settings SET extra_capital=90');
  const again = await call('/preview', { backup });
  assert.deepEqual(again.add, { plans: 0, executions: 0, watchlist: 0, goal: 0 });
  assert.deepEqual(again.skip, preview.add);
  assert.equal((await call('/confirm', { backup, token: again.token })).status, 200);
  const restored = (await call()).backup;
  assert.deepEqual(restored.executions, backup.executions);
  assert.equal(restored.watchlist.length, 2);
  assert.equal(restored.goal.extra_capital, 90);
  assert.equal(restored.plans[0].amount, 234);
  assert.ok(sql.prepare('SELECT next_at FROM plans').get().next_at > Date.now());
});

test('failed execution write rolls back plans too', async () => {
  const source = fixture();
  seed(source.sql);
  const { backup } = await source.call();
  const { call, sql } = fixture();
  sql.exec("CREATE TRIGGER fail BEFORE INSERT ON plan_executions BEGIN SELECT RAISE(ABORT,'test'); END");
  const { token } = await call('/preview', { backup });
  assert.equal((await call('/confirm', { backup, token })).status, 503);
  assert.equal((await call()).backup.plans.length, 0);
});

test('CSV and JSON round-trip UTF-8, embedded quotes, formula-like text and local calculator state', async () => {
  const source = fixture();
  seed(source.sql);
  const { backup } = await source.call();
  const { serializeBackup, parseBackup } = await import('../src/core/backup-file.js');
  const calculator = { f: { lump: '900' }, s: { save: true }, stages: [{ from: 2, amt: '300' }] };
  for (const format of ['json','csv']) {
    const text = serializeBackup({ backup, calculator }, format);
    assert.deepEqual(parseBackup(text), { backup, calculator });
    assert.throws(() => parseBackup(text.slice(0, -12)));
  }
  assert.throws(() => parseBackup(JSON.stringify({ backup, calculator: { ...calculator, stages: [{}] } })));
  assert.throws(() => parseBackup('symbol,amount\nQQQ,100'));
});

test('snapshots survive both file formats; matching baselines merge months without overwriting', async () => {
  const { parseBackup,serializeBackup,planSnapshotRestore } = await import('../src/core/backup-file.js');
  const { backup } = await fixture().call();
  const base={start:'2025-01-10',initial:20,monthly:10,annualPct:5};
  const jan={day:base.start,value:20,source:'月末快照'};
  const local={...base,observations:[jan]};
  const extra={day:'2025-03-10',value:70,source:'交易所行情'};
  const imported={...base,observations:[{...jan,value:99},extra]};
  for(const format of ['json','csv']){
    const parsed=parseBackup(serializeBackup({backup,calculator:null,snapshots:imported},format));
    assert.deepEqual(parsed.snapshots,imported);
    assert.deepEqual(planSnapshotRestore(local,parsed.snapshots).next.observations,[jan,extra]);
  }
  assert.equal(planSnapshotRestore({...local,monthly:11},imported).conflict,true);
  assert.throws(()=>serializeBackup({backup,calculator:null,snapshots:{...local,observations:[extra]}},'json'));
});
