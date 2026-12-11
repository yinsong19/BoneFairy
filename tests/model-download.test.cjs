'use strict';
const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const weights = Uint8Array.of(1, 2, 3, 4);
const mirror = 'https://example.test/weights.onnx';
const backup = './model.onnx';
const model = {
  mirror,
  bytes: weights.length,
  sha256: createHash('sha256').update(weights).digest('hex'),
};
const script = readFileSync(path.join(__dirname, '../src/ocr/worker.js'), 'utf8')
  .replace('/* @pages-model */', `const MODEL = ${JSON.stringify(model)};`);

function setup(respond) {
  const calls = [], progress = [];
  const context = vm.createContext({
    crypto: webcrypto, AbortController, performance, clearTimeout,
    Uint8Array,
    // Check the real timeout durations without making the suite wait for them.
    setTimeout(callback, delay) {
      assert.ok([15000, 45000].includes(delay));
      return setTimeout(callback, delay / 1000);
    },
    self: { postMessage: (message) => progress.push(message) },
    fetch(url, options) {
      calls.push(url);
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.method, undefined);
      assert.equal(options.body, undefined);
      return respond(url, options.signal);
    },
  });
  vm.runInContext(script, context);
  return { download: () => vm.runInContext('downloadModel()', context), calls, progress };
}

test('uses the verified mirror without reaching Pages', async () => {
  const { download, calls, progress } = setup(() => new Response(weights));
  assert.deepEqual(await download(), weights);
  assert.deepEqual(calls, [mirror]);
  assert.deepEqual(progress.map((step) => step.source), ['mirror', 'mirror', 'mirror']);
});

for (const [name, mirrorResponse] of [
  ['HTTP error', () => new Response(null, { status: 503 })],
  ['network or CORS error', () => { throw new TypeError('Failed to fetch'); }],
  ['truncated file', () => new Response(weights.slice(1))],
  ['same-size corrupted file', () => new Response(Uint8Array.of(0, 2, 3, 4))],
  ['response stalls', (signal) => new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true }))],
  ['body stalls after data', (signal) => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(weights.slice(0, 1));
      signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
    },
  }))],
]) {
  test(`falls back after mirror ${name}`, async () => {
    const { download, calls, progress } = setup((url, signal) =>
      url === mirror ? mirrorResponse(signal) : new Response(weights));
    assert.deepEqual(await download(), weights);
    assert.deepEqual(calls, [mirror, backup]);
    assert.ok(progress.some(({ source, loaded }) => source === 'pages' && loaded === 0));
  });
}

test('reports both failures and never returns unverified backup weights', async () => {
  const { download, calls } = setup((url) =>
    url === mirror ? new Response(null, { status: 503 }) : new Response(new Uint8Array(4)));
  await assert.rejects(download, /魔搭：.+HTTP 503.+GitHub Pages：.+SHA-256/);
  assert.deepEqual(calls, [mirror, backup]);
});
