import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { query } from '@/infrastructure/db/pool';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { projectSql, withProject } from '@/modules/projects/project-context';
import {
  DEPARTMENT_IMPORT_ACTION as action, DEPARTMENT_PENDING_FIELDS, MAX_HISTORY_ROWS, type DepartmentImportHistoryEntry,
  type DepartmentImportRow, type DepartmentImportSummary, type DepartmentPendingRow,
} from '@/core/domain/department-import-history';

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5000;
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

function rowsOf(value: unknown, limit: number): DepartmentImportRow[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > Math.min(limit, MAX_HISTORY_ROWS)) return null;
  const rows: DepartmentImportRow[] = [];
  for (const item of value) {
    if (!item || !Number.isInteger(item.row) || item.row < 1 || item.row > 1_048_576 || typeof item.issue !== 'string') return null;
    rows.push({ row: item.row, name: text(item.name, 200), issue: text(item.issue, 300) });
  }
  return rows;
}

/** SP only. GET: the 100 most recent Other Departments imports of this project. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  try {
    const { rows } = await query<{ id: number; created_at: string; performed_by: string; details: string }>(
      `SELECT id, created_at, performed_by, details FROM audit_logs WHERE action = $1 AND ${projectSql()}
        ORDER BY created_at DESC, id DESC LIMIT 100`,
      [action],
    );
    const history: DepartmentImportHistoryEntry[] = rows.map(row => ({
      ...JSON.parse(row.details) as DepartmentImportSummary, id: row.id, createdAt: row.created_at, importedBy: row.performed_by,
    }));
    return NextResponse.json({ history }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'Could not load import history.' }, { status: 500 });
  }
}

/** POST { filename, detected, created, updated, notImported, flagged?, pending? }: records one finished import. */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const { filename, detected, created, updated, notImported } = body ?? {};
  if (typeof filename !== 'string' || !filename.trim() || filename.length > 255 || !isCount(detected) || !detected ||
      !isCount(created) || !isCount(updated) || !isCount(notImported) || created + updated + notImported > detected) {
    return NextResponse.json({ error: 'Invalid import summary.' }, { status: 400 });
  }
  const flagged = rowsOf(body.flagged, detected);
  const pendingRows = rowsOf(body.pending, notImported);
  if (!flagged || !pendingRows) return NextResponse.json({ error: 'Invalid list of rows.' }, { status: 400 });
  const pending: DepartmentPendingRow[] = pendingRows.map((row, index) => {
    const source = (body.pending[index]?.record ?? {}) as Record<string, unknown>;
    const record: DepartmentPendingRow['record'] = {};
    for (const field of DEPARTMENT_PENDING_FIELDS) {
      const value = text(source[field], 255).trim();
      if (value) record[field] = value;
    }
    return { ...row, record };
  });
  const summary: DepartmentImportSummary = {
    filename: filename.trim(), detected, created, updated, notImported,
    ...(flagged.length ? { flagged } : {}), ...(pending.length ? { pending } : {}),
  };
  try {
    await services.auditRepository.createLog({ action, performed_by: auth.user.email, user_role: auth.user.role, details: JSON.stringify(summary) });
    return NextResponse.json({ saved: true }, { status: 201 });
  } catch {
    return NextResponse.json({ error: 'Could not save import history.' }, { status: 500 });
  }
}

/**
 * DELETE ?id=: removes one entry from the import history. The staff it imported are not changed, and the audit record
 * is kept (marked as removed) so the import can still be traced — as for the Police Force history.
 */
async function handleDELETE(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const id = Number(new URL(req.url).searchParams.get('id'));
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'Import history entry not found.' }, { status: 404 });
  try {
    const { rows } = await query<{ details: string }>(
      `UPDATE audit_logs SET action = '${action}_REMOVED' WHERE id = $1 AND action = $2 AND ${projectSql()} RETURNING details`, [id, action]);
    if (!rows[0]) return NextResponse.json({ error: 'Import history entry not found.' }, { status: 404 });
    let filename = '';
    try { filename = String(JSON.parse(rows[0].details)?.filename ?? ''); } catch { /* not JSON */ }
    await services.auditRepository.createLog({
      action: 'DEPARTMENT_IMPORT_HISTORY_REMOVED', performed_by: auth.user.email, user_role: auth.user.role,
      details: `Removed import history entry ${id}${filename ? ` (${filename.slice(0, 200)})` : ''}; the staff it imported were not changed.`,
    });
    return NextResponse.json({ deleted: true });
  } catch {
    return NextResponse.json({ error: 'Could not delete this entry.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET);
export const POST = withProject(handlePOST);
export const DELETE = withProject(handleDELETE);
