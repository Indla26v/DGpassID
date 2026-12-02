/**
 * Turns a scheme document (Word .docx or PDF) into the same rows a scheme workbook gives, so parse-scheme.ts reads
 * all three the same way: each table row becomes a row of cells, each paragraph / heading a row of one cell, and the
 * rows are split into one part per zone at each "Zone – N …" heading (a zone's "(Abstract)" heading stays with it).
 *
 * Server only: PDFs are read with pdfjs-dist; .docx files are unzipped with the zip reader bundled in xlsx.
 */
import * as XLSX from 'xlsx';
import { rankOfHeader, ZONE_RE, type Row, type SchemeSheet } from './parse-scheme';

/* ------------------------------------------------------------------ */
/* Splitting a document into zone parts                                 */

const firstCell = (row: Row) => row.find(cell => cell.trim()) ?? '';

/** Splits document rows into parts: what comes before the first zone (title, all-zones abstract), then one per zone. */
export function splitIntoZoneParts(rows: Row[]): SchemeSheet[] {
  const parts: SchemeSheet[] = [{ name: 'Start of the document', rows: [] }];
  let currentZone: number | null = null;
  for (const row of rows) {
    const heading = firstCell(row).replace(/\s+/g, ' ').trim().match(ZONE_RE);
    if (heading) {
      const number = Number(heading[1]);
      if (number !== currentZone && !/abstract/i.test(firstCell(row))) {
        currentZone = number;
        parts.push({ name: `Zone ${number} (part ${parts.filter(part => part.name.startsWith(`Zone ${number} `)).length + 1})`, rows: [] });
      }
    }
    parts[parts.length - 1].rows.push(row);
  }
  return parts.filter(part => part.rows.length);
}

/* ------------------------------------------------------------------ */
/* Word (.docx)                                                          */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code: string) => {
  if (code[0] === '#') return String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1)));
  return ENTITIES[code] ?? all;
});

/**
 * Rows of a .docx body in reading order: tables row by row (a cell spanning several grid columns is followed by
 * empty cells, so columns stay under their headings), paragraphs outside tables as one-cell rows. Text in text
 * boxes is read as paragraphs too.
 */
export function docxRows(data: ArrayBuffer | Buffer): Row[] {
  const bytes = data instanceof ArrayBuffer ? Buffer.from(data) : data;
  let xml: string;
  try {
    const zip = XLSX.CFB.read(bytes, { type: 'buffer' });
    const entry = XLSX.CFB.find(zip, 'word/document.xml') ?? XLSX.CFB.find(zip, '/word/document.xml');
    if (!entry?.content) throw new Error('no document.xml');
    xml = Buffer.from(entry.content as Uint8Array).toString('utf8');
  } catch {
    throw new SchemeDocumentError('This is not a Word .docx file. Save it as .docx (Word 2007 or later) or as PDF and try again.');
  }

  const rows: Row[] = [];
  let depth = 0; // table nesting; only top-level tables make rows, nested ones add to the outer cell
  let row: Row | null = null;
  let cell: string[] | null = null;
  let span = 1;
  let paragraph: string[] | null = null;
  const outerParagraphs: (string[] | null)[] = []; // text boxes sit inside a paragraph
  let textStart = -1;

  const tag = /<(\/?)w:(tbl|tr|tc|p|t|tab|br|cr|gridSpan|txbxContent)\b([^>]*?)(\/?)>|<\/w:t>/g;
  let match: RegExpExecArray | null;
  while ((match = tag.exec(xml))) {
    const [all, close, name, attrs, selfClose] = match;
    if (all === '</w:t>') {
      if (textStart >= 0 && paragraph) paragraph.push(decode(xml.slice(textStart, match.index)));
      textStart = -1;
      continue;
    }
    if (selfClose && name !== 'tab' && name !== 'br' && name !== 'cr' && name !== 'gridSpan') continue;
    switch (name) {
      case 't':
        if (!close) textStart = tag.lastIndex;
        break;
      case 'tab': case 'br': case 'cr':
        paragraph?.push(' ');
        break;
      case 'txbxContent':
        if (close) paragraph = outerParagraphs.pop() ?? null;
        else { outerParagraphs.push(paragraph); paragraph = null; }
        break;
      case 'p':
        if (!close) { paragraph = []; break; }
        if (paragraph) {
          const text = paragraph.join('').replace(/\s+/g, ' ').trim();
          if (text) {
            if (depth > 0 && cell && !outerParagraphs.length) cell.push(text);
            else rows.push([text]);
          }
        }
        paragraph = null;
        break;
      case 'tbl':
        depth += close ? -1 : 1;
        break;
      case 'tr':
        if (depth !== 1) break;
        if (!close) row = [];
        else {
          if (row?.some(Boolean)) rows.push(row);
          row = null;
        }
        break;
      case 'tc':
        if (depth !== 1) break;
        if (!close) { cell = []; span = 1; }
        else if (row && cell) {
          row.push(cell.join(' ').replace(/\s+/g, ' ').trim());
          for (let i = 1; i < span; i++) row.push('');
          cell = null;
        }
        break;
      case 'gridSpan':
        if (depth === 1) span = Math.min(30, Math.max(1, Number(/w:val="(\d+)"/.exec(attrs)?.[1] ?? 1)));
        break;
    }
  }
  return rows;
}

