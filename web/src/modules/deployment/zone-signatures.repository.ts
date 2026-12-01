/**
 * Authority signatures of zone / sector logins (db/zone-signatures.sql).
 * A login's signature is used for officers in its areas; the most specific area wins (sub-sector, then sector, then
 * zone), then the most recently saved. Officers outside every signed area keep the SP's signature.
 */
import { query } from '@/infrastructure/db/pool';
import type { SignaturePreset } from '@/core/interfaces/config-repository.interface';
import type { PolicePrintScope } from '@/core/domain/police-print-scope';
import { projectSql } from '@/modules/projects/project-context';
import { toStoredPhoto } from '@/lib/photo-storage';

export interface ZoneSignature {
  signatureUrl: string;
  name: string;
  title: string;
}

export interface OwnSignature {
  signatureUrl: string | null;
  name: string;
  title: string;
  preset: SignaturePreset | null;
}

export async function getOwnSignature(userId: string): Promise<OwnSignature | null> {
  const { rows: [row] } = await query<{ signature_url: string; name: string; title: string; preset: SignaturePreset | null }>(
    'SELECT signature_url, name, title, preset FROM zone_signatures WHERE user_id = $1', [userId]);
  return row ? { signatureUrl: row.signature_url, name: row.name, title: row.title, preset: row.preset } : null;
}

/** Saves the login's signature. Without a new image the saved image is kept (only the name and title change). */
export async function saveOwnSignature(userId: string, signatureUrl: string | null, name: string, title: string,
  preset: SignaturePreset | null): Promise<boolean> {
  // The signature and its source image go to photo storage (when set up); the table keeps short references.
  if (signatureUrl) signatureUrl = (await toStoredPhoto(signatureUrl)) as string;
  if (preset) preset = { ...preset, sourceUrl: (await toStoredPhoto(preset.sourceUrl)) as string };
  const { rowCount } = signatureUrl
    ? await query(
      `INSERT INTO zone_signatures (user_id, signature_url, name, title, preset, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
       ON CONFLICT (user_id) DO UPDATE SET signature_url = EXCLUDED.signature_url, name = EXCLUDED.name,
         title = EXCLUDED.title, preset = EXCLUDED.preset, updated_at = NOW()`,
      [userId, signatureUrl, name, title, preset ? JSON.stringify(preset) : null])
    : await query('UPDATE zone_signatures SET name = $2, title = $3, updated_at = NOW() WHERE user_id = $1', [userId, name, title]);
  return (rowCount ?? 0) > 0;
}

export async function removeOwnSignature(userId: string): Promise<void> {
  await query('DELETE FROM zone_signatures WHERE user_id = $1', [userId]);
}

export interface ScopedSignature extends ZoneSignature {
  scope: PolicePrintScope[];
  updatedAt: string;
}

/** Signatures of the current project's active zone / sector logins, with the areas each covers. */
export async function listZoneSignatures(): Promise<ScopedSignature[]> {
  const { rows } = await query<{ signature_url: string; name: string; title: string; police_print_scope: PolicePrintScope[] | null; updated_at: string }>(
    `SELECT s.signature_url, s.name, s.title, u.police_print_scope, s.updated_at
       FROM zone_signatures s JOIN app_users u ON u.id = s.user_id
      WHERE u.role = 'BANDOBAST_OFFICER' AND u.is_active AND ${projectSql('u')}`);
  return rows.map(row => ({
    signatureUrl: row.signature_url, name: row.name, title: row.title,
    scope: Array.isArray(row.police_print_scope) ? row.police_print_scope : [], updatedAt: String(row.updated_at),
  }));
}

/** The signature for an officer posted to this zone / sector / sub-sector, or null for the SP's. */
export function zoneSignatureFor(signatures: ScopedSignature[], zone?: string | null, sector?: string | null,
  subSector?: string | null): ZoneSignature | null {
  if (!zone) return null;
  let best: { signature: ScopedSignature; rank: number } | null = null;
  for (const signature of signatures) {
    for (const area of signature.scope) {
      if (area.zone !== zone) continue;
      if (area.sector !== null && area.sector !== sector) continue;
      if (area.subSector && area.subSector !== subSector) continue;
      const rank = area.subSector ? 3 : area.sector !== null ? 2 : 1;
      if (!best || rank > best.rank || (rank === best.rank && signature.updatedAt > best.signature.updatedAt)) best = { signature, rank };
    }
  }
  return best ? { signatureUrl: best.signature.signatureUrl, name: best.signature.name, title: best.signature.title } : null;
}

/**
 * SQL for pass queries (alias p): the zone signature of a police officer's posting, as columns zone_sig_url /
 * zone_sig_name / zone_sig_title (null when none applies). Same rule as zoneSignatureFor.
 */
export const zoneSignatureJoin = (alias = 'p') => `LEFT JOIN LATERAL (
    SELECT s.signature_url AS zone_sig_url, s.name AS zone_sig_name, s.title AS zone_sig_title
      FROM zone_signatures s
      JOIN app_users u ON u.id = s.user_id
      CROSS JOIN LATERAL jsonb_array_elements(COALESCE(u.police_print_scope, '[]'::jsonb)) AS area
     WHERE ${alias}.pass_type = 'POLICE_FORCE' AND u.role = 'BANDOBAST_OFFICER' AND u.is_active
       AND u.project_id IS NOT DISTINCT FROM ${alias}.project_id
       AND area->>'zone' = ${alias}.police_zone
       AND (area->>'sector' IS NULL OR area->>'sector' = ${alias}.police_sector_number)
       AND (NULLIF(area->>'subSector', '') IS NULL OR area->>'subSector' = ${alias}.police_sector_name)
     ORDER BY (NULLIF(area->>'subSector', '') IS NOT NULL)::int + (area->>'sector' IS NOT NULL)::int DESC, s.updated_at DESC
     LIMIT 1
  ) zone_sig ON TRUE`;
