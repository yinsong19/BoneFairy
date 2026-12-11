const assert = require('node:assert/strict'),
  L = require('../src/ledger.js'),
  P = require('../src/prices.js'),
  R = require('../src/recognition.js');
let passed = 0;
function test(name, fn) {
  fn();
  console.log('PASS', name);
  passed++;
}
const storage = (values) => ({ getItem: (k) => values[k] ?? null });
test('read-only legacy import per role/mode preserves zero/null and defaults invalid values', () => {
  const state = L.emptyState();
  state.roles.push({ id: 'second', name: 'B' });
  const raw = {
    mhxy_prices_default: JSON.stringify({
      equip60: 0,
      flower: null,
      instrument: -1,
      equip80: '123',
    }),
    mhxy3_prices_default: JSON.stringify({ equip60_3: 456 }),
    mhxy_prices_second: JSON.stringify({ equip60: 789 }),
  };
  const old = JSON.stringify(raw),
    s = P.initialize(state, storage(raw));
  assert.equal(P.get(s, 'pet', 'weapon60'), 0);
  assert.equal(P.get(s, 'pet', 'armor60'), 0);
  assert.equal(P.get(s, 'pet', 'flower'), null);
  assert.equal(P.get(s, 'pet', 'instrument'), 80000);
  assert.equal(P.get(s, 'pet', 'equip80'), 450000);
  assert.equal(P.get(s, 'chain', 'weapon60_3'), 456);
  assert.equal(P.get(s, 'chain', 'armor60_3'), 456);
  assert.equal(P.get(s, 'pet', 'equip60', 'second'), 789);
  assert.equal(JSON.stringify(raw), old);
  assert.equal(state.referencePrices, undefined);
  assert.equal(P.initialize(s, storage({})), s);
});
test('saving prices is immutable; existing records, human values, other roles/modes and history stay unchanged', () => {
  let s = P.initialize(L.emptyState(), storage({}));
  s.roles.push({ id: 'second', name: 'B' });
  let run = L.createRun('pet', { id: 'p' });
  run = L.upsertRecord(run, {
    n: 1,
    typeId: 'weapon60',
    actualCost: 7,
    referenceCost: 9,
  });
  for (const draft of [
    { n: 1, typeId: 'weapon60', referenceCost: 11 },
    {
      n: 2,
      typeId: 'weapon60',
      referenceCost: 11,
      recognition: { phase: 'locked' },
      actualCost: null,
    },
    { n: 3, typeId: 'weapon60', referenceCost: 11, editReferenceCost: 0 },
    {
      n: 4,
      typeId: 'weapon60',
      editTypeId: 'flower',
      referenceCost: 11,
      editActualCost: 123,
    },
  ])
    run = L.upsertDraft(run, draft);
  s.runs = [
    run,
    L.createRun('chain', { id: 'c' }),
    { ...JSON.parse(JSON.stringify(run)), id: 'old', status: 'completed' },
    { ...JSON.parse(JSON.stringify(run)), id: 'other', roleId: 'second' },
  ];
  const old = JSON.stringify(s),
    next = P.save(s, 'pet', 'default', { weapon60: 555, flower: null }, 5000);
  assert.equal(JSON.stringify(s), old);
  assert.deepEqual(next.runs[0].records, run.records);
  assert.equal(next.runs[0].drafts[1].referenceCost, 11);
  assert.equal(next.runs[0].drafts[2].referenceCost, 555);
  assert.equal(next.runs[0].drafts[2].recognition.phase, 'locked');
  assert.equal(next.runs[0].drafts[2].actualCost, null);
  assert.equal(next.runs[0].drafts[3].editReferenceCost, 0);
  assert.equal(next.runs[0].drafts[3].referenceCost, 11);
  assert.equal(next.runs[0].drafts[4].referenceCost, null);
  assert.equal(next.runs[0].drafts[4].editActualCost, 123);
  assert.deepEqual(next.runs.slice(1), s.runs.slice(1));
});
test('invalid price inputs do not persist', () => {
  const s = P.initialize(L.emptyState(), storage({}));
  for (const values of [
    { weapon60: -1 },
    { weapon60: 1.5 },
    { weapon60: NaN },
    { weapon60: Infinity },
    { weapon60: '1' },
    { weapon60: Number.MAX_SAFE_INTEGER + 1 },
    { bogus: 0 },
  ])
    assert.throws(() => P.save(s, 'pet', 'default', values));
  assert.throws(() => P.save(s, 'pet', 'absent', {}));
});
test('recognized type uses configured prices, manual type remains authoritative, actual never inferred', () => {
  let state = P.save(
    P.initialize(L.emptyState(), storage({})),
    'pet',
    'default',
    { weapon60: 333, flower: 444 },
  );
  let run = L.createRun('pet', { id: 'p' });
  const tracker = R.createTracker({
    referenceFor: (r, t) => P.get(state, r.mode, t, r.roleId),
  });
  let result = tracker.observe(
    run,
    {
      mode: 'pet',
      text: '找到乌金鬼头镰当前第1环。',
      sampleId: 1,
      uncertain: true,
    },
    1000,
  );
  assert.equal(result.draft.referenceCost, 333);
  assert.equal(result.draft.actualCost, null);
  run = L.upsertDraft(run, { ...result.draft, editTypeId: 'flower' });
  result = tracker.observe(
    run,
    { mode: 'pet', text: '找到乌金鬼头镰当前第1环。', sampleId: 2 },
    1900,
  );
  assert.equal(result.draft.referenceCost, 444);
  assert.equal(result.draft.actualCost, null);
});
test('malformed legacy source is not altered and does not crash', () => {
  const s = P.initialize(
    L.emptyState(),
    storage({ mhxy_prices_default: '{bad' }),
  );
  assert.equal(P.get(s, 'pet', 'weapon60'), 180000);
});
test('split values override old combined defaults independently, including explicit zero and blank', () => {
  const old = {
    ...L.emptyState(),
    referencePrices: [
      {
        roleId: 'default',
        mode: 'pet',
        values: { equip60: 123, equip70: null, equip80: 0 },
      },
    ],
  };
  const updated = P.save(old, 'pet', 'default', { weapon60: 0, armor60: null });
  assert.equal(P.get(updated, 'pet', 'weapon60'), 0);
  assert.equal(P.get(updated, 'pet', 'armor60'), null);
  assert.equal(P.get(updated, 'pet', 'weapon70'), null);
  assert.equal(P.get(updated, 'pet', 'armor80'), 0);
  assert.equal(P.get(old, 'pet', 'weapon60'), 123);
});
test('split open drafts safely without rewriting posted records or manual overrides', () => {
  let state = L.emptyState(),
    run = L.createRun('pet', { id: 'p' });
  run = L.upsertRecord(run, {
    n: 1,
    typeId: 'equip60',
    item: '乌金鬼头镰',
    actualCost: 3,
    referenceCost: 4,
  });
  for (const d of [
    { n: 2, item: '乌金鬼头镰', recognition: { phase: 'locked' } },
    { n: 3, item: '风月宝链', editReferenceCost: 0 },
    { n: 4, item: '乌金鬼头镰', editTypeId: 'equip60' },
    { n: 5, item: '未收录' },
    { n: 6, item: '乌金鬼头镰', editItem: '人工' },
  ])
    run = L.upsertDraft(run, { ...d, typeId: 'equip60' });
  state.runs = [run];
  const next = P.splitDrafts(state, require('../src/catalog.js').lookup),
    d = next.runs[0].drafts;
  assert.deepEqual(next.runs[0].records, run.records);
  assert.equal(d[2].typeId, 'weapon60');
  assert.equal(d[2].recognition.phase, 'locked');
  assert.equal(d[3].typeId, 'armor60');
  assert.equal(d[3].editReferenceCost, 0);
  for (const n of [4, 5, 6]) assert.equal(d[n].typeId, 'equip60');
  assert.equal(P.splitDrafts(next, require('../src/catalog.js').lookup), next);
});
console.log(passed + ' price-setting cases passed');
