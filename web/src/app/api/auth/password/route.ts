import { NextResponse } from 'next/server';
import { services } from '@/core/services/service-container';
import { authorizeRequest, getSessionTokenFromRequest } from '@/lib/auth/session-helper';
import { hashPassword, tokenHash, verifyPassword } from '@/lib/auth/password';

/**
 * Any signed-in user: change your own password ({ currentPassword, newPassword }).
 * Other sessions of the account are signed out; this one stays signed in.
 */
export async function POST(req: Request) {
  const auth = await authorizeRequest(req);
  if (auth.errorResponse) return auth.errorResponse;
  const body = await req.json().catch(() => null);
  const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const next = typeof body?.newPassword === 'string' ? body.newPassword : '';
  if (next.length < 12 || next.length > 128) return NextResponse.json({ error: 'Use a new password of 12–128 characters.' }, { status: 400 });
  if (next === current) return NextResponse.json({ error: 'The new password must be different from the current one.' }, { status: 400 });

  const account = await services.userRepository.findById(auth.user.id);
  if (!account?.password_hash || !verifyPassword(current, account.password_hash)) {
    return NextResponse.json({ error: 'The current password is not correct.' }, { status: 400 });
  }
  const token = getSessionTokenFromRequest(req);
  await services.userRepository.setPassword(account.id, hashPassword(next), token ? tokenHash(token) : undefined);
  await services.auditRepository.createLog({
    action: 'USER_PASSWORD_CHANGED', performed_by: account.email, user_role: account.role,
    details: 'Changed own password; other sessions were signed out.',
  });
  return NextResponse.json({ success: true });
}
