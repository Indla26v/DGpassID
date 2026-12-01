import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { managesAccounts } from '@/core/domain/offices';
import { services } from '@/core/services/service-container';
import { getOwnSignature } from '@/modules/deployment/zone-signatures.repository';
import { isStoredPhoto, photoLink } from '@/lib/photo-storage';

/** Read only: the SP's saved name and signature, printed on every duty passport (for the editor preview). */
export async function GET(req: Request) {
  const auth = await authorizeRequest(req, ['ADMIN', 'BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;
  if (auth.user.role === 'ADMIN' && !managesAccounts(auth.user)) {
    return NextResponse.json({ error: 'Duty passports are managed by the District SP office.' }, { status: 403 });
  }
  try {
    // A zone / sector login that saved its own signature signs its officers' passports.
    const own = auth.user.role === 'BANDOBAST_OFFICER' ? await getOwnSignature(auth.user.id) : null;
    if (own?.signatureUrl) {
      return NextResponse.json(
        { name: own.name, title: own.title, signatureUrl: await photoLink(own.signatureUrl), own: true },
        { headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    const authority = await services.configRepository.getAuthoritySignature('district');
    return NextResponse.json(
      {
        name: authority.name,
        // A short link for the preview image (stored signatures), or the inline image as before.
        signatureUrl: isStoredPhoto(authority.signatureUrl) ? await photoLink(authority.signatureUrl)
          : (authority.signatureUrl as string | null)?.startsWith('data:image/') ? authority.signatureUrl : null,
      },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    console.error('Passport signature error:', error);
    return NextResponse.json({ error: 'Could not load the SP signature.' }, { status: 500 });
  }
}
