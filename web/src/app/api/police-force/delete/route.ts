import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { managesAccounts } from '@/core/domain/offices';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** SP: permanently delete selected police officers of the open project. POST { ids } -> { deleted } */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  if (!managesAccounts(auth.user)) return NextResponse.json({ error: 'Only the SP can delete officer records.' }, { status: 403 });
  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? [...new Set<string>(body.ids)] : [];
  if (!ids.length || ids.length > 2000 || ids.some(id => typeof id !== 'string' || !UUID.test(id))) {
    return NextResponse.json({ error: 'Select between 1 and 2000 officers.' }, { status: 400 });
  }
  try {
    return NextResponse.json(await services.passRepository.deletePolicePasses(ids, auth.user));
  } catch (error) {
    console.error('Delete officers error:', error);
    return NextResponse.json({ error: 'Could not delete the officers. Try again.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST);
