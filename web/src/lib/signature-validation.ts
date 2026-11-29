import type { SignaturePreset } from '@/core/interfaces/config-repository.interface';

/** A PNG or JPEG signature image as a data URL (at most about 1.3 MB). */
export function isSignatureImage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 1_800_000 &&
    /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(value);
}

/** The source image and placement adjustments saved with a signature. */
export function isSignaturePreset(value: unknown): value is SignaturePreset {
  if (!value || typeof value !== 'object') return false;
  const preset = value as Partial<SignaturePreset>;
  const within = (number: unknown, min: number, max: number) =>
    typeof number === 'number' && Number.isFinite(number) && number >= min && number <= max;
  return isSignatureImage(preset.sourceUrl) &&
    typeof preset.fittedSource === 'boolean' && typeof preset.cleanBackground === 'boolean' &&
    within(preset.scale, 0.4, 2.8) && within(preset.offsetX, -45, 45) &&
    within(preset.offsetY, -25, 25) && within(preset.rotation, -15, 15);
}
