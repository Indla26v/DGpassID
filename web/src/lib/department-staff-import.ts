/**
 * Reads a department staff file (.xlsx, .xls, .csv) for the Departments tab: Name, Department, Designation, Office,
 * Mobile, Aadhaar, Employee ID, an optional posting (Zone / Sector / Sub-sector / Point) and photos (cells, links or
 * pictures placed on the sheet). Only a Name column is required.
 */
import * as XLSX from 'xlsx';
import { parsePoliceDutyAssignment } from '@/core/domain/police-zones';
import { departmentInName, normalizeDepartment, pointsMatching, postingForPoint } from '@/core/domain/department-staff';
import { readEmbeddedPersonnelPhotos, readXlsPersonnelPhotos } from './personnel-workbook-photos';
import { personnelFileDuty, type PersonnelFileDuty } from './police-personnel-import';

const columns = {
  full_name: ['Full Name', 'Name', 'Staff Name', 'Employee Name', 'Name of the Employee', 'Name of the Staff', 'Person Name'],
  department: ['Department', 'Dept', 'Department Name', 'Dept Name', 'Organisation', 'Organization'],
  office: ['Office', 'Office Name', 'Unit', 'Office / Unit', 'Section', 'Wing', 'Place of Working', 'Working Place'],
  designation: ['Designation', 'Post', 'Role', 'Rank', 'Cadre', 'Designation / Post'],
  employee_id: ['Employee ID', 'Emp ID', 'Employee No', 'Emp No', 'ID Number', 'Staff ID', 'CFMS ID'],
  mobile_number: ['Mobile Number', 'Mobile', 'Mobile No', 'Phone Number', 'Phone', 'Cell No', 'Contact Number'],
  govt_id_number: ['Aadhaar Number', 'Aadhaar', 'Aadhar Number', 'Aadhar', 'Aadhaar No', 'Aadhar No', 'Aadhaar Card Number'],
  police_zone: ['Zone Name', 'Zone', 'Bandobust Zone', 'Duty Zone'],
  police_zone_number: ['Zone Number', 'Zone No', 'Zone Code'],
  police_sector_number: ['Sector Number', 'Sector No', 'Sector Code', 'Sector'],
  police_sector_name: ['Sector Name', 'Location'],
  police_sub_sector: ['Sub-sector', 'Sub Sector', 'Subsector', 'Sub-sector Name', 'Sub Sector Name'],
  police_point: ['Point', 'Duty Point', 'Point Name', 'Point Code', 'Place of Duty'],
  photo: ['Photo', 'Photograph', 'Photos', 'Image', 'Photo URL', 'Passport Photo', 'Passport Size Photo'],
} as const;
type Field = keyof typeof columns;

/** Spellings the names above miss, tested on the header in lower case with only letters and digits. */
const patterns: Partial<Record<Field, RegExp[]>> = {
  full_name: [/^(full)?names?$/, /^(staff|employee|person|officer)s?(full)?names?$/, /^nameof(the)?(staff|employee|person|officer)s?$/],
  department: [/^dep(artmen)?t/, /organi[sz]ation/],
  designation: [/desig/, /^post$/, /^role$/, /cadre/],
  employee_id: [/^(emp|employee|staff)(id|no|number|code)$/, /cfms/],
  mobile_number: [/mob/, /^(cell|phone|contact|whatsapp)(no|number|num)?$/],
  govt_id_number: [/^a+dh?a+r/, /^uid(ai)?(no|number)?$/],
  office: [/^office/, /placeofwork/, /workingplace/, /^unit/],
  photo: [/photo/, /image/, /picture/, /^pic/],
  police_sub_sector: [/^subsector/],
  police_zone_number: [/^zone(no|num|number|code|id)$/],
  police_zone: [/^(bandobu?st|police|duty)?zone(name)?$/, /^zone/],
  police_sector_number: [/^(bandobu?st|police|duty)?sector(no|num|number|code|id)?$/],
  police_sector_name: [/^sectorname/, /^sector/],
  police_point: [/point/, /^placeofduty/, /^dutyplace/],
};
const normalizeHeader = (value: unknown) => String(value ?? '').toLowerCase().replace(/\(\s*optional\s*\)/g, '').replace(/[^a-z0-9]/g, '');

function matchColumns(header: unknown[]): Map<Field, number> {
  const fields = header.map(normalizeHeader);
  const found = new Map<Field, number>();
  for (const key of Object.keys(columns) as Field[]) {
    const index = columns[key].map(normalizeHeader).map(alias => fields.indexOf(alias)).find(item => item >= 0);
    if (index !== undefined) found.set(key, index);
  }
  const taken = new Set(found.values());
  for (const [key, list] of Object.entries(patterns) as [Field, RegExp[]][]) {
    if (found.has(key)) continue;
    const index = fields.findIndex((field, i) => field && !taken.has(i) && list.some(pattern => pattern.test(field)));
    if (index >= 0) { found.set(key, index); taken.add(index); }
  }
  return found;
}

const POSTING_FIELDS: Field[] = ['police_zone', 'police_zone_number', 'police_sector_number', 'police_sector_name', 'police_sub_sector', 'police_point'];

export interface StaffFileFacts {
  /** True when every row says its department. */
  hasDepartmentColumn: boolean;
  /** A department named by the sheet or file name ("Revenue staff.xlsx"), for "Department for every row". */
  departmentSuggestion: string;
  /** Posting columns, or the posting the sheet / file name gives (same rules as the police import). */
  duty: PersonnelFileDuty;
}

function readSheet(buffer: ArrayBuffer, sheetRows?: number) {
  const workbook = XLSX.read(buffer, { type: 'array', raw: true, bookFiles: !sheetRows, ...(sheetRows ? { sheetRows } : {}) });
  const sheetName = workbook.SheetNames[0] ?? '';
  const sheet = workbook.Sheets[sheetName];
  const rows = sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: true }) : [];
  return { workbook, sheetName, sheet, rows };
}

