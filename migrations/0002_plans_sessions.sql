CREATE TABLE IF NOT EXISTS plans_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  github_user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS plans_sessions_expiry ON plans_sessions(expires_at);
