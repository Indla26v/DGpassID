-- Project 1 (61st DGPs/IGPs Conference): Zone 8 Security Component from the revised Phase-I draft scheme
-- of 28-11-2026, 21 HRS. Zones 1-7 are unchanged in that document.
--   * Zone total 2824 -> 2856; Sector 1 (AR component) 1801 -> 1833 with the new rank breakdown.
--   * Rank-wise strength for each Sector 1 group; APSP is now 19 platoons and the Special Party 27 @ 10.
--   * Full names for duty points that were cut short, and the 10 supervising officer posts.
-- No officer, incharge or local officer was posted in Zone 8 when this was written; postings that use a renamed
-- group are moved with it. Safe to run again.
BEGIN;
SET LOCAL lock_timeout = '5s';

UPDATE project_zones SET total_allocation = 2856 WHERE project_id = 1 AND number = 8;

UPDATE project_sectors
   SET allocation = 1833,
       requirement = '{"Addl. SP": 7, "DSP": 22, "CI": 119, "SI": 215, "ASI/HC": 127, "PC": 1343}'::jsonb
 WHERE project_id = 1 AND zone_number = 8 AND sector_number = 'Sector 1' AND sub_sector = '';

-- Renamed groups (the name is also the sub-sector key, so postings move with it).
UPDATE passes SET police_sector_name = 'Special Party (27 @ 10 each)'
 WHERE project_id = 1 AND police_zone = 'Security Component' AND police_sector_number = 'Sector 1' AND police_sector_name = 'Special Party (30 @ 10 each)';
UPDATE passes SET police_sector_name = 'APSP (19 Platoons) - (Guard duties)'
 WHERE project_id = 1 AND police_zone = 'Security Component' AND police_sector_number = 'Sector 1' AND police_sector_name = 'APSP (15 Platoons) - (Guard duties)';
UPDATE project_sectors SET sub_sector = 'Special Party (27 @ 10 each)', name = 'Special Party (27 @ 10 each)'
 WHERE project_id = 1 AND zone_number = 8 AND sector_number = 'Sector 1' AND sub_sector = 'Special Party (30 @ 10 each)';
UPDATE project_sectors SET sub_sector = 'APSP (19 Platoons) - (Guard duties)', name = 'APSP (19 Platoons) - (Guard duties)'
 WHERE project_id = 1 AND zone_number = 8 AND sector_number = 'Sector 1' AND sub_sector = 'APSP (15 Platoons) - (Guard duties)';

-- Rank-wise strength per group.
UPDATE project_sectors s SET requirement = v.req::jsonb
  FROM (VALUES
    ('Convoy Officers - Civil component', '{"DSP": 1, "CI": 5, "SI": 22}'),
    ('Liaison officers', '{"CI": 69, "SI": 87, "ASI/HC": 28, "PC": 115}'),
    ('Special Party (27 @ 10 each)', '{"PC": 270}'),
    ('APSP (19 Platoons) - (Guard duties)', '{"SI": 19, "ASI/HC": 49, "PC": 331}'),
    ('OCTOPUS Teams (04 Teams) - (QRT)', '{"DSP": 4, "CI": 8, "SI": 20, "PC": 100}'),
    ('Greyhounds (06 Units) - (Area Domination)', '{"CI": 6, "SI": 18, "PC": 132}'),
    ('CPT/APT Teams (10) - SSG/ISW (VIP Security)', '{"CI": 10, "PC": 150}')
  ) AS v(sub, req)
 WHERE s.project_id = 1 AND s.zone_number = 8 AND s.sector_number = 'Sector 1' AND s.sub_sector = v.sub;

-- Duty point names in full (as in the scheme), on the points and on any officer posted to them.
CREATE TEMP TABLE zone8_point_names (code text PRIMARY KEY, name text NOT NULL, sort int) ON COMMIT DROP;
INSERT INTO zone8_point_names VALUES
  ('Z8-S1-A-02', 'Contingency convoy', NULL),
  ('Z8-S1-D-01', 'Convoy (Including PSOs)', NULL),
  ('Z8-S1-H-01', 'Convoy (Including PSOs)', NULL),
  ('Z8-S1-I-01', 'Hon''ble Minister of Central and State (10) (Escorts & PSOs)', NULL),
  ('Z8-S1-I-02', 'Hon''ble DGP of AP, Other State DGPs and Other Wings Director (Pilot, Escorts, PSOs)', NULL),
  ('Z8-S1-X2-01', 'Liaison officers to Delegates/Senior Police officers', NULL),
  ('Z8-S1-X18-02', 'Hon''ble PM''s Place of Stay at IISER', NULL),
  ('Z8-S1-X18-03', 'IISER Entry & Exit (03 Guards 1+4)', NULL),
  ('Z8-S1-X18-04', 'Guard at IISER, Meeting Place', NULL),
  ('Z8-S1-X18-05', 'Guard at Coliseum', NULL),
  ('Z8-S1-X18-09', 'IIT Entry & Exit (02 Guards 1+4)', NULL),
  ('Z8-S1-X18-15', 'Fortune Grand Ridge', NULL),
  ('Z8-S1-X18-18', 'Tirumala-06 Guards (Padmavathi GH, Gayatri nilayam GH, Srikrishna, Sri Rachana rest house, Sri Bagya GH, Saranam GH)', NULL),
  -- Supervising officers, in the scheme's order (1, 5, 6, 8 and 9 already exist under other names).
  ('Z8-S1-X20-01', 'Supervising Officers at IISER', 1),
  ('Z8-S1-X20-02', 'ICI other VIP Residency Security', 5),
  ('Z8-S1-X20-03', 'SV Alumni GH', 6),
  ('Z8-S1-X20-04', 'Static Rope Parties at Airport, and TML', 8),
  ('Z8-S1-X20-05', 'Area Patrolling-04 (IISER Staff Quarters, IIT, ICI, SV Alumni)', 9);
UPDATE project_duty_points p SET name = n.name, sort = COALESCE(n.sort, p.sort)
  FROM zone8_point_names n WHERE p.project_id = 1 AND p.code = n.code;
UPDATE passes p SET police_point_name = n.name
  FROM zone8_point_names n WHERE p.project_id = 1 AND p.police_point_code = n.code;

INSERT INTO project_duty_points (project_id, code, zone_number, sector_number, sub_sector, name, sort)
SELECT 1, v.code, 8, 'Sector 1', 'Supervising Officers', v.name, v.sort
  FROM (VALUES
    ('Z8-S1-X20-06', 'Supervising Officers at IIT', 2),
    ('Z8-S1-X20-07', 'Supervising Officers of Greyhounds, Octopus & Special Party', 3),
    ('Z8-S1-X20-08', 'Supervising Officers of BD Team', 4),
    ('Z8-S1-X20-09', 'Supervising Officers for Area Dominations (Airport, Enroute, Up & Down Ghat Road & Tirumala)', 7),
    ('Z8-S1-X20-10', 'MT Supporting Officers & staff', 10)
  ) AS v(code, name, sort)
 WHERE NOT EXISTS (SELECT 1 FROM project_duty_points p WHERE p.project_id = 1 AND p.code = v.code);

-- Screens reload the scheme when its version changes.
UPDATE projects SET scheme_version = scheme_version + 1, updated_at = NOW() WHERE id = 1;

COMMIT;
