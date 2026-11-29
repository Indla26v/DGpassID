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
