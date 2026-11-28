import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { hashPassword } from '@/lib/auth/password';
import { isOfficeId, type OfficeId } from '@/core/domain/offices';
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
function protectedReason(actor: SessionUser, target: Pick<UserEntity, 'id' | 'role' | 'officeId'>): string | null {
  if (target.id === actor.id) return 'Use "Change my password" for your own account; you cannot disable, edit or delete it here.';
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

async function audit(actor: SessionUser, action: string, details: string) {
  await services.auditRepository.createLog({ action, performed_by: actor.email, user_role: 'ADMIN', details });
}

async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN'], true);
  if (auth.errorResponse) return auth.errorResponse;

  const users = await services.userRepository.list();
  return NextResponse.json({ users }, { headers: { 'Cache-Control': 'private, no-store' } });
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
    const scope = role === 'POLICE_PRINT' || role === 'BANDOBAST_OFFICER' ? parsePolicePrintScope(body.policePrintScope) : [];
    if (!scope) return NextResponse.json({ error: 'Select at least one valid police zone or sector.' }, { status: 400 });

    const officeId = body.officeId || null;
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
    // Zone / sector and police print logins belong to the project open now; their areas are that project's zones.
    const scoped = role === 'POLICE_PRINT' || role === 'BANDOBAST_OFFICER';
    const project = currentProject();
    if (scoped && !project) return NextResponse.json({ error: 'Open a project first: zone / sector logins belong to a project.' }, { status: 409 });
    if (scoped && project?.status === 'COMPLETED') {
      return NextResponse.json({ error: `"${project.name}" is completed; open an ongoing project to add its logins.` }, { status: 409 });
    }
    const created = await services.userRepository.create(email, name, role, passwordHash, officeId, scope, scoped ? project!.id : null);
    await audit(auth.user, 'USER_CREATED', `Created user ${email} with role ${role}.`);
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
