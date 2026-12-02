CREATE TABLE plans (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  amount REAL NOT NULL,
  currency TEXT NOT NULL,
  frequency TEXT NOT NULL,
  day INTEGER NOT NULL,
  time TEXT NOT NULL,
  active INTEGER NOT NULL,
  next_at INTEGER,
  retry_at INTEGER NOT NULL DEFAULT 0,
  claim TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX plans_due ON plans(active, next_at, retry_at);
CREATE TABLE test_ping (id INTEGER PRIMARY KEY CHECK(id = 1), retry_at INTEGER NOT NULL);
