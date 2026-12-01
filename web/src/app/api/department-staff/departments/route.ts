import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { DEPARTMENTS, normalizeDepartment } from '@/core/domain/department-staff';
import { addDepartment, listDepartments, removeDepartment } from '@/modules/department-staff/department-staff.repository';

const errorResponse = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('read-only')) return NextResponse.json({ error: message }, { status: 409 });
  console.error('Department list error:', error);
  return NextResponse.json({ error: fallback }, { status: 500 });
};

/** SP only. GET: { standard, added, used } — the standard departments, those added by the SP, and any in use. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  try {
    return NextResponse.json({ standard: DEPARTMENTS, ...(await listDepartments()) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return errorResponse(error, 'Could not load the departments.');
  }
}

/** POST { name } — adds a department to the list. A name that is already a standard department is not added again. */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const raw = String((await req.json().catch(() => null))?.name ?? '');
  const name = normalizeDepartment(raw);
  if (name.length < 2) return NextResponse.json({ error: 'Enter the department name.' }, { status: 400 });
  if ((DEPARTMENTS as readonly string[]).some(item => item.toLowerCase() === name.toLowerCase())) {
    return NextResponse.json({ error: `${name} is already in the list.` }, { status: 409 });
  }
  try {
    const added = await addDepartment(name, auth.user);
    if (!added) return NextResponse.json({ error: `${name} is already in the list.` }, { status: 409 });
    return NextResponse.json({ name }, { status: 201 });
  } catch (error) {
    return errorResponse(error, 'Could not add the department.');
  }
}

/** DELETE ?name= — removes an added department, unless staff still belong to it. */
async function handleDELETE(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const name = new URL(req.url).searchParams.get('name')?.trim() ?? '';
  if (!name) return NextResponse.json({ error: 'Choose the department to remove.' }, { status: 400 });
  try {
    const result = await removeDepartment(name);
    if (result.staff) {
      return NextResponse.json({ error: `${result.staff} staff belong to ${name}. Move them to another department first.` }, { status: 409 });
    }
    return NextResponse.json({ removed: result.removed });
  } catch (error) {
    return errorResponse(error, 'Could not remove the department.');
  }
}

export const GET = withProject(handleGET);
export const POST = withProject(handlePOST);
export const DELETE = withProject(handleDELETE);
