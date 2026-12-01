import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Set or clear the card sector name of selected officers. POST { ids, name } (empty name clears) -> { updated } */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? [...new Set<string>(body.ids)] : [];
  if (!ids.length || ids.length > 2000 || ids.some(id => typeof id !== 'string' || !UUID.test(id))) {
    return NextResponse.json({ error: 'Select between 1 and 2000 officers.' }, { status: 400 });
  }
  const name = typeof body?.name === 'string' ? body.name.replace(/\s+/g, ' ').trim().toUpperCase() : '';
  if (name.length > 120) return NextResponse.json({ error: 'Keep the card sector name under 120 characters.' }, { status: 400 });
  try {
    return NextResponse.json(await services.passRepository.setPoliceCardSectorName(ids, name || null, auth.user));
  } catch (error) {
    console.error('Card sector name error:', error);
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save the card sector name.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST);
