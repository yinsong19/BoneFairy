'use strict';

// Only these versioned static files are intercepted. Navigation, capture
// frames, model mirror requests and all other traffic are left alone.
const CACHE = 'bonefairy-ocr-runtime-v1';
const assets = new URL('./ocr-v1/', self.registration.scope);
const allowed = new Set([
  'worker.js', 'characters.json', 'ort.wasm.min.js',
  'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm',
]);

function runtimeVersion(request) {
  if (request.method !== 'GET' || request.headers.has('Range')) return null;
  const url = new URL(request.url);
  if (url.origin !== assets.origin || !url.pathname.startsWith(assets.pathname) ||
      !allowed.has(url.pathname.slice(assets.pathname.length))) return null;
  const version = /^\?v=([0-9a-f]{64})$/.exec(url.search);
  return version?.[1] ?? null;
}

async function serveRuntime(request, expected) {
  let cache;
  try {
    cache = await caches.open(CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
  } catch {
    // A browser storage restriction must not prevent ordinary downloads.
  }

  const response = await fetch(request);
  if (!response.ok) return response;
  const copy = response.clone();
  const digest = await crypto.subtle.digest('SHA-256', await copy.arrayBuffer());
  const actual = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (actual !== expected) return Response.error();
  try {
    await cache?.put(request, response.clone());
  } catch {
    // Quota errors do not prevent the verified response from running.
  }
  return response;
}

self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const version = runtimeVersion(event.request);
  if (version) event.respondWith(serveRuntime(event.request, version));
});
