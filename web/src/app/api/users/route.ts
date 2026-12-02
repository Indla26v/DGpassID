import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { hashPassword } from '@/lib/auth/password';
import { isDistrictSp, isOfficeId, isProjectAdmin, type OfficeId } from '@/core/domain/offices';
import type { AccessWindow } from '@/core/interfaces/user-repository.interface';
import { SessionUser, UserEntity, UserRole } from '@/core/domain/entities/user.entity';
import { parsePolicePrintScope } from '@/core/domain/police-print-scope';
import { withProject } from '@/modules/projects/project-context';
import { currentProject } from '@/core/domain/scheme';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A login ID is an email address or a short username such as "sptirupati". */
function cleanLoginId(value: unknown): string | null {
  const id = (typeof value === 'string' ? value : '').trim().toLowerCase();
  if (id.length > 254) return null;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(id)) return id;
  if (/^[a-z0-9][a-z0-9._-]{2,63}$/.test(id)) return id;
  return null;
}
const LOGIN_ID_HINT = 'Enter an email address or a username of 3–64 letters, digits, dots, dashes or underscores.';

function checkPassword(value: unknown): string | null {
  const password = typeof value === 'string' ? value : '';
  return password.length >= 12 && password.length <= 128 ? password : null;
}

/**
 * Accounts the actor may change: never their own here (use Change password), and an SP (district office admin)
 * may not change a system administrator (an administrator with no office).
 */
function protectedReason(actor: SessionUser, target: Pick<UserEntity, 'id' | 'role' | 'officeId' | 'projectId'>): string | null {
  if (target.id === actor.id) return 'Use "Change my password" for your own account; you cannot disable, edit or delete it here.';
  // A project admin manages only the zone / sector and print logins of their own project.
  if (isProjectAdmin(actor) && (target.projectId !== actor.projectId || target.role === 'ADMIN')) {
    return 'You can manage only the zone / sector and print logins of your project.';
  }
  if (actor.officeId === 'district' && target.role === 'ADMIN' && !target.officeId) {
    return 'Only a system administrator can change a system administrator account.';
  }
  return null;
}

async function loadTarget(actor: SessionUser, id: unknown) {
  if (typeof id !== 'string' || !UUID.test(id)) return { error: NextResponse.json({ error: 'Account not found.' }, { status: 404 }) };
  const target = await services.userRepository.findById(id);
  if (!target) return { error: NextResponse.json({ error: 'Account not found.' }, { status: 404 }) };
  const reason = protectedReason(actor, target);
  if (reason) return { error: NextResponse.json({ error: reason }, { status: 403 }) };
  return { target };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Access dates from the request ({ accessFrom, accessTo }, YYYY-MM-DD; empty = no limit), or an error message. */
function accessFrom(body: Record<string, unknown>): AccessWindow | string {
  const read = (value: unknown) => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text) return null;
    return DATE.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? text : undefined;
  };
  const from = read(body.accessFrom);
  const to = read(body.accessTo);
  if (from === undefined || to === undefined) return 'Enter the access dates as dates.';
  if (from && to && to < from) return 'The last day of access cannot be before the first day.';
  return { from, to };
}

const dmy = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('-') : 'no limit');

async function audit(actor: SessionUser, action: string, details: string) {
  await services.auditRepository.createLog({ action, performed_by: actor.email, user_role: 'ADMIN', details });
}

