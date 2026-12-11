-- On-demand "Check conversion value" results. A result is only valid for the exact balance it was measured on and for a short time,
-- so a stale quote can never be shown for a changed holding. Rows are disposable; pruned on write.
CREATE TABLE conversion_checks (
  address TEXT NOT NULL,
  mint TEXT NOT NULL,
  balance_base TEXT NOT NULL,
  out_base TEXT,              -- executable USDC proceeds (enforced minimum output) when a route was found
  error_kind TEXT,            -- 'no_route' | 'temporary' when no quote could be produced
  error_detail TEXT,
  checked_at TEXT NOT NULL,
  PRIMARY KEY (address, mint)
);
CREATE INDEX idx_conversion_checks_at ON conversion_checks(checked_at);
