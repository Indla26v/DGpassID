import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { isSignatureImage, isSignaturePreset } from '@/lib/signature-validation';
import { services } from '@/core/services/service-container';
import { withProject } from '@/modules/projects/project-context';
import { getOwnSignature, removeOwnSignature, saveOwnSignature } from '@/modules/deployment/zone-signatures.repository';
import { storedImageDataUrl } from '@/lib/photo-storage';

/**
 * A zone / sector login's own authority signature, printed on the duty passports and police ID cards of officers in
 * its areas instead of the SP's.
 */
async function handleGET(req: Request) {
  const auth = await authorizeRequest(req, ['BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;
  const own = await getOwnSignature(auth.user.id);
  // The signature page redraws the source on a canvas, so it gets the images themselves.
  const [signatureUrl, sourceUrl] = await Promise.all([
    storedImageDataUrl(own?.signatureUrl), own?.preset ? storedImageDataUrl(own.preset.sourceUrl) : null,
  ]);
  const preset = own?.preset ? { ...own.preset, ...(sourceUrl ? { sourceUrl } : {}) } : null;
  return NextResponse.json(
    { signatureUrl, name: own?.name ?? '', title: own?.title ?? '', preset },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

async function handlePOST(req: Request) {
  const auth = await authorizeRequest(req, ['BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!name) return NextResponse.json({ error: 'Enter the signatory name and rank.' }, { status: 400 });
    if (name.length > 255 || title.length > 255) {
      return NextResponse.json({ error: 'Name and designation must each be at most 255 characters.' }, { status: 400 });
    }
    const signatureUrl = body.signatureUrl == null ? null : body.signatureUrl;
    if (signatureUrl !== null && !isSignatureImage(signatureUrl)) {
      return NextResponse.json({ error: 'Upload or draw a PNG or JPEG signature.' }, { status: 400 });
    }
    const preset = body.preset ?? null;
    if (preset !== null && (!signatureUrl || !isSignaturePreset(preset))) {
      return NextResponse.json({ error: 'The signature adjustments or source image are invalid.' }, { status: 400 });
    }
    const saved = await saveOwnSignature(auth.user.id, signatureUrl, name, title, preset);
    if (!saved) return NextResponse.json({ error: 'Add a signature image before saving.' }, { status: 400 });
    void services.auditRepository.createLog({
      action: 'ZONE_SIGNATURE_SAVED', performed_by: auth.user.email, user_role: auth.user.role,
      details: `Authority signature saved for ${auth.user.name} (${name}${title ? `, ${title}` : ''}).`,
    }).catch(error => console.error('Signature audit log failed:', error));
    return NextResponse.json({ success: true, name, title });
  } catch (error) {
    console.error('Zone signature save error:', error);
    return NextResponse.json({ error: 'Could not save the signature.' }, { status: 500 });
  }
}

async function handleDELETE(req: Request) {
  const auth = await authorizeRequest(req, ['BANDOBAST_OFFICER']);
  if (auth.errorResponse) return auth.errorResponse;
  try {
    await removeOwnSignature(auth.user.id);
    void services.auditRepository.createLog({
      action: 'ZONE_SIGNATURE_REMOVED', performed_by: auth.user.email, user_role: auth.user.role,
      details: `Authority signature removed for ${auth.user.name}; the SP's signature is used again.`,
    }).catch(error => console.error('Signature audit log failed:', error));
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Zone signature remove error:', error);
    return NextResponse.json({ error: 'Could not remove the signature.' }, { status: 500 });
  }
}

export const GET = withProject(handleGET, { guardWrites: false });
export const POST = withProject(handlePOST);
export const DELETE = withProject(handleDELETE);
