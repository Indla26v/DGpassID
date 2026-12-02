'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarRange, CheckCircle2, FolderKanban, Lock, MapPin, Pencil, Plus, RotateCcw, Upload, X } from 'lucide-react';
import { PillButton } from '../common/PillButton';
import { useDialog } from '../common/useDialog';
import { useToast } from '../common/Toast';
import { projectDateLabel } from '@/core/domain/scheme';
import type { ProjectSummary } from '@/modules/projects/projects.repository';
import { useScheme } from './SchemeProvider';
import { SchemeReview } from './SchemeReview';

type FormValues = { name: string; shortName: string; venue: string; validFrom: string; validTo: string; signatoryDesignation: string };
const EMPTY: FormValues = { name: '', shortName: '', venue: '', validFrom: '', validTo: '', signatoryDesignation: 'Superintendent of Police, Tirupati District.' };

/** SP: ongoing and completed projects; create one, upload its scheme, open it, mark it completed or reopen it. */
export function ProjectsPanel() {
  const { project: current, switchProject, reload } = useScheme();
  const toast = useToast();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState<{ id: number | null; values: FormValues } | null>(null);
  const [schemeFor, setSchemeFor] = useState<ProjectSummary | null>(null);
  const [confirm, setConfirm] = useState<ProjectSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/projects', { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not load projects.');
      setProjects(data.projects);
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
        status === 'COMPLETED' ? `"${project.name}" is now read-only and its zone / sector logins are signed out.` : `"${project.name}" can be edited again.`);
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

  const ongoing = projects?.filter(item => item.status === 'ONGOING') ?? [];
  const completed = projects?.filter(item => item.status === 'COMPLETED') ?? [];

  const card = (project: ProjectSummary) => {
    const isCurrent = project.id === current?.id;
    const done = project.status === 'COMPLETED';
    const from = projectDateLabel(project.validFrom);
    const to = projectDateLabel(project.validTo);
    return (
      <li key={project.id} className={`rounded-2xl border bg-white p-4 shadow-sm ${isCurrent ? 'border-[#0B2545] ring-2 ring-[#0B2545]/15' : 'border-slate-200'}`}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-base font-extrabold text-slate-900">{project.name}</h3>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
              {project.venue && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" aria-hidden="true" />{project.venue}</span>}
              {(from || to) && <span className="inline-flex items-center gap-1"><CalendarRange className="size-3.5" aria-hidden="true" />{from}{to && to !== from ? ` – ${to}` : ''}</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {isCurrent && <span className="rounded-full bg-[#0B2545] px-2.5 py-1 text-[11px] font-bold uppercase text-white">Open now</span>}
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${done ? 'bg-slate-100 text-slate-600' : 'bg-emerald-50 text-emerald-700'}`}>
              {done ? <Lock className="size-3" aria-hidden="true" /> : <CheckCircle2 className="size-3" aria-hidden="true" />}{done ? 'Completed' : 'Ongoing'}
            </span>
          </div>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-center sm:grid-cols-5">
          {[['Zones', project.zones], ['Duty points', project.dutyPoints], ['Allotment', project.totalAllocation], ['Officers', project.officers], ['Allotted', project.allotted]].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-slate-50 px-2 py-1.5">
              <dt className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{label}</dt>
              <dd className="text-lg font-extrabold text-slate-900">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-slate-500">
          {project.schemeFile ? `Scheme: ${project.schemeFile}` : 'No scheme uploaded yet.'}
          {project.completedAt ? ` · Completed ${new Date(project.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {!isCurrent && <PillButton type="button" size="sm" variant="primary" onClick={() => void open(project)}>Open</PillButton>}
          {!done && (
            <>
              <PillButton type="button" size="sm" variant={project.zones ? 'outline' : 'crimson'} icon={<Upload className="size-3.5" aria-hidden="true" />}
                onClick={() => setSchemeFor(project)}>{project.zones ? 'Re-upload scheme' : 'Upload scheme'}</PillButton>
              <PillButton type="button" size="sm" variant="outline" icon={<Pencil className="size-3.5" aria-hidden="true" />}
                onClick={() => setForm({ id: project.id, values: {
                  name: project.name, shortName: project.shortName ?? '', venue: project.venue ?? '', validFrom: project.validFrom ?? '',
                  validTo: project.validTo ?? '', signatoryDesignation: project.signatoryDesignation ?? '',
                } })}>Edit details</PillButton>
              <PillButton type="button" size="sm" variant="ghost" icon={<Lock className="size-3.5" aria-hidden="true" />} onClick={() => setConfirm(project)}>Mark completed</PillButton>
            </>
          )}
          {done && (
            <PillButton type="button" size="sm" variant="outline" disabled={busy} icon={<RotateCcw className="size-3.5" aria-hidden="true" />}
              onClick={() => void setStatus(project, 'ONGOING')}>Reopen</PillButton>
          )}
        </div>
        {confirm?.id === project.id && (
          <div role="alertdialog" aria-label="Confirm completing the project" className="mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            <p className="font-bold">Mark &ldquo;{project.name}&rdquo; as completed?</p>
            <p className="mt-1">It becomes read-only: no imports, allotments, edits, printing or messages. Its zone / sector and print logins are signed out and stop working. You can reopen it later.</p>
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
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="projects-title" className="flex items-center gap-2 text-xl font-extrabold text-slate-900">
            <FolderKanban className="size-6 text-[#8B1A1A]" aria-hidden="true" /> Projects
          </h2>
          <p className="text-sm text-slate-600">Each bandobast event is a project with its own scheme, personnel, postings, duty passports and messages.</p>
        </div>
        <PillButton type="button" variant="crimson" icon={<Plus className="size-4" aria-hidden="true" />} onClick={() => setForm({ id: null, values: EMPTY })}>New project</PillButton>
      </div>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">{error}</p>}
      {!projects && !error && <p className="text-sm text-slate-500">Loading projects…</p>}

      {projects && (
        <>
          <div>
            <h3 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-emerald-800">Ongoing ({ongoing.length})</h3>
            {ongoing.length ? <ul className="grid gap-3 xl:grid-cols-2">{ongoing.map(card)}</ul> : <p className="text-sm text-slate-500">No ongoing projects.</p>}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-extrabold uppercase tracking-wide text-slate-600">Completed ({completed.length})</h3>
            {completed.length ? <ul className="grid gap-3 xl:grid-cols-2">{completed.map(card)}</ul> : <p className="text-sm text-slate-500">No completed projects yet.</p>}
          </div>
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
            if (form.id === null) {
              toast.success('Project created', 'Upload its bandobast scheme next.');
              setSchemeFor({ ...data.project, zones: 0, dutyPoints: 0, totalAllocation: 0, officers: 0, allotted: 0, createdAt: '', completedAt: null });
            } else if (form.id === current?.id) {
              await reload();
            }
          }}
        />
      )}

      {schemeFor && (
        <SchemeReview
          projectId={schemeFor.id}
          projectName={schemeFor.name}
          replacing={schemeFor.zones > 0}
          onClose={() => setSchemeFor(null)}
          onSaved={async impact => {
            toast.success('Scheme saved', `${impact.zones} zones, ${impact.sectors} sectors and ${impact.points} duty points.`);
            const saved = schemeFor;
            setSchemeFor(null);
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
  const field = (key: keyof FormValues, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block text-sm font-semibold text-slate-800">
      {label}
      <input {...props} value={values[key]} onChange={e => setValues(v => ({ ...v, [key]: e.target.value }))}
        className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal focus:border-[#0B2545] focus:outline-none focus:ring-2 focus:ring-[#0B2545]/20" />
    </label>
  );
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" role="presentation">
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="project-form-title" className="w-full max-w-lg rounded-2xl bg-white shadow-2xl outline-none">
        <form onSubmit={async event => {
          event.preventDefault();
          setBusy(true);
          setError('');
          try { await onSubmit(values); } catch (err) { setError(err instanceof Error ? err.message : 'Could not save.'); } finally { setBusy(false); }
        }}>
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 id="project-form-title" className="text-lg font-bold text-slate-900">{editing ? 'Edit project' : 'New project'}</h2>
            <button type="button" onClick={onClose} className="rounded-full p-2 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="size-5" aria-hidden="true" /></button>
          </div>
          <div className="space-y-3 px-5 py-4">
            {field('name', 'Project name (title)', { required: true, minLength: 3, maxLength: 200, placeholder: 'e.g. Brahmotsavam Bandobast 2027' })}
            {field('shortName', 'Short name (for SMS and file names)', { maxLength: 80, placeholder: 'e.g. Brahmotsavam 2027' })}
            {field('venue', 'Venue', { maxLength: 200, placeholder: 'e.g. Tirumala' })}
            <div className="grid grid-cols-2 gap-3">
              {field('validFrom', 'Valid from', { type: 'date' })}
              {field('validTo', 'Valid to (ID cards)', { type: 'date' })}
            </div>
            {field('signatoryDesignation', 'Signatory on duty passports', { maxLength: 200 })}
            {error && <p role="alert" className="text-sm font-semibold text-red-700">{error}</p>}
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
