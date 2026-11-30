import * as XLSX from 'xlsx';
import { parsePoliceDutyAssignment } from '@/core/domain/police-zones';
import { normalizeRank } from '@/core/domain/ranks';
import { parseAgeYears, parseDateOfBirth } from './officer-age';
import { formatPhotoUrl } from './identity-validation';
import { readEmbeddedPersonnelPhotos, readXlsPersonnelPhotos } from './personnel-workbook-photos';

/** Photos of an old-format .xls workbook (a compound file starting D0 CF 11 E0), or nothing for other files. */
function xlsPhotos(buffer: ArrayBuffer, photoColumn: number, sourceRows: ReadonlySet<number>) {
  const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
  if (head[0] !== 0xD0 || head[1] !== 0xCF || head[2] !== 0x11 || head[3] !== 0xE0) return undefined;
  try {
    const container = XLSX.CFB.read(new Uint8Array(buffer), { type: 'array' });
    const stream = XLSX.CFB.find(container, 'Workbook') ?? XLSX.CFB.find(container, 'Book');
    const content = stream?.content;
    if (!content) return undefined;
    return readXlsPersonnelPhotos(content instanceof Uint8Array ? content : Uint8Array.from(content as ArrayLike<number>), photoColumn, sourceRows);
  } catch {
    // Pictures that cannot be read are captured at the desk instead; the officer rows still import.
    return undefined;
  }
}

const columns = {
  full_name: ['Full Name', 'Name', 'Officer Name', 'Personnel Name'],
  rank: ['Designation or Rank', 'Designation / Rank', 'Rank', 'Designation'],
  police_id_number: ['Police ID / Gen No', 'Police ID', 'Police ID Number', 'Gen No', 'GNO', 'G.No', 'Genl No', 'GL No', 'ID Number'],
  police_unit_district: ['District / Unit', 'District or Unit', 'District', 'Unit', 'Police Unit District'],
  mobile_number: ['Mobile Number', 'Mobile', 'Mobile No', 'MOBILENO', 'Phone Number'],
  govt_id_number: ['Aadhaar Number', 'Aadhaar', 'Aadhar Number', 'Aadhar', 'Aadhaar No', 'Aadhar No', 'Aadhaar Card Number',
    'Aadhar Card Number', 'Aadhaar Card No', 'Aadhar Card No', 'Govt ID Number'],
  police_zone: ['Zone Name', 'Zone', 'Bandobusth Zone', 'Police Zone'],
  police_zone_number: ['Zone Number', 'Zone No', 'Zone ID', 'Zone Code', 'Bandobusth Zone Number', 'Police Zone Number'],
  police_sector_number: ['Sector Number', 'Sector No', 'Police Sector Number', 'Sector ID', 'Sector Code', 'Sector'],
  police_sector_name: ['Sector Name', 'Location', 'Police Sector Name'],
  police_sub_sector: ['Sub-sector', 'Sub Sector', 'Subsector', 'Sub-sector Name', 'Sub Sector Name'],
  police_point: ['Point', 'Duty Point', 'Point Name', 'Point Code', 'Place of Duty'],
  date_of_birth: ['Date of Birth', 'DOB', 'D.O.B', 'Birth Date'],
  age_years: ['Age', 'Age (Years)', 'Age in Years'],
  force_category: ['Force', 'Force Category', 'Force Type'],
  police_station: ['Police Station', 'PS', 'PS Name', 'Station', 'Place of Working', 'PLACEOFWORKING'],
  gender: ['Gender', 'Sex'],
  security_component: ['Security Component', 'Component'],
  issuing_counter_id: ['Issuing Counter ID', 'Counter ID', 'Desk'],
  photo: ['Photograph Reference', 'Photo Reference', 'Photograph', 'Photo', 'Photos', 'Image', 'Photo Filename', 'Photo URL', 'Image URL',
    'Passport Photo', 'Passport Size Photo', 'Passport Photograph'],
} as const;

/**
 * Header spellings the names above do not cover ("Aadhar.No", "Cell No", "Officer's Name", "Passport Photo" ...).
 * Tested on the header in lower case with everything but letters and digits removed, and only for a field with no
 * exact match above, against columns no other field has taken.
 */
