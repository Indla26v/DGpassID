import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { loadCustomDutyPoints } from '@/modules/deployment/custom-points.repository';
import { setPosting } from '@/modules/department-staff/department-staff.repository';
import { idList, parsePosting } from '@/modules/department-staff/staff-input';

/**
 * POST { ids, point } — allots these staff to a duty point (code); its zone and sector come from the scheme.
 * A blank point clears their posting. (zone / sector / subSector are still accepted for a posting without a point.)
 */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const ids = idList(body?.ids);
  if (!ids.length) return NextResponse.json({ error: 'Choose the staff to post.' }, { status: 400 });
  await loadCustomDutyPoints().catch(() => undefined);
  const { posting, warning } = parsePosting({
    police_zone: body?.zone, police_sector_number: body?.sector, police_sub_sector: body?.subSector, police_point_code: body?.point,
  });
  if ((String(body?.zone ?? '').trim() || String(body?.point ?? '').trim()) && (!posting.police_zone || warning)) {
    return NextResponse.json({ error: warning || 'Choose a duty point from the scheme.' }, { status: 400 });
  }
  try {
    return NextResponse.json({ updated: await setPosting(ids, posting, auth.user) });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('read-only')) return NextResponse.json({ error: message }, { status: 409 });
    console.error('Department staff posting error:', error);
    return NextResponse.json({ error: 'Could not save the posting.' }, { status: 500 });
  }
}

export const POST = withProject(handlePOST);
