-- Project 1 (61st DGPs/IGPs Conference): add Sector 4 "Reserve Force" to Zone 7 (Contingency Plan).
-- Zone 7 had Sectors 1-3 only. One duty point, Z7-S4-01 "Reserve Force", so officers can be placed there
-- from Deployment -> Duty Points. No strength is set for the sector yet. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO project_sectors (project_id, zone_number, sector_number, sub_sector, name, sort, allocation, requirement)
SELECT 1, 7, 'Sector 4', '', 'Reserve Force', 3, NULL, NULL
 WHERE NOT EXISTS (SELECT 1 FROM project_sectors
                    WHERE project_id = 1 AND zone_number = 7 AND sector_number = 'Sector 4' AND sub_sector = '');

INSERT INTO project_duty_points (project_id, code, zone_number, sector_number, sub_sector, name, sort)
SELECT 1, 'Z7-S4-01', 7, 'Sector 4', '', 'Reserve Force', 1
 WHERE NOT EXISTS (SELECT 1 FROM project_duty_points WHERE project_id = 1 AND code = 'Z7-S4-01');

UPDATE projects SET scheme_version = scheme_version + 1, updated_at = NOW() WHERE id = 1;
COMMIT;
