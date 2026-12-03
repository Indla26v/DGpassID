/**
 * Departments tab: data access for staff of other departments (table department_staff). Nothing here reads or writes
 * the police force's passes, so police counts and scheme totals never include these staff.
 */
import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { query, withTransaction } from '@/infrastructure/db/pool';
import type { SessionUser } from '@/core/domain/entities/user.entity';
import { isProjectReadOnly, currentProject } from '@/core/domain/scheme';
import type { DepartmentStaff, DepartmentStaffAuthority, StaffStatus } from '@/core/domain/department-staff';
import { deleteStoredPhoto, isStoredPhoto, photoLink, toStoredPhoto, withPhotoLink, withPhotoLinks } from '@/lib/photo-storage';
import { projectSql, requireProjectId } from '@/modules/projects/project-context';

export interface StaffFilters {
  search?: string;
  department?: string;
  zone?: string;
  sector?: string;
  posting?: 'POSTED' | 'NOT_POSTED';
  status?: StaffStatus;
  /** Staff on this duty point (code). */
  point?: string;
  ids?: string[];
}

/** Fields a create / import / edit may set (already checked and cleaned by the route). */
export interface StaffInput {
  full_name: string;
  department: string;
  district?: string | null;
  office?: string | null;
  designation?: string | null;
  employee_id?: string | null;
  mobile_number?: string;
  govt_id_number?: string;
  photo_url?: string | null;
  /** Present only when the row sets the posting (a posting column or the file-wide choice); null fields clear it. */
  posting?: StaffPosting;
}

export interface StaffPosting {
  police_zone: string | null;
  police_sector_number: string | null;
  police_sector_name: string | null;
  police_point_code: string | null;
  police_point_name: string | null;
}

const LOCK = 6102031;
const POSTING_VALUE_SQL = "COALESCE(NULLIF(BTRIM(police_point_name), ''), NULLIF(BTRIM(police_zone), ''))";

function assertWritable() {
  if (isProjectReadOnly()) throw new Error(`"${currentProject()?.name}" is completed and read-only. Reopen it in Projects to make changes.`);
}

function where(filters: StaffFilters, params: unknown[]): string {
  const clauses = [projectSql()];
  const add = (clause: string, value: unknown) => { params.push(value); clauses.push(clause.replaceAll('?', `$${params.length}`)); };
  if (filters.ids?.length) add('id = ANY(?::uuid[])', filters.ids);
  if (filters.department) add('LOWER(department) = LOWER(?)', filters.department);
  if (filters.zone) add('police_zone = ?', filters.zone);
  if (filters.sector) add('police_sector_number = ?', filters.sector);
  if (filters.point) add('police_point_code = ?', filters.point);
  if (filters.posting === 'POSTED') clauses.push(`${POSTING_VALUE_SQL} IS NOT NULL`);
  if (filters.posting === 'NOT_POSTED') clauses.push(`${POSTING_VALUE_SQL} IS NULL`);
  if (filters.status) add('status = ?', filters.status);
  if (filters.search?.trim()) {
    add(`(full_name ILIKE ? OR pass_number ILIKE ? OR mobile_number ILIKE ? OR designation ILIKE ? OR office ILIKE ?
      OR department ILIKE ? OR district ILIKE ? OR employee_id ILIKE ? OR police_sector_name ILIKE ?
      OR police_point_name ILIKE ? OR police_point_code ILIKE ?)`,
    `%${filters.search.trim().replace(/[\\%_]/g, c => `\\${c}`)}%`);
  }
  return clauses.join(' AND ');
}

