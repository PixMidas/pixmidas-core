// Metadata detection and EXIF editing on raw bytes.
//
// Everything in this file is pure: Uint8Array in, Uint8Array (or a value) out.
// No DOM, no network, no dependencies. It runs the same in a browser, a worker
// or Node, which is also how the tests run it.
//
// Extracted from the PixMidas tools (EXIF remover, HEIC to JPG).

const EXIF_SIG = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // "Exif\0\0"
const TIFF = 6; // offset of the TIFF header inside an "Exif\0\0"-prefixed block

/**
 * JPEG: true if an APP1 segment starts with "Exif\0\0".
 * Stops at SOS/EOI, so image data is never scanned.
 * @param {Uint8Array} bytes
 */
export function jpegHasExif(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1];
    if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
    const segLen = (bytes[i + 2] << 8) | bytes[i + 3];
    if (marker === 0xe1 && i + 9 < bytes.length) {
      if (EXIF_SIG.every((b, k) => bytes[i + 4 + k] === b)) return true;
    }
    i += 2 + segLen;
  }
  return false;
}

/**
 * PNG: true if a text or EXIF chunk (tEXt, iTXt, zTXt, eXIf) is present.
 * @param {Uint8Array} bytes
 */
export function pngHasMetadata(bytes) {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!SIG.every((b, k) => bytes[k] === b)) return false;
  let i = 8;
  while (i + 8 < bytes.length) {
    const len = ((bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'eXIf') return true;
    if (type === 'IEND') break;
    i += 12 + len; // length + type + data + CRC
  }
  return false;
}

/**
 * WebP: true if an EXIF chunk exists or the VP8X header flags EXIF (bit 3).
 * @param {Uint8Array} bytes
 */
export function webpHasExif(bytes) {
  if (bytes.length < 12) return false;
  const str = (a, b) => String.fromCharCode(...bytes.subarray(a, b));
  if (str(0, 4) !== 'RIFF' || str(8, 12) !== 'WEBP') return false;
  let i = 12;
  while (i + 8 <= bytes.length) {
    const fourcc = str(i, i + 4);
    const size = (bytes[i + 4] | (bytes[i + 5] << 8) | (bytes[i + 6] << 16) | (bytes[i + 7] << 24)) >>> 0;
    if (fourcc === 'EXIF') return true;
    if (fourcc === 'VP8X' && i + 8 < bytes.length && (bytes[i + 8] & 0x08)) return true;
    if (size === 0) break;
    i += 8 + size + (size % 2); // chunks are padded to an even size
  }
  return false;
}

/**
 * Convenience dispatcher by MIME type.
 * @param {Uint8Array} bytes
 * @param {string} mime image/jpeg | image/png | image/webp
 */
export function hasMetadata(bytes, mime) {
  if (mime === 'image/jpeg') return jpegHasExif(bytes);
  if (mime === 'image/png') return pngHasMetadata(bytes);
  if (mime === 'image/webp') return webpHasExif(bytes);
  return false;
}

/**
 * Read the EXIF Orientation tag (0x0112) from an "Exif\0\0"-prefixed block.
 * Returns 1 (normal) when absent or unreadable.
 * @param {Uint8Array} exif
 */
export function readOrientation(exif) {
  if (!exif || exif.length < 14) return 1;
  const le = exif[TIFF] === 0x49; // "II" little-endian, "MM" big-endian
  const view = new DataView(exif.buffer, exif.byteOffset + TIFF);
  const ifd0 = view.getUint32(4, le);
  if (ifd0 + 2 > view.byteLength) return 1;
  const n = view.getUint16(ifd0, le);
  for (let i = 0; i < n; i++) {
    const e = ifd0 + 2 + i * 12;
    if (e + 12 > view.byteLength) break;
    if (view.getUint16(e, le) === 0x0112) return view.getUint16(e + 8, le);
  }
  return 1;
}

/**
 * Copy of the block with Orientation set to 1. Use after rotating the pixels.
 * @param {Uint8Array} exif
 */
