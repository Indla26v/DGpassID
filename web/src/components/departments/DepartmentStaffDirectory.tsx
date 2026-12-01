'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ListPlus, MapPin, Pencil, Plus, Printer, Search, Trash2 } from 'lucide-react';
import { CustomSelect } from '../common/CustomSelect';
import { PillButton } from '../common/PillButton';
import { CollectionPagination } from '../common/CollectionFeedback';
import { useDebouncedValue } from '../common/usePassCollection';
import { STAFF_STATUS_LABELS, type DepartmentStaff } from '@/core/domain/department-staff';
import { resolveDutyPosting } from '@/core/domain/police-zones';
import { DepartmentStaffForm } from './DepartmentStaffForm';
import { DepartmentCardPrint } from './DepartmentCardPrint';
import { DutyPointPicker } from './PostingPicker';
import { ManageDepartmentsDialog } from './ManageDepartmentsDialog';
import { useDepartments } from './useDepartments';
import { ActionsMenu } from '../common/ActionsMenu';

const PAGE_SIZE = 50;

/** Department staff list: filters, add / edit, post the ticked staff, print their ID cards, delete. */
export function DepartmentStaffDirectory({ readOnly, onChanged }: { readOnly: boolean; onChanged: () => void }) {
  const departmentList = useDepartments().all;
  const [managing, setManaging] = useState(false);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [posting, setPosting] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [rows, setRows] = useState<DepartmentStaff[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<DepartmentStaff | null | 'new'>(null);
  // Row whose full record (with its photo) is being loaded for Edit.
  const [openingId, setOpeningId] = useState<string | null>(null);
  /** Edit loads the full record first: the list leaves photos out, and saving must not clear one. */
  const openEdit = async (row: DepartmentStaff) => {
    setOpeningId(row.id);
    setError('');
    try {
      const response = await fetch(`/api/department-staff/${row.id}`, { cache: 'no-store' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not open this staff member.');
      setEditing(data as DepartmentStaff);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open this staff member.');
    } finally {
      setOpeningId(null);
    }
  };
  const [printing, setPrinting] = useState<{ ids?: string[]; filters?: Record<string, string> } | null>(null);
  // Duty point being allotted to the ticked staff (null = panel closed, '' = clear their point).
  const [allotPoint, setAllotPoint] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // One staff member whose own delete button was pressed (confirmed on their row).
  const [deleteOne, setDeleteOne] = useState<DepartmentStaff | null>(null);
  const debounced = useDebouncedValue(search);

  const filters = useMemo(() => Object.fromEntries(Object.entries({
    search: debounced, department, posting, status,
  }).filter(([, value]) => value)) as Record<string, string>, [debounced, department, posting, status]);
  useEffect(() => { setPage(0); setPicked(new Set()); }, [filters]);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ ...filters, limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
      const response = await fetch(`/api/department-staff?${params}`, { cache: 'no-store', signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load the staff.');
      setRows(data.staff);
      setTotal(data.total);
      setError('');
    } catch (err) {
      if ((err as Error).name !== 'AbortError') setError(err instanceof Error ? err.message : 'Could not load the staff.');
    } finally {
      setLoading(false);
    }
  }, [filters, page]);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load, reload]);

  const changed = (message: string) => { setNotice(message); setReload(value => value + 1); onChanged(); };
  const ids = [...picked];
  const allShown = rows.length > 0 && rows.every(row => picked.has(row.id));

  const post = async () => {
    if (allotPoint === null) return;
    setBusy(true);
    try {
      const response = await fetch('/api/department-staff/posting', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, point: allotPoint }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not save the posting.');
      setAllotPoint(null);
      setPicked(new Set());
      changed(allotPoint ? `${data.updated} staff allotted to the duty point.` : `Duty point cleared for ${data.updated} staff.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the posting.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (only?: DepartmentStaff) => {
    setBusy(true);
    try {
      const response = await fetch('/api/department-staff/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: only ? [only.id] : ids }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not delete.');
      setConfirmDelete(false);
      setDeleteOne(null);
      setPicked(current => { const next = new Set(current); (only ? [only.id] : ids).forEach(id => next.delete(id)); return next; });
      changed(only ? `${only.full_name} (${only.pass_number}) deleted.` : `${data.deleted} staff deleted.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete.');
    } finally {
      setBusy(false);
    }
  };

  const departmentOptions = departmentList;
  const selects = [
    { label: 'Department', value: department, onChange: setDepartment, options: departmentOptions.map(item => ({ value: item, label: item })), all: 'All departments', searchable: true },
    { label: 'Allotted', value: posting, onChange: setPosting, options: [{ value: 'POSTED', label: 'On a duty point' }, { value: 'NOT_POSTED', label: 'No duty point yet' }], all: 'Allotted or not' },
    { label: 'ID card', value: status, onChange: setStatus, options: Object.entries(STAFF_STATUS_LABELS).map(([value, text]) => ({ value, label: text })), all: 'Any card status' },
  ];

  return (
    <section aria-label="Department staff directory" className="operations-panel operations-enter overflow-hidden">
      <div className="space-y-3 border-b border-slate-200 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="relative block min-w-[12rem] flex-1">
            <span className="sr-only">Search staff or duty point</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
            <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name, mobile or duty point"
              className="operations-input pl-9 pr-3" />
          </label>
          {!readOnly && <PillButton type="button" size="sm" icon={<Plus className="size-3.5" />} onClick={() => setEditing('new')}>New staff</PillButton>}
          <PillButton type="button" size="sm" variant="outline" icon={<ListPlus className="size-3.5" />} onClick={() => setManaging(true)}>
            {readOnly ? 'Departments' : 'Add department'}
          </PillButton>
          <PillButton type="button" size="sm" variant="outline" icon={<Printer className="size-3.5" />} disabled={!total}
            onClick={() => setPrinting({ filters })}>Print matching</PillButton>
        </div>
        <div role="group" aria-label="Staff filters" className="grid min-w-0 gap-2 sm:grid-cols-3">
          {selects.map(item => (
            <div key={item.label} className="min-w-0 space-y-1">
              <span aria-hidden="true" className="block pl-2 text-xs font-semibold text-slate-600">{item.label}</span>
              <CustomSelect ariaLabel={item.label} value={item.value} onChange={item.onChange} searchable={item.searchable}
                options={[{ value: '', label: item.all }, ...item.options]} />
            </div>
          ))}
        </div>
        {picked.size > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-sky-50 px-3 py-2 text-sm">
            <span className="font-semibold text-sky-900">{picked.size} selected</span>
            {!readOnly && <PillButton type="button" size="sm" icon={<MapPin className="size-3.5" />} onClick={() => setAllotPoint('')}>Allot duty point</PillButton>}
            <PillButton type="button" size="sm" variant="crimson" icon={<Printer className="size-3.5" />} onClick={() => setPrinting({ ids })}>Print ID cards</PillButton>
            {!readOnly && <PillButton type="button" size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmDelete(true)}>Delete</PillButton>}
            <button type="button" className="ml-auto text-xs font-semibold text-sky-900 underline" onClick={() => setPicked(new Set())}>Clear selection</button>
          </div>
        )}
        {allotPoint !== null && (
          <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-sm font-semibold text-police-navy">Allot {picked.size} staff to duty point</p>
            <div className="max-w-xl"><DutyPointPicker value={allotPoint} onChange={setAllotPoint} noneLabel="No duty point (clear it)" /></div>
            <div className="flex gap-2">
              <PillButton type="button" size="sm" disabled={busy} onClick={() => void post()}>{busy ? 'Saving…' : allotPoint ? 'Allot' : 'Clear duty point'}</PillButton>
              <PillButton type="button" size="sm" variant="outline" onClick={() => setAllotPoint(null)}>Cancel</PillButton>
            </div>
          </div>
        )}
        {confirmDelete && (
          <div role="alertdialog" aria-label="Confirm delete" className="flex flex-wrap items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-900">
            <span>Permanently delete {picked.size} staff record{picked.size === 1 ? '' : 's'}? This cannot be undone.</span>
            <PillButton type="button" size="sm" variant="danger" disabled={busy} onClick={() => void remove()}>{busy ? 'Deleting…' : 'Delete'}</PillButton>
            <PillButton type="button" size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</PillButton>
          </div>
        )}
        {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
        {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
            <tr>
              <th scope="col" className="w-10 px-3 py-2">
                <input type="checkbox" aria-label="Select all shown" className="size-4 accent-police-crimson" checked={allShown} disabled={!rows.length}
                  onChange={e => { const on = e.target.checked; setPicked(current => { const next = new Set(current); rows.forEach(row => on ? next.add(row.id) : next.delete(row.id)); return next; }); }} />
              </th>
              <th scope="col" className="px-2 py-2">Staff</th>
              <th scope="col" className="px-2 py-2">Department</th>
              <th scope="col" className="px-2 py-2">Duty point</th>
              <th scope="col" className="px-2 py-2">ID card</th>
              <th scope="col" className="px-3 py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className={`divide-y divide-slate-100 ${loading ? 'opacity-60' : ''}`}>
            {rows.map(row => {
              const place = resolveDutyPosting(row.police_zone, row.police_sector_number, row.police_sector_name);
              return (
                <React.Fragment key={row.id}>
                <tr className={picked.has(row.id) ? 'bg-sky-50/60' : 'hover:bg-slate-50'}>
                  <td className="px-3 py-2 align-top">
                    <input type="checkbox" aria-label={`Select ${row.full_name}`} className="size-4 accent-police-crimson" checked={picked.has(row.id)}
                      onChange={e => { const on = e.target.checked; setPicked(current => { const next = new Set(current); if (on) next.add(row.id); else next.delete(row.id); return next; }); }} />
                  </td>
                  <th scope="row" className="px-2 py-2 align-top font-normal">
                    {/* No photo in the list (it is not loaded here); Edit and the ID card show it. */}
                    <span className="block font-semibold text-slate-900">{row.full_name}</span>
                    <span className="block text-xs text-slate-600">{[row.designation, row.mobile_number].filter(Boolean).join(' · ') || '—'}</span>
                  </th>
                  <td className="px-2 py-2 align-top text-xs text-slate-800">{row.department}</td>
                  <td className="px-2 py-2 align-top text-xs">
                    {row.police_point_name ? (<>
                      <span className="block font-medium text-slate-900">{row.police_point_name}</span>
                      <span className="block text-slate-500">{[place.zone ? `Zone ${place.zone.number}` : row.police_zone, row.police_sector_number, place.subSector?.match(/^\S+/)?.[0]].filter(Boolean).join(' · ')}</span>
                    </>) : row.police_zone ? (
                      <span className="text-slate-700">{[row.police_zone, row.police_sector_number].filter(Boolean).join(' · ')} <span className="text-amber-800">(no point)</span></span>
                    ) : <span className="text-amber-800">No duty point yet</span>}
                  </td>
                  <td className="px-2 py-2 align-top text-xs">
                    <span className="block font-mono text-[11px] text-police-navy">{row.pass_number}</span>
                    <span className={row.status === 'READY_TO_PRINT' ? 'text-slate-600' : 'font-semibold text-emerald-800'}>{STAFF_STATUS_LABELS[row.status]}</span>
                  </td>
                  <td className="px-3 py-2 text-right align-top">
                    {/* Print, Edit and Delete in one menu. */}
                    <ActionsMenu text="Actions" label={`Actions for ${row.full_name}`} disabled={openingId === row.id} items={[
                      { label: 'Print ID card', icon: <Printer aria-hidden="true" className="size-4 text-police-crimson" />, onSelect: () => setPrinting({ ids: [row.id] }) },
                      ...(readOnly ? [] : [
                        { label: 'Edit staff', icon: <Pencil aria-hidden="true" className="size-4 text-blue-600" />, onSelect: () => void openEdit(row) },
                        { label: 'Delete staff', icon: <Trash2 aria-hidden="true" className="size-4" />, danger: true, onSelect: () => setDeleteOne(row) },
                      ]),
                    ]} />
                  </td>
                </tr>
                {deleteOne?.id === row.id && (
                  <tr className="bg-rose-50">
                    <td colSpan={6} className="px-3 py-2">
                      <div role="alertdialog" aria-label={`Confirm deleting ${row.full_name}`} className="flex flex-wrap items-center justify-between gap-2 text-sm text-rose-900">
                        <span>Permanently delete <b>{row.full_name}</b> ({row.pass_number})? This cannot be undone.</span>
                        <span className="flex gap-2">
                          <PillButton type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDeleteOne(null)}>Cancel</PillButton>
                          <PillButton type="button" size="sm" variant="danger" disabled={busy} icon={<Trash2 className="size-3.5" />}
                            onClick={() => void remove(row)}>{busy ? 'Deleting…' : 'Delete'}</PillButton>
                        </span>
                      </div>
                    </td>
                  </tr>
                )}
                </React.Fragment>
              );
            })}
            {!rows.length && !loading && (
              <tr><td colSpan={6} className="p-6 text-center text-slate-600">
                {Object.keys(filters).length ? 'No staff match these filters.' : 'No department staff yet. Add them with New staff or import a file.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="p-3">
        <CollectionPagination total={total} page={page} pageSize={PAGE_SIZE} onPageChange={setPage} loading={loading} />
      </div>

      {managing && <ManageDepartmentsDialog readOnly={readOnly} onClose={() => setManaging(false)} />}
      {editing && <DepartmentStaffForm staff={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={changed} />}
      {printing && <DepartmentCardPrint ids={printing.ids} filters={printing.filters} readOnly={readOnly} onClose={() => setPrinting(null)} onEdited={changed}
        onPrinted={count => changed(`${count} ID card${count === 1 ? '' : 's'} recorded as printed.`)} />}
    </section>
  );
}
