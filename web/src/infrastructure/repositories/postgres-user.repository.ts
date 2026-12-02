import { IUserRepository, type AccessWindow } from '@/core/interfaces/user-repository.interface';
import { UserEntity, UserRole, SessionUser } from '@/core/domain/entities/user.entity';
import type { OfficeId } from '@/core/domain/offices';
import type { PolicePrintScope } from '@/core/domain/police-print-scope';
import { SESSION_IDLE_MINUTES, SESSION_MAX_HOURS } from '@/core/domain/session-lifetime';
import { query, withTransaction } from '../db/pool';

/**
 * Access dates are entered as days in India time: the login works from 00:00 IST on the first day until
 * 00:00 IST after the last day. Stored as timestamptz; shown back as the same days.
 */
const ACCESS_FROM_SQL = (param: string) => `(${param}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'`;
const ACCESS_TO_SQL = (param: string) => `(${param}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`;
const ACCESS_COLUMNS = (alias: string) => `
  to_char((${alias}.access_valid_from AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD') AS "accessFrom",
  to_char(((${alias}.access_valid_to AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 second')::date, 'YYYY-MM-DD') AS "accessTo"`;

/**
 * A login may be used now: inside its access dates, and, for project logins (zone / sector, police print, project
 * admins), only while its project is ongoing. Checked on every request, so access ends on its own.
 */
export const ACCESS_OPEN_SQL = (alias: string) => `
  (${alias}.access_valid_from IS NULL OR NOW() >= ${alias}.access_valid_from)
  AND (${alias}.access_valid_to IS NULL OR NOW() < ${alias}.access_valid_to)
  AND ((${alias}.role NOT IN ('POLICE_PRINT', 'BANDOBAST_OFFICER') AND (${alias}.role <> 'ADMIN' OR ${alias}.project_id IS NULL))
       OR EXISTS (SELECT 1 FROM projects pr WHERE pr.id = ${alias}.project_id AND pr.status = 'ONGOING'))`;

export class PostgresUserRepository implements IUserRepository {
  async findByEmail(email: string): Promise<UserEntity | null> {
    const normalized = email.trim().toLowerCase();
    const res = await query<UserEntity>(
      `SELECT u.id, u.email, u.name, u.role, u.office_id AS "officeId", u.police_print_scope AS "policePrintScope", u.password_hash,
              u.is_active, u.created_at, u.project_id AS "projectId", pr.name AS "projectName", pr.status AS "projectStatus", ${ACCESS_COLUMNS('u')},
              (u.access_valid_from IS NOT NULL AND NOW() < u.access_valid_from) AS "accessNotStarted",
              (u.access_valid_to IS NOT NULL AND NOW() >= u.access_valid_to) AS "accessEnded"
         FROM app_users u LEFT JOIN projects pr ON pr.id = u.project_id WHERE u.email = $1`,
      [normalized]
    );
    return res.rows[0] || null;
  }

  async resolveUsername(username: string): Promise<string | null> {
    const { rows } = await query<{ email: string }>(
      "SELECT email FROM app_users WHERE split_part(email, '@', 1) = $1 LIMIT 2",
      [username],
    );
    return rows.length === 1 ? rows[0].email : null;
  }

  async findById(id: string): Promise<UserEntity | null> {
    const res = await query<UserEntity>(
      `SELECT u.id, u.email, u.name, u.role, u.office_id AS "officeId", u.password_hash, u.is_active, u.created_at,
              u.project_id AS "projectId", ${ACCESS_COLUMNS('u')}
         FROM app_users u WHERE u.id = $1`,
      [id]
    );
    return res.rows[0] || null;
  }

