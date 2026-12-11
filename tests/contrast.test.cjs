const fs = require('node:fs'),
  assert = require('node:assert/strict');
const css = fs.readFileSync('src/ledger.css', 'utf8');
const tokens = Object.fromEntries(
  [
    ...css.matchAll(
      /--([\w-]+):\s*(#[a-fA-F0-9]{3}(?:[a-fA-F0-9]{3})?)(?:;|\s)/g,
    ),
  ].map((m) => [
    m[1],
    m[2].length === 4
      ? '#' + [...m[2].slice(1)].map((x) => x + x).join('')
      : m[2],
  ]),
);
const lum = (h) =>
  [1, 3, 5]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
for (const [fg, bg] of [
  ['text', 'bg'],
  ['text2', 'surface'],
  ['muted', 'bg'],
  ['accent', 'accent-soft'],
  ['warning', 'warning-soft'],
  ['locked', 'locked-soft'],
  ['danger', 'danger-soft'],
  ...['jade', 'slate', 'ochre', 'wood', 'rose', 'indigo'].map((x) => [
    'tone-' + x,
    'tone-' + x + '-bg',
  ]),
]) {
  const a = lum(tokens[fg]),
    b = lum(tokens[bg]),
    ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= 4.5, fg + ' contrast ' + ratio);
  console.log('PASS contrast', fg, bg, ratio.toFixed(2));
}
assert.ok(1.05 / (lum(tokens.accent) + 0.05) >= 4.5);
