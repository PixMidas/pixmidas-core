import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  jpegHasExif, pngHasMetadata, webpHasExif, hasMetadata,
  readOrientation, resetOrientation, stripGps, injectExifIntoJpeg,
} from '../src/exif.js';
import { buildExif, rationals, ascii, ifd0Tags, contains, buildJpeg, buildPng, buildWebp } from './helpers.js';

const LAT = [[48, 1], [51, 1], [2400, 100]];
const LON = [[2, 1], [21, 1], [300, 100]];

function photoExif(le) {
  return buildExif({
    littleEndian: le,
    ifd0: [
      { tag: 0x010f, type: 2, count: 6, value: ascii('Apple') },
      { tag: 0x0110, type: 2, count: 10, value: ascii('iPhone 15') },
      { tag: 0x0112, type: 3, count: 1, value: 6 },
      { tag: 0x0132, type: 2, count: 20, value: ascii('2026:11:20 10:00:00') },
    ],
    gps: [
      { tag: 0x0001, type: 2, count: 2, value: ascii('N') },
      { tag: 0x0002, type: 5, count: 3, value: rationals(LAT, le) },
      { tag: 0x0003, type: 2, count: 2, value: ascii('E') },
      { tag: 0x0004, type: 5, count: 3, value: rationals(LON, le) },
    ],
  });
}

for (const le of [false, true]) {
  const order = le ? 'little-endian' : 'big-endian';

  test(`stripGps removes the pointer and zeroes coordinates (${order})`, () => {
    const exif = photoExif(le);
    assert.ok(ifd0Tags(exif).includes(0x8825));
    assert.ok(contains(exif, rationals(LAT, le)));

    const out = stripGps(exif);
    assert.ok(out, 'returns a block');
    assert.equal(out.length, exif.length, 'same length, offsets stay valid');
    assert.deepEqual(ifd0Tags(out), [0x010f, 0x0110, 0x0112, 0x0132], 'other tags kept, still sorted');
    assert.ok(!contains(out, rationals(LAT, le)), 'latitude bytes gone');
    assert.ok(!contains(out, rationals(LON, le)), 'longitude bytes gone');
    assert.ok(contains(out, ascii('iPhone 15')), 'camera model kept');
    assert.ok(contains(out, ascii('2026:11:20 10:00:00')), 'date kept');
    assert.equal(readOrientation(out), 6, 'orientation still readable');
    assert.ok(contains(exif, rationals(LAT, le)), 'input not mutated');
  });

  test(`orientation read and reset (${order})`, () => {
    const exif = photoExif(le);
    assert.equal(readOrientation(exif), 6);
    const reset = resetOrientation(exif);
    assert.equal(readOrientation(reset), 1);
    assert.equal(readOrientation(exif), 6, 'input not mutated');
  });
}

test('stripGps leaves a block without GPS unchanged', () => {
  const exif = buildExif({ ifd0: [{ tag: 0x0112, type: 3, count: 1, value: 1 }] });
  assert.deepEqual(stripGps(exif), exif);
});

test('stripGps returns null on unparseable input (caller then writes no EXIF)', () => {
  assert.equal(stripGps(new Uint8Array([0x45, 0x78, 0x69, 0x66, 0, 0, 1, 2])), null);
  const broken = photoExif(false);
  new DataView(broken.buffer).setUint32(6 + 4, 0xfffff0); // IFD0 offset past the end
  assert.equal(stripGps(broken), null);
});

test('readOrientation defaults to 1', () => {
  assert.equal(readOrientation(null), 1);
  assert.equal(readOrientation(new Uint8Array(4)), 1);
});

test('JPEG detection and injection', () => {
  const exif = photoExif(false);
  assert.equal(jpegHasExif(buildJpeg()), false);
  assert.equal(jpegHasExif(buildJpeg({ exif })), true);
  assert.equal(jpegHasExif(new Uint8Array([1, 2, 3, 4])), false);

  const plain = buildJpeg();
  const injected = injectExifIntoJpeg(plain, exif);
  assert.equal(jpegHasExif(injected), true);
  assert.deepEqual([injected[20], injected[21]], [0xff, 0xe1], 'APP1 placed right after APP0 (2 + 18 bytes)');

  const noApp0 = injectExifIntoJpeg(buildJpeg({ app0: false }), exif);
  assert.deepEqual([noApp0[2], noApp0[3]], [0xff, 0xe1], 'APP1 right after SOI when there is no APP0');

  assert.throws(() => injectExifIntoJpeg(plain, new Uint8Array(70000)), RangeError);
});

test('PNG metadata detection', () => {
  assert.equal(pngHasMetadata(buildPng(['IHDR', 'IDAT'])), false);
  for (const t of ['tEXt', 'iTXt', 'zTXt', 'eXIf']) assert.equal(pngHasMetadata(buildPng(['IHDR', t, 'IDAT'])), true, t);
  assert.equal(pngHasMetadata(new Uint8Array(16)), false);
});

test('WebP EXIF detection', () => {
  assert.equal(webpHasExif(buildWebp(0x00)), false);
  assert.equal(webpHasExif(buildWebp(0x08)), true, 'VP8X EXIF flag');
  assert.equal(webpHasExif(buildWebp(0x00, 'EXIF')), true, 'EXIF chunk');
  assert.equal(webpHasExif(new Uint8Array(8)), false);
});

test('hasMetadata dispatches by MIME type', () => {
  assert.equal(hasMetadata(buildJpeg({ exif: photoExif(true) }), 'image/jpeg'), true);
  assert.equal(hasMetadata(buildPng(['tEXt']), 'image/png'), true);
  assert.equal(hasMetadata(buildWebp(0x08), 'image/webp'), true);
  assert.equal(hasMetadata(new Uint8Array(10), 'image/gif'), false);
});
