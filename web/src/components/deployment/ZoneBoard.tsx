'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronDown, MapPin, Phone, RotateCw, Search } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { PillButton } from '../common/PillButton';
import { CustomSelect } from '../common/CustomSelect';
import { dutyPointsFor, policeZones, type PoliceSectorItem } from '@/core/domain/police-zones';
import { useOptionalScheme } from '../projects/SchemeProvider';
import { limitedSubSectors } from '@/core/domain/police-print-scope';
import { displayRank, rankGroupOf, rankSeniority } from '@/core/domain/ranks';
import { requirementTotal, SCHEME_RANK_COLUMNS, schemeColumnOf, schemeRequirement } from '@/core/domain/scheme-requirements';
import type { DeploymentOfficer } from '@/modules/deployment/deployment.repository';

/** Allotted / required as a bar plus a pill: blue while filling, green when complete, amber when over the scheme. */
function Strength({ allotted, required, onDark = false }: { allotted: number; required?: number; onDark?: boolean }) {
  const over = required ? allotted > required : false;
  const done = required ? allotted === required : false;
  const percent = required ? Math.min(100, Math.round((allotted / required) * 100)) : 0;
  const tone = over ? 'bg-amber-500 text-white' : done ? 'bg-emerald-600 text-white' : allotted ? 'bg-blue-600 text-white'
    : onDark ? 'bg-white/15 text-white' : 'bg-slate-200 text-slate-700';
  return (
    <span className="flex shrink-0 items-center gap-2" title={over ? `${allotted - required!} more than the scheme needs` : undefined}>
      {required ? (
        <span aria-hidden="true" className={`hidden h-1.5 w-20 overflow-hidden rounded-full sm:block ${onDark ? 'bg-white/25' : 'bg-slate-300'}`}>
          <span className={`block h-full rounded-full ${over ? 'bg-amber-400' : done ? 'bg-emerald-500' : 'bg-blue-600'}`} style={{ width: `${Math.max(percent, allotted ? 4 : 0)}%` }} />
        </span>
      ) : null}
      <span className={`rounded-full px-2.5 py-0.5 text-center text-xs font-bold tabular-nums ${tone}`}>
        {allotted}{required ? ` / ${required}` : ''}{over ? ` · +${allotted - required!}` : ''}
      </span>
    </span>
  );
}

const rankIndex = rankSeniority;
type SortKey = 'rank-senior' | 'rank-junior' | 'no-point' | 'name';
const SORTS: { value: SortKey; label: string }[] = [
  { value: 'rank-senior', label: 'Rank: senior first' },
  { value: 'rank-junior', label: 'Rank: junior first' },
  { value: 'no-point', label: 'No point first' },
  { value: 'name', label: 'Name A–Z' },
];
const byName = (a: DeploymentOfficer, b: DeploymentOfficer) => a.full_name.localeCompare(b.full_name);
function sortOfficers(list: DeploymentOfficer[], key: SortKey) {
  const sorted = [...list];
  sorted.sort((a, b) => {
    if (key === 'name') return byName(a, b);
    if (key === 'no-point') {
      const pa = a.police_point_code ? 1 : 0;
      const pb = b.police_point_code ? 1 : 0;
      return pa - pb || rankIndex(a.rank) - rankIndex(b.rank) || byName(a, b);
    }
    const diff = rankIndex(a.rank) - rankIndex(b.rank);
    return (key === 'rank-junior' ? -diff : diff) || byName(a, b);
  });
  return sorted;
}

const subSectorOf = (sector: PoliceSectorItem, officer: DeploymentOfficer) =>
  sector.subSectors?.includes(officer.police_sector_name ?? '') ? officer.police_sector_name : null;

