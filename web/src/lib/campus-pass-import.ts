/**
 * Reads a Campus & Agencies pass file (.xlsx, .xls, .csv): Full Name, Father / Spouse Name, Category (Internal /
 * External), Institution, Staff Role or Agency, Designation, Dept / Hostel / Quarter, Mobile, ID Type, ID Number,
 * Zones A / B / C and Photo. Columns a file leaves out can be given once for every row on the Import screen.
 */
import * as XLSX from 'xlsx';
import { readEmbeddedPersonnelPhotos } from './personnel-workbook-photos';
import { xlsPhotos } from './department-staff-import';

export type CampusCategory = 'INTERNAL' | 'EXTERNAL';
export const CAMPUS_INSTITUTIONS = ['IISER', 'IIT', 'ICI'] as const;
export type CampusInstitution = (typeof CAMPUS_INSTITUTIONS)[number];
export const CAMPUS_ID_TYPES = ['Aadhaar', 'Institute ID', 'Voter ID', 'PAN Card', 'Driving License', 'Passport'] as const;

const columns = {
  full_name: ['Full Name', 'Name', 'Name of the Person', 'Cardholder Name', 'Person Name', 'Staff Name', 'Student Name'],
  father_or_spouse_name: ['Father or Spouse Name', 'Father / Spouse Name', "Father's / Spouse's Name", 'Father Name', 'Father’s Name', 'Spouse Name', 'Guardian Name', 'S/o, D/o, W/o'],
  category: ['Category', 'Personnel Category', 'Personnel Type', 'Internal / External', 'Type'],
  institution: ['Institution', 'Institute', 'Campus', 'Organisation / Institution'],
  staff_role: ['Staff Role', 'Role', 'Staff Category', 'Personnel Role', 'Member Type'],
  agency: ['Agency', 'Department', 'Agency / Department', 'External Department', 'Organisation', 'Organization', 'Agency Name'],
  designation: ['Designation', 'Designation or Trade', 'Trade', 'Post', 'Rank'],
  dept_hostel_quarter: ['Dept / Hostel / Quarter', 'Dept Hostel Quarter', 'Hostel', 'Quarter', 'Hostel / Quarter', 'Room', 'Address', 'Department / Hostel'],
  mobile_number: ['Mobile Number', 'Mobile', 'Mobile No', 'Phone Number', 'Phone', 'Cell No', 'Contact Number'],
  govt_id_type: ['ID Type', 'Govt ID Type', 'Government ID Type', 'ID Proof', 'ID Proof Type'],
  govt_id_number: ['ID Number', 'Govt ID Number', 'Government ID Number', 'ID Proof Number', 'Aadhaar Number', 'Aadhaar', 'Aadhar Number', 'Aadhar', 'Aadhaar No', 'Institute ID'],
  zone_a: ['Zone A', 'Zone-A', 'Hostel Zone', 'Zone A (Hostel)'],
  zone_b: ['Zone B', 'Zone-B', 'Academic Zone', 'Zone B (Academic)'],
  zone_c: ['Zone C', 'Zone-C', 'Utility Zone', 'Service Zone', 'Zone C (Utility)'],
  zones: ['Zones', 'Access Zones', 'Zone Access', 'Zone'],
  photo: ['Photo', 'Photograph', 'Photos', 'Image', 'Photo URL', 'Passport Photo', 'Passport Size Photo', 'Photograph Reference'],
} as const;
type Field = keyof typeof columns;

/** Other spellings, tested on the header in lower case with only letters and digits. */
const patterns: Partial<Record<Field, RegExp[]>> = {
  full_name: [/^(full)?names?$/, /^(staff|employee|person|student|cardholder)s?(full)?names?$/, /^nameof(the)?(staff|employee|person|student)/],
  father_or_spouse_name: [/father/, /spouse/, /guardian/, /^(s|d|w)o/],
  institution: [/^institut/, /^campus/],
  staff_role: [/role/],
  agency: [/^agency/, /^dep(artmen)?t/, /organi[sz]ation/],
  designation: [/desig/, /^trade$/, /^post$/],
  dept_hostel_quarter: [/hostel/, /quarter/, /^room/],
  mobile_number: [/mob/, /^(cell|phone|contact|whatsapp)(no|number|num)?$/],
  govt_id_type: [/(id|proof)type$/, /^idproof$/],
  govt_id_number: [/^a+dh?a+r/, /(id|proof)(no|number|num)$/, /^govtid$/],
  zone_a: [/^zonea/, /hostelzone/],
  zone_b: [/^zoneb/, /academiczone/],
  zone_c: [/^zonec/, /(utility|service)zone/],
  zones: [/zones/, /^zoneaccess/],
  photo: [/photo/, /image/, /picture/, /^pic/],
};
const normalizeHeader = (value: unknown) => String(value ?? '').toLowerCase().replace(/\(\s*optional\s*\)/g, '').replace(/[^a-z0-9]/g, '');

