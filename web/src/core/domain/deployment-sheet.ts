/**
 * Sector-wise deployment list ("Final" sheet format): officers grouped under a heading per
 * Zone / Sector / Sub-sector / Duty point (points in scheme order, then officers not yet on a point), numbered from 1 inside each group, senior ranks first.
 * Shared by the Excel, CSV and PDF exports. No path aliases (loaded directly by the tests).
 */
import { allDutyPoints, findDutyPoint, policeZones } from './police-zones';
import { normalizeRank, rankSeniority } from './ranks';
import { currentProject } from './scheme';

export interface SheetOfficer {
  full_name: string;
  rank: string | null;
  police_id_number: string | null;
  police_station?: string | null;
  mobile_number: string;
  district: string;
  police_zone: string | null;
  police_sector_number: string | null;
  police_sector_name: string | null;
  police_custom_sector?: string | null;
  police_point_code?: string | null;
  police_point_name?: string | null;
}

export const SECTOR_WISE_COLUMNS = ['S. No.', 'Rank', 'G.No.', 'Name', 'Place of working', 'Mobile No.', 'District'] as const;
/** Title of sector-wise deployment sheets: the project's name and venue. */
export function sectorWiseTitle(): string {
  const project = currentProject();
  return [project?.name, project?.venue].filter(Boolean).join(', ').toUpperCase() + '.';
}
export const SECTOR_WISE_SUBTITLE = 'SECTOR WISE FORCE DEPLOYMENT';
export const NOT_ALLOTTED = 'Not allotted to a zone';

export interface SectorWiseBlock {
  /** Heading lines, e.g. ["Zone 2: Venues", "Sector 1: … | Sub-sector: 1(A) …", "Duty point: IISER main gate"]. */
  heading: string[];
  /** Officer rows in SECTOR_WISE_COLUMNS order, numbered from 1. */
  rows: string[][];
}

const BIG = 1_000_000;

export function buildSectorWiseBlocks(officers: SheetOfficer[]): SectorWiseBlock[] {
  const groups = new Map<string, { order: number[]; heading: string[]; officers: SheetOfficer[] }>();
  // Scheme order of the duty points, so point blocks follow the scheme.
  const pointOrder = new Map(allDutyPoints().map((point, index) => [point.code, index]));
  // Places (zone / sector / sub-sector) where at least one officer is on a point: the others there get a "not yet" block.
  const placeKey = (officer: SheetOfficer) => [officer.police_zone, officer.police_sector_number, officer.police_sector_name].join('|');
  const placesWithPoints = new Set(officers.filter(officer => officer.police_point_code || officer.police_point_name?.trim()).map(placeKey));

  for (const officer of officers) {
    const zoneName = (officer.police_zone ?? '').trim();
    let order: number[];
    let heading: string[];
    if (!zoneName) {
      order = [BIG, 0, 0, 0];
      heading = [NOT_ALLOTTED];
    } else {
      const zoneIndex = policeZones().findIndex(item => item.name === zoneName);
      const zone = zoneIndex >= 0 ? policeZones()[zoneIndex] : undefined;
      const sectorIndex = zone ? zone.sectors.findIndex(item => item.number === officer.police_sector_number) : -1;
      const sector = zone && sectorIndex >= 0 ? zone.sectors[sectorIndex] : undefined;
      const subSectorIndex = sector?.subSectors?.indexOf(officer.police_sector_name ?? '') ?? -1;
      const subSector = subSectorIndex >= 0 ? sector!.subSectors![subSectorIndex] : null;

      const zoneLabel = zone ? `Zone ${zone.number}: ${zone.name}` : zoneName;
      const customName = officer.police_sector_name === 'OTHERS' && officer.police_custom_sector ? officer.police_custom_sector : officer.police_sector_name;
      const sectorLabel = sector ? `${sector.number}: ${sector.name}`
        : officer.police_sector_number ? `${officer.police_sector_number}${customName ? `: ${customName}` : ''}` : 'Sector not assigned';

      const point = findDutyPoint(officer.police_point_code);
      const pointName = point?.name ?? officer.police_point_name?.trim() ?? '';
      order = [
        zone ? zone.number : BIG - 1,
        sector ? sectorIndex : BIG,
        // Officers posted to the sector itself come before its sub-sectors.
        subSector ? subSectorIndex : -1,
        // Duty points in scheme order, then officers here who are not on a point yet.
        pointName ? (point ? pointOrder.get(point.code) ?? BIG - 1 : BIG - 1) : BIG,
      ];
      // One line each: zone, then sector (with its sub-sector), then the duty point.
      heading = [zoneLabel, subSector ? `${sectorLabel} | Sub-sector: ${subSector}` : sectorLabel];
      if (pointName) heading.push(`Duty point: ${pointName}`);
      else if (placesWithPoints.has(placeKey(officer))) heading.push('Duty point: not yet assigned');
    }

    const key = heading.join('\n');
    const group = groups.get(key) ?? { order, heading, officers: [] };
    group.officers.push(officer);
    groups.set(key, group);
  }

  const compareOrder = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
    return 0;
  };

  return [...groups.values()]
    .sort((a, b) => compareOrder(a.order, b.order) || a.heading.join('\n').localeCompare(b.heading.join('\n')))
    .map(group => ({
      heading: group.heading,
      rows: group.officers
        .slice()
        .sort((a, b) => rankSeniority(a.rank) - rankSeniority(b.rank) || a.full_name.localeCompare(b.full_name))
        .map((officer, index) => [
          String(index + 1),
          normalizeRank(officer.rank),
          officer.police_id_number ?? '',
          officer.full_name,
          officer.police_station ?? '',
          officer.mobile_number ?? '',
          officer.district ?? '',
        ]),
    }));
}

/** IST timestamp for export footers, e.g. "26/11/2026, 14:05 IST". */
export function istTimestamp(date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(date) + ' IST';
}
