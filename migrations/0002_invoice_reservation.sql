-- Atomic per-invoice reservation: at most one attempt may be broadcast for an invoice at a time.
ALTER TABLE invoices ADD COLUMN reserved_attempt_id TEXT;
CREATE INDEX idx_invoices_reserved ON invoices(reserved_attempt_id);
