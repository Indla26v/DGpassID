import { UserEntity, UserRole, SessionUser } from '../domain/entities/user.entity';

import type { OfficeId } from "../domain/offices";
import type { PolicePrintScope } from '../domain/police-print-scope';

/** Access dates (YYYY-MM-DD, inclusive, India time); null = no limit on that side. */
export interface AccessWindow { from: string | null; to: string | null }

export interface IUserRepository {
  findByEmail(email: string): Promise<UserEntity | null>;
  resolveUsername(username: string): Promise<string | null>;
  findById(id: string): Promise<UserEntity | null>;
  /**
   * Accounts to show: a project's own logins plus the shared ones (SP, campus) when includeShared,
   * or every account when projectId is undefined.
   */
  list(filter?: { projectId: number | null; includeShared: boolean }): Promise<Omit<UserEntity, 'password_hash'>[]>;
  create(email: string, name: string, role: UserRole, passwordHash: string, officeId: OfficeId | null, scope?: PolicePrintScope[], projectId?: number | null, access?: AccessWindow): Promise<Omit<UserEntity, 'password_hash'>>;
  /** Sets (or clears) the access dates of a project login. */
  setAccess(id: string, access: AccessWindow): Promise<boolean>;
  /** Only for a login of the given project (its zones are the ones the scope was checked against). */
  setPolicePrintScope(id: string, scope: PolicePrintScope[], projectId: number): Promise<boolean>;
  setActive(id: string, isActive: boolean, districtAdmin: boolean): Promise<boolean>;
  /** Name, login ID and (administrators) office. False when the account is not found. */
  updateDetails(id: string, details: { name: string; email: string; officeId: OfficeId | null }): Promise<boolean>;
  /** Sets a new password and signs the account out everywhere (optionally keeping one session). */
  setPassword(id: string, passwordHash: string, keepSessionHash?: string): Promise<boolean>;
  /** Permanently removes the account and its sessions. Audit history keeps its login ID. */
  delete(id: string): Promise<boolean>;
  
  checkLoginAttempts(email: string): Promise<number>;
  recordLoginAttempt(email: string): Promise<number>;
  resetLoginAttempts(email: string): Promise<void>;

  createSession(tokenHash: string, userId: string): Promise<void>;
  renewSession(tokenHash: string): Promise<SessionUser | null>;
  findSessionUser(tokenHash: string): Promise<SessionUser | null>;
  deleteSession(tokenHash: string): Promise<void>;
  deleteExpiredSessions(): Promise<void>;
}
