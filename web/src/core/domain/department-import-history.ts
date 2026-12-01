/** Import history of the Other Departments tab (kept in audit_logs as DEPARTMENT_STAFF_IMPORT entries). */

export const DEPARTMENT_IMPORT_ACTION = 'DEPARTMENT_STAFF_IMPORT';

/** A row imported with a problem (left blank) or a duty point not found, or a row not imported. */
export interface DepartmentImportRow {
  row: number;
  name: string;
  issue: string;
}

/** Fields kept for a row that was not imported, so it can be downloaded, corrected and imported again. */
export const DEPARTMENT_PENDING_FIELDS = [
  'full_name', 'department', 'designation', 'office', 'district', 'mobile_number', 'govt_id_number', 'employee_id',
  'police_point_code',
] as const;
export type DepartmentPendingField = (typeof DEPARTMENT_PENDING_FIELDS)[number];

export interface DepartmentPendingRow extends DepartmentImportRow {
  record: Partial<Record<DepartmentPendingField, string>>;
}

export interface DepartmentImportSummary {
  filename: string;
  detected: number;
  created: number;
  updated: number;
  notImported: number;
  /** Imported, with something to check (bad mobile / Aadhaar left blank, duty point not found ...). */
  flagged?: DepartmentImportRow[];
  /** Not imported, with the details from the file. */
  pending?: DepartmentPendingRow[];
}

export interface DepartmentImportHistoryEntry extends DepartmentImportSummary {
  id: number;
  createdAt: string;
  importedBy: string;
}

export const MAX_HISTORY_ROWS = 2000;
