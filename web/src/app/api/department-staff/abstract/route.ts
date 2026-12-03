import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { staffAbstract } from '@/modules/department-staff/department-staff.repository';
import { services } from '@/core/services/service-container';
import { abstractWorkbook, xlsxHeaders } from '@/lib/abstract-workbook';

/** SP only: department-wise abstract of Other Departments staff, as Excel. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  try {
    const rows = await staffAbstract();
    const data = abstractWorkbook({
      title: 'Other Departments: Department-wise Abstract',
      sheetName: 'Department abstract',
      columns: [
        { label: 'Total staff' }, { label: 'On a duty point' }, { label: 'No duty point yet' },
        { label: 'ID cards printed' }, { label: 'ID cards not printed' },
      ],
      rows: rows.map(row => ({
        department: row.department,
        values: [row.total, row.posted, row.total - row.posted, row.printed, row.total - row.printed],
      })),
    });
    void services.auditRepository.createLog({
      action: 'DATA_EXPORT', performed_by: auth.user.email, user_role: auth.user.role,
      details: `Department staff abstract (XLSX): ${rows.length} departments.`,
    }).catch(error => console.error('Export audit log failed:', error));
    return new Response(Buffer.from(data), { headers: xlsxHeaders('department-staff-abstract') });
  } catch (error) {
    console.error('Department staff abstract error:', error);
    return NextResponse.json({ error: 'Could not prepare the department abstract.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET, { guardWrites: false });
