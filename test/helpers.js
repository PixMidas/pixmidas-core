// Tiny EXIF/TIFF builder for tests: no binary fixtures, every byte is explicit.

/**
 * Build an "Exif\0\0"-prefixed block.
 * ifd0: [{ tag, type, count, value }] where value is a number (fits in 4 bytes)
 *       or a Uint8Array (stored out of line).
 * gps:  same shape, or null. When present, a GPSInfo (0x8825) entry is added to IFD0.
 */
export function buildExif({ littleEndian = false, ifd0 = [], gps = null }) {
  const le = littleEndian;
  const entries0 = [...ifd0];
  if (gps) entries0.push({ tag: 0x8825, type: 4, count: 1, value: 0 }); // patched below
  entries0.sort((a, b) => a.tag - b.tag);

  const ifdSize = (n) => 2 + n * 12 + 4;
  const ifd0Off = 8;
  let cursor = ifd0Off + ifdSize(entries0.length);
  const gpsEntries = gps ? [...gps].sort((a, b) => a.tag - b.tag) : [];
  const gpsOff = gps ? cursor : 0;
  if (gps) cursor += ifdSize(gpsEntries.length);

  // Lay out out-of-line values after both IFDs.
  const blobs = [];
  const place = (list) => list.forEach((e) => {
    if (e.value instanceof Uint8Array && e.value.length > 4) {
      e._off = cursor;
      blobs.push({ off: cursor, data: e.value });
      cursor += e.value.length + (e.value.length % 2);
    }
  });
  place(entries0);
  place(gpsEntries);

  const tiff = new Uint8Array(cursor);
  const v = new DataView(tiff.buffer);
  tiff[0] = tiff[1] = le ? 0x49 : 0x4d;
  v.setUint16(2, 42, le);
  v.setUint32(4, ifd0Off, le);

  const writeIfd = (off, list) => {
    v.setUint16(off, list.length, le);
    list.forEach((e, i) => {
      const p = off + 2 + i * 12;
      v.setUint16(p, e.tag, le);
      v.setUint16(p + 2, e.type, le);
      v.setUint32(p + 4, e.count, le);
      if (e.tag === 0x8825 && gps) v.setUint32(p + 8, gpsOff, le);
      else if (e.value instanceof Uint8Array) {
        if (e.value.length > 4) v.setUint32(p + 8, e._off, le);
        else tiff.set(e.value, p + 8);
      } else if (e.type === 3) v.setUint16(p + 8, e.value, le);
      else v.setUint32(p + 8, e.value, le);
    });
    v.setUint32(off + 2 + list.length * 12, 0, le);
  };
  writeIfd(ifd0Off, entries0);
  if (gps) writeIfd(gpsOff, gpsEntries);
  blobs.forEach((b) => tiff.set(b.data, b.off));

  const out = new Uint8Array(6 + tiff.length);
  out.set([0x45, 0x78, 0x69, 0x66, 0, 0]);
  out.set(tiff, 6);
  return out;
}

/** Rationals (type 5) as bytes, e.g. latitude 48 51 24.00 */
export function rationals(pairs, le = false) {
  const b = new Uint8Array(pairs.length * 8);
  const v = new DataView(b.buffer);
  pairs.forEach(([n, d], i) => { v.setUint32(i * 8, n, le); v.setUint32(i * 8 + 4, d, le); });
  return b;
}

export const ascii = (s) => new TextEncoder().encode(s + '\0');

/** Read IFD0 tag numbers from an "Exif\0\0" block (independent of the code under test). */
export function ifd0Tags(exif) {
  const le = exif[6] === 0x49;
  const v = new DataView(exif.buffer, exif.byteOffset + 6);
  const off = v.getUint32(4, le);
  const n = v.getUint16(off, le);
  return Array.from({ length: n }, (_, i) => v.getUint16(off + 2 + i * 12, le));
}

export const contains = (hay, needle) => {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};

/** Minimal JPEG: SOI, optional APP0, optional APP1, SOS stub, EOI. */
export function buildJpeg({ app0 = true, exif = null } = {}) {
  const parts = [[0xff, 0xd8]];
  if (app0) parts.push([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  if (exif) {
    const len = exif.length + 2;
    parts.push([0xff, 0xe1, len >> 8, len & 0xff, ...exif]);
  }
  parts.push([0xff, 0xda, 0x00, 0x02, 0x12, 0x34, 0xff, 0xd9]);
  return new Uint8Array(parts.flat());
}

/** PNG with chosen chunk types (CRC not checked by the code under test). */
export function buildPng(types) {
  const out = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (const t of [...types, 'IEND']) {
    const data = t === 'IEND' ? [] : [1, 2, 3];
    out.push(0, 0, 0, data.length, ...[...t].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0);
  }
  return new Uint8Array(out);
}

/** WebP RIFF with a VP8X chunk whose flags byte is given, plus optional extra chunk. */
export function buildWebp(flags, extra = null) {
  const chunk = (fourcc, data) => [...[...fourcc].map((c) => c.charCodeAt(0)), data.length, 0, 0, 0, ...data, ...(data.length % 2 ? [0] : [])];
  const body = [...'WEBP'].map((c) => c.charCodeAt(0));
  body.push(...chunk('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
  if (extra) body.push(...chunk(extra, [1, 2, 3, 4]));
  const size = body.length;
  return new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([size & 0xff, (size >> 8) & 0xff, 0, 0], body));
}
