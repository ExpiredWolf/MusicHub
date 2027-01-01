const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require('node:path').join(__dirname, '../dist/app.js'), 'utf8');
const state = { view: 'library', libraryCat: 'created', libraryPlatform: 'ne', viewScroll: {} };
const main = { scrollTop: 0 }, elements = {};
const ctx = vm.createContext({
  state, libraryPlatform: () => state.libraryPlatform,
  document: { querySelector: () => main },
  $: id => elements[id] ||= { scrollTop: 0 }
});
vm.runInContext(src.slice(src.indexOf('function scrollContext('), src.indexOf('function switchView(')), ctx);
function move(next, top, inner = 0) {
  main.scrollTop = top;
  const id = ctx.scrollContext()[1];
  if (id) ctx.$(id).scrollTop = inner;
  ctx.saveBrowsePosition();
  Object.assign(state, next);
  ctx.restoreBrowsePosition();
  return [main.scrollTop, ctx.$(ctx.scrollContext()[1]).scrollTop];
}
const playlist = { id: 12 };
assert.deepEqual(move({ libraryPlaylist: playlist }, 25, 320), [0, 0]);
assert.deepEqual(move({ view: 'settings' }, 60, 700), [0, 0]);
assert.deepEqual(move({ view: 'library' }, 900), [60, 700]);
assert.deepEqual(move({ libraryPlatform: 'qq' }, 60, 700), [0, 0]);
assert.deepEqual(move({ libraryPlatform: 'ne', libraryPlaylist: null }, 10, 80), [25, 320]);
assert.deepEqual(move({ libraryPlaylist: { id: 15 } }, 25, 320), [0, 0]);
assert.deepEqual(move({ view: 'settings' }, 10, 50), [0, 0]);
assert.deepEqual(move({ view: 'downloads', taskTab: 'download' }, 70), [0, 0]);
assert.deepEqual(move({ taskTab: 'done' }, 430), [0, 0]);
assert.deepEqual(move({ taskTab: 'download' }, 30), [430, 0]);
