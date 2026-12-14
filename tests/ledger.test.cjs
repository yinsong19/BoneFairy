'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const Ledger = require('../src/ledger.js');
let cases = 0;
function test(name, fn) {
  fn();
  cases++;
  console.log('PASS ' + name);
}
function run(mode = 'pet') {
  return Ledger.createRun(mode, {
    id: 'test-' + mode,
    roleId: 'role-1',
    startedAt: 100,
  });
}
function memory(values) {
  const json = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)]),
  );
  return {
    getItem: (key) => json[key] ?? null,
    setItem: () => {
      throw Error('MIGRATION WROTE STORAGE');
    },
    removeItem: () => {
      throw Error('MIGRATION REMOVED STORAGE');
    },
    snapshot: () => JSON.stringify(json),
  };
}
test('CommonJS/browser export, independent namespace', () => {
  const context = vm.createContext({});
  vm.runInContext(
    fs.readFileSync(require.resolve('../src/ledger.js'), 'utf8'),
    context,
  );
  assert.equal(vm.runInContext('Ledger.SCHEMA_VERSION', context), 11);
  assert.equal(Ledger.STORAGE_KEY, 'mhxy_process_ledger_v11');
});
test('original type IDs and reference prices without scoring fields', () => {
  assert.equal(Ledger.types('pet').length, 16);
  assert.equal(Ledger.types('chain').length, 16);
  assert.equal(Ledger.defaultReference('pet', 'equip60'), 180000);
  assert.equal(Ledger.defaultReference('chain', 'equip60_3'), 80000);
  assert.equal(Ledger.defaultReference('pet', 'find_npc'), 0);
  assert.equal(Ledger.types('pet')[0].sc, undefined);
  assert.throws(() => Ledger.createRun('bad'));
  assert.equal(Ledger.maxRings('chain'), 300);
});
test('new run immutable; explicit zero is known, missing actual is unknown', () => {
  const original = run(),
    snapshot = JSON.stringify(original);
  let next = Ledger.upsertRecord(
    original,
    { n: 46, typeId: 'equip60', item: '乌金鬼头镰', actualCost: 0 },
    120,
  );
  next = Ledger.upsertRecord(
    next,
    { n: 47, typeId: 'flower', item: '玫瑰' },
    121,
  );
  assert.equal(JSON.stringify(original), snapshot);
  assert.equal(next.records[46].actualCost, 0);
  assert.equal(next.records[47].actualCost, null);
  const summary = Ledger.summarize(next);
  assert.equal(summary.actualCost, 0);
  assert.equal(summary.actualCostUnknown, 1);
  assert.equal(summary.referenceCost, 230000);
  assert.equal(summary.actualNet, null);
});
test('patch preserves costs and source, explicit null clears, reference default updates with type', () => {
  let next = Ledger.upsertRecord(
    run(),
    {
      n: 1,
      typeId: 'flower',
      actualCost: 200,
      referenceCost: 0,
      source: { kind: 'ocr', text: '原文' },
    },
    110,
  );
  next = Ledger.upsertRecord(next, { n: 1, item: '新名称' }, 111);
  assert.equal(next.records[1].referenceCost, 0);
  assert.equal(next.records[1].actualCost, 200);
  assert.equal(next.records[1].source.text, '原文');
  next = Ledger.upsertRecord(
    next,
    { n: 1, typeId: 'instrument', actualCost: null },
    112,
  );
  assert.equal(next.records[1].referenceCost, 80000);
  assert.equal(next.records[1].actualCost, null);
  next = Ledger.upsertRecord(next, { n: 1, referenceCost: null }, 113);
  assert.equal(Ledger.summarize(next).referenceCostUnknown, 1);
});
test('reject invalid money and mode-mismatched types/ring indices', () => {
  for (const n of [0, 101, 1.5, '1'])
    assert.throws(() => Ledger.upsertRecord(run(), { n, typeId: 'flower' }));
  assert.doesNotThrow(() =>
    Ledger.upsertRecord(run('chain'), { n: 300, typeId: 'flower_3' }),
  );
  for (const actualCost of [
    -1,
    NaN,
    Infinity,
    1.2,
    '300',
    Number.MAX_SAFE_INTEGER + 1,
  ])
    assert.throws(() =>
      Ledger.upsertRecord(run(), { n: 1, typeId: 'flower', actualCost }),
    );
  assert.throws(() =>
    Ledger.upsertRecord(run(), { n: 1, typeId: 'equip60_3' }),
  );
});
test('record deletion immutable', () => {
  const before = Ledger.upsertRecord(run(), { n: 1, typeId: 'flower' });
  const after = Ledger.removeRecord(before, 1, 110);
  assert.equal(Object.keys(before.records).length, 1);
  assert.equal(Object.keys(after.records).length, 0);
});
test('result quantities do not multiply entered total; unknown actual never becomes reference', () => {
  let next = Ledger.upsertResult(
    run(),
    { id: 'reward', item: '制造指南书', quantity: 2, referenceIncome: 900000 },
    110,
  );
  assert.equal(Ledger.summarize(next).actualIncome, 0);
  assert.equal(Ledger.summarize(next).actualIncomeUnknown, 1);
  next = Ledger.upsertResult(next, { id: 'reward', actualIncome: 800000 }, 120);
  next = Ledger.upsertRecord(
    next,
    { n: 1, typeId: 'flower', actualCost: 50000, referenceCost: 999999 },
    121,
  );
  const summary = Ledger.summarize(next);
  assert.equal(summary.actualIncome, 800000);
  assert.equal(summary.actualNet, 750000);
  assert.equal(summary.referenceIncome, 900000);
  assert.equal(Ledger.removeResult(next, 'reward').results.length, 0);
  assert.equal(next.results.length, 1);
});
test('generated result IDs cannot overwrite after deletion', () => {
  let next = Ledger.upsertResult(run(), { item: '甲' }, 110);
  next = Ledger.upsertResult(next, { item: '乙' }, 110);
  next = Ledger.removeResult(next, next.results[0].id);
  next = Ledger.upsertResult(next, { item: '丙' }, 110);
  assert.deepEqual(
    next.results.map((result) => result.item),
    ['乙', '丙'],
  );
});
test('drafts are not ledger entries; finish blocks until explicit discard', () => {
  const active = Ledger.upsertDraft(
    run(),
    { n: 46, item: '识别物品', text: '原文' },
    120,
  );
  assert.equal(Ledger.summarize(active).actualCost, 0);
  assert.equal(Ledger.summarize(active).recordCount, 0);
  assert.throws(() => Ledger.finishRun(active, { endedAt: 130 }));
  const completed = Ledger.finishRun(active, {
    discardDrafts: true,
    endedAt: 130,
  });
  assert.equal(completed.status, 'completed');
  assert.equal(completed.discardedDrafts[0].text, '原文');
  assert.equal(Object.keys(completed.drafts).length, 0);
  assert.equal(active.status, 'active');
  assert.throws(() => Ledger.upsertDraft(completed, { n: 47 }));
  assert.equal(Object.keys(Ledger.removeDraft(active, 46).drafts).length, 0);
  assert.throws(() => Ledger.finishRun(run(), { endedAt: 10 }));
});
test('completed results can be corrected without reopening a run', () => {
  const finished = Ledger.finishRun(run(), { endedAt: 120 });
  const edited = Ledger.upsertResult(
    finished,
    { item: '修炼果', actualIncome: 0 },
    130,
  );
  assert.equal(edited.status, 'completed');
  assert.equal(edited.results[0].actualIncome, 0);
});
test('startRun refuses existing same-mode active without data loss; legacy selection deterministic', () => {
  const initial = Ledger.emptyState(),
    started = Ledger.startRun(initial, 'pet', { startedAt: 100 });
  assert.equal(initial.runs.length, 0);
  assert.throws(() => Ledger.startRun(started, 'pet', { startedAt: 110 }));
  const both = Ledger.startRun(started, 'chain', { startedAt: 110 });
  assert.equal(both.runs.length, 2);
  assert.equal(Ledger.getActiveRun(both, 'pet').startedAt, 100);
  both.runs.push(Ledger.createRun('pet', { startedAt: 120 }));
  assert.equal(Ledger.getActiveRun(both, 'pet').startedAt, 120);
});
const oldRun = {
  id: 7,
  startedAt: 100,
  rings: [
    { t: 'flower', item: '玫瑰' },
    { t: 'instrument', item: '钹', paid: 0, reference: 0 },
  ],
  incomeItems: [
    { name: '制造指南书', qty: 2, unitPrice: 50000, amount: 100000 },
  ],
  totalCost: 130000,
  income: 100000,
  extraCost: 99,
};
test('read-only migration respects 0/unknown, estimated income stays reference, copies source, preserves extras', () => {
  const storage = memory({
    mhxy_users: [{ id: 'role-a', name: '甲' }],
    mhxy_active: 'role-a',
    'mhxy_cur_role-a': oldRun,
    'mhxy_form_v5_role-a_pet_7': {
      3: {
        n: 3,
        text: '原始任务',
        tid: 'equip60',
        item: '乌金鬼头镰',
        editItem: '人工修正',
      },
    },
    'mhxy_prices_role-a': { flower: 60000 },
  });
  const before = storage.snapshot(),
    { state, warnings } = Ledger.migrateLegacy(storage),
    migrated = state.runs[0];
  assert.equal(storage.snapshot(), before);
  assert.equal(state.activeRoleId, 'role-a');
  assert.equal(migrated.roleId, 'role-a');
  assert.equal(migrated.records[1].actualCost, null);
  assert.equal(migrated.records[1].referenceCost, 60000);
  assert.equal(migrated.records[2].actualCost, 0);
  assert.equal(migrated.records[2].referenceCost, 0);
  assert.equal(migrated.results[0].actualIncome, null);
  assert.equal(migrated.results[0].referenceIncome, 100000);
  assert.equal(migrated.drafts[3].item, '人工修正');
  assert.equal(migrated.legacy.unallocatedExtraCost, 99);
  assert.ok(warnings.some((value) => value.includes('99')));
});
test('migrate role separation, history status, duplicate run handling and malformed JSON', () => {
  const storage = memory({
    mhxy_users: [{ id: 'a' }, { id: 'b' }],
    mhxy_cur_a: oldRun,
    mhxy_runs_a: [oldRun],
    mhxy3_runs_b: [
      { id: 7, startedAt: 100, rings: [{ t: 'battle', paid: 0 }] },
    ],
  });
  const { state, warnings } = Ledger.migrateLegacy(storage);
  assert.equal(state.runs.length, 2);
  assert.equal(
    state.runs.find((value) => value.roleId === 'b').status,
    'completed',
  );
  assert.ok(warnings.some((value) => value.includes('重复')));
  const invalid = Ledger.migrateLegacy({
    getItem: (key) => (key === 'mhxy_users' ? '{bad' : null),
  });
  assert.ok(invalid.warnings.length);
  assert.equal(invalid.state.runs.length, 0);
});
test('pre-role legacy keys are readable without deleting them', () => {
  const { state } = Ledger.migrateLegacy(
    memory({ mhxy_pet_ring_current: oldRun }),
  );
  assert.equal(state.runs.length, 1);
  assert.equal(state.runs[0].roleId, 'default');
});
test('all totals enforce safe integer limits', () => {
  let next = Ledger.upsertRecord(run(), {
    n: 1,
    typeId: 'flower',
    actualCost: Number.MAX_SAFE_INTEGER,
  });
  next = Ledger.upsertRecord(next, { n: 2, typeId: 'flower', actualCost: 1 });
  assert.throws(() => Ledger.summarize(next));
});
test('result details/stage survive edits and migration without inventing item names', () => {
  let next = Ledger.upsertResult(
    run('chain'),
    { item: '制造指南书', details: '140级 · 剑', stage: 100 },
    110,
  );
  next = Ledger.upsertResult(
    next,
    { id: next.results[0].id, quantity: 2 },
    120,
  );
  assert.equal(next.results[0].details, '140级 · 剑');
  assert.equal(next.results[0].stage, 100);
  assert.throws(() => Ledger.upsertResult(run(), { item: '书', stage: 100 }));
  const old = {
    id: 9,
    rings: [],
    incomeItems: [
      { kind: 'book', level: 140, subType: '剑' },
      { name: '自定义收入', amount: 100 },
    ],
    rewards: { 100: ['140级制造指南书-剑'], 200: ['未记录'] },
  };
  const migrated = Ledger.migrateLegacy(
    memory({ mhxy_users: [{ id: 'a' }], mhxy3_cur_a: old }),
  ).state.runs[0];
  assert.equal(migrated.results.length, 1);
  assert.equal(migrated.results[0].stage, 100);
  assert.equal(migrated.results[0].item, '制造指南书');
  assert.equal(migrated.results[0].details, '140级 · 剑');
  assert.equal(migrated.legacy.unallocatedIncomeItems.length, 1);
  assert.ok(migrated.results.some((result) => result.stage === 100));
});
test('pet rewards missing from income estimates are preserved without duplicates; unmapped fields archived', () => {
  const old = {
    id: 12,
    rings: [],
    reward: ['140级制造指南书-剑', '修炼果'],
    incomeItems: [
      {
        kind: 'book',
        level: 140,
        subType: '剑',
        name: '140级制造指南书-剑',
        qty: 1,
        amount: 123,
      },
    ],
    arbitraryLegacyData: { field: 'must survive' },
  };
  const storage = memory({ mhxy_users: [{ id: 'a' }], mhxy_runs_a: [old] });
  const migrated = Ledger.migrateLegacy(storage).state.runs[0];
  assert.equal(migrated.results.length, 2);
  assert.deepEqual(
    migrated.results.map((value) => value.item),
    ['140级制造指南书-剑', '修炼果'],
  );
  assert.equal(migrated.results[1].referenceIncome, null);
  assert.equal(migrated.results[1].stage, null);
  assert.deepEqual(migrated.legacy.original, old);
  assert.equal(migrated.results[0].actualIncome, null);
});
test('only the selected completed run is removed, without mutating the saved state', () => {
  const active = run();
  const other = Ledger.finishRun(run('chain'));
  const archive = Ledger.finishRun(
    Ledger.upsertResult(
      Ledger.upsertRecord(
        { ...active, id: 'old' },
        { n: 1, typeId: 'flower', actualCost: 0 },
      ),
      { item: '修炼果' },
    ),
  );
  const state = {
    ...Ledger.emptyState(),
    runs: [active, archive, other],
    globalPrices: { flower: 0 },
  };
  const before = JSON.stringify(state);
  const next = Ledger.removeArchivedRun(state, archive.id);
  assert.deepEqual(next, { ...state, runs: [active, other] });
  assert.throws(() => Ledger.removeArchivedRun(next, archive.id));
  assert.throws(() => Ledger.removeArchivedRun(state, active.id));
  assert.throws(() =>
    Ledger.removeArchivedRun(
      { ...state, runs: [archive, archive] },
      archive.id,
    ),
  );
  assert.equal(JSON.stringify(state), before);
});
test('score uses OCR progress, not receipts; manual corrections survive same ring', () => {
  let run = Ledger.createRun('pet');
  const observe = (n, text) => {
    run = Ledger.upsertDraft(run, { n, source: { kind: 'ocr', text } });
  };
  assert.equal(Ledger.petScore(run), null);
  observe(46, '当前第46环，任务积分 ９５ 分。');
  assert.deepEqual(Ledger.petScore(run), { done: 45, points: 95 });
  run.scoreOverride = { done: 45, points: 96 };
  observe(46, '任务积分95分');
  observe(47, '品质78 任务积分□分');
  assert.equal(Ledger.petScore(run).points, 96);
  observe(48, '任务积分：100分');
  observe(39, '任务积分80分');
  assert.equal(Ledger.petScore(run).points, 100);
  delete run.scoreReading;
  assert.equal(Ledger.petScore(run).points, 100);
  assert.equal(Ledger.petScore({ ...run, mode: 'chain' }), null);
});

