# pixmidas-core

[![test](https://github.com/PixMidas/pixmidas-core/actions/workflows/test.yml/badge.svg)](https://github.com/PixMidas/pixmidas-core/actions/workflows/test.yml)

Photo and document privacy that runs in the browser. Your files are never uploaded.

- **Strip photo metadata**: GPS location, camera, date, XMP and text chunks, by redrawing the image.
- **Erase GPS from EXIF** while keeping date and camera details, on raw bytes.
- **Redact PDFs so the text cannot be recovered**: pages are flattened to pixels with the boxes burned in, and a new PDF is written.
- **Watermark document copies**, for example "Sent to X on DATE, for Y only", with text that always fits the page.
- **Fit a photo under a size limit** ("JPEG, max 200 KB") without ever going over it, or grow one up to a minimum size.

This is the processing code behind the privacy tools on [PixMidas](https://www.pixmidas.com): the [EXIF remover](https://www.pixmidas.com/tools/exif-remover/), the [document redactor](https://www.pixmidas.com/tools/document-redactor/) and the HEIC to JPG converter's GPS guard. We publish it so anyone can check what happens to a file, instead of taking our word for it.

No dependencies. Plain ES modules. MIT licence.

## Why

Most "free online" tools upload your file to a server to process it. For an ID card, a contract or a photo taken at home, that upload is the risk. Everything here works on the bytes in the page: open your browser's network tab while using it and you will see no request carrying your file.

## Install

Not on npm yet. Install a tagged release from GitHub, or copy `src/`:

```sh
npm install github:PixMidas/pixmidas-core#v1.0.0
```

## Usage

### Strip all metadata from a photo (browser)

```js
import { stripImageMetadata, hasMetadata } from 'pixmidas-core';

const clean = await stripImageMetadata(file);           // JPEG, PNG or WebP Blob in, Blob out
hasMetadata(new Uint8Array(await clean.arrayBuffer()), clean.type); // false
```

The image is decoded, drawn on a canvas and encoded again. A canvas holds pixels only, so nothing from the original file is carried over. Orientation is applied first, so the result is upright. JPEG and WebP are re-encoded (quality 0.95 and 0.92), so the file is not bit-identical to the original.

### Remove only the GPS block from EXIF (any JS runtime)

```js
import { stripGps, injectExifIntoJpeg } from 'pixmidas-core/exif';

const cleaned = stripGps(exifBlock);   // exifBlock starts with "Exif\0\0"
if (cleaned) jpeg = injectExifIntoJpeg(jpeg, cleaned);
// null means the block could not be parsed safely: write no EXIF at all.
```

`stripGps` removes the GPSInfo pointer from IFD0 **and zeroes the GPS IFD and its coordinate values**, so the location is gone from the bytes, not just unlinked. Date, camera model and orientation are kept.

### Redact a PDF (browser, with pdf.js and pdf-lib)

```js
import * as pdfjsLib from 'pdfjs-dist';
import * as pdfLib from 'pdf-lib';
import { redactPdf, drawWatermark } from 'pixmidas-core';

const bytes = await redactPdf({
  pdfjsLib, pdfLib,
  data: await file.arrayBuffer(),
  // boxes per 0-based page, in pixels at scale 2 (an A4 page is 1190 x 1684)
  annotations: { 0: [{ type: 'redact', x: 100, y: 200, w: 600, h: 40 }] },
  after: (ctx, w, h) => drawWatermark(ctx, 'Shared copy, 27/11/2026', w, h, { style: 'tiled' }),
});
```

Use `type: 'redact'` (solid black) for anything sensitive. `blur` and `pixelate` exist for faces and backgrounds; a light blur over short text such as a number can sometimes be guessed.

### Fit a photo under a size limit (browser)

```js
import { compressImageToSize, growImageToSize } from 'pixmidas-core';

const r = await compressImageToSize(file, 200 * 1024);   // "JPEG, at most 200 KB"
if (r.reached) upload(r.blob);                           // r.blob.size <= 204800, always
else console.log('smallest possible:', r.blob.size);      // the limit is out of reach

// Many forms also check the dimensions, so a smaller pixel size is opt-in:
await compressImageToSize(file, 50 * 1024, { allowResize: true });

// Some forms set a minimum too ("between 20 and 50 KB"):
const g = await growImageToSize(smallFile, 50 * 1024);   // null if it cannot grow
```

A limit is a ceiling, not a target: a form that allows 200 KB rejects 201 KB. So the search keeps the largest result at or under the limit (the best quality that fits) and never returns one above it. JPEG and WebP lower the encoder quality first; PNG has no quality setting, so it needs `allowResize` (or `type: 'image/jpeg'`). `growImageToSize` adds real image data only: a higher quality first, then a larger pixel size (at most 4x and 8000 px). Outputs are redrawn from pixels, so they carry no metadata. Some sites count 1 KB as 1,000 bytes: aim about 10% under the stated limit when in doubt.

`searchQuality(encode, maxBytes)` and `searchScale(encode, maxBytes, { min, max })` are the pure search steps behind these functions. They work in any runtime with any encoder that returns an object with a `size`.

### Watermark a canvas

```js
import { drawWatermark } from 'pixmidas-core/watermark';
drawWatermark(ctx, 'For Dupont Lettings only, 27/11/2026', canvas.width, canvas.height, { style: 'tiled', opacity: 0.3 });
```

Styles: `tiled` (repeated over the page, hardest to crop out), `diagonal`, `center`, `footer`. Long text is shrunk to fit. Keep opacity low enough that the document stays readable: offices may refuse a copy where the watermark hides details or a QR code.

## What it protects against, and what it does not

See [THREAT-MODEL.md](THREAT-MODEL.md). In short: it keeps your file off third-party servers and removes what it says it removes. It does not protect a device that is already compromised, it cannot make a document authentic, and a watermark only discourages reuse.

## Tests

```sh
npm test                 # 25 unit tests, pure functions, Node 20+
npm run check:browser    # 16 end-to-end checks in Chromium (needs npm install and Playwright)
```

The browser check builds a PDF containing a secret line, redacts it, and asserts the output has no text layer at all, keeps the page size, and is black in the redacted area. It checks that a photo with EXIF comes out with none, and that size limits hold on the browser's real JPEG and PNG encoders (including the cases that cannot be reached). Both run on every push in GitHub Actions.

## Demo

`npm install`, serve the repository root with any static server, and open `/examples/`.

## Status

Version 1.0. The public API (everything exported from `pixmidas-core` and the subpaths in `package.json`) follows [semantic versioning](https://semver.org): no breaking change without a new major version. See [CHANGELOG.md](CHANGELOG.md).

pixmidas.com runs this package for the EXIF remover, the document redactor and the HEIC to JPG GPS guard, so that code is the code the site serves. The size-limit functions are extracted from the PixMidas image compressor; the site will import them from here in a later update. Not yet included: the PDF compressor and the HEIC decoder wrapper.

Bug reports and questions: [GitHub issues](https://github.com/PixMidas/pixmidas-core/issues). Security problems: see [SECURITY.md](SECURITY.md).

## Licence

MIT. See [LICENSE](LICENSE). pdf.js (Apache-2.0) and pdf-lib (MIT) are used only as development dependencies and are not bundled.
