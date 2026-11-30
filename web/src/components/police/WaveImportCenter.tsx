'use client';

import { FORCE_LABELS, normalizeForce } from '@/core/domain/ranks';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PillButton } from '../common/PillButton';
import { parsePolicePersonnel, personnelFileDuty, readPolicePersonnelPhoto, type PersonnelFileDuty, type PolicePersonnelRow } from '@/lib/police-personnel-import';
import { CustomSelect } from '../common/CustomSelect';
import { policeZones } from '@/core/domain/police-zones';
import { photoBlob, resolveReviewPhoto, personnelDetailsIssue, type PhotoOverride } from '@/lib/personnel-import-review';
import { cleanAadhaarNumber, DUPLICATE_PERSONNEL_AADHAAR, repeatedAadhaarNumbers } from '@/lib/identity-validation';
import { CollectionPagination } from '../common/CollectionFeedback';
import { PersonnelPhotoPreview, PersonnelRowReview } from './PersonnelRowReview';
import { PersonnelImportHistory } from './PersonnelImportHistory';
import { useCustomDutyPoints } from '../deployment/useCustomDutyPoints';
import {
  MAX_FLAGGED_ROWS, MAX_PENDING_ROWS, pendingRecord, type FlaggedImportRow, type PersonnelImportHistoryEntry, type PersonnelImportSummary,
} from '@/core/domain/personnel-import-history';
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  RefreshCw,
  ShieldCheck,
  History,
  Search,
} from 'lucide-react';

interface WaveImportCenterProps {
  onSuccess: () => void;
  onViewDirectory: () => void;
}

const PAGE_SIZE = 10;
/** Rows per import request: small enough for the progress bar to move smoothly. */
const IMPORT_BATCH_ROWS = 25;

interface ImportProgress {
  phase: 'photos' | 'saving' | 'history';
  done: number;
  total: number;
  created: number;
  updated: number;
  problems: number;
  startedAt: number;
  stopping: boolean;
}

const PHASE_LABELS: Record<ImportProgress['phase'], string> = {
  photos: 'Preparing photos', saving: 'Saving officers', history: 'Saving history',
};

const duration = (ms: number) => {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
};

/** Live import progress: bar, step, counts, elapsed and estimated time left, and Stop. */
function ImportProgressPanel({ progress, onStop }: { progress: ImportProgress; onStop: () => void }) {
  const percent = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const elapsed = Date.now() - progress.startedAt;
  const left = progress.done > 0 && progress.done < progress.total
    ? (elapsed / progress.done) * (progress.total - progress.done) : null;
  return (
    <div role="status" aria-live="polite" className="space-y-2.5 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-2 font-bold text-police-navy">
          <RefreshCw aria-hidden="true" className="size-3.5 motion-safe:animate-spin" />
          {progress.stopping ? 'Stopping after this batch…' : PHASE_LABELS[progress.phase]}
        </span>
        <span className="font-semibold tabular-nums text-slate-700">
          {progress.done.toLocaleString()} / {progress.total.toLocaleString()} officers · {percent}%
        </span>
      </div>
      <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
        <div className="h-full rounded-full bg-police-crimson transition-[width] duration-500" style={{ width: `${percent}%` }} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span className="tabular-nums">
          <strong className="text-emerald-700">{progress.created}</strong> new · <strong className="text-blue-700">{progress.updated}</strong> updated
          {' · '}<strong className={progress.problems ? 'text-amber-700' : ''}>{progress.problems}</strong> with problems
        </span>
        <span className="tabular-nums">
          {duration(elapsed)} elapsed{left !== null ? ` · about ${duration(left)} left` : ''}
        </span>
        <PillButton size="sm" variant="outline" disabled={progress.stopping || progress.phase === 'history'} onClick={onStop}>
          Stop import
        </PillButton>
      </div>
    </div>
  );
}
const personnelExtensions = '.xlsx,.xls,.csv';
const photoLabels = {
  embedded: 'Embedded', chosen: 'Selected', replacement: 'Replacement',
  link: 'Photo link', defer: 'Desk capture', review: 'Review photo',
};

