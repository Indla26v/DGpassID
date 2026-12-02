'use client';

import { OperationsHeader } from '../common/OperationsHeader';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { fillSlots, type DayCount } from './daily-activity';
import { PillButton } from '../common/PillButton';
import { policeZones } from '@/core/domain/police-zones';
import {
  ShieldCheck,
  Building2,
  Printer,
  CheckCircle2,
  RefreshCw,
  Layers,
} from 'lucide-react';
import type { ActivePortal } from '../common/Navbar';

interface PoliceStats {
  total: number;
  pendingDuty: number;
  dutyAssigned: number;
  printed: number;
  collected: number;
  byZone: { zone: string; count: number }[];
}

interface CampusStats {
  total: number;
  draft: number;
  pendingApproval: number;
  approved: number;
  readyToPrint: number;
  printed: number;
  issued: number;
  revoked: number;
  byInstitution: {
    IISER: number;
    IIT: number;
    ICI: number;
    ICU: number;
    Other: number;
  };
  byCategory: {
    Student: number;
    'Faculty/Staff': number;
    Worker: number;
    Other: number;
  };
  offices?: Array<{
    id: string;
    name: string;
    total: number;
    pending: number;
    ready: number;
    printed: number;
    issued: number;
    revoked: number;
  }>;
}

interface DashboardPortalProps {
  onNavigatePortal: (portal: ActivePortal) => void;
}

