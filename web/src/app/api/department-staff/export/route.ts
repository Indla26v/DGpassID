import * as XLSX from 'xlsx-js-style';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { resolveDutyPosting } from '@/core/domain/police-zones';
import { STAFF_STATUS_LABELS } from '@/core/domain/department-staff';
import { staffForExport } from '@/modules/department-staff/department-staff.repository';
import { parseFilters } from '@/modules/department-staff/staff-input';
import { services } from '@/core/services/service-container';

const COLUMNS = ['S. No.', 'Name', 'Department', 'Office / unit', 'Designation', 'Mobile No.', 'Employee ID', 'Duty point', 'Zone',
  'Sector', 'Sub-sector', 'Pass number', 'ID card'];
const thin = { style: 'thin', color: { rgb: '94A3B8' } };
const box = { top: thin, bottom: thin, left: thin, right: thin };

/** SP only: the department staff matching the filters as an Excel sheet, by zone / sector, then department. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const filters = parseFilters(new URL(req.url).searchParams);
  try {
    const rows = await staffForExport(filters);
    const aoa: string[][] = [[...COLUMNS]];
    rows.forEach((row, index) => {
      const posting = resolveDutyPosting(row.police_zone, row.police_sector_number, row.police_sector_name);
      aoa.push([
        String(index + 1), row.full_name, row.department, row.office ?? '', row.designation ?? '', row.mobile_number, row.employee_id ?? '',
        row.police_point_name ?? '', posting.zone ? `Zone ${posting.zone.number}: ${posting.zone.name}` : row.police_zone || 'Not posted',
        posting.sector ? `${posting.sector.number}: ${posting.sector.name}` : row.police_sector_number ?? '',
        posting.subSector ?? '', row.pass_number, STAFF_STATUS_LABELS[row.status] ?? row.status,
      ]);
    });
    const sheet = XLSX.utils.aoa_to_sheet(aoa);
    sheet['!cols'] = [7, 28, 18, 22, 20, 13, 13, 28, 24, 26, 18, 17, 13].map(wch => ({ wch }));
    aoa.forEach((line, r) => line.forEach((_, c) => {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell) cell.s = r === 0
        ? { font: { bold: true }, fill: { patternType: 'solid', fgColor: { rgb: 'D9E1F2' } }, border: box, alignment: { horizontal: 'center', wrapText: true } }
        : { border: box, alignment: { vertical: 'center', wrapText: c === 1 || c === 3 } };
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Department staff');
    const data = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as Uint8Array;

    void services.auditRepository.createLog({
      action: 'DATA_EXPORT', performed_by: auth.user.email, user_role: auth.user.role,
      details: `Department staff export (XLSX): ${rows.length} staff.`,
    }).catch(error => console.error('Export audit log failed:', error));

    return new Response(Buffer.from(data), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="department-staff-${new Date().toISOString().slice(0, 10)}.xlsx"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Department staff export error:', error);
    return NextResponse.json({ error: 'Could not export the department staff.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET);
