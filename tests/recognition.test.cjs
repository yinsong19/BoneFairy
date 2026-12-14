const assert = require('node:assert/strict');
const R = require('../src/recognition.js'),
  L = require('../src/ledger.js');
let passed = 0;
function test(name, body) {
  body();
  console.log('PASS', name);
  passed++;
}
function fixture(mode = 'pet') {
  let run = L.createRun(mode, { id: 'test-' + mode, startedAt: 1 }),
    tracker = R.createTracker(),
    clock = 1000,
    sequence = 0;
  return {
    get run() {
      return run;
    },
    set run(v) {
      run = v;
    },
    tracker,
    send(text, options = {}) {
      clock += options.delay ?? 900;
      const entry = {
        mode,
        text,
        at: new Date(clock).toISOString(),
        sampleId: ++sequence,
        session: 1,
        ...options,
      };
      const result = tracker.observe(run, entry, clock);
      if (result.changed) run = L.upsertDraft(run, result.draft, clock);
      return result;
    },
    draft(n) {
      return run.drafts[n];
    },
  };
}
const target = (name, n = 53) =>
  '找到' + name + '当前第' + n + '环，任务积分113分。';
test('unknown waits; first exact target locks with both original texts', () => {
  const f = fixture();
  f.send(target('未知甲乙'));
  assert.notEqual(f.draft(53).recognition.phase, 'locked');
  f.send(target('炼丹道士'));
  const d = f.draft(53);
  assert.equal(d.recognition.phase, 'locked');
  assert.equal(d.recognition.match, 'exact');
  assert.equal(d.actualCost, null);
  assert.equal(Object.keys(f.run.records).length, 0);
  assert.deepEqual(
    d.observations.map((r) => r.text),
    [target('未知甲乙'), target('炼丹道士')],
  );
});
test('first unique inferred target locks', () => {
  const f = fixture();
  f.send(target('丹道士'));
  assert.equal(f.draft(53).recognition.phase, 'locked');
  assert.equal(f.draft(53).recognition.match, 'inferred');
  assert.equal(f.draft(53).item, '炼丹道士');
});
test('locked ring skips subsequent classification and does not append evidence', () => {
  const f = fixture();
  f.send(target('炼丹道士'));
  const before = JSON.stringify(f.run);
  assert.deepEqual(f.send(target('钟馗')), { changed: false });
  assert.equal(JSON.stringify(f.run), before);
});
test('next ring locks on its first reliable sample', () => {
  const f = fixture();
  f.send(target('炼丹道士'));
  f.send(target('钟馗', 54));
  assert.equal(f.draft(54).recognition.phase, 'locked');
  assert.equal(f.draft(53).item, '炼丹道士');
});
test('manual item/type/payment/reference fields survive continued inference', () => {
  const f = fixture();
  f.send(target('未知甲乙'));
  f.run = L.upsertDraft(
    f.run,
    {
      ...f.draft(53),
      editItem: '人工目标',
      editTypeId: 'instrument',
      editActualCost: 0,
      editReferenceCost: 123,
    },
    2000,
  );
  f.send(target('炼丹道士'));
  f.send(target('炼丹道士'));
  let d = f.draft(53);
  assert.equal(d.item, '炼丹道士');
  assert.equal(d.editItem, '人工目标');
  assert.equal(d.editTypeId, 'instrument');
  assert.equal(d.editActualCost, 0);
  assert.equal(d.editReferenceCost, 123);
  assert.equal(d.actualCost, null);
});
test('uncertainty or multiple candidates never locks despite repeats', () => {
  for (const text of [
    target('测试未知'),
    '帮嫦娥找新物品（提交60级武器宝匣也可以完成任务）当前第53环。',
  ]) {
    const f = fixture();
    for (let i = 0; i < 8; i++) f.send(text);
    assert.notEqual(f.draft(53).recognition.phase, 'locked');
  }
  const f = fixture();
  for (let i = 0; i < 5; i++) f.send(target('炼丹道士'), { uncertain: true });
  assert.notEqual(f.draft(53).recognition.phase, 'locked');
});
test('semantic conflict blocks lock', () => {
  const f = fixture();
  for (let i = 0; i < 4; i++)
    f.send('找到乌金鬼头镰（提交80级防具宝匣也可以完成任务）当前第53环。');
  assert.notEqual(f.draft(53).recognition.phase, 'locked');
  assert.equal(f.draft(53).typeId, '');
});
test('invalid and ambiguous ring numbers do not create drafts', () => {
  const f = fixture();
  assert.equal(f.send('找到钟馗当前第999环').invalid, true);
  assert.equal(f.send('找到钟馗第53环，第54环').invalid, true);
  assert.deepEqual(f.run.drafts, {});
});
test('old draft raw/variants/manual overrides retained during upgrade', () => {
  const f = fixture();
  f.run = L.upsertDraft(
    f.run,
    {
      n: 53,
      item: '旧识别',
      typeId: '',
      source: { text: '原文甲' },
      variants: ['原文乙'],
      editItem: '人工',
    },
    1000,
  );
  f.send(target('炼丹道士'));
  assert.deepEqual(
    f.draft(53).observations.map((x) => x.text),
    ['原文甲', '原文乙', target('炼丹道士')],
  );
  assert.equal(f.draft(53).editItem, '人工');
});
test('posted ring skips classification and never creates or updates a draft', () => {
  const f = fixture();
  f.run = L.upsertRecord(
    f.run,
    { n: 53, typeId: 'instrument', item: '人工乐器', actualCost: 777 },
    1000,
  );
  const before = JSON.stringify(f.run);
  for (const name of ['炼丹道士', '钟馗', '钟馗'])
    assert.deepEqual(f.send(target(name)), { changed: false });
  assert.equal(JSON.stringify(f.run), before);
  assert.equal(f.draft(53), undefined);
  f.send(target('钟馗', 54));
  f.send(target('钟馗', 54));
  assert.equal(f.draft(54).recognition.phase, 'locked');
  f.run = L.removeRecord(f.run, 53);
  f.send(target('钟馗'));
  assert.equal(f.draft(53).recognition.phase, 'locked');
});
test('pet and chain can lock the same ring number independently', () => {
  const t = R.createTracker();
  let pet = L.createRun('pet', { id: 'p' }),
    chain = L.createRun('chain', { id: 'c' });
  let a = t.observe(pet, { mode: 'pet', text: target('炼丹道士') });
  pet = L.upsertDraft(pet, a.draft);
  let b = t.observe(chain, { mode: 'chain', text: target('钟馗') });
  assert.equal(a.draft.recognition.phase, 'locked');
  assert.equal(b.draft.recognition.phase, 'locked');
  assert.equal(b.draft.item, '钟馗');
});
test('persisted locked draft remains unchanged after restart', () => {
  const f = fixture();
  f.send(target('炼丹道士'));
  const run = JSON.parse(JSON.stringify(f.run));
  assert.deepEqual(
    R.createTracker().observe(run, { mode: 'pet', text: target('钟馗') }, 9999),
    { changed: false },
  );
  assert.equal(run.drafts[53].item, '炼丹道士');
});
const red = (text, cells = text.length) => ({
  text,
  color: 'red',
  cells,
  confidence: 0.99,
});
test('colour segmentation scales with the tracker and ignores white text', () => {
  const { segments } = require('../src/color-ocr.js');
  for (const scale of [1, 1.5, 2]) {
    const width = 112 * scale,
      height = 14 * scale;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 2; y < height - 2; y++)
      for (let x = 0; x < width; x++) {
        const cell = Math.floor(x / (14 * scale));
        if (x % (14 * scale) < scale) continue;
        data.set(
          cell < 4 ? [230, 10, 10] : cell < 6 ? [255, 255, 255] : [0, 240, 10],
          4 * (y * width + x),
        );
      }
    const spans = segments({ width, height, data }, scale);
    assert.deepEqual(
      spans.map((s) => [s.color, Math.round(s.cells)]),
      [
        ['red', 4],
        ['green', 2],
      ],
    );
  }
});
test('a full-width red name resolves ambiguous NPC text while keeping the original', () => {
  const f = fixture();
  f.send(target('大王'), { colors: [red('二大王', 2)] });
  assert.notEqual(f.draft(53).recognition.phase, 'locked');
  f.send(target('大王'), { colors: [red('二大王', 2.9)] });
  assert.equal(f.draft(53).recognition.phase, 'locked');
  assert.equal(f.draft(53).item, '二大王');
  assert.equal(f.draft(53).source.text, target('大王'));
  assert.equal(f.draft(53).actualCost, null);
});
test('conflicting red NPCs cannot force a lock or change the round', () => {
  const f = fixture();
  f.send(target('三大王'), { colors: [red('二大王'), red('58')] });
  assert.notEqual(f.draft(53).recognition.phase, 'locked');
  assert.equal(f.draft(58), undefined);
  f.send(target('三大王'), { colors: [red('三大王')] });
  assert.equal(f.draft(53).recognition.phase, 'locked');
});
test('green ownership and recipient hints do not replace a delivery target', () => {
  const f = fixture('chain');
  const result = f.send('找到风月宝链交给大王。当前第58环。', {
    colors: [
      red('风月宝链'),
      red('二大王'),
      { ...red('(已拥'), color: 'green' },
      { ...red('有）'), color: 'green' },
    ],
  });
  assert.equal(result.parsed.owned, true);
  assert.equal(result.parsed.npc, '二大王');
  assert.equal(f.draft(58).item, '风月宝链');
  assert.equal(f.draft(58).typeId, 'armor60_3');
});
test('ten unresolved attempts stop only that ring and survive a reload', () => {
  const f = fixture();
  for (let i = 1; i <= 10; i++) {
    f.send(target('测试未知甲'));
    assert.equal(f.draft(53).recognition.attempts, i);
  }
  const d = f.draft(53);
  assert.equal(d.recognition.phase, 'exhausted');
  assert.equal(d.recognition.match, null);
  assert.equal(d.recognition.lockedAt, null);
  assert.equal(d.observations.length, 1);
  const saved = JSON.parse(JSON.stringify(f.run));
  assert.equal(
    R.createTracker().observe(saved, { mode: 'pet', text: target('钟馗') })
      .changed,
    false,
  );
  f.send(target('钟馗', 54));
  assert.equal(f.draft(54).recognition.attempts, 1);
  assert.equal(f.draft(54).recognition.phase, 'locked');
  assert.deepEqual(f.run.records, {});
});
test('last allowed attempt can still lock and color fallback counts once', () => {
  const f = fixture();
  for (let i = 1; i < 10; i++) f.send(target('测试未知甲'));
  const raw = f.tracker.observe(f.run, { mode: 'pet', text: target('大王') });
  assert.equal(raw.draft.recognition.phase, 'exhausted');
  f.send(target('大王'), { colors: [red('二大王')] });
  assert.equal(f.draft(53).recognition.attempts, 10);
  assert.equal(f.draft(53).recognition.phase, 'locked');
  assert.equal(f.draft(53).item, '二大王');
});
test('removing a draft does not replenish a spent run budget', () => {
  const f = fixture();
  f.run.ocrAttempts = { 53: 10 };
  assert.equal(f.send(target('钟馗')).changed, false);
  assert.equal(f.draft(53), undefined);
});
console.log(passed + ' recognition state-machine cases passed');
