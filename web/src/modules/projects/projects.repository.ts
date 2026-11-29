/**
 * Projects (one per bandobast event) and their schemes.
 */
import type { PoolClient } from 'pg';
import { query } from '@/infrastructure/db/pool';
import {
  requirementKey, type DutyPoint, type PoliceZoneItem, type ProjectInfo, type ProjectStatus, type RankRequirement, type SchemeData,
} from '@/core/domain/scheme';

interface ProjectRow {
  id: number; name: string; short_name: string | null; venue: string | null; valid_from: string | null; valid_to: string | null;
  signatory_designation: string | null; status: ProjectStatus; scheme_file: string | null; scheme_uploaded_at: Date | null;
  scheme_version: number; created_at: Date; completed_at: Date | null;
}

const PROJECT_COLUMNS = `id, name, short_name, venue, valid_from::text AS valid_from, valid_to::text AS valid_to, signatory_designation,
  status, scheme_file, scheme_uploaded_at, scheme_version, created_at, completed_at`;

export const toProjectInfo = (row: ProjectRow): ProjectInfo => ({
  id: row.id, name: row.name, shortName: row.short_name, venue: row.venue, validFrom: row.valid_from, validTo: row.valid_to,
  signatoryDesignation: row.signatory_designation, status: row.status, schemeFile: row.scheme_file,
  schemeUploadedAt: row.scheme_uploaded_at ? new Date(row.scheme_uploaded_at).toISOString() : null,
});

export async function findProjectRow(id: number): Promise<ProjectRow | null> {
  const res = await query<ProjectRow>(`SELECT ${PROJECT_COLUMNS} FROM projects WHERE id = $1`, [id]);
  return res.rows[0] ?? null;
}

/** Newest ongoing project, else the newest project; null when none exist. */
export async function defaultProjectRow(): Promise<ProjectRow | null> {
  const res = await query<ProjectRow>(
    `SELECT ${PROJECT_COLUMNS} FROM projects ORDER BY (status = 'ONGOING') DESC, created_at DESC, id DESC LIMIT 1`);
  return res.rows[0] ?? null;
}

/* ------------------------------------------------------------------ */
/* Scheme loading (cached per project and scheme_version)              */
/* ------------------------------------------------------------------ */

const schemeCache = new Map<number, { version: number; data: Omit<SchemeData, 'project'> }>();

interface ZoneRow { number: number; name: string; subtitle: string | null; total_allocation: number }
interface SectorRow { zone_number: number; sector_number: string; sub_sector: string; name: string; allocation: number | null; requirement: RankRequirement | null }
interface PointRow { code: string; zone_number: number; sector_number: string; sub_sector: string; name: string }
interface CustomRow { code: string; zone: string; sector: string; sub_sector: string; name: string }

async function readScheme(projectId: number): Promise<Omit<SchemeData, 'project'>> {
  const [zones, sectors, points, custom] = await Promise.all([
    query<ZoneRow>('SELECT number, name, subtitle, total_allocation FROM project_zones WHERE project_id = $1 ORDER BY number', [projectId]),
    query<SectorRow>(
      `SELECT zone_number, sector_number, sub_sector, name, allocation, requirement FROM project_sectors
        WHERE project_id = $1 ORDER BY zone_number, (sub_sector <> ''), sort, sector_number, sub_sector`, [projectId]),
    query<PointRow>(
      `SELECT p.code, p.zone_number, p.sector_number, p.sub_sector, p.name
         FROM project_duty_points p
         LEFT JOIN project_sectors s ON s.project_id = p.project_id AND s.zone_number = p.zone_number
                                    AND s.sector_number = p.sector_number AND s.sub_sector = ''
         LEFT JOIN project_sectors ss ON ss.project_id = p.project_id AND ss.zone_number = p.zone_number
                                    AND ss.sector_number = p.sector_number AND ss.sub_sector = p.sub_sector AND p.sub_sector <> ''
        WHERE p.project_id = $1
        ORDER BY p.zone_number, s.sort NULLS LAST, COALESCE(ss.sort, -1), p.sort, p.code`, [projectId]),
    query<CustomRow>(
      'SELECT code, zone, sector, sub_sector, name FROM custom_duty_points WHERE project_id = $1 ORDER BY created_at, code', [projectId]),
  ]);

  const zoneItems: PoliceZoneItem[] = zones.rows.map(row => ({
    id: `ZONE-${row.number}`, number: row.number, name: row.name, ...(row.subtitle ? { subtitle: row.subtitle } : {}),
    totalAllocation: row.total_allocation, sectors: [],
  }));
  const byNumber = new Map(zoneItems.map(zone => [zone.number, zone]));
  const requirements: Record<string, RankRequirement> = {};
  for (const row of sectors.rows) {
    const zone = byNumber.get(row.zone_number);
    if (!zone) continue;
    if (row.requirement && Object.keys(row.requirement).length) {
      requirements[requirementKey(row.zone_number, row.sector_number, row.sub_sector || null)] = row.requirement;
    }
    if (!row.sub_sector) {
      zone.sectors.push({ number: row.sector_number, name: row.name, ...(row.allocation !== null ? { allocation: row.allocation } : {}) });
    } else {
      const sector = zone.sectors.find(item => item.number === row.sector_number);
      if (sector) (sector.subSectors ??= []).push(row.sub_sector);
    }
  }
  const pointItems: DutyPoint[] = [];
  for (const row of points.rows) {
    const zone = byNumber.get(row.zone_number);
    if (zone) pointItems.push({ code: row.code, name: row.name, zone: zone.name, sectorNumber: row.sector_number, subSector: row.sub_sector || null });
  }
  for (const row of custom.rows) {
    pointItems.push({ code: row.code, name: row.name, zone: row.zone, sectorNumber: row.sector, subSector: row.sub_sector || null, custom: true });
  }
  return { zones: zoneItems, requirements, points: pointItems };
}

export async function loadSchemeData(row: ProjectRow): Promise<SchemeData> {
  const cached = schemeCache.get(row.id);
  if (cached && cached.version === row.scheme_version) return { project: toProjectInfo(row), ...cached.data };
  const data = await readScheme(row.id);
  schemeCache.set(row.id, { version: row.scheme_version, data });
  return { project: toProjectInfo(row), ...data };
}

/** Marks the scheme changed so every server instance reloads it. */
export async function bumpSchemeVersion(projectId: number, client?: PoolClient): Promise<void> {
  await query('UPDATE projects SET scheme_version = scheme_version + 1, updated_at = NOW() WHERE id = $1', [projectId], client);
  schemeCache.delete(projectId);
}

export async function audit(action: string, actorEmail: string, projectId: number, details: string, client?: PoolClient) {
  await query(
    `INSERT INTO audit_logs (action, performed_by, user_role, details, project_id) VALUES ($1, $2, 'ADMIN', $3, $4)`,
    [action, actorEmail, details, projectId], client);
}
