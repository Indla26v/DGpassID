'use client';

import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { ChevronDown, Download, Trash2, TriangleAlert } from 'lucide-react';
import { CollectionFeedback } from '../common/CollectionFeedback';
import { PillButton } from '../common/PillButton';
import type { DepartmentImportHistoryEntry, DepartmentPendingRow } from '@/core/domain/department-import-history';

const HEADERS: [keyof DepartmentPendingRow['record'], string][] = [
  ['full_name', 'Name'], ['department', 'Department'], ['designation', 'Designation'], ['office', 'Place of working'],
  ['district', 'District'], ['mobile_number', 'Mobile'], ['govt_id_number', 'Aadhaar'], ['employee_id', 'Employee ID'],
  ['police_point_code', 'Duty point'],
];

/** Rows not imported, as an Excel file to correct and import again. */
function downloadPending(entry: DepartmentImportHistoryEntry) {
  const rows = (entry.pending ?? []).map(item => [String(item.row), item.issue, ...HEADERS.map(([field]) => item.record[field] ?? '')]);
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Sheet row', 'Problem', ...HEADERS.map(([, label]) => label)], ...rows]), 'Not imported');
  XLSX.writeFile(book, `not-imported-${entry.filename.replace(/\.(xlsx|xls|csv)$/i, '')}.xlsx`);
}

