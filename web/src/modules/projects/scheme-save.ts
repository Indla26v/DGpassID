/**
 * Saves a reviewed scheme to a project, replacing its zones, sectors, sub-sectors and duty points.
 *
 * When the project already has postings (a re-uploaded scheme):
 * - a zone with the same number keeps its officers (renamed if its name changed);
 * - a sub-sector with the same code (e.g. 1(A)) keeps its officers (renamed if needed);
 * - a duty point with the same zone, sector, sub-sector and name keeps its code and officers;
 * - officers in a zone or sector that is gone go back to Officer Selection; officers in a removed sub-sector stay in
 *   the sector; officers on a removed point stay in their sector / sub-sector without a point.
 * dryRun reports these numbers without saving.
 */
import type { PoolClient } from 'pg';
import { query, withTransaction } from '@/infrastructure/db/pool';
import { SCHEME_RANK_COLUMNS, type RankRequirement } from '@/core/domain/scheme';
import {
  requirementSum, sameRequirement, sectorRequirement, subSectorLetter, subSectorRequirement, zoneRequirement, validateDraft, type SchemeDraft, type SchemeSectorDraft, type SchemeZoneDraft,
} from '@/lib/scheme-import/scheme-tree';
import { audit, bumpSchemeVersion, ProjectError } from './projects.repository';

export interface SchemeImpact {
  zones: number;
  sectors: number;
  subSectors: number;
  points: number;
  totalStrength: number;
  /** Officers posted in this project before the change. */
  postedBefore: number;
  zonesRenamed: number;
  subSectorsRenamed: number;
  /** Officers sent back to Officer Selection because their zone or sector is gone. */
  officersUnallotted: number;
  /** Officers whose sub-sector is gone (kept in the sector). */
  officersOffSubSector: number;
  /** Officers whose duty point is gone (kept in their sector / sub-sector). */
  officersOffPoint: number;
  /** Duty points that kept their code. */
  pointsKept: number;
}

class DryRun extends Error {
  constructor(readonly impact: SchemeImpact) { super('dry run'); }
}

interface OldPoint { code: string; zone_number: number; sector_number: string; sub_sector: string; name: string }

const sectorLabel = (n: number) => `Sector ${n}`;
const nameKey = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ');
const cleanRequirement = (req: RankRequirement) => (requirementSum(req) ? req : null);

export async function saveScheme(
  projectId: number, draft: SchemeDraft, actorEmail: string, fileName: string | null, dryRun = false,
): Promise<SchemeImpact> {
  const problems = validateDraft(draft);
  if (problems.length) throw new ProjectError(problems.join(' '));
  try {
    return await withTransaction(client => apply(client, projectId, draft, actorEmail, fileName, dryRun));
  } catch (error) {
    if (error instanceof DryRun) return error.impact;
    throw error;
  }
}

