import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { managesAccounts } from '@/core/domain/offices';
import { cleanProjectDetails, findProjectRow, ProjectError, setProjectStatus, updateProject } from '@/modules/projects/projects.repository';

/** SP: edit a project's details, or mark it completed / reopen it ({ status }). */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  if (!managesAccounts(auth.user)) return NextResponse.json({ error: 'Only the SP can manage projects.' }, { status: 403 });
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0 || !(await findProjectRow(id))) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    if ('status' in body) {
      if (body.status !== 'ONGOING' && body.status !== 'COMPLETED') return NextResponse.json({ error: 'Invalid status.' }, { status: 400 });
      return NextResponse.json({ project: await setProjectStatus(id, body.status, auth.user.email) });
    }
    return NextResponse.json({ project: await updateProject(id, cleanProjectDetails(body), auth.user.email) });
  } catch (error) {
    if (error instanceof ProjectError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('Update project error:', error);
    return NextResponse.json({ error: 'Could not update the project.' }, { status: 500 });
  }
}
