'use strict';
const TrackerEngine = (() => {
  const font = TrackerFont,
    bits = (n) => {
      n = n - ((n >>> 1) & 0x55555555);
      n = (n & 0x33333333) + ((n >>> 2) & 0x33333333);
      return (((n + (n >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
    };
  function masks({ data, width: w, height: h }, retryTitle = false) {
    const g = new Uint8Array(w * h),
      ink = new Uint8Array(w * h),
      seeds = [];
    for (let i = 0, j = 0; i < g.length; i++, j += 4) {
      const r = data[j],
        v = data[j + 1],
        b = data[j + 2];
      const green = v > 161 && v > r * 1.7 && v > b * 1.7;
      if (green || (retryTitle && v > 140 && v > Math.max(r, b) * 1.45)) {
        g[i] = 1;
        seeds.push(i);
      }
      if (
        green ||
        (r > 155 && r > v * 1.75 && r > b * 1.65) ||
        (Math.min(r, v, b) > 183 && Math.max(r, v, b) - Math.min(r, v, b) < 58)
      )
        ink[i] = 1;
    }
    return { w, h, g, ink, seeds };
  }
  const titles = Object.entries(font.titles).map(([mode, rows]) => {
    const width = mode === 'pet' ? 28 : 42,
      pos = [],
      neg = [];
    for (let y = 0; y < 14; y++)
      for (let x = 0; x < width; x++)
        (Math.floor(rows[y] / 2 ** x) % 2 ? pos : neg).push([x, y]);
    const pick = (a, n) =>
      Array.from(
        { length: n },
        (_, i) => a[Math.floor(((i + 0.5) * a.length) / n)],
      );
    return {
      mode,
      width,
      pos,
      neg,
      check: [
        ...pick(pos, 12).map((p) => [...p, 1]),
        ...pick(neg, 12).map((p) => [...p, 0]),
      ],
      pivot: pos[Math.floor(pos.length * 0.33)],
    };
  });
  function locate(m) {
    const found = [];
    const { w, h, g, seeds } = m;
    for (const t of titles) {
      let best = null;
      for (const s of [
        1,
        ...Array.from({ length: 38 }, (_, i) => (65 + i * 5) / 100).filter(
          (s) => s !== 1,
        ),
        3,
      ]) {
        const dx = (x) => Math.floor((x + 0.5) * s),
          ofs = ([x, y]) => dx(y) * w + dx(x);
        const pivot = ofs(t.pivot),
          check = t.check.map((p) => [ofs(p), p[2]]),
          po = t.pos.map(ofs),
          ne = t.neg.map(ofs);
        for (const seed of seeds) {
          const base = seed - pivot,
            x = base % w,
            y = (base - x) / w;
          if (base < 0 || x + dx(t.width) >= w || y + dx(14) >= h) continue;
          let err = 0;
          for (const [off, val] of check)
            if (g[base + off] !== val && ++err > 4) break;
          if (err > 4) continue;
          let a = 0;
          for (const off of po) a += g[base + off];
          if (a < po.length * 0.68) continue;
          let b = 0;
          for (const off of ne) b += g[base + off];
          const score = (0.6 * a) / po.length + 0.4 * (1 - b / ne.length);
          if (score >= 0.84 && (!best || score > best.score + 0.00001))
            best = { mode: t.mode, x, y, s, score };
        }
        if (best?.score > 0.998) break;
      }
      if (best) found.push(best);
    }
    return found;
  }
  const glyphs = font.glyphs.map(([c, w, rows]) => ({
    c,
    w,
    rows,
    n: rows.reduce((n, r) => n + bits(r), 0),
  }));
  function readGrid(m, a, limit) {
    const lines = [];
    const get = (x, y) => {
      const xx = Math.floor(a.x + (x + 0.5) * a.s),
        yy = Math.floor(a.y + (y + 0.5) * a.s);
      return xx >= 0 && xx < m.w && yy >= 0 && yy < m.h
        ? m.ink[yy * m.w + xx]
        : 0;
    };
    for (let line = 0; line < 18; line++) {
      const y = 14 * (line + 1);
      if (a.y + (y + 13) * a.s >= limit) break;
      // Stop at inter-card padding even when the background immediately below contains other labels.
      if (line) {
        let gap = 0;
        for (let k = -1; k < 7; k++) {
          let count = 0;
          for (let x = 0; x < 146; x++) count += get(x, y + k);
          if (count < 2) gap++;
          else gap = 0;
          if (gap >= 5) break;
        }
        if (gap >= 5) break;
      }
      const samples = Array.from({ length: 13 }, (_, i) =>
        Array.from({ length: 147 }, (_, x) => get(x, y + i + 1)),
      );
      let end = 147;
      while (end > 0 && !samples.some((r) => r[end - 1])) end--;
      if (end < 2) break;
      const parts = [];
      for (let x = 0; x < end; x += parts.at(-1).w) {
        const rows = Array.from({ length: 13 }, (_, i) => {
          let r = 0;
          for (let k = 0; k < 14; k++) r |= (samples[i][x + k] || 0) << k;
          return r;
        });
        let best = null,
          alt = 0;
        for (const f of glyphs) {
          const mask = f.w === 7 ? 127 : 16383;
          let v = 0,
            inter = 0;
          for (let i = 0; i < 13; i++) {
            v += bits(rows[i] & mask);
            inter += bits(rows[i] & f.rows[i]);
          }
          const score = (2 * inter) / (v + f.n || 1);
          if (!best || score > best.score) {
            if (best && best.c !== f.c) alt = Math.max(alt, best.score);
            best = { c: f.c, w: f.w, score };
          } else if (best.c !== f.c) alt = Math.max(alt, score);
        }
        if (
          best.score >= 0.86 ||
          (a.s !== 1 && best.score >= 0.74 && best.score - alt > 0.1)
        ) {
          parts.push({ ...best, x });
        } else parts.push({ c: null, w: 14, x });
      }
      lines.push({ samples, parts });
      const txt = lines
        .map((l) => l.parts.map((p) => p.c || '?').join(''))
        .join('');
      if (/当前第.{1,5}环。$|任务积分.{1,5}分。$/.test(txt)) break;
    }
    return lines;
  }
  return { masks, locate, readGrid };
})();
