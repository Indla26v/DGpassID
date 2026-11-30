-- Project 1: three new Zone 4 (Traffic) sectors from the Phase-I draft scheme of 28-11-2026, 23-00 (.docx):
--   Sector 17  IISER to Garuda Circle via Marrigunta Junction, Karakambadi Road (Route-1)       (force allotted in Sectors I-V & VII-X)
--   Sector 18  IISER to Tirumala via Collector Office, Tanapalli, Nandi Circle & Garuda Circle (Route-2)  (same)
--   Sector 19  Route Clearance Parties: SI 2, PC 40 = 42
-- Zone 4 goes from 357 to 399. The document lists no duty points for them. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO project_sectors (project_id, zone_number, sector_number, sub_sector, name, sort, allocation, requirement) VALUES
  (1, 4, 'Sector 17', '', 'IISER to Garuda Circle via Marrigunta Junction, Karakambadi Road (Route-1)', 16, NULL, NULL),
  (1, 4, 'Sector 18', '', 'IISER to Tirumala via Collector Office, Tanapalli, Nandi Circle & Garuda Circle (Route-2)', 17, NULL, NULL),
  (1, 4, 'Sector 19', '', 'Route Clearance Parties', 18, 42, '{"SI": 2, "PC": 40}')
ON CONFLICT (project_id, zone_number, sector_number, sub_sector)
DO UPDATE SET name = EXCLUDED.name, sort = EXCLUDED.sort, allocation = EXCLUDED.allocation, requirement = EXCLUDED.requirement;

UPDATE project_zones SET total_allocation = 399 WHERE project_id = 1 AND number = 4;

UPDATE projects SET scheme_version = scheme_version + 1, updated_at = NOW() WHERE id = 1;

COMMIT;
