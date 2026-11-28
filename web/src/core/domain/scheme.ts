/**
 * The bandobast scheme of the project being worked on: zones, sectors, sub-sectors, duty points and the
 * rank-wise allotment. It is loaded from the database per project (see modules/projects) instead of being
 * fixed in code.
 *
 * Code everywhere reads it through currentScheme():
 * - on the server, from the request's project (set by withProject in modules/projects/project-context);
 * - in the browser, from the project the SchemeProvider loaded.
 */

export const SCHEME_RANK_COLUMNS = ['SP', 'Addl. SP', 'DSP', 'CI', 'SI', 'ASI/HC', 'PC', 'WPC', 'HG'] as const;
export type SchemeRankColumn = (typeof SCHEME_RANK_COLUMNS)[number];
export type RankRequirement = Partial<Record<SchemeRankColumn, number>>;

export interface PoliceSectorItem {
  number: string;
  name: string;
  subSectors?: string[];
  allocation?: number;
}

export interface PoliceZoneItem {
  id: string;
  number: number;
  name: string;
  subtitle?: string;
  totalAllocation: number;
  sectors: PoliceSectorItem[];
}

export interface DutyPoint {
  code: string;
  name: string;
  zone: string;
  sectorNumber: string;
  subSector: string | null;
  /** Added in the app (custom_duty_points) rather than read from the scheme. */
  custom?: boolean;
}

export type ProjectStatus = 'ONGOING' | 'COMPLETED';

export interface ProjectInfo {
  id: number;
  name: string;
  shortName: string | null;
  venue: string | null;
  validFrom: string | null;
  validTo: string | null;
  signatoryDesignation: string | null;
  status: ProjectStatus;
  schemeFile: string | null;
  schemeUploadedAt: string | null;
}

export interface SchemeData {
  project: ProjectInfo | null;
  zones: PoliceZoneItem[];
  /** Keyed by requirementKey(zoneNumber, sectorNumber, subSector). */
  requirements: Record<string, RankRequirement>;
  /** Scheme points first (in scheme order), then points added in the app. */
  points: DutyPoint[];
}

export const requirementKey = (zoneNumber: number, sectorNumber: string, subSector?: string | null) =>
  `${zoneNumber}|${sectorNumber}|${subSector ?? ''}`;

export const EMPTY_SCHEME: SchemeData = { project: null, zones: [], requirements: {}, points: [] };

/* ------------------------------------------------------------------ */

let clientScheme: SchemeData | null = null;
let serverResolver: (() => SchemeData | null) | null = null;
let warned = false;

/** Browser: the project the SchemeProvider loaded. */
export function setClientScheme(scheme: SchemeData | null) {
  clientScheme = scheme;
}

/** Server: how to find the request's scheme (installed by modules/projects/project-context). */
export function setSchemeResolver(resolver: () => SchemeData | null) {
  serverResolver = resolver;
}

export function currentScheme(): SchemeData {
  const scheme = serverResolver?.() ?? clientScheme;
  if (!scheme) {
    if (typeof window === 'undefined' && !warned) {
      warned = true;
      console.warn('currentScheme() was called outside a project request; using an empty scheme.');
    }
    return EMPTY_SCHEME;
  }
  return scheme;
}

/** The project being worked on, or null before any project exists. */
export function currentProject(): ProjectInfo | null {
  return currentScheme().project;
}

export function isProjectReadOnly(project: ProjectInfo | null | undefined = currentProject()): boolean {
  return project?.status === 'COMPLETED';
}

/** "27 Nov 2026" style label for a project date (YYYY-MM-DD). */
export function projectDateLabel(value?: string | null): string {
  if (!value) return '';
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(date.getTime())
    ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : value;
}
