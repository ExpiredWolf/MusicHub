const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require('node:path').join(__dirname, '../dist/app.js'), 'utf8');
const notifications = [], timers = new Map();
let n = 0;
const noop = () => {};
const env = vm.createContext({
  URL, state: {player: {playReqId: 1, loadedKey: 'ne:1'}},
  toast: message => notifications.push(message), tr: key => key, trQuality: key => key,
  setActualQuality: noop, updatePlayIcons: noop, updateProgressUI: noop, pushSmtc: noop,
  savePlaybackSession: noop, setTimeout: fn => {timers.set(++n, fn); return n;},
  clearTimeout: id => timers.delete(id)
});
vm.runInContext(src.slice(src.indexOf('const PLAY_URL_TIMEOUT_MS'), src.indexOf('async function playCurrent(')), env);
const audio = {paused:false, load:noop, pause:noop, removeAttribute(name){delete this[name];}};
const song = {name:'test'}, info = {url:'https://example.invalid/audio'};
assert.throws(() => env.startAudio(audio,{url:'file:///a'},song,1));
env.startAudio(audio,info,song,1);
assert.equal(notifications.length,0);
const stale = audio.onplaying;
env.state.player.playReqId++;
env.clearAudioStartup(audio);
env.startAudio(audio,info,song,2);
stale();
assert.equal(notifications.length,0);
audio.onplaying();
assert.equal(notifications.length,1);
assert.equal(timers.size,0);
env.startAudio(audio,info,song,2);
timers.get(n)();
assert.equal(env.state.player.loadedKey,'');
assert.equal(audio.src,undefined);
assert.equal(timers.size,0);
assert.equal(notifications.length,2);
