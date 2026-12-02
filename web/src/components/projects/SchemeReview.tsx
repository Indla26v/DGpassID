'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight, FileSpreadsheet, Info, Plus, Trash2, Upload, X } from 'lucide-react';
import { PillButton } from '../common/PillButton';
import { useDialog } from '../common/useDialog';
import type { RankRequirement, SchemeRankColumn } from '@/core/domain/scheme';
import {
  RANKS, requirementSum, sectorRequirement, subSectorRequirement, validateDraft, zoneRequirement,
  type SchemeDraft, type SchemePointDraft, type SchemeSectorDraft,
} from '@/lib/scheme-import/scheme-tree';
import type { SchemeImpact } from '@/modules/projects/scheme-save';
import { CustomSelect } from '../common/CustomSelect';

interface Props {
  projectId: number;
  projectName: string;
  /** The project already has a scheme (this upload replaces it). */
  replacing: boolean;
  /** upload: read a workbook first; blank: build by hand from an empty zone; current: edit the saved scheme. */
  start?: 'upload' | 'blank' | 'current';
  onClose: () => void;
  onSaved: (impact: SchemeImpact) => void;
}

type Step = 'upload' | 'review' | 'confirm';

const SHORT: Record<SchemeRankColumn, string> = { SP: 'SP', 'Addl. SP': 'ASP', DSP: 'DSP', CI: 'CI', SI: 'SI', 'ASI/HC': 'ASI/HC', PC: 'PC', WPC: 'WPC', HG: 'HG' };

const BLANK: SchemeDraft = { zones: [{ number: 1, name: 'Zone 1', subtitle: '', sectors: [{ number: 1, name: 'Sector 1', points: [], subSectors: [] }] }], warnings: [] };

/**
 * Build or correct a scheme: read a workbook, start from an empty zone, or open the saved scheme; then check the
 * effect on postings and save.
 */
