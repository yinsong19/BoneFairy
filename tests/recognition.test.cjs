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
console.log(passed + ' recognition state-machine cases passed');
