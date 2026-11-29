-- Authority signatures saved by zone / sector logins. A login's signature is printed on the duty passports and police
-- ID cards of officers in its areas (its most specific area wins; else the SP's signature is used).
-- Kept out of app_users so sign-in lookups stay small. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS zone_signatures (
  user_id uuid PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
  signature_url text NOT NULL,
  name varchar(255) NOT NULL,
  title varchar(255) NOT NULL DEFAULT '',
  preset jsonb,
  updated_at timestamptz NOT NULL DEFAULT NOW()
);

COMMIT;
