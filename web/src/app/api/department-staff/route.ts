import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { loadCustomDutyPoints } from '@/modules/deployment/custom-points.repository';
import { listDepartments, listStaff, saveStaff, staffSummary } from '@/modules/department-staff/department-staff.repository';
import { canonicalDepartment, parseFilters, parseStaffRecord } from '@/modules/department-staff/staff-input';
import type { StaffInput } from '@/modules/department-staff/department-staff.repository';

/** SP only. GET: staff list (filters, limit, offset) and, with ?summary=1, the counts by department. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const { searchParams } = new URL(req.url);
  try {
    const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 50, 1), 500);
    const offset = Math.max(Number(searchParams.get('offset')) || 0, 0);
    const [list, summary] = await Promise.all([
      listStaff(parseFilters(searchParams), limit, offset),
      searchParams.get('summary') === '1' ? staffSummary() : Promise.resolve(undefined),
    ]);
    return NextResponse.json({ staff: list.rows, total: list.total, ...(summary ? { summary } : {}) }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Department staff list error:', error);
    return NextResponse.json({ error: 'Could not load the department staff.' }, { status: 500 });
  }
}

/**
 * POST { records: [...], allowIncomplete } — add or import staff (at most 500 per call). The same person (Aadhaar, or
 * name + mobile) is updated instead of added twice. Response: { created, updated, errors, warnings, flags, ids }
 * where errors / warnings / flags are "Row n: ..." in the order sent.
 */
async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const records: unknown[] = Array.isArray(body?.records) ? body.records : [];
  if (!records.length) return NextResponse.json({ error: 'Send at least one staff record.' }, { status: 400 });
  if (records.length > 500) return NextResponse.json({ error: 'Send at most 500 records at a time.' }, { status: 400 });
  const allowIncomplete = body?.allowIncomplete === true;
  await loadCustomDutyPoints().catch(() => undefined);
  // Departments typed in another letter case take the list's spelling ("fisheries" → "Fisheries").
  const known = await listDepartments().then(list => [...list.added, ...list.used]).catch(() => [] as string[]);

  const errors: string[] = [];
  const warnings: string[] = [];
  const flags: string[] = [];
  const ready: { row: number; input: StaffInput }[] = [];
  records.forEach((record, index) => {
    try {
      if (!record || typeof record !== 'object') throw new Error('Invalid record.');
      const parsed = parseStaffRecord(record as Record<string, unknown>, allowIncomplete);
      parsed.input.department = canonicalDepartment(parsed.input.department, known);
      if (parsed.warning) warnings.push(`Row ${index + 1}: ${parsed.warning}`);
      if (parsed.flags.length) flags.push(`Row ${index + 1}: ${parsed.flags.join(' | ')}`);
      ready.push({ row: index, input: parsed.input });
    } catch (error) {
      errors.push(`Row ${index + 1}: ${error instanceof Error ? error.message : 'Invalid record.'}`);
    }
  });

  try {
    const outcomes = ready.length ? await saveStaff(ready.map(item => item.input), auth.user) : [];
    let created = 0;
    let updated = 0;
    const ids: (string | null)[] = records.map(() => null);
    outcomes.forEach((outcome, index) => {
      const row = ready[index].row;
      if ('error' in outcome) errors.push(`Row ${row + 1}: ${outcome.error}`);
      else {
        ids[row] = outcome.id;
        if (outcome.isNew) created++; else updated++;
      }
    });
    const byRow = (a: string, b: string) => Number(/^Row (\d+)/.exec(a)?.[1]) - Number(/^Row (\d+)/.exec(b)?.[1]);
    return NextResponse.json({ created, updated, errors: errors.sort(byRow), warnings, flags, ids }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('read-only')) return NextResponse.json({ error: message }, { status: 409 });
    console.error('Department staff save error:', error);
    return NextResponse.json({ error: 'Could not save the department staff. Try again.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET);
export const POST = withProject(handlePOST);
