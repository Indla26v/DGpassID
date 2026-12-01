/**
 * Reads department staff from Excel or CSV. Only a Name column is required. A Duty point column supplies text for
 * the card, and photos can be links, data URLs or pictures placed on the sheet.
 */
import * as XLSX from 'xlsx';
import { parsePoliceDutyAssignment } from '@/core/domain/police-zones';
import { departmentInName, normalizeDepartment, normalizeStaffDutyPoint, pointsMatching, postingForPoint } from '@/core/domain/department-staff';
import { readEmbeddedPersonnelPhotos, readXlsPersonnelPhotos } from './personnel-workbook-photos';

const columns = {
  full_name: ['Full Name', 'Name', 'Staff Name', 'Employee Name', 'Name of the Employee', 'Name of the Staff', 'Person Name'],
  department: ['Department', 'Dept', 'Department Name', 'Dept Name', 'Organisation', 'Organization'],
  district: ['District', 'District Name', 'Name of District'],
  place_of_working: ['Place of Working', 'Place of Work', 'Working Place', 'Workplace', 'Work Location'],
  office: ['Office', 'Office Name', 'Unit', 'Office / Unit', 'Section', 'Wing'],
  designation: ['Designation', 'Post', 'Role', 'Rank', 'Cadre', 'Designation / Post'],
  employee_id: ['Employee ID', 'Emp ID', 'Employee No', 'Emp No', 'ID Number', 'Staff ID', 'CFMS ID'],
  mobile_number: ['Mobile Number', 'Mobile', 'Mobile No', 'Phone Number', 'Phone', 'Cell No', 'Contact Number'],
  govt_id_number: ['Aadhaar Number', 'Aadhaar', 'Aadhar Number', 'Aadhar', 'Aadhaar No', 'Aadhar No', 'Aadhaar Card Number'],
  police_zone: ['Zone Name', 'Zone', 'Bandobust Zone', 'Duty Zone'],
  police_zone_number: ['Zone Number', 'Zone No', 'Zone Code'],
  police_sector_number: ['Sector Number', 'Sector No', 'Sector Code', 'Sector'],
  police_sector_name: ['Sector Name', 'Location'],
  police_sub_sector: ['Sub-sector', 'Sub Sector', 'Subsector', 'Sub-sector Name', 'Sub Sector Name'],
  duty_point: ['Duty Point', 'Point', 'Point Name', 'Place of Duty'],
  police_point_code: ['Point Code', 'Duty Point Code'],
  photo: ['Photo', 'Photograph', 'Photos', 'Image', 'Photo URL', 'Passport Photo', 'Passport Size Photo'],
} as const;
type Field = keyof typeof columns;

