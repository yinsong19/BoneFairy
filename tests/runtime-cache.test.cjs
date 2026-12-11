'use strict';
const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const origin = 'https://example.test';
const scope = origin + '/BoneFairy/';
const script = readFileSync(path.join(__dirname, '../src/ocr/cache-service-worker.js'), 'utf8');
const version = (body) => createHash('sha256').update(body).digest('hex');
const url = (name, body) => scope + 'ocr-v1/' + name + '?v=' + version(body);

function harness(serve, storage) {
  const network = [], entries = new Map();
  const cache = {
    match: async (request) => entries.get(request.url)?.clone(),
    put: async (request, response) => entries.set(request.url, response),
  };
  const events = {};
  vm.runInNewContext(script, {
    self: {
      registration: { scope },
      addEventListener: (name, listener) => { events[name] = listener; },
    },
    URL, Response, crypto: webcrypto,
    caches: storage ?? { async open() { return cache; } },
    fetch: async (request) => {
      network.push(request.url);
      return serve(request.url);
    },
  });
  return {
    network, entries,
    request(target, options) {
      let response;
      events.fetch({
        request: new Request(target, options),
        respondWith: (value) => { response = value; },
        waitUntil: () => {},
      });
      return response;
    },
  };
}

test('intercepts only allowlisted GET requests with a version and correct scope', () => {
  const h = harness(() => assert.fail('unexpected fetch'));
  const resource = url('worker.js', 'test');
  for (const target of [
    scope, scope + 'ocr-cache.js', scope + 'ocr-v1/worker.js', url('model.onnx', 'test'),
    resource.replace('/BoneFairy/', '/chonghuan/'),
    resource.replace(origin, 'https://elsewhere.test'), resource + '&direct=1', resource + '&other=1',
  ]) {
    assert.equal(h.request(target), undefined);
  }
  assert.equal(h.request(resource, { method: 'POST' }), undefined);
  assert.equal(h.request(resource, { headers: { Range: 'bytes=0-3' } }), undefined);
});

test('serves verified bytes before a slow cache write completes', async () => {
  let completeWrite;
  const write = new Promise((resolve) => { completeWrite = resolve; });
  const h = harness(() => new Response('valid'), {
    async open() { return { async match() {}, put: () => write }; },
  });
  let timer;
  try {
    const response = await Promise.race([
      h.request(url('worker.js', 'valid')),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('blocked on disk write')), 1000);
      }),
    ]);
    assert.equal(await response.text(), 'valid');
  } finally {
    clearTimeout(timer);
    completeWrite();
  }
});

test('a changed version alone fetches again and keeps unchanged components', async () => {
  const a = url('worker.js', 'v1'), b = url('worker.js', 'v2'), wasm = url('ort-wasm-simd-threaded.wasm', 'wasm');
  const h = harness((target) => new Response(new Map([[a, 'v1'], [b, 'v2'], [wasm, 'wasm']]).get(target)));
  for (const [target, body] of [[a, 'v1'], [wasm, 'wasm'], [a, 'v1'], [b, 'v2'], [wasm, 'wasm']]) {
    assert.equal(await (await h.request(target)).text(), body);
  }
  assert.deepEqual(h.network, [a, wasm, b]);
});

test('does not cache wrong hashes or HTTP failures; storage failures are nonfatal', async () => {
  const resource = url('characters.json', 'valid');
  const mismatch = harness(() => new Response('wrong'));
  assert.equal((await mismatch.request(resource)).type, 'error');
  assert.equal(mismatch.entries.size, 0);
  const unavailable = harness(() => new Response(null, { status: 503 }));
  assert.equal((await unavailable.request(resource)).status, 503);
  assert.equal(unavailable.entries.size, 0);
  const denied = harness(() => new Response('valid'), { async open() { throw Error('denied'); } });
  assert.equal(await (await denied.request(resource)).text(), 'valid');
});
