-- Projects: each bandobast event (conference, visit, festival) is a project with its own scheme
-- (zones, sectors, sub-sectors, duty points, rank-wise allotment), personnel, postings, incharges,
-- duty instructions and messages. The data that existed before this migration becomes project 1.
-- Safe to run more than once. Run db/seed/project-1-scheme.sql after it to load project 1's scheme.

BEGIN;

CREATE TABLE IF NOT EXISTS projects (
  id                    SERIAL PRIMARY KEY,
  name                  VARCHAR(200) NOT NULL,
  short_name            VARCHAR(80),
  venue                 VARCHAR(200),
  valid_from            DATE,
  valid_to              DATE,
  signatory_designation VARCHAR(200),
  status                VARCHAR(16) NOT NULL DEFAULT 'ONGOING' CHECK (status IN ('ONGOING', 'COMPLETED')),
  scheme_file           VARCHAR(255),
  scheme_uploaded_at    TIMESTAMPTZ,
  created_by            VARCHAR(255),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at          TIMESTAMPTZ,
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Bumped whenever the scheme or its added duty points change, so every server instance reloads its cached copy.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS scheme_version INTEGER NOT NULL DEFAULT 1;

INSERT INTO projects (id, name, short_name, venue, valid_from, valid_to, signatory_designation, created_by)
VALUES (1, '61st All India Conference of DGPs & IGPs 2026', 'DGPs/IGPs Conference 2026', 'IISER Tirupati',
        '2026-11-27', '2026-12-02', 'Superintendent of Police, Tirupati District.', 'migration')
ON CONFLICT (id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('projects', 'id'), GREATEST((SELECT MAX(id) FROM projects), 1));

-- Scheme: zones, then sectors and sub-sectors (sub_sector = '' is the sector itself), then duty points.
CREATE TABLE IF NOT EXISTS project_zones (
  project_id       INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number           INTEGER NOT NULL,
  name             VARCHAR(120) NOT NULL,
  subtitle         VARCHAR(255),
  total_allocation INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, number)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_project_zones_name ON project_zones (project_id, name);

CREATE TABLE IF NOT EXISTS project_sectors (
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  zone_number   INTEGER NOT NULL,
  sector_number VARCHAR(60) NOT NULL,
  sub_sector    VARCHAR(255) NOT NULL DEFAULT '',
  name          VARCHAR(255) NOT NULL,
  sort          INTEGER NOT NULL DEFAULT 0,
  allocation    INTEGER,
  requirement   JSONB,
  PRIMARY KEY (project_id, zone_number, sector_number, sub_sector),
  FOREIGN KEY (project_id, zone_number) REFERENCES project_zones(project_id, number) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS project_duty_points (
  project_id    INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code          VARCHAR(32) NOT NULL,
  zone_number   INTEGER NOT NULL,
  sector_number VARCHAR(60) NOT NULL,
  sub_sector    VARCHAR(255) NOT NULL DEFAULT '',
  name          VARCHAR(255) NOT NULL,
  sort          INTEGER NOT NULL DEFAULT 0,
  requirement   JSONB,
  PRIMARY KEY (project_id, code)
);
CREATE INDEX IF NOT EXISTS idx_project_duty_points_place ON project_duty_points (project_id, zone_number, sector_number, sub_sector, sort);

-- Every per-event table gets project_id; what is there now belongs to project 1.
ALTER TABLE passes ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE passes SET project_id = 1 WHERE pass_type = 'POLICE_FORCE' AND project_id IS NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_passes_police_project') THEN
    ALTER TABLE passes ADD CONSTRAINT chk_passes_police_project CHECK (pass_type <> 'POLICE_FORCE' OR project_id IS NOT NULL);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_passes_project_zone ON passes (project_id, police_zone, police_sector_number) WHERE pass_type = 'POLICE_FORCE';

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE app_users SET project_id = 1 WHERE role IN ('POLICE_PRINT', 'BANDOBAST_OFFICER') AND project_id IS NULL;

ALTER TABLE deployment_batches ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE deployment_batches SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE deployment_batches ALTER COLUMN project_id SET NOT NULL;

ALTER TABLE duty_instructions ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE duty_instructions SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE duty_instructions ALTER COLUMN project_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS idx_duty_instructions_project ON duty_instructions (project_id, created_at DESC);

ALTER TABLE message_campaigns ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE message_campaigns SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE message_campaigns ALTER COLUMN project_id SET NOT NULL;

-- Tables keyed by zone / sector: the key now includes the project.
ALTER TABLE deployment_incharges ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE deployment_incharges SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE deployment_incharges ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE deployment_incharges DROP CONSTRAINT IF EXISTS deployment_incharges_pkey;
ALTER TABLE deployment_incharges ADD CONSTRAINT deployment_incharges_pkey PRIMARY KEY (project_id, zone, sector, sub_sector, position);

ALTER TABLE deployment_local_officers ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE deployment_local_officers SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE deployment_local_officers ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE deployment_local_officers DROP CONSTRAINT IF EXISTS deployment_local_officers_pkey;
ALTER TABLE deployment_local_officers ADD CONSTRAINT deployment_local_officers_pkey PRIMARY KEY (project_id, zone, sector, sub_sector, pass_id);

ALTER TABLE custom_duty_points ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE custom_duty_points SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE custom_duty_points ALTER COLUMN project_id SET NOT NULL;
ALTER TABLE custom_duty_points DROP CONSTRAINT IF EXISTS custom_duty_points_pkey;
ALTER TABLE custom_duty_points ADD CONSTRAINT custom_duty_points_pkey PRIMARY KEY (project_id, code);
DROP INDEX IF EXISTS uq_custom_duty_points_place_name;
CREATE UNIQUE INDEX IF NOT EXISTS uq_custom_duty_points_place_name
  ON custom_duty_points (project_id, zone, sector, sub_sector, LOWER(BTRIM(name)));

ALTER TABLE zone_briefings ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE zone_briefings SET project_id = 1 WHERE project_id IS NULL;
ALTER TABLE zone_briefings ALTER COLUMN project_id SET NOT NULL;
DROP INDEX IF EXISTS uq_zone_briefings_zone_sector;
CREATE UNIQUE INDEX IF NOT EXISTS uq_zone_briefings_zone_sector ON zone_briefings (project_id, zone, COALESCE(sector, ''));

-- The SMS event name and dates are per project now (keys end in :p<project id>); keep project 1's.
INSERT INTO conference_configs (key, value, description)
SELECT key || ':p1', value, description FROM conference_configs WHERE key IN ('msg_event_name', 'msg_event_dates')
ON CONFLICT (key) DO NOTHING;

-- Import history and other police audit entries carry the project they belong to.
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS project_id INTEGER REFERENCES projects(id);
UPDATE audit_logs SET project_id = 1 WHERE project_id IS NULL AND action IN ('POLICE_PERSONNEL_IMPORT');

COMMIT;