  async list(filter?: { projectId: number | null; includeShared: boolean }): Promise<Omit<UserEntity, 'password_hash'>[]> {
    const where = !filter ? 'TRUE'
      : filter.includeShared ? '(u.project_id IS NULL OR u.project_id = $1)' : 'u.project_id = $1';
    const res = await query<Omit<UserEntity, 'password_hash'>>(
      `SELECT u.id, u.email, u.name, u.role, u.office_id AS "officeId", u.police_print_scope AS "policePrintScope", u.is_active, u.created_at,
              u.project_id AS "projectId", pr.name AS "projectName", ${ACCESS_COLUMNS('u')},
              (SELECT MAX(a.created_at) FROM audit_logs a WHERE a.action = 'USER_SIGNED_IN' AND a.performed_by = u.email) AS "lastSignIn"
         FROM app_users u LEFT JOIN projects pr ON pr.id = u.project_id WHERE ${where} ORDER BY u.created_at ASC`,
      filter ? [filter.projectId ?? -1] : [],
    );
    return res.rows;
  }

  async create(email: string, name: string, role: UserRole, passwordHash: string, officeId: OfficeId | null, scope: PolicePrintScope[] = [], projectId: number | null = null, access: AccessWindow = { from: null, to: null }): Promise<Omit<UserEntity, 'password_hash'>> {
    const normalized = email.trim().toLowerCase();
    const res = await query<Omit<UserEntity, 'password_hash'>>(
      `INSERT INTO app_users AS u (email, name, role, office_id, password_hash, is_active, police_print_scope, project_id, access_valid_from, access_valid_to)
       VALUES ($1, $2, $3, $4, $5, true, $6, $7, ${ACCESS_FROM_SQL('$8')}, ${ACCESS_TO_SQL('$9')})
       RETURNING id, email, name, role, office_id AS "officeId", police_print_scope AS "policePrintScope", is_active, created_at,
                 project_id AS "projectId", ${ACCESS_COLUMNS('u')}`,
      [normalized, name.trim(), role, officeId, passwordHash, JSON.stringify(scope), projectId, access.from, access.to]
    );
    return res.rows[0];
  }

