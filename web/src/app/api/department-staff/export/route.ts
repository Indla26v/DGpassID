import * as XLSX from 'xlsx-js-style';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { withProject } from '@/modules/projects/project-context';
import { staffForExport } from '@/modules/department-staff/department-staff.repository';
import { parseFilters } from '@/modules/department-staff/staff-input';
import { services } from '@/core/services/service-container';

const COLUMNS = ['S. No.', 'Employee ID', 'Name', 'Place of working', 'District', 'Designation', 'Mobile No.', 'Duty point'];
const thin = { style: 'thin', color: { rgb: '94A3B8' } };
const box = { top: thin, bottom: thin, left: thin, right: thin };

/** SP only: export the matching staff in sections headed by department. */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const filters = parseFilters(new URL(req.url).searchParams);
  try {
    const rows = await staffForExport(filters);
    const aoa: string[][] = [];
    const departmentRows = new Set<number>();
    const columnRows = new Set<number>();
    const merges: XLSX.Range[] = [];
    const addSection = (name?: string) => {
      if (name) {
        const r = aoa.length;
        departmentRows.add(r);
        merges.push({ s: { r, c: 0 }, e: { r, c: COLUMNS.length - 1 } });
        aoa.push(COLUMNS.map((_, index) => index === 0 ? name : ''));
      }
      columnRows.add(aoa.length);
      aoa.push([...COLUMNS]);
    };

    if (rows.length === 0) addSection(filters.department);
    let department: string | undefined;
    rows.forEach((row, index) => {
      if (row.department !== department) {
        department = row.department;
        addSection(department);
      }
      aoa.push([
        String(index + 1), row.employee_id ?? '', row.full_name, row.office ?? '', row.district ?? '', row.designation ?? '',
        row.mobile_number, row.police_point_name ?? '',
      ]);
    });
    const sheet = XLSX.utils.aoa_to_sheet(aoa);
    sheet['!cols'] = [7, 15, 28, 26, 20, 20, 14, 28].map(wch => ({ wch }));
    sheet['!merges'] = merges;
    sheet['!rows'] = aoa.map((_, r) => departmentRows.has(r) ? { hpt: 22 } : {});
    aoa.forEach((line, r) => line.forEach((_, c) => {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (!cell) return;
      if (departmentRows.has(r)) {
        cell.s = {
          font: { bold: true, sz: 13, color: { rgb: 'FFFFFF' } },
          fill: { patternType: 'solid', fgColor: { rgb: '0B2545' } },
          alignment: { horizontal: 'center', vertical: 'center' },
        };
      } else if (columnRows.has(r)) {
        cell.s = {
          font: { bold: true },
          fill: { patternType: 'solid', fgColor: { rgb: 'D9E1F2' } },
          border: box,
          alignment: { horizontal: 'center', wrapText: true },
        };
      } else {
        cell.s = {
          font: { color: { rgb: '0F172A' } },
          fill: { patternType: 'solid', fgColor: { rgb: 'FFFFFF' } },
          border: box,
          alignment: { vertical: 'center', wrapText: c === 2 || c === 3 || c === 7 },
          ...(c === 1 || c === 6 ? { numFmt: '@' } : {}),
        };
      }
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