/** Other Departments import history: each import with its counts, rows to check and rows not imported. */
export function DepartmentImportHistory({ revision }: { revision: number }) {
  const [entries, setEntries] = useState<DepartmentImportHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [openId, setOpenId] = useState<number | null>(null);
  const [confirmId, setConfirmId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    fetch('/api/department-staff/import-history', { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Could not load import history.');
        const result = await response.json();
        setEntries(result.history);
      })
      .catch(err => { if (err.name !== 'AbortError') setError('Could not load import history.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision, retry]);

  const remove = async (entry: DepartmentImportHistoryEntry) => {
    setDeleting(true);
    setDeleteError('');
    try {
      const response = await fetch(`/api/department-staff/import-history?id=${entry.id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not delete this entry.');
      setConfirmId(null);
      setEntries(current => current.filter(item => item.id !== entry.id));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Could not delete this entry.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <section aria-label="Import history" className="overflow-x-auto rounded-2xl border border-slate-200">
      {loading || error ? (
        <CollectionFeedback loading={loading} error={error} onRetry={() => setRetry(value => value + 1)} />
      ) : entries.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-slate-600">No import history has been recorded yet.</p>
      ) : (
        <table className="w-full min-w-[720px] text-left text-xs">
          <caption className="sr-only">The 100 most recent department staff imports</caption>
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th scope="col" className="px-3 py-2.5">File</th>
              <th scope="col" className="px-3 py-2.5">Imported by</th>
              <th scope="col" className="px-3 py-2.5 text-right">Detected</th>
              <th scope="col" className="px-3 py-2.5 text-right">Added</th>
              <th scope="col" className="px-3 py-2.5 text-right">Updated</th>
              <th scope="col" className="px-3 py-2.5 text-right">To check / not imported</th>
              <th scope="col" className="w-10 px-2 py-2.5"><span className="sr-only">Delete</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {entries.map(entry => {
              const flagged = entry.flagged ?? [];
              const pending = entry.pending ?? [];
              const isOpen = openId === entry.id;
              return (
                <React.Fragment key={entry.id}>
                  <tr className={isOpen ? 'bg-amber-50/50' : undefined}>
                    <th scope="row" className="max-w-64 break-words px-3 py-2.5 font-semibold">
                      {entry.filename}
                      <time dateTime={entry.createdAt} className="block font-normal text-slate-500">{new Date(entry.createdAt).toLocaleString()}</time>
                    </th>
                    <td className="px-3 py-2.5">{entry.importedBy}</td>
                    {[entry.detected, entry.created, entry.updated].map((count, index) => (
                      <td key={index} className="px-3 py-2.5 text-right tabular-nums">{count.toLocaleString()}</td>
                    ))}
                    <td className="px-3 py-2.5 text-right">
                      {flagged.length + pending.length ? (
                        <button type="button" aria-expanded={isOpen} aria-controls={`dept-import-rows-${entry.id}`}
                          onClick={() => setOpenId(isOpen ? null : entry.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 font-semibold text-amber-900 hover:bg-amber-100">
                          <TriangleAlert aria-hidden="true" className="size-3.5" />
                          {flagged.length} / {entry.notImported} · Review
                          <ChevronDown aria-hidden="true" className={`size-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                        </button>
                      ) : <span className="tabular-nums text-slate-400">0 / 0</span>}
                    </td>
                    <td className="px-2 py-2.5 text-right">
                      <button type="button" disabled={deleting} aria-label={`Delete history entry for ${entry.filename}`} title="Delete this history entry"
                        onClick={() => { setDeleteError(''); setConfirmId(confirmId === entry.id ? null : entry.id); }}
                        className="grid size-8 place-items-center rounded-full text-slate-400 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40">
                        <Trash2 aria-hidden="true" className="size-4" />
                      </button>
                    </td>
                  </tr>
                  {confirmId === entry.id && (
                    <tr className="bg-rose-50">
                      <td colSpan={7} className="px-3 py-2.5">
                        <div role="alertdialog" aria-label={`Confirm deleting the history entry for ${entry.filename}`}
                          className="flex flex-wrap items-center justify-between gap-3 text-xs text-rose-900">
                          <p><span className="font-semibold">Delete the history entry for {entry.filename}?</span> It is removed from this list with its rows to
                            review. The {(entry.created + entry.updated).toLocaleString()} staff it imported are not changed.</p>
                          <div className="flex gap-2">
                            <PillButton type="button" size="sm" variant="ghost" disabled={deleting} onClick={() => setConfirmId(null)}>Cancel</PillButton>
                            <PillButton type="button" size="sm" variant="danger" disabled={deleting} icon={<Trash2 aria-hidden="true" className="size-3.5" />}
                              onClick={() => void remove(entry)}>{deleting ? 'Deleting…' : 'Yes, delete entry'}</PillButton>
                          </div>
                        </div>
                        {deleteError && <p role="alert" className="mt-1 text-xs font-semibold text-rose-800">{deleteError}</p>}
                      </td>
                    </tr>
                  )}
                  {isOpen && (
                    <tr id={`dept-import-rows-${entry.id}`}>
                      <td colSpan={7} className="space-y-3 bg-amber-50/40 px-3 pb-3 pt-2">
                        {pending.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs font-semibold text-rose-900">Not imported ({pending.length}): correct these rows in the file and import it again.</p>
                              <PillButton type="button" size="sm" variant="outline" icon={<Download className="size-3.5" />} onClick={() => downloadPending(entry)}>
                                Download rows to fix
                              </PillButton>
                            </div>
                            <RowsTable rows={pending} tone="rose" />
                          </div>
                        )}
                        {flagged.length > 0 && (
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-amber-900">Imported, to check ({flagged.length}): the value shown was missing or not found. Correct them with Edit in the Directory.</p>
                            <RowsTable rows={flagged} tone="amber" />
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function RowsTable({ rows, tone }: { rows: { row: number; name: string; issue: string }[]; tone: 'rose' | 'amber' }) {
  return (
    <div className={`max-h-72 overflow-auto rounded-xl border bg-white ${tone === 'rose' ? 'border-rose-200' : 'border-amber-200'}`}>
      <table className="w-full text-left text-xs">
        <thead className={`sticky top-0 ${tone === 'rose' ? 'bg-rose-50 text-rose-900' : 'bg-amber-50 text-amber-900'}`}>
          <tr>
            <th scope="col" className="px-3 py-2">Sheet row</th>
            <th scope="col" className="px-3 py-2">Name</th>
            <th scope="col" className="px-3 py-2">Problem</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((item, index) => (
            <tr key={`${item.row}-${index}`}>
              <td className="px-3 py-1.5 tabular-nums text-slate-500">{item.row}</td>
              <td className="px-3 py-1.5 font-semibold text-slate-900">{item.name || '—'}</td>
              <td className="px-3 py-1.5 text-rose-800">{item.issue}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
