import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { validateMobile, validateGovernmentId } from '@/lib/identity-validation';
import { withProject } from '@/modules/projects/project-context';
import { PASS_VALIDITY_FIELDS } from '@/core/domain/pass-validity';

const EDITABLE_FIELDS = [
  'full_name',
  'father_or_spouse_name',
  'personnel_type',
  'institution',
  'institution_other',
  'category',
  'category_other',
  'department',
  'designation_or_trade',
  'dept_hostel_quarter',
  'mobile_number',
  'govt_id_type',
  'govt_id_number',
  'zone_a',
  'gate_zone_a',
  'zone_b',
  'gate_zone_b',
  'zone_c',
  'gate_zone_c',
  'photo_url',
  'cardholder_signature_url',
  'rank',
  'police_id_number',
  'police_unit_district',
  'police_station',
  'police_zone',
  'police_sector_number',
  'police_sector_name',
  'police_point_code',
  'police_point_name',
  'date_of_birth',
  'age_years',
  'police_custom_sector',
  'security_component',
  'custom_security_component',
  'issuing_counter_id',
];

const ADMIN_EXTRA_FIELDS = [
  'status',
  'office_id',
  'has_hologram',
  'has_official_seal',
  ...PASS_VALIDITY_FIELDS,
];

async function handleGET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authorizeRequest(req, ['ADMIN', 'PRINT_TEAM', 'POLICE_PRINT', 'BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await params;
  const pass = await services.passRepository.findById(id, auth.user);
  if (!pass) {
    return NextResponse.json({ error: 'Pass not found.' }, { status: 404 });
  }

  return NextResponse.json(pass, { headers: { 'Cache-Control': 'private, no-store' } });
}

async function handlePUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authorizeRequest(req, ['ADMIN', 'PRINT_TEAM', 'POLICE_PRINT', 'BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await params;
  const existing = await services.passRepository.findById(id, auth.user);
  if (!existing) {
    return NextResponse.json({ error: 'Pass not found.' }, { status: 404 });
  }

  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    }
    const isAdmin = auth.user.role === 'ADMIN';
    if (PASS_VALIDITY_FIELDS.some(field => field in body) && (!isAdmin || existing.pass_type === 'POLICE_FORCE')) {
      return NextResponse.json({ error: 'Only administrators can edit validity dates on campus duty IDs.' }, { status: 403 });
    }
    // Zone / sector logins edit officer details, not the posting; posting fields that are unchanged are dropped.
    if (auth.user.role === 'BANDOBAST_OFFICER') {
      const POSTING = ['police_zone', 'police_sector_number', 'police_sector_name', 'police_custom_sector', 'security_component', 'police_point_code', 'police_point_name'];
      for (const key of POSTING) {
        if (!(key in body)) continue;
        const current = (existing as unknown as Record<string, unknown>)[key] ?? null;
        if ((body[key] ?? null) !== current) {
          return NextResponse.json({ error: 'Change postings in Duty Points or on the Zone Board.' }, { status: 403 });
        }
        delete body[key];
      }
      const OFFICER_DETAILS = new Set(['full_name', 'rank', 'designation_or_trade', 'police_id_number', 'police_unit_district', 'police_station',
        'date_of_birth', 'mobile_number', 'govt_id_type', 'govt_id_number', 'photo_url']);
      if (!Object.keys(body).length || Object.keys(body).some(key => !OFFICER_DETAILS.has(key))) {
        return NextResponse.json({ error: 'Zone / sector logins may edit only the officer’s details and photo.' }, { status: 403 });
      }
    }
    if (auth.user.role === 'POLICE_PRINT' && (
      !body || Object.keys(body).length !== 1 || typeof body.photo_url !== 'string' ||
      body.photo_url.length > 2_000_000 || !/^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(body.photo_url)
    )) {
      return NextResponse.json({ error: 'Police print logins may only upload a badge photograph.' }, { status: 403 });
    }

    const allowedCounterFields = new Set([
      'photo_url',
      'institution',
      'zone_a',
      'zone_b',
      'zone_c',
      'gate_zone_a',
      'gate_zone_b',
      'gate_zone_c',
      'police_zone',
      'police_sector_number',
      'police_sector_name',
      'police_custom_sector',
      'security_component',
      'issuing_counter_id',
    ]);
    const isCounterUpdate = Object.keys(body).length > 0 && Object.keys(body).every((k) => allowedCounterFields.has(k));

    if (auth.user.role === 'PRINT_TEAM' && existing.status !== 'PENDING_APPROVAL' && !isCounterUpdate) {
      return NextResponse.json(
        { error: 'Print operators can edit only passes awaiting approval.' },
        { status: 403 }
      );
    }

    const sanitized: Record<string, unknown> = {};
    for (const field of EDITABLE_FIELDS) {
      if (field in body) {
        sanitized[field] = body[field];
      }
    }

    if (isAdmin) {
      for (const field of ADMIN_EXTRA_FIELDS) {
        if (field in body) {
          sanitized[field] = body[field];
        }
      }
    }

    if (sanitized.mobile_number) {
      validateMobile(sanitized.mobile_number as string);
    }

    const checkGovtType = (sanitized.govt_id_type as string) || existing.govt_id_type;
    const checkGovtNum = (sanitized.govt_id_number as string) || existing.govt_id_number;
    // A blank ID number is allowed (e.g. an officer whose Aadhaar is not known yet); a typed one must be valid.
    if ((sanitized.govt_id_type || sanitized.govt_id_number) && String(checkGovtNum ?? '').trim()) {
      validateGovernmentId(checkGovtType, checkGovtNum);
    }

    const updated = await services.passRepository.update(id, sanitized, auth.user);
    return NextResponse.json(updated);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to update pass.';
    const isConflict = message.includes('already exists') || message.includes('Already present') || message.includes('matching pass already exists');
    return NextResponse.json({ error: message }, { status: isConflict ? 409 : message.endsWith('not found.') ? 404 : message.startsWith('Only unapproved') || message.startsWith('Print operators') ? 403 : 400 });
  }
}

async function handleDELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;

  const { id } = await params;
  try {
    await services.passRepository.delete(id, auth.user);
    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to delete pass.';
    return NextResponse.json({ error: message }, { status: 404 });
  }
}

export const GET = withProject(handleGET, { guardWrites: false });
export const PUT = withProject(handlePUT, { guardWrites: false });
export const DELETE = withProject(handleDELETE, { guardWrites: false });
export const PATCH = PUT;
