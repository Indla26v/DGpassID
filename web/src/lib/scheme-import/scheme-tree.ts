/**
 * The scheme as read from a workbook and edited on the review screen, before it is saved to a project.
 * Shared by the parser (server), the review screen (browser) and the save endpoint (server).
 */
import { SCHEME_RANK_COLUMNS, type RankRequirement, type SchemeRankColumn } from '@/core/domain/scheme';

export interface SchemePointDraft {
  name: string;
  requirement: RankRequirement;
  /** Text the sheet had in place of numbers, e.g. "force already shown in Sector 1". */
  note?: string;
}

export interface SchemeSubSectorDraft {
  /** Full label stored on postings, e.g. "1(A) IISER main gate and inside". */
  name: string;
  points: SchemePointDraft[];
  /** Total row of the sheet, when it had one (for checking the sum). */
  sheetTotal?: RankRequirement;
  /** Strength given directly instead of adding up duty points (e.g. a sub-sector with no points yet). */
  requirementOverride?: RankRequirement;
}

export interface SchemeSectorDraft {
  number: number;
  name: string;
  points: SchemePointDraft[];
  subSectors: SchemeSubSectorDraft[];
  sheetTotal?: RankRequirement;
  /** Requirement given directly (zones that appear only in the abstract). Otherwise the points / sub-sectors add up. */
  requirementOverride?: RankRequirement;
}

export interface SchemeZoneDraft {
  number: number;
  name: string;
  subtitle?: string;
  sectors: SchemeSectorDraft[];
  /** Total in the workbook's abstract ("All Zones" sheet), for checking. */
  abstractTotal?: number;
  sheet?: string;
}

export interface SchemeWarning {
  level: 'warning' | 'info';
  message: string;
  zone?: number;
  sector?: number;
}

export interface SchemeDraft {
  title?: string;
  zones: SchemeZoneDraft[];
  warnings: SchemeWarning[];
}

export const RANKS: readonly SchemeRankColumn[] = SCHEME_RANK_COLUMNS;

export function addRequirements(...items: (RankRequirement | undefined)[]): RankRequirement {
  const sum: RankRequirement = {};
  for (const item of items) {
    if (!item) continue;
    for (const rank of RANKS) {
      const value = item[rank] ?? 0;
      if (value) sum[rank] = (sum[rank] ?? 0) + value;
    }
  }
  return sum;
}

export const requirementSum = (requirement?: RankRequirement) =>
  RANKS.reduce((total, rank) => total + (requirement?.[rank] ?? 0), 0);

export function sameRequirement(a?: RankRequirement, b?: RankRequirement): boolean {
  return RANKS.every(rank => (a?.[rank] ?? 0) === (b?.[rank] ?? 0));
}

export const subSectorRequirement = (sub: SchemeSubSectorDraft): RankRequirement =>
  sub.requirementOverride ?? addRequirements(...sub.points.map(point => point.requirement));

export const sectorRequirement = (sector: SchemeSectorDraft): RankRequirement =>
  sector.requirementOverride ?? addRequirements(
    ...sector.points.map(point => point.requirement),
    ...sector.subSectors.map(subSectorRequirement),
  );

export const zoneRequirement = (zone: SchemeZoneDraft) => addRequirements(...zone.sectors.map(sectorRequirement));

/** "1(A)" style code at the start of a sub-sector label, if any. */
export const subSectorLetter = (label: string) => label.match(/^\d+\(([A-Z])\)/i)?.[1]?.toUpperCase() ?? null;

/** Checks a draft before saving; returns problems that must be fixed (empty when it can be saved). */
export function validateDraft(draft: SchemeDraft): string[] {
  const problems: string[] = [];
  if (!draft.zones.length) problems.push('The scheme has no zones.');
  const zoneNumbers = new Set<number>();
  const zoneNames = new Set<string>();
  for (const zone of draft.zones) {
    const label = `Zone ${zone.number}`;
    if (!Number.isInteger(zone.number) || zone.number < 1 || zone.number > 99) problems.push(`${label}: zone number must be 1-99.`);
    if (zoneNumbers.has(zone.number)) problems.push(`${label} appears twice.`);
    zoneNumbers.add(zone.number);
    if (!zone.name.trim()) problems.push(`${label}: enter a name.`);
    if (zoneNames.has(zone.name.trim().toLowerCase())) problems.push(`Two zones are named "${zone.name}".`);
    zoneNames.add(zone.name.trim().toLowerCase());
    if (!zone.sectors.length) problems.push(`${label}: add at least one sector.`);
    const sectorNumbers = new Set<number>();
    for (const sector of zone.sectors) {
      const sLabel = `${label} Sector ${sector.number}`;
      if (!Number.isInteger(sector.number) || sector.number < 1 || sector.number > 199) problems.push(`${sLabel}: sector number must be 1-199.`);
      if (sectorNumbers.has(sector.number)) problems.push(`${sLabel} appears twice.`);
      sectorNumbers.add(sector.number);
      if (!sector.name.trim()) problems.push(`${sLabel}: enter a name.`);
      const subNames = new Set<string>();
      for (const sub of sector.subSectors) {
        if (!sub.name.trim()) problems.push(`${sLabel}: a sub-sector has no name.`);
        if (subNames.has(sub.name.trim().toLowerCase())) problems.push(`${sLabel}: sub-sector "${sub.name}" appears twice.`);
        subNames.add(sub.name.trim().toLowerCase());
      }
      const pointNames = (points: SchemePointDraft[], where: string) => {
        const seen = new Set<string>();
        for (const point of points) {
          const key = point.name.trim().toLowerCase();
          if (!key) problems.push(`${where}: a duty point has no name.`);
          else if (seen.has(key)) problems.push(`${where}: duty point "${point.name}" appears twice.`);
          seen.add(key);
          for (const rank of RANKS) {
            const value = point.requirement[rank];
            if (value !== undefined && (!Number.isInteger(value) || value < 0 || value > 100000)) {
              problems.push(`${where}: "${point.name}" has an invalid ${rank} count.`);
            }
          }
        }
      };
      pointNames(sector.points, sLabel);
      for (const sub of sector.subSectors) pointNames(sub.points, `${sLabel} ${sub.name}`);
    }
  }
  return problems.slice(0, 50);
}
