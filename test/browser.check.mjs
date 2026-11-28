// End-to-end check in real Chromium (run manually: `npm run check:browser`).
// Needs devDependencies installed and Playwright available.
// 1. A JPEG with GPS goes through stripImageMetadata: the output has no EXIF.
// 2. A PDF with a known secret goes through redactPdf: the output has no text
//    layer, and the redacted area is black.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from 'pdf-lib';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript' };
const server = createServer(async (req, res) => {
  try {
    let p = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!p.startsWith(root)) throw new Error('outside root');
    if (p.endsWith('/')) p += 'index.html';
    const body = await readFile(p);
    res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end(); }
}).listen(0);
const base = `http://localhost:${server.address().port}`;

// Fixture PDF: one page, a secret line at the top, a public line lower down.
const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
const page = doc.addPage([595, 842]);
page.drawText('SECRET ACCOUNT 4111 2222', { x: 50, y: 790, size: 18, font });
page.drawText('Public paragraph', { x: 50, y: 400, size: 18, font });
const pdfBytes = Array.from(await doc.save());

const browser = await chromium.launch();
const pg = await browser.newPage();
const errors = [];
pg.on('pageerror', (e) => errors.push(e.message));
await pg.goto(base + '/examples/');

const result = await pg.evaluate(async ({ pdfBytes }) => {
  const core = await import('/src/index.js');
  const pdfjsLib = await import('/node_modules/pdfjs-dist/build/pdf.min.mjs');
  const pdfLib = await import('/node_modules/pdf-lib/dist/pdf-lib.esm.min.js');
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/node_modules/pdfjs-dist/build/pdf.worker.min.mjs';

  // Photo: a real decodable JPEG, then add EXIF with GPS-like content.
  const c = new OffscreenCanvas(40, 30);
  c.getContext('2d').fillRect(0, 0, 40, 30);
  const plain = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg' })).arrayBuffer());
  const exif = new Uint8Array([0x45,0x78,0x69,0x66,0,0, 0x4d,0x4d,0,42,0,0,0,8, 0,1, 0x88,0x25,0,4,0,0,0,1,0,0,0,26, 0,0,0,0, 0,0, 0,0,0,0]);
  const withExif = core.injectExifIntoJpeg(plain, exif);
  const blob = new Blob([withExif], { type: 'image/jpeg' });
  const clean = await core.stripImageMetadata(blob);
  const cleanBytes = new Uint8Array(await clean.arrayBuffer());

  // PDF
  const data = new Uint8Array(pdfBytes);
  const src = await pdfjsLib.getDocument({ data: data.slice() }).promise;
  const srcText = (await (await src.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
  const out = await core.redactPdf({
    pdfjsLib, pdfLib, data,
    annotations: { 0: [{ type: 'redact', x: 0, y: 0, w: 1190, h: 160 }] },
    after: (ctx, w, h) => core.drawWatermark(ctx, 'Shared copy', w, h, { style: 'tiled' }),
  });
  const red = await pdfjsLib.getDocument({ data: out.slice() }).promise;
  const p1 = await red.getPage(1);
  const outText = (await p1.getTextContent()).items.map((i) => i.str).join(' ');
  const vp = p1.getViewport({ scale: 1 });
  const cv = new OffscreenCanvas(vp.width, vp.height);
  await p1.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
  const px = cv.getContext('2d').getImageData(300, 40, 1, 1).data;

  return {
    photoHadExif: core.jpegHasExif(withExif),
    photoHasExifAfter: core.jpegHasExif(cleanBytes),
    photoType: clean.type,
    srcText,
    outText,
    pageSize: [Math.round(vp.width), Math.round(vp.height)],
    redactedPixel: Array.from(px),
  };
}, { pdfBytes });

await browser.close();
server.close();

const checks = [
  ['input photo had EXIF', result.photoHadExif === true],
  ['stripped photo has no EXIF', result.photoHasExifAfter === false],
  ['stripped photo is a JPEG', result.photoType === 'image/jpeg'],
  ['source PDF contains the secret', result.srcText.includes('SECRET ACCOUNT')],
  ['redacted PDF has no text at all', result.outText.trim() === ''],
  ['page size preserved (595 x 842)', result.pageSize[0] === 595 && result.pageSize[1] === 842],
  ['redacted area is black', result.redactedPixel[0] < 40 && result.redactedPixel[1] < 40 && result.redactedPixel[2] < 40],
  ['no page errors', errors.length === 0],
];
let failed = 0;
for (const [name, ok] of checks) { console.log((ok ? 'ok   ' : 'FAIL ') + name); if (!ok) failed++; }
if (errors.length) console.log(errors);
process.exit(failed ? 1 : 0);