function matchColumns(header: unknown[]): Map<Field, number> {
  const fields = header.map(normalizeHeader);
  const found = new Map<Field, number>();
  for (const key of Object.keys(columns) as Field[]) {
    const index = columns[key].map(normalizeHeader).map(alias => fields.indexOf(alias)).find(item => item >= 0);
    if (index !== undefined && ![...found.values()].includes(index)) found.set(key, index);
  }
  const taken = new Set(found.values());
  for (const [key, list] of Object.entries(patterns) as [Field, RegExp[]][]) {
    if (found.has(key)) continue;
    const index = fields.findIndex((field, i) => field && !taken.has(i) && list.some(pattern => pattern.test(field)));
    if (index >= 0) { found.set(key, index); taken.add(index); }
  }
  return found;
}

/** "Internal", "Institute staff", "External", "Agency" ... → INTERNAL / EXTERNAL, '' when not said. */
export function campusCategory(raw: string): CampusCategory | '' {
  const value = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (!value) return '';
  if (/^(external|ext|agency|outside|externalagency|outsider|visitor)/.test(value)) return 'EXTERNAL';
  if (/^(internal|int|institute|institution|campus|inhouse)/.test(value)) return 'INTERNAL';
  return '';
}

/** "IISER Tirupati", "iit", "ICU" → IISER / IIT / ICI, '' when not one of them. */
export function campusInstitution(raw: string): CampusInstitution | '' {
  const value = raw.toUpperCase().replace(/[^A-Z]/g, '');
  if (!value) return '';
  if (value.startsWith('IISER') || value.includes('INDIANINSTITUTEOFSCIENCEEDUCATION')) return 'IISER';
  if (value.startsWith('IIT') || value.includes('INDIANINSTITUTEOFTECHNOLOGY')) return 'IIT';
  if (value.startsWith('ICI') || value.startsWith('ICU') || value.includes('CULINARY')) return 'ICI';
  return '';
}

/** A government ID type in the list's spelling (default Aadhaar when blank). */
export function campusIdType(raw: string): string {
  const value = raw.toLowerCase().replace(/[^a-z]/g, '');
  if (!value || /^aa?dh?aa?r/.test(value) || value === 'uid') return 'Aadhaar';
  if (/institute|college|student|staffid|employeeid/.test(value)) return 'Institute ID';
  if (/voter|epic/.test(value)) return 'Voter ID';
  if (/pan/.test(value)) return 'PAN Card';
  if (/driv|licen|dl/.test(value)) return 'Driving License';
  if (/passport/.test(value)) return 'Passport';
  return raw.trim();
}

const YES = /^(y|yes|true|1|x|✓|✔|allowed|access|a|b|c)$/i;
/** A Yes / No zone cell: true, false, or undefined when blank. */
const zoneCell = (raw: string): boolean | undefined => (raw.trim() ? YES.test(raw.trim()) : undefined);

export interface CampusFileFacts {
  /** Columns present, so the Import screen asks only for what the file leaves out. */
  has: Record<'category' | 'institution' | 'staff_role' | 'agency' | 'zones', boolean>;
}

function readSheet(buffer: ArrayBuffer, sheetRows?: number) {
  const workbook = XLSX.read(buffer, { type: 'array', raw: true, bookFiles: !sheetRows, ...(sheetRows ? { sheetRows } : {}) });
  const sheetName = workbook.SheetNames[0] ?? '';
  const sheet = workbook.Sheets[sheetName];
  const rows = sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: true }) : [];
  return { workbook, sheetName, sheet, rows };
}

export function campusFileFacts(buffer: ArrayBuffer): CampusFileFacts {
  const indexes = matchColumns(readSheet(buffer, 1).rows[0] ?? []);
  return {
    has: {
      category: indexes.has('category'),
      institution: indexes.has('institution'),
      staff_role: indexes.has('staff_role'),
      agency: indexes.has('agency'),
      zones: ['zone_a', 'zone_b', 'zone_c', 'zones'].some(key => indexes.has(key as Field)),
    },
  };
}

