'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookUser, CheckCircle2, Clock, FileDown, FileSpreadsheet, MapPin, Printer, Upload, Users } from 'lucide-react';
import { SectionSidebar, type SidebarEntry } from '../common/SectionSidebar';
import { OperationsHeader } from '../common/OperationsHeader';
import { CustomSelect, type CustomSelectOption } from '../common/CustomSelect';
import { PillButton } from '../common/PillButton';
import { useOptionalScheme } from '../projects/SchemeProvider';
import { useDepartments } from './useDepartments';
import { useDutyPointOptions } from './PostingPicker';
import { DepartmentStaffDirectory } from './DepartmentStaffDirectory';
import { DepartmentStaffImport } from './DepartmentStaffImport';
import { DepartmentCardPrint } from './DepartmentCardPrint';

type Section = 'directory' | 'import' | 'print' | 'export';
interface Summary { total: number; posted: number; printed: number; byDepartment: { department: string; count: number }[] }

/** Department and posting filters shared by the Print and Export sections. */
function useStaffFilters(pointOptions?: CustomSelectOption[]) {
  const [department, setDepartment] = useState('');
  const [point, setPoint] = useState('');
  const [posting, setPosting] = useState('');
  const hasDutyPointFilter = pointOptions !== undefined;
  const filters = useMemo(() => Object.fromEntries(Object.entries({ department, point: hasDutyPointFilter ? point : '', posting }).filter(([, value]) => value)) as Record<string, string>,
    [department, point, posting, hasDutyPointFilter]);
  const controls = (departments: string[]) => (
    <div className={`grid gap-2 ${hasDutyPointFilter ? 'sm:grid-cols-[1fr_1.6fr_1fr]' : 'sm:grid-cols-2'}`}>
      {[
        { label: 'Department', value: department, onChange: setDepartment, all: 'All departments', options: departments.map(item => ({ value: item, label: item })) },
        ...(pointOptions ? [{ label: 'Duty point', value: point, onChange: setPoint, all: 'All duty points', options: pointOptions }] : []),
        { label: 'Allotted', value: posting, onChange: setPosting, all: 'Allotted or not', options: [{ value: 'POSTED', label: 'On a duty point' }, { value: 'NOT_POSTED', label: 'No duty point yet' }] },
      ].map(item => (
        <div key={item.label} className="min-w-0 space-y-1">
          <span aria-hidden="true" className="block pl-2 text-xs font-semibold text-slate-600">{item.label}</span>
          <CustomSelect ariaLabel={item.label} value={item.value} onChange={item.onChange} searchable
            options={[{ value: '', label: item.all }, ...item.options]} />
        </div>
      ))}
    </div>
  );
  return { filters, controls };
}

