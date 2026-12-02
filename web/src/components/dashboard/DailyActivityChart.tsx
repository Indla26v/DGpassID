'use client';

import React, { useCallback, useMemo, useState } from 'react';

export type DayCount = { day: string; registered: number; printed: number };

const SERIES = [
  { key: 'registered', label: 'Registered', color: '#2a78d6' },
  { key: 'printed', label: 'Printed', color: '#eb6834' },
] as const;

const HEIGHT = 168;
const PAD = { top: 10, right: 8, bottom: 22, left: 34 };

function niceMax(value: number) {
  if (value <= 4) return 4;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

/**
 * Hourly rows ("YYYY-MM-DDTHH", India time) laid out over a date range: one slot per hour when `hourly`, else the
 * hours are added up per day. Empty slots are filled with zero so the axis is continuous; no slot after `now`.
 */
export function fillSlots(rows: DayCount[], from: string, to: string, hourly: boolean, now: string): DayCount[] {
  const sums = new Map<string, DayCount>();
  for (const row of rows) {
    const key = hourly ? row.day : row.day.slice(0, 10);
    const slot = sums.get(key) ?? { day: key, registered: 0, printed: 0 };
    slot.registered += row.registered;
    slot.printed += row.printed;
    sums.set(key, slot);
  }
  const out: DayCount[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    for (let h = 0; h < (hourly ? 24 : 1); h++) {
      const key = hourly ? `${day}T${String(h).padStart(2, '0')}` : day;
      if (key > now.slice(0, key.length)) break;
      out.push(sums.get(key) ?? { day: key, registered: 0, printed: 0 });
    }
  }
  return out;
}

const dayText = (day: string) => new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const hourText = (slot: string) => {
  const h = Number(slot.slice(11, 13));
  return `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
};
const slotText = (slot: string) => (slot.length > 10 ? `${dayText(slot)}, ${hourText(slot)}` : dayText(slot));

/** Registered vs printed per day or hour, as paired bars with a hover tooltip and a table for screen readers. */
export const DailyActivityChart: React.FC<{ title: string; days: DayCount[] | null; loading?: boolean }> = ({ title, days, loading }) => {
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(560);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(node);
  }, []);

  const trend = useMemo(() => days ?? [], [days]);
  const totals = useMemo(() => trend.reduce((sum, d) => ({ registered: sum.registered + d.registered, printed: sum.printed + d.printed }), { registered: 0, printed: 0 }), [trend]);
  const max = niceMax(Math.max(1, ...trend.flatMap(d => [d.registered, d.printed])));
  const hourly = (trend[0]?.day.length ?? 0) > 10;
  const manyDays = hourly && trend[0].day.slice(0, 10) !== trend[trend.length - 1].day.slice(0, 10);
  const tickText = (slot: string) => (!hourly ? dayText(slot) : manyDays && slot.endsWith('T00') ? dayText(slot) : hourText(slot));
  const plotW = width - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const count = trend.length;
  const band = count ? plotW / count : 0;
  const barW = Math.max(1.5, Math.min(14, (band - 2) / 2 - 1));
  const y = (v: number) => PAD.top + plotH - (v / max) * plotH;
  const labelEvery = Math.max(1, Math.ceil(count / Math.max(1, Math.floor(plotW / 56))));
  const active = hover !== null ? trend[hover] : null;

  return (
    <figure className="operations-panel space-y-2 px-3 py-3 sm:px-4">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-semibold text-[#0B2545]">{title}</span>
        <span className="flex items-center gap-3 text-xs text-slate-700">
          {SERIES.map(series => (
            <span key={series.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-sm" style={{ background: series.color }} />
              {series.label} <span className="font-semibold tabular-nums text-[#0B2545]">{totals[series.key].toLocaleString()}</span>
            </span>
          ))}
        </span>
      </figcaption>
      <div ref={measure} className="relative">
        {!days ? (
          <p className="grid h-[168px] place-items-center text-sm text-slate-600">{loading ? 'Loading…' : 'Not available.'}</p>
        ) : !count ? (
          <p className="grid h-[168px] place-items-center text-sm text-slate-600">No days in the chosen range.</p>
        ) : (
          <>
            <svg width={width} height={HEIGHT} role="img" onMouseLeave={() => setHover(null)}
              aria-label={`${title}: ${totals.registered} registered and ${totals.printed} printed over ${count} ${hourly ? 'hours' : 'days'}, India time`}>
              {[0, 0.5, 1].map(f => (
                <g key={f}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={y(max * f)} y2={y(max * f)} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={PAD.left - 6} y={y(max * f) + 3} textAnchor="end" fontSize={10} fill="#64748b">{Math.round(max * f).toLocaleString()}</text>
                </g>
              ))}
              {trend.map((d, i) => {
                const x0 = PAD.left + i * band + band / 2 - barW - 1;
                const labelX = PAD.left + i * band + band / 2;
                return (
                  <g key={d.day}>
                    {hover === i && <rect x={PAD.left + i * band} y={PAD.top} width={band} height={plotH} fill="#f1f5f9" />}
                    {SERIES.map((series, s) => {
                      const v = d[series.key];
                      if (!v) return null;
                      const top = y(v);
                      return <rect key={series.key} x={x0 + s * (barW + 2)} y={top} width={barW} height={PAD.top + plotH - top} rx={Math.min(2, barW / 2)} fill={series.color} />;
                    })}
                    {i % labelEvery === 0 && (
                      <text x={labelX} y={HEIGHT - 6} fontSize={10} fill="#64748b"
                        textAnchor={i === 0 ? 'start' : labelX > width - PAD.right - 24 ? 'end' : 'middle'}>{tickText(d.day)}</text>
                    )}
                    <rect x={PAD.left + i * band} y={PAD.top} width={band} height={plotH + PAD.bottom} fill="transparent"
                      onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
                  </g>
                );
              })}
              <line x1={PAD.left} x2={width - PAD.right} y1={PAD.top + plotH} y2={PAD.top + plotH} stroke="#94a3b8" strokeWidth={1} />
            </svg>
            {active && hover !== null && (
              <div role="status" className="pointer-events-none absolute top-1 z-10 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700 shadow-md"
                style={{ left: Math.min(width - 150, Math.max(0, PAD.left + hover * band + band / 2 - 60)) }}>
                <p className="font-semibold text-[#0B2545]">{slotText(active.day)}</p>
                {SERIES.map(series => (
                  <p key={series.key} className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="inline-block size-2 rounded-sm" style={{ background: series.color }} />
                    {series.label} <span className="ml-auto pl-3 font-semibold tabular-nums">{active[series.key].toLocaleString()}</span>
                  </p>
                ))}
              </div>
            )}
            <table className="sr-only">
              <caption>{title}, per {hourly ? 'hour' : 'day'}</caption>
              <thead><tr><th scope="col">{hourly ? 'Hour' : 'Day'}</th><th scope="col">Registered</th><th scope="col">Printed</th></tr></thead>
              <tbody>{trend.filter(d => d.registered || d.printed).map(d => <tr key={d.day}><th scope="row">{slotText(d.day)}</th><td>{d.registered}</td><td>{d.printed}</td></tr>)}</tbody>
            </table>
          </>
        )}
      </div>
    </figure>
  );
};
