const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../dist/app.js'), 'utf8');
const start = source.indexOf('function spectrumLevel(');
const end = source.indexOf('function spectrumSettingEnabled()', start);
assert.ok(start >= 0 && end > start);
const ctx = vm.createContext({ Math, Number });
vm.runInContext(source.slice(start, end), ctx);
assert.equal(ctx.spectrumLevel(-Infinity), 0);
assert.equal(ctx.spectrumLevel(-100), 0);
assert.ok(ctx.spectrumLevel(-30) > ctx.spectrumLevel(-60));
assert.equal(ctx.spectrumLevel(0), 1);
function simulate(fps) {
  let value = 0;
  for (let i = 0; i < fps; i++) value = ctx.spectrumFollow(value, 1, 1 / fps, 0.035, 0.14);
  for (let i = 0; i < fps / 2; i++) value = ctx.spectrumFollow(value, 0, 1 / fps, 0.035, 0.14);
  return value;
}
assert.ok(Math.abs(simulate(30) - simulate(60)) < 1e-6);
assert.ok(ctx.spectrumFollow(0, 1, 1 / 60, 0.035, 0.14) > 0.3);
console.log('spectrum dynamics: ok');
