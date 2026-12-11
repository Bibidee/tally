-- Savings goals and gap alerts. Non-binding planning records: nothing here locks funds, restricts spending or triggers a transaction.
CREATE TABLE goals (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  target_minor TEXT NOT NULL,                -- fiat minor units (x100) of `currency`
  currency TEXT NOT NULL,
  deadline TEXT NOT NULL,                    -- ISO date
  priority INTEGER NOT NULL DEFAULT 3 CHECK (priority BETWEEN 1 AND 5),
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','completed','archived')),
  completed_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_goals_user ON goals(user_id, state);

-- earmarks are editable planning records, never locks
CREATE TABLE goal_allocations (
  goal_id TEXT NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
  mint TEXT NOT NULL,
  amount_base TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (goal_id, mint)
);

-- one row per (user, dedupe_key): an alert is raised once, updated in place, resolved when coverage recovers, and reopened if it returns
CREATE TABLE plan_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('underfunded','deadline','declining','buffer')),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('bill','goal','plan')),
  subject_id TEXT,
  severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data_json TEXT,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','resolved')),
  raised_count INTEGER NOT NULL DEFAULT 1,
  notification_id TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_reason TEXT,
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX idx_plan_alerts_user ON plan_alerts(user_id, state);

-- last reliably observed coverage per subject: lets "previously covered, now underfunded" be told apart from "never covered"
CREATE TABLE plan_baselines (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject_key TEXT NOT NULL,                 -- 'bill:<id>' | 'goal:<id>'
  status TEXT NOT NULL,
  ref_ratio_bps INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, subject_key)
);

-- scheduled monitoring rotation (bounded work per cron tick, fair across users)
CREATE TABLE plan_monitor (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_checked_at TEXT NOT NULL,
  last_result TEXT
);

-- gap alerts reuse the existing in-app notification system
ALTER TABLE notification_events ADD COLUMN dedupe_key TEXT;
ALTER TABLE notification_events ADD COLUMN resolved_at TEXT;