export function parseCampusPasses(buffer: ArrayBuffer) {
  const { workbook, sheetName, sheet, rows } = readSheet(buffer);
  const [header, ...data] = rows;
  if (!header || !data.length) throw new Error('Upload a spreadsheet with a header row and at least one person.');
  const indexes = matchColumns(header);
  if (!indexes.has('full_name')) {
    const found = header.map(value => String(value ?? '').trim()).filter(Boolean).join(', ');
    throw new Error(`No Full Name column found in the first row of the first sheet. Headers found: ${found || 'none'}.`);
  }
  const start = XLSX.utils.decode_range(sheet['!ref'] || 'A1').s;
  const photoIndex = indexes.get('photo') ?? -1;
  const results = data.flatMap((row, i) => {
    if (!row.some(value => String(value ?? '').trim())) return [];
    const read = (key: Field) => { const index = indexes.get(key); return index === undefined ? '' : String(row[index] ?? '').trim(); };
    const sourceRow = start.r + i + 2;
    const photoCell = photoIndex < 0 ? undefined : sheet[XLSX.utils.encode_cell({ r: sourceRow - 1, c: start.c + photoIndex })];
    const photoValue = photoCell?.l?.Target || (photoIndex < 0 ? '' : String(row[photoIndex] ?? '').trim());
    // A "Category" cell may hold Internal / External, or a staff role such as "Student".
    const categoryCell = read('category');
    const category = campusCategory(categoryCell);
    const staffRole = read('staff_role') || (!category && categoryCell ? categoryCell : '');
    // "Zones" cell: "A, B", "A B C", "All".
    const zonesCell = read('zones').toUpperCase();
    const fromList = (letter: string) => (zonesCell ? zonesCell.includes('ALL') || new RegExp(`(^|[^A-Z])${letter}([^A-Z]|$)`).test(zonesCell) : undefined);
    const zone = (key: 'zone_a' | 'zone_b' | 'zone_c', letter: string) => zoneCell(read(key)) ?? fromList(letter);
    const idNumber = read('govt_id_number');
    return [{
      sourceRow,
      photoReference: /^https?:\/\//i.test(photoValue) ? photoValue : '',
      record: {
        full_name: read('full_name').toUpperCase(),
        father_or_spouse_name: read('father_or_spouse_name').toUpperCase(),
        category,
        institution: campusInstitution(read('institution')),
        institutionText: read('institution'),
        staff_role: staffRole,
        agency: read('agency'),
        designation: read('designation'),
        dept_hostel_quarter: read('dept_hostel_quarter'),
        mobile_number: read('mobile_number'),
        govt_id_type: indexes.has('govt_id_type') ? campusIdType(read('govt_id_type')) : '',
        govt_id_number: idNumber.replace(/^="?|"$/g, ''),
        zone_a: zone('zone_a', 'A'),
        zone_b: zone('zone_b', 'B'),
        zone_c: zone('zone_c', 'C'),
      },
    }];
  });
  if (!results.length) throw new Error('The spreadsheet has no rows.');
  if (results.length > 5000) throw new Error('Import at most 5000 passes at once.');
  const files = (workbook as XLSX.WorkBook & { files?: Parameters<typeof readEmbeddedPersonnelPhotos>[0] }).files;
  const sourceRows = new Set(results.map(row => row.sourceRow));
  const photos = photoIndex < 0 ? undefined
    : files ? readEmbeddedPersonnelPhotos(files, sheetName, start.c + photoIndex, sourceRows)
      : xlsPhotos(buffer, start.c + photoIndex, sourceRows);
  return results.map(row => ({ ...row, embeddedPhoto: photos?.get(row.sourceRow) }));
}

export type CampusPassRow = ReturnType<typeof parseCampusPasses>[number];

/** The campus template: header row and two example rows, as a workbook to download. */
export function campusTemplateWorkbook(): XLSX.WorkBook {
  const rows = [
    ['Full Name', 'Father / Spouse Name', 'Category', 'Institution', 'Staff Role', 'Agency', 'Designation', 'Dept / Hostel / Quarter',
      'Mobile Number', 'ID Type', 'ID Number', 'Zone A', 'Zone B', 'Zone C', 'Photo'],
    ['K. RAVI KUMAR', 'K. SUBBA RAO', 'Internal', 'IISER', 'Faculty Members', '', 'Assistant Professor', 'Dept of Physics',
      '9848012345', 'Aadhaar', '270625123456', 'Yes', 'Yes', 'No', ''],
    ['M. SURESH', 'M. VENKATAIAH', 'External', 'IIT', '', 'Electricity', 'Lineman', '',
      '9440123456', 'Aadhaar', '345612890123', 'No', 'Yes', 'Yes', ''],
  ];
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = [24, 22, 11, 11, 20, 18, 20, 22, 14, 13, 16, 8, 8, 8, 24].map(wch => ({ wch }));
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Campus passes');
  return book;
}
