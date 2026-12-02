'use client';

import React, { useId, useMemo, useState } from 'react';
import { Activity } from 'lucide-react';

export type DayCount = { day: string; registered: number; printed: number };

// Same look as the analytics app's creation trendline: navy area + line, crimson for the second series and the guide.
const SERIES = [
  { key: 'registered', label: 'Registered', color: '#0b2545', fill: 0.22 },
  { key: 'printed', label: 'Printed', color: '#8b1a1a', fill: 0.14 },
] as const;

const WIDTH = 800;
const HEIGHT = 210;
const LEFT = 36;
const BOTTOM = 175;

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

/** Smooth path through the points that never overshoots them (monotone cubic, Fritsch–Carlson). */
function smoothPath(points: [number, number][]): string {
  const n = points.length;
  if (n < 3) return points.map(([px, py], i) => `${i ? 'L' : 'M'} ${px} ${py}`).join(' ');
  const dx = points.slice(1).map(([px], i) => px - points[i][0]);
  const slope = points.slice(1).map(([, py], i) => (py - points[i][1]) / dx[i]);
  const tangent = points.map((_, i) => {
    if (i === 0) return slope[0];
    if (i === n - 1) return slope[n - 2];
    if (slope[i - 1] * slope[i] <= 0) return 0;
    return (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]);
  });
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h = dx[i] / 3;
    d += ` C ${x0 + h} ${y0 + tangent[i] * h} ${x1 - h} ${y1 - tangent[i + 1] * h} ${x1} ${y1}`;
  }
  return d;
}

/** Registered vs printed per day or hour: smooth area trendlines with points, a hover guide and a readout pill (as in analytics). */
export const DailyActivityChart: React.FC<{ title: string; days: DayCount[] | null; loading?: boolean }> = ({ title, days, loading }) => {
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = useId().replace(/:/g, '');
  const trend = useMemo(() => days ?? [], [days]);
  const totals = useMemo(() => trend.reduce((sum, d) => ({ registered: sum.registered + d.registered, printed: sum.printed + d.printed }), { registered: 0, printed: 0 }), [trend]);
  const max = Math.max(4, ...trend.flatMap(d => [d.registered, d.printed]));
  const x = (i: number) => LEFT + (trend.length > 1 ? i / (trend.length - 1) : 0.5) * (WIDTH - LEFT - 16);
  const y = (n: number) => BOTTOM - (n / max) * 140;
  const line = (key: 'registered' | 'printed') => smoothPath(trend.map((d, i) => [x(i), y(d[key])] as [number, number]));
  const hourly = (trend[0]?.day.length ?? 0) > 10;
  const manyDays = hourly && trend[0].day.slice(0, 10) !== trend[trend.length - 1].day.slice(0, 10);
  const tickText = (slot: string) => (!hourly ? dayText(slot) : manyDays ? `${dayText(slot)} ${hourText(slot)}` : hourText(slot));
  const ticks = [...new Set([0, Math.floor((trend.length - 1) / 4), Math.floor((trend.length - 1) / 2), Math.floor(((trend.length - 1) * 3) / 4), trend.length - 1])].filter(i => i >= 0);
  const active = hover !== null ? trend[hover] : null;
  const band = (WIDTH - LEFT) / Math.max(1, trend.length);

  return (
    <figure className="operations-panel overflow-hidden">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-4 pt-3">
        <span className="text-sm font-semibold text-[#0B2545]">{title}</span>
        <span className="flex items-center gap-3 text-xs text-slate-700">
          {SERIES.map(series => (
            <span key={series.key} className="inline-flex items-center gap-1.5">
              <span aria-hidden="true" className="inline-block size-2.5 rounded-full" style={{ background: series.color }} />
              {series.label} <span className="font-semibold tabular-nums text-[#0B2545]">{totals[series.key].toLocaleString()}</span>
            </span>
          ))}
        </span>
      </figcaption>
      {!days ? (
        <p className="grid h-[220px] place-items-center text-sm text-slate-600">{loading ? 'Loading…' : 'Not available.'}</p>
      ) : !trend.length ? (
        <p className="grid h-[220px] place-items-center text-sm text-slate-600">No days in the chosen range.</p>
      ) : (
        <div className="px-4 pb-2 pt-3 sm:px-5">
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" className="block h-auto w-full overflow-visible"
            aria-label={`${title}: ${totals.registered} registered and ${totals.printed} printed over ${trend.length} ${hourly ? 'hours' : 'days'}, India time`}
            onMouseLeave={() => setHover(null)}>
            <defs>
              {SERIES.map(series => (
                <linearGradient key={series.key} id={`${gradientId}-${series.key}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={series.color} stopOpacity={series.fill} />
                  <stop offset="100%" stopColor={series.color} stopOpacity="0.01" />
                </linearGradient>
              ))}
            </defs>

            {[0, 1, 2, 3, 4].map(i => (
              <g key={i}>
                <line x1={LEFT} x2={WIDTH - 10} y1={y((max * i) / 4)} y2={y((max * i) / 4)} stroke="#e2e8f0" strokeDasharray="4 4" strokeWidth="1" />
                <text x="4" y={y((max * i) / 4) + 4} fontSize={10} fontWeight={500} fill="#64748b">{Math.round((max * i) / 4).toLocaleString()}</text>
              </g>
            ))}

            {SERIES.map(series => (
              <g key={series.key}>
                <path d={`${line(series.key)} L ${x(trend.length - 1)} ${BOTTOM} L ${x(0)} ${BOTTOM} Z`} fill={`url(#${gradientId}-${series.key})`} />
                <path d={line(series.key)} fill="none" stroke={series.color} strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
              </g>
            ))}

            {trend.map((d, i) => (
              <g key={d.day}>
                {hover === i && <line x1={x(i)} x2={x(i)} y1={20} y2={BOTTOM} stroke="#8b1a1a" strokeWidth="1.5" strokeDasharray="4 4" />}
                {SERIES.map(series => (
                  <circle key={series.key} cx={x(i)} cy={y(d[series.key])} r={hover === i ? 6 : d[series.key] ? 3.5 : 0}
                    fill={series.color} stroke="#ffffff" strokeWidth={hover === i ? 3 : 2} />
                ))}
                <rect x={x(i) - band / 2} y="10" width={band} height="170" fill="transparent"
                  onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
              </g>
            ))}

            {ticks.map(i => (
              <text key={i} x={x(i)} y="198" fontSize={10} fontWeight={500} fill="#64748b"
                textAnchor={trend.length > 1 && i === 0 ? 'start' : trend.length > 1 && i === trend.length - 1 ? 'end' : 'middle'}>
                {tickText(trend[i].day)}
              </text>
            ))}
          </svg>

          <p role="status" className="mx-auto mb-2 mt-2 flex w-fit items-center justify-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-[11.5px] font-semibold text-[#0B2545]">
            <Activity aria-hidden="true" className="size-3.5" />
            {active
              ? `${slotText(active.day)} · ${active.registered.toLocaleString()} registered · ${active.printed.toLocaleString()} printed`
              : 'Hover along the trendline to inspect daily volume'}
          </p>

          <table className="sr-only">
            <caption>{title}, per {hourly ? 'hour' : 'day'}</caption>
            <thead><tr><th scope="col">Day</th><th scope="col">Registered</th><th scope="col">Printed</th></tr></thead>
            <tbody>{trend.filter(d => d.registered || d.printed).map(d => <tr key={d.day}><th scope="row">{slotText(d.day)}</th><td>{d.registered}</td><td>{d.printed}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </figure>
  );
};
