'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Clock } from 'lucide-react';

/**
 * Android-style time picker: tap the field, pick the hour on a clock dial, then the minutes; AM / PM beside it.
 * The value is "HH:MM" in 24-hour time (the same as <input type="time">), or "" for no time.
 */
interface Props {
  value: string;
  onChange: (value: string) => void;
  ariaLabel: string;
  className?: string;
  placeholder?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

function parse(value: string) {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  const hours = Math.min(23, Number(match[1]));
  return { hour12: hours % 12 === 0 ? 12 : hours % 12, minute: Math.min(59, Number(match[2])), pm: hours >= 12 };
}

export function formatTime12(value: string): string {
  const time = parse(value);
  return time ? `${time.hour12}:${pad(time.minute)} ${time.pm ? 'PM' : 'AM'}` : '';
}

const DIAL = 232;
const CENTER = DIAL / 2;
const RADIUS = 88;

export function ClockTimePicker({ value, onChange, ariaLabel, className = '', placeholder = '--:--' }: Props) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);
  const [mode, setMode] = useState<'hour' | 'minute'>('hour');
  const [hour12, setHour12] = useState(9);
  const [minute, setMinute] = useState(0);
  const [pm, setPm] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);

  const openPicker = () => {
    const time = parse(value);
    setHour12(time?.hour12 ?? 9);
    setMinute(time?.minute ?? 0);
    setPm(time?.pm ?? false);
    setMode('hour');
    const rect = button.current?.getBoundingClientRect();
    if (rect) {
      const width = 296;
      const height = 440;
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
      const below = rect.bottom + 6;
      const top = below + height > window.innerHeight ? Math.max(8, rect.top - height - 6) : below;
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
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[data-autofocus]')?.focus());
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);

  const commit = () => {
    const hours = (hour12 % 12) + (pm ? 12 : 0);
    onChange(`${pad(hours)}:${pad(minute)}`);
    setOpen(false);
    button.current?.focus();
  };

  // Angle from 12 o'clock, clockwise, for a point on the dial.
  const pick = (clientX: number, clientY: number, final: boolean) => {
    const rect = panel.current?.querySelector('[data-dial]')?.getBoundingClientRect();
    if (!rect) return;
    const x = clientX - rect.left - CENTER;
    const y = clientY - rect.top - CENTER;
    const angle = (Math.atan2(x, -y) * 180 / Math.PI + 360) % 360;
    if (mode === 'hour') {
      const h = Math.round(angle / 30) % 12;
      setHour12(h === 0 ? 12 : h);
      if (final) setMode('minute');
    } else {
      setMinute(Math.round(angle / 6) % 60);
    }
  };

  const selectedAngle = mode === 'hour' ? (hour12 % 12) * 30 : minute * 6;
  const handX = CENTER + RADIUS * Math.sin(selectedAngle * Math.PI / 180);
  const handY = CENTER - RADIUS * Math.cos(selectedAngle * Math.PI / 180);
  const marks = mode === 'hour'
    ? Array.from({ length: 12 }, (_, i) => ({ label: String(i === 0 ? 12 : i), value: i === 0 ? 12 : i, angle: i * 30 }))
    : Array.from({ length: 12 }, (_, i) => ({ label: pad(i * 5), value: i * 5, angle: i * 30 }));
  const isSelected = (mark: { value: number }) => (mode === 'hour' ? mark.value === hour12 : mark.value === minute);

  const step = (delta: number) => {
    if (mode === 'hour') setHour12(h => ((h - 1 + delta + 12) % 12) + 1);
    else setMinute(m => (m + delta + 60) % 60);
  };

  return (
    <>
      <button ref={button} type="button" aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openPicker())}
        className={`flex w-full items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-left text-sm focus:border-police-navy focus:outline-none focus:ring-2 focus:ring-police-navy/20 ${value ? 'text-slate-900' : 'text-slate-400'} ${className}`}>
        <span className="tabular-nums">{value ? formatTime12(value) : placeholder}</span>
        <Clock aria-hidden="true" className="size-4 shrink-0 text-slate-500" />
      </button>
      {open && box && createPortal(
        <div ref={panel} role="dialog" aria-label={`${ariaLabel}: choose a time`} style={{ position: 'fixed', top: box.top, left: box.left, width: 296 }}
          className="z-[80] overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-slate-200"
          onKeyDown={event => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowRight') { event.preventDefault(); step(mode === 'hour' ? 1 : 1); }
            if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') { event.preventDefault(); step(-1); }
            if (event.key === 'Enter' && (event.target as HTMLElement).tagName !== 'BUTTON') { event.preventDefault(); commit(); }
          }}>
          {/* Header: big hour : minute, AM / PM */}
          <div className="flex items-center justify-center gap-3 bg-police-navy px-4 py-4 text-white">
            <div className="flex items-baseline gap-1 text-5xl font-light tabular-nums">
              <button type="button" onClick={() => setMode('hour')} aria-pressed={mode === 'hour'}
                className={`rounded-lg px-1.5 ${mode === 'hour' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'}`}>{pad(hour12)}</button>
              <span className="text-white/60">:</span>
              <button type="button" onClick={() => setMode('minute')} aria-pressed={mode === 'minute'}
                className={`rounded-lg px-1.5 ${mode === 'minute' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'}`}>{pad(minute)}</button>
            </div>
            <div className="flex flex-col overflow-hidden rounded-lg border border-white/30 text-sm font-semibold">
              <button type="button" onClick={() => setPm(false)} aria-pressed={!pm} className={`px-2.5 py-1 ${!pm ? 'bg-white text-police-navy' : 'text-white/70 hover:bg-white/10'}`}>AM</button>
              <button type="button" onClick={() => setPm(true)} aria-pressed={pm} className={`px-2.5 py-1 ${pm ? 'bg-white text-police-navy' : 'text-white/70 hover:bg-white/10'}`}>PM</button>
            </div>
          </div>

          {/* Clock dial */}
          <div className="flex justify-center px-4 pt-4">
            <div data-dial role="presentation" className="relative touch-none select-none rounded-full bg-slate-100" style={{ width: DIAL, height: DIAL }}
              onPointerDown={event => { dragging.current = true; (event.target as HTMLElement).setPointerCapture?.(event.pointerId); pick(event.clientX, event.clientY, false); }}
              onPointerMove={event => { if (dragging.current) pick(event.clientX, event.clientY, false); }}
              onPointerUp={event => { if (!dragging.current) return; dragging.current = false; pick(event.clientX, event.clientY, true); }}>
              <svg width={DIAL} height={DIAL} className="pointer-events-none absolute inset-0" aria-hidden="true">
                <line x1={CENTER} y1={CENTER} x2={handX} y2={handY} stroke="#8B1A1A" strokeWidth="2" />
                <circle cx={CENTER} cy={CENTER} r="4" fill="#8B1A1A" />
                <circle cx={handX} cy={handY} r="18" fill="#8B1A1A" />
              </svg>
              {marks.map(mark => {
                const x = CENTER + RADIUS * Math.sin(mark.angle * Math.PI / 180);
                const y = CENTER - RADIUS * Math.cos(mark.angle * Math.PI / 180);
                return (
                  <span key={mark.label} aria-hidden="true" style={{ left: x - 16, top: y - 16 }}
                    className={`pointer-events-none absolute grid size-8 place-items-center rounded-full text-sm tabular-nums ${isSelected(mark) ? 'font-bold text-white' : 'text-slate-700'}`}>
                    {mark.label}
                  </span>
                );
              })}
              {/* Minutes between the 5-minute marks show as the hand's own label. */}
              {mode === 'minute' && minute % 5 !== 0 && (
                <span aria-hidden="true" style={{ left: handX - 16, top: handY - 16 }}
                  className="pointer-events-none absolute grid size-8 place-items-center text-sm font-bold tabular-nums text-white">{pad(minute)}</span>
              )}
            </div>
          </div>
          <p className="px-4 pt-2 text-center text-xs text-slate-500" aria-live="polite">
            {mode === 'hour' ? 'Tap the hour' : 'Tap or drag to the minutes'} · arrow keys adjust
          </p>

          <div className="flex items-center justify-between gap-2 px-3 py-3">
            <button type="button" onClick={() => { onChange(''); setOpen(false); button.current?.focus(); }}
              className="rounded-full px-3 py-1.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Clear</button>
            <div className="flex gap-1">
              <button type="button" onClick={() => { setOpen(false); button.current?.focus(); }}
                className="rounded-full px-3 py-1.5 text-sm font-semibold text-police-navy hover:bg-slate-100">Cancel</button>
              <button type="button" data-autofocus onClick={commit}
                className="rounded-full bg-police-crimson px-4 py-1.5 text-sm font-semibold text-white hover:bg-police-crimsonLight">OK</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