  async setAccess(id: string, access: AccessWindow): Promise<boolean> {
    return withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE app_users SET access_valid_from = ${ACCESS_FROM_SQL('$2')}, access_valid_to = ${ACCESS_TO_SQL('$3')}
          WHERE id = $1 AND project_id IS NOT NULL`, [id, access.from, access.to]);
      // A login whose access has ended (or not started) is signed out at once.
      await client.query(
        `DELETE FROM app_sessions s USING app_users u WHERE s.user_id = u.id AND u.id = $1 AND NOT (${ACCESS_OPEN_SQL('u')})`, [id]);
      return (res.rowCount ?? 0) > 0;
    });
  }

  async setPolicePrintScope(id: string, scope: PolicePrintScope[], projectId: number): Promise<boolean> {
    const result = await query(
      "UPDATE app_users SET police_print_scope = $2 WHERE id = $1 AND role IN ('POLICE_PRINT', 'BANDOBAST_OFFICER') AND project_id = $3",
      [id, JSON.stringify(scope), projectId],
    );
    return Boolean(result.rowCount);
  }

  async setActive(id: string, isActive: boolean, districtAdmin: boolean): Promise<boolean> {
    return withTransaction(async (client) => {
      const result = await client.query(
        "UPDATE app_users SET is_active = $2 WHERE id = $1 AND (NOT $3 OR role <> 'ADMIN' OR office_id IS NOT NULL)",
        [id, isActive, districtAdmin]
      );
      if (!result.rowCount) return false;
      if (!isActive) await client.query('DELETE FROM app_sessions WHERE user_id = $1', [id]);
      return true;
    });
  }

  async updateDetails(id: string, details: { name: string; email: string; officeId: OfficeId | null }): Promise<boolean> {
    const result = await query(
      'UPDATE app_users SET name = $2, email = $3, office_id = $4 WHERE id = $1',
      [id, details.name.trim(), details.email.trim().toLowerCase(), details.officeId],
    );
    return Boolean(result.rowCount);
  }

  async setPassword(id: string, passwordHash: string, keepSessionHash?: string): Promise<boolean> {
    return withTransaction(async (client) => {
      const result = await client.query('UPDATE app_users SET password_hash = $2 WHERE id = $1', [id, passwordHash]);
      if (!result.rowCount) return false;
      await client.query('DELETE FROM app_sessions WHERE user_id = $1 AND ($2::text IS NULL OR token_hash <> $2)', [id, keepSessionHash ?? null]);
      return true;
    });
  }

  async delete(id: string): Promise<boolean> {
    return withTransaction(async (client) => {
      await client.query('DELETE FROM app_sessions WHERE user_id = $1', [id]);
      const result = await client.query('DELETE FROM app_users WHERE id = $1', [id]);
      return Boolean(result.rowCount);
    });
  }

  async checkLoginAttempts(email: string): Promise<number> {
    const normalized = email.trim().toLowerCase();
    const res = await query<{ attempts: number }>(
      `SELECT attempts FROM auth_login_attempts
       WHERE email = $1 AND window_start >= NOW() - INTERVAL '15 minutes'`,
      [normalized]
    );
    return res.rows[0]?.attempts || 0;
  }

  async recordLoginAttempt(email: string): Promise<number> {
    const normalized = email.trim().toLowerCase();
    const res = await query<{ attempts: number }>(
      `INSERT INTO auth_login_attempts (email, attempts, window_start)
       VALUES ($1, 1, NOW())
       ON CONFLICT (email) DO UPDATE SET
         attempts = CASE
           WHEN auth_login_attempts.window_start < NOW() - INTERVAL '15 minutes' THEN 1
           ELSE auth_login_attempts.attempts + 1
         END,
         window_start = CASE
           WHEN auth_login_attempts.window_start < NOW() - INTERVAL '15 minutes' THEN NOW()
           ELSE auth_login_attempts.window_start
         END
       RETURNING attempts`,
      [normalized]
    );
    return res.rows[0].attempts;
  }

  async resetLoginAttempts(email: string): Promise<void> {
    const normalized = email.trim().toLowerCase();
    await query('DELETE FROM auth_login_attempts WHERE email = $1', [normalized]);
  }

  async createSession(tokenHash: string, userId: string): Promise<void> {
    await query(
      `INSERT INTO app_sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, NOW() + $3 * INTERVAL '1 minute')`,
      [tokenHash, userId, SESSION_IDLE_MINUTES]
    );
  }

  async renewSession(tokenHash: string): Promise<SessionUser | null> {
    const { rows } = await query<SessionUser>(
      `UPDATE app_sessions s
       SET expires_at = GREATEST(s.expires_at, LEAST(
         NOW() + $2 * INTERVAL '1 minute', s.created_at + $3 * INTERVAL '1 hour'
       ))
       FROM app_users u
       WHERE s.token_hash = $1 AND s.user_id = u.id AND s.expires_at > NOW() AND u.is_active AND ${ACCESS_OPEN_SQL('u')}
       RETURNING u.id, u.email, u.name, u.role, u.office_id AS "officeId",
                 u.police_print_scope AS "policePrintScope", u.project_id AS "projectId",
                 to_char(((u.access_valid_to AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 second')::date, 'YYYY-MM-DD') AS "accessTo"`,
      [tokenHash, SESSION_IDLE_MINUTES, SESSION_MAX_HOURS],
    );
    return rows[0] ?? null;
  }

  async findSessionUser(tokenHash: string): Promise<SessionUser | null> {
    const res = await query<SessionUser>(
      `SELECT u.id, u.email, u.name, u.role, u.office_id AS "officeId", u.police_print_scope AS "policePrintScope",
              u.project_id AS "projectId",
              to_char(((u.access_valid_to AT TIME ZONE 'Asia/Kolkata') - INTERVAL '1 second')::date, 'YYYY-MM-DD') AS "accessTo"
       FROM app_sessions s
       JOIN app_users u ON u.id = s.user_id
       WHERE s.token_hash = $1
         AND s.expires_at > NOW()
         AND u.is_active = true
         -- Inside its access dates; project logins only while their project is ongoing.
         AND ${ACCESS_OPEN_SQL('u')}`,
      [tokenHash]
    );
    return res.rows[0] || null;
  }

  async deleteSession(tokenHash: string): Promise<void> {
    await query('DELETE FROM app_sessions WHERE token_hash = $1', [tokenHash]);
  }

  async deleteExpiredSessions(): Promise<void> {
    await query('DELETE FROM app_sessions WHERE expires_at <= NOW()');
  }
}
