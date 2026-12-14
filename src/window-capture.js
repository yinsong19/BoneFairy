'use strict';
/** Window capture + task-bar OCR. No DOM selectors or ledger writes live here. */
function createWindowCapture({ onEntry, onStatus }) {
  const browserOcr = typeof BROWSER_OCR !== 'undefined' && BROWSER_OCR;
  const workerURL = typeof OCR_WORKER_URL !== 'undefined' ? OCR_WORKER_URL : './ocr-v1/worker.js';
  const cacheReady = browserOcr ? prepareRuntimeCache() : null;
  let worker = null;
  let pending = null;

  async function prepareRuntimeCache() {
    try {
      if (!navigator.serviceWorker || typeof OCR_WORKER_URL === 'undefined') return;
      const manager = navigator.serviceWorker;
      const url = new URL('./ocr-cache.js', location.href);
      const registration = manager.register(url.href);
      const controlled = () => manager.controller?.scriptURL === url.href;
      if (controlled()) {
        registration.catch(() => {});
        return;
      }
      // Capture's click cannot wait for activation (Chrome needs the click's
      // user gesture). Wait before the first OCR request instead, and give
      // up promptly if browser settings prevent service worker control.
      await new Promise((resolve) => {
        const finish = () => {
          clearTimeout(timer);
          manager.removeEventListener('controllerchange', onChange);
          resolve();
        };
        const onChange = () => { if (controlled()) finish(); };
        const timer = setTimeout(finish, 3000);
        manager.addEventListener('controllerchange', onChange);
        registration.catch(finish);
        onChange();
      });
    } catch {
      // OCR still runs without the optional runtime cache.
    }
  }

  function cancelWorker(error) {
    if (worker) {
      worker.onmessage = worker.onerror = null;
      worker.terminate();
    }
    worker = null;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = null;
    }
  }

  function armOcrTimeout(delay, message) {
    clearTimeout(pending.timer);
    pending.timer = setTimeout(() => cancelWorker(ocrError(message, pending.stage)), delay);
  }

  function ocrError(message, stage) {
    const error = Error(message);
    error.retryRuntime = ['bootstrap', 'runtime-script', 'charset', 'session'].includes(stage);
    return error;
  }

  function onOcrProgress({ stage, loaded, total, source }) {
    pending.stage = stage;
    if (stage === 'download') {
      armOcrTimeout(60000, '模型下载 60 秒未收到新数据，请检查网络后重新共享');
      const percent = Math.floor(loaded / total * 100);
      const mb = (size) => (size / 1048576).toFixed(1);
      onStatus({
        state: 'live',
        message: `${source === 'mirror' ? '魔搭' : 'GitHub Pages 备用源'} · 下载 OCR 模型 ${percent}%（${mb(loaded)} / ${mb(total)} MiB）`,
      });
    } else if (stage === 'runtime-script') {
      armOcrTimeout(30000, 'ONNX Runtime 脚本加载超时');
      onStatus({
        state: 'live',
        message: `${source === 'cache' ? '已使用本地模型缓存' : '模型已下载'} · 正在加载 ONNX Runtime…`,
      });
    } else if (stage === 'charset') {
      armOcrTimeout(30000, 'OCR 字符表加载超时');
      onStatus({ state: 'live', message: '正在加载 OCR 字符表…' });
    } else if (stage === 'session') {
      armOcrTimeout(60000, 'WASM／推理引擎初始化超时，请关闭其他占用内存的标签页后重试');
      onStatus({ state: 'live', message: '正在加载 WASM 并启动推理引擎…' });
    } else if (stage === 'ready') {
      armOcrTimeout(60000, 'OCR 已加载，但识别超时，请重新共享');
      onStatus({ state: 'live', message: 'OCR 已就绪，正在识别…' });
    }
  }

  function runBrowserOcr(lines, direct = false) {
    if (!worker) {
      const url = new URL(workerURL, location.href);
      if (direct) url.searchParams.set('direct', '1');
      try {
        worker = new Worker(url.href);
      } catch (error) {
        throw ocrError(error.message, 'bootstrap');
      }
      worker.onmessage = ({ data }) => {
        if (!pending) return;
        if (data.stage) {
          onOcrProgress(data);
          return;
        }
        if (data.error) {
          cancelWorker(ocrError(data.error, pending.stage));
          return;
        }
        const request = pending;
        pending = null;
        clearTimeout(request.timer);
        request.resolve(data);
      };
      worker.onerror = () =>
        cancelWorker(ocrError('浏览器 OCR 组件加载失败', pending?.stage));
    }
    if (pending) throw Error('浏览器 OCR 正在处理上一帧');
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, stage: 'bootstrap' };
      armOcrTimeout(30000, 'OCR Worker 加载或模型缓存读取超时');
      try {
        worker.postMessage({ lines });
      } catch (error) {
        cancelWorker(error);
      }
    });
  }

  async function readBrowserOcr(lines, generation) {
    try {
      return await runBrowserOcr(lines);
    } catch (error) {
      if (!error.retryRuntime || generation !== epoch) throw error;
      onStatus({ state: 'live', message: `${error.message} · 正在绕过组件缓存重试…` });
      return runBrowserOcr(lines, true);
    }
  }

  async function runLocalService(lines) {
    const response = await fetch('/api/lines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines }),
      signal: AbortSignal.timeout(30000),
    });
    if (response.status === 503)
      throw Error('未启用 OCR，请安装模型与依赖后重启');
    if (!response.ok)
      throw Error('识别服务不可用（' + response.status + '）');
    return response.json();
  }
  const canvas = document.createElement('canvas');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const cache = new Map();
  let epoch = 0,
    stream = null,
    timer = null;

  function stop(message = '已停止') {
    epoch += 1;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    cache.clear();
    if (pending) cancelWorker(Error('共享已取消'));
    onStatus({ state: 'idle', message });
  }

  async function readTask(masks, anchor, anchors, generation) {
    const limit = Math.min(
      masks.h,
      ...anchors
        .filter(
          (other) =>
            other !== anchor &&
            Math.abs(other.x - anchor.x) < 20 * anchor.s &&
            other.y > anchor.y,
        )
        .map((other) => other.y),
    );
    const grid = TrackerEngine.readGrid(masks, anchor, limit);
    const x = Math.max(0, Math.round(anchor.x));
    const width = Math.min(masks.w - x, Math.round(147 * anchor.s));
    const images = [];
    const strips = [];
    grid.forEach((_, index) => {
      const y = Math.round(anchor.y + 14 * (index + 1) * anchor.s);
      const height = Math.min(
        masks.h - y,
        Math.round(anchor.y + 14 * (index + 2) * anchor.s) - y,
      );
      if (height < 4 || width < 4) return;
      const line = document.createElement('canvas');
      line.width = width;
      line.height = height;
      line
        .getContext('2d')
        .drawImage(canvas, x, y, width, height, 0, 0, width, height);
      images.push(line.toDataURL('image/png').split(',')[1]);
      if (browserOcr && strips.length < 8)
        strips.push(...ColorOCR.extract(line, anchor.s).slice(0, 8 - strips.length));
    });
    if (!images.length) return null;
    const inputs = images.concat(strips.map((strip) => strip.image));
    const missing = [...new Set(inputs.filter((image) => !cache.has(image)))];
    if (missing.length) {
      if (browserOcr && !worker) {
        onStatus({ state: 'live', message: '正在准备 OCR 模型…' });
        await cacheReady;
        if (generation !== epoch) return null;
      }
      const data = await (browserOcr ? readBrowserOcr(missing, generation) : runLocalService(missing));
      if (
        data.engine !== 'PP-OCRv6_medium_rec' ||
        data.lines?.length !== missing.length
      )
        throw Error('识别服务返回异常');
      if (generation !== epoch) return null;
      if (cache.size + missing.length > 128) {
        for (const key of cache.keys())
          if (!inputs.includes(key)) cache.delete(key);
      }
      missing.forEach((image, index) => cache.set(image, data.lines[index]));
    }
    const lines = images.map((image) => cache.get(image));
    if (
      lines.some(
        (line) =>
          typeof line?.text !== 'string' || !Number.isFinite(line.confidence),
      )
    )
      throw Error('识别行格式异常');
    let text = lines.map((line) => line.text.trim() || '□').join('');
    if (
      grid[0]?.parts[0]?.c === '◆' &&
      grid[0].parts[0].score > 0.94 &&
      !text.startsWith('◆')
    )
      text = '◆' + text;
    return {
      mode: anchor.mode,
      text,
      colors: strips.map(({ image, color, cells }) => {
        const { text, confidence } = cache.get(image);
        return { color, cells, text, confidence };
      }),
      uncertain: lines.some((line) => !line.text || line.confidence < 0.85),
      at: new Date().toISOString(),
    };
  }

  async function scan(source, width, height, generation) {
    if (generation !== epoch) return;
    try {
      if (!width || !height) throw Error('窗口暂无画面');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      context.drawImage(source, 0, 0, width, height);
      const masks = TrackerEngine.masks(
        context.getImageData(0, 0, width, height),
      );
      const anchors = TrackerEngine.locate(masks);
      for (const mode of ['pet', 'chain']) {
        const anchor = anchors.find((item) => item.mode === mode);
        if (!anchor) continue;
        const result = await readTask(masks, anchor, anchors, generation);
        if (generation !== epoch) return;
        if (!result?.text) continue;
        await onEntry(result);
        if (generation !== epoch) return;
      }
      onStatus({
        state: 'live',
        message: anchors.length ? '识别中' : '识别中 · 未找到任务栏',
      });
    } catch (error) {
      if (generation === epoch) stop('已停止：' + error.message);
      return;
    }
    if (generation === epoch)
      timer = setTimeout(
        () => scan(video, video.videoWidth, video.videoHeight, generation),
        850,
      );
  }

  async function start() {
    stop();
    const generation = epoch;
    onStatus({ state: 'choosing', message: '选择游戏窗口' });
    try {
      if (!navigator.mediaDevices?.getDisplayMedia)
        throw Error('请使用 Chrome 打开 HTTPS 或本机 localhost 页面');
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: 'window',
          width: { ideal: 2560 },
          height: { ideal: 1600 },
          frameRate: { ideal: 3, max: 8 },
        },
        audio: false,
        monitorTypeSurfaces: 'exclude',
      });
      if (generation !== epoch) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = media;
      const track = media.getVideoTracks()[0];
      if (
        track.getSettings().displaySurface &&
        track.getSettings().displaySurface !== 'window'
      )
        throw Error('请选择游戏窗口');
      track.onended = () => {
        if (generation === epoch) stop('共享已结束');
      };
      video.srcObject = media;
      await video.play();
      if (generation === epoch)
        await scan(video, video.videoWidth, video.videoHeight, generation);
    } catch (error) {
      if (generation === epoch) stop('未开始：' + error.message);
    }
  }

  return { start, stop };
}