test('projection handles thresholds, empty and completed runs without changing actuals', () => {
  const score = { done: 45, points: 95 };
  const forecast = Ledger.predictScore(175, score);
  assert.equal(forecast.total, 211);
  assert.equal(forecast.tier, 130);
  assert.deepEqual(forecast.next, { grade: 140, required: 212, gap: 117, pace: 2.13 });
  assert.equal(Ledger.predictScore(175, score, 2.13).tier, 140);
  assert.equal(Ledger.predictScore(175, { done: 0, points: 0 }).total, null);
  assert.equal(Ledger.predictScore(175, { done: 100, points: 222 }).tier, 150);
  assert.equal(Ledger.predictScore(150, score).tier, 130);
  assert.equal(Ledger.predictScore(100, score).tier, 110);
  assert.deepEqual(score, { done: 45, points: 95 });
});
test('previous rings count only toward progress, skip evidence and support undo', () => {
  let pet = Ledger.createRun('pet');
  pet = Ledger.upsertRecord(pet, { n: 2, typeId: 'flower', actualCost: 125 });
  pet = Ledger.upsertDraft(pet, { n: 3, item: '玫瑰' });
  const before = Ledger.summarize(pet);
  const filled = Ledger.markPrevious(pet, 1, 45);
  assert.equal(pet.previousRings, undefined);
  assert.equal(filled.previousRings[2], undefined);
  assert.equal(filled.previousRings[3], undefined);
  assert.deepEqual(Ledger.summarize(filled), { ...before, previousCount: 43, progressCount: 44 });
  assert.equal(Ledger.petScore(filled), null);
  const again = Ledger.markPrevious(filled, 1, 45);
  const edited = Ledger.upsertRecord(again, { n: 1, typeId: 'flower', actualCost: 200 });
  assert.equal(Ledger.summarize(edited).progressCount, 44);
  const undone = Ledger.markPrevious(edited, 1, 45, true);
  assert.equal(Ledger.summarize(undone).actualCost, 325);
  assert.equal(Ledger.summarize(undone).progressCount, 2);
  assert.equal(undone.drafts[3].item, '玫瑰');
  assert.throws(() => Ledger.markPrevious(pet, 1, 101));
  assert.throws(() => Ledger.markPrevious(pet, 3, 1));
  assert.throws(() => Ledger.markPrevious(pet, 0, 1));
  const chain = Ledger.markPrevious(Ledger.createRun('chain'), 1, 250);
  assert.equal(Ledger.summarize(chain).progressCount, 250);
  assert.equal(Ledger.upsertDraft(chain, { n: 200 }).previousRings[200], undefined);
  assert.throws(() => Ledger.markPrevious(Ledger.finishRun(chain), 1, 10));
});
console.log(`${cases} ledger cases passed`);