export const WaveImportCenter: React.FC<WaveImportCenterProps> = ({ onSuccess, onViewDirectory }) => {
  // Makes duty points added in the app available when reading and reviewing the file.
  useCustomDutyPoints();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reviewFileInputRef = useRef<HTMLInputElement>(null);
  const historyEntryRef = useRef<PersonnelImportHistoryEntry | null>(null);
  const fingerprintRef = useRef<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [rows, setRows] = useState<PolicePersonnelRow[]>([]);
  const [photoOverrides, setPhotoOverrides] = useState<Record<number, PhotoOverride | undefined>>({});
  const [excluded, setExcluded] = useState<Set<number>>(() => new Set());
  const [imported, setImported] = useState<Set<number>>(() => new Set());
  const [rowErrors, setRowErrors] = useState<Record<number, string>>({});
  const [reviewRow, setReviewRow] = useState<PolicePersonnelRow | null>(null);
  const [search, setSearch] = useState('');
  const [rowFilter, setRowFilter] = useState<'all' | 'review' | 'remaining'>('all');
  const [resumeNotice, setResumeNotice] = useState('');
  const [page, setPage] = useState(0);
  const [isParsing, setIsParsing] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [historyError, setHistoryError] = useState('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Live progress while importing, and the Stop request (finishes the batch being saved, then stops).
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [stopNotice, setStopNotice] = useState('');
  const stopRef = useRef(false);
  const [, setClock] = useState(0);
  useEffect(() => {
    if (!progress) return;
    const timer = window.setInterval(() => setClock(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [progress]);
  const [uploadResult, setUploadResult] = useState<{
    created: number;
    updated: number;
    total: number;
  } | null>(null);

  const stagedRows = useMemo(() => {
    const selectedRows = rows.filter(row => !excluded.has(row.sourceRow));
    const duplicates = repeatedAadhaarNumbers(selectedRows.map(row => row.record.govt_id_number));
    return rows.map(row => {
      const photo = resolveReviewPhoto(row, photoOverrides[row.sourceRow]);
      const duplicate = !excluded.has(row.sourceRow) && duplicates.has(cleanAadhaarNumber(row.record.govt_id_number));
      // Photo problems do not hold a row back: the photo is captured at the desk when the ID card is printed.
      const issue = duplicate ? DUPLICATE_PERSONNEL_AADHAAR : personnelDetailsIssue(row);
      return { row, photo, issue };
    });
  }, [rows, excluded, photoOverrides]);
  const candidates = stagedRows.filter(({ row }) =>
    !excluded.has(row.sourceRow) && !imported.has(row.sourceRow) && Boolean(row.record.full_name.trim()));
  const flaggedCount = candidates.filter(({ issue }) => issue).length;
  const totalParsedRows = rows.length;
  const needsReview = stagedRows.filter(({ row, issue }) =>
    !excluded.has(row.sourceRow) && !imported.has(row.sourceRow) && (issue || rowErrors[row.sourceRow])).length;
  const query = search.trim().toLowerCase();
  const filteredRows = stagedRows.filter(({ row, issue }) =>
    (rowFilter === 'all' || (!excluded.has(row.sourceRow) && !imported.has(row.sourceRow) &&
      (rowFilter === 'remaining' || Boolean(issue || rowErrors[row.sourceRow])))) &&
    (!query || [row.sourceRow.toString(), row.record.full_name, row.record.police_id_number, row.record.mobile_number,
      row.record.police_zone, row.record.police_sector_name].some(value => value.toLowerCase().includes(query))));
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filteredRows.length / PAGE_SIZE) - 1));
  const parsedPreview = filteredRows.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  // A file without zone / sector columns: one posting for every row that has none of its own (pre-filled from the
  // sheet or file name, e.g. sheet "Zone-1." and "... Sector-1 ..."; '' = no posting).
  const [fileDuty, setFileDuty] = useState<PersonnelFileDuty | null>(null);
  const [posting, setPosting] = useState({ zone: '', sector: '', sub: '' });
  const postingZone = policeZones().find(zone => zone.name === posting.zone);
  const postingSector = postingZone?.sectors.find(sector => sector.number === posting.sector);
  /** The duty a row is imported with: its own columns, else the file's posting (if chosen). */
  const rowDuty = (row: PolicePersonnelRow) => {
    const { police_zone, police_sector_number, police_sector_name, police_point_code, police_point_name } = row.record;
    if (row.dutyEdited || police_zone || police_sector_number || police_sector_name) {
      return { police_zone, police_sector_number, police_sector_name, police_point_code, police_point_name };
    }
    if (!postingZone) return null;
    return {
      police_zone: postingZone.name,
      police_sector_number: postingSector?.number ?? '',
      police_sector_name: posting.sub || postingSector?.name || '',
      police_point_code: '',
      police_point_name: '',
    };
  };

  const resetFileReview = (file: File | null) => {
    fingerprintRef.current = null;
    setFileDuty(null);
    setPosting({ zone: '', sector: '', sub: '' });
    setSelectedFile(file);
    setUploadError(null);
    setUploadResult(null);
    setRows([]);
    setPhotoOverrides({});
    setExcluded(new Set());
    setImported(new Set());
    setRowErrors({});
    setReviewRow(null);
    setSearch('');
    setRowFilter('all');
    setResumeNotice('');
    setPage(0);
  };

  const clearFile = () => {
    resetFileReview(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.focus();
    }
  };

  const loadFile = async (file: File, historyEntry?: PersonnelImportHistoryEntry | null) => {
    resetFileReview(file);
    setIsParsing(true);
    try {
      const contents = await file.arrayBuffer();
      const digest = await globalThis.crypto?.subtle?.digest('SHA-256', contents);
      const fingerprint = digest
        ? Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
        : null;
      const parsed = parsePolicePersonnel(contents);
      fingerprintRef.current = fingerprint;
      if (historyEntry) {
        const progress = historyEntry.resume;
        if (progress && fingerprint === progress.fingerprint) {
          const sourceRows = new Set(parsed.map(row => row.sourceRow));
          setImported(new Set(progress.importedRows.filter(row => sourceRows.has(row))));
          setExcluded(new Set(progress.skippedRows.filter(row => sourceRows.has(row))));
          setResumeNotice('Review the remaining rows. Previously imported and skipped rows are hidden from this view.');
        } else {
          setResumeNotice(progress
            ? 'This workbook differs from the saved import. All rows are available to review.'
            : 'This older history entry contains totals only. All rows are available to review.');
        }
        setRowFilter('remaining');
      }
      setRows(parsed);
      const facts = personnelFileDuty(contents, file.name);
      setFileDuty(facts);
      const suggested = facts.suggestion;
      if (suggested) {
        const sector = policeZones().find(zone => zone.name === suggested.police_zone)
          ?.sectors.find(item => item.number === suggested.police_sector_number);
        setPosting({
          zone: suggested.police_zone,
          sector: suggested.police_sector_number,
          sub: sector && sector.subSectors?.includes(suggested.police_sector_name) ? suggested.police_sector_name : '',
        });
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Could not read the personnel file.');
    } finally {
      setIsParsing(false);
    }
  };

  const reopenReview = (entry: PersonnelImportHistoryEntry) => {
    historyEntryRef.current = entry;
    reviewFileInputRef.current?.click();
  };

  const handleUploadFile = async () => {
    if (!selectedFile || !candidates.length || isUploading) return;
    setIsUploading(true);
    setStopNotice('');
    setUploadError(null);
    setUploadResult(null);
    setHistoryError('');

    let created = 0;
    let updated = 0;
    const errors: Record<number, string> = {};
    const saved = new Set<number>();
    // Rows saved with a problem, for the history review (client photo issue + server flags).
    const flagged = new Map<number, FlaggedImportRow>();
    const flag = (sourceRow: number, issue: string) => {
      const row = rows.find(item => item.sourceRow === sourceRow);
      const entry = flagged.get(sourceRow) ?? { row: sourceRow, name: (row?.record.full_name ?? '').slice(0, 200), policeId: (row?.record.police_id_number ?? '').slice(0, 64), issues: [] };
      if (entry.issues.length < 6) entry.issues.push(issue.slice(0, 300));
      flagged.set(sourceRow, entry);
    };
    type Prepared = { sourceRow: number; json: string };
    stopRef.current = false;
    const startedAt = Date.now();
    let done = 0;
    const report = (phase: ImportProgress['phase']) => setProgress({
      phase, done, total: candidates.length, created, updated,
      problems: Object.keys(errors).length + flagged.size, startedAt, stopping: stopRef.current,
    });
    report('photos');

    // Photos are prepared four at a time; the officer record is the same JSON as before.
    const prepare = async (items: typeof candidates): Promise<Prepared[]> => {
      const out: Prepared[] = new Array(items.length);
      let next = 0;
      await Promise.all(Array.from({ length: Math.min(4, items.length) }, async () => {
        while (next < items.length) {
          const index = next++;
          const { row, photo } = items[index];
          const { record, sourceRow } = row;
          let photoUrl = photo.kind === 'link' ? photo.url : undefined;
          // A photo that needs checking is left out; the officer is imported and the photo captured at the desk.
          const photoFile = photo.kind === 'review' ? null : photoBlob(photo);
          if (photoFile) {
            try {
              photoUrl = await readPolicePersonnelPhoto(photoFile);
            } catch {
              photoUrl = undefined;
            }
          }
          // Duty columns are optional: rows without them get the file's posting if one is chosen, else keep any
          // existing allotment.
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { police_zone, police_sector_number, police_sector_name, police_point_code, police_point_name, ...officer } = record;
          const duty = rowDuty(row) ?? {};
          out[index] = { sourceRow, json: JSON.stringify({ ...officer, ...duty, photo_url: photoUrl }) };
        }
      }));
      return out;
    };

    const submit = async (batch: Prepared[]) => {
      if (!batch.length) return;
      const response = await fetch('/api/passes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: `{"allowIncomplete":true,"records":[${batch.map(row => row.json).join(',')}]}`,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not import the personnel file.');
      const failed = new Set<number>();
      for (const error of result.errors as string[]) {
        const match = error.match(/^Row (\d+):\s*(.*)$/s);
        const row = match && batch[Number(match[1]) - 1];
        if (!row) throw new Error(error);
        errors[row.sourceRow] = match[2];
        failed.add(row.sourceRow);
      }
      for (const note of (result.flags ?? []) as string[]) {
        const match = note.match(/^Row (\d+):\s*(.*)$/s);
        const row = match && batch[Number(match[1]) - 1];
        if (row) match[2].split(' | ').forEach(issue => flag(row.sourceRow, issue));
      }
      for (const { sourceRow } of batch) {
        if (failed.has(sourceRow)) continue;
        saved.add(sourceRow);
      }
      created += result.created;
      updated += result.updated;
      done += batch.length;
      report('saving');
    };

    try {
      // Batches of 25 rows (smaller if the photos pass 1.5 MB). The next batch's photos are prepared while the
      // current batch is being saved; batches are still saved one after another, in file order.
      const chunks: (typeof candidates)[] = [];
      for (let i = 0; i < candidates.length; i += IMPORT_BATCH_ROWS) chunks.push(candidates.slice(i, i + IMPORT_BATCH_ROWS));
      let preparing = chunks.length ? prepare(chunks[0]) : null;
      for (let index = 0; index < chunks.length && preparing; index++) {
        const prepared = await preparing;
        preparing = index + 1 < chunks.length && !stopRef.current ? prepare(chunks[index + 1]) : null;
        report('saving');
        let batch: Prepared[] = [];
        let batchSize = 0;
        for (const item of prepared) {
          if (batch.length && batchSize + item.json.length > 1_500_000) {
            await submit(batch);
            batch = [];
            batchSize = 0;
          }
          batch.push(item);
          batchSize += item.json.length;
        }
        await submit(batch);
        // Stop: the batch in progress is finished, then the import ends; Resume continues from the next row.
        if (stopRef.current) break;
      }
      report('history');
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Import stopped. Try again.');
    } finally {
      setImported(current => new Set([...current, ...saved]));
      setRowErrors(current => {
        const next = { ...current, ...errors };
        saved.forEach(row => { delete next[row]; });
        return next;
      });
      if (created || updated || Object.keys(errors).length) setUploadResult({ created, updated, total: created + updated });
      if (created || updated) onSuccess();
      const summary: PersonnelImportSummary = {
        filename: selectedFile.name,
        detected: rows.length,
        created,
        updated,
        needsReview: rows.length - excluded.size - imported.size - saved.size,
        skipped: excluded.size,
      };
      if (flagged.size) summary.flagged = [...flagged.values()].sort((a, b) => a.row - b.row).slice(0, MAX_FLAGGED_ROWS);
      // Rows not imported, with their details, so Re-review can correct and import them without the file.
      const held = stagedRows.filter(({ row }) => !excluded.has(row.sourceRow) && !imported.has(row.sourceRow) && !saved.has(row.sourceRow));
      if (held.length) {
        summary.pending = held.slice(0, MAX_PENDING_ROWS).map(({ row, issue }) => ({
          row: row.sourceRow,
          reason: (errors[row.sourceRow] || rowErrors[row.sourceRow] || (!row.record.full_name.trim() ? 'Enter the officer’s full name.' : issue) || 'Not imported').slice(0, 300),
          record: pendingRecord(row.record as unknown as Record<string, unknown>),
        }));
      }
      if (fingerprintRef.current) {
        summary.resume = {
          fingerprint: fingerprintRef.current,
          importedRows: [...imported, ...saved],
          skippedRows: [...excluded],
        };
      }
      try {
        const response = await fetch('/api/police-force/import-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(summary),
        });
        if (!response.ok) throw new Error('History was not saved.');
        setHistoryRevision(value => value + 1);
      } catch {
        setHistoryError('Could not save this import summary to history.');
      }
      if (stopRef.current && done < candidates.length) {
        setStopNotice(`Import stopped after ${done} of ${candidates.length} officers. The remaining rows are still listed below: import them now, or later from Import history.`);
      }
      stopRef.current = false;
      setProgress(null);
      setIsUploading(false);
    }
  };

  const saveRow = (updated: PolicePersonnelRow, photoOverride: PhotoOverride | undefined) => {
    setRows(current => current.map(item => item.sourceRow === updated.sourceRow ? updated : item));
    setPhotoOverrides(current => ({ ...current, [updated.sourceRow]: photoOverride }));
    setRowErrors(current => {
      const next = { ...current };
      delete next[updated.sourceRow];
      return next;
    });
    setReviewRow(null);
  };

  return (
    <div className="operations-panel operations-enter space-y-5 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-[#8B1A1A]" />
          <h3 className="text-base font-bold text-[#0B2545]">
            Direct File Import
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Import officer proforma details, Bandobusth assignments and photos from one personnel file.
        </p>
        </div>
      </div>
      <input ref={reviewFileInputRef} type="file" accept={personnelExtensions} hidden
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          if (fileInputRef.current) fileInputRef.current.value = '';
          void loadFile(file, historyEntryRef.current);
        }} />

      {/* Upload Controls */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Choose personnel file"
            accept={personnelExtensions}
            disabled={isParsing || isUploading}
            onChange={event => {
              const file = event.target.files?.[0];
              if (file) void loadFile(file);
            }}
            className="max-w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-bold file:bg-[#0B2545] file:text-white hover:file:bg-[#0B2545]/90 cursor-pointer"
          />
          {selectedFile && (
            <PillButton type="button" variant="outline" size="md"
              disabled={isParsing || isUploading} onClick={clearFile}>
              {imported.size ? 'Clear file' : 'Cancel'}
            </PillButton>
          )}
          <PillButton
            variant="crimson"
            size="md"
            disabled={!candidates.length || isUploading || Boolean(reviewRow)}
            onClick={handleUploadFile}
            icon={isUploading ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          >
            {isUploading ? 'Importing…' : isParsing ? 'Reading personnel file…' : totalParsedRows > 0
              ? `Import all ${candidates.length} ${candidates.length === 1 ? 'row' : 'rows'}` : 'Import personnel'}
          </PillButton>
        </div>

        {selectedFile && totalParsedRows > 0 && (
          <div className="flex items-center gap-2 text-xs text-slate-600 font-medium">
            <FileSpreadsheet className="h-4 w-4 text-[#8B1A1A]" />
            <span>
              Selected: <strong className="text-slate-800">{selectedFile.name}</strong> ({totalParsedRows} records detected)
            </span>
          </div>
        )}
      </div>

      {totalParsedRows > 0 && fileDuty && !fileDuty.hasDutyColumns && (
        <section aria-labelledby="file-posting-heading" className="space-y-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
          <div>
            <h4 id="file-posting-heading" className="flex items-center gap-2 text-sm font-semibold text-amber-900">
              <AlertTriangle aria-hidden="true" className="size-4" /> No zone or sector columns in this file
            </h4>
            <p className="mt-0.5 text-xs text-amber-900">
              {fileDuty.suggestion
                ? 'The sheet or file name names a posting, filled in below. Every row is imported with it; change or clear it if that is wrong.'
                : 'Choose a posting to import every row with it, or leave “No posting” to import the officers without one.'}
            </p>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <label className="min-w-0 text-xs font-semibold text-slate-700">
              Zone
              <CustomSelect className="mt-1" ariaLabel="Zone for every row" value={posting.zone}
                onChange={zone => setPosting({ zone, sector: '', sub: '' })}
                options={[{ value: '', label: 'No posting' }, ...policeZones().map(zone => ({ value: zone.name, label: `Zone ${zone.number} · ${zone.name}` }))]} />
            </label>
            <label className="min-w-0 text-xs font-semibold text-slate-700">
              Sector
              <CustomSelect className="mt-1" ariaLabel="Sector for every row" value={posting.sector} disabled={!postingZone}
                onChange={sector => setPosting(current => ({ ...current, sector, sub: '' }))}
                options={[{ value: '', label: 'Zone only' }, ...(postingZone?.sectors ?? []).map(sector => ({ value: sector.number, label: `${sector.number} · ${sector.name}` }))]} />
            </label>
            <label className="min-w-0 text-xs font-semibold text-slate-700">
              Sub-sector
              <CustomSelect className="mt-1" ariaLabel="Sub-sector for every row" value={posting.sub} disabled={!postingSector?.subSectors?.length}
                onChange={sub => setPosting(current => ({ ...current, sub }))}
                options={[{ value: '', label: postingSector?.subSectors?.length ? 'Whole sector' : 'No sub-sectors' }, ...(postingSector?.subSectors ?? []).map(sub => ({ value: sub, label: sub }))]} />
            </label>
          </div>
        </section>
      )}

      {totalParsedRows > 0 && (
        <section aria-labelledby="police-personnel-review" className="space-y-3">
          {resumeNotice && <p className="text-xs text-slate-600" role="status">{resumeNotice}</p>}
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h4 id="police-personnel-review" className="text-sm font-semibold text-police-navy">Review personnel</h4>
              <p className="mt-1 text-xs text-slate-600" role="status">
                {candidates.length} to import{flaggedCount ? ` (${flaggedCount} with problems, imported and flagged for review)` : ''} · {excluded.size} skipped · {imported.size} imported
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative">
                <span className="sr-only">Search personnel</span>
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-500" />
                <input type="search" className="operations-input min-h-8 pl-9" value={search}
                  onChange={event => { setSearch(event.target.value); setPage(0); }}
                  placeholder="Find row, name, or Police ID" />
              </label>
              <PillButton size="sm" variant={rowFilter === 'all' ? 'primary' : 'outline'} aria-pressed={rowFilter === 'all'}
                onClick={() => { setRowFilter('all'); setPage(0); }}>All rows</PillButton>
              {(resumeNotice || imported.size > 0) && (
                <PillButton size="sm" variant={rowFilter === 'remaining' ? 'primary' : 'outline'} aria-pressed={rowFilter === 'remaining'}
                  onClick={() => { setRowFilter('remaining'); setSearch(''); setPage(0); }}>Remaining rows</PillButton>
              )}
              <PillButton size="sm" variant={rowFilter === 'review' ? 'primary' : 'outline'} aria-pressed={rowFilter === 'review'}
                onClick={() => { setRowFilter('review'); setSearch(''); setPage(0); }}>With problems ({needsReview})</PillButton>
            </div>
          </div>
          <div className="max-h-[min(65vh,42rem)] overflow-auto rounded-2xl border border-slate-200 bg-white">
            <table className="w-full min-w-[720px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50 text-xs text-slate-700">
                <tr>
                  <th scope="col" className="px-3 py-2">Include</th>
                  <th scope="col" className="px-3 py-2">Photograph</th>
                  <th scope="col" className="px-3 py-2">Officer</th>
                  <th scope="col" className="px-3 py-2">District / station / force</th>
                  <th scope="col" className="px-3 py-2">Duty assignment</th>
                  <th scope="col" className="px-3 py-2 text-right">Review</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-slate-700">
                {parsedPreview.map(({ row, photo, issue }) => {
                  const { record, sourceRow } = row;
                  const isImported = imported.has(sourceRow);
                  const isExcluded = excluded.has(sourceRow);
                  const message = issue || rowErrors[sourceRow];
                  return (
                    <tr key={sourceRow} className={message && !isImported ? 'bg-amber-50/60 hover:bg-amber-50' : 'hover:bg-slate-50/70'}>
                      <td className="px-3 py-2">
                        <label className="inline-flex items-center gap-1.5 whitespace-nowrap">
                          <input type="checkbox" aria-label={`Include row ${sourceRow}`} checked={!isExcluded}
                            disabled={isImported || isUploading}
                            className="size-4 accent-police-crimson"
                            onChange={event => {
                              const checked = event.target.checked;
                              setExcluded(current => {
                                const next = new Set(current);
                                if (checked) next.delete(sourceRow);
                                else next.add(sourceRow);
                                return next;
                              });
                            }} />
                          <span className="text-slate-500">Row {sourceRow}</span>
                        </label>
                      </td>
                      <td className="px-3 py-2">
                        <button type="button" disabled={isImported || isUploading} aria-label={`Review photograph for row ${sourceRow}`}
                          onClick={() => setReviewRow(row)} className="inline-flex items-center gap-2 rounded-xl text-left hover:text-police-crimson">
                          <PersonnelPhotoPreview photo={photo} label={`Photo for ${record.full_name || 'row ' + sourceRow}`} />
                          <span>{photoLabels[photo.kind]}</span>
                        </button>
                      </td>
                      <th scope="row" className="px-3 py-2 font-normal">
                        <p className="font-semibold text-police-navy">{record.full_name || 'Missing name'}</p>
                        <p className="text-slate-500">{[record.rank, record.police_id_number, record.mobile_number].filter(Boolean).join(' · ')}</p>
                      </th>
                      <td className="px-3 py-2">
                        <p>{record.police_unit_district || '—'}</p>
                        {record.police_station && <p className="text-slate-500">{record.police_station}</p>}
                        {(record.force_category || record.gender) && (
                          <p className="text-slate-500">{[record.force_category && FORCE_LABELS[normalizeForce(record.force_category, record.rank)], record.gender].filter(Boolean).join(' · ')}</p>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        {(() => {
                          const duty = rowDuty(row);
                          return (<>
                            <p className="font-medium">{duty?.police_zone || 'Unassigned'}</p>
                            {duty?.police_sector_number && <p className="text-slate-500">{duty.police_sector_number}{duty.police_sector_name ? ` · ${duty.police_sector_name}` : ''}</p>}
                          </>);
                        })()}
                        {record.police_point_name && <p className="text-slate-500">Point: {record.police_point_name}</p>}
                        {row.dutyWarning && !isImported && <p className="mt-0.5 max-w-60 text-amber-800">{row.dutyWarning}</p>}
                        {message && !isImported && <p className="mt-0.5 max-w-60 text-rose-800">{message}</p>}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {isImported ? <span className="font-semibold text-emerald-800">Imported</span> :
                          <PillButton type="button" size="sm" variant="outline" disabled={isUploading}
                            aria-label={`Review row ${sourceRow}`} onClick={() => setReviewRow(row)}>
                            {isExcluded ? 'Skipped · Review' : message ? 'Review' : 'Edit row'}
                          </PillButton>}
                      </td>
                    </tr>
                  );
                })}
                {!parsedPreview.length && <tr><td colSpan={6} className="p-5 text-center text-slate-600">No rows match this view.</td></tr>}
              </tbody>
            </table>
          </div>
          <CollectionPagination total={filteredRows.length} page={currentPage} pageSize={PAGE_SIZE} onPageChange={setPage} loading={false} />
        </section>
      )}
      {reviewRow && (
        <PersonnelRowReview key={reviewRow.sourceRow} row={reviewRow} photoOverride={photoOverrides[reviewRow.sourceRow]}
          onClose={() => setReviewRow(null)} onSave={saveRow} />
      )}

      {progress && (
        <ImportProgressPanel progress={progress} onStop={() => {
          stopRef.current = true;
          setProgress(current => current && { ...current, stopping: true });
        }} />
      )}
      {stopNotice && (
        <div role="status" className="flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3.5 text-xs font-semibold text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>{stopNotice}</span>
        </div>
      )}

      {/* Upload Error Alert */}
      {uploadError && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-xs font-bold text-rose-800">
          <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
          <span>{uploadError}</span>
        </div>
      )}
      {historyError && <p role="alert" className="text-xs text-rose-800">{historyError}</p>}

      {/* Upload Success Alert */}
      {uploadResult && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 space-y-2 text-xs text-emerald-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-800">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>{Object.keys(rowErrors).length || uploadError ? 'Import results' : 'Personnel file imported'}</span>
            </div>
            {imported.size > 0 && <PillButton size="sm" variant="outline" disabled={isUploading} onClick={onViewDirectory}>View Force Directory</PillButton>}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 font-bold">
            <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-center sm:text-left">
              <span className="text-slate-500 font-medium text-[11px] block">New Officers Added</span>
              <span className="text-base text-emerald-700">{uploadResult.created}</span>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-center sm:text-left">
              <span className="text-slate-500 font-medium text-[11px] block">Existing Officers Updated</span>
              <span className="text-base text-indigo-700">{uploadResult.updated}</span>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-white p-2.5 text-center sm:text-left">
              <span className="text-slate-500 font-medium text-[11px] block">Total Processed</span>
              <span className="text-base text-[#0B2545]">{uploadResult.total}</span>
            </div>
          </div>

        </div>
      )}

      {/* History of imported documents, with the rows to review */}
      <section aria-labelledby="import-history-title" className="space-y-2 border-t border-slate-100 pt-4">
        <div className="flex items-center gap-2">
          <History aria-hidden="true" className="size-4 text-[#8B1A1A]" />
          <h4 id="import-history-title" className="text-sm font-bold text-[#0B2545]">Import history and review</h4>
        </div>
        <p className="text-xs text-slate-500">Every imported document, newest first. Open an entry to see the rows imported with a problem.</p>
        <PersonnelImportHistory key={historyRevision} onReview={reopenReview} disabled={isParsing || isUploading} />
      </section>
    </div>
  );
};
