/**
 * Bandobast scheme helpers: zones, sectors, duty points and lenient duty parsing.
 * The scheme itself belongs to the current project (see ./scheme); nothing here is fixed to one event.
 */

import { currentScheme, type DutyPoint, type PoliceSectorItem, type PoliceZoneItem } from './scheme';

export type { DutyPoint, PoliceSectorItem, PoliceZoneItem } from './scheme';
export { POLICE_RANKS } from './ranks';

/** Zones of the current project's scheme, in scheme order. */
export function policeZones(): PoliceZoneItem[] {
  return currentScheme().zones;
}

export const SECURITY_COMPONENTS_LIST = [
  'ACT TEAMS',
  'ASC TEAMS',
  'AREA DOMINATION TEAMS',
  'ROAD OPENING PARTY',
  'AR GUARDS',
  'BDDS / QRT',
  'OCTOPUS (QRT)',
  'GREYHOUNDS (AREA DOMINATION)',
  'APSP BATTALION GUARDS',
  'CONVOY / PILOT / ESCORT',
  'OTHERS',
] as const;

/**
 * Cleanly formats the Zone line on the badge:
 * "ZONE: [ZONE NAME]"
 */
export function formatPoliceBadgeZone(zoneName?: string | null): string {
  // An officer not yet allotted shows that plainly instead of a made-up zone.
  if (!zoneName || !zoneName.trim()) {
    return 'ZONE: NOT YET ALLOTTED';
  }
  const clean = zoneName.trim().toUpperCase();
  if (clean.startsWith('ZONE:')) return clean;
  if (clean.startsWith('ZONE -')) return `ZONE: ${clean.replace(/^ZONE\s*-\s*\d*\s*:?\s*/i, '')}`;
  return `ZONE: ${clean}`;
}

/**
 * Returns formatted sector number and sector name for the Permitted Access Zones box
 */
export function formatPoliceSectorAccess(
  sectorNumber?: string | null,
  sectorName?: string | null,
  customSector?: string | null,
  securityComponent?: string | null
): { sectorNumber: string; sectorName: string } {
  // Not yet allotted: no sector number or name to show.
  const sNum = (sectorNumber || '—').trim().toUpperCase();

  let sName = (sectorName || 'NOT YET ALLOTTED').trim().toUpperCase();
  // A card sector name set on the pass (or the "OTHERS" custom location) is printed instead of the scheme name.
  if (customSector && customSector.trim()) {
    sName = customSector.trim().toUpperCase();
  }

  if (securityComponent && securityComponent.trim() && securityComponent.toUpperCase() !== 'NONE') {
    sName = `${sName} / ${securityComponent.trim().toUpperCase()}`;
  }

  return {
    sectorNumber: sNum.startsWith('SECTOR') ? sNum : `SECTOR ${sNum}`,
    sectorName: sName,
  };
}

