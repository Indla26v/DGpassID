-- Project 1: Zone 5 Accommodations/Stay Places as in the Phase-I draft scheme of 28-11-2026, 21 HRS.
-- The scheme has two sectors with duty points and NO sub-sectors:
--   Sector 1 ICI & SV AG Alumni Guest Houses: Indian Culinary Institute, SV AG College Alumni Home (already points).
--   Sector 2 Hotels and Homestays: 9 points (already points).
-- The 13 sub-sectors left in Sector 2 from an earlier list (ICI, SVAC, TAAJ ... OTHERS) are removed. Officers posted
-- to one of them stay in the zone: on the matching duty point where the scheme has one, otherwise in Sector 2 without
-- a point. Local officers and sub-sector incharges of those sub-sectors move to the sector. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TEMP TABLE zone5_moves (sub_sector text PRIMARY KEY, sector text NOT NULL, point_code text) ON COMMIT DROP;
INSERT INTO zone5_moves VALUES
  ('ICI', 'Sector 1', 'Z5-S1-01'),
  ('SVAC', 'Sector 1', 'Z5-S1-02'),
  ('TAAJ', 'Sector 2', 'Z5-S2-03'),
  ('MARRIOT', 'Sector 2', 'Z5-S2-04'),
  ('LEMON TREE', 'Sector 2', 'Z5-S2-05'),
  ('GRAND RIDGE', 'Sector 2', 'Z5-S2-06'),
  ('REGENTA', 'Sector 2', 'Z5-S2-07'),
  ('MARASA SAROVAR', 'Sector 2', NULL),
  ('BLISS', 'Sector 2', NULL),
  ('FORTUNE KENCES', 'Sector 2', NULL),
  ('PAI VAISROY', 'Sector 2', NULL),
  ('RAJ PARK', 'Sector 2', NULL),
  ('OTHERS', 'Sector 2', NULL);

-- Officers: sector, sector name and (where the scheme has one) the hotel's duty point.
UPDATE passes p
   SET police_sector_number = m.sector,
       police_sector_name = s.name,
       police_custom_sector = NULL,
       police_point_code = m.point_code,
       police_point_name = d.name,
       updated_at = NOW()
  FROM zone5_moves m
  JOIN project_sectors s ON s.project_id = 1 AND s.zone_number = 5 AND s.sector_number = m.sector AND s.sub_sector = ''
  LEFT JOIN project_duty_points d ON d.project_id = 1 AND d.code = m.point_code
 WHERE p.project_id = 1 AND p.pass_type = 'POLICE_FORCE' AND p.police_zone = 'Accommodations/Stay Places'
   AND p.police_sector_number = 'Sector 2' AND p.police_sector_name = m.sub_sector;

-- Local officers of a removed sub-sector become local officers of its sector.
INSERT INTO deployment_local_officers (zone, sector, sub_sector, pass_id, assigned_by, assigned_at, project_id)
SELECT l.zone, m.sector, '', l.pass_id, l.assigned_by, l.assigned_at, l.project_id
  FROM deployment_local_officers l JOIN zone5_moves m ON m.sub_sector = l.sub_sector
 WHERE l.zone = 'Accommodations/Stay Places' AND l.sector = 'Sector 2'
ON CONFLICT DO NOTHING;
DELETE FROM deployment_local_officers l USING zone5_moves m
 WHERE l.zone = 'Accommodations/Stay Places' AND l.sector = 'Sector 2' AND l.sub_sector = m.sub_sector;

-- Sub-sector incharges of removed sub-sectors (the sector incharge is kept).
DELETE FROM deployment_incharges i USING zone5_moves m
 WHERE i.zone = 'Accommodations/Stay Places' AND i.sector = 'Sector 2' AND i.sub_sector = m.sub_sector;

-- Duty points never belonged to these sub-sectors; remove the sub-sectors themselves.
DELETE FROM project_sectors s USING zone5_moves m
 WHERE s.project_id = 1 AND s.zone_number = 5 AND s.sector_number = 'Sector 2' AND s.sub_sector = m.sub_sector;

UPDATE projects SET scheme_version = scheme_version + 1, updated_at = NOW() WHERE id = 1;

COMMIT;
