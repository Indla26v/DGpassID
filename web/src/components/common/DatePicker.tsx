'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';

/**
 * Calendar date picker matching the clock time picker: tap the field, pick a day; the month and year can be jumped to.
 * The value is "YYYY-MM-DD" (the same as <input type="date">), or "" for no date. Shown as dd-mm-yyyy.
 */
interface Props {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  min?: string;
  max?: string;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  /** Hide the Clear button when a date is required. */
  required?: boolean;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

function parseIso(value: string | undefined): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) };
}

/** "2026-12-02" → "02-12-2026"; "" stays "". */
export function formatDateDmy(value: string): string {
  const date = parseIso(value);
  return date ? `${pad(date.d)}-${pad(date.m + 1)}-${date.y}` : '';
}

export function todayIso(): string {
  const now = new Date();
  return iso(now.getFullYear(), now.getMonth(), now.getDate());
}

const WIDTH = 304;
const HEIGHT = 400;

export function DatePicker({ value, onChange, ariaLabel, min, max, placeholder = 'dd-mm-yyyy', className = '', disabled, required }: Props) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);
  const [view, setView] = useState<'days' | 'years'>('days');
  const [month, setMonth] = useState(0);
  const [year, setYear] = useState(2026);
  const [focusDay, setFocusDay] = useState(1);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const outside = (day: string) => Boolean((min && day < min) || (max && day > max));

  const openPicker = () => {
    const start = parseIso(value) || parseIso(min && todayIso() < min ? min : max && todayIso() > max ? max : todayIso())!;
    setYear(start.y);
    setMonth(start.m);
    setFocusDay(start.d);
    setView('days');
    const rect = button.current?.getBoundingClientRect();
    if (rect) {
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - WIDTH - 8);
      const below = rect.bottom + 6;
      const top = below + HEIGHT > window.innerHeight ? Math.max(8, rect.top - HEIGHT - 6) : below;
      setBox({ top, left });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); button.current?.focus(); } };
    const reflow = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    window.addEventListener('resize', reflow);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
      window.removeEventListener('resize', reflow);
    };
  }, [open]);

  // Keep keyboard focus on the focused day as it moves.
  useEffect(() => {
    if (!open || view !== 'days') return;
    requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>(`[data-day="${focusDay}"]`)?.focus());
  }, [open, view, focusDay, month, year]);

  const choose = (day: string) => {
    if (outside(day)) return;
    onChange(day);
    setOpen(false);
    button.current?.focus();
  };

  const shiftMonth = (delta: number) => {
    const next = new Date(year, month + delta, 1);
    setYear(next.getFullYear());
    setMonth(next.getMonth());
    setFocusDay(d => Math.min(d, new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate()));
  };

  const moveFocus = (delta: number) => {
    const next = new Date(year, month, focusDay + delta);
    setYear(next.getFullYear());
    setMonth(next.getMonth());
    setFocusDay(next.getDate());
  };

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const lead = (new Date(year, month, 1).getDay() + 6) % 7; // Monday first
  const today = todayIso();
  const minYear = parseIso(min)?.y ?? 1940;
  const maxYear = parseIso(max)?.y ?? new Date().getFullYear() + 10;
  const years = Array.from({ length: Math.max(1, maxYear - minYear + 1) }, (_, i) => maxYear - i);

  useEffect(() => {
    if (open && view === 'years') {
      requestAnimationFrame(() => panel.current?.querySelector<HTMLElement>(`[data-year="${year}"]`)?.scrollIntoView({ block: 'center' }));
    }
  }, [open, view, year]);

  return (
    <>
      <button ref={button} type="button" aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
        onClick={() => (open ? setOpen(false) : openPicker())}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-sm focus:border-police-navy focus:outline-none focus:ring-2 focus:ring-police-navy/20 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400 ${value ? 'text-slate-900' : 'text-slate-400'} ${className}`}>
        <span className="tabular-nums">{value ? formatDateDmy(value) : placeholder}</span>
        <CalendarDays aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
      </button>
      {open && box && createPortal(
        <div ref={panel} role="dialog" aria-label={`${ariaLabel}: choose a date`} style={{ position: 'fixed', top: box.top, left: box.left, width: WIDTH }}
          className="z-[80] overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-slate-200">
          <div className="bg-police-navy px-4 py-3 text-white">
            <p className="text-xs font-semibold uppercase tracking-wide text-white/60">{ariaLabel}</p>
            <p className="text-2xl font-light tabular-nums">{value ? formatDateDmy(value) : 'No date'}</p>
          </div>

          <div className="flex items-center justify-between px-3 pt-3">
            <button type="button" onClick={() => setView(view === 'days' ? 'years' : 'days')} aria-expanded={view === 'years'}
              className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-100">
              {MONTHS[month]} {year} <span aria-hidden="true" className="text-slate-400">▾</span>
            </button>
            {view === 'days' && (
              <div className="flex gap-1">
                <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)} className="grid size-8 place-items-center rounded-full text-slate-600 hover:bg-slate-100"><ChevronLeft className="size-4" /></button>
                <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)} className="grid size-8 place-items-center rounded-full text-slate-600 hover:bg-slate-100"><ChevronRight className="size-4" /></button>
              </div>
            )}
          </div>

          {view === 'days' ? (
            <div className="px-3 pb-1 pt-2" onKeyDown={event => {
              const moves: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
              if (event.key in moves) { event.preventDefault(); moveFocus(moves[event.key]); }
              if (event.key === 'PageUp') { event.preventDefault(); shiftMonth(-1); }
              if (event.key === 'PageDown') { event.preventDefault(); shiftMonth(1); }
            }}>
              <div className="grid grid-cols-7 text-center text-[11px] font-semibold text-slate-400">
                {DAYS.map(day => <span key={day} className="py-1">{day}</span>)}
              </div>
              <div className="grid grid-cols-7 gap-y-0.5" role="grid">
                {Array.from({ length: lead }, (_, i) => <span key={`lead-${i}`} />)}
                {Array.from({ length: daysInMonth }, (_, i) => {
                  const d = i + 1;
                  const day = iso(year, month, d);
                  const selected = day === value;
                  const off = outside(day);
                  return (
                    <button key={day} type="button" data-day={d} tabIndex={d === focusDay ? 0 : -1} disabled={off}
                      aria-label={formatDateDmy(day)} aria-pressed={selected} onClick={() => choose(day)}
                      className={`mx-auto grid size-9 place-items-center rounded-full text-sm tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-police-navy/40 ${
                        selected ? 'bg-police-crimson font-bold text-white'
                          : off ? 'cursor-not-allowed text-slate-300'
                            : day === today ? 'font-bold text-police-crimson ring-1 ring-police-crimson/40 hover:bg-slate-100'
                              : 'text-slate-700 hover:bg-slate-100'}`}>
                      {d}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="px-3 pb-1 pt-2">
              <div className="mb-2 grid grid-cols-4 gap-1">
                {MONTHS.map((name, m) => (
                  <button key={name} type="button" onClick={() => { setMonth(m); setView('days'); }}
                    className={`rounded-full px-2 py-1.5 text-xs font-semibold ${m === month ? 'bg-police-navy text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
                    {name.slice(0, 3)}
                  </button>
                ))}
              </div>
              <div className="grid max-h-36 grid-cols-4 gap-1 overflow-y-auto border-t border-slate-100 pt-2">
                {years.map(y => (
                  <button key={y} type="button" data-year={y} onClick={() => setYear(y)}
                    className={`rounded-full px-2 py-1.5 text-xs font-semibold tabular-nums ${y === year ? 'bg-police-crimson text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
                    {y}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 px-3 py-3">
            {!required ? (
              <button type="button" onClick={() => { onChange(''); setOpen(false); button.current?.focus(); }}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Clear</button>
            ) : <span />}
            <div className="flex gap-1">
              <button type="button" onClick={() => { setOpen(false); button.current?.focus(); }}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-police-navy hover:bg-slate-100">Cancel</button>
              <button type="button" disabled={outside(today)} onClick={() => choose(today)}
                className="rounded-full bg-police-crimson px-4 py-1.5 text-sm font-semibold text-white hover:bg-police-crimsonLight disabled:opacity-40">Today</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
