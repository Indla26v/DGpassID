import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { isOfficeId, managesAccounts } from '@/core/domain/offices';
import { getDefaultGate } from '@/core/domain/zones';
import { cleanAadhaarNumber, cleanMobileNumber, validateGovernmentId, validateMobile } from '@/lib/identity-validation';
import { CAMPUS_ID_TYPES, CAMPUS_INSTITUTIONS, campusCategory, campusIdType, campusInstitution } from '@/lib/campus-pass-import';

type RowResult =
  | { row: number; status: 'created'; pass_number: string }
  | { row: number; status: 'duplicate'; message: string }
  | { row: number; status: 'error'; message: string; unknown?: { type: 'EXTERNAL' | 'INTERNAL'; name: string } };

const text = (value: unknown, max: number) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const PHOTO = /^(https?:\/\/[^\s]+$|data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$)/i;

/**
 * Campus & Agencies bulk import, for admins of every office. POST { records: [...], office_id? } (at most 200 per call).
 * Each row goes through the same rules as adding one pass: required name, category, institution, staff role or
 * agency from the lists, valid mobile and government ID, and the duplicate check (an existing pass is skipped, not
 * changed). Response: { results: [{ row, status: created | duplicate | error, ... }] } in the order sent.
 */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const records: unknown[] = Array.isArray(body?.records) ? body.records : [];
  if (!records.length) return NextResponse.json({ error: 'Send at least one row.' }, { status: 400 });
  if (records.length > 200) return NextResponse.json({ error: 'Send at most 200 rows at a time.' }, { status: 400 });
  // The SP may import for any office; every other office imports into its own.
  const office = managesAccounts(auth.user) && isOfficeId(body?.office_id) ? body.office_id : undefined;

  const [external, internal] = await Promise.all([
    services.departmentRepository.listExternalDepartments(),
    services.departmentRepository.listInternalStaffRoles(),
  ]);
  const agencies = external.map(item => item.name);
  const roles = internal.map(item => item.name);
  const inList = (list: string[], value: string) => list.find(item => item.toLowerCase() === value.toLowerCase());

  const results: RowResult[] = [];
  let created = 0;
  for (let index = 0; index < records.length; index++) {
    const record = (records[index] && typeof records[index] === 'object' ? records[index] : {}) as Record<string, unknown>;
    const row = Number(record.source_row) || index + 1;
    try {
      const fullName = text(record.full_name, 255).toUpperCase();
      if (!fullName) throw new Error('Full name is missing.');
      const category = campusCategory(text(record.category, 40));
      if (!category) throw new Error('Category is missing: Internal or External.');
      const institution = campusInstitution(text(record.institution, 80));
      if (!institution) throw new Error(`Institution must be ${CAMPUS_INSTITUTIONS.join(', ')}.`);

      let department: string;
      let categoryValue: string;
      let deptHostel = text(record.dept_hostel_quarter, 255);
      if (category === 'EXTERNAL') {
        const agency = text(record.agency, 255);
        if (!agency) throw new Error('Agency is missing for an External pass.');
        const known = inList(agencies, agency);
        if (!known) { results.push({ row, status: 'error', message: `Agency "${agency}" is not in the agency list.`, unknown: { type: 'EXTERNAL', name: agency } }); continue; }
        department = known;
        categoryValue = 'External Agency';
      } else {
        const role = text(record.staff_role, 255);
        if (!role) throw new Error('Staff role is missing for an Internal pass.');
        const known = inList(roles, role);
        if (!known) { results.push({ row, status: 'error', message: `Staff role "${role}" is not in the staff role list.`, unknown: { type: 'INTERNAL', name: role } }); continue; }
        department = `${institution} - ${known}`;
        categoryValue = known;
        // A "Department" column on an internal row is the person's own department: keep it as Dept / Hostel / Quarter.
        if (!deptHostel) deptHostel = text(record.agency, 255);
      }

      const mobile = cleanMobileNumber(String(record.mobile_number ?? ''));
      validateMobile(mobile);
      const idType = campusIdType(text(record.govt_id_type, 40));
      if (!(CAMPUS_ID_TYPES as readonly string[]).includes(idType)) throw new Error(`ID type "${idType}" is not recognised.`);
      const rawId = text(record.govt_id_number, 40);
      if (!rawId) throw new Error('ID number is missing.');
      const idNumber = idType === 'Aadhaar' ? cleanAadhaarNumber(rawId) : rawId.toUpperCase();
      validateGovernmentId(idType, idNumber);

      const photo = typeof record.photo_url === 'string' ? record.photo_url.trim() : '';
      const photoOk = photo && photo.length <= 2_000_000 && PHOTO.test(photo);
      const zone = (key: string) => record[key] === true;

      const pass = await services.passRepository.create({
        pass_type: 'CAMPUS',
        full_name: fullName,
        father_or_spouse_name: text(record.father_or_spouse_name, 255).toUpperCase(),
        personnel_type: category,
        institution,
        category: categoryValue,
        department,
        designation_or_trade: text(record.designation, 255) || undefined,
        dept_hostel_quarter: deptHostel || undefined,
        mobile_number: mobile,
        govt_id_type: idType,
        govt_id_number: idNumber,
        zone_a: zone('zone_a'), gate_zone_a: zone('zone_a') ? getDefaultGate(institution, 'A') : undefined,
        zone_b: zone('zone_b'), gate_zone_b: zone('zone_b') ? getDefaultGate(institution, 'B') : undefined,
        zone_c: zone('zone_c'), gate_zone_c: zone('zone_c') ? getDefaultGate(institution, 'C') : undefined,
        ...(photoOk ? { photo_url: photo } : {}),
        ...(office ? { office_id: office } : {}),
        has_hologram: true,
        has_official_seal: true,
        status: 'READY_TO_PRINT',
      }, auth.user);
      created++;
      results.push({ row, status: 'created', pass_number: pass.pass_number });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not import this row.';
      if (/already present|already exists/i.test(message)) results.push({ row, status: 'duplicate', message });
      // A database rule (e.g. "Set an authority signature for the assigned office") is shown as it is.
      else if ((error as { code?: unknown })?.code === 'P0001') results.push({ row, status: 'error', message });
      else if (typeof (error as { code?: unknown })?.code === 'string') {
        console.error('Campus import row error:', error);
        results.push({ row, status: 'error', message: 'Could not save this row. Try again.' });
      } else results.push({ row, status: 'error', message });
    }
  }

  if (created) {
    void services.auditRepository.createLog({
      action: 'CAMPUS_PASSES_IMPORTED', performed_by: auth.user.email, user_role: auth.user.role,
      details: `Campus import: ${created} passes added, ${results.filter(item => item.status === 'duplicate').length} already present, ${results.filter(item => item.status === 'error').length} not imported.`,
    }).catch(error => console.error('Campus import audit failed:', error));
  }
  return NextResponse.json({ results });
}

export const POST = withProject(handlePOST, { guardWrites: false });
