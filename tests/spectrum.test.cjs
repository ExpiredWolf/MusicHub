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
for (const rate of [44100, 48000, 96000]) {
  const size = rate > 64000 ? 2048 : 1024;
  const binHz = rate / size;
  const bins = new Float32Array(size / 2);
  const targets = new Float32Array(43);
  function tone(hz, db) {
    bins.fill(-Infinity);
    const center = hz / binHz;
    for (let i = Math.round(center) - 1; i <= Math.round(center) + 1; i++) {
      bins[i] = db - 13.56 - 4.5 * (i - center) ** 2;
    }
    ctx.spectrumTargets(bins, binHz, targets);
    return Math.max(...targets);
  }
  for (const [hz, position] of [[220, .10], [500, .25], [1000, .53], [1500, .81]]) {
    const peak = tone(hz, -18);
    assert.ok(Math.abs(targets.indexOf(peak) / 42 - position) < .02);
  }
  assert.ok(tone(500, -18) > tone(500, -36));
  assert.ok(tone(500, -18) > tone(100, -18));
  assert.equal(tone(2200, -18), 0);
  assert.equal(tone(500, -90), 0);
}
function simulate(fps, mono = false) {
  const bands = 43;
  const sp = { bands };
  for (const key of ['targetL', 'targetR', 'curL', 'curR', 'fallL', 'fallR']) sp[key] = new Float32Array(bands);
  sp.targetL[5] = 1;
  if (!mono) sp.targetR[5] = 1;
  for (let i = 0; i < fps / 10; i++) ctx.followSpectrumBands(sp, 1 / fps);
  assert.ok(sp.curL[5] > .98 && sp.curL[5] > sp.curL[4]);
  assert.equal(sp.curL[4], sp.curL[6]);
  assert.equal(sp.curR[5], 0);
  assert.ok(sp.curR[37] > .88);
  if (!mono) assert.deepEqual(sp.curL, sp.curR.slice().reverse());
  sp.targetL.fill(0);
  sp.targetR.fill(0);
  for (let i = 0; i < fps / 10; i++) ctx.followSpectrumBands(sp, 1 / fps);
  const tail = sp.curL[5];
  assert.ok(tail > .28 && tail < .30);
  sp.targetL[5] = 1;
  ctx.followSpectrumBands(sp, 1 / fps);
  assert.ok(sp.curL[5] > tail);
  assert.equal(sp.fallL[5], 0);
  sp.targetL.fill(0);
  for (let i = 0; i < Math.ceil(fps * .13); i++) ctx.followSpectrumBands(sp, 1 / fps);
  assert.equal(Math.max(...sp.curL, ...sp.curR), 0);
  return tail;
}
assert.ok(Math.abs(simulate(30) - simulate(60)) < 1e-6);
assert.ok(Math.abs(simulate(60) - simulate(120, true)) < 1e-6);
console.log('spectrum dynamics: ok');
