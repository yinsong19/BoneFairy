'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('panel search outlives missing frames and the ring budget; stop cancels retries', async () => {
  const track = {
    readyState: 'live',
    stop() {
      this.readyState = 'ended';
    },
  };
  const video = {
    videoWidth: 0,
    videoHeight: 0,
    readyState: 0,
    play: async () => {},
  };
  let panel = false,
    temporarilyInvalid = false,
    retries = 0;
  const context = {
    clearRect() {},
    drawImage() {
      if (temporarilyInvalid) throw { name: 'InvalidStateError' };
    },
    getImageData: () => ({}),
  };
  const timers = new Set(),
    statuses = [];
  const create = vm.runInNewContext(
    fs.readFileSync('src/window-capture.js', 'utf8') + '\ncreateWindowCapture',
    {
      document: {
        createElement: (tag) =>
          tag === 'video' ? video : { getContext: () => context },
      },
      navigator: {
        mediaDevices: {
          getDisplayMedia: async () => ({
            getVideoTracks: () => [track],
            getTracks: () => [track],
          }),
        },
      },
      TrackerEngine: {
        masks: (_, retry) => {
          if (retry) retries++;
          return { w: 600, h: 400 };
        },
        locate: () => [{ mode: panel ? 'pet' : 'chain', x: 0, y: 0, s: 1 }],
        readGrid: () => [],
      },
      setTimeout(fn) {
        timers.add(fn);
        return fn;
      },
      clearTimeout(fn) {
        timers.delete(fn);
      },
    },
  );
  track.getSettings = () => ({ displaySurface: 'window' });
  const capture = create({
    boundRun: (mode) => (mode === 'pet' ? { id: 'pet' } : null),
    onStatus: (status) => statuses.push(status.message),
    onEntry: () => assert.fail('must not charge a ring attempt'),
  });
  async function tick() {
    assert.equal(timers.size, 1);
    const fn = [...timers][0];
    timers.delete(fn);
    await fn();
  }
  await capture.start();
  assert.match(statuses.at(-1), /等待窗口画面/);
  Object.assign(video, { videoWidth: 600, videoHeight: 400, readyState: 4 });
  temporarilyInvalid = true;
  await tick();
  temporarilyInvalid = false;
  for (let i = 0; i < 12; i++) await tick();
  assert.match(statuses.at(-1), /寻找任务栏.*14 次/);
  assert.ok(retries > 0);
  panel = true;
  await tick();
  assert.equal(statuses.at(-1), '识别中');
  track.muted = true;
  await tick();
  assert.match(statuses.at(-1), /等待窗口画面.* 1 次/);
  track.muted = false;
  await tick();
  assert.equal(statuses.at(-1), '识别中');
  capture.stop();
  assert.equal(timers.size, 0);
  assert.equal(track.readyState, 'ended');
});