/** Prefer the saved conference signature, with the district office signature as a fallback. */
export async function staffCardAuthority(): Promise<DepartmentStaffAuthority> {
  const res = await query<{ signature_url: string | null; authority_name: string | null; authority_title: string | null }>(
    `SELECT config.*
       FROM (VALUES (NULL::text, 1), ('district'::text, 2)) AS source(office_id, priority)
       CROSS JOIN LATERAL pass_authority_config(source.office_id) AS config
       ORDER BY (config.signature_url IS NOT NULL) DESC, source.priority
       LIMIT 1`).catch(() => ({ rows: [] }));
  const row = res.rows[0];
  // A stored signature is sent as a short link (the card only shows it).
  return { authority_signature_url: (await photoLink(row?.signature_url ?? null)) ?? null, authority_name: row?.authority_name ?? null, authority_title: row?.authority_title ?? null };
}

/**
 * Staff matching the filters. Lists leave the photo out (photo_url null, has_photo says whether there is one) so the
 * Directory does not load an image per row; `withPhotos` is for ID cards, which print the photo.
 */
export async function listStaff(filters: StaffFilters, limit = 50, offset = 0, withPhotos = false): Promise<{ total: number; rows: DepartmentStaff[] }> {
  const params: unknown[] = [];
  const clause = where(filters, params);
  const count = await query<{ n: string }>(`SELECT COUNT(*)::text AS n FROM department_staff WHERE ${clause}`, params);
  params.push(limit, offset);
  const res = await query<DepartmentStaff>(
    `SELECT * FROM department_staff WHERE ${clause}
      ORDER BY police_zone NULLS LAST, police_sector_number NULLS LAST, department, full_name, id
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  const total = Number(count.rows[0]?.n ?? 0);
  if (withPhotos) return { total, rows: await withPhotoLinks(res.rows) };
  return { total, rows: res.rows.map(row => ({ ...row, photo_url: null, has_photo: Boolean(row.photo_url?.trim()) })) };
}

/** Records with the issuing authority, ready for ID cards (at most 500). */
export async function staffForCards(ids: string[]): Promise<DepartmentStaff[]> {
  const { rows } = await listStaff({ ids }, 500, 0, true);
  const sign = await staffCardAuthority();
  return rows.map(row => ({ ...row, ...sign }));
}

export async function staffSummary(): Promise<{ total: number; posted: number; printed: number; byDepartment: { department: string; count: number }[] }> {
  const res = await query<{ department: string; n: string; posted: string; printed: string }>(
    `SELECT department, COUNT(*)::text AS n,
            COUNT(*) FILTER (WHERE ${POSTING_VALUE_SQL} IS NOT NULL)::text AS posted,
            COUNT(*) FILTER (WHERE status IN ('PRINTED', 'ISSUED') OR printed_count > 0)::text AS printed
       FROM department_staff WHERE ${projectSql()} GROUP BY department ORDER BY COUNT(*) DESC, department`,
  );
  const sum = (key: 'n' | 'posted' | 'printed') => res.rows.reduce((total, row) => total + Number(row[key]), 0);
  return {
    total: sum('n'), posted: sum('posted'), printed: sum('printed'),
    byDepartment: res.rows.map(row => ({ department: row.department, count: Number(row.n) })),
  };
}

/** Department-wise abstract: staff, duty points and ID cards for each department, most staff first (as on the tab). */
export async function staffAbstract(): Promise<{ department: string; total: number; posted: number; printed: number }[]> {
  const res = await query<{ department: string; total: number; posted: number; printed: number }>(
    `SELECT department, COUNT(*)::int AS total,
            (COUNT(*) FILTER (WHERE ${POSTING_VALUE_SQL} IS NOT NULL))::int AS posted,
            (COUNT(*) FILTER (WHERE status IN ('PRINTED', 'ISSUED') OR printed_count > 0))::int AS printed
       FROM department_staff WHERE ${projectSql()} GROUP BY department ORDER BY COUNT(*) DESC, department`,
  );
  return res.rows;
}

export async function getStaff(id: string): Promise<DepartmentStaff | null> {
  const res = await query<DepartmentStaff>(`SELECT * FROM department_staff WHERE id = $1 AND ${projectSql()}`, [id]);
  if (!res.rows[0]) return null;
  return { ...(await withPhotoLink(res.rows[0])), ...(await staffCardAuthority()) };
}

const qrPayload = (row: Pick<DepartmentStaff, 'pass_number' | 'verification_token' | 'full_name' | 'designation' | 'department'>) =>
  `${row.pass_number}|${row.verification_token}|${row.full_name.slice(0, 20)}|${row.designation ?? ''}|${row.department}`;

async function audit(client: PoolClient, actor: SessionUser, action: string, rows: { pass_number: string; full_name: string }[], details: string) {
  if (!rows.length) return;
  await client.query(
    `INSERT INTO audit_logs (pass_id, pass_number, action, performed_by, user_role, details, project_id)
     SELECT NULL, r.pass_number, $2, $3, $4, $5 || ' ' || r.full_name || '.', $6
       FROM jsonb_to_recordset($1::jsonb) AS r(pass_number text, full_name text)`,
    [JSON.stringify(rows), action, actor.email, actor.role, details, requireProjectId()],
  );
}

type SaveOutcome = { isNew: boolean; id: string } | { error: string };

/**
 * Creates staff, or updates the same person when found: Aadhaar first, then name + mobile, then (with neither)
 * name + department.
 * Blank fields in a row keep the stored value; the posting changes only when the row carries one.
 */
export async function saveStaff(items: StaffInput[], actor: SessionUser): Promise<SaveOutcome[]> {
  assertWritable();
  for (const item of items) if (item.photo_url) item.photo_url = (await toStoredPhoto(item.photo_url)) as string;
  const projectId = requireProjectId();
  const replaced: string[] = [];
  const outcomes = await withTransaction(async client => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    const next = await client.query<{ n: string }>(
      `SELECT COALESCE(MAX(SUBSTRING(pass_number FROM '(\\d+)$')::bigint), 0)::text AS n
         FROM department_staff WHERE project_id = $1`, [projectId]);
    let number = Number(next.rows[0]?.n ?? 0);
    const results: SaveOutcome[] = [];
    const created: { pass_number: string; full_name: string }[] = [];
    const updated: { pass_number: string; full_name: string }[] = [];
    for (const item of items) {
      const aadhaar = item.govt_id_number?.trim() ?? '';
      const mobile = item.mobile_number?.trim() ?? '';
      const name = item.full_name.trim().toUpperCase();
      let existing: DepartmentStaff | undefined;
      if (aadhaar) {
        existing = (await client.query<DepartmentStaff>('SELECT * FROM department_staff WHERE project_id = $1 AND govt_id_number = $2', [projectId, aadhaar])).rows[0];
      }
      if (!existing && mobile) {
        const found = (await client.query<DepartmentStaff>(
          `SELECT * FROM department_staff WHERE project_id = $1 AND RIGHT(mobile_number, 10) = RIGHT($2, 10)
             AND REGEXP_REPLACE(UPPER(full_name), '[^A-Z0-9]', '', 'g') = REGEXP_REPLACE($3, '[^A-Z0-9]', '', 'g') LIMIT 2`,
          [projectId, mobile, name])).rows;
        if (found.length > 1) { results.push({ error: 'This name and mobile match more than one staff member.' }); continue; }
        existing = found[0];
      }
      // No Aadhaar and no mobile (e.g. senior officers listed by name only): the same name in the same department is
      // the same person, so a re-import updates them instead of adding them again. The designation settles a tie.
      if (!existing && !aadhaar && !mobile) {
        const found = (await client.query<DepartmentStaff>(
          `SELECT * FROM department_staff WHERE project_id = $1 AND LOWER(department) = LOWER($2)
             AND REGEXP_REPLACE(UPPER(full_name), '[^A-Z0-9]', '', 'g') = REGEXP_REPLACE($3, '[^A-Z0-9]', '', 'g')
           ORDER BY pass_number LIMIT 20`,
          [projectId, item.department, name])).rows;
        const designation = (item.designation ?? '').trim().toLowerCase();
        const same = found.length > 1 && designation
          ? found.filter(row => (row.designation ?? '').trim().toLowerCase() === designation)
          : found;
        if (same.length > 1) {
          results.push({ error: 'This name matches more than one staff member of this department. Add the mobile or Aadhaar number.' });
          continue;
        }
        existing = same[0];
      }
      if (existing && aadhaar && existing.govt_id_number && existing.govt_id_number !== aadhaar) {
        results.push({ error: 'The Aadhaar number does not match the staff member with this name and mobile.' });
        continue;
      }
      const posting = item.posting;
      if (existing) {
        const res = await client.query<DepartmentStaff>(
          `UPDATE department_staff SET
              full_name = $2, department = COALESCE(NULLIF($3, ''), department), office = COALESCE($4, office),
              designation = COALESCE($5, designation), employee_id = COALESCE($6, employee_id),
              mobile_number = COALESCE(NULLIF($7, ''), mobile_number), govt_id_number = COALESCE(NULLIF($8, ''), govt_id_number),
              photo_url = COALESCE($9, photo_url),
              police_zone = CASE WHEN $10 THEN $11 ELSE police_zone END,
              police_sector_number = CASE WHEN $10 THEN $12 ELSE police_sector_number END,
              police_sector_name = CASE WHEN $10 THEN $13 ELSE police_sector_name END,
              police_point_code = CASE WHEN $10 THEN $14 ELSE police_point_code END,
              police_point_name = CASE WHEN $10 THEN $15 ELSE police_point_name END,
              district = COALESCE($16, district),
              updated_at = NOW()
            WHERE id = $1 RETURNING *`,
          [existing.id, name, item.department, item.office || null, item.designation || null, item.employee_id || null, mobile, aadhaar,
            item.photo_url || null, Boolean(posting), posting?.police_zone ?? null, posting?.police_sector_number ?? null,
            posting?.police_sector_name ?? null, posting?.police_point_code ?? null, posting?.police_point_name ?? null, item.district ?? null],
        );
        const row = res.rows[0];
        await client.query('UPDATE department_staff SET qr_payload = $2 WHERE id = $1', [row.id, qrPayload(row)]);
        if (item.photo_url && isStoredPhoto(existing.photo_url) && existing.photo_url !== row.photo_url) replaced.push(existing.photo_url!);
        updated.push(row);
        results.push({ isNew: false, id: row.id });
      } else {
        number += 1;
        const passNumber = `DEPT-2026-${String(number).padStart(4, '0')}`;
        const token = `DS-2026-${crypto.randomBytes(20).toString('hex').toUpperCase()}-AP`;
        const row = { pass_number: passNumber, verification_token: token, full_name: name, designation: item.designation || null, department: item.department };
        const res = await client.query<{ id: string }>(
          `INSERT INTO department_staff (project_id, pass_number, full_name, department, office, designation, employee_id, mobile_number,
              govt_id_number, photo_url, police_zone, police_sector_number, police_sector_name, police_point_code, police_point_name,
              verification_token, qr_payload, created_by, district)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19) RETURNING id`,
          [projectId, passNumber, name, item.department, item.office || null, item.designation || null, item.employee_id || null, mobile, aadhaar,
            item.photo_url || null, posting?.police_zone ?? null, posting?.police_sector_number ?? null, posting?.police_sector_name ?? null,
            posting?.police_point_code ?? null, posting?.police_point_name ?? null, token, qrPayload(row), actor.email, item.district ?? null],
        );
        created.push(row);
        results.push({ isNew: true, id: res.rows[0].id });
      }
    }
    await audit(client, actor, 'DEPARTMENT_STAFF_CREATED', created, 'Department staff added:');
    await audit(client, actor, 'DEPARTMENT_STAFF_UPDATED', updated, 'Department staff updated:');
    return results;
  });
  for (const photo of replaced) await deleteStoredPhoto(photo).catch(() => undefined);
  return outcomes;
}

/** Edit one record. Every given field is replaced (blank clears it), including the posting when given. */
export async function updateStaff(id: string, fields: Partial<StaffInput>, actor: SessionUser): Promise<DepartmentStaff> {
  assertWritable();
  if (fields.photo_url) fields.photo_url = (await toStoredPhoto(fields.photo_url)) as string;
  let replaced: string | null = null;
  const row = await withTransaction(async client => {
    const existing = (await client.query<DepartmentStaff>(`SELECT * FROM department_staff WHERE id = $1 AND ${projectSql()} FOR UPDATE`, [id])).rows[0];
    if (!existing) throw new Error('Staff member not found.');
    if (fields.govt_id_number) {
      const clash = await client.query(`SELECT 1 FROM department_staff WHERE ${projectSql()} AND govt_id_number = $1 AND id <> $2`, [fields.govt_id_number, id]);
      if (clash.rowCount) throw new Error('Another staff member already has this Aadhaar number.');
    }
    const merged = { ...existing, ...fields, ...(fields.posting ?? {}) } as DepartmentStaff & { posting?: unknown };
    if (fields.full_name !== undefined) merged.full_name = fields.full_name.trim().toUpperCase();
    const res = await client.query<DepartmentStaff>(
      `UPDATE department_staff SET full_name = $2, department = $3, office = $4, designation = $5, employee_id = $6,
          mobile_number = $7, govt_id_number = $8, photo_url = $9, police_zone = $10, police_sector_number = $11,
          police_sector_name = $12, police_point_code = $13, police_point_name = $14, qr_payload = $15, district = $16, updated_at = NOW()
        WHERE id = $1 RETURNING *`,
      [id, merged.full_name, merged.department, merged.office || null, merged.designation || null, merged.employee_id || null,
        merged.mobile_number ?? '', merged.govt_id_number ?? '', merged.photo_url || null, merged.police_zone || null,
        merged.police_sector_number || null, merged.police_sector_name || null, merged.police_point_code || null,
        merged.police_point_name || null, qrPayload(merged), merged.district ?? null],
    );
    if (isStoredPhoto(existing.photo_url) && existing.photo_url !== res.rows[0].photo_url) replaced = existing.photo_url;
    await audit(client, actor, 'DEPARTMENT_STAFF_UPDATED', [res.rows[0]], 'Department staff edited:');
    return res.rows[0];
  });
  if (replaced) await deleteStoredPhoto(replaced).catch(() => undefined);
  return { ...(await withPhotoLink(row)), ...(await staffCardAuthority()) };
}

export async function deleteStaff(ids: string[], actor: SessionUser): Promise<number> {
  assertWritable();
  const rows = await withTransaction(async client => {
    const res = await client.query<{ pass_number: string; full_name: string; photo_url: string | null }>(
      `DELETE FROM department_staff WHERE id = ANY($1::uuid[]) AND ${projectSql()} RETURNING pass_number, full_name, photo_url`, [ids]);
    await audit(client, actor, 'DEPARTMENT_STAFF_DELETED', res.rows, 'Department staff deleted:');
    return res.rows;
  });
  for (const row of rows) if (isStoredPhoto(row.photo_url)) await deleteStoredPhoto(row.photo_url).catch(() => undefined);
  return rows.length;
}

/** Posts the chosen staff to a zone / sector / sub-sector / point, or clears their posting (all fields null). */
export async function setPosting(ids: string[], posting: StaffPosting, actor: SessionUser): Promise<number> {
  assertWritable();
  return withTransaction(async client => {
    const res = await client.query<{ pass_number: string; full_name: string }>(
      `UPDATE department_staff SET police_zone = $2, police_sector_number = $3, police_sector_name = $4, police_point_code = $5,
          police_point_name = $6, updated_at = NOW()
        WHERE id = ANY($1::uuid[]) AND ${projectSql()} RETURNING pass_number, full_name`,
      [ids, posting.police_zone, posting.police_sector_number, posting.police_sector_name, posting.police_point_code, posting.police_point_name],
    );
    const place = [posting.police_zone, posting.police_sector_number, posting.police_sector_name].filter(Boolean).join(' - ');
    const where = posting.police_point_name ? `duty point ${posting.police_point_name} (${place})` : place;
    await audit(client, actor, 'DEPARTMENT_STAFF_POSTED', res.rows, where ? `Allotted to ${where}:` : 'Duty point cleared:');
    return res.rowCount ?? 0;
  });
}

export async function markPrinted(ids: string[], actor: SessionUser): Promise<number> {
  assertWritable();
  return withTransaction(async client => {
    const res = await client.query<{ pass_number: string; full_name: string }>(
      `UPDATE department_staff SET printed_count = printed_count + 1, last_printed_at = NOW(),
          status = CASE WHEN status = 'READY_TO_PRINT' THEN 'PRINTED' ELSE status END, updated_at = NOW()
        WHERE id = ANY($1::uuid[]) AND ${projectSql()} AND status <> 'REVOKED' RETURNING pass_number, full_name`, [ids]);
    await audit(client, actor, 'DEPARTMENT_STAFF_PRINTED', res.rows, 'ID card printed:');
    return res.rowCount ?? 0;
  });
}

/** A staff ID card's QR token, in any project (for the gate check). */
export async function findStaffByToken(token: string): Promise<DepartmentStaff | null> {
  const res = await query<DepartmentStaff>('SELECT * FROM department_staff WHERE verification_token = $1', [token.trim().toUpperCase()])
    .catch(() => ({ rows: [] as DepartmentStaff[] }));
  return withPhotoLink(res.rows[0] ?? null);
}

/** Every record matching the filters, for the Excel export (up to 20,000). */
export async function staffForExport(filters: StaffFilters): Promise<DepartmentStaff[]> {
  const params: unknown[] = [];
  const clause = where(filters, params);
  const res = await query<DepartmentStaff>(
    `SELECT * FROM department_staff WHERE ${clause}
      ORDER BY department, full_name, id LIMIT 20000`, params);
  return res.rows;
}

/** Departments for the lists: the standard ones, those the SP added, and any others staff already have. */
export async function listDepartments(): Promise<{ added: string[]; used: string[] }> {
  const [added, used] = await Promise.all([
    query<{ name: string }>(`SELECT name FROM department_staff_departments WHERE ${projectSql()} ORDER BY LOWER(name)`),
    query<{ department: string }>(`SELECT DISTINCT department FROM department_staff WHERE ${projectSql()} ORDER BY department`),
  ]);
  return { added: added.rows.map(row => row.name), used: used.rows.map(row => row.department) };
}

/** Adds a department to the list (no change when it is already there in any letter case). */
export async function addDepartment(name: string, actor: SessionUser): Promise<boolean> {
  assertWritable();
  const res = await query(
    `INSERT INTO department_staff_departments (project_id, name, created_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
    [requireProjectId(), name, actor.email],
  );
  return (res.rowCount ?? 0) > 0;
}

/** Removes an added department; refused while staff still belong to it. Returns the number of staff in it. */
export async function removeDepartment(name: string): Promise<{ removed: boolean; staff: number }> {
  assertWritable();
  const staff = await query<{ n: string }>(
    `SELECT COUNT(*)::text AS n FROM department_staff WHERE ${projectSql()} AND LOWER(department) = LOWER($1)`, [name]);
  const count = Number(staff.rows[0]?.n ?? 0);
  if (count) return { removed: false, staff: count };
  const res = await query(`DELETE FROM department_staff_departments WHERE ${projectSql()} AND LOWER(name) = LOWER($1)`, [name]);
  return { removed: (res.rowCount ?? 0) > 0, staff: 0 };
}
