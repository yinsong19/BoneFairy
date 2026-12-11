const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const visuals = require('../src/visuals.js');
const ledger = require('../src/ledger.js');

for (const mode of ['pet', 'chain']) {
  for (const type of ledger.types(mode)) {
    assert.notEqual(visuals.style(type.id)[0], 'archive', type.id);
  }
}

assert.equal(visuals.imageFor('乌金鬼头镰'), null, 'public build does not bundle pictures');
const context = vm.createContext({
  Dictionary: {},
  ITEM_IMAGES: {
    合成测试样品: { path: 'assets/items-v15/00000000000000000000.png' },
    外链: { path: 'https://example.invalid/image.png' },
  },
});
vm.runInContext(fs.readFileSync('src/visuals.js', 'utf8'), context);
assert.ok(vm.runInContext("Visuals.imageFor('合成测试样品')", context));
assert.equal(vm.runInContext("Visuals.imageFor('合成测试')", context), null);
assert.equal(vm.runInContext("Visuals.imageFor('外链')", context), null);
console.log('PASS type icons, no bundled images, optional exact-name local image mapping');
