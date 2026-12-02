/**
 * Projects (one per bandobast event) and their schemes.
 */
import type { PoolClient } from 'pg';
import { query, withTransaction } from '@/infrastructure/db/pool';
import {
  requirementKey, type DutyPoint, type PoliceZoneItem, type ProjectInfo, type ProjectStatus, type RankRequirement, type SchemeData,
} from '@/core/domain/scheme';

export class ProjectError extends Error {}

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

/* ------------------------------------------------------------------ */
/* Listing and editing projects                                        */
/* ------------------------------------------------------------------ */

export interface ProjectSummary extends ProjectInfo {
  createdAt: string;
  completedAt: string | null;
  zones: number;
  totalAllocation: number;
  dutyPoints: number;
  officers: number;
  allotted: number;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const res = await query<ProjectRow & { zones: number; total_allocation: number; duty_points: number; officers: number; allotted: number }>(
    `SELECT ${PROJECT_COLUMNS.split(',').map(col => `p.${col.trim()}`).join(', ')},
            (SELECT COUNT(*)::int FROM project_zones z WHERE z.project_id = p.id) AS zones,
            (SELECT COALESCE(SUM(total_allocation), 0)::int FROM project_zones z WHERE z.project_id = p.id) AS total_allocation,
            (SELECT COUNT(*)::int FROM project_duty_points d WHERE d.project_id = p.id) AS duty_points,
            (SELECT COUNT(*)::int FROM passes x WHERE x.project_id = p.id AND x.pass_type = 'POLICE_FORCE' AND x.status <> 'REVOKED') AS officers,
            (SELECT COUNT(*)::int FROM passes x WHERE x.project_id = p.id AND x.pass_type = 'POLICE_FORCE' AND x.status <> 'REVOKED'
                AND COALESCE(x.police_zone, '') <> '') AS allotted
       FROM projects p
      ORDER BY (p.status = 'ONGOING') DESC, p.created_at DESC, p.id DESC`);
  return res.rows.map(row => ({
    ...toProjectInfo(row),
    createdAt: new Date(row.created_at).toISOString(),
    completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
    zones: row.zones, totalAllocation: row.total_allocation, dutyPoints: row.duty_points, officers: row.officers, allotted: row.allotted,
  }));
}

export interface ProjectDetailsInput {
  name: string;
  shortName: string | null;
  venue: string | null;
  validFrom: string | null;
  validTo: string | null;
  signatoryDesignation: string | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Validates the project form; returns the cleaned values or throws ProjectError. */
export function cleanProjectDetails(body: Record<string, unknown>): ProjectDetailsInput {
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');
  const name = text(body.name, 200);
  if (name.length < 3) throw new ProjectError('Enter the project name (at least 3 characters).');
  const date = (value: unknown, label: string) => {
    const v = text(value, 10);
    if (!v) return null;
    if (!DATE.test(v) || !Number.isFinite(new Date(`${v}T00:00:00Z`).getTime())) throw new ProjectError(`${label} is not a valid date.`);
    return v;
  };
  const validFrom = date(body.validFrom, 'Valid from');
  const validTo = date(body.validTo, 'Valid to');
  if (validFrom && validTo && validTo < validFrom) throw new ProjectError('Valid to must be on or after valid from.');
  return {
    name, shortName: text(body.shortName, 80) || null, venue: text(body.venue, 200) || null, validFrom, validTo,
    signatoryDesignation: text(body.signatoryDesignation, 200) || null,
  };
}

export async function createProject(input: ProjectDetailsInput, actorEmail: string): Promise<ProjectInfo> {
  const res = await query<ProjectRow>(
    `INSERT INTO projects (name, short_name, venue, valid_from, valid_to, signatory_designation, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING ${PROJECT_COLUMNS}`,
    [input.name, input.shortName, input.venue, input.validFrom, input.validTo, input.signatoryDesignation, actorEmail]);
  await audit('PROJECT_CREATED', actorEmail, res.rows[0].id, `Project "${input.name}" created.`);
  return toProjectInfo(res.rows[0]);
}

export async function updateProject(id: number, input: ProjectDetailsInput, actorEmail: string): Promise<ProjectInfo> {
  const res = await query<ProjectRow>(
    `UPDATE projects SET name = $2, short_name = $3, venue = $4, valid_from = $5, valid_to = $6, signatory_designation = $7,
            updated_at = NOW(), scheme_version = scheme_version + 1
      WHERE id = $1 RETURNING ${PROJECT_COLUMNS}`,
    [id, input.name, input.shortName, input.venue, input.validFrom, input.validTo, input.signatoryDesignation]);
  if (!res.rows[0]) throw new ProjectError('Project not found.');
  schemeCache.delete(id);
  await audit('PROJECT_UPDATED', actorEmail, id, `Project "${input.name}" details changed.`);
  return toProjectInfo(res.rows[0]);
}

/** Completed projects become read-only and their zone / sector logins stop working; reopening undoes both. */
export async function setProjectStatus(id: number, status: ProjectStatus, actorEmail: string): Promise<ProjectInfo> {
  return withTransaction(async client => {
    const res = await client.query<ProjectRow>(
      `UPDATE projects SET status = $2::text, completed_at = CASE WHEN $2::text = 'COMPLETED' THEN NOW() ELSE NULL END,
              updated_at = NOW(), scheme_version = scheme_version + 1
        WHERE id = $1 RETURNING ${PROJECT_COLUMNS}`, [id, status]);
    if (!res.rows[0]) throw new ProjectError('Project not found.');
    if (status === 'COMPLETED') {
      // Sign out the project's logins (zone / sector, police print, project admins) now; findSessionUser refuses
      // them from here on.
      await client.query(
        `DELETE FROM app_sessions WHERE user_id IN (SELECT id FROM app_users WHERE project_id = $1
           AND role IN ('POLICE_PRINT', 'BANDOBAST_OFFICER', 'ADMIN'))`, [id]);
    }
    schemeCache.delete(id);
    await audit(status === 'COMPLETED' ? 'PROJECT_COMPLETED' : 'PROJECT_REOPENED', actorEmail, id,
      `Project "${res.rows[0].name}" ${status === 'COMPLETED' ? 'marked completed' : 'reopened'}.`, client);
    return toProjectInfo(res.rows[0]);
  });
}

export async function audit(action: string, actorEmail: string, projectId: number, details: string, client?: PoolClient) {
  await query(
    `INSERT INTO audit_logs (action, performed_by, user_role, details, project_id) VALUES ($1, $2, 'ADMIN', $3, $4)`,
    [action, actorEmail, details, projectId], client);
}
