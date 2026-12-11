const assert = require('node:assert/strict'),
  Q = require('../src/classify.js'),
  D = require('../src/catalog.js'),
  L = require('../src/lexicon.js');
let count = 0;
const parse = (s, m = 'pet') => Q.parse(s + '当前第53环，任务积分113分。', m);
function test(name, fn) {
  fn();
  console.log('PASS', name);
  count++;
}
test('漏字 NPC 自动补名与找人类型', () => {
  let c = parse('找到丹道士');
  assert.equal(c.npc, '炼丹道士');
  assert.equal(Q.taskId(c), 'find_npc');
  assert.equal(c.rawName, '丹道士');
  assert.ok(c.review);
  assert.equal(c.inferences.length, 1);
});
test('漏字物品 + 宝匣等级', () => {
  let c = parse('帮嫦娥找乌金鬼镰（提交60级武器宝匣也可以完成任务）');
  assert.equal(c.name, '乌金鬼头镰');
  assert.equal(Q.taskId(c), 'weapon60');
  assert.equal(c.npc, '嫦娥');
  assert.ok(c.review);
});
test('错字物品在任务链使用原任务类型', () => {
  let c = parse('找到风月宝銋交给觉岸', 'chain');
  assert.equal(c.name, '风月宝链');
  assert.equal(Q.taskId(c), 'armor60_3');
  assert.ok(c.review);
});
test('交付 NPC 漏字不覆盖物品', () => {
  let c = parse('找到长寿面交给丹道士');
  assert.equal(c.name, '长寿面');
  assert.equal(c.npc, '炼丹道士');
  assert.equal(Q.taskId(c), 'food_drug');
  assert.equal(c.inferences[0].field, 'npc');
});
test('未知物品只依据明确宝匣提示推断类型', () => {
  let c = parse('帮嫦娥找未知物件（提交70级防具宝匣也可以完成任务）');
  assert.equal(c.name, '未知物件');
  assert.equal(Q.taskId(c), 'armor70');
  assert.equal(c.inferences[0].field, 'type');
  assert.ok(c.review);
});
test('精确物品与宝匣冲突不预选类型', () => {
  let c = parse('找到乌金鬼头镰（提交80级防具宝匣也可以完成任务）');
  assert.equal(c.name, '乌金鬼头镰');
  assert.equal(Q.taskId(c), '');
  assert.ok(c.typeConflict);
});
test('短字/无匹配/摊位文本不盲猜', () => {
  for (const s of [
    '找到丹',
    '找到完全未收录的目标',
    '摊位出售炼丹道士',
    '乌金鬼头镰',
  ]) {
    let c = parse(s);
    assert.equal(Q.taskId(c), '');
    assert.equal(c.inferences.length, 0);
  }
});
test('明确寻人与战斗指令保留语义', () => {
  assert.equal(Q.taskId(parse('和丹道士对话')), 'find_npc');
  assert.equal(Q.taskId(parse('打败丹道士', 'chain')), 'battle');
});
test('捕捉变异漏字保持变异，宠环不猜交付方案', () => {
  let c = parse('捉一只变异蝴蝶仙交给觉岸', 'chain');
  assert.equal(c.name, '变异蝴蝶仙子');
  assert.equal(c.type, '变异召唤兽');
  assert.equal(Q.taskId(c), 'capture');
  assert.equal(Q.taskId({ ...c, mode: 'pet' }), '');
});
test('完整字典名称均精确识别，无模糊改名', () => {
  for (const r of D.rows) {
    let c = parse('帮嫦娥找' + r.name);
    assert.equal(c.name, r.name, r.name);
    assert.equal(c.type, r.type, r.name);
    assert.equal(c.inferences.length, 0, r.name);
  }
});
// Deliberately controlled dictionary entries exercise ambiguity without changing production data.
global.Dictionary = D;
let storage = {};
global.localStorage = {
  getItem: (k) => storage[k] ?? null,
  setItem: (k, v) => (storage[k] = v),
};
const put = (name, type, level = null) =>
  L.save('item', null, { name, type, level });
test('同级武器与装备候选不共用价格分类', () => {
  put('测试甲乙', '武器', 60);
  put('测试甲丙', '防具', 60);
  let c = parse('帮嫦娥找测试甲');
  assert.equal(c.name, '测试甲');
  assert.equal(c.type, '待核');
  assert.equal(Q.taskId(c), '');
  assert.equal(c.candidates.length, 2);
  assert.ok(c.review);
});
test('候选类型/等级不同不强选', () => {
  put('测试甲丙', '防具', 70);
  let c = parse('帮嫦娥找测试甲');
  assert.equal(Q.taskId(c), '');
  assert.equal(c.name, '测试甲');
});
test('宝匣提示排除不一致候选', () => {
  let c = parse('帮嫦娥找测试甲（提交60级武器宝匣也可以完成任务）');
  assert.equal(c.name, '测试甲乙');
  assert.equal(Q.taskId(c), 'weapon60');
});
test('同为三药烹饪宠环合并而任务链分开', () => {
  put('测试甲乙', '三级药');
  put('测试甲丙', '烹饪');
  assert.equal(Q.taskId(parse('帮嫦娥找测试甲')), 'food_drug');
  assert.equal(Q.taskId(parse('帮嫦娥找测试甲', 'chain')), '');
});
test('禁用词条不参加推断，人工分类优先', () => {
  L.save('item', '测试甲乙', { name: '测试甲乙', type: '三级药' }, true);
  assert.equal(parse('帮嫦娥找测试甲').name, '测试甲丙');
  put('测试甲丙', '乐器');
  assert.equal(Q.taskId(parse('帮嫦娥找测试甲')), 'instrument');
});
test('明确物品槽位不会推断成找人', () => {
  assert.equal(Q.taskId(parse('帮嫦娥找丹道士')), '');
  assert.equal(Q.taskId(parse('请提交丹道士')), '');
});
test('无环号与超范围仍不可自动填任何环', () => {
  assert.equal(Q.parse('找到丹道士', 'pet').n, null);
  assert.equal(Q.parse('找到丹道士当前第101环', 'pet').n, null);
});
test('双玩法六类环装按官方字典精确分类', () => {
  for (const mode of ['pet', 'chain'])
    for (const level of [60, 70, 80])
      for (const [type, id] of [
        ['武器', 'weapon'],
        ['防具', 'armor'],
      ]) {
        const row = D.rows.find((r) => r.type === type && r.level === level);
        assert.ok(row);
        assert.equal(
          Q.taskId(parse('帮嫦娥找' + row.name, mode)),
          id + level + (mode === 'chain' ? '_3' : ''),
        );
      }
});
console.log(
  count +
    ' inference cases passed; includes ' +
    D.baseRows.length +
    ' exact-name regression checks',
);
