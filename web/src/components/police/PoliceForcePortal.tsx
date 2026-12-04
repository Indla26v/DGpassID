'use client';

import { OperationsHeader } from '../common/OperationsHeader';
import { PillButton } from '../common/PillButton';

import React, { useState, useEffect, useCallback } from 'react';
import { usePassCollection, useDebouncedValue } from '../common/usePassCollection';
import { CollectionFeedback } from '../common/CollectionFeedback';
import { CustomSelect } from '../common/CustomSelect';
import { PassEntity } from '@/core/domain/entities/pass.entity';
import { SingleCardPrintModal } from '../print/SingleCardPrintModal';
import { BatchPrintModal } from '../print/BatchPrintModal';
import { policePrintBlocker } from '@/core/domain/police-print';
import { fetchPrintDetails } from '@/lib/print-details';
import { useAuth } from '@/auth/AuthProvider';
import { PoliceOfficerEditModal } from './PoliceOfficerEditModal';
import { WaveImportCenter } from './WaveImportCenter';
import { policeZones } from '@/core/domain/police-zones';
import { displayRank, RANK_GROUPS } from '@/core/domain/ranks';
import { managesAccounts } from '@/core/domain/offices';
import { OfficerSelectionPanel } from '../deployment/OfficerSelectionPanel';
import { PointAssignmentPortal } from '../deployment/PointAssignmentPortal';
import { PrintTeamPortal } from '../print/PrintTeamPortal';
import { usePassportPrint } from '../deployment/PassportPrintButton';
import { ActionsMenu } from '../common/ActionsMenu';
import { PoliceExportPanel } from './PoliceExportPanel';
import { MessagingPanel } from '../messaging/MessagingPanel';
import { PoliceDashboard } from './PoliceDashboard';
import { InstructionsManager } from '../deployment/InstructionsManager';
import { ScanIssuePanel } from './ScanIssuePanel';
import { InchargePanel } from '../deployment/InchargePanel';
import { SectionSidebar, type SidebarEntry } from '../common/SectionSidebar';
import { useScheme } from '../projects/SchemeProvider';
import {
  ShieldCheck,
  Users,
  Printer,
  Upload,
  CheckCircle2,
  Clock,
  Search,
  Eye,
  Edit2,
  Shuffle,
  MapPinned,
  FileDown,
  MessageSquareText,
  LayoutDashboard,
  ClipboardList,
  ScanLine,
  UserCheck,
  Network,
  FolderOpen,
  UserPlus,
  Trash2,
  Lock,
  BookUser,
  BookOpen,
} from 'lucide-react';

interface PoliceStats {
  total: number;
  pendingDuty: number;
  dutyAssigned: number;
  printed: number;
  collected: number;
  districts: string[];
}

/** Sections that show their own figures (Dashboard) or don't need the force counts (Deployment group). */
/** Scan & Issue is hidden from the menu for now; set to true to show it again. */
const SHOW_MESSAGES = false;
const SHOW_SCAN = false;

const NO_COUNT_TILES: string[] = ['dashboard', 'selection', 'points', 'incharges'];

interface PoliceForcePortalProps {
  /**
   * Shown inside the Zone / sector officer area: only this section, without the Police Force menu.
   * Their officers are limited to their zones, sectors and sub-sectors by the server.
   */
  embeddedTab?: 'directory' | 'print';
}

