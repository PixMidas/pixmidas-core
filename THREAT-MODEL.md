# Threat model

What pixmidas-core is meant to protect, and where it stops.

## The problem it addresses

People routinely send sensitive files to strangers' servers to do small jobs: shrinking an ID scan, blacking out an account number, removing the location from a photo. The file then sits on infrastructure they cannot see, under a privacy policy they did not read. This code does those jobs inside the browser so the file never leaves the device.

## What it does protect

1. **Your file is not uploaded.** All processing uses browser APIs (canvas, Blob, typed arrays) on bytes already in the page. The library makes no network requests. The PDF libraries it works with (pdf.js, pdf-lib) are loaded as code; your document is never sent anywhere.
2. **Stripped photos carry no original metadata.** `stripImageMetadata` re-encodes from pixels, so EXIF (including GPS), XMP, IPTC, PNG text chunks and embedded thumbnails are not written to the output. The same holds for any new file made by `compressImageToSize` and `growImageToSize`. One exception: when a photo already fits the limit, `compressImageToSize` returns the original file unchanged (`unchanged: true`), metadata included. Run `stripImageMetadata` first if you need both.
3. **GPS removal on raw EXIF is real removal.** `stripGps` zeroes the GPS IFD and its coordinate values instead of only removing the pointer, so a forensic parser cannot recover the coordinates from leftover bytes. If the block cannot be parsed safely it returns null, and callers are told to write no EXIF at all.
4. **Redacted text is gone, not covered.** `redactPdf` renders each page to pixels, burns the boxes in, and builds a new PDF from images. No text layer, fonts, form fields, annotations, attachments, JavaScript or document properties from the original are copied. The end-to-end check asserts the output contains no extractable text.

## What it does not protect against

- **A compromised device or browser.** Malware, a malicious extension or a modified page can read anything the page can read.
- **The website serving the code.** When you use a hosted site (including pixmidas.com) you trust that the code it serves is this code. You can verify by reading the network tab, or by running this repository yourself.
- **Content you leave visible.** Redaction only covers the boxes you draw. Review every page, including headers, footers and margins.
- **Blur and pixelate on short text.** They are visual effects, not redaction. Use the solid black box for anything sensitive.
- **Authenticity.** A watermark discourages reuse and shows where a copy came from if it leaks. It does not prove a document is genuine and can be removed with effort.
- **Pixel-level content.** Stripping metadata does not hide what the photo shows: a street sign, a face, a reflection.
- **The file name.** Output names are chosen by the caller. A name like `passport-john-smith.pdf` travels with the file.

## Analytics on pixmidas.com

The library itself has no analytics. The PixMidas website uses Cloudflare Web Analytics, which is cookieless and sends page-view data to the site's own origin; it never receives file contents.

## Audits

No third-party audit has been done. Reports are welcome: see [SECURITY.md](SECURITY.md).