async function apply(client: PoolClient, projectId: number, draft: SchemeDraft, actorEmail: string, fileName: string | null, dryRun: boolean) {
  await client.query('SELECT pg_advisory_xact_lock(6102028)');
  const project = await client.query<{ name: string; status: string }>('SELECT name, status FROM projects WHERE id = $1 FOR UPDATE', [projectId]);
  if (!project.rows[0]) throw new ProjectError('Project not found.');
  if (project.rows[0].status === 'COMPLETED') throw new ProjectError('This project is completed and read-only. Reopen it first.');

  const oldZones = (await client.query<{ number: number; name: string }>('SELECT number, name FROM project_zones WHERE project_id = $1', [projectId])).rows;
  const oldSubs = (await client.query<{ zone_number: number; sector_number: string; sub_sector: string }>(
    `SELECT zone_number, sector_number, sub_sector FROM project_sectors WHERE project_id = $1 AND sub_sector <> ''`, [projectId])).rows;
  const oldPoints = (await client.query<OldPoint>(
    'SELECT code, zone_number, sector_number, sub_sector, name FROM project_duty_points WHERE project_id = $1', [projectId])).rows;
  const postedBefore = (await client.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM passes WHERE project_id = $1 AND pass_type = 'POLICE_FORCE' AND NULLIF(BTRIM(police_zone), '') IS NOT NULL`,
    [projectId])).rows[0].n;

  const impact: SchemeImpact = {
    zones: draft.zones.length, sectors: 0, subSectors: 0, points: 0, totalStrength: 0, postedBefore,
    zonesRenamed: 0, subSectorsRenamed: 0, officersUnallotted: 0, officersOffSubSector: 0, officersOffPoint: 0, pointsKept: 0,
  };

  /* ---- 1. Renames: same zone number / same sub-sector code, new text ---- */
  const zoneName = new Map(draft.zones.map(zone => [zone.number, zone.name.trim()]));
  for (const old of oldZones) {
    const next = zoneName.get(old.number);
    if (next && next !== old.name) {
      impact.zonesRenamed++;
      await renameZone(client, projectId, old.name, next);
    }
  }
  for (const old of oldSubs) {
    const letter = subSectorLetter(old.sub_sector);
    if (!letter) continue;
    const zone = draft.zones.find(item => item.number === old.zone_number);
    const sector = zone?.sectors.find(item => sectorLabel(item.number) === old.sector_number);
    const next = sector?.subSectors.find(sub => subSectorLetter(sub.name) === letter)?.name.trim();
    if (zone && next && next !== old.sub_sector) {
      impact.subSectorsRenamed++;
      await renameSubSector(client, projectId, zone.name.trim(), old.sector_number, old.sub_sector, next);
    }
  }

  /* ---- 2. New rows, reusing point codes that still fit ---- */
  const zoneRows: unknown[][] = [];
  const sectorRows: unknown[][] = [];
  const pointRows: unknown[][] = [];
  const usedCodes = new Set<string>();
  const keyOf = (zone: number, sector: string, sub: string, name: string) => `${zone}|${sector}|${subSectorLetter(sub) ?? sub}|${nameKey(name)}`;
  const oldCodes = new Set(oldPoints.map(point => point.code));
  const oldByKey = new Map(oldPoints.map(point => [keyOf(point.zone_number, point.sector_number, point.sub_sector, point.name), point]));

  for (const zone of draft.zones) {
    const zoneTotal = requirementSum(zoneRequirement(zone));
    impact.totalStrength += zoneTotal;
    zoneRows.push([projectId, zone.number, zone.name.trim(), zone.subtitle?.trim() || null, zoneTotal]);
    zone.sectors.forEach((sector, sectorIndex) => {
      impact.sectors++;
      const number = sectorLabel(sector.number);
      const requirement = sectorRequirement(sector);
      sectorRows.push([projectId, zone.number, number, '', sector.name.trim(), sectorIndex, requirementSum(requirement), JSON.stringify(cleanRequirement(requirement))]);
      const places: { sub: string; points: typeof sector.points; index: number }[] = [{ sub: '', points: sector.points, index: 0 }];
      sector.subSectors.forEach((sub, subIndex) => {
        impact.subSectors++;
        const subReq = subSectorRequirement(sub);
        sectorRows.push([projectId, zone.number, number, sub.name.trim(), sub.name.trim(), subIndex, null, JSON.stringify(cleanRequirement(subReq))]);
        places.push({ sub: sub.name.trim(), points: sub.points, index: subIndex + 1 });
      });
      for (const place of places) {
        const letter = place.sub ? subSectorLetter(place.sub) ?? `X${place.index}` : '';
        const prefix = `Z${zone.number}-S${sector.number}${letter ? `-${letter}` : ''}`;
        let next = 1;
        place.points.forEach((point, pointIndex) => {
          impact.points++;
          const old = oldByKey.get(keyOf(zone.number, number, place.sub, point.name));
          let code = old && !usedCodes.has(old.code) ? old.code : '';
          if (code) impact.pointsKept++;
          while (!code) {
            const candidate = `${prefix}-${String(next++).padStart(2, '0')}`;
            // Never hand out a code an old point had: officers on a removed point must not land on a new one.
            if (!usedCodes.has(candidate) && !oldCodes.has(candidate)) code = candidate;
          }
          usedCodes.add(code);
          pointRows.push([projectId, code, zone.number, number, place.sub, point.name.trim(), pointIndex + 1, JSON.stringify(cleanRequirement(point.requirement))]);
        });
      }
    });
  }

  /* ---- 3. Postings that no longer fit the scheme ---- */
  const places = draft.zones.flatMap(zone => zone.sectors.map(sector => ({
    zone: zone.name.trim(), sector: sectorLabel(sector.number), name: sector.name.trim(), subs: sector.subSectors.map(sub => sub.name.trim()),
  })));
  const placesJson = JSON.stringify(places);
  // Zone or sector gone: back to Officer Selection.
  const unallotted = await client.query(
    `UPDATE passes p
        SET police_zone = NULL, police_sector_number = NULL, police_sector_name = NULL, police_custom_sector = NULL,
            police_point_code = NULL, police_point_name = NULL, deployment_batch_id = NULL,
            distribution_status = CASE WHEN p.distribution_status = 'COLLECTED' OR p.collected_by_officer THEN p.distribution_status ELSE 'PENDING_ASSIGNMENT' END,
            updated_at = NOW()
      WHERE p.project_id = $1 AND p.pass_type = 'POLICE_FORCE' AND NULLIF(BTRIM(p.police_zone), '') IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS s(zone text, sector text)
                         WHERE s.zone = p.police_zone AND s.sector = p.police_sector_number)`,
    [projectId, placesJson]);
  impact.officersUnallotted = unallotted.rowCount ?? 0;
  // Sub-sector gone: keep the sector.
  const offSub = await client.query(
    `UPDATE passes p
        SET police_sector_name = s.name, police_point_code = NULL, police_point_name = NULL, updated_at = NOW()
       FROM jsonb_to_recordset($2::jsonb) AS s(zone text, sector text, name text, subs jsonb)
      WHERE p.project_id = $1 AND p.pass_type = 'POLICE_FORCE' AND s.zone = p.police_zone AND s.sector = p.police_sector_number
        AND COALESCE(p.police_sector_name, '') <> s.name AND NOT (s.subs ? COALESCE(p.police_sector_name, ''))
        AND EXISTS (SELECT 1 FROM project_sectors o WHERE o.project_id = $1 AND o.sub_sector = p.police_sector_name)`,
    [projectId, placesJson]);
  impact.officersOffSubSector = offSub.rowCount ?? 0;
  // Officers posted to a sector (no sub-sector) carry the sector's name; keep it current.
  await client.query(
    `UPDATE passes p SET police_sector_name = s.name
       FROM jsonb_to_recordset($2::jsonb) AS s(zone text, sector text, name text, subs jsonb)
      WHERE p.project_id = $1 AND p.pass_type = 'POLICE_FORCE' AND s.zone = p.police_zone AND s.sector = p.police_sector_number
        AND p.police_sector_name IS DISTINCT FROM s.name AND NOT (s.subs ? COALESCE(p.police_sector_name, ''))
        AND COALESCE(p.police_sector_name, '') <> 'OTHERS'`,
    [projectId, placesJson]);
  // Point gone: keep the sector / sub-sector. Points added in the app (N-…) stay.
  const codes = pointRows.map(row => row[1] as string);
  const offPoint = await client.query(
    `UPDATE passes p SET police_point_code = NULL, police_point_name = NULL, updated_at = NOW()
      WHERE p.project_id = $1 AND p.pass_type = 'POLICE_FORCE' AND NULLIF(BTRIM(p.police_point_code), '') IS NOT NULL
        AND NOT (p.police_point_code = ANY($2::text[]))
        AND NOT EXISTS (SELECT 1 FROM custom_duty_points c WHERE c.project_id = $1 AND c.code = p.police_point_code)`,
    [projectId, codes]);
  impact.officersOffPoint = offPoint.rowCount ?? 0;
  // Point names follow the scheme (a kept code may have a corrected spelling).
  await client.query(
    `UPDATE passes p SET police_point_name = n.name
       FROM jsonb_to_recordset($2::jsonb) AS n(code text, name text)
      WHERE p.project_id = $1 AND p.pass_type = 'POLICE_FORCE' AND p.police_point_code = n.code AND p.police_point_name IS DISTINCT FROM n.name`,
    [projectId, JSON.stringify(pointRows.map(row => ({ code: row[1], name: row[5] })))]);
  // Incharges, Local Officers and added points of places that are gone.
  for (const table of ['deployment_incharges', 'deployment_local_officers', 'custom_duty_points']) {
    await client.query(
      `DELETE FROM ${table} t
        WHERE t.project_id = $1
          AND NOT EXISTS (SELECT 1 FROM jsonb_to_recordset($2::jsonb) AS s(zone text, sector text, subs jsonb)
                           WHERE s.zone = t.zone AND (t.sector = '' OR s.sector = t.sector)
                             AND (t.sub_sector = '' OR s.subs ? t.sub_sector))`,
      [projectId, placesJson]);
  }

  if (dryRun) throw new DryRun(impact);

  /* ---- 4. Replace the scheme ---- */
  await client.query('DELETE FROM project_duty_points WHERE project_id = $1', [projectId]);
  await client.query('DELETE FROM project_sectors WHERE project_id = $1', [projectId]);
  await client.query('DELETE FROM project_zones WHERE project_id = $1', [projectId]);
  await insertRows(client, 'project_zones', ['project_id', 'number', 'name', 'subtitle', 'total_allocation'], zoneRows);
  await insertRows(client, 'project_sectors', ['project_id', 'zone_number', 'sector_number', 'sub_sector', 'name', 'sort', 'allocation', 'requirement'], sectorRows);
  await insertRows(client, 'project_duty_points', ['project_id', 'code', 'zone_number', 'sector_number', 'sub_sector', 'name', 'sort', 'requirement'], pointRows);
  await client.query(
    'UPDATE projects SET scheme_file = $2, scheme_uploaded_at = NOW(), updated_at = NOW() WHERE id = $1', [projectId, fileName?.slice(0, 255) || 'Edited scheme']);
  await bumpSchemeVersion(projectId, client);
  await audit('PROJECT_SCHEME_SAVED', actorEmail, projectId,
    `Scheme ${fileName ? `"${fileName}" ` : ''}saved for "${project.rows[0].name}": ${impact.zones} zones, ${impact.sectors} sectors, ${impact.subSectors} sub-sectors, `
    + `${impact.points} duty points, strength ${impact.totalStrength}. ${impact.officersUnallotted} officers sent back to Officer Selection, `
    + `${impact.officersOffSubSector} moved off removed sub-sectors, ${impact.officersOffPoint} off removed points.`, client);
  return impact;
}

async function insertRows(client: PoolClient, table: string, columns: string[], rows: unknown[][]) {
  for (let offset = 0; offset < rows.length; offset += 500) {
    const chunk = rows.slice(offset, offset + 500);
    const params: unknown[] = [];
    const values = chunk.map(row => `(${row.map(value => { params.push(value); return `$${params.length}`; }).join(', ')})`);
    await client.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${values.join(', ')}`, params);
  }
}

