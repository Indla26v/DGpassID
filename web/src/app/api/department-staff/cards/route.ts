import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { listStaff, staffCardAuthority, staffForCards } from '@/modules/department-staff/department-staff.repository';
import { idList, parseFilters } from '@/modules/department-staff/staff-input';

/** Read the same signatory used when printing, for the live staff card preview. */
export async function GET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  return NextResponse.json(await staffCardAuthority(), { headers: { 'Cache-Control': 'private, no-store' } });
}

/**
 * POST { ids } or { filters, limit } — full records with the SP's signature, for printing ID cards (at most 500).
 * With filters, the matching staff are returned in list order.
 */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  try {
    let ids = idList(body?.ids, 500);
    let total = ids.length;
    if (!ids.length && body?.filters && typeof body.filters === 'object') {
      const params = new URLSearchParams(Object.entries(body.filters as Record<string, unknown>)
        .filter(([, value]) => typeof value === 'string' && value) as [string, string][]);
      const limit = Math.min(Math.max(Number(body.limit) || 100, 1), 500);
      const list = await listStaff(parseFilters(params), limit, Math.max(Number(body.offset) || 0, 0));
      ids = list.rows.map(row => row.id);
      total = list.total;
    }
    if (!ids.length) return NextResponse.json({ staff: [], total: 0 });
    const staff = await staffForCards(ids);
    const order = new Map(ids.map((id, index) => [id, index]));
    staff.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    return NextResponse.json({ staff, total }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Department staff cards error:', error);
    return NextResponse.json({ error: 'Could not load the ID cards.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST, { guardWrites: false });
