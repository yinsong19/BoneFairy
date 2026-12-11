'use strict';

// This worker only downloads static model files. Cropped images sent by the
// page via postMessage are decoded and inferred here, never sent over HTTP.
// Size of the pinned PP-OCRv6 model (scripts/download_model.py); compressed
// HTTP response lengths are not reliable for decoded stream progress.
const MODEL_BYTES = 76_629_984;
const progress = (stage, loaded = 0) =>
  self.postMessage({ stage, loaded, total: MODEL_BYTES });

async function downloadModel() {
  progress('download');
  const response = await fetch('./model.onnx');
  if (!response.ok) throw Error(`模型下载失败（HTTP ${response.status}）`);
  if (!response.body) throw Error('浏览器无法读取模型下载流');

  const buffer = new Uint8Array(MODEL_BYTES);
  const reader = response.body.getReader();
  let loaded = 0;
  let lastReport = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (loaded + value.byteLength > buffer.length)
        throw Error('模型文件尺寸异常');
      buffer.set(value, loaded);
      loaded += value.byteLength;
      const now = performance.now();
      if (lastReport === 0 || now - lastReport >= 250) {
        progress('download', loaded);
        lastReport = now;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (loaded !== buffer.length) throw Error('模型文件不完整');
  progress('download', loaded);
  return buffer;
}

let runtime;
async function initialize() {
  const model = await downloadModel();
  progress('initializing');
  if (typeof ort === 'undefined') {
    importScripts('./ort.wasm.min.js');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.wasm.wasmPaths = new URL('./', self.location.href).href;
  }
  const response = await fetch('./characters.json');
  if (!response.ok) throw Error('字符表加载失败');
  const characters = await response.json();
  if (!Array.isArray(characters)) throw Error('字符表格式异常');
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
