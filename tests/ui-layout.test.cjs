// Run with: node tests/ui-layout.test.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..', 'dist');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'studio.css'), 'utf8');

assert.match(html, /href="studio\.css"/);
const motion = fs.readFileSync(path.join(root, 'motion.css'), 'utf8');
assert.match(html, /href="motion\.css"/);
assert.match(motion, /prefers-reduced-motion:\s*reduce/);
assert.match(motion, /#playQueuePanel\.hidden\s*\{[^}]*transition-duration/);
assert.match(motion, /\.play-queue-item\s*\{[^}]*content-visibility:\s*auto/);
for (const id of ['hero', 'homeQuery', 'homeSearch', 'homeQueue', 'dailyList', 'homePlatformTabs', 'searchInput', 'libraryPlatformBar', 'taskTabs',
  'convertSettingsBtn', 'cvRepairCover', 'setWriteCover', 'setDevicePreset',
  'playerBar', 'playView', 'coverFlow', 'aboutVersion', 'setLiquidGlass', 'setUiAnimations', 'playQualitySelect',
  'playMvBadge', 'playerMvBadge', 'setShowLyricTranslation',
  'mvView', 'mvVideo', 'mvQuality', 'mvDownloadBtn', 'mvProgress', 'mvMessage', 'setMvDir',
  'settingsTabs', 'settingsNote', 'settingsGithub']) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.equal((html.match(new RegExp(`\\bid="${escaped}"`, 'g')) || []).length, 1, `${id} must exist once`);
}
const mv = fs.readFileSync(path.join(root, 'mv.css'), 'utf8');
assert.match(html, /href="mv\.css"/);
assert.match(mv, /\.mv-view\s*\{[^}]*z-index:\s*90/);
assert.match(html, /<video id="mvVideo"[^>]*playsinline/);
for (const view of ['search', 'library', 'downloads']) {
  assert.match(html, new RegExp(`class="home-shortcut"[^>]*switchView\\('${view}'\\)`));
}
assert.match(css, /prefers-reduced-motion:\s*reduce/);
assert.match(html, /class="play-icon-btn play-download-btn"/);
assert.match(css, /#playQualitySelect::picker\(select\)/);
assert.match(css, /max-width:\s*420px/);
assert.match(motion,/width:var\(--marker-width/);
assert.doesNotMatch(motion,/scaleX\(var\(--marker-width/);
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
assert.match(mv,/prefers-reduced-motion/);
assert.doesNotMatch(html, /settingsSubTabs/);
assert.doesNotMatch(css, /#settingsSubTabs/);
assert.doesNotMatch(app, /settingsSubTabs|renderSettingsSubnav/);
assert.match(css,/#view-settings \.settings-chapter\s*\{/);
assert.match(app,/function buildSettingsChapters\(/);
for (const pattern of [
  /addBlock\('download-audio', '音频'/,
  /addBlock\('download-metadata', '元数据'/,
  /addBlock\('download-lyrics', '歌词'/,
  /addBlock\('download-naming', '命名与编号'/,
  /addBlock\('download-records', '下载记录'/,
  /addBlock\('download-locations', '保存位置'/,
  /addBlock\('download-preset', '', preset\)/,
  /\{ key: 'download', label: '下载'/,
  /reuse\(convert, 'convert', '转码'/,
  /reuse\(repair, 'repair', '补全'/,
  /reuse\(appearance, 'appearance', '界面与显示'/,
  /\{ key: 'about', label: '关于'/,
]) assert.match(app, pattern);
assert.doesNotMatch(app, /reuse\(audio, 'audio'/);
console.log('workspace layout and core controls: ok');
