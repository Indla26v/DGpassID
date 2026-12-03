import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { services } from '@/core/services/service-container';
import { withProject } from '@/modules/projects/project-context';
import { abstractWorkbook, xlsxHeaders } from '@/lib/abstract-workbook';

/** Department-wise abstract of Campus & Agencies passes in the admin's offices, as Excel. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  try {
    const rows = await services.passRepository.getDepartmentAbstract(auth.user);
    const data = abstractWorkbook({
      title: 'Campus & Agencies: Department-wise Abstract',
      sheetName: 'Department abstract',
      columns: [
        { label: 'Total passes' }, { label: 'Pending approval' }, { label: 'Ready to print' },
        { label: 'Printed' }, { label: 'Of which issued' }, { label: 'Revoked' },
      ],
      rows: rows.map(row => ({
        department: row.department,
        values: [row.total, row.pending, row.ready, row.printed, row.issued, row.revoked],
      })),
    });
    void services.auditRepository.createLog({
      action: 'DATA_EXPORT', performed_by: auth.user.email, user_role: 'ADMIN',
      details: `Campus department abstract (XLSX): ${rows.length} departments.`,
    }).catch(error => console.error('Export audit log failed:', error));
    return new Response(Buffer.from(data), { headers: xlsxHeaders('campus-department-abstract') });
  } catch (error) {
    console.error('Campus department abstract error:', error);
    return NextResponse.json({ error: 'Could not prepare the department abstract.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET, { guardWrites: false });
