-- Project 1: new Sector 4 "Food Committee" in Zone 6 (ICCC, Sub-Controls & Essentials), from the Phase-I draft
-- scheme of 28-11-2026 21 HRS (.docx). Strength: DSP 1, CI 8, SI 21, ASI/HC 10, PC 34, HG 44 = 118 (the document prints
-- CI 6, but its row total 118 and Zone 6 CI total 54 both need CI 8); the zone goes
-- from 506 to 624. The document gives no duty points for it yet (add them in Duty Points). Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

INSERT INTO project_sectors (project_id, zone_number, sector_number, sub_sector, name, sort, allocation, requirement)
VALUES (1, 6, 'Sector 4', '', 'Food Committee', 3, 118, '{"DSP": 1, "CI": 8, "SI": 21, "ASI/HC": 10, "PC": 34, "HG": 44}')
ON CONFLICT (project_id, zone_number, sector_number, sub_sector)
DO UPDATE SET name = EXCLUDED.name, allocation = EXCLUDED.allocation, requirement = EXCLUDED.requirement;

UPDATE project_zones SET total_allocation = 624 WHERE project_id = 1 AND number = 6;

UPDATE projects SET scheme_version = scheme_version + 1, updated_at = NOW() WHERE id = 1;

COMMIT;