/* ------------------------------------------------------------------ */
/* PDF                                                                   */

export class SchemeDocumentError extends Error {}

interface Piece { x: number; right: number; y: number; height: number; text: string; parts?: Piece[] }

/** One printed line: pieces at (about) the same height, left to right. */
interface Line { y: number; pieces: Piece[] }

const NUMBER = /^\d[\d,]*$/;

/**
 * Groups a page's text pieces into lines, top to bottom. Pieces within 40% of the text height of a line's baseline
 * join it, so raised text ("1st", "2nd") stays in its line; table rows are further apart than that.
 */
function linesOf(pieces: Piece[]): Line[] {
  const lines: (Line & { height: number })[] = [];
  // Taller pieces first, so a line's baseline comes from normal text rather than a raised suffix.
  for (const piece of [...pieces].sort((a, b) => b.height - a.height || b.y - a.y || a.x - b.x)) {
    const line = lines.find(item => Math.abs(item.y - piece.y) <= Math.max(2, Math.max(item.height, piece.height) * 0.4));
    if (line) line.pieces.push(piece); else lines.push({ y: piece.y, height: piece.height, pieces: [piece] });
  }
  for (const line of lines) line.pieces.sort((a, b) => a.x - b.x);
  return lines.sort((a, b) => b.y - a.y);
}

/** Pieces close together (a word gap) form one cell. */
function cellsOf(line: Line): Piece[] {
  const cells: Piece[] = [];
  for (const piece of line.pieces) {
    const last = cells[cells.length - 1];
    if (last && piece.x - last.right < Math.max(3.5, piece.height * 0.45)) {
      last.text = `${last.text}${piece.x - last.right > 0.8 ? ' ' : ''}${piece.text}`;
      last.right = Math.max(last.right, piece.right);
      last.parts!.push(piece);
    } else {
      cells.push({ ...piece, parts: [piece] });
    }
  }
  return cells;
}

interface Columns {
  /** The header's own cells (rank words split off the name heading). */
  cells: Piece[];
  /** Left edge of the name column (text left of it is the serial number). */
  nameX: number;
  /** Where the rank / total columns start (text left of it is the name). */
  firstCountX: number;
  /** Centres of the rank / total columns, in order, with their index in the row. */
  counts: { center: number; index: number }[];
  /** Index of the Total column, if the table has one. */
  total: number | null;
  width: number;
}

/** A table header line ("S.No | Point | SP | … | Total", or "Zone | Place | …"): its column positions. */
/** Rank headings, including ranks the app does not keep (IG, DIG): their columns still need their own place. */
const rankLike = (text: string) => Boolean(rankOfHeader(text)) || /^(ig|dig|igp|digp)$/i.test(text.trim());

/**
 * Narrow rank columns can sit so close to a wide heading that they print as one cell ("Sector Name IG DIG",
 * "Point name ASP"): split the rank words at the end of a heading off into their own cells.
 */
function splitHeaderCells(cells: Piece[]): Piece[] {
  const out: Piece[] = [];
  for (const cell of cells) {
    const parts = cell.parts ?? [cell];
    if (parts.length < 2 || rankLike(parts[0].text)) { out.push(cell); continue; }
    let end = parts.length;
    while (end > 1 && rankLike(parts[end - 1].text)) end--;
    if (end === parts.length) { out.push(cell); continue; }
    const head = parts.slice(0, end);
    out.push({ ...head[0], text: head.map(part => part.text).join(' '), right: head[head.length - 1].right, parts: head });
    for (const part of parts.slice(end)) out.push({ ...part, parts: [part] });
  }
  return out;
}

function headerColumns(lineCells: Piece[]): Columns | null {
  const cells = splitHeaderCells(lineCells);
  const serial = cells.findIndex(cell => /^(s\.?\s*no\.?|zone)$/i.test(cell.text.trim()));
  if (serial < 0 || serial + 1 >= cells.length) return null;
  const counts = cells.slice(serial + 2).map((cell, i) => ({ cell, index: serial + 2 + i })).filter(({ cell }) => rankLike(cell.text));
  if (counts.filter(({ cell }) => rankOfHeader(cell.text)).length < 3) return null;
  return {
    cells,
    nameX: cells[serial + 1].x - 2,
    firstCountX: counts[0].cell.x - 3,
    counts: counts.map(({ cell, index }) => ({ center: (cell.x + cell.right) / 2, index })),
    total: counts.find(({ cell }) => rankOfHeader(cell.text) === 'total')?.index ?? null,
    width: cells.length,
  };
}

