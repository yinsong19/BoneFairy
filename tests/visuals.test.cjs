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
const keys = require('../src/item-keys.json');
const original = require('../src/item-urls.json');
assert.deepEqual(Object.keys(keys).sort(), Object.keys(original).sort());
for (const key of Object.values(keys)) assert.match(key, /^items\/v1\/[a-f0-9]{32}\.(jpg|png|gif)$/);
const mirror = 'https://pub-26f87282acc6414b8c263f0ec2171831.r2.dev/' + keys['风月宝链'];
const withMirror = vm.createContext({
  Dictionary: {}, ItemThumbnails: thumbnails, ITEM_URLS: original,
  ITEM_MIRRORS: { 风月宝链: mirror, 乌金鬼头镰: 'https://example.invalid/image' },
});
vm.runInContext(fs.readFileSync('src/visuals.js', 'utf8'), withMirror);
assert.equal(vm.runInContext("Visuals.imageFor('风月宝链').path", withMirror), mirror);
assert.equal(vm.runInContext("Visuals.imageFor('风月宝链').backup", withMirror), original['风月宝链']);
assert.equal(vm.runInContext("Visuals.imageFor('乌金鬼头镰').path", withMirror), original['乌金鬼头镰']);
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
