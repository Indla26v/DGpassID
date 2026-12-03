import * as XLSX from 'xlsx-js-style';

export interface AbstractColumn { label: string; width?: number }

/**
 * Department-wise abstract as an .xlsx file: a title, the date, a header row, one row per department
 * and a total row. Count columns are summed for the total.
 */
export function abstractWorkbook({ title, sheetName, columns, rows }: {
  title: string;
  sheetName: string;
  /** Columns after S. No. and Department; every one holds a count. */
  columns: AbstractColumn[];
  rows: { department: string; values: number[] }[];
}): Uint8Array {
  const head = ['S. No.', 'Department', ...columns.map(column => column.label)];
  const totals = columns.map((_, index) => rows.reduce((sum, row) => sum + (row.values[index] ?? 0), 0));
  const generated = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' });
  const aoa: (string | number)[][] = [
    [title, ...head.slice(1).map(() => '')],
    [`Generated ${generated} IST`, ...head.slice(1).map(() => '')],
    head,
    ...rows.map((row, index) => [index + 1, row.department, ...columns.map((_, c) => row.values[c] ?? 0)]),
    ['', 'Total', ...totals],
  ];
  const last = head.length - 1;
  const headerRow = 2;
  const totalRow = aoa.length - 1;
  const sheet = XLSX.utils.aoa_to_sheet(aoa);
  sheet['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: last } }, { s: { r: 1, c: 0 }, e: { r: 1, c: last } }];
  sheet['!cols'] = [7, 34, ...columns.map(column => column.width ?? 14)].map(wch => ({ wch }));
  sheet['!rows'] = [{ hpt: 24 }, {}, { hpt: 30 }];

  const thin = { style: 'thin', color: { rgb: '94A3B8' } };
  const box = { top: thin, bottom: thin, left: thin, right: thin };
  aoa.forEach((line, r) => line.forEach((_, c) => {
    const cell = sheet[XLSX.utils.encode_cell({ r, c })];
    if (!cell) return;
    if (r === 0) {
      cell.s = { font: { bold: true, sz: 14, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: '0B2545' } }, alignment: { horizontal: 'center', vertical: 'center' } };
    } else if (r === 1) {
      cell.s = { font: { italic: true, sz: 9, color: { rgb: '475569' } }, alignment: { horizontal: 'center' } };
    } else if (r === headerRow) {
      cell.s = { font: { bold: true }, fill: { patternType: 'solid', fgColor: { rgb: 'D9E1F2' } }, border: box, alignment: { horizontal: 'center', vertical: 'center', wrapText: true } };
    } else {
      const total = r === totalRow;
      cell.s = {
        font: { bold: total, color: { rgb: '0F172A' } },
        fill: { patternType: 'solid', fgColor: { rgb: total ? 'F1F5F9' : 'FFFFFF' } },
        border: box,
        alignment: { horizontal: c === 1 ? 'left' : 'center', vertical: 'center', wrapText: c === 1 },
      };
    }
  }));

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName.slice(0, 31));
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

/** Response headers for an .xlsx download named `<prefix>-<date>.xlsx`. */
export function xlsxHeaders(prefix: string): HeadersInit {
  return {
    'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Content-Disposition': `attachment; filename="${prefix}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    'Cache-Control': 'no-store',
  };
}