/** Zone renamed: postings, allotments, briefings, instruction targets and login scopes follow. */
async function renameZone(client: PoolClient, projectId: number, from: string, to: string) {
  await client.query(`UPDATE passes SET police_zone = $3 WHERE project_id = $1 AND pass_type = 'POLICE_FORCE' AND police_zone = $2`, [projectId, from, to]);
  for (const table of ['deployment_incharges', 'deployment_local_officers', 'custom_duty_points', 'zone_briefings']) {
    await client.query(`UPDATE ${table} SET zone = $3 WHERE project_id = $1 AND zone = $2`, [projectId, from, to]);
  }
  await client.query(`UPDATE deployment_batches SET police_zone = $3 WHERE project_id = $1 AND police_zone = $2`, [projectId, from, to]);
  await rewriteJsonTargets(client, projectId, 'zone', from, to);
}

async function renameSubSector(client: PoolClient, projectId: number, zone: string, sector: string, from: string, to: string) {
  await client.query(
    `UPDATE passes SET police_sector_name = $5 WHERE project_id = $1 AND pass_type = 'POLICE_FORCE'
        AND police_zone = $2 AND police_sector_number = $3 AND police_sector_name = $4`, [projectId, zone, sector, from, to]);
  for (const table of ['deployment_incharges', 'deployment_local_officers', 'custom_duty_points']) {
    await client.query(`UPDATE ${table} SET sub_sector = $5 WHERE project_id = $1 AND zone = $2 AND sector = $3 AND sub_sector = $4`,
      [projectId, zone, sector, from, to]);
  }
  await rewriteJsonTargets(client, projectId, 'subSector', from, to);
}

