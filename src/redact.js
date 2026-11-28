// Redaction that cannot be undone.
//
// Drawing a black box over text in a PDF editor usually leaves the text in the
// file underneath. Here every page is rendered to pixels, the boxes are burned
// into those pixels, and a NEW PDF is built from the images. No text layer and
// none of the original document's objects or properties are carried over.
//
// Browser only (canvas). PDF rendering uses pdf.js and PDF writing uses pdf-lib;
// both are passed in, so this package has no dependencies of its own.
//
// Extracted from the PixMidas Document Redactor.

/** @typedef {{ type: 'redact'|'blur'|'pixelate'|'highlight', x: number, y: number, w: number, h: number, intensity?: number }} Annotation */

/**
 * Draw one annotation onto ctx, reading pixels from src (the unedited page).
 * 'redact' is a solid black box: use it for anything sensitive. Blur and
 * pixelate hide content visually but a light blur on short text can be guessed.
 * @param {CanvasRenderingContext2D} ctx
 * @param {HTMLCanvasElement|OffscreenCanvas} src
 * @param {Annotation} ann
 */
export function applyAnnotation(ctx, src, ann) {
  const x = Math.round(ann.x), y = Math.round(ann.y);
  const w = Math.round(ann.w), h = Math.round(ann.h);
  if (w < 2 || h < 2) return;

  if (ann.type === 'redact') {
    ctx.fillStyle = '#000000';
    ctx.fillRect(x, y, w, h);
  } else if (ann.type === 'blur') {
    // Downsample then upsample: ctx.filter is ignored on older iOS Safari.
    const ratio = Math.max(4, ann.intensity || 10);
    const sw = Math.max(1, Math.round(w / ratio));
    const sh = Math.max(1, Math.round(h / ratio));
    const tmp = canvas(sw, sh);
    const t = tmp.getContext('2d');
    t.imageSmoothingEnabled = true;
    t.drawImage(src, x, y, w, h, 0, 0, sw, sh);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(tmp, 0, 0, sw, sh, x, y, w, h);
  } else if (ann.type === 'pixelate') {
    const cell = Math.max(2, Math.round(ann.intensity || 10));
    const pw = Math.max(1, Math.floor(w / cell));
    const ph = Math.max(1, Math.floor(h / cell));
    const small = canvas(pw, ph);
    small.getContext('2d').drawImage(src, x, y, w, h, 0, 0, pw, ph);
    const big = canvas(w, h);
    const b = big.getContext('2d');
    b.imageSmoothingEnabled = false;
    b.drawImage(small, 0, 0, pw, ph, 0, 0, w, h);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(big, x, y);
    ctx.imageSmoothingEnabled = true;
  } else if (ann.type === 'highlight') {
    ctx.fillStyle = 'rgba(255, 215, 0, 0.42)';
    ctx.fillRect(x, y, w, h);
  }
}

/**
 * Return a new canvas: the page with every annotation burned in.
 * @param {HTMLCanvasElement|OffscreenCanvas} page
 * @param {Annotation[]} annotations
 * @param {(ctx: CanvasRenderingContext2D, w: number, h: number) => void} [after] e.g. a watermark
 */
export function burnIn(page, annotations, after) {
  const out = canvas(page.width, page.height);
  const ctx = out.getContext('2d');
  ctx.drawImage(page, 0, 0);
  for (const ann of annotations || []) applyAnnotation(ctx, page, ann);
  if (after) after(ctx, out.width, out.height);
  return out;
}

/**
 * Render page `index` (0-based) of a pdf.js document to a canvas.
 * @param {any} pdfDoc result of pdfjsLib.getDocument(...).promise
 * @param {number} index
 * @param {number} [scale=2] 2 keeps small print readable after flattening
 */
export async function renderPdfPage(pdfDoc, index, scale = 2) {
  const page = await pdfDoc.getPage(index + 1);
  const viewport = page.getViewport({ scale });
  const out = canvas(Math.round(viewport.width), Math.round(viewport.height));
  await page.render({ canvasContext: out.getContext('2d'), viewport }).promise;
  return out;
}

/**
 * Build a new PDF from flattened page canvases.
 * @param {{ PDFDocument: any }} pdfLib the pdf-lib module
 * @param {(HTMLCanvasElement|OffscreenCanvas)[]} pages canvases rendered at `scale`
 * @param {number} [scale=2] same scale used to render, so page sizes match the original
 * @returns {Promise<Uint8Array>}
 */
export async function pagesToPdf(pdfLib, pages, scale = 2) {
  const doc = await pdfLib.PDFDocument.create();
  for (const page of pages) {
    const png = await toPngBytes(page);
    const img = await doc.embedPng(png);
    const w = img.width / scale, h = img.height / scale;
    doc.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
  }
  return doc.save();
}

/**
 * Whole pipeline: open a PDF, burn in annotations page by page, write a new PDF.
 * @param {{ pdfjsLib: any, pdfLib: any, data: ArrayBuffer|Uint8Array, annotations: Record<number, Annotation[]>, scale?: number, after?: Function }} p
 * annotations are keyed by 0-based page index, in canvas pixels at `scale`.
 * @returns {Promise<Uint8Array>}
 */
export async function redactPdf({ pdfjsLib, pdfLib, data, annotations, scale = 2, after }) {
  const pdfDoc = await pdfjsLib.getDocument({ data }).promise;
  const pages = [];
  for (let i = 0; i < pdfDoc.numPages; i++) {
    const page = await renderPdfPage(pdfDoc, i, scale);
    pages.push(burnIn(page, annotations[i] || [], after));
  }
  return pagesToPdf(pdfLib, pages, scale);
}

function canvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

async function toPngBytes(c) {
  const blob = typeof c.convertToBlob === 'function'
    ? await c.convertToBlob({ type: 'image/png' })
    : await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed'))), 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}
