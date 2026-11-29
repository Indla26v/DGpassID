'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookUser, ClipboardList, FileDown, LayoutGrid, MapPinned, PenTool, Printer, Users } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { SectionSidebar, type SidebarEntry } from '../common/SectionSidebar';
import { PoliceForcePortal } from '../police/PoliceForcePortal';
import { policeZones } from '@/core/domain/police-zones';
import { ZoneBoard } from './ZoneBoard';
import { PointAssignmentPortal } from './PointAssignmentPortal';
import { PoliceExportPanel } from '../police/PoliceExportPanel';
import { InstructionsBoard } from './InstructionsBoard';
import { ScanIssuePanel } from '../police/ScanIssuePanel';
import { AuthoritySignaturePortal } from '../admin/AuthoritySignaturePortal';

type ZoneSection = 'board' | 'directory' | 'print' | 'instructions' | 'points' | 'scan' | 'export' | 'signature';

const baseSections: SidebarEntry<ZoneSection>[] = [
  { id: 'board', label: 'Zone Board', hint: 'Sectors, sub-sectors, allotted', Icon: LayoutGrid },
  // The same Directory and Print Queue as the SP's, limited to this login's zones, sectors and sub-sectors.
  {
    group: 'force', label: 'Bandobast Force', hint: 'Your officers: directory and print queue', Icon: Users,
    items: [
      { id: 'directory', label: 'Directory', hint: 'Your officers, print and issue', Icon: BookUser },
      { id: 'print', label: 'Print Queue', hint: 'ID cards for your officers', Icon: Printer },
    ],
  },
  { id: 'points', label: 'Duty Points', hint: 'Place officers on points', Icon: MapPinned },
  { id: 'instructions', label: 'Duty Passport', hint: 'Duty instructions and passports', Icon: ClipboardList },
  // Scan & Issue is hidden from the menu for now (cards can still be issued from the Directory).
  { id: 'export', label: 'Export', hint: 'Download your officer list', Icon: FileDown },
  { id: 'signature', label: 'Authority Signature', hint: 'Signs your officers’ passports and ID cards', Icon: PenTool },
];

/** Police Force area for a zone / sector officer, limited to the zones and sectors assigned to them. */
export function ZoneOfficerPortal() {
  const { user } = useAuth();
  const scope = useMemo(() => user.policePrintScope ?? [], [user.policePrintScope]);
  const [active, setActive] = useState<ZoneSection>('board');
  // Number of instructions sent to this area, shown in the menu.
  const [instructionCount, setInstructionCount] = useState<number | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/deployment/instructions', { cache: 'no-store', signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(data => { if (data) setInstructionCount(data.instructions.length); })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);
  const onInstructionCount = useCallback((count: number) => setInstructionCount(count), []);
  const sections = baseSections.map(section => 'id' in section && section.id === 'instructions' && instructionCount
    ? { ...section, hint: `${instructionCount} for your area` }
    : section);
  const area = scope.map(item => {
    const zone = policeZones().find(candidate => candidate.name === item.zone);
    return `Zone ${zone?.number ?? ''} ${item.zone}${item.sector ? ` · ${item.sector}` : ' (whole zone)'}${item.subSector ? ` · ${item.subSector}` : ''}`;
  }).join(', ');

  return (
    <div className="min-w-0 space-y-4">
      {/* "Your area" only on the Zone Board; the other sections start straight with their content. */}
      {active === 'board' && <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-2xl border border-orange-200 bg-orange-50 px-3.5 py-2 text-sm text-slate-800">
        <span className="font-bold text-police-crimson">Your area</span>
        {area ? scope.map(item => {
          const zoneNo = policeZones().find(candidate => candidate.name === item.zone)?.number;
          return (
            <span key={`${item.zone}|${item.sector ?? ''}|${item.subSector ?? ''}`} className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-slate-700 ring-1 ring-orange-200">
              Zone {zoneNo ?? ''} {item.zone}{item.sector ? ` · ${item.sector}` : ' · whole zone'}{item.subSector ? ` · ${item.subSector}` : ''}
            </span>
          );
        }) : <span className="text-slate-600">No zone or sector is assigned to your account yet.</span>}
      </div>}
      <SectionSidebar title="Police Force" storageKey="section-menu" sections={sections} active={active} onChange={setActive} />
      {active === 'board' && <ZoneBoard />}
      {active === 'directory' && <PoliceForcePortal key="directory" embeddedTab="directory" />}
      {active === 'print' && <PoliceForcePortal key="print" embeddedTab="print" />}
      {active === 'instructions' && <InstructionsBoard onCount={onInstructionCount} scope={scope} userEmail={user.email} />}
      {active === 'points' && <PointAssignmentPortal embedded />}
      {active === 'scan' && <ScanIssuePanel />}
      {active === 'export' && <PoliceExportPanel knownDistricts={[]} scope={scope} />}
      {active === 'signature' && <AuthoritySignaturePortal mode="zone" />}
    </div>
  );
}