export const DashboardPortal: React.FC<DashboardPortalProps> = ({ onNavigatePortal }) => {
  const [policeStats, setPoliceStats] = useState<PoliceStats | null>(null);
  const [campusStats, setCampusStats] = useState<CampusStats | null>(null);
  const [departments, setDepartments] = useState<{ department: string; count: number }[] | null>(null);
  // Other Departments staff (SP only; null for other logins).
  const [deptStaff, setDeptStaff] = useState<{ total: number; printed: number } | null>(null);
  const [daily, setDaily] = useState<{ police: DayCount[]; campus: DayCount[]; departments: DayCount[] | null } | null>(null);
  const [range, setRange] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const fetchAllStats = useCallback(async () => {
    setLoading(true);
    try {
      const [pRes, cRes, dRes] = await Promise.all([
        fetch('/api/police-force/stats', { cache: 'no-store' }),
        fetch('/api/stats', { cache: 'no-store' }),
        fetch('/api/passes/departments-summary', { cache: 'no-store' }).catch(() => null),
        fetch('/api/department-staff?summary=1&limit=1', { cache: 'no-store' })
          .then(async res => setDeptStaff(res.ok ? (await res.json()).summary ?? null : null)).catch(() => setDeptStaff(null)),
        fetch('/api/stats/daily', { cache: 'no-store' })
          .then(async res => setDaily(res.ok ? await res.json() : null)).catch(() => setDaily(null)),
      ]);

      if (pRes.ok) {
        const pData = await pRes.json();
        setPoliceStats(pData);
      }

      if (cRes.ok) {
        const cData = await cRes.json();
        setCampusStats(cData);
      }
      setDepartments(dRes?.ok ? (await dRes.json()).departments : null);

      setLastUpdated(new Date().toLocaleTimeString('en-IN', { hour12: true }));
    } catch (err) {
      console.error('Error fetching dashboard statistics:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchAllStats();
  }, [fetchAllStats]);

  // Daily registered vs printed over the chosen dates (default: first activity to today, India time).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const firstDay = useMemo(() => {
    if (!daily) return today;
    return [...daily.police, ...daily.campus, ...(daily.departments ?? [])].reduce((min, row) => (row.day.slice(0, 10) < min ? row.day.slice(0, 10) : min), today);
  }, [daily, today]);
  const rangeFrom = range.from || firstDay;
  const rangeTo = range.to || today;
  const dailyCharts = useMemo(() => {
    if (!daily) return null;
    const [from, to] = rangeFrom <= rangeTo ? [rangeFrom, rangeTo] : [rangeTo, rangeFrom];
    // One bar pair per whole day (India time), whatever the range.
    const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const police = fillSlots(daily.police, from, to, false, now);
    const campus = fillSlots(daily.campus, from, to, false, now);
    const departments = daily.departments ? fillSlots(daily.departments, from, to, false, now) : null;
    const combined = police.map((row, i) => ({
      day: row.day,
      registered: row.registered + campus[i].registered + (departments?.[i].registered ?? 0),
      printed: row.printed + campus[i].printed + (departments?.[i].printed ?? 0),
    }));
    return { police, campus, departments, combined };
  }, [daily, rangeFrom, rangeTo]);
  const daysBack = (n: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (n - 1));
    return d.toISOString().slice(0, 10);
  };
  const presets = [
    { label: 'Today', from: today },
    { label: '7 days', from: daysBack(7) },
    { label: '30 days', from: daysBack(30) },
    { label: 'All', from: '' },
  ];

  // Overall calculations
  const totalPolice = policeStats?.total || 0;
  const totalCampus = campusStats?.total || 0;
  const campusOffices = campusStats?.offices?.filter(office => office.id !== 'unassigned') ?? [];
  const totalDepartments = deptStaff?.total || 0;
  // Campus cards printed at least once (a card sent back for a reprint still counts), as the offices table and daily table do.
  const campusPrinted = campusStats?.offices?.reduce((sum, office) => sum + office.printed, 0) ?? campusStats?.printed ?? 0;
  const grandTotal = totalPolice + totalDepartments + totalCampus;

  const totalReadyToPrint = (policeStats?.dutyAssigned || 0) + (campusStats?.readyToPrint || 0);
  const totalPrinted = (policeStats?.printed || 0) + (deptStaff?.printed || 0) + campusPrinted;
  const totalDistributed = (policeStats?.collected || 0) + (campusStats?.issued || 0);

  const metrics = [
    { label: 'Passes registered', value: grandTotal, detail: `${totalPolice.toLocaleString()} police${deptStaff ? ` · ${totalDepartments.toLocaleString()} other departments` : ''} · ${totalCampus.toLocaleString()} campus`, icon: Layers, tone: 'bg-slate-100 text-[#0B2545]' },
    { label: 'Ready to print', value: totalReadyToPrint, icon: CheckCircle2, tone: 'bg-amber-50 text-amber-800' },
    { label: 'Badges printed', value: totalPrinted, icon: Printer, tone: 'bg-blue-50 text-blue-800' },
    { label: 'Passes issued', value: totalDistributed, icon: ShieldCheck, tone: 'bg-emerald-50 text-emerald-800' },
  ];
  const policeMetrics = [
    { label: 'Total Personnel', value: totalPolice },
    { label: 'Duty assigned', value: policeStats?.dutyAssigned ?? 0 },
    { label: 'Duty pending', value: policeStats?.pendingDuty ?? 0 },
  ];
  const campusMetrics = [
    { label: 'Campus passes', value: totalCampus },
    { label: 'Ready to print', value: campusStats?.readyToPrint ?? 0 },
    { label: 'Badges printed', value: campusPrinted },
  ];
  const institutions = [
    { label: 'IISER Tirupati', value: campusStats?.byInstitution?.IISER ?? 0 },
    { label: 'IIT Tirupati', value: campusStats?.byInstitution?.IIT ?? 0 },
    { label: 'Indian Culinary Institute', value: (campusStats?.byInstitution?.ICI ?? 0) + (campusStats?.byInstitution?.ICU ?? 0) },
    { label: 'External agencies', value: campusStats?.byInstitution?.Other ?? 0 },
  ];
  const zoneCounts = new Map(policeStats?.byZone.map(({ zone, count }) => [zone.toLowerCase(), count]));
  const unassigned = zoneCounts.get('unassigned') ?? 0;
  const formatCount = (value: number, available: boolean) => available ? value.toLocaleString() : '—';

  return (
    <div className="space-y-4">
      <OperationsHeader title="Pass Operations Dashboard" description="Police deployment, campus passes and badge issuance.">
        {lastUpdated && <span className="text-xs tabular-nums text-slate-200">Updated {lastUpdated}</span>}
        <PillButton
          variant="outline"
          size="sm"
          onClick={fetchAllStats}
          disabled={loading}
          icon={<RefreshCw aria-hidden="true" className={`size-3.5 ${loading ? 'motion-safe:animate-spin' : ''}`} />}
        >
          Refresh data
        </PillButton>
      </OperationsHeader>

      <dl aria-label="Overall pass activity" className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {metrics.map(({ label, value, detail, icon: Icon, tone }) => (
          <div key={label} className="operations-metric">
            <div className="min-w-0">
              <dt className="text-sm font-medium text-slate-600">{label}</dt>
              <dd className="mt-0.5 text-2xl font-semibold leading-none tabular-nums text-[#0B2545]">
                {formatCount(value, Boolean(policeStats && campusStats))}
              </dd>
              {detail && policeStats && campusStats && <dd className="mt-1 text-xs text-slate-600">{detail}</dd>}
            </div>
            <Icon aria-hidden="true" className={`size-7 shrink-0 rounded-full p-1.5 lg:size-8 ${tone}`} />
          </div>
        ))}
      </dl>

      <section aria-labelledby="dashboard-daily" className="space-y-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <h3 id="dashboard-daily" className="text-base font-semibold text-[#0B2545]">Registered vs printed</h3>
          <div role="group" aria-label="Dates shown" className="flex flex-wrap items-end gap-2 text-xs">
            <div className="flex gap-1">
              {presets.map(preset => {
                const on = range.from === preset.from && !range.to;
                return (
                  <PillButton key={preset.label} size="sm" variant={on ? 'primary' : 'outline'} aria-pressed={on}
                    onClick={() => setRange({ from: preset.from, to: '' })}>{preset.label}</PillButton>
                );
              })}
            </div>
            <label className="flex items-center gap-1 text-slate-700">From
              <input type="date" value={rangeFrom} max={rangeTo} onChange={event => setRange(current => ({ ...current, from: event.target.value }))}
                className="operations-input h-8 px-2 text-xs" />
            </label>
            <label className="flex items-center gap-1 text-slate-700">To
              <input type="date" value={rangeTo} min={rangeFrom} max={today} onChange={event => setRange(current => ({ ...current, to: event.target.value }))}
                className="operations-input h-8 px-2 text-xs" />
            </label>
          </div>
        </div>
        {(() => {
          const groups = [
            { key: 'combined', label: dailyCharts?.departments ? 'All passes' : 'Police and campus', rows: dailyCharts?.combined },
            { key: 'police', label: 'Police force', rows: dailyCharts?.police },
            ...(!dailyCharts || dailyCharts.departments ? [{ key: 'departments', label: 'Other departments', rows: dailyCharts?.departments ?? undefined }] : []),
            { key: 'campus', label: 'Campus & agencies', rows: dailyCharts?.campus },
          ];
          const sum = (rows?: DayCount[]) => (rows ?? []).reduce((t, r) => ({ registered: t.registered + r.registered, printed: t.printed + r.printed }), { registered: 0, printed: 0 });
          const tableGroups = [...groups.filter(group => group.key !== 'combined'), groups[0]];
          const activeDays = (dailyCharts?.combined ?? []).map((row, i) => ({ row, i })).filter(({ row }) => row.registered || row.printed).reverse();
          const dayName = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
          return (
            <>
              <dl aria-label="Registered and printed in the chosen dates" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                {groups.map(group => {
                  const total = sum(group.rows);
                  return (
                    <div key={group.key} className={`operations-metric flex-col !items-stretch gap-1.5 ${group.key === 'combined' ? 'ring-1 ring-[#0B2545]/20' : ''}`}>
                      <dt className="text-sm font-semibold text-[#0B2545]">{group.label}</dt>
                      <dd className="grid grid-cols-2 gap-2">
                        <span><span className="block text-xs text-slate-600">Registered</span>
                          <span className="text-xl font-semibold tabular-nums text-[#0B2545]">{dailyCharts ? total.registered.toLocaleString() : '—'}</span></span>
                        <span><span className="block text-xs text-slate-600">Printed</span>
                          <span className="text-xl font-semibold tabular-nums text-blue-800">{dailyCharts ? total.printed.toLocaleString() : '—'}</span></span>
                      </dd>
                    </div>
                  );
                })}
              </dl>
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                  <h4 className="text-sm font-semibold text-[#0B2545]">Day by day</h4>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                    {activeDays.length.toLocaleString()} day{activeDays.length === 1 ? '' : 's'} with activity
                  </span>
                </div>

                {/* Phones: one card per day. */}
                <ul className="divide-y divide-slate-100 md:hidden">
                  {activeDays.map(({ row, i }) => (
                    <li key={row.day} className="px-4 py-3">
                      <div className="mb-2 flex items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold text-[#0B2545]">{dayName(row.day)}</span>
                        <span className="text-xs text-slate-600">
                          <span className="font-semibold tabular-nums text-[#0B2545]">{row.registered.toLocaleString()}</span> registered ·{' '}
                          <span className="font-semibold tabular-nums text-blue-700">{row.printed.toLocaleString()}</span> printed
                        </span>
                      </div>
                      <dl className="grid grid-cols-3 gap-1.5">
                        {tableGroups.filter(group => group.key !== 'combined').map(group => {
                          const cell = group.rows?.[i];
                          return (
                            <div key={group.key} className="rounded-xl bg-slate-50 px-2 py-1.5">
                              <dt className="truncate text-[11px] font-medium text-slate-600">{({ police: 'Police', departments: 'Other depts', campus: 'Campus' } as Record<string, string>)[group.key] ?? group.label}</dt>
                              <dd className="text-xs tabular-nums text-slate-800">
                                <span className="font-semibold">{(cell?.registered ?? 0).toLocaleString()}</span>
                                <span className="text-slate-400"> / </span>
                                <span className="font-semibold text-blue-700">{(cell?.printed ?? 0).toLocaleString()}</span>
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    </li>
                  ))}
                  {!activeDays.length && (
                    <li className="px-4 py-6 text-center text-sm text-slate-600">{loading || !dailyCharts ? 'Loading…' : 'Nothing registered or printed in these dates.'}</li>
                  )}
                  {activeDays.length > 0 && <li className="px-4 py-2 text-[11px] text-slate-500">Each box: registered / <span className="text-blue-700">printed</span></li>}
                </ul>

                {/* Tablets and desktops: the full table. */}
                <div className="hidden max-h-[28rem] overflow-auto md:block">
                  <table className="w-full border-separate border-spacing-0 text-left text-sm">
                    <caption className="sr-only">Registered and printed per day</caption>
                    <thead className="sticky top-0 z-10 bg-white/95 text-xs backdrop-blur">
                      <tr>
                        <th scope="col" rowSpan={2} className="sticky left-0 z-10 border-b border-slate-200 bg-white px-4 py-2 align-bottom font-semibold uppercase tracking-wide text-slate-500">Day</th>
                        {tableGroups.map(group => (
                          <th key={group.key} scope="colgroup" colSpan={2}
                            className={`px-3 pb-1 pt-3 text-center font-semibold ${group.key === 'combined' ? 'bg-[#0B2545]/[0.04] text-[#0B2545]' : 'text-slate-700'}`}>
                            {group.key === 'combined' ? 'Total' : group.label}
                          </th>
                        ))}
                      </tr>
                      <tr>
                        {tableGroups.flatMap(group => {
                          const tint = group.key === 'combined' ? 'bg-[#0B2545]/[0.04]' : '';
                          return [
                            <th key={`${group.key}-r`} scope="col" className={`border-b border-slate-200 px-3 pb-2 text-right text-[11px] font-medium uppercase tracking-wide text-slate-500 ${tint}`}>Registered</th>,
                            <th key={`${group.key}-p`} scope="col" className={`border-b border-slate-200 px-3 pb-2 text-right text-[11px] font-medium uppercase tracking-wide text-blue-700/80 ${tint}`}>Printed</th>,
                          ];
                        })}
                      </tr>
                    </thead>
                    <tbody className="text-slate-700">
                      {activeDays.map(({ row, i }) => (
                        <tr key={row.day} className="group transition-colors hover:bg-sky-50/60">
                          <th scope="row" className="sticky left-0 whitespace-nowrap border-b border-slate-100 bg-white px-4 py-2.5 font-medium text-[#0B2545] group-hover:bg-sky-50">{dayName(row.day)}</th>
                          {tableGroups.flatMap(group => {
                            const cell = group.rows?.[i];
                            const total = group.key === 'combined';
                            const base = `border-b border-slate-100 px-3 py-2.5 text-right tabular-nums ${total ? 'bg-[#0B2545]/[0.04] font-semibold' : ''}`;
                            return [
                              <td key={`${group.key}-r`} className={`${base} ${total ? 'text-[#0B2545]' : ''}`}>{cell?.registered ? cell.registered.toLocaleString() : <span className="text-slate-300">—</span>}</td>,
                              <td key={`${group.key}-p`} className={`${base} text-blue-700`}>{cell?.printed ? cell.printed.toLocaleString() : <span className="text-slate-300">—</span>}</td>,
                            ];
                          })}
                        </tr>
                      ))}
                      {!activeDays.length && (
                        <tr><td colSpan={1 + tableGroups.length * 2} className="px-4 py-8 text-center text-slate-600">{loading || !dailyCharts ? 'Loading…' : 'Nothing registered or printed in these dates.'}</td></tr>
                      )}
                    </tbody>
                    {activeDays.length > 1 && (
                      <tfoot className="sticky bottom-0 bg-slate-50/95 font-semibold text-[#0B2545] backdrop-blur">
                        <tr>
                          <th scope="row" className="sticky left-0 border-t border-slate-200 bg-slate-50 px-4 py-2.5">Total</th>
                          {tableGroups.flatMap(group => {
                            const total = sum(group.rows);
                            return [
                              <td key={`${group.key}-r`} className="border-t border-slate-200 px-3 py-2.5 text-right tabular-nums">{total.registered.toLocaleString()}</td>,
                              <td key={`${group.key}-p`} className="border-t border-slate-200 px-3 py-2.5 text-right tabular-nums text-blue-700">{total.printed.toLocaleString()}</td>,
                            ];
                          })}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            </>
          );
        })()}
        <p className="text-xs text-slate-600">Only days with activity are listed, newest first. Each day runs midnight to midnight, India time; a reprinted card counts on the day it was last printed.</p>
      </section>

      <div className="operations-enter grid items-start gap-4 md:grid-cols-2">
        <section aria-labelledby="dashboard-police" className="operations-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <h3 id="dashboard-police" className="flex items-center gap-2 text-base font-semibold text-[#0B2545]">
              <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-[#8B1A1A]" />
              Police Bandobusth Force
            </h3>
            <PillButton variant="outline" size="sm" onClick={() => onNavigatePortal('police')}>Open Police Force</PillButton>
          </div>
          <dl className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50">
            {policeMetrics.map(({ label, value }) => (
              <div key={label} className="px-3 py-2.5 sm:px-4">
                <dt className="text-xs font-medium text-slate-600">{label}</dt>
                <dd className="mt-0.5 text-lg font-semibold leading-tight tabular-nums text-[#0B2545]">{formatCount(value, !!policeStats)}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-3.5 p-4">
            <div>
              <h4 className="mb-1 text-sm font-semibold text-[#0B2545]">Bandobusth zones</h4>
              <dl className="divide-y divide-slate-100">
                {policeZones().map((zone) => {
                  const count = zoneCounts.get(zone.name.toLowerCase()) ?? 0;
                  const percentage = totalPolice > 0 ? (count / totalPolice) * 100 : 0;
                  return (
                    <div key={zone.id} className="flex items-center gap-2.5 py-1.5 text-sm">
                      <dt className="flex min-w-0 flex-1 items-baseline gap-2 text-slate-700">
                        <span className="w-5 shrink-0 text-xs tabular-nums text-slate-500">{zone.number}</span>
                        <span>{zone.name}</span>
                      </dt>
                      <dd className="flex shrink-0 items-center gap-2">
                        <span aria-hidden="true" className="hidden h-1 w-12 overflow-hidden rounded-full bg-slate-100 min-[400px]:block">
                          <span className="block h-full rounded-full bg-police-crimson motion-safe:transition-[width] motion-safe:duration-500 motion-safe:ease-out" style={{ width: `${percentage}%` }} />
                        </span>
                        <span className="min-w-8 text-right font-semibold tabular-nums text-[#0B2545]">{formatCount(count, !!policeStats)}</span>
                      </dd>
                    </div>
                  );
                })}
                {unassigned > 0 && (
                  <div className="flex items-center justify-between gap-2 py-1.5 text-sm text-amber-800">
                    <dt>Unassigned to a zone</dt>
                    <dd className="font-semibold tabular-nums">{unassigned.toLocaleString()}</dd>
                  </div>
                )}
              </dl>
            </div>
          </div>
        </section>

        <section aria-labelledby="dashboard-campus" className="operations-panel">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <h3 id="dashboard-campus" className="flex items-center gap-2 text-base font-semibold text-[#0B2545]">
              <Building2 aria-hidden="true" className="size-4 shrink-0 text-[#8B1A1A]" />
              Campus &amp; Agencies
            </h3>
            <PillButton variant="outline" size="sm" onClick={() => onNavigatePortal('admin')}>Open Campus &amp; Agencies</PillButton>
          </div>
          <dl className="grid grid-cols-3 divide-x divide-slate-200 border-b border-slate-200 bg-slate-50">
            {campusMetrics.map(({ label, value }) => (
              <div key={label} className="px-3 py-2.5 sm:px-4">
                <dt className="text-xs font-medium text-slate-600">{label}</dt>
                <dd className="mt-0.5 text-lg font-semibold leading-tight tabular-nums text-[#0B2545]">{formatCount(value, !!campusStats)}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-3.5 p-4">
            <div>
              <h4 className="mb-1 text-sm font-semibold text-[#0B2545]">Institutions &amp; venues</h4>
              <dl className="divide-y divide-slate-100">
                {institutions.map(({ label, value }) => (
                  <div key={label} className="flex items-center justify-between gap-3 py-1.5 text-sm text-slate-700">
                    <dt>{label}</dt>
                    <dd className="font-semibold tabular-nums">{formatCount(value, !!campusStats)}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="border-t border-slate-200 pt-3">
              <h4 className="mb-1 text-sm font-semibold text-[#0B2545]">Passes by department</h4>
              {departments?.length ? (
                <dl className="max-h-44 divide-y divide-slate-100 overflow-y-auto">
                  {departments.map(({ department, count }) => (
                    <div key={department} className="flex items-start justify-between gap-3 py-1.5 text-sm text-slate-700">
                      <dt className="min-w-0 break-words">{department || 'No department recorded'}</dt>
                      <dd className="shrink-0 font-semibold tabular-nums">{count.toLocaleString()}</dd>
                    </div>
                  ))}
                </dl>
              ) : <p className="text-sm text-slate-600">{loading ? 'Loading departments…' : departments ? 'No department passes yet.' : 'Department data unavailable.'}</p>}
            </div>
            <div className="border-t border-slate-200 pt-3">
              <h4 className="mb-2 text-sm font-semibold text-[#0B2545]">Subdivision police offices</h4>
              {campusOffices.length ? (
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">Pass counts by police office</caption>
                  <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                    <tr>
                      <th scope="col" className="py-2 pl-2 font-medium">Office</th>
                      {['Total', 'Ready', 'Printed'].map((label) => <th key={label} scope="col" className="whitespace-nowrap px-1.5 py-2 text-right font-medium">{label}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {campusOffices.map((office) => (
                      <tr key={office.id}>
                        <th scope="row" className="py-2 pl-2 font-medium">{office.name}</th>
                        {[office.total, office.ready, office.printed].map((value, index) => <td key={index} className="px-1.5 py-2 text-right tabular-nums">{value.toLocaleString()}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : <p className="text-sm text-slate-600">{loading ? 'Loading offices…' : 'No office data available.'}</p>}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
};
