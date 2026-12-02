/**
 * Reads an uploaded scheme file of any supported kind into a draft for review:
 * Excel (.xlsx / .xlsm / .xls), Word (.docx) or PDF (made from Word or Excel, not scanned). Server only.
 */
import { parseSchemeSheets, parseSchemeWorkbook } from './parse-scheme';
import { docxRows, pdfRows, SchemeDocumentError, splitIntoZoneParts } from './document-rows';
import type { SchemeDraft } from './scheme-tree';

export { SchemeDocumentError };

export const SCHEME_FILE_TYPES = '.xlsx,.xlsm,.xls,.docx,.pdf';

export type SchemeFileKind = 'excel' | 'word' | 'pdf';

/** The kind of scheme file by its name, or null when it is not one the app reads. */
export function schemeFileKind(fileName: string): SchemeFileKind | null {
  if (/\.(xlsx|xlsm|xls)$/i.test(fileName)) return 'excel';
  if (/\.docx$/i.test(fileName)) return 'word';
  if (/\.pdf$/i.test(fileName)) return 'pdf';
  return null;
}

export async function readSchemeFile(fileName: string, data: ArrayBuffer): Promise<SchemeDraft> {
  const kind = schemeFileKind(fileName);
  if (kind === 'excel') return parseSchemeWorkbook(data);
  if (kind === 'word') {
    const rows = docxRows(data);
    const draft = parseSchemeSheets(splitIntoZoneParts(rows), 'part');
    // A table drawn with text boxes comes out one value per line ("S.No", "Point", "SP", …) and cannot be read.
    const boxed = rows.some((row, i) => row.length === 1 && /^s\.?\s*no\.?$/i.test(row[0])
      && rows.slice(i + 1, i + 4).every(next => next.length === 1 && next[0].length < 30));
    if (boxed) {
      draft.warnings.unshift({ level: 'warning', message: 'Part of this document is laid out in text boxes instead of a table and could not be read. Check the zones whose totals do not match the abstract, or upload a PDF of the same document, which reads those parts.' });
    }
    return draft;
  }
  if (kind === 'pdf') return parseSchemeSheets(splitIntoZoneParts(await pdfRows(data)), 'part');
  throw new SchemeDocumentError(/\.doc$/i.test(fileName)
    ? 'Old Word files (.doc) cannot be read. Save it as .docx or PDF and upload that.'
    : 'Upload the scheme as an Excel (.xlsx), Word (.docx) or PDF file.');
}