/** Puts a line's cells under the header's columns: serial, name (everything up to the counts), then each count. */
function alignToColumns(cells: Piece[], columns: Columns): Row {
  const row: Row = Array.from({ length: columns.width }, () => '');
  const serialIndex = columns.counts[0].index - 2;
  const add = (index: number, text: string) => { row[index] = row[index] ? `${row[index]} ${text}` : text; };
  for (const cell of cells) {
    const center = (cell.x + cell.right) / 2;
    if (cell.right <= columns.nameX + 2 && cell.x < columns.nameX) add(serialIndex, cell.text);
    else if (center < columns.firstCountX || !NUMBER.test(cell.text.trim()) && cell.x < columns.firstCountX) add(serialIndex + 1, cell.text);
    else {
      const nearest = columns.counts.reduce((best, item) => (Math.abs(item.center - center) < Math.abs(best.center - center) ? item : best));
      add(nearest.index, cell.text);
    }
  }
  return row;
}

const HEADING = /^(zone|sector)\b|^\(.*\)$|^total$|grand\s*total|abstract/i;

const num = (cell: string | undefined) => (cell && NUMBER.test(cell.trim()) ? Number(cell.replace(/,/g, '')) : 0);

/**
 * Numbers printed on a line of their own inside a table belong to a cell merged over several rows (e.g. one DSP
 * over four points), drawn between rows. Each goes to the row it completes: the nearest row whose printed Total is
 * short by exactly that much; else the nearest row above.
 */
function placeStrayNumbers(strays: { row: Row; y: number }[], table: { row: Row; y: number }[], columns: Columns) {
  const counted = (row: Row) => columns.counts.filter(item => item.index !== columns.total).reduce((t, item) => t + num(row[item.index]), 0);
  for (const stray of strays) {
    const amount = counted(stray.row);
    const byDistance = [...table].sort((a, b) => Math.abs(a.y - stray.y) - Math.abs(b.y - stray.y));
    const short = columns.total === null ? undefined
      : byDistance.find(item => num(item.row[columns.total!]) - counted(item.row) === amount);
    const target = short ?? byDistance.find(item => item.y > stray.y) ?? byDistance[0];
    if (!target) continue;
    for (const item of columns.counts) {
      if (item.index === columns.total || !num(stray.row[item.index])) continue;
      target.row[item.index] = String(num(target.row[item.index]) + num(stray.row[item.index]));
    }
  }
  strays.length = 0;
  rebalance(table, columns, counted);
}

/**
 * A merged cell can also be printed on the baseline of a later row of its span: that row then counts more than its
 * printed Total and a row above it counts less by the same amount. Move the extra cells up to the nearest such row
 * (only into columns it has empty; the senior, leftmost ranks first, as supervisors are shared over points).
 */
function rebalance(table: { row: Row; y: number }[], columns: Columns, counted: (row: Row) => number) {
  if (columns.total === null) return;
  const totalIndex = columns.total;
  const rankIndexes = columns.counts.map(item => item.index).filter(index => index !== totalIndex);
  const gap = (row: Row) => num(row[totalIndex]) - counted(row); // > 0 short, < 0 over
  const ordered = [...table].sort((a, b) => b.y - a.y); // top to bottom
  for (let i = 0; i < ordered.length; i++) {
    const over = -gap(ordered[i].row);
    if (over <= 0 || !num(ordered[i].row[totalIndex])) continue;
    for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
      const target = ordered[j].row;
      if (gap(target) !== over) continue;
      // Cells of the over row that the target lacks, leftmost first; the first set adding up to the difference.
      const movable = rankIndexes.filter(index => num(ordered[i].row[index]) && !num(target[index]));
      let chosen: number[] | null = null;
      const search = (start: number, picked: number[], sum: number) => {
        if (chosen || sum > over) return;
        if (sum === over && picked.length) { chosen = picked; return; }
        for (let k = start; k < movable.length; k++) search(k + 1, [...picked, movable[k]], sum + num(ordered[i].row[movable[k]]));
      };
      search(0, [], 0);
      if (!chosen) continue;
      for (const index of chosen as number[]) {
        target[index] = ordered[i].row[index];
        ordered[i].row[index] = '';
      }
      break;
    }
  }
}

/**
 * Rows of a PDF scheme (one made from Word or Excel; scanned pages have no text and are refused). Inside a table,
 * each line is put under the header's columns, and a line with only name text right below a row (a name that wrapped
 * onto the next line) is joined to that row's name.
 */
