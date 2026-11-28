// Text watermarks for document copies ("Sent to X on DATE, for Y only").
//
// Works on any 2D canvas context. fitFont() only needs measureText, so it can
// be tested without a browser.
//
// Extracted from the PixMidas Document Redactor.

const FONT = 'px -apple-system, Arial, sans-serif';

/**
 * Shrink the font until text fits maxWidth, so long watermarks are never cut
 * off at the page edge. Sets ctx.font and returns the size used.
 * @param {{ font: string, measureText: (t: string) => { width: number } }} ctx
 */
export function fitFont(ctx, text, size, maxWidth, minSize) {
  ctx.font = 'bold ' + size + FONT;
  const w = ctx.measureText(text).width;
  if (w > maxWidth && w > 0) {
    size = Math.max(minSize, Math.floor((size * maxWidth) / w));
    ctx.font = 'bold ' + size + FONT;
  }
  return size;
}

/**
 * Draw a watermark over a W x H page.
 * style: 'diagonal' (one line corner to corner), 'tiled' (repeated in slanted
 * rows over the whole page, hardest to crop or paint out), 'center', 'footer'.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} text
 * @param {{ style?: 'diagonal'|'tiled'|'center'|'footer', opacity?: number, color?: string }} [opts]
 */
export function drawWatermark(ctx, text, W, H, opts = {}) {
  const style = opts.style || 'tiled';
  const opacity = opts.opacity ?? 0.3;
  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = opts.color || '#cc0000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const diag = Math.sqrt(W * W + H * H);

  if (style === 'diagonal') {
    fitFont(ctx, text, Math.max(16, Math.round(W / 14)), diag * 0.82, 10);
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.atan(H / W));
    ctx.fillText(text, 0, 0);
  } else if (style === 'center') {
    fitFont(ctx, text, Math.max(16, Math.round(W / 14)), W * 0.9, 10);
    ctx.fillText(text, W / 2, H / 2);
  } else if (style === 'tiled') {
    const size = fitFont(ctx, text, Math.max(12, Math.round(Math.min(W, H) / 18)), diag * 0.7, 9);
    const tw = Math.max(ctx.measureText(text).width, size);
    const stepX = tw + size * 2.5;
    const stepY = size * 3.4;
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-Math.PI / 7);
    const half = diag / 2 + stepX;
    let drawn = 0;
    for (let row = 0, y = -diag / 2; y <= diag / 2 && drawn < 4000; row++, y += stepY) {
      const shift = (row % 2) * (stepX / 2);
      for (let x = -half + shift; x <= half && drawn < 4000; x += stepX) {
        ctx.fillText(text, x, y);
        drawn++;
      }
    }
  } else {
    ctx.globalAlpha = Math.min(opacity + 0.1, 1);
    const size = fitFont(ctx, text, Math.max(12, Math.round(W / 22)), W * 0.94, 8);
    ctx.fillText(text, W / 2, H - size - 10);
  }
  ctx.restore();
}
