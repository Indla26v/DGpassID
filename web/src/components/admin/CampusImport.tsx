'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, ListPlus, Upload } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { PillButton } from '../common/PillButton';
import { CustomSelect } from '../common/CustomSelect';
import { OfficePicker } from './OfficePicker';
import { isOfficeId, managesAccounts, OFFICES } from '@/core/domain/offices';
import { cleanAadhaarNumber, cleanMobileNumber } from '@/lib/identity-validation';
import { readPolicePersonnelPhoto } from '@/lib/police-personnel-import';
import {
  CAMPUS_INSTITUTIONS, campusCategory, campusFileFacts, campusInstitution, campusTemplateWorkbook, parseCampusPasses,
  type CampusCategory, type CampusFileFacts, type CampusPassRow,
} from '@/lib/campus-pass-import';

const BATCH = 50;
type Outcome = { status: 'created' | 'duplicate' | 'error'; message?: string; pass_number?: string };
interface FileValues { category: CampusCategory | ''; institution: string; staffRole: string; agency: string; zoneA: boolean; zoneB: boolean; zoneC: boolean }
const NO_VALUES: FileValues = { category: '', institution: '', staffRole: '', agency: '', zoneA: false, zoneB: false, zoneC: false };

/** A row with the file-wide values filled into its blanks, as it will be sent. */
function effective(row: CampusPassRow, values: FileValues) {
  const r = row.record;
  const category = r.category || values.category;
  return {
    ...r,
    category,
    institution: r.institution || (r.institutionText ? '' : values.institution),
    staff_role: category === 'INTERNAL' ? r.staff_role || values.staffRole : '',
    agency: category === 'EXTERNAL' ? r.agency || values.agency : r.agency,
    zone_a: r.zone_a ?? values.zoneA,
    zone_b: r.zone_b ?? values.zoneB,
    zone_c: r.zone_c ?? values.zoneC,
  };
}

/** What would stop a row (checked again on the server). */
function problemOf(record: ReturnType<typeof effective>, agencies: string[], roles: string[]): string {
  const has = (list: string[], value: string) => list.some(item => item.toLowerCase() === value.toLowerCase());
  if (!record.full_name) return 'Full name is missing.';
  if (!record.category) return 'Category is missing: Internal or External.';
  if (!record.institution) return record.institutionText ? `Institution "${record.institutionText}" is not IISER, IIT or ICI.` : 'Institution is missing.';
  if (record.category === 'EXTERNAL' && !record.agency) return 'Agency is missing.';
  if (record.category === 'EXTERNAL' && !has(agencies, record.agency)) return `Agency "${record.agency}" is not in the agency list.`;
  if (record.category === 'INTERNAL' && !record.staff_role) return 'Staff role is missing.';
  if (record.category === 'INTERNAL' && !has(roles, record.staff_role)) return `Staff role "${record.staff_role}" is not in the staff role list.`;
  if (!/^[6-9]\d{9}$/.test(cleanMobileNumber(record.mobile_number))) return 'Mobile number is not a valid 10-digit number.';
  if (!record.govt_id_number) return 'ID number is missing.';
  if ((!record.govt_id_type || record.govt_id_type === 'Aadhaar') && !/^[2-9]\d{11}$/.test(cleanAadhaarNumber(record.govt_id_number))) return 'Aadhaar must have 12 digits and start with 2-9.';
  return '';
}

