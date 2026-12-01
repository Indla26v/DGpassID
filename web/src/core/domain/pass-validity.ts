import type { PassEntity } from './entities/pass.entity';

export const CAMPUS_PASS_VALID_TO = '2026-12-06';
export const POLICE_PASS_VALID_TO_FALLBACK = '2026-12-02';
export const PASS_VALIDITY_FIELDS = ['valid_from_override', 'valid_to_override'] as const;
export const PASS_VALIDITY_ORDER_ERROR = 'Valid to must be on or after Valid from.';

const conferenceDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function toConferenceDate(date: string | Date): string {
  return conferenceDate.format(new Date(date));
}

export function getPassPrintedDate(pass: Partial<PassEntity>): string {
  if (pass.last_printed_at && Number.isFinite(new Date(pass.last_printed_at).getTime())) {
    return toConferenceDate(pass.last_printed_at);
  }
  return (pass.printed_count ?? 0) > 0 ? pass.valid_from || '' : '';
}

export function getPassValidFrom(pass: Partial<PassEntity>, printDate?: string): string {
  return pass.valid_from_override || printDate || getPassPrintedDate(pass);
}

export function getPassValidTo(pass: Partial<PassEntity>): string {
  return pass.valid_to_override || (pass.pass_type === 'POLICE_FORCE'
    ? pass.valid_to || POLICE_PASS_VALID_TO_FALLBACK
    : CAMPUS_PASS_VALID_TO);
}

export function hasReversedPassValidity(pass: Partial<PassEntity>, printDate?: string): boolean {
  const start = getPassValidFrom(pass, printDate);
  return Boolean(start && start > getPassValidTo(pass));
}

export function isPassValidityDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
