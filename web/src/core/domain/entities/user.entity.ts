import type { OfficeId } from '../offices';
import type { PolicePrintScope } from '../police-print-scope';

export type UserRole = 'ADMIN' | 'PRINT_TEAM' | 'POLICE_PRINT' | 'BANDOBAST_OFFICER';

/** Roles whose pass access is limited to zones / sectors in police_print_scope. */
export const SCOPED_POLICE_ROLES: readonly UserRole[] = ['POLICE_PRINT', 'BANDOBAST_OFFICER'];

export interface UserEntity {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  officeId: OfficeId | null;
  policePrintScope?: PolicePrintScope[];
  /** Project the login belongs to (zone / sector logins and project admins); null for the SP and campus roles. */
  projectId?: number | null;
  projectName?: string | null;
  /** Access window (dates, YYYY-MM-DD, inclusive, India time); null = no limit. */
  accessFrom?: string | null;
  accessTo?: string | null;
  /** Sign-in only: the project's status and whether the access dates are open. */
  projectStatus?: string | null;
  accessNotStarted?: boolean;
  accessEnded?: boolean;
  /** Latest sign-in (account lists only). */
  lastSignIn?: string | null;
  password_hash?: string;
  is_active: boolean;
  created_at: string;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  officeId: OfficeId | null;
  policePrintScope?: PolicePrintScope[];
  /** Project the login belongs to (zone / sector logins and project admins); null for the SP and campus roles. */
  projectId?: number | null;
  /** Last day of access (YYYY-MM-DD) for time-limited logins. */
  accessTo?: string | null;
}
