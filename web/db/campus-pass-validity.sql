-- Optional validity dates for campus duty IDs in the web app. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE passes
  ADD COLUMN IF NOT EXISTS valid_from_override date,
  ADD COLUMN IF NOT EXISTS valid_to_override date;

COMMIT;
