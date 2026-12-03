/** Checks and cleans department staff fields sent by the form, the import and the filters (server side). */
import { parsePoliceDutyAssignment } from '@/core/domain/police-zones';
import { normalizeDepartment, normalizeStaffDutyPoint, pointsMatching, postingForPoint, STAFF_STATUSES, type StaffStatus } from '@/core/domain/department-staff';
import { cleanAadhaarNumber, cleanMobileNumber, validateGovernmentId, validateMobile } from '@/lib/identity-validation';
import type { StaffFilters, StaffInput, StaffPosting } from './department-staff.repository';
import { isAppPhotoLink } from '@/lib/photo-storage';

const text = (value: unknown, max: number) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
const PHOTO = /^(https?:\/\/[^\s]+$|data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$)/i;
export const POSTING_KEYS = ['police_zone', 'police_sector_number', 'police_sector_name', 'police_sub_sector', 'police_point_code', 'custom_duty_point'] as const;

const NO_POSTING: StaffPosting = {
  police_zone: null, police_sector_number: null, police_sector_name: null, police_point_code: null, police_point_name: null,
};

/**
 * A custom duty point stores its text alone. Scheme points use their code or name to find their zone and sector.
 * With a zone given, the posting fields are read as for the police import. All fields are null for an empty posting.
 */
export function parsePosting(record: Record<string, unknown>): { posting: StaffPosting; warning: string } {
  if ('custom_duty_point' in record) {
    const value = record.custom_duty_point;
    if (value != null && typeof value !== 'string') throw new Error('Enter the duty point as text.');
    const dutyPoint = normalizeStaffDutyPoint(value ?? '');
    return { posting: { ...NO_POSTING, police_point_name: dutyPoint || null }, warning: '' };
  }
  const pointText = text(record.police_point_code, 255);
  if (!text(record.police_zone, 255) && pointText) {
    const matches = pointsMatching(pointText);
    if (matches.length === 1) return { posting: postingForPoint(matches[0]), warning: '' };
    return {
      posting: NO_POSTING,
      warning: matches.length
        ? `Duty point "${pointText}" is in ${matches.length} places. Imported without a duty point: give its code, or its zone and sector.`
        : `Duty point "${pointText}" is not in the scheme. Imported without a duty point.`,
    };
  }
  const { dutyWarning, ...duty } = parsePoliceDutyAssignment(
    text(record.police_zone, 255), text(record.police_sector_number, 64), text(record.police_sector_name, 255),
    text(record.police_sub_sector, 255), text(record.police_point_code, 255),
  );
  return {
    warning: dutyWarning,
    posting: {
      police_zone: duty.police_zone || null,
      police_sector_number: duty.police_zone ? duty.police_sector_number || null : null,
      police_sector_name: duty.police_zone ? duty.police_sector_name || null : null,
      police_point_code: duty.police_zone ? duty.police_point_code || null : null,
      police_point_name: duty.police_zone ? duty.police_point_name || null : null,
    },
  };
}

/**
 * One staff row. With allowIncomplete a bad mobile, Aadhaar or photo is left blank and reported in `flags`;
 * otherwise it is an error. Name and department are always required.
 */
export function parseStaffRecord(record: Record<string, unknown>, allowIncomplete: boolean): { input: StaffInput; flags: string[]; warning: string } {
  const flags: string[] = [];
  const full_name = text(record.full_name, 255).toUpperCase();
  if (!full_name) throw new Error('Full Name is required.');
  const department = normalizeDepartment(record.department);
  if (!department) throw new Error('Department is required.');

  let mobile = cleanMobileNumber(String(record.mobile_number ?? ''));
  if (mobile || !allowIncomplete) {
    try { validateMobile(mobile); } catch (error) {
      if (!allowIncomplete) throw error;
      flags.push(`Mobile ${String(record.mobile_number ?? '').trim()}: ${error instanceof Error ? error.message : 'invalid'}`);
      mobile = '';
    }
  } else flags.push('Mobile (blank): add it later with Edit');
  let aadhaar = cleanAadhaarNumber(String(record.govt_id_number ?? ''));
  if (aadhaar) {
    try { validateGovernmentId('Aadhaar', aadhaar); } catch (error) {
      if (!allowIncomplete) throw error;
      flags.push(`Aadhaar ending ${aadhaar.slice(-4)}: ${error instanceof Error ? error.message : 'invalid'}`);
      aadhaar = '';
    }
  }
  const photo = typeof record.photo_url === 'string' ? record.photo_url.trim() : '';
  const photoOk = !photo || isAppPhotoLink(photo) || (photo.length <= 2_000_000 && PHOTO.test(photo));
  if (!photoOk && !allowIncomplete) throw new Error('Use a valid photo link or a JPEG, PNG or WebP photo.');
  if (!photoOk) flags.push('Photo could not be used: capture it later with Edit.');

  const input: StaffInput = {
    full_name, department,
    ...('district' in record ? { district: text(record.district, 120) || null } : {}),
    office: text(record.office, 255) || null,
    designation: text(record.designation, 120) || null,
    employee_id: text(record.employee_id, 64).toUpperCase() || null,
    mobile_number: mobile,
    govt_id_number: aadhaar,
    photo_url: photoOk && photo ? photo : null,
  };
  let warning = '';
  if (POSTING_KEYS.some(key => key in record)) {
    const parsed = parsePosting(record);
    input.posting = parsed.posting;
    warning = parsed.warning;
  }
  return { input, flags, warning };
}

export function parseFilters(params: URLSearchParams): StaffFilters {
  const value = (key: string) => params.get(key)?.trim().slice(0, 200) || undefined;
  const posting = value('posting');
  const status = value('status');
  return {
    search: value('search'),
    department: value('department'),
    zone: value('zone'),
    sector: value('sector'),
    point: value('point'),
    posting: posting === 'POSTED' || posting === 'NOT_POSTED' ? posting : undefined,
    status: (STAFF_STATUSES as readonly string[]).includes(status ?? '') ? status as StaffStatus : undefined,
  };
}

export function idList(value: unknown, max = 5000): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(item => typeof item === 'string' && /^[0-9a-f-]{36}$/i.test(item)))].slice(0, max) as string[];
}

/** The list's spelling of a department typed in another letter case ("fisheries" → "Fisheries"), else the name as given. */
export function canonicalDepartment(name: string, known: readonly string[]): string {
  return known.find(item => item.toLowerCase() === name.toLowerCase()) ?? name;
}
