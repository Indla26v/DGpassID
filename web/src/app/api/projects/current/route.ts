import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { resolveProjectScheme } from '@/modules/projects/project-context';

/** The project this login works on, with its scheme. */
export async function GET(req: Request) {
  const auth = await authorizeRequest(req);
  if (auth.errorResponse) return auth.errorResponse;
  const scheme = await resolveProjectScheme(req, auth.user);
  return NextResponse.json({ scheme }, { headers: { 'Cache-Control': 'private, no-store' } });
}
