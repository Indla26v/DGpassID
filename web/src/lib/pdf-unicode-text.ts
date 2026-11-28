/**
 * Telugu (and any other non-Latin) text for PDFs.
 *
 * jsPDF's built-in fonts only cover Latin-1, and jsPDF cannot join Indic letters (conjuncts, vowel signs) even with a
 * Telugu font. So such text is rendered to an image with sharp (Pango + HarfBuzz shape it correctly) using the bundled
 * Noto Sans Telugu font (fonts/NotoSansTelugu.ttf, SIL Open Font License), and the image is placed on the page.
 * Plain English text stays as normal PDF text.
 */
import path from 'node:path';
import sharp from 'sharp';

const FONT_FILE = path.join(process.cwd(), 'fonts', 'NotoSansTelugu.ttf');
const DPI = 300;
const MM_PER_INCH = 25.4;

/** True when the text has characters the built-in PDF fonts cannot print. */
export function needsUnicodeImage(text: string): boolean {
  // Typographic quotes and dashes are swapped for plain ones before printing, so they do not count.
  return /[^\u0000-ÿ‘’“”–—·•]/.test(text);
}

export interface TextImageRequest {
  text: string;
  sizePt: number;
  widthMm: number;
  bold?: boolean;
  align?: 'left' | 'center' | 'right';
}

export interface TextImage {
  dataUrl: string;
  widthMm: number;
  heightMm: number;
}

export const textImageKey = (request: TextImageRequest) =>
  [request.sizePt, request.widthMm.toFixed(2), request.bold ? 'b' : '', request.align ?? 'left', request.text].join('|');

const escapeMarkup = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Renders one block of text (wrapped to the width) as a transparent PNG. */
export async function renderTextImage(request: TextImageRequest): Promise<TextImage> {
  const widthPx = Math.max(16, Math.round((request.widthMm / MM_PER_INCH) * DPI));
  const markup = `<span foreground="#0f172a"${request.bold ? ' font_weight="bold"' : ''}>${escapeMarkup(request.text)}</span>`;
  const { data, info } = await sharp({
    text: {
      text: markup,
      font: `Noto Sans Telugu ${request.sizePt}`,
      fontfile: FONT_FILE,
      width: widthPx,
      dpi: DPI,
      align: request.align === 'center' ? 'centre' : request.align ?? 'left',
      wrap: 'word-char',
      rgba: true,
    },
  }).png().toBuffer({ resolveWithObject: true });
  return {
    dataUrl: `data:image/png;base64,${data.toString('base64')}`,
    widthMm: (info.width / DPI) * MM_PER_INCH,
    heightMm: (info.height / DPI) * MM_PER_INCH,
  };
}

/** Renders every distinct request once. */
export async function renderTextImages(requests: TextImageRequest[]): Promise<Map<string, TextImage>> {
  const unique = new Map(requests.map(request => [textImageKey(request), request]));
  const images = new Map<string, TextImage>();
  for (const [key, request] of unique) images.set(key, await renderTextImage(request));
  return images;
}
