// Remove all metadata from a photo by redrawing it.
//
// The image is decoded by the browser, drawn onto a canvas and encoded again.
// A canvas holds pixels only, so nothing from the original file (EXIF, GPS,
// XMP, IPTC, text chunks, embedded thumbnails) is written to the new file.
// Browsers apply the EXIF orientation when decoding, so the result is upright.
//
// Browser only (needs createImageBitmap or Image, and a canvas).
// Extracted from the PixMidas EXIF remover.

import { decode, makeCanvas, encode, release, outputType } from './canvas.js';

const QUALITY = { 'image/jpeg': 0.95, 'image/webp': 0.92 };

/**
 * @param {Blob} file a JPEG, PNG or WebP image
 * @param {{ type?: string, quality?: number }} [opts] output type defaults to the input type
 * @returns {Promise<Blob>} a new image with no metadata
 */
export async function stripImageMetadata(file, opts = {}) {
  const type = opts.type || outputType(file.type);
  const quality = opts.quality ?? QUALITY[type];

  const bitmap = await decode(file);
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  release(bitmap);
  return encode(canvas, type, quality);
}