// Apostrophes are dropped ("it’s" = "its"), and the scheme's own spelling "Accomodations" counts as "Accommodations".
const normalizeDutyName = (value: string) => value.toLowerCase().replace(/['’‘`]/g, '')
  .replace(/accomodation/g, 'accommodation').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * A duty cell as written in scheme documents: en / em dashes become "-", curly quotes plain, and a trailing
 * "(2 shifts)" note is dropped ("Sector-1(A) IISER main gate and inside (2 Shifts)").
 */
const cleanDutyValue = (value: string) => value.replace(/[–—‒−]/g, '-').replace(/[’‘`]/g, "'")
  .replace(/\s*\((?:\d+|two|three)\s*shifts?\)\s*$/i, '').replace(/\s+/g, ' ').trim();

/** A zone given by name: its name, its name with the subtitle ("Venues (IISER and IIT)"), or a name starting with it. */
const zoneByName = (value: string) => {
  const wanted = normalizeDutyName(value);
  if (!wanted) return undefined;
  const zones = policeZones();
  return zones.find(item => normalizeDutyName(item.name) === wanted || normalizeDutyName(item.id) === wanted ||
      normalizeDutyName(`${item.name} ${item.subtitle ?? ''}`) === wanted || normalizeDutyName(value.replace(/\(.*\)/g, '')) === normalizeDutyName(item.name))
    ?? zones.find(item => wanted.startsWith(`${normalizeDutyName(item.name)} `));
};

const romanDutyNumbers = [
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
  'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV',
];
const dutyNumber = (code: string) => /^\d+$/.test(code)
  ? Number(code)
  : romanDutyNumbers.indexOf(code.toUpperCase()) + 1;

/** Every point of the current project: the scheme's (codes such as Z2-S1-A-03) followed by those added in the app (N-...). */
export function allDutyPoints(): DutyPoint[] {
  return currentScheme().points;
}

/** Points for a sector, optionally narrowed to one sub-sector. */
export function dutyPointsFor(zoneName?: string | null, sectorNumber?: string | null, subSector?: string | null): DutyPoint[] {
  if (!zoneName || !sectorNumber) return [];
  return allDutyPoints().filter(point => point.zone === zoneName && point.sectorNumber === sectorNumber &&
    (subSector === undefined || point.subSector === (subSector || null)));
}

export function findDutyPoint(code?: string | null): DutyPoint | undefined {
  return code ? allDutyPoints().find(point => point.code === code) : undefined;
}

/**
 * Splits the stored posting into zone, sector and sub-sector.
 * police_sector_name holds the sub-sector when one was chosen, otherwise the sector name.
 */
export function resolveDutyPosting(zoneName?: string | null, sectorNumber?: string | null, sectorName?: string | null) {
  const zone = policeZones().find(item => item.name === zoneName);
  const sector = zone?.sectors.find(item => item.number === sectorNumber);
  const subSector = sector?.subSectors?.find(item => item === sectorName) ?? null;
  return { zone, sector, subSector };
}

/* ------------------------------------------------------------------ */
/* Lenient duty parsing for personnel import                              */
/* ------------------------------------------------------------------ */

export interface ParsedDutyAssignment {
  /** Non-blocking note: the officer still imports, with duty kept down to the last level that matched. */
  dutyWarning: string;
  police_zone: string;
  police_sector_number: string;
  police_sector_name: string;
  police_point_code: string;
  police_point_name: string;
}

const findSubSector = (sector: PoliceSectorItem, raw: string) => {
  const subs = sector.subSectors ?? [];
  // "Sector-1(A): Route BB ..." and "1(A)-Hon'ble Prime Minister of India" name the sub-sector by its code.
  const value = cleanDutyValue(raw).replace(/^sector\s*-?\s*/i, '');
  const wanted = normalizeDutyName(value);
  if (!wanted) return undefined;
  const withoutCode = (name: string) => normalizeDutyName(name.replace(/^\d+\(\w\)\s*/, ''));
  const byName = subs.find(name => normalizeDutyName(name) === wanted || withoutCode(name) === wanted);
  if (byName) return byName;
  const code = value.match(/^(?:(\d+)\s*)?\(?([a-z])\)?(?=$|[\s:,.-])/i);
  if (code && (!code[1] || 'Sector ' + code[1] === sector.number)) {
    const byCode = subs.find(name => new RegExp(`^\\d+\\(${code[2]}\\)`, 'i').test(name));
    if (byCode) return byCode;
  }
  // A distinctive part of the name ("ASC teams"), only when exactly one sub-sector has it.
  if (wanted.length >= 4) {
    const partial = subs.filter(name => ` ${withoutCode(name)} `.includes(` ${wanted} `) || ` ${wanted} `.includes(` ${withoutCode(name)} `));
    if (partial.length === 1) return partial[0];
  }
  return undefined;
};

/**
 * Resolves zone → sector → sub-sector → point from imported cells as deeply as they allow.
 * Blank cells are fine (no duty). Unrecognised cells never block the row: they are dropped
 * and reported in dutyWarning.
 */
export function parsePoliceDutyAssignment(
  zoneValue: string,
  sectorValue: string,
  sectorNameValue: string,
  subSectorValue = '',
  pointValue = '',
): ParsedDutyAssignment {
  const result: ParsedDutyAssignment = {
    dutyWarning: '', police_zone: '', police_sector_number: '', police_sector_name: '', police_point_code: '', police_point_name: '',
  };
  const values = [zoneValue, sectorValue, sectorNameValue, subSectorValue, pointValue].map(value => cleanDutyValue(value));
  [zoneValue, sectorValue, sectorNameValue, subSectorValue, pointValue] = values;
  if (!values.some(Boolean)) return result;

  // "2", "II", "Zone-2", "Zone 2: Venues", "Zone - 2 Venues (IISER and IIT)", or the zone's name.
  const zoneCode = zoneValue.match(/^(?:zone\s*[-:.#]?\s*(?:(?:no\.?|number)\s*[-:.]?\s*)?)?(\d+|[ivx]+)(?![a-z0-9])\s*[-:.,]?\s*(.*)$/i);
  const zone = zoneCode
    ? policeZones().find(item => item.number === dutyNumber(zoneCode[1]))
    : zoneByName(zoneValue);
  if (!zone) {
    result.dutyWarning = zoneValue
      ? `Zone "${zoneValue}" is not in the bandobast scheme. Imported without a duty posting.`
      : 'A sector was given without a zone. Imported without a duty posting.';
    return result;
  }
  result.police_zone = zone.name;
  const warnings: string[] = [];
  if (zoneCode?.[2] && zoneByName(zoneCode[2]) !== zone) {
    warnings.push(`Zone name "${zoneCode[2]}" differs from Zone ${zone.number}: ${zone.name}; the zone number was used.`);
  }

  // Sector: by number ("1", "I", "Sector-1", "Sector 1(A)") or by sector / sub-sector name.
  // "1", "I", "Sector-1", "Sector 1(A)", "Sector-10, TOWN TRAFFIC", "Sector - 1 - IISER ...", "Sector 1 AR Component".
  const sectorCode = sectorValue.match(/^(?:sector\s*[-:.#]?\s*(?:(?:no\.?|number)\s*[-:.]?\s*)?)?(\d+|[ivx]+)(?![a-z0-9])\s*(?:\(([a-z])\)|-?\s*([a-z])(?=\s*(?:[-:,.]|$)))?\s*[-:,.]?\s*(.*)$/i);  const nameCandidates = [sectorNameValue, sectorCode ? sectorCode[4] ?? '' : sectorValue].filter(Boolean);
  let sector = sectorCode ? zone.sectors.find(item => item.number === 'Sector ' + dutyNumber(sectorCode[1])) : undefined;
  if (!sector && nameCandidates.length) {
    sector = zone.sectors.find(item => nameCandidates.some(value =>
      normalizeDutyName(item.name) === normalizeDutyName(value) || Boolean(findSubSector(item, value))));
  }
  if (!sector) {
    if (sectorValue || sectorNameValue || subSectorValue || pointValue) {
      warnings.push(`Sector "${sectorValue || sectorNameValue || subSectorValue}" is not in Zone ${zone.number}. Imported with the zone only.`);
    }
    result.dutyWarning = warnings.join(' ');
    return result;
  }
  result.police_sector_number = sector.number;
  result.police_sector_name = sector.name;

  // Sub-sector: explicit column, the letter in "1(A)", or a sector-name cell that names a sub-sector.
  const letter = sectorCode?.[2] || sectorCode?.[3];
  const subCandidates = [subSectorValue, letter ? `${dutyNumber(sectorCode![1])}(${letter})` : '', ...nameCandidates].filter(Boolean);
  let subSector: string | undefined;
  for (const value of subCandidates) {
    subSector = findSubSector(sector, value);
    if (subSector) break;
  }
  if (subSector) {
    result.police_sector_name = subSector;
  } else if (subSectorValue || letter) {
    warnings.push(`Sub-sector "${subSectorValue || letter}" is not under ${sector.number}. Imported with the sector only.`);
  } else if (sectorNameValue && normalizeDutyName(sectorNameValue) !== normalizeDutyName(sector.name)) {
    if (sector.subSectors?.includes('OTHERS')) {
      result.police_sector_name = 'OTHERS';
    } else {
      warnings.push(`Sector name "${sectorNameValue}" does not match ${sector.number}: ${sector.name}; the sector number was used.`);
    }
  }

  // Point: by name, by serial number within the sub-sector/sector, or by point code.
  if (pointValue) {
    const scoped = dutyPointsFor(zone.name, sector.number, subSector ?? undefined);
    const wanted = normalizeDutyName(pointValue);
    const serial = pointValue.match(/^(?:p(?:oint)?\s*)?(\d{1,3})$/i)?.[1];
    const point = findDutyPoint(pointValue.toUpperCase())
      ?? scoped.find(item => normalizeDutyName(item.name) === wanted)
      ?? (serial && (subSector || !sector.subSectors?.length) ? scoped[Number(serial) - 1] : undefined);
    if (point && point.zone === zone.name && point.sectorNumber === sector.number) {
      result.police_point_code = point.code;
      result.police_point_name = point.name;
      if (point.subSector) result.police_sector_name = point.subSector;
    } else {
      warnings.push(`Point "${pointValue}" is not in this sector. Imported without a point.`);
    }
  }

  result.dutyWarning = warnings.join(' ');
  return result;
}
