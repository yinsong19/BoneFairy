'use strict';
// Segment one tracker line at its native scale. Width is measured in
// full-width cells, not OCR output characters (digits are half-width).
const ColorOCR = (() => {
  function segments({ width, height, data }, scale) {
    const cell = 14 * scale;
    const spans = [];
    for (const color of ['red', 'green']) {
      const mask = new Uint8Array(width * height);
      const counts = new Uint16Array(width);
      for (let i = 0; i < mask.length; i++) {
        const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
        const main = color === 'red' ? r : g;
        const contrast = main - Math.max(b, color === 'red' ? g : r);
        if (main < 105 || contrast < 55) continue;
        mask[i] = Math.min(255, contrast * 1.65);
        counts[i % width]++;
      }
      let left = -1, right = -1, pixels = 0;
      for (let x = 0; x <= width; x++) {
        if (counts[x] >= Math.max(1, Math.round(scale))) {
          if (left < 0) left = x;
          right = x;
          pixels += counts[x];
        }
        if (left < 0 || (x < width && x - right <= cell * 0.39)) continue;
        const cells = (right - left + 1) / cell;
        if (cells >= 0.65 && pixels >= 12 * scale * scale)
          spans.push({ left, right, color, mask, cells: Math.round(cells * 100) / 100 });
        left = -1;
        pixels = 0;
      }
    }
    return spans.sort((a, b) => a.left - b.left);
  }

  function extract(line, scale) {
    const { width, height } = line;
    const pixels = line.getContext('2d').getImageData(0, 0, width, height);
    return segments(pixels, scale).map(({ left, right, color, mask, cells }) => {
      const crop = document.createElement('canvas');
      crop.width = right - left + 5;
      crop.height = height;
      const ctx = crop.getContext('2d');
      const out = ctx.createImageData(crop.width, height);
      out.data.fill(255);
      for (let y = 0; y < height; y++) {
        for (let x = left; x <= right; x++) {
          const offset = 4 * (y * crop.width + x - left + 2);
          out.data.fill(255 - mask[y * width + x], offset, offset + 3);
        }
      }
      ctx.putImageData(out, 0, 0);
      // The existing worker enlarges these high-contrast strips to 48 px.
      return { color, cells, image: crop.toDataURL('image/png').split(',')[1] };
    });
  }
  return { segments, extract };
})();
if (typeof module !== 'undefined') module.exports = ColorOCR;
