# Changelog

This project follows [semantic versioning](https://semver.org). The public API is everything exported from `pixmidas-core` and from the subpaths listed in `package.json` (`/exif`, `/strip`, `/compress`, `/redact`, `/watermark`).

## 1.0.0 (2026-11-30)

First stable release. The 0.1 API is unchanged; this release adds size limits and commits to semver.

Added
- `compressImageToSize(file, maxBytes, opts)`: fit a JPEG, PNG or WebP under a byte limit. Returns the largest result at or under the limit and never one above it. `allowResize` (off by default) also lowers the pixel size; `type` changes the output format. Reports `reached: false`, with the smallest output, when the limit cannot be met.
- `growImageToSize(file, maxBytes, opts)`: make a photo bigger, up to a limit, for forms with a minimum size. Higher quality first, then a larger pixel size (at most 4x and 8000 px). Returns `null` when it cannot grow.
- `searchQuality` and `searchScale`: the pure search steps behind both, usable with any encoder in any runtime.
- New subpath export `pixmidas-core/compress`.
- 8 unit tests (25 in total) and 8 browser checks (16 in total), run in GitHub Actions on every push.
- Demo page: a "fit under a size limit" section.

Changed
- Supported Node versions for the unit tests: 20 and later (tested on 20 and 22 in CI). Node 18 is end-of-life and was never tested.
- Internal: browser decode and encode helpers moved from `strip.js` to `canvas.js` (not exported). `stripImageMetadata` behaves exactly as before.

## 0.1.0 (2026-11-28)

First public release: `stripImageMetadata`, EXIF helpers (`stripGps`, `readOrientation`, `resetOrientation`, `injectExifIntoJpeg`, `hasMetadata` and per-format checks), PDF redaction (`redactPdf`, `burnIn`, `applyAnnotation`, `renderPdfPage`, `pagesToPdf`) and watermarks (`drawWatermark`, `fitFont`).