export function resetOrientation(exif) {
  const copy = new Uint8Array(exif);
  const le = copy[TIFF] === 0x49;
  const view = new DataView(copy.buffer, copy.byteOffset + TIFF);
  const ifd0 = view.getUint32(4, le);
  const n = view.getUint16(ifd0, le);
  for (let i = 0; i < n; i++) {
    const e = ifd0 + 2 + i * 12;
    if (view.getUint16(e, le) === 0x0112) { view.setUint16(e + 8, 1, le); break; }
  }
  return copy;
}

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

/**
 * Copy of an "Exif\0\0"-prefixed block with the GPS block erased.
 *
 * The GPSInfo pointer (tag 0x8825) is removed from IFD0, and every byte of the
 * GPS IFD and of its out-of-line values (the coordinate rationals) is zeroed,
 * so the coordinates are not just unlinked but gone from the bytes. Other tags
 * (date, camera model, orientation) are kept.
 *
 * Returns null when the block cannot be parsed safely: the caller should then
 * write no EXIF at all rather than risk leaking the location.
 *
 * @param {Uint8Array} exif
 * @returns {Uint8Array|null}
 */
export function stripGps(exif) {
  try {
    const copy = new Uint8Array(exif);
    const le = copy[TIFF] === 0x49;
    const view = new DataView(copy.buffer, copy.byteOffset + TIFF);
    const len = view.byteLength;
    const ifd0 = view.getUint32(4, le);
    if (ifd0 + 2 > len) return null;
    const n = view.getUint16(ifd0, le);
    if (ifd0 + 2 + n * 12 + 4 > len) return null;
    let idx = -1;
    let gpsOff = 0;
    for (let i = 0; i < n; i++) {
      const e = ifd0 + 2 + i * 12;
      if (view.getUint16(e, le) === 0x8825) { idx = i; gpsOff = view.getUint32(e + 8, le); break; }
    }
    if (idx < 0) return copy; // no GPS block
    if (gpsOff && gpsOff + 2 <= len) {
      const gn = view.getUint16(gpsOff, le);
      for (let i = 0; i < gn; i++) {
        const e = gpsOff + 2 + i * 12;
        if (e + 12 > len) break;
        const bytes = (TYPE_SIZE[view.getUint16(e + 2, le)] || 1) * view.getUint32(e + 4, le);
        if (bytes > 4) {
          const vo = view.getUint32(e + 8, le);
          if (vo + bytes <= len) copy.fill(0, TIFF + vo, TIFF + vo + bytes);
        }
      }
      copy.fill(0, TIFF + gpsOff, TIFF + Math.min(len, gpsOff + 2 + gn * 12 + 4));
    }
    // Drop the pointer entry: shift the later entries and the next-IFD offset
    // up by 12 bytes, then clear the freed bytes. Entries stay sorted.
    const start = TIFF + ifd0 + 2 + idx * 12;
    const tailEnd = TIFF + ifd0 + 2 + n * 12 + 4;
    copy.copyWithin(start, start + 12, tailEnd);
    copy.fill(0, tailEnd - 12, tailEnd);
    view.setUint16(ifd0, n - 1, le);
    return copy;
  } catch {
    return null;
  }
}

/**
 * Insert an "Exif\0\0"-prefixed block into a JPEG as an APP1 segment, right
 * after SOI (or after APP0/JFIF when present, to keep JFIF valid).
 * @param {Uint8Array} jpeg
 * @param {Uint8Array} exif
 * @returns {Uint8Array}
 */
export function injectExifIntoJpeg(jpeg, exif) {
  if (exif.length + 2 > 0xffff) throw new RangeError('EXIF block too large for one APP1 segment');
  const app1 = new Uint8Array(4 + exif.length);
  app1[0] = 0xff; app1[1] = 0xe1;
  app1[2] = ((exif.length + 2) >> 8) & 0xff;
  app1[3] = (exif.length + 2) & 0xff;
  app1.set(exif, 4);
  let at = 2;
  if (jpeg.length > 5 && jpeg[2] === 0xff && jpeg[3] === 0xe0) at = 4 + ((jpeg[4] << 8) | jpeg[5]);
  const out = new Uint8Array(jpeg.length + app1.length);
  out.set(jpeg.subarray(0, at));
  out.set(app1, at);
  out.set(jpeg.subarray(at), at + app1.length);
  return out;
}