/** Header variants after stripping punctuation, whitespace and case. Anchors keep related fields distinct. */
const patterns: Record<Field, RegExp> = {
  full_name: /^(?:(?:staff|emp|employee|person|personnel|officer)?s?(?:full)?names?|nameof(?:the)?(?:staff(?:member)?|emp|employee|person|personnel|officer)s?)(?:in(?:english|blockletters|capitals))?$/,
  department: /^(?:(?:departments?|dept|depart|organi[sz]ation)(?:name)?|nameof(?:the)?(?:department|dept|organi[sz]ation))$/,
  district: /^(?:(?:(?:home|working|staff|employee|posting))?(?:district|dist)(?:name)?|nameof(?:the)?district)$/,
  place_of_working: /^(?:current|present|official)?(?:placeofwork(?:ing)?|workingplace|workplace|worklocation|workinglocation|postinglocation)(?:name|office|unit)?$/,
  office: /^(?:office|unit|section|wing)(?:name|unit|ofworking)?$/,
  designation: /^(?:(?:designations?|desig|desgn)(?:name|post|rank|cadre)?|(?:post|role)(?:name)?|rank|cadre)$/,
  employee_id: /^(?:(?:emp|employee|staff|cfms)(?:id|no|num|number|code)|cfms)$/,
  mobile_number: /^(?:primary|personal|contact)?(?:mobile(?:phone)?|mob|phone|cell(?:phone)?|contact|whatsapp)(?:no|num|number)?$/,
  govt_id_number: /^(?:(?:aadhaar|aadhar|adhar|adhaar|uidai|uid)(?:card)?(?:no|num|number|id)?(?:12digits?)?|(?:govt|government)idnumber)$/,
  photo: /^(?:(?:passport(?:size)?|staff|employee|profile)?(?:photo(?:graph)?s?|image|picture|pic)(?:url|link|file|data)?|url(?:of)?photo)$/,
  police_sub_sector: /^(?:police|duty)?subsector(?:name|no|number|code)?$/,
  police_zone_number: /^(?:bandobu?st|police|duty)?zone(?:no|num|number|code|id)$/,
  police_zone: /^(?:bandobu?st|police|duty)?zone(?:name)?$/,
  police_sector_number: /^(?:bandobu?st|police|duty)?sector(?:no|num|number|code|id)?$/,
  police_sector_name: /^(?:bandobu?st|police|duty)?sector(?:name|location)$/,
  duty_point: /^(?:(?:custom|assigned|allotted)?(?:duty)?point(?:name|no|num|number|location|details|text)?|(?:place|location)ofduty|dutyplace|dutylocation)$/,
  police_point_code: /^(?:duty)?point(?:code|id)$/,
};
const normalizeHeader = (value: unknown) => String(value ?? '').toLowerCase().replace(/\(\s*(?:optional|required|mandatory)\s*\)/g, '').replace(/[^a-z0-9]/g, '');
const nameHeaders = new Set(columns.full_name.map(normalizeHeader));

function matchColumns(header: unknown[]): Map<Field, number> {
  const fields = header.map(normalizeHeader);
  const found = new Map<Field, number>();
  for (const key of Object.keys(columns) as Field[]) {
    const index = columns[key].map(normalizeHeader).map(alias => fields.indexOf(alias)).find(item => item >= 0);
    if (index !== undefined) found.set(key, index);
  }
  const taken = new Set(found.values());
  for (const [key, pattern] of Object.entries(patterns) as [Field, RegExp][]) {
    if (found.has(key)) continue;
    const index = fields.findIndex((field, i) => !taken.has(i) && pattern.test(field));
    if (index >= 0) { found.set(key, index); taken.add(index); }
  }
  return found;
}

const POSTING_FIELDS: Field[] = ['duty_point', 'police_zone', 'police_zone_number', 'police_sector_number', 'police_sector_name', 'police_sub_sector', 'police_point_code'];

function schemePosting(read: (key: Field) => string) {
  const zone = read('police_zone');
  const zoneNumber = read('police_zone_number');
  const zoneValue = zoneNumber && zone && zoneNumber.toLowerCase() !== zone.toLowerCase() ? `${zoneNumber}: ${zone}` : zoneNumber || zone;
  const rawCode = read('police_point_code');
  const pointCode = /^(?:[-–—]+|none|n\/?a)$/i.test(rawCode) ? '' : rawCode;
  const matches = !zoneValue && pointCode ? pointsMatching(pointCode) : [];
  const { dutyWarning, police_point_name, ...duty } = matches.length === 1
    ? { ...postingForPoint(matches[0]), dutyWarning: '' }
    : parsePoliceDutyAssignment(zoneValue, read('police_sector_number'), read('police_sector_name'), read('police_sub_sector'), pointCode);
  const customPoint = duty.police_point_code ? '' : normalizeStaffDutyPoint(pointCode);
  return {
    posting: customPoint ? { custom_duty_point: customPoint } : duty.police_zone ? duty : null,
    dutyWarning: customPoint ? (zoneValue ? 'Scheme point could not be resolved. The duty point will be saved as text.' : '') : dutyWarning,
    dutyPointLabel: customPoint || police_point_name || [duty.police_zone, duty.police_sector_number].filter(Boolean).join(' · '),
  };
}