export async function pdfRows(data: ArrayBuffer | Buffer): Promise<Row[]> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Run pdf.js in this process (no worker thread): give it the worker module directly.
  const worker = await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= worker;

  const bytes = new Uint8Array(data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  let doc;
  try {
    doc = await pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  } catch {
    throw new SchemeDocumentError('Could not open this PDF. If it is password-protected, save an unprotected copy.');
  }

  const rows: Row[] = [];
  let columns: Columns | null = null;
  let textPieces = 0;
  try {
    for (let p = 1; p <= Math.min(doc.numPages, 400); p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const pieces: Piece[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [, , , , x, y] = item.transform as number[];
        pieces.push({ x, right: x + item.width, y, height: item.height || 10, text: item.str.trim() });
      }
      textPieces += pieces.length;
      const lines = linesOf(pieces);
      const gaps = lines.slice(1).map((line, i) => lines[i].y - line.y).filter(gap => gap > 0).sort((a, b) => a - b);
      const pitch = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 14;
      let previous: { row: Row; y: number; data: boolean } | null = null;
      // Rows of the table being read on this page, and numbers found on lines of their own (placed at its end).
      const table: { row: Row; y: number }[] = [];
      const strays: { row: Row; y: number }[] = [];
      const endTable = () => { if (columns) placeStrayNumbers(strays, table, columns); table.length = 0; };
      // Name-only lines waiting for the next row, to see which row they belong to.
      let pendingNames: { text: string; y: number; row: Row }[] = [];
      const flushNames = (next: { row: Row; y: number } | null, nameIndex = columns ? columns.counts[0].index - 1 : 1) => {
        for (const item of pendingNames) {
          const toPrevious = previous?.data ? previous.y - item.y : Infinity;
          const toNext = next ? item.y - next.y : Infinity;
          // Usually a name wraps below its row; it belongs to the row below only when that is a numbered row and
          // clearly closer (cells centred vertically print a long name starting above the row's numbers).
          const nextNumbered = Boolean(next && next.row[nameIndex - 1] && !/total/i.test(next.row.join(' ')));
          const belowCloser = nextNumbered && toNext < toPrevious - 3;
          if (toPrevious <= pitch * 1.35 && !belowCloser) {
            previous!.row[nameIndex] = `${previous!.row[nameIndex]} ${item.text}`.trim();
            previous!.y = item.y;
          } else if (next && nextNumbered && toNext <= pitch * 1.35) {
            next.row[nameIndex] = `${item.text} ${next.row[nameIndex]}`.trim();
          } else {
            rows.push(item.row);
            previous = { row: item.row, y: item.y, data: false };
          }
        }
        pendingNames = [];
      };

      for (const line of lines) {
        const cells = cellsOf(line);
        const header = headerColumns(cells);
        if (header) {
          endTable();
          flushNames(null);
          columns = header;
          const row = header.cells.map(cell => cell.text);
          rows.push(row);
          previous = { row, y: line.y, data: false };
          continue;
        }
        const plain = cells.map(cell => cell.text);
        if (!columns || HEADING.test(plain.join(' ').trim()) || ZONE_RE.test(plain.join(' ').trim())) {
          flushNames(null);
          const row = cells.length === 1 || !columns ? plain : alignToColumns(cells, columns);
          if (!/^(grand\s*)?total\b/i.test(row.find(Boolean) ?? '')) endTable();
          rows.push(row);
          previous = { row, y: line.y, data: false };
          continue;
        }
        const row = alignToColumns(cells, columns);
        const nameIndex = columns.counts[0].index - 1;
        const serialIndex = nameIndex - 1;
        const nameOnly = row.every((cell, index) => !cell || index === nameIndex);
        // Numbers alone on a line (no serial, no name): part of a merged cell; placed when the table ends.
        if (row.every((cell, index) => !cell || (index > nameIndex && NUMBER.test(cell.trim())))) {
          strays.push({ row, y: line.y });
          continue;
        }
        // A serial number alone on a line: drawn between the rows it spans; it carries no strength.
        if (row.every((cell, index) => !cell || index === serialIndex)) continue;
        // Name text alone on a line: part of a name that wrapped (below the row above, or above the row below —
        // decided when the next row is seen), or a heading for the points below it.
        if (nameOnly) {
          pendingNames.push({ text: row[nameIndex], y: line.y, row });
          continue;
        }
        flushNames({ row, y: line.y }, nameIndex);
        rows.push(row);
        const counted = columns.counts.some(item => NUMBER.test(row[item.index] ?? ''));
        previous = { row, y: line.y, data: Boolean(row[serialIndex]) || counted };
        if (counted) table.push({ row, y: line.y });
      }
      flushNames(null);
      endTable();
    }
  } finally {
    await doc.destroy();
  }
  if (!textPieces) {
    throw new SchemeDocumentError('This PDF has no text (it looks scanned). Upload the Word or Excel scheme, or a PDF saved from it.');
  }
  return rows;
}
