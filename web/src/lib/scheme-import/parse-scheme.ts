/**
 * Reads a zone-wise bandobast scheme workbook (.xlsx) into a SchemeDraft for review.
 *
 * Expected layout (as in the DGPs/IGPs Conference scheme), one sheet per zone:
 *   Zone – 2 Venues                       zone number and name
 *   (IISER, IIT, Srivari Temple)          optional subtitle
 *   Sector - 1 - IISER and surroundings   sector
 *   Sector-1(A) IISER main gate           sub-sector of sector 1
 *   S.No | Point | SP | Addl. SP | … | Total     header (rank columns found by name)
 *   1 | IISER main gate | 1 | 2 | …       duty point with rank-wise strength
 *   Total | | …                          checked against the points
 *   Zone – 2 Venues (Abstract)            the zone's abstract: used only for names and checks
 * An "All Zones" style sheet with a Zone | Place | ranks | Total abstract gives zone totals to check against.
 *
 * Nothing here is specific to one event: anything unusual becomes a warning for the reviewer.
 */
import * as XLSX from 'xlsx';
import type { RankRequirement, SchemeRankColumn } from '@/core/domain/scheme';
import {
  addRequirements, requirementSum, sameRequirement, sectorRequirement, subSectorRequirement, zoneRequirement, RANKS,
  type SchemeDraft, type SchemePointDraft, type SchemeSectorDraft, type SchemeSubSectorDraft, type SchemeWarning, type SchemeZoneDraft,
} from './scheme-tree';

type Row = string[];

const clean = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim();
const norm = (value: string) => value.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const DASH = '[-–—:.,]*';

const ZONE_RE = new RegExp(`^zone\\s*${DASH}\\s*(\\d+)\\s*${DASH}\\s*(.*)$`, 'i');
const SECTOR_RE = new RegExp(`^sector\\s*${DASH}\\s*(\\d+)\\s*(?:\\(\\s*([a-z])\\s*\\))?\\s*${DASH}\\s*(.*)$`, 'i');
const SERIAL_RE = /^\d{1,3}\.?$/;

/** Rank column for a header cell, 'total' for the Total column, null otherwise. */
function rankOfHeader(text: string): SchemeRankColumn | 'total' | null {
  const t = text.toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  if (t.startsWith('total')) return 'total';
  if (/^(addl|add\.|addi)/.test(t)) return 'Addl. SP';
  if (/^(sp|s\.p\.?)$/.test(t)) return 'SP';
  if (/^dsp/.test(t)) return 'DSP';
  if (/^(ci|insp)/.test(t)) return 'CI';
  if (/^(asi|hc|asi\/hc)/.test(t)) return 'ASI/HC';
  if (/^(si|s\.i)/.test(t)) return 'SI';
  if (/^wpc/.test(t)) return 'WPC';
  if (/^(pc|constable)/.test(t)) return 'PC';
  if (/^(hg|homeguard)/.test(t)) return 'HG';
  return null;
}

interface Header {
  serial: number;
  name: number;
  ranks: Map<number, SchemeRankColumn>;
  total: number | null;
}

function readHeader(row: Row, warnings: SchemeWarning[], where: string): Header | null {
  const serial = row.findIndex(cell => /^s\.?\s*no/i.test(cell));
  if (serial < 0) return null;
  const ranks = new Map<number, SchemeRankColumn>();
  let total: number | null = null;
  row.forEach((cell, index) => {
    if (index <= serial + 1 || !cell) return;
    const rank = rankOfHeader(cell);
    if (rank === 'total') total = index;
    else if (rank) ranks.set(index, rank);
    else warnings.push({ level: 'warning', message: `${where}: column "${cell}" is not a rank the app knows; it was left out.` });
  });
  if (!ranks.size) return null;
  return { serial, name: serial + 1, ranks, total };
}

const number = (cell: string) => {
  const value = Number(cell.replace(/,/g, ''));
  return cell !== '' && Number.isFinite(value) ? Math.round(value) : null;
};

