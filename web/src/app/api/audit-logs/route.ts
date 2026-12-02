import { NextResponse } from 'next/server';
import { isDistrictSp, officeScope } from '@/core/domain/offices';
import { currentProject } from '@/core/domain/scheme';
import { query } from '@/infrastructure/db/pool';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';

/**
 * Audit entries of the open project plus shared ones (sign-ins, accounts, campus). ?scope=all (SP only) shows every
 * project's. A project admin sees only their project's entries. ?passId= lists one pass's history.
 * The X-Audit-Can-See-All header tells the drawer whether to offer "All projects".
 */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;

  const { searchParams } = new URL(req.url);
  const passId = searchParams.get('passId')?.trim();
  const limitParam = searchParams.get('limit');
  const limit = limitParam ? parseInt(limitParam, 10) : 30;
  const sp = isDistrictSp(auth.user);
  const all = sp && searchParams.get('scope') === 'all';
  const projectId = currentProject()?.id ?? -1;
  const projectFilter = all ? '' : sp ? ` AND (a.project_id IS NULL OR a.project_id = ${Number(projectId)})` : ` AND a.project_id = ${Number(projectId)}`;

  const scopedLogs = `SELECT a.* FROM audit_logs a LEFT JOIN passes p ON p.id = a.pass_id
    WHERE pass_office_visible($1, COALESCE(a.office_id, p.office_id))`;
  const scope = officeScope(auth.user);
  const { rows } = passId
    ? await query(scopedLogs + ' AND a.pass_id = $2 ORDER BY a.created_at DESC LIMIT 500', [scope, passId])
    : await query(scopedLogs + projectFilter + ' ORDER BY a.created_at DESC LIMIT $2', [scope, Math.min(Math.max(limit || 30, 1), 500)]);
  return NextResponse.json(rows, { headers: { 'Cache-Control': 'private, no-store', 'X-Audit-Can-See-All': sp ? '1' : '0' } });
}

export const GET = withProject(handleGET, { guardWrites: false });
