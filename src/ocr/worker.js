'use strict';

// This worker only downloads static OCR files. Cropped images sent by the
// page via postMessage are decoded and inferred here, never sent over HTTP.
// The build injects the pinned URL, decoded byte count and hash.
/* @pages-model */
const progress = (stage, loaded = 0, source) =>
  self.postMessage({ stage, loaded, total: MODEL.bytes, source });

const MODEL_CACHE = 'bonefairy-ocr-models-v1';

async function verifyModel(buffer) {
  if (buffer.byteLength !== MODEL.bytes) throw Error('模型文件不完整');
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  if (hash !== MODEL.sha256) throw Error('模型 SHA-256 校验失败');
}

async function fetchModel({ url, source, idleMs }) {
  const controller = new AbortController();
  let timer, reader;
  const armTimeout = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(Error('模型下载超时')), idleMs);
  };
  progress('download', 0, source);
  armTimeout();
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw Error(`模型下载失败（HTTP ${response.status}）`);
    if (!response.body) throw Error('浏览器无法读取模型下载流');

    const buffer = new Uint8Array(MODEL.bytes);
    reader = response.body.getReader();
    let loaded = 0;
    let lastReport = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value.byteLength) continue;
      armTimeout();
      if (loaded + value.byteLength > buffer.length)
        throw Error('模型文件尺寸异常');
      buffer.set(value, loaded);
      loaded += value.byteLength;
      const now = performance.now();
      if (lastReport === 0 || now - lastReport >= 250) {
        progress('download', loaded, source);
        lastReport = now;
      }
    }
    clearTimeout(timer);
    await verifyModel(buffer.subarray(0, loaded));
    progress('download', loaded, source);
    return buffer;
  } catch (error) {
    throw controller.signal.aborted ? controller.signal.reason : error;
  } finally {
    clearTimeout(timer);
    reader?.releaseLock();
    controller.abort();
  }
}

async function downloadModel() {
  try {
    return await fetchModel({ url: MODEL.mirror, source: 'mirror', idleMs: 15000 });
  } catch (mirrorError) {
    try {
      return await fetchModel({ url: './model.onnx', source: 'pages', idleMs: 45000 });
    } catch (pagesError) {
      throw Error(`两个下载源均不可用（魔搭：${mirrorError.message}；GitHub Pages：${pagesError.message}）`);
    }
  }
}

async function loadModel() {
  // A virtual request key only used by Cache Storage, never fetched.
  const key = new URL(`./model-cache/${MODEL.sha256}`, self.location.href).href;
  let cache;
  try {
    cache = await self.caches?.open(MODEL_CACHE);
    const saved = await cache?.match(key);
    if (saved) {
      const bytes = new Uint8Array(await saved.arrayBuffer());
      await verifyModel(bytes);
      return { bytes, cached: true };
    }
  } catch {
    // A corrupt entry is replaced if the verified download can be saved.
    // Blocked or unavailable storage must not prevent OCR.
  }

  const bytes = await downloadModel();
  try {
    await cache?.put(key, new Response(bytes));
  } catch {
    // Quota or storage permissions can forbid writing in some profiles.
  }
  return { bytes, cached: false };
}

let runtime;
function runtimeURL(name) {
  const url = new URL(name, self.location.href);
  url.searchParams.set('v', MODEL.runtime[name]);
  if (new URL(self.location.href).searchParams.has('direct')) url.searchParams.set('direct', '1');
  return url.href;
}

async function initialize() {
  const { bytes: model, cached } = await loadModel();
  progress('runtime-script', MODEL.bytes, cached ? 'cache' : undefined);
  if (typeof ort === 'undefined') {
    importScripts(runtimeURL('ort.wasm.min.js'));
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = {
      mjs: runtimeURL('ort-wasm-simd-threaded.mjs'),
      wasm: runtimeURL('ort-wasm-simd-threaded.wasm'),
    };
  }
  progress('charset');
  const response = await fetch(runtimeURL('characters.json'));
  if (!response.ok) throw Error('字符表加载失败');
  const characters = await response.json();
  if (!Array.isArray(characters)) throw Error('字符表格式异常');
  progress('session');
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
  });
  progress('ready');
  return { session, characters };
}

async function recognize(line, { session, characters }) {
  const bytes = Uint8Array.from(atob(line), (character) => character.charCodeAt(0));
  const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  let tensor;
  try {
    const { width, height } = image;
    if (width < 4 || width > 1200 || height < 4 || height > 100)
      throw Error('任务行尺寸异常');
    const padded = new OffscreenCanvas(width + 4, height + 4);
    const context = padded.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 2, 2);
    const color = context.getImageData(width + 1, 2, 1, 1).data;
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = `rgb(${color[0]},${color[1]},${color[2]})`;
    context.fillRect(0, 0, width + 4, height + 4);
    const size = Math.max(8, Math.min(960, Math.ceil((width + 4) * 48 / (height + 4))));
    const stride = Math.max(320, Math.ceil(size / 8) * 8);
    const scaled = new OffscreenCanvas(size, 48);
    const target = scaled.getContext('2d');
    target.imageSmoothingQuality = 'high';
    target.drawImage(padded, 0, 0, size, 48);
    const rgba = target.getImageData(0, 0, size, 48).data;
    const plane = stride * 48;
    const input = new Float32Array(3 * plane);
    for (let y = 0; y < 48; y++)
      for (let x = 0; x < size; x++) {
        const pixel = (y * size + x) * 4;
        const offset = y * stride + x;
        for (let channel = 0; channel < 3; channel++)
          input[channel * plane + offset] = rgba[pixel + 2 - channel] / 127.5 - 1;
      }
    tensor = new ort.Tensor('float32', input, [1, 3, 48, stride]);
  } finally {
    image.close();
  }

  try {
    const outputs = await session.run({ [session.inputNames[0]]: tensor });
    const output = outputs[session.outputNames[0]];
    try {
      const classes = output.dims.at(-1);
      const rows = output.dims.at(-2);
      if (classes !== characters.length) throw Error('模型和字符表不匹配');
      let text = '', score = 0, count = 0, previous = -1;
      for (let i = 0; i < rows; i++) {
        const offset = i * classes;
        let best = 0;
        for (let k = 1; k < classes; k++)
          if (output.data[offset + k] > output.data[offset + best]) best = k;
        if (best !== 0 && best !== previous) {
          text += characters[best];
          score += output.data[offset + best];
          count++;
        }
        previous = best;
      }
      return { text, confidence: count ? Math.round(score / count * 1000) / 1000 : 0 };
    } finally {
      for (const value of Object.values(outputs)) value.dispose();
    }
  } finally {
    tensor.dispose();
  }
}

self.onmessage = async ({ data }) => {
  try {
    runtime ??= initialize().catch((error) => {
      runtime = null;
      throw error;
    });
    const session = await runtime;
    const lines = [];
    for (const line of data.lines) lines.push(await recognize(line, session));
    self.postMessage({ engine: 'PP-OCRv6_medium_rec', lines });
  } catch (error) {
    self.postMessage({ error: '本地 OCR 失败：' + error.message });
  }
};
