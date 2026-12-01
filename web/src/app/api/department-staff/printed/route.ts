import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { markPrinted } from '@/modules/department-staff/department-staff.repository';
import { idList } from '@/modules/department-staff/staff-input';

/** POST { ids } — records that these staff ID cards were printed. */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const ids = idList((await req.json().catch(() => null))?.ids, 500);
  if (!ids.length) return NextResponse.json({ error: 'Choose the cards that were printed.' }, { status: 400 });
  try {
    return NextResponse.json({ printed: await markPrinted(ids, auth.user) });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('read-only')) return NextResponse.json({ error: message }, { status: 409 });
    console.error('Department staff print error:', error);
    return NextResponse.json({ error: 'Could not record the printing.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST);
