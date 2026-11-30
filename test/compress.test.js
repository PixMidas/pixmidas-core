import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchQuality, searchScale } from '../src/compress.js';

// A fake encoder: size grows with quality, like JPEG does.
const jpegLike = (q) => ({ size: Math.round(5_000 + 300_000 * q * q), q });

test('searchQuality never returns a result over the limit', async () => {
  for (const limit of [9_000, 20_000, 51_200, 102_400, 200_000, 250_000]) {
    const r = await searchQuality(jpegLike, limit);
    assert.equal(r.reached, true, `limit ${limit}`);
    assert.ok(r.result.size <= limit, `limit ${limit}: got ${r.result.size}`);
  }
});

test('searchQuality lands close under the limit', async () => {
  const limit = 102_400;
  const r = await searchQuality(jpegLike, limit);
  assert.ok(r.result.size >= limit * 0.95, `got ${r.result.size}, want >= 95% of ${limit}`);
  assert.ok(r.passes <= 22);
});

test('searchQuality returns max quality at once when it already fits', async () => {
  const r = await searchQuality(jpegLike, 1_000_000);
  assert.equal(r.quality, 0.95);
  assert.equal(r.passes, 1);
  assert.equal(r.reached, true);
});

test('searchQuality reports an unreachable limit with the smallest output', async () => {
  const r = await searchQuality(jpegLike, 4_000);
  assert.equal(r.reached, false);
  assert.equal(r.quality, 0.1);
  assert.equal(r.result.size, jpegLike(0.1).size);
});

test('searchQuality respects custom bounds and accepts async encoders', async () => {
  const seen = [];
  const r = await searchQuality(async (q) => { seen.push(q); return jpegLike(q); }, 120_000, { min: 0.3, max: 0.9 });
  assert.equal(seen[0], 0.9);
  assert.equal(seen[1], 0.3);
  assert.ok(seen.every((q) => q >= 0.3 && q <= 0.9));
  assert.ok(r.result.size <= 120_000);
});

// Size grows with the square of the scale, like pixel count does.
const pixels = (s) => ({ size: Math.round(40_000 * s * s), s });

test('searchScale finds the largest scale under the limit', async () => {
  const r = await searchScale(pixels, 100_000, { min: 1, max: 4 });
  assert.ok(r.result, 'found one');
  assert.ok(r.result.size <= 100_000);
  assert.ok(r.result.size >= 90_000, `got ${r.result.size}`);
  assert.ok(r.scale > 1 && r.scale < 4);
});

test('searchScale shrinks too, and returns null when nothing fits', async () => {
  const down = await searchScale(pixels, 10_000, { min: 0.05, max: 1 });
  assert.ok(down.result.size <= 10_000);
  const none = await searchScale(pixels, 10, { min: 0.05, max: 1 });
  assert.equal(none.result, null);
  assert.equal(none.scale, null);
});

test('searchScale honours accept()', async () => {
  const r = await searchScale(pixels, 100_000, { min: 1, max: 4, accept: (x) => x.size > 1_000_000 });
  assert.equal(r.result, null);
});