/** duty_instructions.targets and app_users.police_print_scope hold [{zone, sector, subSector}] lists. */
async function rewriteJsonTargets(client: PoolClient, projectId: number, key: 'zone' | 'subSector', from: string, to: string) {
  const rewrite = (column: string) => `(SELECT jsonb_agg(CASE WHEN item->>'${key}' = $2 THEN jsonb_set(item, '{${key}}', to_jsonb($3::text)) ELSE item END)
       FROM jsonb_array_elements(${column}) AS item)`;
  await client.query(
    `UPDATE duty_instructions SET targets = ${rewrite('targets')}
      WHERE project_id = $1 AND jsonb_typeof(targets) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(targets) t WHERE t->>'${key}' = $2)`,
    [projectId, from, to]);
  await client.query(
    `UPDATE app_users SET police_print_scope = ${rewrite('police_print_scope')}
      WHERE project_id = $1 AND jsonb_typeof(police_print_scope) = 'array'
        AND EXISTS (SELECT 1 FROM jsonb_array_elements(police_print_scope) t WHERE t->>'${key}' = $2)`,
    [projectId, from, to]);
}

/** Keeps only the rank counts the scheme knows. */
function storedRequirement(value: unknown): RankRequirement {
  const out: RankRequirement = {};
  if (!value || typeof value !== 'object') return out;
  for (const rank of SCHEME_RANK_COLUMNS) {
    const n = Number((value as Record<string, unknown>)[rank]);
    if (Number.isInteger(n) && n > 0) out[rank] = n;
  }
  return out;
}

