import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';

async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN', 'PRINT_TEAM']);
  if (auth.errorResponse) return auth.errorResponse;

  const includeRegistryTotal = new URL(req.url).searchParams.get('include_registry_total') === '1';
  const stats = await services.passRepository.getStatistics(auth.user, includeRegistryTotal);
  return NextResponse.json(stats);
}

export const GET = withProject(handleGET, { guardWrites: false });