export function staffFileFacts(buffer: ArrayBuffer, fileName: string): StaffFileFacts {
  const { sheetName, rows } = readSheet(buffer, 1);
  const indexes = matchColumns(rows[0] ?? []);
  return {
    hasDepartmentColumn: indexes.has('department'),
    departmentSuggestion: departmentInName(sheetName, fileName.replace(/(\.(xlsx|xls|csv))+$/i, '')),
    duty: personnelFileDuty(buffer, fileName),
  };
}

/** Pictures of an old-format .xls workbook, or nothing for other files. */
function xlsPhotos(buffer: ArrayBuffer, photoColumn: number, sourceRows: ReadonlySet<number>) {
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  if (head[0] !== 0xD0 || head[1] !== 0xCF || head[2] !== 0x11 || head[3] !== 0xE0) return undefined;
  try {
    const container = XLSX.CFB.read(new Uint8Array(buffer), { type: 'array' });
    const content = (XLSX.CFB.find(container, 'Workbook') ?? XLSX.CFB.find(container, 'Book'))?.content;
    if (!content) return undefined;
    return readXlsPersonnelPhotos(content instanceof Uint8Array ? content : Uint8Array.from(content as ArrayLike<number>), photoColumn, sourceRows);
  } catch {
    return undefined;
  }
}

/** A duty point named on its own (code or name), with a warning when it is not found or is in several places. */
function pointDuty(value: string, none: { dutyWarning: string; police_zone: string; police_sector_number: string; police_sector_name: string; police_point_code: string; police_point_name: string }) {
  const matches = pointsMatching(value);
  if (matches.length === 1) {
    const posting = postingForPoint(matches[0]);
    return { ...none, ...posting, police_sector_name: posting.police_sector_name ?? '' };
  }
  return {
    ...none,
    dutyWarning: matches.length
      ? `Duty point "${value}" is in ${matches.length} places: give its code, or choose the point after import.`
      : `Duty point "${value}" is not in the scheme: imported without a duty point.`,
  };
}

export function parseDepartmentStaff(buffer: ArrayBuffer) {
  const { workbook, sheetName, sheet, rows } = readSheet(buffer);
  const [header, ...data] = rows;
  if (!header || !data.length) throw new Error('Upload a spreadsheet with a header row and at least one staff member.');
  const indexes = matchColumns(header);
  if (!indexes.has('full_name')) {
    const found = header.map(value => String(value ?? '').trim()).filter(Boolean).join(', ');
    throw new Error(`No Name column found in the first row of the first sheet. Headers found: ${found || 'none'}.`);
  }
  const start = XLSX.utils.decode_range(sheet['!ref'] || 'A1').s;
  const photoIndex = indexes.get('photo') ?? -1;
  const hasPosting = POSTING_FIELDS.some(key => indexes.has(key));
  const results = data.flatMap((row, i) => {
    if (!row.some(value => String(value ?? '').trim())) return [];
    const read = (key: Field) => { const index = indexes.get(key); return index === undefined ? '' : String(row[index] ?? '').trim(); };
    const sourceRow = start.r + i + 2;
    const photoCell = photoIndex < 0 ? undefined : sheet[XLSX.utils.encode_cell({ r: sourceRow - 1, c: start.c + photoIndex })];
    const photoValue = photoCell?.l?.Target || (photoIndex < 0 ? '' : String(row[photoIndex] ?? '').trim());
    const zone = read('police_zone');
    const zoneNumber = read('police_zone_number');
    const zoneValue = zoneNumber && zone && zoneNumber.toLowerCase() !== zone.toLowerCase() ? `${zoneNumber}: ${zone}` : zoneNumber || zone;
    const none = { dutyWarning: '', police_zone: '', police_sector_number: '', police_sector_name: '', police_point_code: '', police_point_name: '' };
    const pointValue = read('police_point');
    // Staff are allotted straight to a duty point: a point code or name alone gives its zone and sector.
    const { dutyWarning, ...duty } = !hasPosting ? none : !zoneValue && pointValue ? pointDuty(pointValue, none)
      : parsePoliceDutyAssignment(zoneValue, read('police_sector_number'), read('police_sector_name'), read('police_sub_sector'), pointValue);
    return [{
      sourceRow,
      photoReference: /^https?:\/\//i.test(photoValue) ? photoValue : '',
      dutyWarning,
      /** True when the row has its own posting (columns with a value). */
      hasPosting: hasPosting && Boolean(duty.police_zone),
      record: {
        full_name: read('full_name').toUpperCase(),
        department: normalizeDepartment(read('department')),
        office: read('office'),
        designation: read('designation'),
        employee_id: read('employee_id'),
        mobile_number: read('mobile_number'),
        govt_id_number: read('govt_id_number'),
        ...duty,
      },
    }];
  });
  if (!results.length) throw new Error('The spreadsheet has no staff rows.');
  if (results.length > 5000) throw new Error('Import at most 5000 staff at once.');
  const files = (workbook as XLSX.WorkBook & { files?: Parameters<typeof readEmbeddedPersonnelPhotos>[0] }).files;
  const sourceRows = new Set(results.map(row => row.sourceRow));
  const photos = photoIndex < 0 ? undefined
    : files ? readEmbeddedPersonnelPhotos(files, sheetName, start.c + photoIndex, sourceRows)
      : xlsPhotos(buffer, start.c + photoIndex, sourceRows);
  return results.map(row => ({ ...row, embeddedPhoto: photos?.get(row.sourceRow) }));
}

export type DepartmentStaffRow = ReturnType<typeof parseDepartmentStaff>[number];