/**
 * The project's saved scheme as a draft, so it can be edited by hand and saved again through saveScheme.
 * A sector's or sub-sector's stored strength is kept as requirementOverride where it differs from its duty points
 * (strength given without points), so opening and saving unchanged gives the same scheme.
 */
export async function loadSchemeDraft(projectId: number): Promise<SchemeDraft> {
  const [zones, sectors, points] = await Promise.all([
    query<{ number: number; name: string; subtitle: string | null }>(
      'SELECT number, name, subtitle FROM project_zones WHERE project_id = $1 ORDER BY number', [projectId]),
    query<{ zone_number: number; sector_number: string; sub_sector: string; name: string; requirement: unknown }>(
      `SELECT zone_number, sector_number, sub_sector, name, requirement FROM project_sectors
        WHERE project_id = $1 ORDER BY zone_number, sub_sector <> '', sort`, [projectId]),
    query<{ zone_number: number; sector_number: string; sub_sector: string; name: string; requirement: unknown }>(
      `SELECT zone_number, sector_number, sub_sector, name, requirement FROM project_duty_points
        WHERE project_id = $1 ORDER BY zone_number, sector_number, sub_sector, sort`, [projectId]),
  ]);
  const draftZones = new Map<number, SchemeZoneDraft>();
  for (const zone of zones.rows) {
    draftZones.set(zone.number, { number: zone.number, name: zone.name, ...(zone.subtitle ? { subtitle: zone.subtitle } : {}), sectors: [] });
  }
  const sectorOf = new Map<string, SchemeSectorDraft>();
  const stored = new Map<string, RankRequirement>();
  const key = (zone: number, sector: string, sub = '') => `${zone}|${sector}|${sub}`;
  for (const row of sectors.rows) {
    const zone = draftZones.get(row.zone_number);
    if (!zone) continue;
    stored.set(key(row.zone_number, row.sector_number, row.sub_sector), storedRequirement(row.requirement));
    if (!row.sub_sector) {
      const sector: SchemeSectorDraft = { number: Number(/\d+/.exec(row.sector_number)?.[0] ?? 0), name: row.name, points: [], subSectors: [] };
      zone.sectors.push(sector);
      sectorOf.set(key(row.zone_number, row.sector_number), sector);
    } else {
      sectorOf.get(key(row.zone_number, row.sector_number))?.subSectors.push({ name: row.sub_sector, points: [] });
    }
  }
  for (const row of points.rows) {
    const sector = sectorOf.get(key(row.zone_number, row.sector_number));
    if (!sector) continue;
    const list = row.sub_sector ? sector.subSectors.find(sub => sub.name === row.sub_sector)?.points : sector.points;
    list?.push({ name: row.name, requirement: storedRequirement(row.requirement) });
  }
  for (const zone of draftZones.values()) {
    for (const sector of zone.sectors) {
      const sectorKey = key(zone.number, sectorLabel(sector.number));
      for (const sub of sector.subSectors) {
        const want = stored.get(`${sectorKey}${sub.name}`) ?? {};
        if (!sameRequirement(want, subSectorRequirement(sub))) sub.requirementOverride = want;
      }
      const want = stored.get(sectorKey) ?? {};
      if (!sameRequirement(want, sectorRequirement(sector))) sector.requirementOverride = want;
    }
  }
  return { zones: [...draftZones.values()], warnings: [] };
}