/** Board of a zone: sectors, sub-sectors and the officers allotted to each, against the scheme; duty points are set per officer. */
export function ZoneBoard() {
  const { user } = useAuth();
  const isSp = user.role === 'ADMIN';
  const scope = useMemo(() => user.policePrintScope ?? [], [user.policePrintScope]);
  const zones = policeZones().filter(zone => isSp || scope.some(item => item.zone === zone.name));
  const [zoneName, setZoneName] = useState(zones[0]?.name ?? '');
  const zone = zones.find(item => item.name === zoneName);
  const wholeZone = isSp || scope.some(item => item.zone === zoneName && item.sector === null);
  const sectors = (zone?.sectors ?? []).filter(sector => wholeZone || scope.some(item => item.zone === zoneName && item.sector === sector.number));

  const [officers, setOfficers] = useState<DeploymentOfficer[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (key: string) => setCollapsed(current => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const [sortKey, setSortKey] = useState<SortKey>('rank-senior');
  const readOnly = useOptionalScheme()?.readOnly ?? false;
  // Officer whose duty point is being saved, and the last save error.
  const [savingId, setSavingId] = useState<string | null>(null);
  const [pointError, setPointError] = useState('');

  /** Put an officer on a duty point (or take them off one) straight from the board. */
  const setPoint = async (officer: DeploymentOfficer, sector: PoliceSectorItem, sub: string | null, code: string) => {
    if (!zone) return;
    setSavingId(officer.id);
    setPointError('');
    try {
      const point = code ? dutyPointsFor(zone.name, sector.number).find(item => item.code === code) : undefined;
      const response = await fetch('/api/deployment/points', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passIds: [officer.id], zone: zone.name, sectorNumber: sector.number, subSector: point?.subSector ?? sub ?? '', pointCode: code || undefined }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Could not set the duty point.');
      setOfficers(current => current.map(item => item.id === officer.id
        ? { ...item, police_point_code: point?.code ?? null, police_point_name: point?.name ?? null, police_sector_name: point?.subSector ?? item.police_sector_name }
        : item));
    } catch (err) {
      setPointError(`${officer.full_name}: ${err instanceof Error ? err.message : 'Could not set the duty point.'}`);
    } finally {
      setSavingId(null);
    }
  };

  const load = useCallback(async () => {
    if (!zoneName) return;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`/api/deployment/officers?${new URLSearchParams({ zone: zoneName })}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load the zone board.');
      setOfficers(data.officers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the zone board.');
      setOfficers([]);
    } finally {
      setLoading(false);
    }
  }, [zoneName]);
  useEffect(() => { void load(); }, [load]);

  const text = query.trim().toLowerCase();
  const matches = (officer: DeploymentOfficer) => !text || [officer.full_name, officer.police_id_number, officer.mobile_number,
    officer.district, officer.police_point_name, officer.rank].some(value => (value ?? '').toLowerCase().includes(text));

  const totals = useMemo(() => {
    const required = sectors.reduce((sum, sector) => {
      const req = zone && schemeRequirement(zone.name, sector.number);
      return sum + (req ? requirementTotal(req) : 0);
    }, 0);
    return { allotted: officers.length, required, onPoint: officers.filter(item => item.police_point_code).length };
  }, [officers, sectors, zone]);

  if (!zones.length) {
    return <div className="operations-panel p-6 text-sm text-slate-600">No zone or sector is assigned to your account yet.</div>;
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="operations-panel space-y-2.5 p-3">
        <div className="flex flex-wrap items-center gap-2">
          {zones.length > 1 && (
            <div role="group" aria-label="Zone" className="flex flex-wrap gap-1 rounded-full bg-slate-100 p-1">
              {zones.map(item => (
                <button key={item.id} type="button" aria-pressed={item.name === zoneName} onClick={() => setZoneName(item.name)}
                  className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${item.name === zoneName ? 'bg-police-navy text-white shadow-sm' : 'text-slate-700 hover:bg-white'}`}>
                  Zone {item.number}: {item.name}
                </button>
              ))}
            </div>
          )}
          <label className="relative ml-auto block min-w-[12rem] flex-1 sm:max-w-xs">
            <span className="sr-only">Search officers</span>
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
            <input type="search" value={query} onChange={event => setQuery(event.target.value)}
              placeholder="Search officer, rank or point" className="operations-input !min-h-9 pl-9 pr-3 text-sm" />
          </label>
          <div className="w-44 shrink-0 [&_button]:!min-h-9">
            <CustomSelect ariaLabel="Sort officers" value={sortKey} onChange={value => setSortKey(value as SortKey)} options={SORTS} />
          </div>
          <PillButton type="button" size="sm" variant="outline" disabled={loading} aria-label="Refresh" title="Refresh"
            icon={<RotateCw aria-hidden="true" className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />} onClick={() => void load()}>
            <span className="hidden sm:inline">Refresh</span>
          </PillButton>
        </div>
        {/* One summary line: allotted against the scheme, and how many are on a duty point. */}
        <dl className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-slate-100 pt-2.5 text-xs text-slate-600">
          <div className="flex items-baseline gap-1.5"><dt>Allotted</dt><dd className="text-base font-bold tabular-nums text-police-navy">{totals.allotted}</dd>
            {totals.required ? <span className="tabular-nums">of {totals.required}</span> : null}</div>
          <div className="flex items-baseline gap-1.5"><dt>On a duty point</dt><dd className="text-base font-bold tabular-nums text-teal-700">{totals.onPoint}</dd></div>
          <div className="flex items-baseline gap-1.5"><dt>Not on a point</dt><dd className="text-base font-bold tabular-nums text-rose-700">{totals.allotted - totals.onPoint}</dd></div>
          {totals.allotted > 0 && (
            <div className="ml-auto flex min-w-40 flex-1 items-center gap-2 sm:max-w-64" aria-hidden="true">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                <span className="block h-full rounded-full bg-teal-500" style={{ width: `${Math.round((totals.onPoint / totals.allotted) * 100)}%` }} />
              </span>
              <span className="tabular-nums">{Math.round((totals.onPoint / totals.allotted) * 100)}% on points</span>
            </div>
          )}
        </dl>
      </div>

      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {pointError && <p role="alert" className="text-sm text-rose-800">{pointError}</p>}

      {sectors.map(sector => {
        const sectorOfficers = officers.filter(item => item.police_sector_number === sector.number);
        const requirement = zone ? schemeRequirement(zone.name, sector.number) : undefined;
        const required = requirement ? requirementTotal(requirement) : sector.allocation;
        const byColumn: Record<string, number> = {};
        const other: Record<string, number> = {};
        for (const officer of sectorOfficers) {
          const column = schemeColumnOf(officer.rank);
          if (column) byColumn[column] = (byColumn[column] ?? 0) + 1;
          else { const group = rankGroupOf(officer.rank) || 'Unknown'; other[group] = (other[group] ?? 0) + 1; }
        }
        const onlySubs = isSp ? null : limitedSubSectors(scope, zoneName, sector.number);
        // A sub-sector login sees only its own sub-sectors, not the sector-level officers.
        const groups: (string | null)[] = onlySubs ? (sector.subSectors ?? []).filter(sub => onlySubs.includes(sub)) : [...(sector.subSectors ?? []), null];
        const open = !collapsed.has(sector.number) || Boolean(text);

        return (
          <section key={sector.number} aria-label={`${sector.number}: ${sector.name}`} className="overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-sm">
            <div className="flex items-center gap-2 bg-police-navy px-3 py-2.5 text-white">
              <button type="button" aria-expanded={open} aria-label={open ? `Collapse ${sector.number}` : `Expand ${sector.number}`}
                onClick={() => toggle(sector.number)}
                className="grid size-7 shrink-0 place-items-center rounded-full text-white/80 hover:bg-white/15 hover:text-white">
                <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${open ? '' : '-rotate-90'}`} />
              </button>
              <h3 className="min-w-0 flex-1 text-sm font-semibold"><span className="text-white/70">{sector.number} · </span>{sector.name}</h3>
              <Strength allotted={sectorOfficers.length} required={required} onDark />
            </div>

            {open && (
              <div className="space-y-2.5 p-3">
                <ul aria-label="Allotted of required, by rank" className="flex flex-wrap gap-1 text-[11px]">
                  {SCHEME_RANK_COLUMNS.filter(rank => (requirement?.[rank] ?? 0) > 0 || (byColumn[rank] ?? 0) > 0).map(rank => {
                    const need = requirement?.[rank] ?? 0;
                    const have = byColumn[rank] ?? 0;
                    return (
                      <li key={rank} title={need && have > need ? `${have - need} more than the scheme needs` : undefined}
                        className={`rounded-full px-2.5 py-0.5 font-semibold tabular-nums ${need && have > need ? 'bg-amber-500 text-white'
                        : need && have === need ? 'bg-emerald-600 text-white' : have ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-800'}`}>
                        {rank} {have}{need ? `/${need}` : ''}
                      </li>
                    );
                  })}
                  {Object.entries(other).map(([rank, have]) => (
                    <li key={rank} className="rounded-full bg-slate-700 px-2.5 py-0.5 font-semibold tabular-nums text-white">{rank} {have}</li>
                  ))}
                  {!requirement && !sectorOfficers.length && <li className="text-slate-500">No officers allotted yet.</li>}
                </ul>

                {groups.map(sub => {
                  const list = sortOfficers(sectorOfficers.filter(officer => subSectorOf(sector, officer) === sub).filter(matches), sortKey);
                  const subTotal = sectorOfficers.filter(officer => subSectorOf(sector, officer) === sub).length;
                  if (sub === null && !subTotal) return null;
                  if (text && !list.length) return null;
                  const subReq = sub && zone ? schemeRequirement(zone.name, sector.number, sub) : undefined;
                  const subKey = `${sector.number}|${sub ?? ''}`;
                  const subOpen = !collapsed.has(subKey) || Boolean(text);
                  const onPoint = sectorOfficers.filter(officer => subSectorOf(sector, officer) === sub && officer.police_point_code).length;
                  return (
                    <div key={sub ?? 'sector-level'} className="overflow-hidden rounded-xl border border-slate-200">
                      <button type="button" aria-expanded={subOpen} onClick={() => toggle(subKey)}
                        className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left ${sub ? 'bg-indigo-50 hover:bg-indigo-100' : 'bg-slate-100 hover:bg-slate-200/70'}`}>
                        <span className="flex min-w-0 items-center gap-2 text-[13px] font-bold text-slate-900">
                          <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 text-slate-500 transition-transform ${subOpen ? '' : '-rotate-90'}`} />
                          <span className="truncate">{sub ?? 'Sector level (no sub-sector yet)'}</span>
                          <span className="shrink-0 rounded-full bg-white px-2 py-px text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200">{onPoint} on points</span>
                        </span>
                        <Strength allotted={subTotal} required={subReq ? requirementTotal(subReq) : undefined} />
                      </button>
                      {!subOpen ? null : list.length > 0 ? (
                        <table className="w-full table-fixed text-left text-xs">
                          <colgroup>
                            <col /><col className="w-20" /><col className="w-32" /><col className="hidden w-28 md:table-column" /><col className="w-60 sm:w-72" />
                          </colgroup>
                          <thead className="border-b border-slate-200 bg-white text-[10px] font-bold uppercase tracking-wide text-slate-500">
                            <tr>
                              <th scope="col" className="px-3 py-1.5">Officer</th>
                              <th scope="col" className="px-2 py-1.5">Rank</th>
                              <th scope="col" className="px-2 py-1.5">Mobile</th>
                              <th scope="col" className="hidden px-2 py-1.5 md:table-cell">District</th>
                              <th scope="col" className="px-3 py-1.5">Duty point</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {list.map(officer => (
                              <tr key={officer.id} className="hover:bg-slate-50">
                                <td className="truncate px-3 py-1" title={officer.full_name}>
                                  <span className="font-semibold text-slate-900">{officer.full_name}</span>
                                  {officer.police_id_number && <span className="ml-1.5 text-slate-500">{officer.police_id_number}</span>}
                                </td>
                                <td className="truncate px-2 py-1 font-semibold text-police-crimson">{displayRank(officer.rank)}</td>
                                <td className="whitespace-nowrap px-2 py-1">
                                  {officer.mobile_number ? (
                                    <a href={`tel:${officer.mobile_number}`} title={`Call ${officer.full_name}`}
                                      className="inline-flex items-center gap-1 font-medium tabular-nums text-police-navy hover:text-police-crimson hover:underline">
                                      <Phone aria-hidden="true" className="size-3" />{officer.mobile_number}
                                    </a>
                                  ) : <span className="text-slate-400">—</span>}
                                </td>
                                <td className="hidden truncate px-2 py-1 text-slate-600 md:table-cell">{officer.district}</td>
                                <td className="px-3 py-1">
                                  {readOnly ? (
                                    officer.police_point_name ? (
                                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2.5 py-0.5 font-semibold text-teal-900">
                                        <MapPin aria-hidden="true" className="size-3" />{officer.police_point_name}
                                      </span>
                                    ) : <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-600">No point yet</span>
                                  ) : (
                                    // Choose the duty point here: the sub-sector's points (or the whole sector's when none).
                                    <CustomSelect ariaLabel={`Duty point for ${officer.full_name}`} searchable placeholder="Choose a duty point"
                                      value={officer.police_point_code ?? ''} disabled={savingId === officer.id}
                                      className={`[&_button]:!min-h-8 [&_button]:!py-1 [&_button]:!text-xs ${officer.police_point_code ? '[&_button]:!border-teal-300 [&_button]:!bg-teal-50 [&_button]:!font-semibold [&_button]:!text-teal-900' : '[&_button]:!text-slate-500'}`}
                                      onChange={code => void setPoint(officer, sector, sub, code)}
                                      options={[
                                        ...(officer.police_point_code ? [{ value: '', label: 'No point (take off this point)' }] : []),
                                        ...(zone ? dutyPointsFor(zone.name, sector.number, sub ?? undefined) : []).map(point => ({
                                          value: point.code,
                                          label: !sub && point.subSector ? `${point.name} (${point.subSector.match(/^\S+/)?.[0] ?? point.subSector})` : point.name,
                                        })),
                                      ]} />
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      ) : (
                        <p className="px-3.5 py-2 text-xs text-slate-500">No officers allotted here yet.</p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
      {loading && !officers.length && <p className="text-sm text-slate-500">Loading the zone board…</p>}
    </div>
  );
}