/**
 * Accounts of the open project plus the shared ones (the SP, campus logins); ?scope=all lists every project's (SP).
 * A project admin sees only their own project's logins.
 */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;

  const project = currentProject();
  const sp = isDistrictSp(auth.user);
  const all = sp && new URL(req.url).searchParams.get('scope') === 'all';
  const users = all ? await services.userRepository.list()
    : sp ? await services.userRepository.list({ projectId: project?.id ?? null, includeShared: true })
      : await services.userRepository.list({ projectId: auth.user.projectId ?? -1, includeShared: false });
  return NextResponse.json({
    users,
    project: project ? { id: project.id, name: project.name, validFrom: project.validFrom, validTo: project.validTo, status: project.status } : null,
    canGrantAccess: sp,
    scope: all ? 'all' : 'project',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const email = cleanLoginId(body.email);
    const name = (body.name || '').toString().trim();
    const password = checkPassword(body.password);
    const role = (body.role || '').toString().toUpperCase() as UserRole;

    if (!email) return NextResponse.json({ error: LOGIN_ID_HINT }, { status: 400 });
    if (!name || name.length > 100) {
      return NextResponse.json({ error: 'Enter a name of 1–100 characters.' }, { status: 400 });
    }
    if (!password) return NextResponse.json({ error: 'Use a password of 12–128 characters.' }, { status: 400 });

    if (!['ADMIN', 'PRINT_TEAM', 'POLICE_PRINT', 'BANDOBAST_OFFICER'].includes(role)) {
      return NextResponse.json({ error: 'Choose a valid role.' }, { status: 400 });
    }
    const sp = isDistrictSp(auth.user);
    const projectAdmin = role === 'ADMIN' && body.projectAdmin === true;
    // A project admin adds only zone / sector and print logins for their own project.
    if (!sp && role !== 'POLICE_PRINT' && role !== 'BANDOBAST_OFFICER') {
      return NextResponse.json({ error: 'You can add only zone / sector and print logins for your project.' }, { status: 403 });
    }
    const access = accessFrom(body);
    if (typeof access === 'string') return NextResponse.json({ error: access }, { status: 400 });
    if (!sp && (access.from || access.to)) {
      return NextResponse.json({ error: 'Only the SP can set access dates.' }, { status: 403 });
    }
    const scope = role === 'POLICE_PRINT' || role === 'BANDOBAST_OFFICER' ? parsePolicePrintScope(body.policePrintScope) : [];
    if (!scope) return NextResponse.json({ error: 'Select at least one valid police zone or sector.' }, { status: 400 });

    // A project admin works like the SP (district office) inside one project.
    const officeId = projectAdmin ? 'district' : body.officeId || null;
    if (officeId !== null && (role !== 'ADMIN' || !isOfficeId(officeId))) {
      return NextResponse.json({ error: 'Choose a valid office for an administrator.' }, { status: 400 });
    }
    if (auth.user.officeId === 'district' && role === 'ADMIN' && !officeId) {
      return NextResponse.json({ error: 'Only a system administrator can create another system administrator.' }, { status: 403 });
    }

    const existing = await services.userRepository.findByEmail(email);
    if (existing) {
      return NextResponse.json({ error: 'An account with this login ID already exists.' }, { status: 409 });
    }

    const passwordHash = hashPassword(password);
    // Zone / sector, police print and project admin logins belong to the project open now (their areas are that
    // project's zones). Campus logins (print team, office admins) stay shared, as campus passes are.
    const scoped = role === 'POLICE_PRINT' || role === 'BANDOBAST_OFFICER' || projectAdmin;
    const project = currentProject();
    if (scoped && !project) return NextResponse.json({ error: 'Open a project first: this login belongs to a project.' }, { status: 409 });
    if (scoped && project?.status === 'COMPLETED') {
      return NextResponse.json({ error: `"${project.name}" is completed; open an ongoing project to add its logins.` }, { status: 409 });
    }
    if (!scoped && (access.from || access.to)) {
      return NextResponse.json({ error: 'Access dates apply to project logins only.' }, { status: 400 });
    }
    const created = await services.userRepository.create(email, name, role, passwordHash, officeId, scope, scoped ? project!.id : null, access);
    const window = access.from || access.to ? `, access ${dmy(access.from)} to ${dmy(access.to)}` : '';
    await audit(auth.user, 'USER_CREATED',
      `Created user ${email} with role ${projectAdmin ? 'PROJECT ADMIN' : role}${scoped ? ` for "${project!.name}"` : ''}${window}.`);
    return NextResponse.json({ user: created }, { status: 201 });
  } catch (error) {
    console.error('Create user error:', error);
    return NextResponse.json({ error: 'Failed to create user.' }, { status: 500 });
  }
}

/**
 * PATCH { id, ... } with one of:
 * - policePrintScope: zones / sectors of a zone or print login (open project only)
 * - is_active: enable or disable (disabling signs the account out)
 * - action 'details': name, email (login ID), officeId (administrators)
 * - action 'password': password (signs the account out everywhere)
 * - action 'access': accessFrom / accessTo of a project login (SP only; ended access signs it out)
 */
