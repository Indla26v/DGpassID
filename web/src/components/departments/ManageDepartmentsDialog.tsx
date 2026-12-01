'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, X } from 'lucide-react';
import { useDialog } from '../common/useDialog';
import { PillButton } from '../common/PillButton';
import { departmentsChanged, useDepartments } from './useDepartments';

/** Add departments to the list (and remove added ones that no staff belong to). */
export function ManageDepartmentsDialog({ onClose, readOnly }: { onClose: () => void; readOnly: boolean }) {
  const dialogRef = useDialog(true, onClose);
  const { all, added } = useDepartments();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const isAdded = (item: string) => added.some(entry => entry.toLowerCase() === item.toLowerCase());

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/department-staff/departments', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not add the department.');
      setNotice(`${data.name} added.`);
      setName('');
      departmentsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the department.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/department-staff/departments?${new URLSearchParams({ name: item })}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not remove the department.');
      setNotice(`${item} removed.`);
      departmentsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove the department.');
    } finally {
      setBusy(false);
    }
  };

  const content = (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/60 p-3 backdrop-blur-xs" role="dialog" aria-modal="true" aria-labelledby="departments-title">
      <div ref={dialogRef} tabIndex={-1} className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-3xl bg-white shadow-2xl">
        <div className="flex items-center justify-between gap-3 bg-[#0B2545] px-5 py-3.5 text-white">
          <h3 id="departments-title" className="text-sm font-bold">Departments</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full bg-white/10 hover:bg-white/20"><X className="size-4" /></button>
        </div>
        {!readOnly && (
          <form onSubmit={add} className="flex gap-2 border-b border-slate-200 p-4">
            <label htmlFor="new-department" className="sr-only">New department</label>
            <input id="new-department" autoFocus value={name} onChange={e => setName(e.target.value)} maxLength={120}
              placeholder="New department, e.g. Fisheries" className="operations-input min-w-0 flex-1 px-3" />
            <PillButton type="submit" size="sm" disabled={busy || !name.trim()} icon={<Plus className="size-3.5" />}>Add</PillButton>
          </form>
        )}
        {(error || notice) && (
          <p role={error ? 'alert' : 'status'} className={`px-4 pt-3 text-sm ${error ? 'text-rose-800' : 'text-emerald-800'}`}>{error || notice}</p>
        )}
        <ul aria-label="Department list" className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto px-4 py-2 text-sm">
          {all.map(item => (
            <li key={item} className="flex items-center justify-between gap-2 py-1.5">
              <span className="text-slate-800">{item}{isAdded(item) && <span className="ml-2 rounded-full bg-sky-100 px-2 py-px text-[11px] font-semibold text-sky-900">Added</span>}</span>
              {isAdded(item) && !readOnly && (
                <button type="button" disabled={busy} onClick={() => void remove(item)} aria-label={`Remove ${item}`} title="Remove (only when no staff belong to it)"
                  className="grid size-7 place-items-center rounded-full text-slate-500 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-40"><Trash2 className="size-3.5" /></button>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : null;
}