export const PoliceForcePortal: React.FC<PoliceForcePortalProps> = ({ embeddedTab }) => {
  const { user } = useAuth();
  // Police print operators and zone / sector officers: print and issue for their area only, no edits.
  const isOperator = user.role === 'POLICE_PRINT' || user.role === 'BANDOBAST_OFFICER';
  const isSp = user.role === 'ADMIN' && managesAccounts(user);
  const { project, readOnly } = useScheme();
  type PoliceSection = 'dashboard' | 'selection' | 'import' | 'points' | 'instructions' | 'incharges' | 'print' | 'scan' | 'export' | 'messages' | 'directory';
  // The SP starts on Projects when there is no project (or no scheme) yet, otherwise on the Dashboard.
  const [activeTab, setActiveTab] = useState<PoliceSection>(embeddedTab ?? (
    isSp ? 'dashboard' : 'directory'));
  // Inner menu: SP sees every section; print operators the force directory and Scan & Issue.
  const sections: SidebarEntry<PoliceSection>[] = [
    ...(isSp ? [{ id: 'dashboard' as const, label: 'Dashboard', hint: 'Strength by zone, rank, district', Icon: LayoutDashboard }] : []),
    // Directory and the ID card print queue under one dropdown for the SP; others only have the directory.
    ...(isSp ? [{
      group: 'force', label: 'Bandobast Force', hint: 'Directory and print queue', Icon: Users,
      items: [
        { id: 'directory' as const, label: 'Directory', hint: 'Directory, print and issue', Icon: BookUser },
        { id: 'print' as const, label: 'Print Queue', hint: 'Police ID cards', Icon: Printer },
      ],
    }] : [{ id: 'directory' as const, label: 'Bandobast Force', hint: 'Directory, print and issue', Icon: Users }]),
    // Import and Export under one dropdown for the SP; other office admins only have Import, shown on its own.
    ...(isSp ? [{
      group: 'documents', label: 'Documents', hint: 'Import and export personnel', Icon: FolderOpen,
      items: [
        ...(readOnly ? [] : [{ id: 'import' as const, label: 'Import', hint: 'Personnel upload', Icon: Upload }]),
        { id: 'export' as const, label: 'Export', hint: 'Filtered personnel download', Icon: FileDown },
      ],
    }] : !isOperator && !readOnly ? [{ id: 'import' as const, label: 'Import', hint: 'Personnel upload', Icon: Upload }] : []),
    // The three steps of deploying the force, in order, under one dropdown.
    ...(isSp ? [{
      group: 'deployment', label: 'Deployment', hint: 'Selection, duty points, incharges', Icon: Network,
      items: [
        ...(readOnly ? [] : [{ id: 'selection' as const, label: 'Officer Selection', hint: 'Pick and allot officers', Icon: Shuffle }]),
        { id: 'points' as const, label: 'Duty Points', hint: 'Sub-sectors and points', Icon: MapPinned },
        { id: 'incharges' as const, label: 'Incharges', hint: 'Sector and sub-sector incharges', Icon: UserCheck },
      ],
    }] : []),
    ...(isSp ? [{ id: 'instructions' as const, label: 'Duty Passport', hint: 'Duty instructions and passports for zones', Icon: ClipboardList }] : []),
    ...(SHOW_MESSAGES && isSp && !readOnly ? [{ id: 'messages' as const, label: 'Messages', hint: 'Duty passport details as SMS to officers', Icon: MessageSquareText }] : []),
    ...(SHOW_SCAN && (isSp || isOperator) ? [{ id: 'scan' as const, label: 'Scan & Issue', hint: 'Scan ID cards to issue them', Icon: ScanLine }] : []),
  ];
  const [recentlyUpdated, setRecentlyUpdated] = useState(false);

  // Stats
  const [stats, setStats] = useState<PoliceStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(true);

  // Filters
  const [search, setSearch] = useState('');
  const [zoneFilter, setZoneFilter] = useState('');
  const [sectorFilter, setSectorFilter] = useState('');
  const [rankFilter, setRankFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  const [activePrintPass, setActivePrintPass] = useState<PassEntity | null>(null);
  const [autoPrintDirect, setAutoPrintDirect] = useState(false);
  const [activeEditPass, setActiveEditPass] = useState<PassEntity | null>(null);
  const [batch, setBatch] = useState<PassEntity[]>([]);
  const [reprintCursor, setReprintCursor] = useState({ query: '', offset: 0 });
  const [nextReprintCursor, setNextReprintCursor] = useState<typeof reprintCursor | null>(null);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [batchNotice, setBatchNotice] = useState('');
  const [actionError, setActionError] = useState('');
  const [issueTarget, setIssueTarget] = useState<string | null>(null);
  // Bulk issue: how many printed badges match (null = not asked yet), then confirm.
  const [bulkIssueCount, setBulkIssueCount] = useState<number | null>(null);
  const [bulkIssuing, setBulkIssuing] = useState(false);
  // Officers ticked in the directory (kept while paging; cleared when the filters change).
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pickedPrinting, setPickedPrinting] = useState(false);
  // Card sector name for the ticked officers (null = box closed).
  const [cardName, setCardName] = useState<string | null>(null);
  const [cardNameSaving, setCardNameSaving] = useState(false);
  const [addingOfficer, setAddingOfficer] = useState(false);
  const passportPrint = usePassportPrint();
  // Zone / sector logins edit officer details but not the posting (that is done in Duty Points / the Zone Board).
  const isZoneOfficer = user.role === 'BANDOBAST_OFFICER';
  const canEditOfficers = !isOperator || isZoneOfficer;
  const [issuing, setIssuing] = useState(false);

  const debouncedSearch = useDebouncedValue(search);

  const params = new URLSearchParams({
    pass_type: 'POLICE_FORCE',
  });
  if (recentlyUpdated) params.set('sort', 'updated');
  if (debouncedSearch) params.set('search', debouncedSearch);
  if (zoneFilter) params.set('police_zone', zoneFilter);
  if (sectorFilter) params.set('police_sector', sectorFilter);
  if (rankFilter) params.set('police_rank', rankFilter);
  if (districtFilter) params.set('police_district', districtFilter);
  if (statusFilter && statusFilter !== 'ALL') {
    if (statusFilter === 'COLLECTED') {
      params.set('distribution_status', 'COLLECTED');
    } else if (statusFilter === 'ASSIGNED') {
      params.set('distribution_status', 'ASSIGNED');
    } else if (statusFilter === 'PENDING') {
      params.set('distribution_status', 'PENDING_ASSIGNMENT');
    } else if (statusFilter === 'PRINTED') {
      params.set('status', 'PRINTED');
    } else if (statusFilter === 'READY_TO_PRINT') {
      params.set('status', 'READY_TO_PRINT');
    }
  }

  const { passes, loading, error, total, page, pageSize, setPage, refresh } = usePassCollection(
    '/api/passes',
    params.toString()
  );
  const batchOffset = statusFilter === 'PRINTED' && reprintCursor.query === params.toString() ? reprintCursor.offset : 0;

  const fetchStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const res = await fetch('/api/police-force/stats', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      }
    } catch {
      // Ignore
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStats();
  }, [fetchStats]);

  const clearFilters = () => {
    setSearch('');
    setZoneFilter('');
    setSectorFilter('');
    setRankFilter('');
    setDistrictFilter('');
    setStatusFilter('');
  };

  /** When no pass can be printed, says why: officers with a zone but no sector, without a photo, or none unprinted. */
  const whyNothingToPrint = async (batchQuery: URLSearchParams) => {
    const fallback = 'No printable passes match this filter. Check print status, duty assignments and photographs.';
    try {
      const check = new URLSearchParams(batchQuery);
      check.delete('print_batch');
      check.set('offset', '0');
      if (check.get('status') !== 'PRINTED') check.set('status', 'READY_TO_PRINT');
      const response = await fetch(`/api/passes?${check}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.total) return fallback;
      const rows: PassEntity[] = result.passes;
      const noSector = rows.filter(pass => pass.police_zone?.trim() && !pass.police_sector_number?.trim()).length;
      const noZone = rows.filter(pass => !pass.police_zone?.trim()).length;
      const noPhoto = rows.filter(pass => pass.police_sector_number?.trim() && pass.hasPhoto === false).length;
      const parts = [
        noSector && `${noSector} ${noSector === 1 ? 'has' : 'have'} a zone but no sector yet (place them in a sector under Deployment → Duty Points)`,
        noZone && `${noZone} ${noZone === 1 ? 'has' : 'have'} no zone yet`,
        noPhoto && `${noPhoto} ${noPhoto === 1 ? 'needs' : 'need'} a photograph`,
      ].filter(Boolean);
      const seen = rows.length < result.total ? `Of the first ${rows.length} matching officers, ` : `Of ${rows.length} matching officer${rows.length === 1 ? '' : 's'}, `;
      return parts.length ? `Nothing to print. ${seen}${parts.join('; ')}.` : fallback;
    } catch {
      return fallback;
    }
  };

  const loadBatch = async () => {
    setLoadingBatch(true);
    setActionError('');
    setBatchNotice('');
    try {
      const query = new URLSearchParams(params);
      query.set('print_batch', '1');
      query.set('limit', '100');
      query.set('offset', String(batchOffset));
      const response = await fetch(`/api/passes?${query}`, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load the print batch.');
      const records: PassEntity[] = result.passes;
      const details = await fetchPrintDetails(records.map(pass => pass.id));
      const ready = details.filter(pass => !policePrintBlocker(pass));
      if (!ready.length) throw new Error(records.length
        ? 'The matching passes need a zone, sector or photograph before printing.'
        : await whyNothingToPrint(query));
      setBatchNotice(`Badges ${batchOffset + 1}–${batchOffset + records.length} of ${result.total} matching printable passes.` +
        (ready.length < records.length ? ` ${records.length - ready.length} skipped because their assignment or photograph is incomplete.` : ''));
      setNextReprintCursor(statusFilter === 'PRINTED' && batchOffset + records.length < result.total
        ? { query: params.toString(), offset: batchOffset + records.length } : null);
      setBatch(ready);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not prepare the print batch.');
    } finally {
      setLoadingBatch(false);
    }
  };

  const bulkIssueFilters = () => ({
    search: debouncedSearch, police_zone: zoneFilter, police_sector: sectorFilter, police_rank: rankFilter, police_district: districtFilter,
  });
  const bulkIssue = async (dryRun: boolean) => {
    setBulkIssuing(true);
    setActionError('');
    try {
      const response = await fetch('/api/police-force/bulk-issue', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ filters: bulkIssueFilters(), dryRun }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not issue the badges.');
      if (dryRun) {
        setBulkIssueCount(result.count);
      } else {
        setBulkIssueCount(null);
        setBatchNotice(`${result.count.toLocaleString()} badge${result.count === 1 ? '' : 's'} issued.`);
        refresh();
        fetchStats();
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not issue the badges.');
    } finally {
      setBulkIssuing(false);
    }
  };
  // Changing a filter asks again before issuing, and starts a new selection.
  useEffect(() => { setBulkIssueCount(null); setPicked(new Set()); setConfirmDeleteIds(null); },
    [debouncedSearch, zoneFilter, sectorFilter, rankFilter, districtFilter, statusFilter]);

  const togglePicked = (ids: string[], on: boolean) => setPicked(current => {
    const next = new Set(current);
    ids.forEach(id => (on ? next.add(id) : next.delete(id)));
    return next;
  });

  /** Print the ticked officers' ID cards in one batch (those missing a posting or photo are skipped). */
  const printPicked = async () => {
    setPickedPrinting(true);
    setActionError('');
    setBatchNotice('');
    try {
      const ids = [...picked];
      const details = await fetchPrintDetails(ids);
      const ready = details.filter(pass => !policePrintBlocker(pass));
      if (!ready.length) throw new Error('None of the selected officers can be printed yet: each needs a zone, sector and photograph.');
      setBatchNotice(`${ready.length} of ${ids.length} selected badge${ids.length === 1 ? '' : 's'}.` +
        (ready.length < ids.length ? ` ${ids.length - ready.length} skipped because their assignment or photograph is incomplete.` : ''));
      setBatch(ready);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not prepare the selected badges.');
    } finally {
      setPickedPrinting(false);
    }
  };

  /** Set (or clear, with an empty name) the sector text printed on the ticked officers' ID cards. */
  const saveCardName = async (name: string) => {
    setCardNameSaving(true);
    setActionError('');
    try {
      const ids = [...picked];
      const response = await fetch('/api/police-force/card-sector-name', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, name }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not save the card sector name.');
      setCardName(null);
      setBatchNotice(`Card sector name ${name.trim() ? `"${name.trim().toUpperCase()}" set` : 'cleared'} for ${result.updated.toLocaleString()} of ${ids.length.toLocaleString()} selected officer${ids.length === 1 ? '' : 's'}.` +
        (result.updated < ids.length ? ' The others have no sector yet, use a custom "OTHERS" location, or already had it.' : ''));
      refresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save the card sector name.');
    } finally {
      setCardNameSaving(false);
    }
  };

  const deleteOfficers = async (ids: string[]) => {
    setDeleting(true);
    setActionError('');
    try {
      const response = await fetch('/api/police-force/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Could not delete the officers.');
      setConfirmDeleteIds(null);
      togglePicked(ids, false);
      setBatchNotice(`${result.deleted.toLocaleString()} officer record${result.deleted === 1 ? '' : 's'} deleted.`);
      refresh();
      fetchStats();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not delete the officers.');
    } finally {
      setDeleting(false);
    }
  };

  const issueBadge = async () => {
    if (!issueTarget) return;
    setIssuing(true);
    setActionError('');
    try {
      const response = await fetch(`/api/police-force/${issueTarget}/issue`, { method: 'POST' });
      if (!response.ok) throw new Error((await response.json()).error || 'Could not issue the badge.');
      setIssueTarget(null);
      refresh();
      fetchStats();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not issue the badge.');
    } finally {
      setIssuing(false);
    }
  };

  const metrics = [
    { label: 'Total Personnel', value: stats?.total, icon: Users, tone: 'bg-slate-100 text-[#0B2545]' },
    { label: 'Duty assigned', value: stats?.dutyAssigned, icon: ShieldCheck, tone: 'bg-emerald-50 text-emerald-800' },
    { label: 'Duty pending', value: stats?.pendingDuty, icon: Clock, tone: 'bg-rose-50 text-rose-700' },
    { label: 'Passes printed', value: stats?.printed, icon: Printer, tone: 'bg-blue-50 text-blue-800' },
    { label: 'Handed over', value: stats?.collected, icon: CheckCircle2, tone: 'bg-indigo-50 text-indigo-800' },
  ];
  const scope = user.policePrintScope ?? [];
  const availableZones = policeZones().filter(zone => !isOperator || scope.some(item => item.zone === zone.name));
  const zone = availableZones.find(item => item.name === zoneFilter);
  const sectors = zone?.sectors.filter(sector => !isOperator || scope.some(item =>
    item.zone === zone.name && (item.sector === null || item.sector === sector.number),
  )) ?? [];
  const filters = [
    { label: 'Zone', value: zoneFilter, onChange: (value: string) => { setZoneFilter(value); setSectorFilter(''); }, defaultLabel: 'All zones', options: availableZones.map((item) => ({ value: item.name, label: `Zone ${item.number}: ${item.name}` })) },
    { label: 'Sector', value: sectorFilter, onChange: setSectorFilter, disabled: !zone, defaultLabel: 'All sectors', options: sectors.map(item => ({ value: item.number, label: `${item.number} · ${item.name}` })) },
    { label: 'District / unit', value: districtFilter, onChange: setDistrictFilter, defaultLabel: 'All districts / units', searchable: true, options: (stats?.districts ?? []).map(district => ({ value: district, label: district })) },
    { label: 'Rank', value: rankFilter, onChange: setRankFilter, defaultLabel: 'All ranks', searchable: true, options: RANK_GROUPS.map(({ group, component }) => ({ value: group, label: component === 'AR' ? `${group} (AR)` : group })) },
    {
      label: 'Status',
      value: statusFilter,
      onChange: setStatusFilter,
      defaultLabel: 'All statuses',
      options: [
        { value: 'ASSIGNED', label: 'Duty assigned' },
        { value: 'PENDING', label: 'Pending assignment' },
        { value: 'READY_TO_PRINT', label: 'Ready to print' },
        { value: 'PRINTED', label: 'Printed' },
        { value: 'COLLECTED', label: 'Handed over' },
      ],
    },
  ];
  const hasFilters = Boolean(search || zoneFilter || sectorFilter || districtFilter || rankFilter || statusFilter);

  return (
    <div className="min-w-0 space-y-4">
      {readOnly && (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-sm font-semibold text-amber-950">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          &ldquo;{project?.name}&rdquo; is completed: read only. {isSp ? 'Reopen it in Projects to make changes.' : ''}
        </p>
      )}
      {activeTab === 'dashboard' && <OperationsHeader title="Police Bandobusth Force Deployment" description={isOperator ? 'Print and issue badges for your assigned zones and sectors.' : 'Personnel directory, duty assignments and pass distribution.'} />}

      {/* The force counts are left out where they would repeat the dashboard or are not needed (Deployment). */}
      {!NO_COUNT_TILES.includes(activeTab) && <dl aria-label="Police force activity" className="grid grid-cols-2 gap-2.5 min-[460px]:grid-cols-3 md:grid-cols-5">
        {metrics.map(({ label, value, icon: Icon, tone }) => (
          <div key={label} className="operations-metric">
            <div className="min-w-0">
              <dt className="text-sm font-medium text-slate-600">{label}</dt>
              <dd className="mt-0.5 text-2xl font-semibold leading-none tabular-nums text-[#0B2545]">
                {value?.toLocaleString() ?? (statsLoading ? '…' : '—')}
              </dd>
            </div>
            <Icon aria-hidden="true" className={`size-7 shrink-0 rounded-full p-1.5 lg:size-8 ${tone}`} />
          </div>
        ))}
      </dl>}

      {!embeddedTab && <SectionSidebar title="Police Force" storageKey="section-menu" sections={sections} active={activeTab} onChange={setActiveTab} />}
      <div>
      <div className="min-w-0 space-y-4">

      {!isOperator && activeTab === 'import' && (
        <WaveImportCenter
          onSuccess={() => {
            clearFilters();
            setPage(0);
            setRecentlyUpdated(true);
            fetchStats();
            refresh();
          }}
          onViewDirectory={() => setActiveTab('directory')}
        />
      )}

      {isSp && activeTab === 'dashboard' && <PoliceDashboard />}

      {isSp && activeTab === 'points' && <PointAssignmentPortal embedded />}

      {isSp && activeTab === 'instructions' && <InstructionsManager />}

      {isSp && activeTab === 'incharges' && <InchargePanel />}

      {(isSp || embeddedTab === 'print') && activeTab === 'print' && <PrintTeamPortal passType="POLICE_FORCE" embedded />}

      {(isSp || isOperator) && activeTab === 'scan' && <ScanIssuePanel />}

      {isSp && activeTab === 'export' && <PoliceExportPanel knownDistricts={stats?.districts ?? []} />}

      {SHOW_MESSAGES && isSp && activeTab === 'messages' && <MessagingPanel knownDistricts={stats?.districts ?? []} />}

      {isSp && activeTab === 'selection' && (
        <OfficerSelectionPanel knownDistricts={stats?.districts ?? []} onAllotted={() => { fetchStats(); refresh(); }} />
      )}

      {activeTab === 'directory' && (
        <section aria-label="Force directory" className="operations-panel operations-enter overflow-hidden">
          <div className="space-y-3 border-b border-slate-200 p-3 sm:p-4">
            <div className="flex items-center gap-2">
              <label className="relative block min-w-0 flex-1">
                <span className="sr-only">Search police officers</span>
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, ID, rank, mobile or sector"
                  className="operations-input pl-9 pr-3"
                />
              </label>
              {hasFilters && (
                <PillButton type="button" variant="outline" size="sm" className="shrink-0 whitespace-nowrap" onClick={clearFilters}>
                  Clear filters
                </PillButton>
              )}
            </div>

            <div role="group" aria-label="Officer filters" className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-[1.25fr_1.25fr_1.2fr_0.8fr_1fr]">
              {filters.map(({ label, value, onChange, defaultLabel, searchable, disabled, options }) => (
                <div key={label} className="min-w-0 space-y-1">
                  <span aria-hidden="true" className="block pl-2 text-xs font-semibold text-slate-600">{label}</span>
                  <CustomSelect
                    ariaLabel={label}
                    value={value}
                    onChange={onChange}
                    searchable={searchable}
                    disabled={disabled}
                    options={[{ value: '', label: defaultLabel }, ...options]}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Directory actions: count and New officer on the left, bulk actions for the filtered list on the right. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 bg-slate-50/60 px-3 py-2.5">
            <p className="text-sm text-slate-700" aria-live="polite">
              <span className="font-semibold tabular-nums text-police-navy">{loading ? '…' : total.toLocaleString()}</span>
              {' '}officer{total === 1 ? '' : 's'} match{total === 1 ? 'es' : ''}
            </p>
            {isSp && !readOnly && (
              <PillButton variant="primary" size="sm" icon={<UserPlus className="size-3.5" />} onClick={() => setAddingOfficer(true)}
                title="Add one officer by hand">New officer</PillButton>
            )}
            <div role="group" aria-label="Bulk actions for the filtered officers" className="ml-auto flex flex-wrap items-center gap-1.5">
              <span className="mr-0.5 hidden text-[11px] font-bold uppercase tracking-wide text-slate-500 sm:inline">Bulk</span>
              <PillButton variant="crimson" size="sm"
                disabled={loading || loadingBatch || search.trim() !== debouncedSearch || ['PENDING', 'COLLECTED'].includes(statusFilter)}
                title={['PENDING', 'COLLECTED'].includes(statusFilter)
                  ? 'Choose another status: badges pending a posting or already handed over are not printed in bulk.'
                  : statusFilter === 'PRINTED' ? 'Reprint the matching printed badges, 100 at a time.' : 'Print the matching badges that are ready to print, 100 at a time.'}
                icon={<Printer className="size-3.5" />} onClick={loadBatch}>
                {loadingBatch ? 'Preparing…' : batchOffset ? 'Print next 100' : statusFilter === 'PRINTED' ? 'Reprint badges' : 'Print badges'}
              </PillButton>
              {batchOffset > 0 && (
                <PillButton variant="ghost" size="sm" disabled={loadingBatch} onClick={() => setReprintCursor({ query: '', offset: 0 })}>
                  Start again
                </PillButton>
              )}
              {!readOnly && (
                <PillButton variant="outline" size="sm" disabled={loading || bulkIssuing || search.trim() !== debouncedSearch}
                  icon={<CheckCircle2 className="size-3.5" />} onClick={() => void bulkIssue(true)}
                  title="Hand over every printed badge that matches these filters (asks first).">
                  {bulkIssuing && bulkIssueCount === null ? 'Counting…' : 'Issue badges'}
                </PillButton>
              )}
            </div>
          </div>
          {bulkIssueCount !== null && (
            <div role="alertdialog" aria-label="Confirm bulk issue"
              className={`flex flex-wrap items-center justify-between gap-3 border-b px-3 py-2.5 text-xs ${bulkIssueCount ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
              <p>
                {bulkIssueCount
                  ? <><span className="font-semibold">Issue {bulkIssueCount.toLocaleString()} printed badge{bulkIssueCount === 1 ? '' : 's'}</span> matching these filters? They are marked handed over to the officers, by you, now.{bulkIssueCount > 5000 ? ' The first 5,000 are issued; run it again for the rest.' : ''}</>
                  : 'No printed badges waiting to be issued match these filters. Print them first; badges already issued are left out.'}
              </p>
              <div className="flex gap-2">
                <PillButton type="button" size="sm" variant="ghost" disabled={bulkIssuing} onClick={() => setBulkIssueCount(null)}>{bulkIssueCount ? 'Cancel' : 'Close'}</PillButton>
                {bulkIssueCount > 0 && (
                  <PillButton type="button" size="sm" variant="success" disabled={bulkIssuing} icon={<CheckCircle2 className="size-3.5" />}
                    onClick={() => void bulkIssue(false)}>{bulkIssuing ? 'Issuing…' : `Yes, issue ${bulkIssueCount.toLocaleString()}`}</PillButton>
                )}
              </div>
            </div>
          )}
          {picked.size > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-b border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-950" aria-label="Selected officers">
              <span className="font-semibold">{picked.size.toLocaleString()} selected</span>
              <PillButton size="sm" variant="crimson" disabled={pickedPrinting || deleting} icon={<Printer className="size-3.5" />} onClick={() => void printPicked()}>
                {pickedPrinting ? 'Preparing…' : `Print selected (${picked.size})`}
              </PillButton>
              {!readOnly && (
                <PillButton size="sm" variant="outline" disabled={cardNameSaving} onClick={() => setCardName(cardName === null ? '' : null)}>
                  Card sector name
                </PillButton>
              )}
              {isSp && !readOnly && (
                <PillButton size="sm" variant="outline" className="!border-rose-300 !text-rose-700 hover:!bg-rose-50" disabled={deleting}
                  icon={<Trash2 className="size-3.5" />} onClick={() => setConfirmDeleteIds([...picked])}>Delete selected</PillButton>
              )}
              <PillButton size="sm" variant="ghost" onClick={() => { setPicked(new Set()); setConfirmDeleteIds(null); }}>Clear selection</PillButton>
            </div>
          )}
          {cardName !== null && picked.size > 0 && (
            <form className="flex flex-wrap items-end gap-2 border-b border-sky-200 bg-white px-3 py-2.5 text-xs"
              onSubmit={event => { event.preventDefault(); if (cardName.trim()) void saveCardName(cardName); }}>
              <label className="min-w-0 flex-1 space-y-1">
                <span className="block font-semibold text-slate-700">Sector name printed on the {picked.size.toLocaleString()} selected ID card{picked.size === 1 ? '' : 's'}</span>
                <input autoFocus value={cardName} maxLength={120} disabled={cardNameSaving} onChange={event => setCardName(event.target.value)}
                  placeholder="e.g. IISER SUB CONTROL" className="operations-input px-3.5 uppercase placeholder:normal-case" />
              </label>
              <PillButton type="submit" size="sm" disabled={cardNameSaving || !cardName.trim()}>{cardNameSaving ? 'Saving…' : 'Save'}</PillButton>
              <PillButton type="button" size="sm" variant="outline" disabled={cardNameSaving} onClick={() => void saveCardName('')}>Clear (use scheme name)</PillButton>
              <PillButton type="button" size="sm" variant="ghost" disabled={cardNameSaving} onClick={() => setCardName(null)}>Cancel</PillButton>
              <p className="basis-full text-slate-600">Only the sector text on the card changes; zone, sector and postings stay the same.</p>
            </form>
          )}
          {confirmDeleteIds && (
            <div role="alertdialog" aria-label="Confirm deleting officers" className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900">
              <p>
                <span className="font-semibold">
                  Delete {confirmDeleteIds.length === 1
                    ? (passes.find(pass => pass.id === confirmDeleteIds[0])?.full_name ?? '1 officer')
                    : `${confirmDeleteIds.length.toLocaleString()} officers`} permanently?
                </span> Their records, postings, Incharge and Local Officer allotments are removed and their ID cards stop verifying.
                The audit log keeps their pass numbers. This cannot be undone.
              </p>
              <div className="flex gap-2">
                <PillButton size="sm" variant="ghost" disabled={deleting} onClick={() => setConfirmDeleteIds(null)}>Cancel</PillButton>
                <PillButton size="sm" variant="danger" disabled={deleting} icon={<Trash2 className="size-3.5" />}
                  onClick={() => void deleteOfficers(confirmDeleteIds)}>{deleting ? 'Deleting…' : 'Yes, delete'}</PillButton>
              </div>
            </div>
          )}
          {actionError && <p role="alert" className="px-3 py-2 text-sm text-rose-800">{actionError}</p>}
          {batchNotice && !batch.length && <p role="status" className="px-3 py-2 text-sm text-emerald-800">{batchNotice}</p>}
          <div role="region" aria-label="Officer records" tabIndex={0} className="overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#8B1A1A]">
            <table className="w-full min-w-[670px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
                  <th scope="col" className="w-8 px-2 py-2.5">
                    <input type="checkbox" aria-label="Select all officers on this page" className="size-4 accent-police-crimson"
                      checked={passes.length > 0 && passes.every(pass => picked.has(pass.id))} disabled={!passes.length}
                      onChange={event => togglePicked(passes.map(pass => pass.id), event.target.checked)} />
                  </th>
                  <th scope="col" className="px-2 py-2.5 font-semibold xl:px-3">Pass &amp; Police ID</th>
                  <th scope="col" className="px-2 py-2.5 font-semibold xl:px-3">Officer Details</th>
                  <th scope="col" className="px-2 py-2.5 font-semibold xl:px-3">Unit / District</th>
                  <th scope="col" className="px-2 py-2.5 font-semibold xl:px-3">Zone &amp; sector</th>
                  <th scope="col" className="px-2 py-2.5 font-semibold xl:px-3">Duty status</th>
                  <th scope="col" className="whitespace-nowrap px-2 py-2.5 font-semibold xl:px-3">Print status</th>
                  <th scope="col" className="px-2 py-2.5 font-semibold xl:px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400 font-bold">
                      Loading police force records…
                    </td>
                  </tr>
                ) : error ? (
                  <tr><td colSpan={8}><CollectionFeedback loading={false} error={error} onRetry={refresh} /></td></tr>
                ) : passes.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-12 text-center text-slate-400 font-bold">
                      No matching police officers found.
                    </td>
                  </tr>
                ) : (
                  passes.map((pass) => {
                    const isCollected =
                      pass.distribution_status === 'COLLECTED' || Boolean(pass.collected_by_officer);
                    const hasPrinted = pass.printed_count > 0 || Boolean(pass.last_printed_at) || pass.status === 'PRINTED';

                    return (
                      <tr key={pass.id} className={`transition-colors duration-200 ${picked.has(pass.id) ? 'bg-sky-50/60' : 'hover:bg-slate-50'}`}>
                        <td className="px-2 py-2.5 align-top">
                          <input type="checkbox" aria-label={`Select ${pass.full_name}`} className="size-4 accent-police-crimson"
                            checked={picked.has(pass.id)} onChange={event => togglePicked([pass.id], event.target.checked)} />
                        </td>
                        {/* Pass & Police ID */}
                        <td className="px-2 py-2.5 align-top xl:px-3">
                          <span className="block text-xs font-semibold tabular-nums text-[#0B2545]">
                            {pass.pass_number}
                          </span>
                          <span className="block text-xs tabular-nums text-slate-600">
                            ID: {pass.police_id_number || 'Pending'}
                          </span>
                        </td>

                        {/* Officer Details */}
                        <td className="px-2 py-2.5 align-top xl:px-3">
                          <span className="block font-semibold leading-snug text-slate-900">
                            {pass.full_name}
                          </span>
                          <span className="text-[11px] font-bold text-[#8B1A1A]">
                            {displayRank(pass.rank || pass.designation_or_trade) || 'PC'}
                          </span>
                          <span className="block text-xs tabular-nums text-slate-600">
                            {pass.mobile_number}
                          </span>
                        </td>

                        {/* Unit / District */}
                        <td className="px-2 py-2.5 align-top xl:px-3">
                          <span className="block text-xs font-medium text-slate-800">
                            {pass.police_unit_district?.trim() || pass.institution_other?.trim() || 'Tirupati'}
                          </span>
                        </td>

                        {/* Bandobusth Zone & Sector */}
                        <td className="px-2 py-2.5 align-top xl:px-3">
                          {pass.police_zone ? (
                            <div className="space-y-0.5">
                              <span className="font-extrabold text-[#0B2545] block text-[11px]">
                                {pass.police_zone}
                              </span>
                              {pass.police_sector_number?.trim() ? (
                                <span className="font-bold text-[#8B1A1A] block text-[10.5px]">
                                  {pass.police_sector_number}{' '}
                                  {pass.police_sector_name ? `· ${pass.police_sector_name}` : ''}
                                </span>
                              ) : (
                                <span className="block text-[10.5px] font-semibold text-amber-800">No sector yet: needed to print the ID card</span>
                              )}
                              {pass.police_point_name && (
                                <span className="block text-[10.5px] text-slate-600">Point: {pass.police_point_name}</span>
                              )}
                              {pass.security_component && (
                                <span className="inline-block px-2 py-0.5 rounded-full bg-slate-100 text-[9.5px] font-bold text-slate-700">
                                  {pass.security_component}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 text-[10px] font-bold border border-rose-200">
                              Zone Unassigned
                            </span>
                          )}
                        </td>

                        {/* Status */}
                        <td className="px-2 py-2.5 align-top xl:px-3">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                              isCollected
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : pass.police_zone && !pass.police_sector_number?.trim()
                                ? 'bg-amber-50 text-amber-800 border-amber-300'
                                : pass.police_zone
                                ? 'bg-rose-50 text-rose-700 border-rose-300'
                                : 'bg-slate-100 text-slate-700 border-slate-300'
                            }`}
                          >
                            {isCollected
                              ? 'Handed Over'
                              : pass.police_zone && !pass.police_sector_number?.trim()
                              ? 'Sector pending'
                              : pass.police_zone
                              ? 'Assigned'
                              : 'Pending Zone'}
                          </span>
                        </td>

                        <td className="px-2 py-2.5 align-top xl:px-3">
                          <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold ${hasPrinted
                            ? 'border-blue-200 bg-blue-50 text-blue-800'
                            : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                            {hasPrinted ? 'Printed' : 'Not printed'}
                          </span>
                        </td>

                        {/* Actions */}
                        <td className="px-2 py-2.5 align-top xl:px-3 text-right">
                          {issueTarget === pass.id ? (
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <PillButton size="sm" variant="crimson" disabled={issuing} onClick={issueBadge}>Confirm issue</PillButton>
                              <PillButton size="sm" variant="outline" disabled={issuing} onClick={() => setIssueTarget(null)}>Cancel</PillButton>
                            </div>
                          ) : (
                            <ActionsMenu text="Actions" label={`Actions for ${pass.full_name}`} items={[
                              { label: 'View ID card', icon: <Eye aria-hidden="true" className="size-4 text-slate-500" />,
                                onSelect: () => { setAutoPrintDirect(false); setActivePrintPass(pass); } },
                              ...(canEditOfficers && !readOnly ? [{ label: 'Edit officer', icon: <Edit2 aria-hidden="true" className="size-4 text-blue-600" />,
                                onSelect: () => setActiveEditPass(pass) }] : []),
                              { label: 'Print ID card', icon: <Printer aria-hidden="true" className="size-4 text-police-crimson" />,
                                onSelect: () => { setAutoPrintDirect(true); setActivePrintPass(pass); } },
                              ...(isSp || isZoneOfficer ? [{ label: 'Print duty passport', icon: <BookOpen aria-hidden="true" className="size-4 text-police-crimson" />,
                                onSelect: () => void passportPrint.start(pass.id, Boolean(pass.police_zone && pass.police_sector_number)) }] : []),
                              ...(!isCollected && pass.status === 'PRINTED' && pass.printed_count > 0 && !readOnly
                                ? [{ label: 'Issue (hand over)', icon: <CheckCircle2 aria-hidden="true" className="size-4 text-emerald-600" />, onSelect: () => setIssueTarget(pass.id) }] : []),
                              ...(isSp && !readOnly ? [{ label: 'Delete officer', icon: <Trash2 aria-hidden="true" className="size-4" />,
                                onSelect: () => setConfirmDeleteIds([pass.id]), danger: true }] : []),
                            ]} />
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-3 py-2.5 text-xs">
            <span className="text-slate-500 font-medium">
              Showing {passes.length} of {total.toLocaleString()} officers
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page === 0}
                onClick={() => setPage(page - 1)}
                className="operations-action min-h-8 border border-slate-200 px-2.5 font-semibold text-slate-700 enabled:hover:bg-slate-100 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="px-2 font-bold text-slate-600">Page {page + 1}</span>
              <button
                type="button"
                disabled={(page + 1) * pageSize >= total}
                onClick={() => setPage(page + 1)}
                className="operations-action min-h-8 border border-slate-200 px-2.5 font-semibold text-slate-700 enabled:hover:bg-slate-100 disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </section>
      )}

      </div>
      </div>

      {/* Print & View Preview Modal for Police Duty ID Card */}
      {activePrintPass && (
        <SingleCardPrintModal
          isOpen={!activeEditPass}
          pass={activePrintPass}
          autoPrint={autoPrintDirect}
          previewOnly={!autoPrintDirect}
          canEditPoliceAssignment={!isOperator}
          onEdit={isOperator ? undefined : (pass) => {
            setAutoPrintDirect(false);
            setActivePrintPass(pass);
            setActiveEditPass(pass);
          }}
          onClose={() => {
            setActivePrintPass(null);
            setAutoPrintDirect(false);
          }}
          onPrintCompleted={() => {
            setActivePrintPass(null);
            setAutoPrintDirect(false);
            fetchStats();
            refresh();
          }}
        />
      )}

      {batch.length > 0 && (
        <BatchPrintModal police selectedPasses={batch} isOpen notice={batchNotice} onClose={() => setBatch([])}
          onBatchPrinted={() => {
            setReprintCursor(nextReprintCursor ?? { query: '', offset: 0 });
            setBatchNotice('');
            refresh();
            fetchStats();
          }} />
      )}

      {passportPrint.panel}

      {/* New officer (empty form) */}
      {addingOfficer && (
        <PoliceOfficerEditModal
          isOpen={addingOfficer}
          createNew
          pass={null}
          onClose={() => setAddingOfficer(false)}
          onUpdated={() => undefined}
          onCreated={message => {
            setAddingOfficer(false);
            setActionError('');
            setBatchNotice(message);
            setRecentlyUpdated(true);
            refresh();
            fetchStats();
          }}
        />
      )}

      {/* Edit Police Officer Modal */}
      {activeEditPass && (
        <PoliceOfficerEditModal
          isOpen={Boolean(activeEditPass)}
          pass={activeEditPass}
          postingEditable={!isZoneOfficer}
          onClose={() => setActiveEditPass(null)}
          onDeleted={user.role === 'ADMIN' ? id => {
            setActivePrintPass(pass => pass?.id === id ? null : pass);
            refresh();
            fetchStats();
          } : undefined}
          onUpdated={(updated) => {
            setActivePrintPass((pass) => pass?.id === updated.id ? updated : pass);
            setActiveEditPass(null);
            fetchStats();
            refresh();
          }}
        />
      )}
    </div>
  );
};
