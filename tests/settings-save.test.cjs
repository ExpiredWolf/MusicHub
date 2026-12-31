// Run with: node tests/settings-save.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '../dist/app.js'), 'utf8');
const start = source.indexOf('async function autoSaveSettings(');
const end = source.indexOf('\n// ==================== Player', start);
assert.ok(start >= 0 && end > start);

let current = 1;
const pending = [];
const started = [];
const context = {
  collectSettingsFromDom: () => ({ value: current, spectrum_enabled: false }),
  invoke: (_name, { settings }) => new Promise((resolve, reject) => {
    started.push(settings.value);
    pending.push({ resolve, reject, settings });
  }),
  state: {},
  applyThemeSetting() {}, syncSettingsDependencies() {}, applySpectrumSetting() {},
  setSettingsStatus() {}, toast() {}, tr: s => s,
  setTimeout, clearTimeout, console,
};
vm.createContext(context);
vm.runInContext('let settingsSaveTimer = null; let settingsSaveSeq = 0; let settingsSaveQueue = Promise.resolve();\n'
  + source.slice(start, end), context);

(async () => {
  const first = context.autoSaveSettings(true);
  current = 2;
  const second = context.autoSaveSettings(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [1], 'second save must wait for first');
  pending[0].resolve(pending[0].settings);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [1, 2]);
  pending[1].resolve(pending[1].settings);
  await Promise.all([first, second]);
  assert.equal(context.state.settings.value, 2);

  current = 3;
  const failed = context.autoSaveSettings(true);
  current = 4;
  const afterFailure = context.autoSaveSettings(true);
  await new Promise(resolve => setImmediate(resolve));
  pending[2].reject(new Error('expected failure'));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(started, [1, 2, 3, 4], 'queue must recover after a failed save');
  pending[3].resolve(pending[3].settings);
  await Promise.all([failed, afterFailure]);
  assert.equal(context.state.settings.value, 4);
  clearTimeout(context.autoSaveSettings._hide);
  console.log('settings save ordering and failure recovery: ok');
})().catch(error => { console.error(error); process.exitCode = 1; });
