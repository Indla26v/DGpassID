import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { isDistrictSp, managesAccounts } from '@/core/domain/offices';
import { cleanProjectDetails, createProject, listProjects, ProjectError } from '@/modules/projects/projects.repository';

const denied = () => NextResponse.json({ error: 'Only the SP can manage projects.' }, { status: 403 });

/**
 * SP: every project with its headline numbers (ongoing first). A project admin sees only their own project and
 * cannot create, edit or complete projects (canManage false).
 */
export async function GET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  if (!managesAccounts(auth.user)) return denied();
  const all = await listProjects();
  const canManage = isDistrictSp(auth.user);
  const projects = canManage ? all : all.filter(project => project.id === auth.user.projectId);
  return NextResponse.json({ projects, canManage }, { headers: { 'Cache-Control': 'private, no-store' } });
}

/** SP: creates a project (its scheme is uploaded next). */
export async function POST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  if (!isDistrictSp(auth.user)) return denied();
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    const project = await createProject(cleanProjectDetails(body), auth.user.email);
    return NextResponse.json({ project }, { status: 201 });
  } catch (error) {
    if (error instanceof ProjectError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('Create project error:', error);
    return NextResponse.json({ error: 'Could not create the project.' }, { status: 500 });
  }
}
