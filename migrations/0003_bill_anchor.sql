-- Recurring bills advance their due date when marked paid. The original anchor date is kept so month-end clamping never drifts
-- (31 Jan -> 28 Feb -> 31 Mar, not 28 Mar).
ALTER TABLE bills ADD COLUMN anchor_date TEXT;
UPDATE bills SET anchor_date = due_date WHERE anchor_date IS NULL;