export function SchemeReview({ projectId, projectName, replacing, start = 'upload', onClose, onSaved }: Props) {
  const dialogRef = useDialog(true, onClose);
  const [step, setStep] = useState<Step>(start === 'upload' ? 'upload' : 'review');
  const [draft, setDraft] = useState<SchemeDraft | null>(start === 'blank' ? structuredClone(BLANK) : null);
  const [fileName, setFileName] = useState(start === 'blank' ? 'Built by hand' : start === 'current' ? 'Edited scheme' : '');
  const [loading, setLoading] = useState(start === 'current');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [impact, setImpact] = useState<SchemeImpact | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set(start === 'blank' ? ['z0', 'z0s0'] : []));
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (start !== 'current') return;
    let live = true;
    (async () => {
      try {
        const response = await fetch(`/api/projects/${projectId}/scheme`, { cache: 'no-store' });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not load the scheme.');
        if (live) setDraft(data.draft);
      } catch (err) {
        if (live) setError(err instanceof Error ? err.message : 'Could not load the scheme.');
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [projectId, start]);

  const problems = useMemo(() => (draft ? validateDraft(draft) : []), [draft]);
  const totals = useMemo(() => draft?.zones.map(zone => requirementSum(zoneRequirement(zone))) ?? [], [draft]);

  const update = (change: (next: SchemeDraft) => void) => {
    setDraft(current => {
      if (!current) return current;
      const next = structuredClone(current);
      change(next);
      return next;
    });
    setImpact(null);
  };
  const toggle = (key: string) => setOpen(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  async function readFile(file: File) {
    setBusy(true);
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      const response = await fetch(`/api/projects/${projectId}/scheme/preview`, { method: 'POST', body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not read the file.');
      setDraft(data.draft);
      setFileName(data.fileName);
      setOpen(new Set());
      setStep('review');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the file.');
    } finally {
      setBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  async function submit(dryRun: boolean) {
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/projects/${projectId}/scheme`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ draft, fileName, dryRun }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the scheme.');
      if (dryRun) { setImpact(data.impact); setStep('confirm'); } else onSaved(data.impact);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the scheme.');
    } finally {
      setBusy(false);
    }
  }

  const grandTotal = totals.reduce((sum, value) => sum + value, 0);
  const pointCount = draft?.zones.reduce((n, zone) => n + zone.sectors.reduce((m, sector) =>
    m + sector.points.length + sector.subSectors.reduce((k, sub) => k + sub.points.length, 0), 0), 0) ?? 0;

  return (
    <div className="fixed inset-0 z-[70] flex items-stretch justify-center bg-slate-950/60 p-0 sm:p-4" role="presentation">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="scheme-review-title"
        className="flex h-full w-full max-w-6xl flex-col overflow-hidden bg-white shadow-2xl outline-none sm:rounded-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id="scheme-review-title" className="text-lg font-bold text-slate-900">
              {step === 'upload' ? 'Upload bandobast scheme'
                : step === 'review' ? (start === 'blank' ? 'Build the scheme' : start === 'current' ? 'Edit the scheme' : 'Review the scheme')
                  : 'Check and save'}
            </h2>
            <p className="truncate text-sm text-slate-600">{projectName}{fileName ? ` · ${fileName}` : ''}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-full p-2 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">{error}</p>}
          {loading && <p className="py-10 text-center text-sm text-slate-500">Loading the scheme…</p>}
          {step === 'review' && start === 'blank' && (
            <p className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-950">
              Add zones, sectors and sub-sectors, then either list duty points with their rank-wise strength, or set a
              sector&rsquo;s strength directly when the points are not known yet.
            </p>
          )}

          {step === 'upload' && (
            <div className="mx-auto max-w-xl space-y-4 py-6 text-center">
              <FileSpreadsheet className="mx-auto size-12 text-emerald-700" aria-hidden="true" />
              <p className="text-sm text-slate-700">
                Choose the zone-wise BB scheme: an Excel workbook (.xlsx), a Word document (.docx) or a PDF saved from them
                (scanned PDFs have no text to read). Each zone should start with a line like
                <span className="font-semibold"> &ldquo;Zone – 1 Airport&rdquo;</span>, with sector headings such as
                <span className="font-semibold"> &ldquo;Sector-1(A) …&rdquo;</span> and an S.No | Point | SP | Addl. SP | DSP | CI | SI | ASI/HC | PC | WPC | HG table.
                You can correct anything that was read before saving.
              </p>
              {replacing && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-left text-sm text-amber-900">
                  This replaces the project&rsquo;s current scheme. Officers keep their postings where the zone, sector and point still exist;
                  you will see how many are affected before anything is saved.
                </p>
              )}
              <input ref={fileInput} type="file" accept=".xlsx,.xlsm,.xls,.docx,.pdf" className="sr-only" id="scheme-file"
                onChange={event => { const file = event.target.files?.[0]; if (file) void readFile(file); }} />
              <PillButton type="button" variant="crimson" size="lg" disabled={busy} icon={<Upload className="size-4" aria-hidden="true" />}
                onClick={() => fileInput.current?.click()}>
                {busy ? 'Reading…' : 'Choose scheme file'}
              </PillButton>
            </div>
          )}

          {step !== 'upload' && draft && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[['Zones', draft.zones.length], ['Sectors', draft.zones.reduce((n, z) => n + z.sectors.length, 0)], ['Duty points', pointCount], ['Total strength', grandTotal]].map(([label, value]) => (
                  <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</p>
                    <p className="text-xl font-extrabold text-slate-900">{value}</p>
                  </div>
                ))}
              </div>

              {step === 'confirm' && impact && <ImpactSummary impact={impact} replacing={replacing} />}

              {problems.length > 0 && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                  <p className="font-bold">Fix these before saving:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5">{problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
                </div>
              )}

              {draft.warnings.length > 0 && step === 'review' && (
                <details className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950" open>
                  <summary className="cursor-pointer font-bold">
                    {draft.warnings.filter(w => w.level === 'warning').length} things to check, {draft.warnings.filter(w => w.level === 'info').length} notes
                  </summary>
                  <ul className="mt-2 space-y-1">
                    {draft.warnings.map((warning, index) => (
                      <li key={index} className="flex gap-2">
                        {warning.level === 'warning'
                          ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                          : <Info className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden="true" />}
                        <span>{warning.message}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {step === 'review' && (
                <div className="space-y-2">
                  {draft.zones.map((zone, zi) => {
                    const key = `z${zi}`;
                    const total = totals[zi];
                    const off = zone.abstractTotal !== undefined && zone.abstractTotal !== total;
                    return (
                      <section key={key} className="rounded-xl border border-slate-200">
                        <div className="flex flex-wrap items-center gap-2 px-3 py-2">
                          <button type="button" onClick={() => toggle(key)} aria-expanded={open.has(key)} className="rounded p-1 hover:bg-slate-100" aria-label={`Show Zone ${zone.number} sectors`}>
                            <ChevronRight className={`size-4 transition-transform ${open.has(key) ? 'rotate-90' : ''}`} aria-hidden="true" />
                          </button>
                          <label className="text-xs font-bold uppercase text-slate-500">Zone
                            <input type="number" min={1} max={99} value={zone.number} aria-label="Zone number"
                              onChange={e => update(d => { d.zones[zi].number = Number(e.target.value); })}
                              className="ml-1 w-14 rounded border border-slate-300 px-1.5 py-1 text-sm font-bold text-slate-900" />
                          </label>
                          <input value={zone.name} aria-label={`Zone ${zone.number} name`} onChange={e => update(d => { d.zones[zi].name = e.target.value; })}
                            className="min-w-48 flex-1 rounded border border-slate-300 px-2 py-1 text-sm font-semibold" />
                          <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${off ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-700'}`}>
                            {total}{off ? ` (abstract ${zone.abstractTotal})` : ''}
                          </span>
                          <span className="text-xs text-slate-500">{zone.sectors.length} sector{zone.sectors.length === 1 ? '' : 's'}</span>
                          <button type="button" onClick={() => update(d => { d.zones.splice(zi, 1); })} className="rounded p-1.5 text-red-700 hover:bg-red-50" aria-label={`Remove Zone ${zone.number}`}>
                            <Trash2 className="size-4" aria-hidden="true" />
                          </button>
                        </div>
                        {open.has(key) && (
                          <div className="space-y-3 border-t border-slate-100 px-3 py-3">
                            <input value={zone.subtitle ?? ''} aria-label="Zone subtitle" placeholder="Subtitle (optional), e.g. ICI & SV Alumni Guest Houses"
                              onChange={e => update(d => { d.zones[zi].subtitle = e.target.value; })}
                              className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-600" />
                            {zone.sectors.map((sector, si) => (
                              <SectorEditor key={`${key}s${si}`} sector={sector} zoneIndex={zi} sectorIndex={si}
                                places={zone.sectors.flatMap((item, index) => [
                                  { label: `Sector ${item.number}`, sector: index, sub: -1 },
                                  ...item.subSectors.map((sub, subIndex) => ({ label: `Sector ${item.number} · ${sub.name}`, sector: index, sub: subIndex })),
                                ])}
                                open={open} toggle={toggle} update={update} />
                            ))}
                            <PillButton type="button" size="sm" variant="outline" icon={<Plus className="size-3.5" aria-hidden="true" />}
                              onClick={() => update(d => {
                                const next = Math.max(0, ...d.zones[zi].sectors.map(item => item.number)) + 1;
                                d.zones[zi].sectors.push({ number: next, name: `Sector ${next}`, points: [], subSectors: [] });
                              })}>Add sector</PillButton>
                          </div>
                        )}
                      </section>
                    );
                  })}
                  <PillButton type="button" size="sm" variant="outline" icon={<Plus className="size-3.5" aria-hidden="true" />}
                    onClick={() => update(d => {
                      const next = Math.max(0, ...d.zones.map(item => item.number)) + 1;
                      d.zones.push({ number: next, name: `Zone ${next}`, subtitle: '', sectors: [{ number: 1, name: 'Sector 1', points: [], subSectors: [] }] });
                      const index = d.zones.length - 1;
                      setOpen(current => new Set([...current, `z${index}`, `z${index}s0`]));
                    })}>Add zone</PillButton>
                </div>
              )}
            </div>
          )}
        </div>

        {step !== 'upload' && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
            <PillButton type="button" variant="ghost" disabled={busy}
              onClick={() => (step === 'confirm' ? setStep('review') : start === 'upload' ? setStep('upload') : onClose())}>
              {step === 'confirm' ? 'Back to review' : start === 'upload' ? 'Choose another file' : 'Cancel'}
            </PillButton>
            {step === 'review' ? (
              <PillButton type="button" variant="primary" disabled={busy || problems.length > 0} onClick={() => void submit(true)}>
                {busy ? 'Checking…' : 'Check and continue'}
              </PillButton>
            ) : (
              <PillButton type="button" variant="crimson" disabled={busy || !impact} onClick={() => void submit(false)}>
                {busy ? 'Saving…' : replacing ? 'Replace the scheme' : 'Save scheme'}
              </PillButton>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function ImpactSummary({ impact, replacing }: { impact: SchemeImpact; replacing: boolean }) {
  const moved = impact.officersUnallotted + impact.officersOffSubSector + impact.officersOffPoint;
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm ${moved ? 'border-amber-300 bg-amber-50 text-amber-950' : 'border-emerald-200 bg-emerald-50 text-emerald-950'}`}>
      <p className="font-bold">
        {impact.zones} zones, {impact.sectors} sectors, {impact.subSectors} sub-sectors and {impact.points} duty points (strength {impact.totalStrength}) will be saved.
      </p>
      {replacing && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          <li>{impact.postedBefore} officers are posted in this project now; {impact.pointsKept} duty points keep their codes.</li>
          {impact.zonesRenamed > 0 && <li>{impact.zonesRenamed} zone{impact.zonesRenamed === 1 ? ' is' : 's are'} renamed; their officers follow.</li>}
          {impact.subSectorsRenamed > 0 && <li>{impact.subSectorsRenamed} sub-sector{impact.subSectorsRenamed === 1 ? ' is' : 's are'} renamed; their officers follow.</li>}
          <li className={impact.officersUnallotted ? 'font-bold' : ''}>{impact.officersUnallotted} officers go back to Officer Selection (their zone or sector is no longer in the scheme).</li>
          <li>{impact.officersOffSubSector} officers move from a removed sub-sector to their sector; {impact.officersOffPoint} lose a removed duty point.</li>
        </ul>
      )}
      <p className="mt-1">Nothing has been saved yet.</p>
    </div>
  );
}

interface SectorEditorProps {
  sector: SchemeSectorDraft;
  zoneIndex: number;
  sectorIndex: number;
  places: { label: string; sector: number; sub: number }[];
  open: Set<string>;
  toggle: (key: string) => void;
  update: (change: (next: SchemeDraft) => void) => void;
}

function SectorEditor({ sector, zoneIndex: zi, sectorIndex: si, places, open, toggle, update }: SectorEditorProps) {
  const key = `z${zi}s${si}`;
  const total = requirementSum(sectorRequirement(sector));
  const count = sector.points.length + sector.subSectors.reduce((n, sub) => n + sub.points.length, 0);
  const at = (d: SchemeDraft) => d.zones[zi].sectors[si];
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60">
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        <button type="button" onClick={() => toggle(key)} aria-expanded={open.has(key)} className="rounded p-1 hover:bg-slate-200/60" aria-label={`Show Sector ${sector.number} points`}>
          <ChevronRight className={`size-4 transition-transform ${open.has(key) ? 'rotate-90' : ''}`} aria-hidden="true" />
        </button>
        <label className="text-xs font-bold text-slate-500">Sector
          <input type="number" min={1} max={199} value={sector.number} aria-label="Sector number"
            onChange={e => update(d => { at(d).number = Number(e.target.value); })}
            className="ml-1 w-14 rounded border border-slate-300 px-1.5 py-0.5 text-sm font-bold text-slate-900" />
        </label>
        <input value={sector.name} aria-label={`Sector ${sector.number} name`} onChange={e => update(d => { at(d).name = e.target.value; })}
          className="min-w-40 flex-1 rounded border border-slate-300 px-2 py-0.5 text-sm" />
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-bold text-slate-700 ring-1 ring-slate-200">{total}</span>
        <span className="text-xs text-slate-500">{count} point{count === 1 ? '' : 's'}</span>
        <button type="button" onClick={() => update(d => { d.zones[zi].sectors.splice(si, 1); })} className="rounded p-1 text-red-700 hover:bg-red-50" aria-label={`Remove Sector ${sector.number}`}>
          <Trash2 className="size-4" aria-hidden="true" />
        </button>
      </div>
      {open.has(key) && (
        <div className="space-y-3 border-t border-slate-200 bg-white px-2 py-2">
          <StrengthRow label={`Sector ${sector.number}`} value={sector.requirementOverride}
            onChange={value => update(d => { if (value) at(d).requirementOverride = value; else delete at(d).requirementOverride; })} />
          <PointTable points={sector.points} places={places} here={{ sector: si, sub: -1 }}
            onChange={change => update(d => change(at(d).points))}
            onMove={(index, to) => update(d => movePoint(d, zi, { sector: si, sub: -1 }, index, to))} />
          {sector.subSectors.map((sub, subIndex) => (
            <div key={subIndex} className="rounded-lg border border-slate-200">
              <div className="flex flex-wrap items-center gap-2 bg-slate-50 px-2 py-1">
                <span className="text-[11px] font-bold uppercase text-slate-500">Sub-sector</span>
                <input value={sub.name} aria-label="Sub-sector name" onChange={e => update(d => { at(d).subSectors[subIndex].name = e.target.value; })}
                  className="min-w-40 flex-1 rounded border border-slate-300 px-2 py-0.5 text-sm" />
                <span className="text-xs font-bold text-slate-700">{requirementSum(subSectorRequirement(sub))}</span>
                <button type="button" onClick={() => update(d => { at(d).subSectors.splice(subIndex, 1); })} className="rounded p-1 text-red-700 hover:bg-red-50" aria-label={`Remove sub-sector ${sub.name}`}>
                  <Trash2 className="size-4" aria-hidden="true" />
                </button>
              </div>
              <div className="space-y-2 p-2">
                <StrengthRow label={sub.name} value={sub.requirementOverride}
                  onChange={value => update(d => {
                    const target = at(d).subSectors[subIndex];
                    if (value) target.requirementOverride = value; else delete target.requirementOverride;
                  })} />
                <PointTable points={sub.points} places={places} here={{ sector: si, sub: subIndex }}
                  onChange={change => update(d => change(at(d).subSectors[subIndex].points))}
                  onMove={(index, to) => update(d => movePoint(d, zi, { sector: si, sub: subIndex }, index, to))} />
              </div>
            </div>
          ))}
          <PillButton type="button" size="sm" variant="ghost" icon={<Plus className="size-3.5" aria-hidden="true" />}
            onClick={() => update(d => {
              const letter = String.fromCharCode(65 + at(d).subSectors.length);
              at(d).subSectors.push({ name: `${sector.number}(${letter}) Sub-sector ${letter}`, points: [] });
            })}>Add sub-sector</PillButton>
        </div>
      )}
    </div>
  );
}

/**
 * Strength set directly on a sector or sub-sector (instead of adding up its duty points), e.g. when the points are
 * not known yet. Hidden behind a button until used.
 */
function StrengthRow({ label, value, onChange }: { label: string; value?: RankRequirement; onChange: (value: RankRequirement | undefined) => void }) {
  if (!value) {
    return (
      <button type="button" onClick={() => onChange({})}
        className="inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">
        <Plus className="size-3.5" aria-hidden="true" /> Set strength directly (without duty points)
      </button>
    );
  }
  const set = (rank: SchemeRankColumn, raw: string) => {
    const n = Math.max(0, Math.floor(Number(raw) || 0));
    const next: RankRequirement = { ...value };
    if (n) next[rank] = n; else delete next[rank];
    onChange(next);
  };
  return (
    <div className="rounded-lg border border-sky-200 bg-sky-50/60 p-2">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-[11px] font-bold uppercase tracking-wide text-sky-900">Strength set directly · used instead of the duty points total</p>
        <button type="button" onClick={() => onChange(undefined)} className="rounded px-1.5 py-0.5 text-xs font-semibold text-red-700 hover:bg-red-50">Remove</button>
      </div>
      <div className="grid grid-cols-5 gap-1 sm:grid-cols-10">
        {RANKS.map(rank => (
          <label key={rank} className="text-center text-[11px] font-semibold text-slate-600">
            {SHORT[rank]}
            <input type="number" min={0} inputMode="numeric" value={value[rank] ?? ''} aria-label={`${label} ${rank} strength`}
              onChange={e => set(rank, e.target.value)}
              className="mt-0.5 w-full rounded border border-slate-200 bg-white px-1 py-0.5 text-center text-xs text-slate-900" />
          </label>
        ))}
        <div className="text-center text-[11px] font-semibold text-slate-600">Total<p className="mt-1 text-sm font-extrabold text-slate-900">{requirementSum(value)}</p></div>
      </div>
    </div>
  );
}

function movePoint(d: SchemeDraft, zi: number, from: { sector: number; sub: number }, index: number, to: { sector: number; sub: number }) {
  const list = (place: { sector: number; sub: number }) => {
    const sector = d.zones[zi].sectors[place.sector];
    return place.sub < 0 ? sector.points : sector.subSectors[place.sub].points;
  };
  const [point] = list(from).splice(index, 1);
  if (point) list(to).push(point);
}

interface PointTableProps {
  points: SchemePointDraft[];
  places: { label: string; sector: number; sub: number }[];
  here: { sector: number; sub: number };
  onChange: (change: (points: SchemePointDraft[]) => void) => void;
  onMove: (index: number, to: { sector: number; sub: number }) => void;
}

function PointTable({ points, places, here, onChange, onMove }: PointTableProps) {
  const setCount = (index: number, rank: SchemeRankColumn, value: string) => onChange(list => {
    const n = Math.max(0, Math.floor(Number(value) || 0));
    const req: RankRequirement = { ...list[index].requirement };
    if (n) req[rank] = n; else delete req[rank];
    list[index].requirement = req;
  });
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[720px] text-xs">
        <thead>
          <tr className="text-left text-[11px] uppercase text-slate-500">
            <th className="w-8 px-1 py-1">#</th>
            <th className="px-1 py-1">Duty point</th>
            {RANKS.map(rank => <th key={rank} className="w-12 px-0.5 py-1 text-center">{SHORT[rank]}</th>)}
            <th className="w-10 px-1 py-1 text-right">Total</th>
            <th className="w-32 px-1 py-1">Move to</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {points.map((point, index) => (
            <tr key={index} className="border-t border-slate-100 align-middle">
              <td className="px-1 py-0.5 text-slate-500">{index + 1}</td>
              <td className="px-1 py-0.5">
                <input value={point.name} aria-label={`Point ${index + 1} name`} onChange={e => onChange(list => { list[index].name = e.target.value; })}
                  className="w-full rounded border border-slate-200 px-1.5 py-0.5" />
                {point.note && <p className="mt-0.5 text-[11px] text-amber-800">Sheet: {point.note}</p>}
              </td>
              {RANKS.map(rank => (
                <td key={rank} className="px-0.5 py-0.5">
                  <input type="number" min={0} inputMode="numeric" value={point.requirement[rank] ?? ''} aria-label={`${point.name} ${rank}`}
                    onChange={e => setCount(index, rank, e.target.value)}
                    className="w-full rounded border border-slate-200 px-1 py-0.5 text-center" />
                </td>
              ))}
              <td className="px-1 py-0.5 text-right font-bold">{requirementSum(point.requirement)}</td>
              <td className="px-1 py-0.5">
                <CustomSelect ariaLabel={`Move ${point.name}`} value="" placeholder="—" searchable={places.length > 8}
                  onChange={value => { const to = places[Number(value)]; if (to) onMove(index, to); }}
                  options={places.flatMap((place, i) => (place.sector === here.sector && place.sub === here.sub ? [] : [{ value: String(i), label: place.label }]))} />
              </td>
              <td className="px-1 py-0.5">
                <button type="button" onClick={() => onChange(list => { list.splice(index, 1); })} className="rounded p-1 text-red-700 hover:bg-red-50" aria-label={`Remove ${point.name}`}>
                  <Trash2 className="size-3.5" aria-hidden="true" />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => onChange(list => { list.push({ name: `New point ${list.length + 1}`, requirement: {} }); })}
        className="mt-1 inline-flex items-center gap-1 rounded px-1.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">
        <Plus className="size-3.5" aria-hidden="true" /> Add duty point
      </button>
    </div>
  );
}
