CREATE TABLE IF NOT EXISTS goal_settings (
  id TEXT PRIMARY KEY,
  target_monthly_income REAL NOT NULL,
  swr_pct REAL NOT NULL,
  expected_annual_return_pct REAL NOT NULL,
  fee_pct REAL NOT NULL,
  inflation_pct REAL NOT NULL DEFAULT 0,
  ndx_weight_pct REAL NOT NULL,
  spx_weight_pct REAL NOT NULL,
  target_years INTEGER NOT NULL,
  manual_capital REAL NOT NULL DEFAULT 0,
  manual_monthly_contribution REAL NOT NULL DEFAULT 4000,
  updated_at INTEGER NOT NULL
);
