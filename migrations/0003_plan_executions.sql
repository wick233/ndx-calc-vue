CREATE TABLE plan_executions (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  executed_at INTEGER NOT NULL
);
CREATE INDEX plan_executions_plan ON plan_executions(plan_id, executed_at DESC);
