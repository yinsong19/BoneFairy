const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const visuals = require('../src/visuals.js');
const ledger = require('../src/ledger.js');
const thumbnails = require('../src/item-thumbnails.js');
const dictionary = require('../src/catalog.js');

for (const mode of ['pet', 'chain']) {
  for (const type of ledger.types(mode)) {
    assert.notEqual(visuals.style(type.id)[0], 'archive', type.id);
  }
}

assert.equal(visuals.imageFor('乌金鬼头镰'), null, 'public build does not bundle pictures');
const context = vm.createContext({
  Dictionary: {},
  ItemThumbnails: thumbnails,
  ITEM_URLS: { ...require('../src/item-urls.json'), 非法: 'https://xyq.163.com.example.org/item.jpg' },
  ITEM_IMAGES: {
    合成测试样品: { path: 'assets/items-v15/00000000000000000000.png' },
    外链: { path: 'https://example.invalid/image.png' },
  },
});
vm.runInContext(fs.readFileSync('src/visuals.js', 'utf8'), context);
assert.ok(vm.runInContext("Visuals.imageFor('合成测试样品')", context));
assert.equal(vm.runInContext("Visuals.imageFor('合成测试')", context), null);
assert.equal(vm.runInContext("Visuals.imageFor('外链')", context), null);
assert.equal(vm.runInContext("Visuals.imageFor('非法')", context), null);
assert.equal(vm.runInContext("Visuals.imageFor('乌金鬼头镰').path", context),
  'https://xyq.163.com/images/introduce/daoju/0019.jpg');
assert.equal(vm.runInContext("Visuals.imageFor('乌金鬼头')", context), null);
for (const url of Object.values(require('../src/item-urls.json'))) {
  assert.match(url, /^https:\/\/(?:xyq\.163\.com|(?:nie|xyq)\.res\.netease\.com)\//);
}

const describe = (name) => thumbnails.spec(dictionary.lookup(name));
assert.equal(describe('乌金鬼头镰').shape, 'scythe');
assert.equal(describe('风月宝链').shape, 'necklace');
assert.equal(describe('包子').shape, 'bun');
assert.equal(describe('女儿红').shape, 'bottle');
assert.notEqual(describe('乌金鬼头镰').seed, describe('斩妖泣血').seed);
assert.equal(thumbnails.spec({ name: '炼丹道士', type: 'NPC' }), null);
assert.ok(dictionary.baseRows.length > 800);
for (const row of dictionary.baseRows)
  assert.ok(thumbnails.spec(row), row.name);
console.log('PASS type icons, exact-name local image mapping, and original thumbnails for all built-in items');
