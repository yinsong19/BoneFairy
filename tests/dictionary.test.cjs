const assert = require('assert').strict,
  L = require('../src/lexicon.js'),
  D = require('../src/catalog.js'),
  Q = require('../src/classify.js');
const parse = (t) => Q.parse(t + '当前第53环，任务积分113分。', 'pet');
assert.equal(L.npcRows().length, 447);
assert.equal(D.rows.length, 889);
assert.equal(D.rows.filter((r) => r.sourceKind === 'official').length, 854);
assert.equal(D.lookup('乌金鬼头镰').level, 60);
assert.equal(D.lookup('乌金鬼头镰').url, 'https://xyq.163.com/dj004_2.html');
assert.equal(D.lookup('风月宝链').level, 60);
assert.equal(D.lookup('金柳露').type, '金柳露');
assert.equal(D.lookup('反击'), undefined);
assert.ok(D.rows.some((r) => r.sourceKind === 'supplement'));
assert.equal(new Set(D.rows.map((r) => r.name)).size, D.rows.length);
assert.equal(parse('找到炼丹道士').type, '寻人');
const raw = '找到丹道士当前第53环，任务积分113分。',
  c = Q.parse(raw, 'pet');
assert.equal(c.rawName, '丹道士');
assert.equal(c.npc, '炼丹道士');
assert.equal(c.type, '寻人');
assert.equal(Q.taskId(c), 'find_npc');
assert.equal(c.review, true);
assert.equal(c.candidates[0].name, '炼丹道士');
assert.equal(parse('找到乌金鬼镰').candidates[0].name, '乌金鬼头镰');
assert.equal(
  parse('帮嫦娥找乌金鬼镰').candidates.every((x) => x.kind === 'item'),
  true,
);
assert.equal(parse('帮嫦娥找风月宝链').candidates.length, 0);
assert.equal(parse('找到风月宝链').type, '防具');
assert.equal(parse('找到不存在的目标名称').candidates.length, 0);
assert.equal(parse('找到丹').candidates.length, 0);
assert.equal(parse('摊位出售炼丹道士').candidates.length, 0);
assert.equal(parse('找到长寿面交给丹道士').candidates[0].field, 'npc');
const pool = [
  { name: '测试甲乙', type: 'NPC' },
  { name: '测试甲丙', type: 'NPC' },
];
assert.equal(L.suggest('测试甲', 'item', pool).length, 2);
global.Dictionary = D;
let storage = {};
global.localStorage = {
  getItem: (k) => storage[k] ?? null,
  setItem: (k, v) => (storage[k] = v),
};
L.save('npc', null, { name: '测试道人' });
assert.equal(parse('找到测试道人').type, '寻人');
L.save('item', null, { name: '测试兵器', type: '武器', level: 60 });
assert.equal(parse('帮嫦娥找测试兵器').level, 60);
L.save('npc', '炼丹道士', { name: '炼丹道士' }, true);
assert.equal(L.npc('炼丹道士'), undefined);
L.restore('npc', '炼丹道士');
assert.ok(L.npc('炼丹道士'));
assert.throws(() => L.save('npc', null, { name: '<img>' }));
assert.throws(() =>
  L.save('item', null, { name: '测试', type: '武器', level: 999 }),
);
console.log(
  'PASS dictionary assertions: exact, missing, ambiguous, slots, non-matching, edits, disable/restore, validation',
);
