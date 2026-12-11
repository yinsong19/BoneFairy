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
const script = readFileSync(path.join(__dirname, '../src/ocr/worker.js'), 'utf8');

function setup(respond, { caches, config = model } = {}) {
  const calls = [], progress = [];
  const context = vm.createContext({
    crypto: webcrypto, AbortController, performance, clearTimeout,
    Uint8Array, Response, URL,
    // Check the real timeout durations without making the suite wait for them.
    setTimeout(callback, delay) {
      assert.ok([15000, 45000].includes(delay));
      return setTimeout(callback, delay / 1000);
    },
    self: {
      location: { href: 'https://example.test/BoneFairy/ocr-v1/worker.js?v=4' },
      caches,
      postMessage: (message) => progress.push(message),
    },
    fetch(url, options) {
      calls.push(url);
      assert.equal(options.credentials, 'omit');
      assert.equal(options.referrerPolicy, 'no-referrer');
      assert.equal(options.method, undefined);
      assert.equal(options.body, undefined);
      return respond(url, options.signal);
    },
  });
  vm.runInContext(
    script.replace('/* @pages-model */', `const MODEL = ${JSON.stringify(config)};`),
    context,
  );
  return {
    download: () => vm.runInContext('downloadModel()', context),
    load: () => vm.runInContext('loadModel()', context),
    calls, progress,
  };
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

function fakeStorage() {
  const entries = new Map();
  return {
    entries,
    async open(name) {
      assert.equal(name, 'bonefairy-ocr-models-v1');
      return {
        match: async (key) => entries.get(key)?.clone(),
        put: async (key, response) => entries.set(key, response),
      };
    },
  };
}

test('a new Worker reuses the same version without starting any model request', async () => {
  const caches = fakeStorage();
  const first = setup(() => new Response(weights), { caches });
  const loaded = await first.load();
  assert.equal(loaded.cached, false);
  assert.deepEqual(loaded.bytes, weights);
  assert.deepEqual(first.calls, [mirror]);

  const second = setup(() => assert.fail('a cache hit must not fetch'), { caches });
  const cached = await second.load();
  assert.equal(cached.cached, true);
  assert.deepEqual(cached.bytes, weights);
  assert.deepEqual(second.calls, []);
});

test('a new hash downloads its own model instead of using the old one', async () => {
  const caches = fakeStorage();
  await setup(() => new Response(weights), { caches }).load();
  const next = Uint8Array.of(4, 3, 2, 1);
  const sha256 = createHash('sha256').update(next).digest('hex');
  const upgraded = setup(() => new Response(next), { caches, config: { ...model, sha256 } });
  const loaded = await upgraded.load();
  assert.equal(loaded.cached, false);
  assert.deepEqual(loaded.bytes, next);
  assert.deepEqual(upgraded.calls, [mirror]);
  assert.ok([...caches.entries.keys()].some((key) => key.endsWith(sha256)));
});

test('corrupt cached bytes are replaced by the verified fallback download', async () => {
  const caches = fakeStorage();
  await setup(() => new Response(weights), { caches }).load();
  const [key] = caches.entries.keys();
  caches.entries.set(key, new Response(new Uint8Array(weights.length)));
  const retry = setup((url) =>
    url === mirror ? new Response(null, { status: 503 }) : new Response(weights), { caches });
  assert.equal((await retry.load()).cached, false);
  assert.deepEqual(retry.calls, [mirror, backup]);
  assert.equal((await setup(() => assert.fail('not replaced'), { caches }).load()).cached, true);
});

test('denied storage access and quota errors do not stop OCR model loading', async () => {
  for (const caches of [
    { async open() { throw Error('access denied'); } },
    { async open() { return { async match() {}, async put() { throw Error('quota exceeded'); } }; } },
  ]) {
    const worker = setup(() => new Response(weights), { caches });
    const loaded = await worker.load();
    assert.deepEqual(loaded.bytes, weights);
    assert.equal(loaded.cached, false);
  }
});