/** Rank counts of a data row; `text` is any wording found where numbers were expected. */
function readCounts(row: Row, header: Header): { requirement: RankRequirement; text: string; total: number | null } {
  const requirement: RankRequirement = {};
  const words: string[] = [];
  for (const [index, rank] of header.ranks) {
    const cell = row[index] ?? '';
    const value = number(cell);
    if (value) requirement[rank] = value;
    else if (cell && value === null) words.push(cell);
  }
  // Notes often sit in the first count column, merged across the row.
  const after = row.slice(header.name + 1).filter(cell => cell && number(cell) === null);
  for (const cell of after) if (!words.includes(cell)) words.push(cell);
  return { requirement, text: words.join(' '), total: header.total !== null ? number(row[header.total] ?? '') : null };
}

/* ------------------------------------------------------------------ */

interface AbstractRow { code: string; name: string; requirement: RankRequirement }

/** Zone sheet: zone, sectors, sub-sectors and points, plus the sub-sector names of its own abstract. */
function parseZoneSheet(name: string, rows: Row[], warnings: SchemeWarning[]): SchemeZoneDraft | null {
  // A zone sheet starts with its zone line (within the first few rows); other sheets are abstracts or notes.
  const first = rows.findIndex(row => row.some(cell => ZONE_RE.test(cell)));
  if (first < 0 || first > 3) return null;
  const zoneCell = rows[first].find(cell => ZONE_RE.test(cell))!;
  const zoneMatch = zoneCell.match(ZONE_RE)!;
  const zone: SchemeZoneDraft = { number: Number(zoneMatch[1]), name: zoneMatch[2].replace(/\(\s*abstract\s*\)/i, '').trim(), sectors: [], sheet: name };
  const where = (extra = '') => `Zone ${zone.number}${extra}`;

  let header: Header | null = null;
  let sector: SchemeSectorDraft | null = null;
  let sub: SchemeSubSectorDraft | null = null;
  let group = '';
  let lastNumbered: { point: SchemePointDraft; list: SchemePointDraft[] } | null = null;
  const abstract: AbstractRow[] = [];
  let inAbstract = false;
  const notes = new Map<string, { count: number; example: string }>();

  const ensureSector = () => {
    if (!sector) {
      sector = { number: 1, name: zone.name, points: [], subSectors: [] };
      zone.sectors.push(sector);
      warnings.push({ level: 'info', zone: zone.number, message: `${where()}: no sector heading before the first point; the points were put in Sector 1 "${zone.name}".` });
    }
    return sector;
  };

  for (let r = first + 1; r < rows.length; r++) {
    const row = rows[r];
    const firstCell = row.find(Boolean) ?? '';
    if (!firstCell) continue;

    const zoneLine = firstCell.match(ZONE_RE);
    if (zoneLine) {
      if (/abstract/i.test(firstCell) || Number(zoneLine[1]) === zone.number) { inAbstract = true; header = null; continue; }
      warnings.push({ level: 'warning', zone: zone.number, message: `Sheet "${name}" also contains ${firstCell}; only Zone ${zone.number} was read from it.` });
      break;
    }
    if (inAbstract) {
      // Abstract rows: "1(A) | IISER main gate and inside | counts…"
      const h = readHeader(row, warnings, where(' abstract'));
      if (h) { header = h; continue; }
      if (header && /^\d+\s*\([a-z]\)$/i.test(row[header.serial] ?? '') && row[header.name]) {
        abstract.push({ code: row[header.serial].replace(/\s+/g, '').toUpperCase(), name: row[header.name], requirement: readCounts(row, header).requirement });
      }
      continue;
    }
    if (r === first + 1 && /^\(.*\)?$/.test(firstCell) && !zone.subtitle) {
      zone.subtitle = firstCell.replace(/^\(|\)$/g, '').trim();
      continue;
    }

    const sectorLine = firstCell.match(SECTOR_RE);
    if (sectorLine && !SERIAL_RE.test(row[header?.serial ?? -1] ?? '')) {
      const num = Number(sectorLine[1]);
      const letter = sectorLine[2]?.toUpperCase();
      const label = sectorLine[3].replace(/^[-–—:,.\s]+/, '').trim();
      group = '';
      lastNumbered = null;
      header = null;
      if (letter) {
        let parent = zone.sectors.find(item => item.number === num);
        if (!parent) {
          parent = { number: num, name: label, points: [], subSectors: [] };
          zone.sectors.push(parent);
          warnings.push({ level: 'info', zone: zone.number, sector: num, message: `${where(` Sector ${num}`)}: sub-sector ${num}(${letter}) came before its sector heading; the sector was named after it.` });
        }
        sector = parent;
        sub = { name: `${num}(${letter}) ${label}`.trim(), points: [] };
        parent.subSectors.push(sub);
        continue;
      }
      const existing = zone.sectors.find(item => item.number === num);
      if (existing && existing === sector && !existing.points.length && !existing.subSectors.length) {
        sub = null; // the same heading repeated (e.g. with "(2 shifts)")
        continue;
      }
      let finalNumber = num;
      if (existing) {
        finalNumber = Math.max(...zone.sectors.map(item => item.number)) + 1;
        warnings.push({ level: 'warning', zone: zone.number, sector: finalNumber, message: `${where()}: "Sector ${num}" appears twice; the second one ("${label}") was numbered Sector ${finalNumber}. Check the number.` });
      }
      sector = { number: finalNumber, name: label || `Sector ${finalNumber}`, points: [], subSectors: [] };
      zone.sectors.push(sector);
      sub = null;
      continue;
    }

    const h = readHeader(row, warnings, where(sector ? ` Sector ${(sector as SchemeSectorDraft).number}` : ''));
    if (h) { header = h; group = ''; lastNumbered = null; continue; }
    if (!header) continue;

    const serialCell = row[header.serial] ?? '';
    const nameCell = row[header.name] ?? '';
    const isTotal = /^total$/i.test(serialCell) || (!serialCell && /^total$/i.test(nameCell));
    if (isTotal) {
      const { requirement } = readCounts(row, header);
      if (sub) sub.sheetTotal = requirement; else if (sector) (sector as SchemeSectorDraft).sheetTotal = requirement;
      group = '';
      lastNumbered = null;
      continue;
    }
    if (!nameCell) continue;
    const { requirement, text } = readCounts(row, header);
    const target = sub ? sub.points : ensureSector().points;
    const here = where(sub ? ` ${sub.name}` : sector ? ` Sector ${(sector as SchemeSectorDraft).number}` : '');

    if (SERIAL_RE.test(serialCell)) {
      const point: SchemePointDraft = { name: group ? `${group} - ${nameCell}` : nameCell, requirement };
      if (text) {
        point.note = text;
        const note = notes.get(here) ?? { count: 0, example: text.slice(0, 120) };
        note.count++;
        notes.set(here, note);
      }
      target.push(point);
      lastNumbered = { point, list: target };
    } else if (requirementSum(requirement) > 0 && lastNumbered) {
      // A line under a numbered heading (e.g. "Electricity" → "Generators(IISER)").
      const parent = lastNumbered.point;
      if (!requirementSum(parent.requirement) && lastNumbered.list.includes(parent)) {
        lastNumbered.list.splice(lastNumbered.list.indexOf(parent), 1);
      }
      target.push({ name: `${parent.name.replace(/^.* - /, '')} - ${nameCell}`, requirement });
    } else if (requirementSum(requirement) > 0) {
      target.push({ name: group ? `${group} - ${nameCell}` : nameCell, requirement });
    } else {
      group = nameCell; // a heading for the points below it
    }
  }

  for (const [here, note] of notes) {
    warnings.push({ level: 'warning', zone: zone.number, message: `${here}: ${note.count} point${note.count === 1 ? ' has' : 's have'} text instead of numbers ("${note.example}") and ${note.count === 1 ? 'was' : 'were'} added with no strength.` });
  }

  // The same point name twice in one place: number the repeats so each stays a separate point.
  const dedupe = (points: SchemePointDraft[], here: string) => {
    const seen = new Map<string, number>();
    for (const point of points) {
      const key = norm(point.name);
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      if (n > 1) {
        warnings.push({ level: 'info', zone: zone.number, message: `${here}: "${point.name}" is listed ${n === 2 ? 'twice' : `${n} times`}; the repeat was named "${point.name} (${n})".` });
        point.name = `${point.name} (${n})`;
      }
    }
  };
  for (const item of zone.sectors) {
    dedupe(item.points, where(` Sector ${item.number}`));
    for (const subSector of item.subSectors) dedupe(subSector.points, where(` ${subSector.name}`));
  }

  // Sub-sector names and codes from the zone's own abstract (sheet headings are often cut short or re-lettered).
  for (const item of zone.sectors) {
    for (const subSector of item.subSectors) {
      const label = norm(subSector.name.replace(/^\d+\(\w\)\s*/, '').replace(/\(.*$/, ''));
      const match = abstract.find(row => {
        const other = norm(row.name.replace(/\(.*$/, ''));
        return other && label && (other.startsWith(label) || label.startsWith(other));
      });
      if (match) {
        const named = `${match.code} ${match.name}`;
        if (norm(named) !== norm(subSector.name)) {
          if (!subSector.name.startsWith(match.code)) {
            warnings.push({ level: 'info', zone: zone.number, sector: item.number, message: `Zone ${zone.number}: sub-sector "${subSector.name}" is listed as ${match.code} in the abstract; ${match.code} was used.` });
          }
          subSector.name = named;
        }
        if (!sameRequirement(match.requirement, subSectorRequirement(subSector))) {
          warnings.push({ level: 'warning', zone: zone.number, sector: item.number, message: `Zone ${zone.number} ${match.code}: the points add up to ${requirementSum(subSectorRequirement(subSector))} but the abstract says ${requirementSum(match.requirement)}.` });
        }
      }
    }
  }

  // Totals rows against the points.
  for (const item of zone.sectors) {
    for (const subSector of item.subSectors) {
      if (subSector.sheetTotal && !sameRequirement(subSector.sheetTotal, subSectorRequirement(subSector))) {
        warnings.push({ level: 'warning', zone: zone.number, sector: item.number, message: `Zone ${zone.number} ${subSector.name}: points add up to ${requirementSum(subSectorRequirement(subSector))}, the Total row says ${requirementSum(subSector.sheetTotal)}.` });
      }
    }
    if (item.sheetTotal && !item.subSectors.length && !sameRequirement(item.sheetTotal, sectorRequirement(item))) {
      warnings.push({ level: 'warning', zone: zone.number, sector: item.number, message: `Zone ${zone.number} Sector ${item.number}: points add up to ${requirementSum(sectorRequirement(item))}, the Total row says ${requirementSum(item.sheetTotal)}.` });
    }
    if (!item.points.length && !item.subSectors.some(subSector => subSector.points.length)) {
      warnings.push({ level: 'info', zone: zone.number, sector: item.number, message: `Zone ${zone.number} Sector ${item.number} "${item.name}" has no duty points.` });
    }
  }
  return zone;
}

/** "All Zones" abstract: Zone | Place of bandobust | ranks | Total, up to the Grand Total row. */
function parseAllZonesAbstract(rows: Row[], warnings: SchemeWarning[]): { title?: string; zones: { number: number; name: string; requirement: RankRequirement; total: number | null }[] } | null {
  let header: Header | null = null;
  let headerRow = -1;
  for (let r = 0; r < Math.min(rows.length, 30); r++) {
    const zoneCol = rows[r].findIndex(cell => /^zone$/i.test(cell));
    if (zoneCol < 0) continue;
    const fake = [...rows[r]];
    fake[zoneCol] = 'S.No';
    header = readHeader(fake, [], 'All zones');
    if (header) { headerRow = r; break; }
  }
  if (!header) return null;
  const title = rows.slice(0, headerRow).flat().filter(Boolean).find(cell => cell.length > 4 && !/abstract|zone wise/i.test(cell));
  const zones: { number: number; name: string; requirement: RankRequirement; total: number | null }[] = [];
  for (let r = headerRow + 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.some(cell => /grand\s*total/i.test(cell))) break;
    const num = number(row[header.serial] ?? '');
    const name = row[header.name] ?? '';
    if (num === null || !name) continue;
    const counts = readCounts(row, header);
    zones.push({ number: num, name, requirement: counts.requirement, total: counts.total });
  }
  if (!zones.length) warnings.push({ level: 'info', message: 'The all-zones abstract has no zone rows.' });
  return { title, zones };
}

/** Reads the workbook. Throws only when it is not a readable spreadsheet at all. */
export function parseSchemeWorkbook(data: ArrayBuffer | Buffer): SchemeDraft {
  const workbook = XLSX.read(data, { type: data instanceof ArrayBuffer ? 'array' : 'buffer' });
  const warnings: SchemeWarning[] = [];
  const zones: SchemeZoneDraft[] = [];
  let abstract: ReturnType<typeof parseAllZonesAbstract> = null;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const rows = (XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: false, raw: false }) as unknown[][])
      .map(row => row.map(clean));
    const zone = parseZoneSheet(sheetName, rows, warnings);
    if (zone) {
      const clash = zones.find(item => item.number === zone.number);
      if (clash) {
        warnings.push({ level: 'warning', zone: zone.number, message: `Zone ${zone.number} is on two sheets ("${clash.sheet}" and "${sheetName}"); only the first was used.` });
      } else {
        zones.push(zone);
      }
      continue;
    }
    abstract ??= parseAllZonesAbstract(rows, warnings);
    if (!abstract) warnings.push({ level: 'info', message: `Sheet "${sheetName}" has no zone heading; it was skipped.` });
  }

  // Check against the all-zones abstract, and keep zones that are only in the abstract (no sheet of their own).
  if (abstract) {
    for (const row of abstract.zones) {
      const zone = zones.find(item => item.number === row.number);
      const total = row.total ?? requirementSum(row.requirement);
      if (zone) {
        zone.abstractTotal = total;
        const computed = requirementSum(zoneRequirement(zone));
        if (computed !== total) {
          warnings.push({ level: 'warning', zone: zone.number, message: `Zone ${zone.number}: sectors add up to ${computed} but the all-zones abstract says ${total}.` });
        }
        if (norm(zone.name) !== norm(row.name) && !norm(row.name).startsWith(norm(zone.name))) {
          warnings.push({ level: 'info', zone: zone.number, message: `Zone ${zone.number} is "${zone.name}" on its sheet and "${row.name}" in the abstract; the sheet name was used.` });
        }
      } else {
        zones.push({
          number: row.number, name: row.name, abstractTotal: total,
          sectors: [{ number: 1, name: row.name, points: [], subSectors: [], requirementOverride: row.requirement }],
        });
        warnings.push({ level: 'warning', zone: row.number, message: `Zone ${row.number} "${row.name}" is only in the all-zones abstract (no sheet). It was added as one sector with the abstract's strength and no duty points; remove it if it is not part of this project.` });
      }
    }
  }

  zones.sort((a, b) => a.number - b.number);
  for (const zone of zones) zone.sectors.sort((a, b) => a.number - b.number);
  if (!zones.length) warnings.push({ level: 'warning', message: 'No zone sheets were found. Each zone sheet should start with a line like "Zone – 1 Airport".' });
  return { title: abstract?.title, zones, warnings };
}

export { addRequirements, RANKS };
