import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { isDistrictSp, managesAccounts } from '@/core/domain/offices';
import { findProjectRow } from '@/modules/projects/projects.repository';
import { parseSchemeWorkbook } from '@/lib/scheme-import/parse-scheme';

const MAX_BYTES = 10 * 1024 * 1024;

/** SP: reads an uploaded scheme workbook and returns what was found, for review. Nothing is saved. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  const id = Number((await params).id);
  if (!managesAccounts(auth.user) || (!isDistrictSp(auth.user) && auth.user.projectId !== id)) {
    return NextResponse.json({ error: 'Only the SP or this project\u2019s admin can change its scheme.' }, { status: 403 });
  }
  if (!Number.isInteger(id) || id <= 0 || !(await findProjectRow(id))) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'Choose the scheme Excel file (.xlsx).' }, { status: 400 });
  if (!/\.(xlsx|xlsm|xls)$/i.test(file.name)) return NextResponse.json({ error: 'The scheme must be an Excel file (.xlsx).' }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'The file is larger than 10 MB.' }, { status: 400 });
  try {
    const draft = parseSchemeWorkbook(await file.arrayBuffer());
    return NextResponse.json({ draft, fileName: file.name }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Scheme preview error:', error);
    return NextResponse.json({ error: 'Could not read this file as an Excel workbook.' }, { status: 400 });
  }
}
