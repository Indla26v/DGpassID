import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { isDistrictSp, managesAccounts } from '@/core/domain/offices';
import { findProjectRow } from '@/modules/projects/projects.repository';
import { readSchemeFile, SchemeDocumentError, schemeFileKind } from '@/lib/scheme-import/read-scheme-file';

const MAX_BYTES = 15 * 1024 * 1024;

/** SP: reads an uploaded scheme (Excel, Word .docx or PDF) and returns what was found, for review. Nothing is saved. */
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
  if (!file || typeof file === 'string') return NextResponse.json({ error: 'Choose the scheme file (Excel, Word or PDF).' }, { status: 400 });
  const kind = schemeFileKind(file.name);
  if (!kind) {
    return NextResponse.json({ error: /\.doc$/i.test(file.name)
      ? 'Old Word files (.doc) cannot be read. Save it as .docx or PDF and upload that.'
      : 'Upload the scheme as an Excel (.xlsx), Word (.docx) or PDF file.' }, { status: 400 });
  }
  if (file.size > MAX_BYTES) return NextResponse.json({ error: 'The file is larger than 15 MB.' }, { status: 400 });
  try {
    const draft = await readSchemeFile(file.name, await file.arrayBuffer());
    return NextResponse.json({ draft, fileName: file.name }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (error instanceof SchemeDocumentError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('Scheme preview error:', error);
    const what = kind === 'excel' ? 'an Excel workbook' : kind === 'word' ? 'a Word document' : 'a PDF';
    return NextResponse.json({ error: `Could not read this file as ${what}.` }, { status: 400 });
  }
}
