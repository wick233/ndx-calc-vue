ALTER TABLE plan_executions ADD COLUMN side TEXT NOT NULL DEFAULT 'buy';
ALTER TABLE plans ADD COLUMN dip_threshold REAL;
ALTER TABLE plans ADD COLUMN dip_multiplier REAL;