/** Campus & Agencies bulk import: file → values for every row → review → import in batches → summary. */
export function CampusImport() {
  const { user } = useAuth();
  const isSp = managesAccounts(user);
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<CampusPassRow[]>([]);
  const [facts, setFacts] = useState<CampusFileFacts | null>(null);
  const [values, setValues] = useState<FileValues>(NO_VALUES);
  const [office, setOffice] = useState<string>(user.officeId ?? 'district');
  const [agencies, setAgencies] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number; stage: string } | null>(null);
  const [outcomes, setOutcomes] = useState<Map<number, Outcome> | null>(null);
  const [adding, setAdding] = useState(false);

  const loadLists = useCallback(async () => {
    const response = await fetch('/api/departments', { cache: 'no-store' }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (response?.ok && data) { setAgencies(data.externalDepartments ?? []); setRoles(data.internalStaffRoles ?? []); }
  }, []);
  useEffect(() => { void loadLists(); }, [loadLists]);

  const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setOutcomes(null);
    setRows([]);
    try {
      const buffer = await file.arrayBuffer();
      setRows(parseCampusPasses(buffer));
      setFacts(campusFileFacts(buffer));
      setFileName(file.name);
      setValues(NO_VALUES);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the file.');
    }
  };

  const prepared = useMemo(() => rows.map(row => {
    const record = effective(row, values);
    return { row, record, problem: problemOf(record, agencies, roles) };
  }), [rows, values, agencies, roles]);
  const ready = prepared.filter(item => !item.problem);
  // Agencies / staff roles named in the file but not in the lists (the SP can add them in one go).
  const unknown = useMemo(() => {
    const has = (list: string[], value: string) => list.some(item => item.toLowerCase() === value.toLowerCase());
    const found = new Map<string, { type: 'EXTERNAL' | 'INTERNAL'; name: string }>();
    for (const { record } of prepared) {
      if (record.category === 'EXTERNAL' && record.agency && !has(agencies, record.agency)) found.set(`E|${record.agency.toLowerCase()}`, { type: 'EXTERNAL', name: record.agency });
      if (record.category === 'INTERNAL' && record.staff_role && !has(roles, record.staff_role)) found.set(`I|${record.staff_role.toLowerCase()}`, { type: 'INTERNAL', name: record.staff_role });
    }
    return [...found.values()];
  }, [prepared, agencies, roles]);

  const addUnknown = async () => {
    setAdding(true);
    setError('');
    try {
      for (const item of unknown) {
        const response = await fetch('/api/departments', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: item.name, type: item.type }),
        });
        if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || `Could not add ${item.name}.`);
      }
      await loadLists();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add to the lists.');
    } finally {
      setAdding(false);
    }
  };

  const run = async () => {
    if (!ready.length) return;
    setError('');
    const results = new Map<number, Outcome>();
    try {
      for (let start = 0; start < ready.length; start += BATCH) {
        const batch = ready.slice(start, start + BATCH);
        setProgress({ done: start, total: ready.length, stage: 'Preparing photos' });
        const records = await Promise.all(batch.map(async ({ row, record }) => {
          let photo: string | undefined = row.photoReference || undefined;
          const picture = row.embeddedPhoto;
          if (picture && 'bytes' in picture) {
            photo = await readPolicePersonnelPhoto(new Blob([picture.bytes as BlobPart], { type: picture.mime })).catch(() => undefined);
          }
          return { ...record, source_row: row.sourceRow, photo_url: photo };
        }));
        setProgress({ done: start, total: ready.length, stage: 'Saving' });
        const response = await fetch('/api/passes/campus-import', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ records, office_id: isSp && isOfficeId(office) ? office : undefined }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'The import stopped. Passes saved so far are kept; import the file again to continue (they will show as already present).');
        for (const item of data.results as ({ row: number } & Outcome)[]) results.set(item.row, item);
        setProgress({ done: Math.min(start + BATCH, ready.length), total: ready.length, stage: 'Saving' });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The import stopped.');
    } finally {
      for (const item of prepared) if (item.problem && !results.has(item.row.sourceRow)) results.set(item.row.sourceRow, { status: 'error', message: item.problem });
      setOutcomes(results);
      setProgress(null);
    }
  };

  const count = (status: Outcome['status']) => [...(outcomes?.values() ?? [])].filter(item => item.status === status).length;
  const problemRows = outcomes ? prepared.filter(item => outcomes.get(item.row.sourceRow)?.status !== 'created') : [];

  const downloadProblems = () => {
    const header = ['Row', 'Problem', 'Full Name', 'Father / Spouse Name', 'Category', 'Institution', 'Staff Role', 'Agency', 'Designation',
      'Dept / Hostel / Quarter', 'Mobile Number', 'ID Type', 'ID Number', 'Zone A', 'Zone B', 'Zone C'];
    const yes = (value: boolean) => (value ? 'Yes' : 'No');
    const data = problemRows.map(({ row, record }) => {
      const outcome = outcomes?.get(row.sourceRow);
      return [String(row.sourceRow), outcome?.message ?? '', record.full_name, record.father_or_spouse_name,
        record.category === 'EXTERNAL' ? 'External' : record.category === 'INTERNAL' ? 'Internal' : '', record.institution || record.institutionText,
        record.staff_role, record.agency, record.designation, record.dept_hostel_quarter, record.mobile_number, record.govt_id_type, record.govt_id_number,
        yes(record.zone_a), yes(record.zone_b), yes(record.zone_c)];
    });
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([header, ...data]), 'Not imported');
    XLSX.writeFile(book, `campus-import-problems-${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const label = 'block text-xs font-semibold text-slate-700';
  const needs = facts && rows.length ? {
    category: rows.some(row => !row.record.category),
    institution: rows.some(row => !row.record.institution && !row.record.institutionText),
    zones: !facts.has.zones,
  } : null;
  const showRole = needs && (values.category === 'INTERNAL' || rows.some(row => row.record.category === 'INTERNAL')) && rows.some(row => !row.record.staff_role);
  const showAgency = needs && (values.category === 'EXTERNAL' || rows.some(row => row.record.category === 'EXTERNAL')) && rows.some(row => !row.record.agency);

  return (
    <section aria-label="Import campus and agency passes" className="operations-panel operations-enter space-y-4 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-3xl">
          <h3 className="text-base font-semibold text-police-navy">Import campus &amp; agency passes</h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Excel (.xlsx, .xls) or CSV. Each row goes through the same checks as adding one pass. A person already in the system
            (same name, mobile and ID number) is skipped and listed; rows with problems are listed to fix and import again.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <PillButton type="button" size="sm" variant="outline" icon={<Download className="size-3.5" />}
            onClick={() => XLSX.writeFile(campusTemplateWorkbook(), 'Campus_Pass_Import_Template.xlsx')}>Download template</PillButton>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={event => void choose(event)} />
          <PillButton type="button" size="sm" icon={<Upload className="size-3.5" />} disabled={Boolean(progress)} onClick={() => fileRef.current?.click()}>Choose file</PillButton>
        </div>
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}

      {rows.length > 0 && needs && !outcomes && (<>
        <p className="flex items-center gap-2 text-xs text-slate-700">
          <FileSpreadsheet aria-hidden="true" className="size-4 text-police-crimson" />
          <span><b>{fileName}</b>: {rows.length} rows.</span>
        </p>

        <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
          <p className="text-sm font-semibold text-police-navy">Values for every row <span className="font-normal text-slate-600">(used where a row leaves them blank)</span></p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {isSp && <OfficePicker label="Issuing office" value={office} onChange={setOffice} />}
            {!isSp && (
              <div><span className={label}>Issuing office</span><p className="mt-2 text-sm font-medium text-slate-700">{OFFICES.find(item => item.id === user.officeId)?.name}</p></div>
            )}
            {needs.category && (
              <div><span aria-hidden="true" className={label}>Category</span>
                <CustomSelect className="mt-1.5" ariaLabel="Category for every row" value={values.category}
                  onChange={value => setValues({ ...values, category: value as CampusCategory | '' })}
                  options={[{ value: '', label: 'Choose' }, { value: 'INTERNAL', label: 'Internal (institution)' }, { value: 'EXTERNAL', label: 'External (agency)' }]} /></div>
            )}
            {needs.institution && (
              <div><span aria-hidden="true" className={label}>Institution</span>
                <CustomSelect className="mt-1.5" ariaLabel="Institution for every row" value={values.institution}
                  onChange={value => setValues({ ...values, institution: value })}
                  options={[{ value: '', label: 'Choose' }, ...CAMPUS_INSTITUTIONS.map(item => ({ value: item, label: item }))]} /></div>
            )}
            {showRole && (
              <div><span aria-hidden="true" className={label}>Staff role (Internal)</span>
                <CustomSelect className="mt-1.5" ariaLabel="Staff role for every row" value={values.staffRole} searchable
                  onChange={value => setValues({ ...values, staffRole: value })}
                  options={[{ value: '', label: 'Choose' }, ...roles.map(item => ({ value: item, label: item }))]} /></div>
            )}
            {showAgency && (
              <div><span aria-hidden="true" className={label}>Agency (External)</span>
                <CustomSelect className="mt-1.5" ariaLabel="Agency for every row" value={values.agency} searchable
                  onChange={value => setValues({ ...values, agency: value })}
                  options={[{ value: '', label: 'Choose' }, ...agencies.map(item => ({ value: item, label: item }))]} /></div>
            )}
          </div>
          {needs.zones && (
            <fieldset className="flex flex-wrap items-center gap-4 text-sm">
              <legend className={`${label} mb-1`}>Gate zones for every row</legend>
              {([['zoneA', 'Zone A (hostel)'], ['zoneB', 'Zone B (academic)'], ['zoneC', 'Zone C (utility)']] as const).map(([key, text]) => (
                <label key={key} className="inline-flex items-center gap-1.5">
                  <input type="checkbox" className="size-4 accent-police-crimson" checked={values[key]} onChange={e => setValues({ ...values, [key]: e.target.checked })} />{text}
                </label>
              ))}
            </fieldset>
          )}
        </div>

        {unknown.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm text-amber-950">
            <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">Not in the lists yet: {unknown.map(item => `${item.name} (${item.type === 'EXTERNAL' ? 'agency' : 'staff role'})`).join(', ')}.
              {isSp ? '' : ' Ask the District Head Office to add them; those rows are not imported until then.'}</span>
            {isSp && <PillButton type="button" size="sm" disabled={adding} icon={<ListPlus className="size-3.5" />} onClick={() => void addUnknown()}>
              {adding ? 'Adding…' : 'Add these to the lists'}</PillButton>}
          </div>
        )}

        <div className="max-h-[26rem] overflow-auto rounded-2xl border border-slate-200">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>{['Row', 'Name', 'Category', 'Institution', 'Role / Agency', 'Mobile', 'ID', 'Zones', 'Check'].map(head => <th key={head} scope="col" className="px-2.5 py-2 font-semibold">{head}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {prepared.slice(0, 300).map(({ row, record, problem }) => (
                <tr key={row.sourceRow} className={problem ? 'bg-rose-50/50' : undefined}>
                  <td className="px-2.5 py-1.5 text-slate-500">{row.sourceRow}</td>
                  <td className="px-2.5 py-1.5 font-semibold text-police-navy">{record.full_name || '—'}</td>
                  <td className="px-2.5 py-1.5">{record.category === 'EXTERNAL' ? 'External' : record.category === 'INTERNAL' ? 'Internal' : '—'}</td>
                  <td className="px-2.5 py-1.5">{record.institution || record.institutionText || '—'}</td>
                  <td className="px-2.5 py-1.5">{(record.category === 'EXTERNAL' ? record.agency : record.staff_role) || '—'}</td>
                  <td className="px-2.5 py-1.5 tabular-nums">{record.mobile_number || '—'}</td>
                  <td className="px-2.5 py-1.5">{record.govt_id_number ? `${record.govt_id_type || 'Aadhaar'} ·${record.govt_id_number.slice(-4)}` : '—'}</td>
                  <td className="px-2.5 py-1.5">{[record.zone_a && 'A', record.zone_b && 'B', record.zone_c && 'C'].filter(Boolean).join(', ') || 'None'}</td>
                  <td className="px-2.5 py-1.5">{problem ? <span className="text-rose-800">{problem}</span> : <span className="text-emerald-800">Ready</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 300 && <p className="p-2 text-center text-xs text-slate-500">Showing the first 300 of {rows.length} rows.</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <PillButton type="button" variant="crimson" disabled={!ready.length || Boolean(progress)} onClick={() => void run()}>
            Import {ready.length} pass{ready.length === 1 ? '' : 'es'}
          </PillButton>
          {prepared.length > ready.length && <span className="text-xs text-rose-800">{prepared.length - ready.length} rows have a problem and will be listed, not imported.</span>}
        </div>
      </>)}

      {progress && (
        <div role="status" className="space-y-1.5">
          <p className="text-xs text-slate-700">{progress.stage}… {progress.done} of {progress.total}</p>
          <span className="block h-2 overflow-hidden rounded-full bg-slate-200">
            <span className="block h-full rounded-full bg-teal-600 transition-[width]" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </span>
        </div>
      )}

      {outcomes && (
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-emerald-900">
            <CheckCircle2 aria-hidden="true" className="size-4" />
            {count('created')} passes added · {count('duplicate')} already present (skipped) · {count('error')} not imported
          </p>
          {count('created') > 0 && <p className="text-xs text-emerald-900">The new passes are in Passes and the Print Queue, ready to print.</p>}
          {problemRows.length > 0 && (<>
            <ul className="max-h-60 space-y-1 overflow-auto text-xs">
              {problemRows.map(({ row, record }) => {
                const outcome = outcomes.get(row.sourceRow);
                return (
                  <li key={row.sourceRow} className={`flex gap-1.5 ${outcome?.status === 'duplicate' ? 'text-slate-700' : 'text-rose-800'}`}>
                    <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                    <span>Row {row.sourceRow}{record.full_name ? ` (${record.full_name})` : ''}: {outcome?.status === 'duplicate' ? 'already present, skipped.' : outcome?.message}</span>
                  </li>
                );
              })}
            </ul>
            <PillButton type="button" size="sm" variant="outline" icon={<Download className="size-3.5" />} onClick={downloadProblems}>Download problem rows</PillButton>
          </>)}
          <PillButton type="button" size="sm" variant="ghost" onClick={() => { setOutcomes(null); setRows([]); setFacts(null); }}>Import another file</PillButton>
        </div>
      )}
    </section>
  );
}
