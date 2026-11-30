// Fit a photo under a file-size limit, or grow it up to one, in the browser.
//
// Forms and portals often say "JPEG, at most 200 KB" or "between 20 and 50 KB".
// A limit is a ceiling, not a target: a form that allows 50 KB rejects 51 KB.
// So every function here returns the LARGEST result it found that is AT OR
// UNDER the limit (best quality for the size) and never one above it. When the
// limit cannot be reached, `reached` is false and you get the smallest result.
//
// Sizes are in bytes. Note that some sites count 1 KB as 1,000 bytes and some
// as 1,024: aim about 10% under the stated limit if you are not sure.
//
// searchQuality and searchScale are pure and run anywhere (you supply the
// encoder). compressImageToSize and growImageToSize need a browser canvas.
// Output images carry no metadata, because they are redrawn from pixels. The
// one exception: a file that already fits is returned as is (`unchanged`).
// Extracted from the PixMidas image compressor.

import { decode, makeCanvas, encode, release, outputType } from './canvas.js';

/**
 * Find the highest quality whose output fits in maxBytes.
 * `encode(q)` must return (a promise of) something with a numeric `size` that
 * grows with q. It is called with `max` first, then `min`, then bisects.
 *
 * @template {{ size: number }} T
 * @param {(q: number) => T | Promise<T>} encodeAt
 * @param {number} maxBytes
 * @param {{ min?: number, max?: number, within?: number, maxPasses?: number }} [opts]
 *   min/max quality (default 0.1 / 0.95); stop once a fitting result is within
 *   `within` of the limit (default 0.05 = 5%); at most `maxPasses` bisection steps (20).
 * @returns {Promise<{ result: T, quality: number, reached: boolean, passes: number }>}
 *   reached=false means even `min` was over the limit; result is then the `min` output.
 */
