ALTER TABLE plan_executions ADD COLUMN nav_date TEXT;
CREATE INDEX IF NOT EXISTS plan_executions_pending_nav ON plan_executions(unit_price, nav_date);
