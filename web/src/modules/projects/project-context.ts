/**
 * The project a request works on, and its scheme.
 *
 * - Zone / sector officer and police print logins, and project admins, belong to one project (app_users.project_id).
 * - The SP and campus logins work on the project chosen in the header picker (cookie dgp_project), else the newest
 *   ongoing one.
 *
 * Route handlers are wrapped with withProject(...): it resolves the project once and runs the handler inside it,
 * so currentScheme() / currentProject() / requireProjectId() work anywhere below (repositories, PDFs, parsers).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { NextResponse } from 'next/server';
import { SCOPED_POLICE_ROLES, type SessionUser } from '@/core/domain/entities/user.entity';
import { EMPTY_SCHEME, setSchemeResolver, type SchemeData } from '@/core/domain/scheme';
import { getAuthenticatedUser } from '@/lib/auth/session-helper';
import { defaultProjectRow, findProjectRow, loadSchemeData } from './projects.repository';

export const PROJECT_COOKIE_NAME = 'dgp_project';

const storage = new AsyncLocalStorage<SchemeData>();
setSchemeResolver(() => storage.getStore() ?? null);

function cookieValue(req: Request, name: string): string | null {
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('=')).trim() || null;
  }
  return null;
}

/** The project this user works on for this request (null when no project exists yet). */
export async function resolveProjectScheme(req: Request, user: SessionUser | null): Promise<SchemeData> {
  if (!user) return EMPTY_SCHEME;
  let row = null;
  if (user.projectId != null || SCOPED_POLICE_ROLES.includes(user.role)) {
    row = user.projectId ? await findProjectRow(user.projectId) : null;
    return row ? loadSchemeData(row) : EMPTY_SCHEME;
  }
  const chosen = Number(cookieValue(req, PROJECT_COOKIE_NAME));
  if (Number.isInteger(chosen) && chosen > 0) row = await findProjectRow(chosen);
  row ??= await defaultProjectRow();
  return row ? loadSchemeData(row) : EMPTY_SCHEME;
}

export function runWithScheme<T>(scheme: SchemeData, fn: () => T): T {
  return storage.run(scheme, fn);
}

interface WithProjectOptions {
  /**
   * Refuse POST / PUT / PATCH / DELETE while the project is completed (read-only). Default true.
   * Routes shared with campus passes pass false and call projectWriteBlocked() themselves for police writes.
   */
  guardWrites?: boolean;
}

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Wraps a route handler so it runs inside the request's project. */
export function withProject<A extends unknown[]>(
  handler: (req: Request, ...args: A) => Promise<Response> | Response,
  options: WithProjectOptions = {},
) {
  return async (req: Request, ...args: A): Promise<Response> => {
    const user = await getAuthenticatedUser(req);
    const scheme = await resolveProjectScheme(req, user);
    return storage.run(scheme, async () => {
      // Signed-out requests go on to the handler, which answers "Authentication required".
      if (user && options.guardWrites !== false && WRITE_METHODS.has(req.method.toUpperCase())) {
        const blocked = projectWriteBlocked();
        if (blocked) return blocked;
      }
      return handler(req, ...args);
    });
  };
}

/** The request's project id; throws when there is no project (callers answer 409 via projectMissing()). */
export function requireProjectId(): number {
  const id = storage.getStore()?.project?.id;
  if (!id) throw new NoProjectError();
  return id;
}

export class NoProjectError extends Error {
  constructor() { super('No project is open. Create a project first.'); }
}

/** A 409 response when the request's project is completed (read-only) or missing; null when writes are fine. */
export function projectWriteBlocked(): NextResponse | null {
  const project = storage.getStore()?.project;
  if (!project) return NextResponse.json({ error: 'No project is open. Create or open a project first.' }, { status: 409 });
  if (project.status === 'COMPLETED') {
    return NextResponse.json({ error: `"${project.name}" is completed and read-only. Reopen it in Projects to make changes.` }, { status: 409 });
  }
  return null;
}

/**
 * SQL condition limiting rows to the request's project, e.g. `project_id = 3` or `p.project_id = 3`.
 * The id is an integer read from the projects table, never user input, so it is safe to inline.
 */
export function projectSql(alias = ''): string {
  return `${alias ? `${alias}.` : ''}project_id = ${requireProjectId()}`;
}