export async function searchQuality(encodeAt, maxBytes, opts = {}) {
  const { min = 0.1, max = 0.95, within = 0.05, maxPasses = 20 } = opts;
  let passes = 0;
  const run = async (q) => { passes++; return encodeAt(q); };

  const top = await run(max);
  if (top.size <= maxBytes) return { result: top, quality: max, reached: true, passes };
  const bottom = await run(min);
  if (bottom.size > maxBytes) return { result: bottom, quality: min, reached: false, passes };

  let lo = min, hi = max, best = bottom, bestQ = min;
  for (let i = 0; i < maxPasses && hi - lo >= 0.005; i++) {
    const mid = (lo + hi) / 2;
    const c = await run(mid);
    if (c.size <= maxBytes) {
      if (c.size > best.size) { best = c; bestQ = mid; }
      if (c.size >= maxBytes * (1 - within)) break;
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return { result: best, quality: bestQ, reached: true, passes };
}

/**
 * Find the largest scale in (min, max) whose output fits in maxBytes.
 * `encode(s)` must return something with a `size` that grows with s.
 * The endpoints themselves are not tried. `accept(result)` can reject a
 * fitting result (for example one that is not bigger than the original).
 *
 * @template {{ size: number }} T
 * @param {(s: number) => T | Promise<T>} encodeAt
 * @param {number} maxBytes
 * @param {{ min: number, max: number, within?: number, maxPasses?: number, accept?: (r: T) => boolean }} opts
 * @returns {Promise<{ result: T | null, scale: number | null, passes: number }>}
 */
export async function searchScale(encodeAt, maxBytes, opts) {
  const { min, max, within = 0.1, maxPasses = 12, accept = () => true } = opts;
  let lo = min, hi = max, best = null, bestS = null, passes = 0;
  while (passes < maxPasses && hi - lo >= 0.01) {
    const s = (lo + hi) / 2;
    passes++;
    const c = await encodeAt(s);
    if (c.size <= maxBytes) {
      if (accept(c) && (!best || c.size > best.size)) { best = c; bestS = s; }
      if (c.size >= maxBytes * (1 - within)) break;
      lo = s;
    } else {
      hi = s;
    }
  }
  return { result: best, scale: bestS, passes };
}

/**
 * @typedef {object} SizeResult
 * @property {Blob} blob the output (the input file itself when `unchanged`)
 * @property {number} width
 * @property {number} height
 * @property {boolean} reached the blob is at or under the limit
 * @property {boolean} unchanged the input file itself was returned, metadata included
 *   (it already fitted, or nothing smaller could be made)
 * @property {number | null} quality encoder quality used (null for PNG or unchanged)
 * @property {number} scale 1 unless the pixel size was changed
 */

/**
 * Compress an image so it fits in maxBytes, keeping as much quality as possible.
 * JPEG and WebP: lowers the encoder quality. If that is not enough, or for PNG
 * (which has no quality setting), it can also reduce the pixel size, but only
 * when `allowResize` is true, because many forms check the dimensions too.
 *
 * @param {Blob} file JPEG, PNG or WebP
 * @param {number} maxBytes the limit in bytes
 * @param {{ type?: string, allowResize?: boolean, minQuality?: number, maxQuality?: number, minScale?: number }} [opts]
 *   type: output type (default: same as input; anything not PNG/WebP becomes JPEG).
 *   Use 'image/jpeg' to turn a PNG photo into a much smaller JPEG.
 * @returns {Promise<SizeResult>}
 */
export async function compressImageToSize(file, maxBytes, opts = {}) {
  if (!(maxBytes > 0)) throw new RangeError('maxBytes must be a positive number');
  const type = opts.type || outputType(file.type);
  const bitmap = await decode(file);
  const W = bitmap.width, H = bitmap.height;

  if (file.size <= maxBytes && !opts.type) {
    release(bitmap);
    return { blob: file, width: W, height: H, reached: true, unchanged: true, quality: null, scale: 1 };
  }

  const base = makeCanvas(W, H);
  base.getContext('2d').drawImage(bitmap, 0, 0);
  release(bitmap);

  const lossy = type !== 'image/png';
  let smallest = null; // the smallest output seen, returned when the limit is out of reach
  const note = (r) => { if (!smallest || r.size < smallest.size) smallest = r; };

  if (lossy) {
    const q = await searchQuality(async (quality) => {
      const blob = await encode(base, type, quality);
      const r = { blob, size: blob.size, quality, scale: 1, w: W, h: H };
      note(r);
      return r;
    }, maxBytes, { min: opts.minQuality ?? 0.1, max: opts.maxQuality ?? 0.95 });
    if (q.reached) return done(q.result, true);
  } else {
    const blob = await encode(base, type);
    const r = { blob, size: blob.size, quality: null, scale: 1, w: W, h: H };
    note(r);
    if (blob.size <= maxBytes) return done(r, true);
  }

  if (opts.allowResize) {
    const quality = lossy ? Math.min(0.8, opts.maxQuality ?? 0.95) : undefined;
    const s = await searchScale(async (scale) => {
      const w = Math.max(1, Math.round(W * scale)), h = Math.max(1, Math.round(H * scale));
      const c = makeCanvas(w, h);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(base, 0, 0, w, h);
      const blob = await encode(c, type, quality);
      const r = { blob, size: blob.size, quality: quality ?? null, scale, w, h };
      note(r);
      return r;
    }, maxBytes, { min: opts.minScale ?? 0.05, max: 1, within: 0.05, maxPasses: 14 });
    if (s.result) return done(s.result, true);
  }

  // Out of reach. Hand back the smallest output, unless the input file is
  // smaller still (and the caller did not ask for a different type).
  if (!opts.type && file.size <= smallest.size) {
    return { blob: file, width: W, height: H, reached: false, unchanged: true, quality: null, scale: 1 };
  }
  return done(smallest, false);
}

function done(r, reached) {
  return { blob: r.blob, width: r.w, height: r.h, reached, unchanged: false, quality: r.quality, scale: r.scale };
}

/**
 * Make an image file BIGGER, up to maxBytes, for forms that set a minimum size.
 * Adds only real image data: first a higher encoder quality (0.92, 0.96, 1.0),
 * then, if still far below the limit, a larger pixel size (at most `maxScale`
 * times and `maxLongSide` pixels). Returns the largest result that is bigger
 * than the input and at or under maxBytes, or null when none was found.
 * Check `scale`: forms often check the dimensions as well.
 *
 * @param {Blob} file JPEG, PNG or WebP
 * @param {number} maxBytes
 * @param {{ maxScale?: number, maxLongSide?: number, within?: number }} [opts]
 * @returns {Promise<SizeResult | null>}
 */
export async function growImageToSize(file, maxBytes, opts = {}) {
  if (!(maxBytes > 0)) throw new RangeError('maxBytes must be a positive number');
  const { maxScale = 4, maxLongSide = 8000, within = 0.1 } = opts;
  const type = outputType(file.type);
  const bitmap = await decode(file);
  const W = bitmap.width, H = bitmap.height;
  const base = makeCanvas(W, H);
  base.getContext('2d').drawImage(bitmap, 0, 0);
  release(bitmap);

  let best = null;
  const keep = (r) => {
    if (r.size <= maxBytes && r.size > file.size && (!best || r.size > best.size)) best = r;
  };
  const lossy = type !== 'image/png';
  if (lossy) {
    for (const quality of [0.92, 0.96, 1.0]) {
      const blob = await encode(base, type, quality);
      keep({ blob, size: blob.size, quality, scale: 1, w: W, h: H });
    }
  }
  if (!best || best.size < maxBytes * (1 - within)) {
    const hi = Math.min(maxScale, maxLongSide / Math.max(W, H));
    if (hi > 1) {
      const quality = lossy ? 0.92 : undefined;
      const s = await searchScale(async (scale) => {
        const w = Math.round(W * scale), h = Math.round(H * scale);
        const c = makeCanvas(w, h);
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(base, 0, 0, w, h);
        const blob = await encode(c, type, quality);
        return { blob, size: blob.size, quality: quality ?? null, scale, w, h };
      }, maxBytes, { min: 1, max: hi, within, accept: (r) => r.size > file.size });
      if (s.result) keep(s.result);
    }
  }
  return best ? done(best, true) : null;
}
