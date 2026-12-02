'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarRange, CheckCircle2, ChevronRight, FolderKanban, Lock, MapPin, PencilLine, Plus, RotateCcw, Settings2, Upload, X,
} from 'lucide-react';
import { PillButton } from '../common/PillButton';
import { ActionsMenu, type MenuItem } from '../common/ActionsMenu';
import { DatePicker } from '../common/DatePicker';
import { useDialog } from '../common/useDialog';
import { useToast } from '../common/Toast';
import { projectDateLabel } from '@/core/domain/scheme';
import type { ProjectSummary } from '@/modules/projects/projects.repository';
import { useScheme } from './SchemeProvider';
import { SchemeReview } from './SchemeReview';

type FormValues = { name: string; shortName: string; venue: string; validFrom: string; validTo: string; signatoryDesignation: string };
const EMPTY: FormValues = { name: '', shortName: '', venue: '', validFrom: '', validTo: '', signatoryDesignation: 'Superintendent of Police, Tirupati District.' };
type SchemeStart = 'upload' | 'blank' | 'current';

/** SP: ongoing and completed projects; create one, build or upload its scheme, open it, mark it completed or reopen it. */
export function ProjectsPanel() {
  const { project: current, switchProject, reload } = useScheme();
  const toast = useToast();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<{ id: number | null; values: FormValues } | null>(null);
  const [scheme, setScheme] = useState<{ project: ProjectSummary; start: SchemeStart } | null>(null);
  const [confirm, setConfirm] = useState<ProjectSummary | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  // The SP manages projects; a project admin sees only their own project and can work on its scheme.
  const [canManage, setCanManage] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/projects', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load projects.');
      setProjects(data.projects);
      setCanManage(Boolean(data.canManage));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load projects.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function setStatus(project: ProjectSummary, status: 'ONGOING' | 'COMPLETED') {
    setBusy(true);
    try {
      const response = await fetch(`/api/projects/${project.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not change the project.');
      toast.success(status === 'COMPLETED' ? 'Project completed' : 'Project reopened',
        status === 'COMPLETED' ? `"${project.name}" is now read-only and its logins are signed out.` : `"${project.name}" can be edited again.`);
      setConfirm(null);
      await load();
      if (project.id === current?.id) await reload();
    } catch (err) {
      toast.error('Not changed', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  }

  async function open(project: ProjectSummary) {
    try {
      await switchProject(project.id);
    } catch (err) {
      toast.error('Could not open the project', err instanceof Error ? err.message : undefined);
    }
  }

  const editDetails = (project: ProjectSummary) => setForm({ id: project.id, values: {
    name: project.name, shortName: project.shortName ?? '', venue: project.venue ?? '', validFrom: project.validFrom ?? '',
    validTo: project.validTo ?? '', signatoryDesignation: project.signatoryDesignation ?? '',
  } });

  const ongoing = projects?.filter(item => item.status === 'ONGOING') ?? [];
  const completed = projects?.filter(item => item.status === 'COMPLETED') ?? [];

  const card = (project: ProjectSummary) => {
    const isCurrent = project.id === current?.id;
    const done = project.status === 'COMPLETED';
    const hasScheme = project.zones > 0;
    const from = projectDateLabel(project.validFrom);
    const to = projectDateLabel(project.validTo);
    const menu: MenuItem[] = done
      ? (canManage ? [{ label: 'Reopen project', icon: <RotateCcw className="size-4" aria-hidden="true" />, onSelect: () => void setStatus(project, 'ONGOING') }] : [])
      : [
        ...(canManage ? [{ label: 'Edit details', icon: <Settings2 className="size-4" aria-hidden="true" />, onSelect: () => editDetails(project) }] : []),
        ...(hasScheme ? [{ label: 'Edit scheme', icon: <PencilLine className="size-4" aria-hidden="true" />, onSelect: () => setScheme({ project, start: 'current' }) }] : []),
        { label: hasScheme ? 'Replace from a file' : 'Upload a file', icon: <Upload className="size-4" aria-hidden="true" />, onSelect: () => setScheme({ project, start: 'upload' }) },
        ...(canManage ? [{ label: 'Mark completed', icon: <Lock className="size-4" aria-hidden="true" />, onSelect: () => setConfirm(project), danger: true }] : []),
      ];
    const figures: [string, number][] = [
      ['Zones', project.zones], ['Duty points', project.dutyPoints], ['Strength', project.totalAllocation],
      ['Officers', project.officers], ['Allotted', project.allotted],
    ];
    return (
      <li key={project.id} className={`rounded-2xl border bg-white shadow-sm transition-shadow ${isCurrent ? 'border-police-navy ring-2 ring-police-navy/15' : 'border-slate-200 hover:shadow-md'}`}>
        <div className="flex flex-wrap items-start justify-between gap-3 px-4 pt-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="min-w-0 break-words text-base font-extrabold leading-snug text-slate-900">{project.name}</h3>
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${done ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700'}`}>
                {done ? <Lock className="size-3" aria-hidden="true" /> : <CheckCircle2 className="size-3" aria-hidden="true" />}{done ? 'Completed' : 'Ongoing'}
              </span>
              {isCurrent && <span className="rounded-full bg-police-navy px-2 py-0.5 text-[11px] font-bold uppercase text-white">Open now</span>}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
              {project.venue && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" aria-hidden="true" />{project.venue}</span>}
              {(from || to) && <span className="inline-flex items-center gap-1"><CalendarRange className="size-3.5" aria-hidden="true" />{from}{to && to !== from ? ` – ${to}` : ''}</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {menu.length > 0 && <ActionsMenu text="Manage" label={`Manage ${project.name}`} disabled={busy} items={menu} />}
            {!isCurrent && canManage && (
              <PillButton type="button" size="sm" variant="primary" icon={<ChevronRight className="size-3.5" aria-hidden="true" />} onClick={() => void open(project)}>Open</PillButton>
            )}
          </div>
        </div>

        {hasScheme ? (
          <dl className="mx-4 mt-3 grid grid-cols-5 divide-x divide-slate-200 rounded-xl bg-slate-50 py-2 text-center">
            {figures.map(([label, value]) => (
              <div key={label} className="min-w-0 px-1">
                <dt className="truncate text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</dt>
                <dd className="text-base font-extrabold tabular-nums text-slate-900 sm:text-lg">{value.toLocaleString('en-IN')}</dd>
              </div>
            ))}
          </dl>
        ) : !done ? (
          <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5">
            <p className="text-sm text-slate-600">No scheme yet. Build it here, or read it from the scheme file (Excel, Word or PDF).</p>
            <div className="flex gap-2">
              <PillButton type="button" size="sm" variant="crimson" icon={<PencilLine className="size-3.5" aria-hidden="true" />}
                onClick={() => setScheme({ project, start: 'blank' })}>Build by hand</PillButton>
              <PillButton type="button" size="sm" variant="outline" icon={<Upload className="size-3.5" aria-hidden="true" />}
                onClick={() => setScheme({ project, start: 'upload' })}>Upload file</PillButton>
            </div>
          </div>
        ) : null}

        <p className="px-4 pb-3 pt-2 text-xs text-slate-500">
          {project.schemeFile ? `Scheme: ${project.schemeFile}` : 'No scheme'}
          {project.completedAt ? ` · Completed ${new Date(project.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
        </p>

        {confirm?.id === project.id && (
          <div role="alertdialog" aria-label="Confirm completing the project" className="mx-4 mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-bold">Mark &ldquo;{project.name}&rdquo; as completed?</p>
            <p className="mt-1">It becomes read-only: no imports, allotments, edits, printing or messages. Its logins (zone / sector, print, temporary admins) are signed out and stop working. You can reopen it later.</p>
            <div className="mt-2 flex gap-2">
              <PillButton type="button" size="sm" variant="crimson" disabled={busy} onClick={() => void setStatus(project, 'COMPLETED')}>{busy ? 'Saving…' : 'Yes, mark completed'}</PillButton>
              <PillButton type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>Cancel</PillButton>
            </div>
          </div>
        )}
      </li>
    );
  };

  return (
    <section aria-labelledby="projects-title" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="projects-title" className="flex items-center gap-2 text-xl font-extrabold text-slate-900">
            <FolderKanban className="size-6 text-police-crimson" aria-hidden="true" /> Projects
          </h2>
          <p className="text-sm text-slate-600">Each bandobast event has its own scheme, personnel, logins, passports and messages.</p>
        </div>
        {canManage && <PillButton type="button" variant="crimson" icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => setForm({ id: null, values: EMPTY })}>New project</PillButton>}
      </div>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">{error}</p>}
      {!projects && !error && <p className="text-sm text-slate-500">Loading projects…</p>}

      {projects && (
        <>
          <div>
            <h3 className="mb-2 text-xs font-extrabold uppercase tracking-wide text-emerald-800">Ongoing · {ongoing.length}</h3>
            {ongoing.length ? <ul className="grid gap-3 xl:grid-cols-2">{ongoing.map(card)}</ul> : <p className="text-sm text-slate-500">No ongoing projects.</p>}
          </div>
          {completed.length > 0 && (
            <div>
              <button type="button" onClick={() => setShowCompleted(value => !value)} aria-expanded={showCompleted}
                className="mb-2 inline-flex items-center gap-1 text-xs font-extrabold uppercase tracking-wide text-slate-600 hover:text-slate-900">
                <ChevronRight className={`size-4 transition-transform ${showCompleted ? 'rotate-90' : ''}`} aria-hidden="true" /> Completed · {completed.length}
              </button>
              {showCompleted && <ul className="grid gap-3 xl:grid-cols-2">{completed.map(card)}</ul>}
            </div>
          )}
        </>
      )}

      {form && (
        <ProjectForm
          initial={form.values}
          editing={form.id !== null}
          onClose={() => setForm(null)}
          onSubmit={async values => {
            const response = await fetch(form.id === null ? '/api/projects' : `/api/projects/${form.id}`, {
              method: form.id === null ? 'POST' : 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.error || 'Could not save the project.');
            setForm(null);
            await load();
            if (form.id === null) toast.success('Project created', 'Build its scheme by hand or upload the scheme file (Excel, Word or PDF).');
            else if (form.id === current?.id) await reload();
          }}
        />
      )}

      {scheme && (
        <SchemeReview
          projectId={scheme.project.id}
          projectName={scheme.project.name}
          replacing={scheme.project.zones > 0}
          start={scheme.start}
          onClose={() => setScheme(null)}
          onSaved={async impact => {
            toast.success('Scheme saved', `${impact.zones} zones, ${impact.sectors} sectors and ${impact.points} duty points.`);
            const saved = scheme.project;
            setScheme(null);
            await load();
            if (saved.id === current?.id) await reload();
          }}
        />
      )}
    </section>
  );
}

function ProjectForm({ initial, editing, onClose, onSubmit }: {
  initial: FormValues; editing: boolean; onClose: () => void; onSubmit: (values: FormValues) => Promise<void>;
}) {
  const dialogRef = useDialog(true, onClose);
  const [values, setValues] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key: keyof FormValues) => (value: string) => setValues(v => ({ ...v, [key]: value }));
  const label = 'block text-sm font-semibold text-slate-800';
  const input = 'mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-normal focus:border-police-navy focus:outline-none focus:ring-2 focus:ring-police-navy/20';
  const text = (key: keyof FormValues, title: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={label}>
      {title}
      <input {...props} value={values[key]} onChange={e => set(key)(e.target.value)} className={input} />
    </label>
  );
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" role="presentation">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="project-form-title" className="w-full max-w-2xl rounded-2xl bg-white shadow-2xl outline-none">
        <form onSubmit={async event => {
          event.preventDefault();
          if (values.validFrom && values.validTo && values.validTo < values.validFrom) { setError('"Valid to" cannot be before "Valid from".'); return; }
          setBusy(true);
          setError('');
          try { await onSubmit(values); } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); } finally { setBusy(false); }
        }}>
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <div>
              <h2 id="project-form-title" className="text-lg font-bold text-slate-900">{editing ? 'Edit project details' : 'New project'}</h2>
              <p className="text-xs text-slate-500">{editing ? 'Shown on duty passports, ID cards and SMS.' : 'You can build or upload its scheme next.'}</p>
            </div>
            <button type="button" onClick={onClose} className="rounded-full p-2 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="size-5" aria-hidden="true" /></button>
          </div>
          <div className="grid gap-3 px-5 py-4 sm:grid-cols-2">
            <div className="sm:col-span-2">{text('name', 'Project name (title)', { required: true, minLength: 3, maxLength: 200, placeholder: 'e.g. Brahmotsavam Bandobast 2027' })}</div>
            {text('shortName', 'Short name (SMS, file names)', { maxLength: 80, placeholder: 'e.g. Brahmotsavam 2027' })}
            {text('venue', 'Venue', { maxLength: 200, placeholder: 'e.g. Tirumala' })}
            <div className={label}>
              Valid from
              <div className="mt-1"><DatePicker ariaLabel="Valid from" value={values.validFrom} max={values.validTo || undefined} onChange={set('validFrom')} /></div>
            </div>
            <div className={label}>
              Valid to (ID cards)
              <div className="mt-1"><DatePicker ariaLabel="Valid to" value={values.validTo} min={values.validFrom || undefined} onChange={set('validTo')} /></div>
            </div>
            <div className="sm:col-span-2">{text('signatoryDesignation', 'Signatory on duty passports', { maxLength: 200 })}</div>
            {error && <p role="alert" className="text-sm font-semibold text-red-700 sm:col-span-2">{error}</p>}
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
            <PillButton type="button" variant="ghost" onClick={onClose}>Cancel</PillButton>
            <PillButton type="submit" variant="crimson" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save' : 'Create project'}</PillButton>
          </div>
        </form>
      </div>
    </div>
  );
}
