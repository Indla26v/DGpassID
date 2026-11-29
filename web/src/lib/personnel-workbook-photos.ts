type WorkbookPart = { content?: Uint8Array | string };
type WorkbookParts = Record<string, WorkbookPart>;

export type PersonnelPicture = { bytes: Uint8Array; mime: string };
export type EmbeddedPersonnelPhoto = PersonnelPicture | { error: string; candidates: PersonnelPicture[] };

const imageMime = new Map([
  ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'], ['png', 'image/png'], ['webp', 'image/webp'],
]);

function packageTarget(source: string, target: string): string {
  if (!target || /[:?#\\]/.test(target) || target.startsWith('//')) return '';
  const parts = target.startsWith('/') ? [] : source.split('/').slice(0, -1);
  for (const piece of target.split('/')) {
    if (!piece || piece === '.') continue;
    if (piece === '..') {
      if (!parts.length) return '';
      parts.pop();
    } else {
      parts.push(piece);
    }
  }
  return parts.join('/');
}

function packageXml(files: WorkbookParts, path: string): Document | undefined {
  const content = files[path]?.content;
  if (!content) return;
  const document = new DOMParser().parseFromString(
    typeof content === 'string' ? content : new TextDecoder().decode(content),
    'application/xml',
  );
  if (document.documentElement.localName !== 'parsererror') return document;
}

function relationships(files: WorkbookParts, source: string, kind: string) {
  const folderEnd = source.lastIndexOf('/') + 1;
  const path = `${source.slice(0, folderEnd)}_rels/${source.slice(folderEnd)}.rels`;
  const xml = packageXml(files, path);
  const targets = new Map<string, string>();
  for (const node of Array.from(xml?.documentElement.children ?? [])) {
    const id = node.getAttribute('Id');
    if (node.localName !== 'Relationship' || !id || node.getAttribute('TargetMode') === 'External' ||
        !node.getAttribute('Type')?.endsWith(`/${kind}`)) continue;
    const target = packageTarget(source, node.getAttribute('Target') || '');
    if (target) targets.set(id, target);
  }
  return targets;
}

const byName = (node: Document | Element, name: string) => node.getElementsByTagNameNS('*', name);
const child = (node: Element, name: string) => Array.from(node.children).find(item => item.localName === name);
const relatedId = (node: Element, name: string) =>
  Array.from(node.attributes).find(attribute => attribute.localName === name && attribute.namespaceURI)?.value ?? '';

const EMU_PER_POINT = 12700;

/** Row positions on the sheet in EMU, from the row heights (custom heights, else the sheet's default). */
function rowLocator(worksheet: Document) {
  const format = byName(worksheet, 'sheetFormatPr').item(0);
  const defaultHeight = (Number(format?.getAttribute('defaultRowHeight')) || 15) * EMU_PER_POINT;
  const heights = new Map<number, number>();
  for (const row of Array.from(byName(worksheet, 'row'))) {
    const index = Number(row.getAttribute('r')) - 1;
    const height = Number(row.getAttribute('ht'));
    if (index >= 0 && height > 0) heights.set(index, height * EMU_PER_POINT);
  }
  const height = (index: number) => heights.get(index) ?? defaultHeight;
  const tops = [0];
  const top = (index: number) => {
    if (!Number.isFinite(index) || index < 0) return 0;
    while (tops.length <= index) tops.push(tops[tops.length - 1] + height(tops.length - 1));
    return tops[index];
  };
  /** The 0-based row containing a position, searching from a row near it. */
  const at = (position: number, near: number) => {
    let index = Number.isFinite(near) && near >= 0 ? near : 0;
    while (index > 0 && top(index) > position) index -= 1;
    while (top(index + 1) <= position) index += 1;
    return index;
  };
  return { top, at };
}

export function readEmbeddedPersonnelPhotos(
  files: WorkbookParts | undefined, sheetName: string, photoColumn: number, sourceRows: ReadonlySet<number>,
): Map<number, EmbeddedPersonnelPhoto> {
  const results = new Map<number, EmbeddedPersonnelPhoto>();
  if (!files || typeof DOMParser === 'undefined') return results;

  const workbookPath = 'xl/workbook.xml';
  const workbook = packageXml(files, workbookPath);
  if (!workbook) return results;
  const sheet = Array.from(byName(workbook, 'sheet')).find(item => item.getAttribute('name') === sheetName);
  if (!sheet) return results;
  const sheetPath = relationships(files, workbookPath, 'worksheet').get(relatedId(sheet, 'id'));
  if (!sheetPath) return results;
  const worksheet = packageXml(files, sheetPath);
  if (!worksheet) return results;
  const drawings = relationships(files, sheetPath, 'drawing');
  const picturesByRow = new Map<number, { candidates: PersonnelPicture[]; unreadable: boolean }>();
  const rowOf = rowLocator(worksheet);

  for (const drawing of Array.from(byName(worksheet, 'drawing'))) {
    const drawingPath = drawings.get(relatedId(drawing, 'id'));
    if (!drawingPath) continue;
    const xml = packageXml(files, drawingPath);
    if (!xml) continue;
    const images = relationships(files, drawingPath, 'image');

    for (const anchor of Array.from(xml.documentElement.children)) {
      if (anchor.localName !== 'oneCellAnchor' && anchor.localName !== 'twoCellAnchor') continue;
      const topLeft = child(anchor, 'from');
      const picture = child(anchor, 'pic');
      // Excel also stores photos as the picture fill of a resized shape.
      const shape = child(anchor, 'sp');
      const properties = shape && child(shape, 'spPr');
      const fill = properties && child(properties, 'blipFill');
      const image = picture
        ? byName(picture, 'blip').item(0)
        : fill && child(fill, 'blip');
      if (!topLeft || (!picture && !image)) continue;
      // A picture belongs to the row its middle is in: pictures often start at the very bottom of the row above.
      const bottomRight = child(anchor, 'to');
      const extent = child(anchor, 'ext');
      const fromRow = Number(child(topLeft, 'row')?.textContent ?? NaN);
      const fromOffset = Number(child(topLeft, 'rowOff')?.textContent ?? 0);
      const toPosition = bottomRight
        ? rowOf.top(Number(child(bottomRight, 'row')?.textContent ?? NaN)) + Number(child(bottomRight, 'rowOff')?.textContent ?? 0)
        : rowOf.top(fromRow) + fromOffset + Number(extent?.getAttribute('cy') ?? 0);
      const row = rowOf.at((rowOf.top(fromRow) + fromOffset + toPosition) / 2, fromRow) + 1;
      const column = Number(child(topLeft, 'col')?.textContent ?? NaN);
      const toColumn = bottomRight ? Number(child(bottomRight, 'col')?.textContent ?? NaN) : column;
      if ((column !== photoColumn && toColumn !== photoColumn) || !sourceRows.has(row)) continue;

      const entry = picturesByRow.get(row) ?? { candidates: [], unreadable: false };
      picturesByRow.set(row, entry);
      const imagePath = image ? images.get(relatedId(image, 'embed')) : undefined;
      const mime = imageMime.get(imagePath?.split('.').pop()?.toLowerCase() ?? '');
      const bytes = imagePath ? files[imagePath]?.content : undefined;
      if (!mime || !(bytes instanceof Uint8Array) || bytes.length === 0 || bytes.length > 20 * 1024 * 1024) {
        entry.unreadable = true;
      } else if (!entry.candidates.some(photo => photo.bytes === bytes ||
          (photo.bytes.length === bytes.length && photo.bytes.every((byte, index) => byte === bytes[index])))) {
        entry.candidates.push({ bytes, mime });
      }
    }
  }
  for (const [row, { candidates, unreadable }] of picturesByRow) {
    if (candidates.length === 1 && !unreadable) results.set(row, candidates[0]);
    else results.set(row, {
      error: candidates.length > 1
        ? 'More than one picture is anchored to this row. Choose the correct photo.'
        : 'An embedded picture could not be read. Choose a usable photo or upload a replacement.',
      candidates,
    });
  }
  return results;
}

/**
 * Pictures in an old-format Excel file (.xls, Excel 97-2003). They are kept in the workbook stream: the image bytes in
 * the drawing group's picture store, and on each sheet a shape per picture with its cell anchor. Each picture belongs
 * to the row its middle is in, as for .xlsx. `workbookStream` is the "Workbook" stream of the file.
 */
export function readXlsPersonnelPhotos(
  workbookStream: Uint8Array, photoColumn: number, sourceRows: ReadonlySet<number>,
): Map<number, EmbeddedPersonnelPhoto> {
  const results = new Map<number, EmbeddedPersonnelPhoto>();
  const view = new DataView(workbookStream.buffer, workbookStream.byteOffset, workbookStream.byteLength);
  const u16 = (b: DataView, at: number) => b.getUint16(at, true);
  const u32 = (b: DataView, at: number) => b.getUint32(at, true);

  // BIFF records: the drawing group (with its CONTINUE records) and the first worksheet's drawing records.
  const group: Uint8Array[] = [];
  const sheet: Uint8Array[] = [];
  let section: 'globals' | 'first-sheet' | 'other' = 'globals';
  let sheetsSeen = 0;
  let last: 'group' | 'sheet' | null = null;
  for (let i = 0; i + 4 <= view.byteLength;) {
    const type = u16(view, i), length = u16(view, i + 2);
    const data = workbookStream.subarray(i + 4, i + 4 + length);
    i += 4 + length;
    if (type === 0x0809 && length >= 4) { // BOF
      const kind = u16(view, i - length + 2);
      section = kind === 0x0005 ? 'globals' : kind === 0x0010 && sheetsSeen++ === 0 ? 'first-sheet' : 'other';
      last = null;
    } else if (type === 0x00EB && section === 'globals') { group.push(data); last = 'group'; }
    else if (type === 0x00EC && section === 'first-sheet') { sheet.push(data); last = 'sheet'; }
    else if (type === 0x003C && last) { (last === 'group' ? group : sheet).push(data); }
    else last = null;
  }
  const join = (parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  };
  const dgg = join(group);
  const dg = join(sheet);
  if (!dgg.length || !dg.length) return results;

  // OfficeArt records: u16 version / instance, u16 type, u32 length.
  type Art = { version: number; instance: number; type: number; start: number; end: number };
  const children = (bytes: Uint8Array, start: number, end: number): Art[] => {
    const b = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: Art[] = [];
    for (let i = start; i + 8 <= end;) {
      const vi = u16(b, i), length = u32(b, i + 4);
      out.push({ version: vi & 0xf, instance: vi >> 4, type: u16(b, i + 2), start: i + 8, end: Math.min(i + 8 + length, end) });
      i += 8 + length;
    }
    return out;
  };

  // Picture store: one entry per picture, in order (a shape's "pib" is its 1-based position here).
  const pictures: (PersonnelPicture | null)[] = [];
  const dggView = new DataView(dgg.buffer, dgg.byteOffset, dgg.byteLength);
  for (const container of children(dgg, 0, dgg.length).filter(item => item.type === 0xF000)) {
    for (const store of children(dgg, container.start, container.end).filter(item => item.type === 0xF001)) {
      for (const entry of children(dgg, store.start, store.end)) {
        const nameLength = dgg[entry.start + 33] ?? 0;
        const blip = entry.start + 36 + nameLength;
        if (entry.type !== 0xF007 || blip + 8 > entry.end) { pictures.push(null); continue; }
        const instance = u16(dggView, blip) >> 4, type = u16(dggView, blip + 2), length = u32(dggView, blip + 4);
        const mime = type === 0xF01D || type === 0xF02A ? 'image/jpeg' : type === 0xF01E ? 'image/png' : '';
        if (!mime) { pictures.push(null); continue; }
        // JPEG and PNG pictures carry one or two 16-byte ids, then a 1-byte tag, before the image bytes.
        const ids = [0x46B, 0x6E3, 0x6E1, 0x7A9].includes(instance) ? 32 : 16;
        const bytes = dgg.slice(blip + 8 + ids + 1, Math.min(blip + 8 + length, dgg.length));
        pictures.push(bytes.length && bytes.length <= 20 * 1024 * 1024 ? { bytes, mime } : null);
      }
    }
  }

  // Shapes on the sheet: the picture (property 0x0104) and the cell anchor of each.
  const dgView = new DataView(dg.buffer, dg.byteOffset, dg.byteLength);
  const picturesByRow = new Map<number, { candidates: PersonnelPicture[]; unreadable: boolean }>();
  const visit = (start: number, end: number) => {
    for (const item of children(dg, start, end)) {
      if (item.version !== 0xF) continue;
      if (item.type !== 0xF004) { visit(item.start, item.end); continue; }
      let pib = 0;
      let anchor: number[] | null = null;
      for (const part of children(dg, item.start, item.end)) {
        if (part.type === 0xF00B) {
          for (let k = 0; k < part.instance && part.start + k * 6 + 6 <= part.end; k++) {
            if ((u16(dgView, part.start + k * 6) & 0x3fff) === 0x0104) pib = u32(dgView, part.start + k * 6 + 2);
          }
        } else if (part.type === 0xF010 && part.end - part.start >= 18) {
          anchor = Array.from({ length: 8 }, (_, n) => u16(dgView, part.start + 2 + n * 2));
        }
      }
      if (!pib || !anchor) continue;
      const [col1, , row1, dy1, col2, , row2, dy2] = anchor;
      if (col1 !== photoColumn && col2 !== photoColumn) continue;
      // Row offsets are in 1/256 of the row height.
      const row = Math.floor(((row1 + dy1 / 256) + (row2 + dy2 / 256)) / 2) + 1;
      if (!sourceRows.has(row)) continue;
      const entry = picturesByRow.get(row) ?? { candidates: [], unreadable: false };
      picturesByRow.set(row, entry);
      const picture = pictures[pib - 1];
      if (!picture) entry.unreadable = true;
      else if (!entry.candidates.some(photo => photo.bytes.length === picture.bytes.length &&
          photo.bytes.every((byte, index) => byte === picture.bytes[index]))) entry.candidates.push(picture);
    }
  };
  visit(0, dg.length);

  for (const [row, { candidates, unreadable }] of picturesByRow) {
    if (candidates.length === 1 && !unreadable) results.set(row, candidates[0]);
    else results.set(row, {
      error: candidates.length > 1
        ? 'More than one picture is anchored to this row. Choose the correct photo.'
        : 'An embedded picture could not be read. Choose a usable photo or upload a replacement.',
      candidates,
    });
  }
  return results;
}
