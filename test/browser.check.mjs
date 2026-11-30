// End-to-end check in real Chromium (run manually: `npm run check:browser`).
// Needs devDependencies installed and Playwright available.
// 1. A JPEG with GPS goes through stripImageMetadata: the output has no EXIF.
// 2. A PDF with a known secret goes through redactPdf: the output has no text
//    layer, and the redacted area is black.
// 3. compressImageToSize / growImageToSize respect the byte limit on real
//    encoders (JPEG, PNG with resize), and grow a small photo without passing it.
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

  // Size limits: a noisy photo compresses badly, which is the hard case.
  const noisy = (w, h) => {
    const n = new OffscreenCanvas(w, h);
    const nctx = n.getContext('2d');
    const id = nctx.createImageData(w, h);
    let seed = 7;
    for (let i = 0; i < id.data.length; i += 4) {
      for (let k = 0; k < 3; k++) {
        seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; // xorshift32
        id.data[i + k] = seed >>> 24;
      }
      id.data[i + 3] = 255;
    }
    nctx.putImageData(id, 0, 0);
    return n;
  };
  const bigJpeg = await noisy(900, 700).convertToBlob({ type: 'image/jpeg', quality: 0.95 });
  const fit100 = await core.compressImageToSize(bigJpeg, 100 * 1024);
  const fitTiny = await core.compressImageToSize(bigJpeg, 30 * 1024);
  const fitTinyResize = await core.compressImageToSize(bigJpeg, 30 * 1024, { allowResize: true });
  const bigPng = await noisy(400, 300).convertToBlob({ type: 'image/png' });
  const pngNoResize = await core.compressImageToSize(bigPng, 60 * 1024);
  const pngResize = await core.compressImageToSize(bigPng, 60 * 1024, { allowResize: true });
  const small = await noisy(200, 150).convertToBlob({ type: 'image/jpeg', quality: 0.7 });
  const grown = await core.growImageToSize(small, small.size * 3);
  const already = await core.compressImageToSize(small, small.size + 1);

  return {
    sizes: {
      bigJpeg: bigJpeg.size, fit100: fit100.blob.size, fit100Reached: fit100.reached, fit100Type: fit100.blob.type,
      fit100Exif: core.jpegHasExif(new Uint8Array(await fit100.blob.arrayBuffer())),
      bigPng: bigPng.size, pngNoResizeReached: pngNoResize.reached,
      pngResize: pngResize.blob.size, pngResizeReached: pngResize.reached, pngResizeScale: pngResize.scale, pngResizeType: pngResize.blob.type,
      small: small.size, grown: grown && grown.blob.size, grownScale: grown && grown.scale,
      alreadyUnchanged: already.unchanged && already.blob === small,
      fitTinyReached: fitTiny.reached, fitTiny: fitTiny.blob.size, fitTinyResize: fitTinyResize.blob.size, fitTinyResizeReached: fitTinyResize.reached,
    },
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
  ['photo compressed to <= 100 KB by quality alone', result.sizes.fit100Reached && result.sizes.fit100 <= 100 * 1024 && result.sizes.bigJpeg > 100 * 1024],
  ['30 KB out of reach by quality: reported, smallest returned', result.sizes.fitTinyReached === false && result.sizes.fitTiny > 30 * 1024],
  ['30 KB reached with allowResize', result.sizes.fitTinyResizeReached && result.sizes.fitTinyResize <= 30 * 1024],
  ['compressed photo is a JPEG with no EXIF', result.sizes.fit100Type === 'image/jpeg' && result.sizes.fit100Exif === false],
  ['PNG over the limit is not reached without allowResize', result.sizes.pngNoResizeReached === false],
  ['PNG fits <= 60 KB with allowResize', result.sizes.pngResizeReached && result.sizes.pngResize <= 60 * 1024 && result.sizes.pngResizeScale < 1 && result.sizes.pngResizeType === 'image/png'],
  ['photo grown, bigger than input and <= limit', result.sizes.grown > result.sizes.small && result.sizes.grown <= result.sizes.small * 3],
  ['file that already fits is returned unchanged', result.sizes.alreadyUnchanged === true],
  ['no page errors', errors.length === 0],
];
let failed = 0;
for (const [name, ok] of checks) { console.log((ok ? 'ok   ' : 'FAIL ') + name); if (!ok) failed++; }
if (errors.length) console.log(errors);
console.log(result.sizes);
process.exit(failed ? 1 : 0);