/** Departments tab (SP only): staff of other departments, separate from the police force and the scheme. */
export function DepartmentStaffPortal() {
  const readOnly = useOptionalScheme()?.readOnly ?? false;
  const [section, setSection] = useState<Section>('directory');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [refresh, setRefresh] = useState(0);
  const pointOptions = useDutyPointOptions();
  const print = useStaffFilters(pointOptions);
  const exporter = useStaffFilters();
  const [printing, setPrinting] = useState<Record<string, string> | null>(null);
  const [printNotice, setPrintNotice] = useState('');

  const loadSummary = useCallback(async () => {
    const response = await fetch('/api/department-staff?summary=1&limit=1', { cache: 'no-store' }).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (response?.ok && data?.summary) setSummary(data.summary);
  }, []);
  useEffect(() => { void loadSummary(); }, [loadSummary, refresh]);
  const changed = () => setRefresh(value => value + 1);
  const departments = useDepartments().all;

  const sections: SidebarEntry<Section>[] = [
    { id: 'directory', label: 'Directory', hint: 'Staff, postings and ID cards', Icon: BookUser },
    ...(readOnly ? [] : [{ id: 'import' as const, label: 'Import', hint: 'Bulk upload', Icon: Upload }]),
    { id: 'print', label: 'Print ID cards', hint: 'By department or posting', Icon: Printer },
    { id: 'export', label: 'Export', hint: 'Excel download, abstract', Icon: FileDown },
  ];
  const tiles = [
    { label: 'Department staff', value: summary?.total, Icon: Users, tone: 'bg-slate-100 text-[#0B2545]' },
    { label: 'On a duty point', value: summary?.posted, Icon: MapPin, tone: 'bg-emerald-50 text-emerald-800' },
    { label: 'No duty point yet', value: summary ? summary.total - summary.posted : undefined, Icon: Clock, tone: 'bg-amber-50 text-amber-800' },
    { label: 'ID cards printed', value: summary?.printed, Icon: CheckCircle2, tone: 'bg-blue-50 text-blue-800' },
  ];

  return (
    <div className="min-w-0 space-y-4">
      <OperationsHeader title="Other Departments" description="Staff of other departments on bandobast duty. Kept apart from the police force and never counted in the scheme strength." />
      <dl aria-label="Department staff counts" className="grid grid-cols-2 gap-2.5 md:grid-cols-4">
        {tiles.map(({ label, value, Icon, tone }) => (
          <div key={label} className="operations-metric">
            <div className="min-w-0">
              <dt className="text-sm font-medium text-slate-600">{label}</dt>
              <dd className="mt-0.5 text-2xl font-semibold leading-none tabular-nums text-[#0B2545]">{value?.toLocaleString() ?? '…'}</dd>
            </div>
            <Icon aria-hidden="true" className={`size-7 shrink-0 rounded-full p-1.5 lg:size-8 ${tone}`} />
          </div>
        ))}
      </dl>

      <SectionSidebar title="Departments" storageKey="department-section-menu" sections={sections} active={section} onChange={setSection} />

      {section === 'directory' && <DepartmentStaffDirectory readOnly={readOnly} onChanged={changed} />}
      {section === 'import' && !readOnly && <DepartmentStaffImport onImported={changed} />}
      {section === 'print' && (
        <section aria-label="Print department staff ID cards" className="operations-panel operations-enter space-y-3 p-4">
          <div>
            <h3 className="text-base font-semibold text-police-navy">Print ID cards</h3>
            <p className="text-xs text-slate-600">Choose who to print (up to 500 at a time), then print on the 80 × 120 mm card stock used for police ID cards. To pick individuals, tick them in the Directory.</p>
          </div>
          {print.controls(departments)}
          <div className="flex flex-wrap items-center gap-2">
            <PillButton type="button" variant="crimson" icon={<Printer className="size-4" />} onClick={() => setPrinting({ ...print.filters, status: 'READY_TO_PRINT' })}>Print cards not printed yet</PillButton>
            <PillButton type="button" variant="outline" icon={<Printer className="size-4" />} onClick={() => setPrinting({ ...print.filters })}>Print all matching (reprint)</PillButton>
          </div>
          {printNotice && <p role="status" className="text-sm text-emerald-800">{printNotice}</p>}
          {printing && <DepartmentCardPrint filters={printing} readOnly={readOnly} onClose={() => setPrinting(null)}
            onEdited={message => { setPrintNotice(message); changed(); }}
            onPrinted={count => { setPrintNotice(`${count} ID card${count === 1 ? '' : 's'} recorded as printed.`); changed(); }} />}
        </section>
      )}
      {section === 'export' && (
        <section aria-label="Export department staff" className="operations-panel operations-enter space-y-3 p-4">
          <div>
            <h3 className="text-base font-semibold text-police-navy">Export</h3>
            <p className="text-xs text-slate-600">Download staff and their duty points, grouped by department.</p>
          </div>
          {exporter.controls(departments)}
          <a href={`/api/department-staff/export?${new URLSearchParams(exporter.filters)}`}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-police-crimson px-4 text-sm font-semibold text-white shadow-sm hover:bg-police-crimsonLight">
            <FileDown aria-hidden="true" className="size-4" /> Download Excel
          </a>
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div>
              <h4 className="text-sm font-semibold text-police-navy">Department-wise abstract</h4>
              <p className="text-xs text-slate-600">One row per department: staff, on a duty point, ID cards printed and not printed, with totals.</p>
            </div>
            <a href="/api/department-staff/abstract"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50">
              <FileSpreadsheet aria-hidden="true" className="size-4" /> Download abstract (Excel)
            </a>
          </div>
        </section>
      )}
    </div>
  );
}
