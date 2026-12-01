'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { useDialog } from '../common/useDialog';
import { PillButton } from '../common/PillButton';
import { PrintablePoliceDutyCard } from '../badges/PrintablePoliceDutyCard';
import { PrintOutcome } from '../print/PrintOutcome';
import { openPrintDialog } from '@/lib/print-helper';
import { staffCardPass, staffDepartmentLine, type DepartmentStaff } from '@/core/domain/department-staff';

/**
 * Prints department staff Duty ID cards (one 80 × 120 mm card per page, as for the police), then asks whether they
 * printed and records it. Pass `ids`, or `filters` to print the first matching (up to 500).
 */
export function DepartmentCardPrint({ ids, filters, onClose, onPrinted }: {
  ids?: string[];
  filters?: Record<string, string>;
  onClose: () => void;
  onPrinted: (count: number) => void;
}) {
  const [staff, setStaff] = useState<DepartmentStaff[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState<'ready' | 'opening' | 'outcome' | 'saving'>('ready');
  const sheetRef = useRef<HTMLDivElement>(null);
  const dialogRef = useDialog(true, () => { if (phase === 'ready') onClose(); });

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/department-staff/cards', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify(ids?.length ? { ids } : { filters: filters ?? {}, limit: 500 }),
    })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not load the ID cards.');
        setStaff(data.staff);
        setTotal(data.total);
      })
      .catch(err => { if (err.name !== 'AbortError') setError(err.message); });
    return () => controller.abort();
  }, [ids, filters]);

  const cards = (staff ?? []).filter(item => item.status !== 'REVOKED');
  const missingPhoto = cards.filter(item => !item.photo_url).length;

  const print = async () => {
    const sheet = sheetRef.current;
    if (!sheet || !cards.length) return;
    setPhase('opening');
    setError('');
    try {
      // Wait for the QR codes and photos so every card prints complete.
      const deadline = Date.now() + 6000;
      while (sheet.querySelectorAll('img[alt="Verification QR code" i]').length < cards.length && Date.now() < deadline) {
        await new Promise(resolve => window.setTimeout(resolve, 50));
      }
      await Promise.allSettled([...sheet.querySelectorAll('img')].map(img => img.decode()));
      sheet.classList.add('print-only-container');
      try { await openPrintDialog(); } finally { sheet.classList.remove('print-only-container'); }
      setPhase('outcome');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open printing.');
      setPhase('ready');
    }
  };

  const confirm = async () => {
    setPhase('saving');
    try {
      const response = await fetch('/api/department-staff/printed', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: cards.map(item => item.id) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not record the printing.');
      onPrinted(data.printed);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the printing.');
      setPhase('outcome');
    }
  };

  return (
    <>
      {typeof document !== 'undefined' && cards.length > 0 && createPortal(
        <div ref={sheetRef} className="hidden">
          {cards.map(item => (
            <div key={item.id} className="bulk-print-page">
              <PrintablePoliceDutyCard pass={staffCardPass(item)} hideShadow
                staff={{ department: staffDepartmentLine(item), designation: item.designation ?? '' }} />
            </div>
          ))}
        </div>,
        document.body,
      )}
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Print department staff ID cards" tabIndex={-1}
        className="no-print fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-3 backdrop-blur-xs sm:p-4">
        <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
          <div className="flex shrink-0 items-center justify-between gap-3 bg-police-crimson px-4 py-3 text-white">
            <h3 className="flex items-center gap-2 text-sm font-bold"><Printer aria-hidden="true" className="size-4" /> Print department staff ID cards</h3>
            <button type="button" onClick={onClose} disabled={phase !== 'ready'} aria-label="Close"
              className="grid size-8 place-items-center rounded-full bg-white/10 hover:bg-white/20 disabled:opacity-40"><X className="size-4" /></button>
          </div>
          {phase === 'outcome' || phase === 'saving' ? (
            <div className="p-4">
              <PrintOutcome count={cards.length} saving={phase === 'saving'} error={error}
                onPrinted={() => void confirm()} onNotPrinted={() => { setError(''); setPhase('ready'); }} />
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-slate-50 p-3 text-sm">
                {!staff && !error && <p className="text-slate-600">Preparing the cards…</p>}
                {staff && (
                  <p role="status" className="text-slate-700">
                    {cards.length} card{cards.length === 1 ? '' : 's'} ready{total > cards.length && !ids?.length ? ` (first ${cards.length} of ${total} matching)` : ''}.
                    {missingPhoto ? ` ${missingPhoto} without a photo will print with the blank outline.` : ''}
                  </p>
                )}
                {error && <p role="alert" className="text-rose-800">{error}</p>}
                <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {cards.slice(0, 200).map(item => (
                    <li key={item.id} className="truncate rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs">
                      <span className="font-semibold text-police-navy">{item.full_name}</span>
                      <span className="text-slate-500"> · {staffDepartmentLine(item)}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="flex shrink-0 justify-end gap-2 border-t border-slate-200 p-3">
                <PillButton type="button" variant="outline" size="sm" onClick={onClose}>Cancel</PillButton>
                <PillButton type="button" variant="crimson" size="sm" disabled={!cards.length || phase !== 'ready'} onClick={() => void print()}
                  icon={<Printer className="size-3.5" />}>
                  {phase === 'opening' ? 'Opening…' : `Print ${cards.length || ''} card${cards.length === 1 ? '' : 's'}`}
                </PillButton>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}
