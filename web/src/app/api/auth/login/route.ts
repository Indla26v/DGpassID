import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { verifyPassword, generateToken, tokenHash } from '@/lib/auth/password';
import { checkCsrf, createSessionCookie } from '@/lib/auth/session-helper';
import { query } from '@/infrastructure/db/pool';
import type { UserEntity } from '@/core/domain/entities/user.entity';

const dmy = (iso: string) => iso.split('-').reverse().join('-');

/** Why a correct password still may not sign in now, or null. Mirrors the access check made on every request. */
function accessClosedReason(user: UserEntity): string | null {
  if (user.accessNotStarted) return `Your access starts on ${dmy(user.accessFrom ?? '')}.`;
  if (user.accessEnded) return `Your access ended on ${dmy(user.accessTo ?? '')}.`;
  const projectLogin = user.role === 'POLICE_PRINT' || user.role === 'BANDOBAST_OFFICER' || (user.role === 'ADMIN' && user.projectId != null);
  if (projectLogin && user.projectStatus !== 'ONGOING') {
    return user.projectName ? `"${user.projectName}" is completed; its logins no longer work.` : 'This login has no ongoing project.';
  }
  return null;
}

/** One audit line the first time an expired login tries to sign in after its end date. */
async function noteAccessExpired(email: string, role: string, lastDay: string) {
  await query(
    `INSERT INTO audit_logs (action, performed_by, user_role, details)
     SELECT 'USER_ACCESS_EXPIRED', $1::text, $2::text, $3::text
      WHERE NOT EXISTS (SELECT 1 FROM audit_logs WHERE action = 'USER_ACCESS_EXPIRED' AND performed_by = $1::text AND details = $3::text)`,
    [email, role, `Access ended on ${dmy(lastDay)}; sign-in refused.`],
  );
}

export async function POST(req: Request) {
  if (!checkCsrf(req)) {
    return NextResponse.json({ error: 'Request origin is not allowed.' }, { status: 403 });
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid sign-in request.' }, { status: 400 });
    }
    const identifier = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password || identifier.length > 254 || password.length > 128) {
      return NextResponse.json({ error: 'Email or password is incorrect.' }, { status: 401 });
    }
    let accountKey = identifier.includes('@') ? identifier : null;
    if (identifier === 'admin' || identifier === 'print') {
      accountKey = `${identifier}@dgp.local`;
    } else if (/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(identifier)) {
      accountKey = await services.userRepository.resolveUsername(identifier);
    }

    const attemptKey = accountKey ?? identifier;
    const currentAttempts = await services.userRepository.checkLoginAttempts(attemptKey);
    if (currentAttempts > 10) {
      return NextResponse.json(
        { error: 'Too many attempts. Try again after 15 minutes.' },
        {
          status: 429,
          headers: { 'Retry-After': '900' },
        }
      );
    }

    const user = accountKey ? await services.userRepository.findByEmail(accountKey) : null;
    const isValid = user && user.password_hash && verifyPassword(password, user.password_hash);

    if (!user || !isValid || !user.is_active) {
      await services.userRepository.recordLoginAttempt(attemptKey);
      return NextResponse.json({ error: 'Email or password is incorrect.' }, { status: 401 });
    }

    // Time-limited and project logins (only told after the password is right).
    const closed = accessClosedReason(user);
    if (closed) {
      if (user.accessEnded) await noteAccessExpired(user.email, user.role, user.accessTo ?? '');
      return NextResponse.json({ error: closed }, { status: 403 });
    }

    await services.userRepository.resetLoginAttempts(attemptKey);
    await services.userRepository.deleteExpiredSessions();

    const token = generateToken();
    const hash = tokenHash(token);
    await services.userRepository.createSession(hash, user.id);

    await services.auditRepository.createLog({
      action: 'USER_SIGNED_IN',
      performed_by: user.email,
      user_role: user.role,
      details: 'Account signed in.',
    });

    const isHttps = req.url.startsWith('https://');
    const cookieValue = createSessionCookie(token, isHttps);

    const safeUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      officeId: user.officeId,
      policePrintScope: user.policePrintScope,
      projectId: user.projectId ?? null,
      accessTo: user.accessTo ?? null,
      is_active: user.is_active,
    };

    return NextResponse.json(
      { user: safeUser },
      {
        headers: {
          'Set-Cookie': cookieValue,
        },
      }
    );
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'An error occurred during sign in.' }, { status: 500 });
  }
}
