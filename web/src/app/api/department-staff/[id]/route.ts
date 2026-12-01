import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { loadCustomDutyPoints } from '@/modules/deployment/custom-points.repository';
import { getStaff, listDepartments, updateStaff } from '@/modules/department-staff/department-staff.repository';
import { canonicalDepartment, parseStaffRecord } from '@/modules/department-staff/staff-input';

type Params = { params: Promise<{ id: string }> };

async function handleGET(req: Request, { params }: Params) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: 'Staff member not found.' }, { status: 404 });
  const staff = await getStaff(id);
  if (!staff) return NextResponse.json({ error: 'Staff member not found.' }, { status: 404 });
  return NextResponse.json(staff, { headers: { 'Cache-Control': 'private, no-store' } });
}

/** PATCH the whole form: name, department, office, designation, employee ID, mobile, Aadhaar, photo and (optional) posting. */
async function handlePATCH(req: Request, { params }: Params) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const { id } = await params;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  try {
    await loadCustomDutyPoints().catch(() => undefined);
    const { input, warning } = parseStaffRecord(body as Record<string, unknown>, false);
    const list = await listDepartments().catch(() => ({ added: [] as string[], used: [] as string[] }));
    input.department = canonicalDepartment(input.department, [...list.added, ...list.used]);
    if (warning) return NextResponse.json({ error: warning }, { status: 400 });
    // A photo left unchanged comes back as its signed link: keep the stored one.
    if (input.photo_url && !input.photo_url.startsWith('data:')) delete input.photo_url;
    else if (!('photo_url' in body) || body.photo_url === undefined) delete input.photo_url;
    const staff = await updateStaff(id, input, auth.user);
    return NextResponse.json(staff);
  } catch (error) {
    const code = (error as { code?: unknown })?.code;
    if (code === '23505') return NextResponse.json({ error: 'Another staff member already has this Aadhaar number.' }, { status: 409 });
    if (typeof code === 'string') {
      console.error('Department staff edit error:', error);
      return NextResponse.json({ error: 'Could not save the staff member. Try again.' }, { status: 500 });
    }
    const message = error instanceof Error ? error.message : 'Could not save the staff member.';
    const status = message.includes('not found') ? 404 : message.includes('read-only') ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}

export const GET = withProject(handleGET);
export const PATCH = withProject(handlePATCH);
