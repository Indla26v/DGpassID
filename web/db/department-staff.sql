-- Staff of other departments (Revenue, R&B, Medical, Fire, IB ...) working during the bandobast, managed in their own
-- "Departments" tab. Kept apart from passes so no police screen, count or scheme total ever includes them.
-- The zone / sector posting is optional. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS department_staff (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           integer NOT NULL REFERENCES projects(id),
  pass_number          varchar(64) NOT NULL,
  full_name            varchar(255) NOT NULL,
  department           varchar(120) NOT NULL,
  office               varchar(255),
  designation          varchar(120),
  employee_id          varchar(64),
  mobile_number        varchar(20) NOT NULL DEFAULT '',
  govt_id_number       varchar(20) NOT NULL DEFAULT '',
  photo_url            text,
  police_zone          varchar(255),
  police_sector_number varchar(64),
  police_sector_name   varchar(255),
  police_point_code    varchar(64),
  police_point_name    varchar(255),
  status               varchar(20) NOT NULL DEFAULT 'READY_TO_PRINT'
                         CHECK (status IN ('READY_TO_PRINT', 'PRINTED', 'ISSUED', 'REVOKED')),
  printed_count        integer NOT NULL DEFAULT 0,
  last_printed_at      timestamptz,
  verification_token   varchar(128) NOT NULL UNIQUE,
  qr_payload           text NOT NULL DEFAULT '',
  created_by           varchar(128),
  created_at           timestamptz NOT NULL DEFAULT NOW(),
  updated_at           timestamptz NOT NULL DEFAULT NOW()
);

ALTER TABLE department_staff ADD COLUMN IF NOT EXISTS district varchar(120);

CREATE UNIQUE INDEX IF NOT EXISTS uq_department_staff_pass_number ON department_staff (project_id, pass_number);
CREATE UNIQUE INDEX IF NOT EXISTS uq_department_staff_aadhaar ON department_staff (project_id, govt_id_number) WHERE govt_id_number <> '';
CREATE INDEX IF NOT EXISTS idx_department_staff_department ON department_staff (project_id, department);
CREATE INDEX IF NOT EXISTS idx_department_staff_posting ON department_staff (project_id, police_zone, police_sector_number);

-- Departments the SP added to the standard list (Revenue, R&B ... IB, Others), per project.
CREATE TABLE IF NOT EXISTS department_staff_departments (
  project_id integer NOT NULL REFERENCES projects(id),
  name       varchar(120) NOT NULL,
  created_by varchar(128),
  created_at timestamptz NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, name)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_department_staff_departments_name ON department_staff_departments (project_id, LOWER(name));

COMMIT;
