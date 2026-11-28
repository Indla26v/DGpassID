/**
 * Rank-wise strength required per sector (and some sub-sectors), as given by the current project's scheme.
 * Columns follow the scheme: SP, Addl. SP, DSP, CI, SI, ASI/HC, PC, WPC, HG.
 */
import { rankGroupOf } from './ranks';
import { currentScheme, requirementKey, SCHEME_RANK_COLUMNS, type RankRequirement, type SchemeRankColumn } from './scheme';

export { SCHEME_RANK_COLUMNS } from './scheme';
export type { RankRequirement, SchemeRankColumn } from './scheme';

/** Rank-wise requirement for a sector or sub-sector, if the scheme gives one. */
export function schemeRequirement(zoneName: string, sectorNumber: string, subSector?: string | null): RankRequirement | undefined {
  const scheme = currentScheme();
  const zone = scheme.zones.find(item => item.name === zoneName);
  return zone ? scheme.requirements[requirementKey(zone.number, sectorNumber, subSector)] : undefined;
}

export function requirementTotal(requirement: RankRequirement): number {
  return Object.values(requirement).reduce((sum, count) => sum + (count ?? 0), 0);
}

/** Scheme column a rank or rank group counts against (AR component ranks have no civil column). */
export function schemeColumnOf(rankOrGroup?: string | null): SchemeRankColumn | null {
  const group = rankGroupOf(rankOrGroup) || (rankOrGroup ?? '');
  return (SCHEME_RANK_COLUMNS as readonly string[]).includes(group) ? group as SchemeRankColumn : null;
}
