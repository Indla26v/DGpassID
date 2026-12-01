'use client';

import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, Upload } from 'lucide-react';
import { PillButton } from '../common/PillButton';
import { useDepartments } from './useDepartments';
import { parseDepartmentStaff, type DepartmentStaffRow, type StaffFileFacts } from '@/lib/department-staff-import';
import { readPolicePersonnelPhoto } from '@/lib/police-personnel-import';
import { DutyPointPicker } from './PostingPicker';
import { findDutyPoint } from '@/core/domain/police-zones';
import { pointLabel } from '@/core/domain/department-staff';

const BATCH = 100;
type Result = { created: number; updated: number; problems: { row: number; name: string; text: string; error: boolean }[] };
const hasPhoto = (row: DepartmentStaffRow) => Boolean(row.photoReference || (row.embeddedPhoto && 'bytes' in row.embeddedPhoto));

/**
 * Bulk import of department staff from .xlsx / .xls / .csv. Files without a Department column get one department for
 * every row; files without duty point columns may get one duty point for every row (or none, to allot them later).
 */
export function DepartmentStaffImport({ onImported }: { onImported: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const departmentList = useDepartments().all;
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<DepartmentStaffRow[]>([]);
  const [facts, setFacts] = useState<StaffFileFacts | null>(null);
  const [fileDepartment, setFileDepartment] = useState('');
  const [filePoint, setFilePoint] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number; stage: string } | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const choose = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    setResult(null);
    setRows([]);
    try {
      const buffer = await file.arrayBuffer();
      const { rows: parsed, facts: info } = parseDepartmentStaff(buffer, file.name);
      setRows(parsed);
      setFacts(info);
      setFileName(file.name);
      setFileDepartment(info.departmentSuggestion);
      setFilePoint('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the file.');
    }
  };

  const withoutDepartment = rows.filter(row => !row.record.department).length;
  const needsDepartment = withoutDepartment > 0 && !fileDepartment.trim();
  const postingColumns = facts?.hasPostingColumns ?? false;
  const warnings = rows.filter(row => row.dutyWarning).length;
  const photos = rows.filter(hasPhoto).length;
  const preview = useMemo(() => rows.slice(0, 200), [rows]);
  const selectedPoint = !postingColumns && filePoint ? findDutyPoint(filePoint) : undefined;
  const filePointLabel = selectedPoint ? pointLabel(selectedPoint) : filePoint;

  const run = async () => {
    if (!rows.length || needsDepartment) return;
    setError('');
    setResult(null);
    const problems: Result['problems'] = [];
    let created = 0;
    let updated = 0;
    try {
      for (let start = 0; start < rows.length; start += BATCH) {
        const batch = rows.slice(start, start + BATCH);
        setProgress({ done: start, total: rows.length, stage: 'Preparing photos' });
        const records = await Promise.all(batch.map(async row => {
          let photo: string | undefined = row.photoReference || undefined;
          const picture = row.embeddedPhoto;
          if (picture && 'bytes' in picture) {
            photo = await readPolicePersonnelPhoto(new Blob([picture.bytes as BlobPart], { type: picture.mime })).catch(() => photo);
          }
          const posting = row.posting ?? (!postingColumns && filePoint ? { police_point_code: filePoint } : {});
          return { ...row.record, department: row.record.department || fileDepartment, ...posting, photo_url: photo };
        }));
        setProgress({ done: start, total: rows.length, stage: 'Saving' });
        const response = await fetch('/api/department-staff', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ allowIncomplete: true, records }),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'The import stopped. Rows saved so far are kept; import the file again to continue.');
        created += data.created;
        updated += data.updated;
        const note = (list: string[] | undefined, isError: boolean) => (list ?? []).forEach(text => {
          const match = /^Row (\d+):\s*(.*)$/s.exec(text);
          const row = match ? batch[Number(match[1]) - 1] : undefined;
          problems.push({ row: row?.sourceRow ?? 0, name: row?.record.full_name ?? '', text: match?.[2] ?? text, error: isError });
        });
        note(data.errors, true);
        note(data.warnings, false);
        note(data.flags, false);
        setProgress({ done: Math.min(start + BATCH, rows.length), total: rows.length, stage: 'Saving' });
      }
      setResult({ created, updated, problems: problems.sort((a, b) => a.row - b.row) });
      setRows([]);
      onImported();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The import stopped.');
      if (created || updated) setResult({ created, updated, problems });
    } finally {
      setProgress(null);
    }
  };

  return (
    <section aria-label="Import department staff" className="operations-panel operations-enter space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-police-navy">Import department staff</h3>
          <p className="mt-0.5 text-xs text-slate-600">
            Upload Excel (.xlsx, .xls) or CSV with Name, Department, Aadhaar, Mobile, Designation, Duty point, Photo, District and Place of working.
            Columns can be in any order, and titles above the header are skipped. Only Name is required in the file.
            Photos can be links or embedded pictures. Duty point text is printed on the ID card.
            Existing staff are matched by Aadhaar or by name and mobile.
          </p>
        </div>
        <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={event => void choose(event)} />
        <PillButton type="button" icon={<Upload className="size-4" />} disabled={Boolean(progress)} onClick={() => fileRef.current?.click()}>Choose file</PillButton>
      </div>

      {error && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}

      {rows.length > 0 && facts && (<>
        <p className="flex items-center gap-2 text-xs text-slate-700">
          <FileSpreadsheet aria-hidden="true" className="size-4 text-police-crimson" />
          <span>
            <b>{fileName}</b>: {rows.length} staff{photos ? `, ${photos} with photos` : ''}{postingColumns ? ', with duty point columns' : ''}.
            {facts.headerRow > 1 ? ` Headers found on row ${facts.headerRow}.` : ''}
          </span>
        </p>

        {(!facts.hasDepartmentColumn || withoutDepartment > 0) && (
          <div className={`space-y-2 rounded-2xl border p-3.5 ${needsDepartment ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
            <label htmlFor="file-department" className="block text-sm font-semibold text-police-navy">
              Department for {facts.hasDepartmentColumn ? `the ${withoutDepartment} rows without one` : 'every row'} *
            </label>
            <input id="file-department" list="file-departments" value={fileDepartment} onChange={e => setFileDepartment(e.target.value)}
              placeholder="Choose or type" className="operations-input max-w-sm px-3" />
            <datalist id="file-departments">{departmentList.map(item => <option key={item} value={item} />)}</datalist>
            {facts.departmentSuggestion && fileDepartment === facts.departmentSuggestion && <p className="text-xs text-slate-600">Taken from the sheet or file name; change it if wrong.</p>}
          </div>
        )}

        {!postingColumns && (
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
            <div>
              <p className="text-sm font-semibold text-police-navy">Duty point for every row (optional)</p>
              <p className="text-xs text-slate-600">
                No duty point column was found. Use the workbook version with that column to import each person's duty point, or choose one point for everyone below.
              </p>
            </div>
            <div className="max-w-xl"><DutyPointPicker value={filePoint} onChange={setFilePoint} /></div>
          </div>
        )}

        <div className="max-h-[26rem] overflow-auto rounded-2xl border border-slate-200">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-slate-600">
              <tr>{['Row', 'Name', 'Department', 'Aadhaar', 'Mobile', 'Designation', 'Duty point', 'Photo', 'District', 'Place of working'].map(head => <th key={head} scope="col" className="px-2.5 py-2 font-semibold">{head}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {preview.map(row => (
                <tr key={row.sourceRow}>
                  <td className="px-2.5 py-1.5 text-slate-500">{row.sourceRow}</td>
                  <td className="px-2.5 py-1.5 font-semibold text-police-navy">{row.record.full_name || <span className="text-rose-700">Missing name</span>}</td>
                  <td className="px-2.5 py-1.5">{row.record.department || fileDepartment || <span className="text-amber-800">None</span>}</td>
                  <td className="px-2.5 py-1.5 whitespace-nowrap tabular-nums">{row.record.govt_id_number ? `•••• ${row.record.govt_id_number.replace(/\D/g, '').slice(-4)}` : '—'}</td>
                  <td className="px-2.5 py-1.5 tabular-nums">{row.record.mobile_number || '—'}</td>
                  <td className="px-2.5 py-1.5">{row.record.designation || '—'}</td>
                  <td className="px-2.5 py-1.5">
                    {row.dutyPointLabel || filePointLabel || '—'}
                    {row.dutyWarning && <span className="block text-amber-800">{row.dutyWarning}</span>}
                  </td>
                  <td className="px-2.5 py-1.5">{hasPhoto(row) ? 'Present' : '—'}</td>
                  <td className="px-2.5 py-1.5">{row.record.district || '—'}</td>
                  <td className="px-2.5 py-1.5">{row.record.office || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > preview.length && <p className="p-2 text-center text-xs text-slate-500">Showing the first {preview.length} of {rows.length} rows.</p>}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <PillButton type="button" variant="crimson" disabled={needsDepartment || Boolean(progress)} onClick={() => void run()}>
            Import {rows.length} staff
          </PillButton>
          {needsDepartment && <span className="text-xs text-amber-900">Choose the department first.</span>}
          {warnings > 0 && <span className="text-xs text-amber-900">Review duty details for {warnings} {warnings === 1 ? 'row' : 'rows'}.</span>}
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

      {result && (
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-sm">
          <p className="flex items-center gap-2 font-semibold text-emerald-900"><CheckCircle2 aria-hidden="true" className="size-4" />
            {result.created} added, {result.updated} updated{result.problems.some(item => item.error) ? `, ${result.problems.filter(item => item.error).length} not imported` : ''}.
          </p>
          {result.problems.length > 0 && (
            <ul className="max-h-60 space-y-1 overflow-auto text-xs">
              {result.problems.map((item, index) => (
                <li key={index} className={`flex gap-1.5 ${item.error ? 'text-rose-800' : 'text-amber-900'}`}>
                  <AlertTriangle aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                  <span>Row {item.row}{item.name ? ` (${item.name})` : ''}: {item.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