function findStaffHeader(rows: unknown[][]) {
  let nameOnly: { index: number; columns: Map<Field, number> } | undefined;
  for (const [index, row] of rows.entries()) {
    if (!row.some(value => {
      if (typeof value !== 'string') return false;
      const header = normalizeHeader(value);
      return nameHeaders.has(header) || patterns.full_name.test(header);
    })) continue;
    const columns = matchColumns(row);
    if (columns.size > 1) return { index, columns };
    nameOnly ??= { index, columns };
  }
  return nameOnly;
}

export interface StaffFileFacts {
  /** The 1-based spreadsheet row containing the column headers. */
  headerRow: number;
  /** True when the file has a department header. */
  hasDepartmentColumn: boolean;
  /** A department named by the sheet or file name ("Revenue staff.xlsx"), for "Department for every row". */
  departmentSuggestion: string;
  hasPostingColumns: boolean;
}

/** Pictures of an old-format .xls workbook, or nothing for other files. */
export function xlsPhotos(buffer: ArrayBuffer, photoColumn: number, sourceRows: ReadonlySet<number>) {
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

export function parseDepartmentStaff(buffer: ArrayBuffer, fileName: string) {
  const workbook = XLSX.read(buffer, { type: 'array', raw: true, bookFiles: true });
  const sheetName = workbook.SheetNames[0] ?? '';
  const sheet = workbook.Sheets[sheetName];
  const range = sheet?.['!ref'];
  if (!range) throw new Error('Upload a spreadsheet with a header row and at least one staff member.');
  const start = XLSX.utils.decode_range(range).s;
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: true });
  const header = findStaffHeader(rows);
  if (!header) throw new Error('No Name column found. Include a header row with Name or Full Name above the staff records.');

  const indexes = header.columns;
  const headerRow = start.r + header.index + 1;
  const headerLabels = [...indexes.values()].map(index => [index, normalizeHeader(rows[header.index][index])] as const);
  const data = rows.slice(header.index + 1);
  const photoIndex = indexes.get('photo') ?? -1;
  const results = data.flatMap((row, i) => {
    if (!row.some(value => String(value ?? '').trim())) return [];
    if (headerLabels.length > 1 && headerLabels.every(([index, label]) => normalizeHeader(row[index]) === label)) return [];
    const sourceRow = headerRow + i + 1;
    const read = (key: Field) => { const index = indexes.get(key); return index === undefined ? '' : String(row[index] ?? '').trim(); };
    const cell = (key: Field): XLSX.CellObject | undefined => {
      const index = indexes.get(key);
      return index === undefined ? undefined : sheet[XLSX.utils.encode_cell({ r: sourceRow - 1, c: start.c + index })];
    };
    const photoValue = cell('photo')?.l?.Target || read('photo');
    const pointCell = cell('duty_point');
    const dutyPoint = pointCell?.t === 'e' ? '' : normalizeStaffDutyPoint(pointCell?.w ?? read('duty_point'));
    const duty = dutyPoint
      ? { posting: { custom_duty_point: dutyPoint }, dutyWarning: '', dutyPointLabel: dutyPoint }
      : schemePosting(read);
    return [{
      sourceRow,
      photoReference: /^(?:https?:\/\/|data:image\/(?:jpeg|png|webp);base64,)/i.test(photoValue) ? photoValue : '',
      ...duty,
      record: {
        full_name: read('full_name').toUpperCase(),
        department: normalizeDepartment(read('department')),
        district: read('district'),
        office: read('place_of_working') || read('office'),
        designation: read('designation'),
        employee_id: read('employee_id'),
        mobile_number: read('mobile_number'),
        govt_id_number: read('govt_id_number'),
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
  const facts: StaffFileFacts = {
    headerRow,
    hasDepartmentColumn: indexes.has('department'),
    departmentSuggestion: departmentInName(sheetName, fileName.replace(/(\.(xlsx|xls|csv))+$/i, '')),
    hasPostingColumns: POSTING_FIELDS.some(key => indexes.has(key)),
  };
  return { facts, rows: results.map(row => ({ ...row, embeddedPhoto: photos?.get(row.sourceRow) })) };
}

export type DepartmentStaffRow = ReturnType<typeof parseDepartmentStaff>['rows'][number];
