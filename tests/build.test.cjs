const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync('index.html', 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length, 1);
new vm.Script(scripts[0][1]);
for (const label of [
  '控分',
  '时薪',
  '奖励预测',
  '修炼经验',
  '壁纸',
  'ROI',
  '帮助',
])
  assert.equal(html.includes(label), false, 'removed feature: ' + label);
for (const id of [
  'share',
  'stop',
  'summary',
  'entry-panel',
  'records-table',
  'results-table',
  'history-panel',
])
  assert.ok(html.includes('id="' + id + '"'), id);
assert.ok(!fs.existsSync('legacy-v3.html'));
assert.ok(!fs.readFileSync('scripts/build.py', 'utf8').includes('legacy-v3'));
assert.ok(!fs.existsSync('src/form-bridge.js'));
assert.ok(html.includes('mhxy_process_ledger_v11'));
console.log(
  'PASS build syntax, required ledger views, removed features and legacy runtime',
);
