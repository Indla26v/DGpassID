/**
 * Staff of other departments working during the bandobast (Departments tab). They are kept apart from the police
 * force (own table, own pass numbers) and are never counted against a zone's scheme strength.
 * No path aliases: safe for client and server code and for the tests.
 */
import type { PassEntity } from './entities/pass.entity';
import { allDutyPoints, policeZones, type DutyPoint } from './police-zones';

export const DEPARTMENTS = [
  'Revenue', 'R&B', 'Horticulture', 'Electrical', 'Sanitation', 'Food catering', 'Other drivers', 'I&PR', 'Medical',
  'Ambulances', 'Network services', 'Fire', 'Forest', 'NHAI', 'ITDC', 'CPWD', 'IB', 'Others',
] as const;

export const STAFF_STATUSES = ['READY_TO_PRINT', 'PRINTED', 'ISSUED', 'REVOKED'] as const;
export const STAFF_DUTY_POINT_MAX_LENGTH = 120;
export const normalizeStaffDutyPoint = (value: string) => value.trim().replace(/\s+/g, ' ').slice(0, STAFF_DUTY_POINT_MAX_LENGTH);
export type StaffStatus = (typeof STAFF_STATUSES)[number];
export const STAFF_STATUS_LABELS: Record<StaffStatus, string> = {
  READY_TO_PRINT: 'Ready to print', PRINTED: 'Printed', ISSUED: 'Handed over', REVOKED: 'Revoked',
};

export interface DepartmentStaff {
  id: string;
  pass_number: string;
  full_name: string;
  department: string;
  district: string | null;
  office: string | null;
  designation: string | null;
  employee_id: string | null;
  mobile_number: string;
  govt_id_number: string;
  photo_url: string | null;
  /** In Directory lists the photo itself is left out (photo_url null); this says whether one is saved. */
  has_photo?: boolean;
  police_zone: string | null;
  police_sector_number: string | null;
  police_sector_name: string | null;
  police_point_code: string | null;
  police_point_name: string | null;
  status: StaffStatus;
  printed_count: number;
  last_printed_at: string | null;
  verification_token: string;
  qr_payload: string;
  created_at: string;
  updated_at: string;
  /** Issuing authority (the SP), added when a record is read for its ID card. */
  authority_signature_url?: string | null;
  authority_name?: string | null;
  authority_title?: string | null;
}

export type DepartmentStaffAuthority = Pick<DepartmentStaff, 'authority_signature_url' | 'authority_name' | 'authority_title'>;

const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES: Record<string, string> = {
  randb: 'R&B', rb: 'R&B', roadsandbuildings: 'R&B', ipr: 'I&PR', iandpr: 'I&PR', informationandpublicrelations: 'I&PR',
  goodcatering: 'Food catering', catering: 'Food catering', food: 'Food catering', drivers: 'Other drivers', driver: 'Other drivers',
  ambulance: 'Ambulances', network: 'Network services', firestation: 'Fire', fireservices: 'Fire', forestdepartment: 'Forest',
  intelligencebureau: 'IB', other: 'Others', health: 'Medical', medicalandhealth: 'Medical', electricity: 'Electrical',
};

/** The listed department a typed value means ("R & B", "roads and buildings", "Medical dept"), else the value tidied. */
export function normalizeDepartment(raw?: unknown): string {
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!text) return '';
  const k = key(text).replace(/(department|dept)$/, '');
  return DEPARTMENTS.find(item => key(item) === k) ?? ALIASES[k] ?? text;
}

/** A listed department named in a sheet or file name ("Revenue staff.xlsx", "Sheet: Medical"), if any. */
export function departmentInName(...names: string[]): string {
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const name of names) {
    const k = key(name);
    if (!k) continue;
    // Long names anywhere in the name; short ones (IB, R&B, I&PR, NHAI ...) only as a word of their own.
    const found = DEPARTMENTS.filter(item => item !== 'Others').find(item => key(item).length > 4
      ? k.includes(key(item))
      : new RegExp(`(^|[^a-z])${escape(item.toLowerCase())}([^a-z]|$)`).test(name.toLowerCase()));
    if (found) return found;
    const alias = Object.keys(ALIASES).find(item => item.length > 4 && k.includes(item));
    if (alias && ALIASES[alias] !== 'Others') return ALIASES[alias];
  }
  return '';
}

/** "Revenue · Tahsildar office". */
export const staffDepartmentLine = (row: Pick<DepartmentStaff, 'department' | 'office'>) =>
  [row.department, row.office].map(item => (item ?? '').trim()).filter(Boolean).join(' · ');

/** The record shaped for the police Duty ID card component (department and designation in place of rank and number). */
export function staffCardPass(row: Partial<DepartmentStaff>): PassEntity {
  return {
    id: row.id ?? '',
    pass_number: row.pass_number ?? '',
    full_name: row.full_name ?? '',
    mobile_number: row.mobile_number ?? '',
    govt_id_type: 'Aadhaar',
    govt_id_number: row.govt_id_number ?? '',
    photo_url: row.photo_url ?? null,
    police_zone: row.police_zone ?? null,
    police_sector_number: row.police_sector_number ?? null,
    police_sector_name: row.police_sector_name ?? null,
    police_point_code: row.police_point_code ?? null,
    police_point_name: row.police_point_name ?? null,
    verification_token: row.verification_token ?? '',
    qr_payload: row.qr_payload ?? '',
    authority_signature_url: row.authority_signature_url ?? null,
    authority_name: row.authority_name ?? null,
    authority_title: row.authority_title ?? null,
    pass_type: 'POLICE_FORCE',
  } as unknown as PassEntity;
}

/** The stored posting for a duty point: its zone, sector and sub-sector come from the scheme. */
export function postingForPoint(point: DutyPoint) {
  const sector = policeZones().find(zone => zone.name === point.zone)?.sectors.find(item => item.number === point.sectorNumber);
  return {
    police_zone: point.zone,
    police_sector_number: point.sectorNumber,
    police_sector_name: point.subSector || sector?.name || null,
    police_point_code: point.code,
    police_point_name: point.name,
  };
}

const pointKey = (value: string) => value.toLowerCase().replace(/['’‘`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

/** Duty points a typed value means: its code, else every point with that name (names can repeat across sectors). */
export function pointsMatching(value: string): DutyPoint[] {
  const text = value.trim();
  if (!text) return [];
  const byCode = allDutyPoints().find(point => point.code.toLowerCase() === text.toLowerCase());
  if (byCode) return [byCode];
  const key = pointKey(text);
  return allDutyPoints().filter(point => pointKey(point.name) === key);
}

/** "Green room inside Airport · Zone 1 · Sector 1 · 1(A)": a point with where it is, for pickers and lists. */
export function pointLabel(point: DutyPoint): string {
  const zone = policeZones().find(item => item.name === point.zone);
  return [point.name, zone ? `Zone ${zone.number}` : point.zone, point.sectorNumber, point.subSector?.match(/^\S+/)?.[0]]
    .filter(Boolean).join(' · ');
}
