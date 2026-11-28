// Remove all metadata from a photo by redrawing it.
//
// The image is decoded by the browser, drawn onto a canvas and encoded again.
// A canvas holds pixels only, so nothing from the original file (EXIF, GPS,
// XMP, IPTC, text chunks, embedded thumbnails) is written to the new file.
// Browsers apply the EXIF orientation when decoding, so the result is upright.
//
// Browser only (needs createImageBitmap or Image, and a canvas).
// Extracted from the PixMidas EXIF remover.

const QUALITY = { 'image/jpeg': 0.95, 'image/webp': 0.92 };

/**
 * @param {Blob} file a JPEG, PNG or WebP image
 * @param {{ type?: string, quality?: number }} [opts] output type defaults to the input type
 * @returns {Promise<Blob>} a new image with no metadata
 */
export async function stripImageMetadata(file, opts = {}) {
  const src = file.type;
  const type = opts.type || (src === 'image/png' || src === 'image/webp' ? src : 'image/jpeg');
  const quality = opts.quality ?? QUALITY[type];

  const bitmap = await decode(file);
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, 0, 0);
  if (typeof bitmap.close === 'function') bitmap.close();
  return encode(canvas, type, quality);
}

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    // "from-image" applies the EXIF orientation, like an <img> element does.
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function encode(canvas, type, quality) {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))), type, quality),
  );
}