async function handlePATCH(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;

  try {
    const body = await req.json();
    const { id, is_active } = body;
    const { target, error } = await loadTarget(auth.user, id);
    if (error) return error;

    if ('policePrintScope' in body) {
      const scope = parsePolicePrintScope(body.policePrintScope);
      if (!scope) return NextResponse.json({ error: 'Select at least one valid police zone or sector.' }, { status: 400 });
      const project = currentProject();
      const updated = project ? await services.userRepository.setPolicePrintScope(target.id, scope, project.id) : false;
      if (!updated) {
        return NextResponse.json({ error: 'This login is not in the open project. Open its project to change its zones and sectors.' }, { status: 404 });
      }
      await audit(auth.user, 'POLICE_PRINT_SCOPE_UPDATED', `Updated zone/sector assignments for ${target.email}.`);
      return NextResponse.json({ success: true });
    }

    if (body.action === 'details') {
      const name = (body.name || '').toString().trim();
      const email = cleanLoginId(body.email);
      if (!name || name.length > 100) return NextResponse.json({ error: 'Enter a name of 1–100 characters.' }, { status: 400 });
      if (!email) return NextResponse.json({ error: LOGIN_ID_HINT }, { status: 400 });
      if (email !== target.email && await services.userRepository.findByEmail(email)) {
        return NextResponse.json({ error: 'Another account already uses this login ID.' }, { status: 409 });
      }
      let officeId: OfficeId | null = target.officeId;
      if (target.role === 'ADMIN' && 'officeId' in body) {
        officeId = body.officeId || null;
        if (officeId !== null && !isOfficeId(officeId)) return NextResponse.json({ error: 'Choose a valid office.' }, { status: 400 });
        if (auth.user.officeId === 'district' && !officeId) {
          return NextResponse.json({ error: 'Only a system administrator can make an account a system administrator.' }, { status: 403 });
        }
      }
      await services.userRepository.updateDetails(target.id, { name, email, officeId });
      const changes = [
        name !== target.name ? `name "${target.name}" → "${name}"` : '',
        email !== target.email ? `login ${target.email} → ${email}` : '',
        officeId !== target.officeId ? `office ${target.officeId ?? 'none'} → ${officeId ?? 'none'}` : '',
      ].filter(Boolean);
      await audit(auth.user, 'USER_UPDATED', `Updated account ${target.email}${changes.length ? `: ${changes.join(', ')}` : ' (no changes)'}.`);
      return NextResponse.json({ success: true });
    }

    if (body.action === 'access') {
      if (!isDistrictSp(auth.user)) return NextResponse.json({ error: 'Only the SP can set access dates.' }, { status: 403 });
      if (target.projectId == null) return NextResponse.json({ error: 'Access dates apply to project logins only.' }, { status: 400 });
      const access = accessFrom(body);
      if (typeof access === 'string') return NextResponse.json({ error: access }, { status: 400 });
      await services.userRepository.setAccess(target.id, access);
      await audit(auth.user, 'USER_ACCESS_UPDATED',
        `Access of ${target.email}: ${dmy(target.accessFrom)} to ${dmy(target.accessTo)} → ${dmy(access.from)} to ${dmy(access.to)}.`);
      return NextResponse.json({ success: true });
    }

    if (body.action === 'password') {
      const password = checkPassword(body.password);
      if (!password) return NextResponse.json({ error: 'Use a password of 12–128 characters.' }, { status: 400 });
      await services.userRepository.setPassword(target.id, hashPassword(password));
      await audit(auth.user, 'USER_PASSWORD_RESET', `Reset the password of ${target.email}; the account was signed out everywhere.`);
      return NextResponse.json({ success: true });
    }

    if (typeof is_active !== 'boolean') {
      return NextResponse.json({ error: 'Nothing to change.' }, { status: 400 });
    }
    const updated = await services.userRepository.setActive(target.id, is_active, auth.user.officeId === 'district');
    if (!updated) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    await audit(auth.user, is_active ? 'USER_ACTIVATED' : 'USER_DEACTIVATED', `${is_active ? 'Enabled' : 'Disabled'} account ${target.email}.`);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Update user error:', error);
    return NextResponse.json({ error: 'Failed to update the account.' }, { status: 500 });
  }
}

/** DELETE ?id=…  Permanently removes an account (its audit history stays, under its login ID). */
async function handleDELETE(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;
  const { target, error } = await loadTarget(auth.user, new URL(req.url).searchParams.get('id'));
  if (error) return error;
  try {
    const removed = await services.userRepository.delete(target.id);
    if (!removed) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    await audit(auth.user, 'USER_DELETED', `Deleted account ${target.email} (${target.name}, ${target.role}).`);
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('Delete user error:', err);
    return NextResponse.json({ error: 'Failed to delete the account.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET, { guardWrites: false });
export const POST = withProject(handlePOST, { guardWrites: false });
export const PATCH = withProject(handlePATCH, { guardWrites: false });
export const DELETE = withProject(handleDELETE, { guardWrites: false });
