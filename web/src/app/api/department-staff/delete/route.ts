import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { deleteStaff } from '@/modules/department-staff/department-staff.repository';
import { idList } from '@/modules/department-staff/staff-input';

/** POST { ids } — permanently deletes these department staff records (SP only). */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const ids = idList((await req.json().catch(() => null))?.ids);
  if (!ids.length) return NextResponse.json({ error: 'Choose the staff to delete.' }, { status: 400 });
  try {
    return NextResponse.json({ deleted: await deleteStaff(ids, auth.user) });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('read-only')) return NextResponse.json({ error: message }, { status: 409 });
    console.error('Department staff delete error:', error);
    return NextResponse.json({ error: 'Could not delete the staff.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST);