const headerPatterns: Partial<Record<keyof typeof columns, RegExp[]>> = {
  full_name: [/^(full)?names?$/, /^(officer|personnel|employee|staff|person)s?(full)?names?$/,
    /^(full)?nameof(the)?(officer|personnel|employee|staff|person)s?$/],
  rank: [/rank/, /desig/],
  police_id_number: [/^(g|gen|genl|gl|general)(no|number)$/, /policeid/, /^(pc|hc|badge|id|emp|employee)(no|number|id)$/],
  mobile_number: [/mob/, /^(cell|phone|contact|whatsapp)(no|number|num)?$/],
  govt_id_number: [/^a+dh?a+r/, /^uid(ai)?(no|number)?$/],
  police_station: [/policestation/, /^ps(name)?$/, /placeofwork/, /workingplace/, /station/],
  police_unit_district: [/district/, /^unit/],
  gender: [/gender/, /^sex$/],
  age_years: [/^age/],
  date_of_birth: [/birth/, /^dob/],
  force_category: [/^force/],
  photo: [/photo/, /image/, /picture/, /^pic/],
  // Duty columns ("Zone No.", "Bandobust Zone", "Sub Sector Name", "Duty Point Name" ...). Sub-sector is tested before
  // sector so "Sub-sector" is never read as the sector.
  police_sub_sector: [/^subsector/, /^sub(division|area)/],
  police_zone_number: [/^zone(no|num|number|code|id)$/],
  police_zone: [/^(bandobu?st|police|duty)?zone(name)?$/, /^zone/],
  police_sector_number: [/^(bandobu?st|police|duty)?sector(no|num|number|code|id)?$/],
  police_sector_name: [/^sectorname/, /^sector/],
  police_point: [/point/, /^placeofduty/, /^dutyplace/],
};

// "Zone (optional)" and "Zone" are the same column.
const normalizeHeader = (value: unknown) => String(value ?? '').toLowerCase().replace(/\(\s*optional\s*\)/g, '').replace(/[^a-z0-9]/g, '');

/** Column indexes per field: exact names first, then the patterns above for fields still missing. */
export function matchPersonnelColumns(header: unknown[]): Map<keyof typeof columns, number[]> {
  const fields = header.map(normalizeHeader);
  const indexes = new Map((Object.keys(columns) as (keyof typeof columns)[]).map(key => {
    const aliases = columns[key].map(normalizeHeader);
    return [key, aliases.map(alias => fields.indexOf(alias)).filter(index => index >= 0)];
  }));
  const taken = new Set([...indexes.values()].flat());
  for (const [key, patterns] of Object.entries(headerPatterns) as [keyof typeof columns, RegExp[]][]) {
    if (indexes.get(key)?.length) continue;
    const found = fields.findIndex((field, index) => field && !taken.has(index) && patterns.some(pattern => pattern.test(field)));
    if (found >= 0) {
      indexes.set(key, [found]);
      taken.add(found);
    }
  }
  return indexes;
}
const DUTY_FIELDS = ['police_zone', 'police_zone_number', 'police_sector_number', 'police_sector_name', 'police_sub_sector', 'police_point'] as const;

export interface PersonnelFileDuty {
  /** True when the sheet has any zone / sector / sub-sector / point column. */
  hasDutyColumns: boolean;
  /** A posting named by the sheet or file name ("Zone-1." sheet, "... Sector-1 ..." file), when the sheet has none. */
  suggestion: { police_zone: string; police_sector_number: string; police_sector_name: string } | null;
}

/**
 * Whether a personnel file carries duty postings in its columns and, if not, the posting its sheet or file name
 * gives (e.g. sheet "Zone-1." in "Renigunta - Zones 1 Sector-1- 173.xlsx"), to offer for every row.
 */
export function personnelFileDuty(buffer: ArrayBuffer, fileName: string): PersonnelFileDuty {
  const workbook = XLSX.read(buffer, { type: 'array', sheetRows: 1 });
  const sheetName = workbook.SheetNames[0] ?? '';
  const sheet = workbook.Sheets[sheetName];
  const header = sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '' })[0] ?? [] : [];
  const indexes = matchPersonnelColumns(header);
  const hasDutyColumns = DUTY_FIELDS.some(key => indexes.get(key)?.length);
  if (hasDutyColumns) return { hasDutyColumns, suggestion: null };

  const names = [sheetName, fileName.replace(/(\.(xlsx|xls|csv))+$/i, '')];
  const zoneCode = names.map(name => name.match(/\bzones?\s*[-–:.]?\s*(\d+|[ivx]+)\b/i)?.[1]).find(Boolean);
  const sector = names.map(name => name.match(/\bsector\s*[-–:.]?\s*(\d+|[ivx]+)(?:\s*\(([a-z])\))?/i)).find(Boolean);
  if (!zoneCode) return { hasDutyColumns, suggestion: null };
  const duty = parsePoliceDutyAssignment(zoneCode, sector ? `${sector[1]}${sector[2] ? `(${sector[2]})` : ''}` : '', '', '', '');
  return {
    hasDutyColumns,
    suggestion: duty.police_zone
      ? { police_zone: duty.police_zone, police_sector_number: duty.police_sector_number, police_sector_name: duty.police_sector_name }
      : null,
  };
}

