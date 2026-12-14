'use strict';
/** Window capture + task-bar OCR. No DOM selectors or ledger writes live here. */
function createWindowCapture({ onEntry, onStatus, boundRun }) {
  const workerURL =
    typeof OCR_WORKER_URL !== 'undefined'
      ? OCR_WORKER_URL
      : './ocr-v1/worker.js';
  const cacheReady = prepareRuntimeCache();
  let worker = null;
  let pending = null;

  async function prepareRuntimeCache() {
    try {
      if (!navigator.serviceWorker || typeof OCR_WORKER_URL === 'undefined')
        return;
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
        const onChange = () => {
          if (controlled()) finish();
        };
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
    pending.timer = setTimeout(
      () => cancelWorker(ocrError(message, pending.stage)),
      delay,
    );
  }

  function ocrError(message, stage) {
    const error = Error(message);
    error.retryRuntime = [
      'bootstrap',
      'runtime-script',
      'charset',
      'session',
    ].includes(stage);
    return error;
  }

  function onOcrProgress({ stage, loaded, total, source }) {
    pending.stage = stage;
    if (stage === 'download') {
      armOcrTimeout(60000, '模型下载 60 秒未收到新数据，请检查网络后重新共享');
      const percent = Math.floor((loaded / total) * 100);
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
      armOcrTimeout(
        60000,
        'WASM／推理引擎初始化超时，请关闭其他占用内存的标签页后重试',
      );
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
      onStatus({
        state: 'live',
        message: `${error.message} · 正在绕过组件缓存重试…`,
      });
      return runBrowserOcr(lines, true);
    }
  }

  const canvas = document.createElement('canvas');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  const cache = new Map();
  const previous = new Map();
  let epoch = 0,
    stream = null,
    timer = null,
    relaxedTitle = false,
    misses = 0;

  function stop(message = '已停止') {
    epoch += 1;
    relaxedTitle = false;
    misses = 0;
    clearTimeout(timer);
    stream?.getTracks().forEach((track) => track.stop());
    stream = null;
    video.srcObject = null;
    cache.clear();
    previous.clear();
    if (pending) cancelWorker(Error('共享已取消'));
    onStatus({ state: 'idle', message });
  }

  async function recognize(inputs, generation) {
    if (generation !== epoch) return null;
    const missing = [...new Set(inputs.filter((image) => !cache.has(image)))];
    if (missing.length) {
      if (!worker) {
        onStatus({ state: 'live', message: '正在准备 OCR 模型…' });
        await cacheReady;
        if (generation !== epoch) return null;
      }
      const data = await readBrowserOcr(missing, generation);
      if (
        data.engine !== 'PP-OCRv6_medium_rec' ||
        data.lines?.length !== missing.length
      )
        throw Error('OCR 结果格式异常');
      if (generation !== epoch) return null;
      if (cache.size + missing.length > 128) {
        for (const key of cache.keys())
          if (!inputs.includes(key)) cache.delete(key);
      }
      missing.forEach((image, index) => cache.set(image, data.lines[index]));
    }
    const lines = inputs.map((image) => cache.get(image));
    if (
      lines.some(
        (line) =>
          typeof line?.text !== 'string' || !Number.isFinite(line.confidence),
      )
    )
      throw Error('识别行格式异常');
    return lines;
  }

  // Keep just the line(s) containing the ring number for subsequent probes.
  // A split "第…环" may straddle a line break.
  function ringRows(lines, mode, n) {
    if (!n) return null;
    for (let i = lines.length - 1; i >= 0; i--) {
      if (Quest.round(lines[i].text, mode) === n) return [i];
      if (
        i + 1 < lines.length &&
        Quest.round(lines[i].text + lines[i + 1].text, mode) === n
      )
        return [i, i + 1];
    }
    return null;
  }

  async function readTask(masks, anchor, anchors, generation, run) {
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
    if (!grid.length || width < 4) return null;
    const mode = anchor.mode;
    const prior = previous.get(mode);
    const rows = new Map();
    function row(index) {
      if (rows.has(index)) return rows.get(index);
      const y = Math.round(anchor.y + 14 * (index + 1) * anchor.s);
      const height = Math.min(
        masks.h - y,
        Math.round(anchor.y + 14 * (index + 2) * anchor.s) - y,
      );
      if (height < 4) return null;
      const line = document.createElement('canvas');
      line.width = width;
      line.height = height;
      line
        .getContext('2d')
        .drawImage(canvas, x, y, width, height, 0, 0, width, height);
      const value = { line, image: line.toDataURL('image/png').split(',')[1] };
      rows.set(index, value);
      return value;
    }
    const sameRun = prior?.runId === run.id;
    if (
      sameRun &&
      prior.indices &&
      prior.size === grid.length &&
      Recognition.finished(run, prior.n)
    ) {
      const probe = prior.indices.map(row);
      if (probe.every(Boolean)) {
        const check = await recognize(
          probe.map((r) => r.image),
          generation,
        );
        if (
          !check ||
          Quest.round(check.map((r) => r.text).join(''), mode) === prior.n
        )
          return null;
      }
    }
    const originals = grid.map((_, i) => row(i)).filter(Boolean);
    if (!originals.length) return null;
    const images = originals.map((r) => r.image);
    // Unchanged pixels do not consume another attempt or repeat color work.
    if (
      sameRun &&
      prior.images.length === images.length &&
      images.every((image, i) => image === prior.images[i]) &&
      (!prior.n || run.drafts[prior.n] || Recognition.finished(run, prior.n))
    )
      return null;
    const lines = await recognize(images, generation);
    if (!lines) return null;
    let text = lines.map((line) => line.text.trim() || '□').join('');
    if (
      grid[0]?.parts[0]?.c === '◆' &&
      grid[0].parts[0].score > 0.94 &&
      !text.startsWith('◆')
    )
      text = '◆' + text;
    const n = Quest.round(text, mode);
    previous.set(mode, {
      runId: run.id,
      n,
      images,
      size: grid.length,
      indices: ringRows(lines, mode, n),
    });
    if (n && Recognition.finished(run, n)) return null;
    const entry = {
      mode,
      text,
      uncertain: lines.some((line) => !line.text || line.confidence < 0.85),
      at: new Date().toISOString(),
    };
    // Lazy: exact/unique matches never segment colors or invoke a second batch.
    async function readColors() {
      const strips = [];
      for (const { line } of originals) {
        if (strips.length >= 4) break;
        const useful = ColorOCR.extract(line, anchor.s).filter(
          (s) => s.color === 'green' || s.cells >= 1.62,
        );
        strips.push(...useful.slice(0, 4 - strips.length));
      }
      if (!strips.length) return [];
      const extra = await recognize(
        strips.map((s) => s.image),
        generation,
      );
      if (!extra || generation !== epoch) return null;
      return strips.map(({ color, cells }, i) => ({
        color,
        cells,
        ...extra[i],
      }));
    }
    return { entry, readColors };
  }

  function searching(reason) {
    misses++;
    onStatus({
      state: 'live',
      message: reason + ' · 持续重试 ' + misses + ' 次',
    });
  }

  // Finding the panel is independent of a ring's OCR attempt budget.
  // Never overlap scans or re-arm a stopped/replaced capture session.
  async function scan(generation) {
    if (generation !== epoch) return;
    try {
      const track = stream?.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') return stop('共享已结束');
      const { videoWidth: width, videoHeight: height } = video;
      if (track.muted || video.readyState < 2 || !width || !height)
        return searching('等待窗口画面');

      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      let pixels;
      try {
        // A transparent frame must replace the old task panel, not overlay it.
        context.clearRect(0, 0, width, height);
        context.drawImage(video, 0, 0, width, height);
        pixels = context.getImageData(0, 0, width, height);
      } catch (error) {
        if (
          error.name === 'InvalidStateError' ||
          error.name === 'IndexSizeError'
        )
          return searching('等待窗口画面');
        throw error;
      }
      // Occasionally retry a less saturated title mask. Keep the same
      // template score and the original body/character mask for OCR.
      const retryTitle = relaxedTitle || misses % 4 === 3;
      const masks = TrackerEngine.masks(pixels, retryTitle);
      const anchors = TrackerEngine.locate(masks);
      const found = anchors.some((anchor) => boundRun(anchor.mode));
      relaxedTitle = found && retryTitle;
      if (!found) return searching('寻找任务栏');
      misses = 0;
      for (const anchor of anchors) {
        const mode = anchor.mode;
        const run = boundRun(mode);
        if (!run) continue;
        const result = await readTask(masks, anchor, anchors, generation, run);
        if (generation !== epoch) return;
        if (!result || boundRun(mode)?.id !== run.id) continue;
        await onEntry(result.entry, result.readColors);
        if (generation !== epoch) return;
      }
      onStatus({ state: 'live', message: '识别中' });
    } catch (error) {
      if (generation === epoch) stop('已停止：' + error.message);
    } finally {
      if (generation === epoch) timer = setTimeout(() => scan(generation), 850);
    }
  }

  async function start() {
    stop();
    const generation = epoch;
    onStatus({ state: 'choosing', message: '选择游戏窗口' });
    try {
      if (!navigator.mediaDevices?.getDisplayMedia)
        throw Error('请使用桌面 Chrome 打开 HTTPS 页面');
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
      // play() may stay pending until the first usable frame arrives.
      video.play().catch((error) => {
        if (generation === epoch) stop('无法播放共享画面：' + error.message);
      });
      await scan(generation);
    } catch (error) {
      if (generation === epoch) stop('未开始：' + error.message);
    }
  }

  return { start, stop };
}
