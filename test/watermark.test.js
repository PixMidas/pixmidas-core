import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitFont, drawWatermark } from '../src/watermark.js';

// A fake 2D context: each character is 0.55 x font size wide.
function fakeCtx() {
  const calls = [];
  return {
    calls,
    font: '',
    globalAlpha: 1,
    measureText(t) { return { width: t.length * 0.55 * parseInt(/(\d+)px/.exec(this.font)[1], 10) }; },
    save() {}, restore() {}, translate() {}, rotate() {},
    fillText(t, x, y) { calls.push({ t, x, y, size: parseInt(/(\d+)px/.exec(this.font)[1], 10) }); },
  };
}

const LONG = 'Sent to Dupont Lettings on 27/11/2026, rental application only';

test('fitFont keeps short text at the requested size', () => {
  const ctx = fakeCtx();
  assert.equal(fitFont(ctx, 'COPY', 40, 1000, 10), 40);
});

test('fitFont shrinks long text to fit', () => {
  const ctx = fakeCtx();
  const size = fitFont(ctx, LONG, 40, 500, 8);
  assert.ok(size < 40);
  assert.ok(ctx.measureText(LONG).width <= 500);
});

test('fitFont never goes below the minimum', () => {
  const ctx = fakeCtx();
  assert.equal(fitFont(ctx, LONG, 40, 10, 9), 9);
});

test('diagonal and center styles fit a long line on an ID-card sized page', () => {
  const W = 1000, H = 630;
  for (const style of ['diagonal', 'center', 'footer']) {
    const ctx = fakeCtx();
    drawWatermark(ctx, LONG, W, H, { style });
    assert.equal(ctx.calls.length, 1, style);
    const width = LONG.length * 0.55 * ctx.calls[0].size;
    const limit = style === 'diagonal' ? Math.sqrt(W * W + H * H) : W;
    assert.ok(width <= limit, `${style}: ${width} <= ${limit}`);
  }
});

test('tiled style covers the page with many copies, bounded', () => {
  const ctx = fakeCtx();
  drawWatermark(ctx, 'Rental application only', 1240, 1754, { style: 'tiled' });
  assert.ok(ctx.calls.length > 20, `drew ${ctx.calls.length}`);
  assert.ok(ctx.calls.length <= 4000);
});

test('defaults: tiled at 30% opacity', () => {
  const ctx = fakeCtx();
  let alpha;
  ctx.save = () => {}; ctx.fillText = function () { alpha = this.globalAlpha; };
  drawWatermark(ctx, 'x', 100, 100);
  assert.equal(alpha, 0.3);
});