export function parsePolicePersonnel(buffer: ArrayBuffer) {
  const workbook = XLSX.read(buffer, { type: 'array', raw: true, bookFiles: true });
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const rows = sheet ? XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: true }) : [];
  const [header, ...data] = rows;
  if (!header || !data.length) throw new Error('Upload a spreadsheet with a header and at least one officer.');

  const fields = header.map(normalizeHeader);
  const indexes = matchPersonnelColumns(header);
  const required = [['full_name', 'Full Name'], ['mobile_number', 'Mobile Number'], ['govt_id_number', 'Aadhaar Number']] as const;
  const missing = required.filter(([key]) => !indexes.get(key)?.length).map(([, label]) => label);
  if (missing.length) {
    const found = header.map(value => String(value ?? '').trim()).filter(Boolean).join(', ');
    throw new Error(`No ${missing.join(', ')} column found in the first row of the first sheet. ` +
      `Include Full Name, Mobile Number and Aadhaar Number columns. Headers found: ${found || 'none'}.`);
  }
  const start = XLSX.utils.decode_range(sheet['!ref'] || 'A1').s;
  const declaredPhotoIndex = indexes.get('photo')?.[0] ?? -1;
  const photoIndex = declaredPhotoIndex >= 0 ? declaredPhotoIndex : fields.findIndex(field => field.startsWith('passportsizephoto'));
  const results = data.flatMap((row, i) => {
    const read = (key: keyof typeof columns) =>
      indexes.get(key)?.map(index => String(row[index] ?? '').trim()).find(Boolean) ?? '';
    const name = read('full_name');
    const mobile = read('mobile_number');
    const aadhaar = read('govt_id_number');
    if (!row.some(value => String(value ?? '').trim())) return [];
    const sourceRow = start.r + i + 2;
    const photoCell = photoIndex < 0 ? undefined : sheet[XLSX.utils.encode_cell({ r: sourceRow - 1, c: start.c + photoIndex })];
    const photoValue = photoCell?.l?.Target || String(row[photoIndex] ?? '').trim();
    const photoReference = /^(?:desk[_ ]capture|—|none)$/i.test(photoValue) ? '' : photoValue;
    const zone = read('police_zone');
    const zoneNumber = read('police_zone_number');
    const zoneValue = zoneNumber && zone && zoneNumber.toLowerCase() !== zone.toLowerCase()
      ? zoneNumber + ': ' + zone
      : zoneNumber || zone;
    const { dutyWarning, ...duty } = parsePoliceDutyAssignment(
      zoneValue, read('police_sector_number'), read('police_sector_name'), read('police_sub_sector'), read('police_point'),
    );
    const dobCell = indexes.get('date_of_birth')?.map(index => row[index]).find(value => String(value ?? '').trim());
    const district = read('police_unit_district');
    return [{
      sourceRow,
      photoReference,
      dutyWarning,
      record: {
        full_name: name,
        rank: normalizeRank(read('rank')),
        police_id_number: read('police_id_number'),
        police_unit_district: district,
        institution_other: district,
        mobile_number: mobile,
        govt_id_number: aadhaar,
        ...duty,
        date_of_birth: parseDateOfBirth(dobCell),
        age_years: parseAgeYears(read('age_years')),
        force_category: read('force_category'),
        police_station: read('police_station'),
        gender: read('gender'),
        security_component: read('security_component'),
        issuing_counter_id: read('issuing_counter_id'),
      },
    }];
  });
  if (!results.length) throw new Error('The spreadsheet contains no officer rows.');
  if (results.length > 5000) throw new Error('Import at most 5000 records at once.');
  const files = (workbook as XLSX.WorkBook & { files?: Parameters<typeof readEmbeddedPersonnelPhotos>[0] }).files;
  const sourceRows = new Set(results.map(row => row.sourceRow));
  const photos = photoIndex < 0 ? undefined
    : files ? readEmbeddedPersonnelPhotos(files, sheetName, start.c + photoIndex, sourceRows)
      : xlsPhotos(buffer, start.c + photoIndex, sourceRows);
  return results.map(row => ({ ...row, embeddedPhoto: photos?.get(row.sourceRow) }));
}

export type PolicePersonnelRow = ReturnType<typeof parsePolicePersonnel>[number] & { dutyEdited?: boolean };

export function policePersonnelPhotoUrl(reference: string) {
  if (!/^https?:\/\//i.test(reference)) return undefined;
  try {
    const url = new URL(reference);
    if (url.username || url.password) return undefined;
    return formatPhotoUrl(url.href);
  } catch {
    return undefined;
  }
}

export async function readPolicePersonnelPhoto(file: Blob) {
  if (file.size > 20 * 1024 * 1024) throw new Error('The photo exceeds 20 MB.');
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 600 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the photo.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    image.close();
  }
}
