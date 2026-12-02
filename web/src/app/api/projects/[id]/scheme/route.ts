import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/lib/auth/session-helper';
import { isDistrictSp, managesAccounts } from '@/core/domain/offices';
import { findProjectRow, ProjectError } from '@/modules/projects/projects.repository';
import { loadSchemeDraft, saveScheme } from '@/modules/projects/scheme-save';
import { SCHEME_RANK_COLUMNS, type RankRequirement } from '@/core/domain/scheme';
import type { SchemeDraft, SchemePointDraft, SchemeSectorDraft, SchemeZoneDraft } from '@/lib/scheme-import/scheme-tree';

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const int = (value: unknown) => (typeof value === 'number' && Number.isInteger(value) ? value : NaN);

function requirementOf(value: unknown): RankRequirement {
  const out: RankRequirement = {};
  if (!value || typeof value !== 'object') return out;
  for (const rank of SCHEME_RANK_COLUMNS) {
    const n = (value as Record<string, unknown>)[rank];
    if (typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 100000) out[rank] = n;
  }
  return out;
}

const pointsOf = (value: unknown): SchemePointDraft[] => (Array.isArray(value) ? value.slice(0, 3000) : [])
  .map(point => ({ name: text(point?.name, 250), requirement: requirementOf(point?.requirement) }));

/** Rebuilds the draft from the request with only known fields and sane sizes. */
function draftFrom(body: unknown): SchemeDraft | null {
  const zones = (body as { draft?: { zones?: unknown } })?.draft?.zones;
  if (!Array.isArray(zones) || zones.length > 99) return null;
  return {
    warnings: [],
    zones: zones.map((zone): SchemeZoneDraft => ({
      number: int(zone?.number), name: text(zone?.name, 120), subtitle: text(zone?.subtitle, 250) || undefined,
      sectors: (Array.isArray(zone?.sectors) ? zone.sectors.slice(0, 199) : []).map((sector: Record<string, unknown>): SchemeSectorDraft => ({
        number: int(sector?.number), name: text(sector?.name, 250),
        points: pointsOf(sector?.points),
        subSectors: (Array.isArray(sector?.subSectors) ? sector.subSectors.slice(0, 60) : [])
          .map((sub: Record<string, unknown>) => ({
            name: text(sub?.name, 250), points: pointsOf(sub?.points),
            ...(sub?.requirementOverride ? { requirementOverride: requirementOf(sub.requirementOverride) } : {}),
          })),
        ...(sector?.requirementOverride ? { requirementOverride: requirementOf(sector.requirementOverride) } : {}),
      })),
    })),
  };
}

/** SP: the project's saved scheme as an editable draft (for editing it by hand). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  const id = Number((await params).id);
  if (!managesAccounts(auth.user) || (!isDistrictSp(auth.user) && auth.user.projectId !== id)) {
    return NextResponse.json({ error: 'Only the SP or this project\u2019s admin can change its scheme.' }, { status: 403 });
  }
  if (!Number.isInteger(id) || id <= 0 || !(await findProjectRow(id))) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  return NextResponse.json({ draft: await loadSchemeDraft(id) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

/**
 * SP: saves a reviewed scheme to the project ({ draft, fileName }), replacing its zones, sectors and points.
 * With dryRun: true it only reports what would change (officers moved off removed places, codes kept).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorizeRequest(req, ['ADMIN']);
  if (auth.errorResponse) return auth.errorResponse;
  const id = Number((await params).id);
  if (!managesAccounts(auth.user) || (!isDistrictSp(auth.user) && auth.user.projectId !== id)) {
    return NextResponse.json({ error: 'Only the SP or this project\u2019s admin can change its scheme.' }, { status: 403 });
  }
  if (!Number.isInteger(id) || id <= 0 || !(await findProjectRow(id))) return NextResponse.json({ error: 'Project not found.' }, { status: 404 });
  const body = await req.json().catch(() => null);
  const draft = draftFrom(body);
  if (!draft) return NextResponse.json({ error: 'The scheme is missing or too large.' }, { status: 400 });
  try {
    const impact = await saveScheme(id, draft, auth.user.email, text(body?.fileName, 255) || null, body?.dryRun === true);
    return NextResponse.json({ impact, saved: body?.dryRun !== true });
  } catch (error) {
    if (error instanceof ProjectError) return NextResponse.json({ error: error.message }, { status: 400 });
    console.error('Save scheme error:', error);
    return NextResponse.json({ error: 'Could not save the scheme.' }, { status: 500 });
  }
}
