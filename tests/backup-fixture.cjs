const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

function fixture() {
  const sql = new DatabaseSync(':memory:');
  const migrations = path.resolve(__dirname, '../migrations');
  for (const name of fs.readdirSync(migrations).filter(x => x.endsWith('.sql')).sort()) {
    sql.exec(fs.readFileSync(path.join(migrations, name), 'utf8'));
  }
  const db = {
    prepare: query => ({ bind: (...args) => () => ({ results: sql.prepare(query).all(...args) }) }),
    async batch(statements) {
      sql.exec('BEGIN');
      try {
        const result = statements.map(fn => fn());
        sql.exec('COMMIT');
        return result;
      } catch (e) { sql.exec('ROLLBACK'); throw e; }
    },
  };
  const origin = 'https://plans.example.com';
  async function call(action = '', body, user = '42', auth = true) {
    const { handlePlans } = await import('../server/plans-api.js');
    const request = new Request(origin + '/api/plans/backup' + action, {
      method: body ? 'POST' : 'GET', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const response = await handlePlans(request, { PLANS_ORIGIN: origin, GITHUB_ALLOWED_USER_ID: user,
      GITHUB_CLIENT_ID: 'test', GITHUB_CLIENT_SECRET: 'test-only', PLANS_DB: db }, { authenticate: async () => auth });
    return { status: response.status, ...await response.json() };
  }
  return { sql, call };
}

function seed(sql) {
  const id = crypto.randomUUID();
  sql.prepare(`INSERT INTO plans (id,symbol,amount,currency,frequency,day,time,active,created_at,claim,notify_quote)
    VALUES (?, 'QQQ',100,'USD','daily',1,'09:00',1,123,'private',0)`).run(id);
  for (let i = 0; i < 201; i++) sql.prepare(`INSERT INTO plan_executions
    (id,plan_id,symbol,amount,currency,executed_at,note,side,unit_price,shares)
    VALUES (?,?, 'QQQ',100,'USD',1700000000000,?,'sell',50,2)`).run(crypto.randomUUID(), id, '=1+1,"备注"\n');
  sql.exec(`INSERT INTO top100_watchlist VALUES ('QQQ',1);
    INSERT INTO goal_settings VALUES ('default',5000,4,8,0.1,2,60,30,10,100,200,123,300)`);
}

module.exports = { fixture, seed };
