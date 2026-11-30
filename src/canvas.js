// Internal browser helpers shared by strip.js and compress.js.
// Not part of the public API: import from 'pixmidas-core' instead.

/** Decode an image Blob, applying its EXIF orientation like an <img> does. */
export async function decode(file) {
  if (typeof createImageBitmap === 'function') {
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

export function makeCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function encode(canvas, type, quality) {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))), type, quality),
  );
}

export function release(bitmap) {
  if (bitmap && typeof bitmap.close === 'function') bitmap.close();
}

/** Output type for an input type: PNG and WebP stay as they are, anything else becomes JPEG. */
export function outputType(src) {
  return src === 'image/png' || src === 'image/webp' ? src : 'image/jpeg';
}
