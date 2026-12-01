'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, Building2, Camera, Save, Upload, User, X } from 'lucide-react';
import { useDialog } from '../common/useDialog';
import { PillButton } from '../common/PillButton';
import { CameraCaptureModal } from '../common/CameraCaptureModal';
import { PrintablePoliceDutyCard } from '../badges/PrintablePoliceDutyCard';
import { STAFF_DUTY_POINT_MAX_LENGTH, staffCardPass, staffDepartmentLine, type DepartmentStaff, type DepartmentStaffAuthority } from '@/core/domain/department-staff';
import { useDepartments } from './useDepartments';
import { formatPhotoUrl } from '@/lib/identity-validation';
import { readPolicePersonnelPhoto } from '@/lib/police-personnel-import';

const input = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-900 transition hover:bg-slate-100/60 focus:border-[#0B2545] focus:bg-white focus:outline-hidden focus:ring-1 focus:ring-[#0B2545]';
const label = 'block text-[11px] font-bold text-slate-700';

/** New / Edit department staff, with a live Duty ID card preview. `staff` null = new record. */
export function DepartmentStaffForm({ staff, onClose, onSaved }: {
  staff: DepartmentStaff | null;
  onClose: () => void;
  onSaved: (message: string, updated?: DepartmentStaff) => void;
}) {
  const isNew = !staff;
  const departmentList = useDepartments().all;
  const dialogRef = useDialog(true, onClose);
  const [fullName, setFullName] = useState(staff?.full_name ?? '');
  const [department, setDepartment] = useState(staff?.department ?? '');
  const [district, setDistrict] = useState(staff?.district ?? '');
  const [office, setOffice] = useState(staff?.office ?? '');
  const [designation, setDesignation] = useState(staff?.designation ?? '');
  const [employeeId, setEmployeeId] = useState(staff?.employee_id ?? '');
  const [mobile, setMobile] = useState(staff?.mobile_number ?? '');
  const [aadhaar, setAadhaar] = useState(staff?.govt_id_number ?? '');
  const [photo, setPhoto] = useState<string | null>(staff?.photo_url ?? null);
  const originalDutyPoint = staff?.police_point_name?.trim().replace(/\s+/g, ' ') ?? '';
  const [dutyPoint, setDutyPoint] = useState(originalDutyPoint);
  const [camera, setCamera] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [authority, setAuthority] = useState<DepartmentStaffAuthority>({});
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/department-staff/cards', { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const config: DepartmentStaffAuthority = await response.json();
        if (!controller.signal.aborted) setAuthority(config);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const pointText = dutyPoint.trim().replace(/\s+/g, ' ');
  const preview = useMemo(() => staffCardPass({
    ...staff,
    ...authority,
    full_name: fullName.trim().toUpperCase() || 'FULL NAME',
    mobile_number: mobile.replace(/\D/g, ''),
    govt_id_number: aadhaar.replace(/\D/g, ''),
    photo_url: photo,
    police_point_name: pointText,
  }), [staff, authority, fullName, mobile, aadhaar, photo, pointText]);

  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { setError('Choose an image file (JPEG or PNG).'); return; }
    try { setPhoto(await readPolicePersonnelPhoto(file)); setError(''); } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read the photo.');
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!fullName.trim()) { setError('Enter the full name.'); return; }
    if (!department.trim()) { setError('Choose or type the department.'); return; }
    if (mobile.replace(/\D/g, '').length < 10) { setError('Enter a valid 10-digit mobile number.'); return; }
    setSaving(true);
    setError('');
    const payload = {
      full_name: fullName, department, district, office, designation, employee_id: employeeId, mobile_number: mobile,
      govt_id_number: aadhaar, photo_url: photo,
      ...(pointText === originalDutyPoint ? {} : { custom_duty_point: pointText }),
    };
    try {
      const response = await fetch(isNew ? '/api/department-staff' : `/api/department-staff/${staff!.id}`, {
        method: isNew ? 'POST' : 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(isNew ? { records: [payload] } : payload),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new Error(result?.error || 'Could not save.');
      if (isNew && result?.errors?.length) throw new Error(String(result.errors[0]).replace(/^Row 1:\s*/, ''));
      if (isNew && result?.warnings?.length) throw new Error(String(result.warnings[0]).replace(/^Row 1:\s*/, ''));
      const name = fullName.trim().toUpperCase();
      const message = isNew
        ? (result?.updated ? `${name} matched a staff member already listed, so that record was updated.` : `${name} was added.`)
        : `${name} was saved.`;
      onSaved(message, isNew ? undefined : result);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };

  const content = (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-3 backdrop-blur-xs sm:p-5" role="dialog" aria-modal="true" aria-labelledby="staff-form-title">
      <div ref={dialogRef} tabIndex={-1} className="my-auto flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-[#0B2545] px-6 py-4 text-white">
          <div className="flex items-center gap-3">
            <span className="grid size-10 place-items-center rounded-full bg-white/10"><Building2 aria-hidden="true" className="size-5 text-slate-200" /></span>
            <div>
              <h3 id="staff-form-title" className="text-base font-black uppercase tracking-tight">
                {isNew ? 'New department staff' : 'Edit department staff'}
                {!isNew && <span className="ml-2 rounded-full bg-[#8B1A1A] px-2 py-0.5 font-mono text-[10px] font-bold">{staff!.pass_number}</span>}
              </h3>
              <p className="mt-0.5 text-xs font-medium text-slate-300">Not part of the police force or any scheme strength. The duty point is optional.</p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            <button type="button" onClick={onClose} disabled={saving} className="inline-flex min-h-9 items-center rounded-full bg-white/10 px-3.5 text-xs font-semibold hover:bg-white/20 disabled:opacity-50">Cancel</button>
            <button type="submit" form="department-staff-form" disabled={saving}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-[#8B1A1A] px-4 text-xs font-semibold shadow-sm hover:bg-[#A32020] disabled:opacity-50">
              <Save aria-hidden="true" className="size-4" />{saving ? 'Saving…' : isNew ? 'Add staff' : 'Save'}
            </button>
          </div>
        </div>

        <form id="department-staff-form" onSubmit={submit} className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-6">
          {error && (
            <p role="alert" className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertCircle aria-hidden="true" className="size-4 shrink-0 text-rose-600" />{error}
            </p>
          )}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-6">
              <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="grid h-24 w-20 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-300 bg-slate-800">
                  {photo ? <img src={formatPhotoUrl(photo)} alt="" className="size-full object-cover" /> : <User aria-hidden="true" className="size-8 text-slate-300" />}
                </div>
                <div className="flex flex-1 flex-col gap-1.5">
                  <span className="text-[10px] font-bold uppercase text-slate-500">Photograph</span>
                  <PillButton type="button" size="sm" onClick={() => setCamera(true)} icon={<Camera className="size-3.5" />}>Capture photo</PillButton>
                  <input ref={fileRef} type="file" accept="image/*" onChange={upload} className="hidden" />
                  <PillButton type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()} icon={<Upload className="size-3.5" />}>Upload image</PillButton>
                  {photo && <PillButton type="button" size="sm" variant="ghost" onClick={() => setPhoto(null)} icon={<X className="size-3.5" />}>Remove photo</PillButton>}
                </div>
              </div>
              <div className="space-y-1">
                <label htmlFor="staff-name" className={label}>Full name *</label>
                <input id="staff-name" required value={fullName} onChange={e => setFullName(e.target.value.toUpperCase())} className={`${input} uppercase`} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label htmlFor="staff-department" className={label}>Department *</label>
                  <input id="staff-department" list="staff-departments" value={department} onChange={e => setDepartment(e.target.value)} placeholder="Choose or type" className={input} />
                  <datalist id="staff-departments">{departmentList.map(item => <option key={item} value={item} />)}</datalist>
                </div>
                <div className="space-y-1">
                  <label htmlFor="staff-office" className={label}>Place of working</label>
                  <input id="staff-office" value={office} onChange={e => setOffice(e.target.value)} placeholder="Optional" className={input} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="staff-designation" className={label}>Designation</label>
                  <input id="staff-designation" value={designation} onChange={e => setDesignation(e.target.value)} placeholder="e.g. Junior Assistant" className={input} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="staff-employee" className={label}>Employee ID</label>
                  <input id="staff-employee" value={employeeId} onChange={e => setEmployeeId(e.target.value.toUpperCase())} placeholder="Optional" className={input} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="staff-mobile" className={label}>Mobile number *</label>
                  <input id="staff-mobile" inputMode="numeric" value={mobile} onChange={e => setMobile(e.target.value.replace(/[^\d+ ]/g, ''))} placeholder="10 digits" className={`${input} font-mono`} />
                </div>
                <div className="space-y-1">
                  <label htmlFor="staff-aadhaar" className={label}>Aadhaar number</label>
                  <input id="staff-aadhaar" inputMode="numeric" value={aadhaar} onChange={e => setAadhaar(e.target.value.replace(/[^\d ]/g, ''))} placeholder="Optional, 12 digits" className={`${input} font-mono`} />
                </div>
                <div className="col-span-2 space-y-1">
                  <label htmlFor="staff-district" className={label}>District</label>
                  <input id="staff-district" value={district} onChange={e => setDistrict(e.target.value)} maxLength={120} placeholder="Optional" className={input} />
                </div>
              </div>
              <div className="space-y-2 rounded-2xl border border-slate-200 p-3">
                <label htmlFor="staff-duty-point" className="block text-[11px] font-black uppercase tracking-wider text-[#0B2545]">Duty point (optional)</label>
                <input id="staff-duty-point" value={dutyPoint} onChange={e => setDutyPoint(e.target.value)}
                  maxLength={STAFF_DUTY_POINT_MAX_LENGTH} placeholder="e.g. Main reception desk" className={input} />
              </div>
            </div>
            <section aria-label="ID card preview" className="rounded-2xl border border-slate-200 bg-slate-50 p-4 lg:col-span-6">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-600">ID card preview</p>
              <p className="text-[11px] text-slate-500">
                Updates as you type.{isNew ? ' The QR code is added when the record is saved.' : ''}
                {department.trim() ? '' : ' Dept shows once a department is chosen.'}
              </p>
              <div aria-hidden="true" className="mt-3 flex h-[384px] justify-center overflow-hidden">
                <PrintablePoliceDutyCard pass={preview} scale={0.8} hideShadow className="shrink-0 shadow-md"
                  staff={{ department: staffDepartmentLine({ department: department.trim(), office: office.trim() }), designation: designation.trim() }} />
              </div>
            </section>
          </div>
        </form>
      </div>
      <CameraCaptureModal isOpen={camera} onClose={() => setCamera(false)} onPhotoCaptured={dataUrl => { setPhoto(dataUrl); setCamera(false); }} />
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(content, document.body) : null;
}
