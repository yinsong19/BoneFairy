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
test('first launch ignores all legacy prices without destroying them', () => {
  const state = L.emptyState();
  state.referencePrices = [
    { roleId: 'default', mode: 'pet', values: { weapon60: 123 } },
  ];
  const s = P.initialize(state);
  assert.deepEqual(s.referencePrices, state.referencePrices);
  assert.equal(state.globalPrices, undefined);
  for (const mode of ['pet', 'chain'])
    for (const t of L.types(mode)) assert.equal(P.get(s, t.id), null);
  assert.equal(P.initialize(s), s);
});
test('one price per type across roles and modes; blank and zero survive reload', () => {
  const state = P.save(P.initialize(L.emptyState()), {
    weapon60: 0,
    armor60: null,
    flower: 123,
    instrument: 321,
    food: 40,
    drug: 60,
  });
  const s = P.initialize(JSON.parse(JSON.stringify(state)));
  for (const type of ['weapon60', 'weapon60_3'])
    assert.equal(P.get(s, type), 0);
  assert.equal(P.get(s, 'armor60_3'), null);
  assert.equal(P.get(s, 'flower_3'), 123);
  assert.equal(P.get(s, 'instrument_3'), 321);
  assert.equal(P.get(s, 'food_drug', '金香玉'), 60);
  assert.equal(P.get(s, 'food_drug', '蛇胆酒'), 40);
  assert.equal(P.get(s, 'food_drug'), null);
  assert.equal(P.get(s, 'drug_3'), 60);
  assert.equal(P.get(s, 'food_3'), 40);
});
test('saving prices is immutable; existing records, human values, and history stay unchanged', () => {
  let s = P.initialize(L.emptyState());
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
    next = P.save(s, { weapon60: 555, flower: null });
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
  assert.deepEqual(next.runs.slice(1, 3), s.runs.slice(1, 3));
  assert.equal(next.runs[3].drafts[2].referenceCost, 555);
});
test('drop only the mixed price, retaining snapshots and separate prices', () => {
  const old = L.emptyState();
  old.globalPrices = { food_drug: 88, food: 33, drug: 44 };
  let run = L.createRun('pet');
  run = L.upsertRecord(run, { n: 1, typeId: 'food_drug', referenceCost: 88 });
  run = L.upsertDraft(run, {
    n: 2,
    typeId: 'food_drug',
    item: '未知',
    referenceCost: 88,
  });
  old.runs = [run];
  const next = P.initialize(old);
  assert.deepEqual(next.globalPrices, { food: 33, drug: 44 });
  assert.equal(next.runs[0].drafts[2].referenceCost, null);
  assert.deepEqual(next.runs[0].records, run.records);
  assert.equal(
    P.types.some((t) => t.id === 'food_drug'),
    false,
  );
  assert.equal(P.save(next, { drug: 99999999 }).globalPrices.drug, 99999999);
  assert.equal(P.initialize(next), next);
});
test('invalid price inputs do not persist', () => {
  const s = P.initialize(L.emptyState());
  for (const values of [
    { weapon60: -1 },
    { food_drug: 1 },
    { weapon60: 100000000 },
    { weapon60: 1.5 },
    { weapon60: NaN },
    { weapon60: Infinity },
    { weapon60: '1' },
    { weapon60: Number.MAX_SAFE_INTEGER + 1 },
    { bogus: 0 },
  ])
    assert.throws(() => P.save(s, values));
});
test('recognized type uses configured prices, manual type remains authoritative, actual never inferred', () => {
  let state = P.save(P.initialize(L.emptyState()), {
    weapon60: 333,
    flower: 444,
  });
  let run = L.createRun('pet', { id: 'p' });
  const tracker = R.createTracker({
    referenceFor: (r, t) => P.get(state, t),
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
