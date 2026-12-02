-- Time-limited project logins (e.g. the SP gives the ASP Tirumala admin access to one event from its first to last
-- day) and per-project audit logs. Safe to run again.
--
-- app_users.access_valid_from / access_valid_to: the login works from the first instant to (not including) the second;
-- NULL means no limit. The app checks them on every request, so access ends on its own.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS access_valid_from timestamptz;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS access_valid_to timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_app_users_access_window') THEN
    ALTER TABLE app_users ADD CONSTRAINT chk_app_users_access_window
      CHECK (access_valid_from IS NULL OR access_valid_to IS NULL OR access_valid_from < access_valid_to);
  END IF;
END $$;

-- Audit entries from before projects were tracked on every entry: police, deployment, scheme and messaging work
-- belongs to project 1 (the only project then). Sign-ins, account and campus entries stay shared (NULL).
UPDATE audit_logs a SET project_id = 1
 WHERE a.project_id IS NULL
   AND EXISTS (SELECT 1 FROM projects WHERE id = 1)
   AND (a.action LIKE 'POLICE%' OR a.action LIKE 'DEPLOYMENT%' OR a.action LIKE 'DUTY%' OR a.action LIKE 'INSTRUCTION%'
        OR a.action LIKE 'MESSAGE%' OR a.action LIKE 'SCHEME%' OR a.action LIKE 'ZONE%' OR a.action LIKE 'INCHARGE%'
        OR a.action LIKE 'DEPARTMENT_STAFF%' OR a.action LIKE 'LOCAL_OFFICER%' OR a.action LIKE 'SMS%'
        OR a.action LIKE 'WHATSAPP%' OR a.action LIKE 'PROJECT_SCHEME%'
        OR EXISTS (SELECT 1 FROM passes p WHERE p.id = a.pass_id AND p.pass_type = 'POLICE_FORCE' AND p.project_id = 1));

CREATE INDEX IF NOT EXISTS idx_audit_logs_project_created ON audit_logs (project_id, created_at DESC);

COMMIT;
