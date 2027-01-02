const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
// Disable the WebView2 default context menu everywhere in the app and route
// right-clicks on covers / favorite buttons to MusicHub's own actions.
window.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  handleAppContextMenu(e);
}, { capture: true });

const state = {
  account: null,
  version: '',
  likedSets: { ne: new Set(), qq: new Set() },
  likedReady: { ne: false, qq: false },
  libraryLoading: { ne: null, qq: null },
  favBusy: false,
  language: 'zh',
  view: 'home',
  daily: [],
  liked: [],
  playlists: [],
  tasks: [],
  songs: new Map(),
  qqSongs: new Map(),
  qq: null,
  qqLoaded: false,
  settings: null,
  defaultDirs: null,
  homePlatform: 'ne',
  searchPlatform: 'ne',
  searchType: 'song',
  searchResultsData: null,
  searchDetail: null,
  libraryPlatform: 'ne',
  libraryCat: 'liked',
  libraryCatByPlatform: { ne: 'liked', qq: 'liked' },
  libraryPlaylist: null,
  lists: {},
  cache: { ne: { home: null, library: null }, qq: { home: null, library: null } },
  currentLibrary: null,
  currentPlaylistSongs: [],
  player: {
    queue: [], index: -1, current: null,
    mode: 'list', history: [],
    lyricLines: [], wordTimed: false, activeLyric: -1, actualQuality: '',
    lyricReqId: 0, coverReqId: 0, playReqId: 0, queueOpen: false,
    lyricEls: [], lyricWordEls: [], lyricZoom: 1, lyricSizeOpen: false,
    resumeTime: 0, resumeKey: '', resumeDuration: 0, loadedKey: '',
  },
  coverFlow: { open: false, index: 0, queue: [], size: 0, lyricVisible: false, lyricLine: -2, lyricLinesRef: null, lyricWords: [], lyricFitWidth: 0 },
  coverDataCache: new Map(),
  coverColorCache: new Map(),
  loginTab: 'netease',
  loginTimer: null,
  downloadQueue: [],
  downloadQueuePaused: false,
  taskbarOrder: { download: 0, convert: 0, repair: 0 },
  prevTaskCounts: { download: 0 },
  suppressFlash: { download: false },
  taskbarSent: '',
  taskbarLast: null,
  lastFlashAt: 0,
  taskTab: 'download',
  fullscreen: false,
  viewScroll: {},
  convert: {
    files: [], mode: 'convert', history: [], nextId: 1,
    running: false, paused: false, stopRequested: false, action: '', runSeq: 0,
    activeWorkers: 0, batchTotal: 0, batchSettled: 0, runDone: 0, runFailed: 0, runSkipped: 0,
    batchSettings: null, batchOptions: null, holdActive: false, statusText: '',
  },
  playQuality: { ne: '', qq: '' },
  openTaskActions: '',
  taskHoldRender: false,
  taskRenderPending: false,
  tasksLoaded: false,
  confirmGroup: null,
};

let taskSeq = 0;
let lastPointerType = 'mouse';

const spectrumState = {
  ctx: null, sourceNode: null, splitter: null, silentGain: null,
  analyserL: null, analyserR: null, freqL: null, freqR: null,
  bands: 43, curL: null, curR: null, targetL: null, targetR: null,
  fastLevels: null, slowLevels: null, motion: 0,
  canvas: null, ctx2d: null, w: 0, h: 0,
  decayRaf: 0, decayActive: false, lastFrameAt: 0,
};

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, type = '') {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast ' + type;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 3200);
}

let confirmResolver = null;
function askConfirm(message, title = '') {
  return new Promise((resolve) => {
    confirmResolver = resolve;
    $('confirmTitle').textContent = title || tr('请确认');
    $('confirmMessage').textContent = message;
    $('confirmModal').classList.remove('hidden');
  });
}
function closeConfirm(ok) {
  $('confirmModal').classList.add('hidden');
  const r = confirmResolver;
  confirmResolver = null;
  if (r) r(!!ok);
}

function closeErrorSummary() {
  const m = $('errorSummaryModal');
  if (m) m.classList.add('hidden');
}
function showDownloadErrorSummary(title, summary, failures) {
  if (!failures || !failures.length) return;
  $('errorSummaryTitle').textContent = title || tr('下载失败汇总');
  $('errorSummaryText').textContent = summary || '';
  $('errorSummaryList').innerHTML = failures.map(f => {
    const who = `${f.name || tr('未知歌曲')}${f.artist ? ' — ' + f.artist : ''}`;
    return `<div class="error-summary-item"><div class="error-summary-name">${esc(who)}</div><div class="error-summary-msg">${esc(f.error || tr('下载失败'))}</div></div>`;
  }).join('');
  $('errorSummaryModal').classList.remove('hidden');
}

function openCloseWarning(active) {
  const d = state.tasks.filter(t => t.status === 'running' || t.status === 'queued' || t.status === 'confirm').length;
  const tools = state.convert && state.convert.running ? Math.max(1, (state.convert.files || []).filter(f => f.status === 'working' || f.status === 'ready').length) : 0;
  const n = Math.max(Number(active) || 0, d + tools) || 1;
  $('closeWarnText').textContent = tr('仍有 {n} 个任务正在进行，关闭软件将中断任务。确定要关闭吗？', { n });
  const btn = $('closeWarnConfirm');
  if (btn) btn.disabled = false;
  $('closeWarnModal').classList.remove('hidden');
}
function cancelCloseWarning() {
  const m = $('closeWarnModal');
  if (m) m.classList.add('hidden');
  const btn = $('closeWarnConfirm');
  if (btn) btn.disabled = false;
}
async function confirmCloseApp() {
  const btn = $('closeWarnConfirm');
  if (btn) btn.disabled = true;
  try {
    await invoke('force_close_app');
  } catch (e) {
    if (btn) btn.disabled = false;
    toast(String(e), 'err');
  }
}
function updateFullscreenIcons(fs) {
  state.fullscreen = !!fs;
  const label = state.fullscreen ? tr('退出全屏') : tr('全屏');
  for (const [btnId, iconId] of [['playFullscreenBtn', 'playFullscreenIcon'], ['coverFlowFullscreenBtn', 'coverFlowFullscreenIcon']]) {
    const btn = $(btnId), icon = $(iconId);
    if (btn) { btn.title = label; btn.setAttribute('aria-label', label); }
    if (icon) { icon.dataset.icon = state.fullscreen ? 'minimize' : 'maximize'; setMorphIcon(icon, state.fullscreen ? 'minimize' : 'maximize'); }
  }
}
async function toggleFullscreen() {
  try {
    const fs = await invoke('toggle_fullscreen');
    updateFullscreenIcons(typeof fs === 'boolean' ? fs : !state.fullscreen);
  } catch (e) {
    toast(tr('全屏切换失败：{err}', { err: e }), 'err');
  }
}
async function toggleFullscreenFromPlay() { return toggleFullscreen(); }

function fmtDuration(sec) {
  // Zero is a valid time (0:00) and must never render as an empty string:
  // player-bar current time used to vanish whenever playback sat at 0s.
  const n = Number(sec);
  if (!Number.isFinite(n) || n < 0) return '';
  const total = Math.floor(n);
  const m = Math.floor(total / 60), s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
function fmtDate(ms) {
  if (!ms) return tr('未知');
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return tr('未知');
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtBytes(n) {
  if (!n) return '0 B';
  if (n > 1048576 * 1024) return (n / 1073741824).toFixed(2) + ' GiB';
  if (n > 1048576) return (n / 1048576).toFixed(1) + ' MiB';
  if (n > 1024) return (n / 1024).toFixed(1) + ' KiB';
  return n + ' B';
}
// Compact byte label used by download cards ("9.1MB/13.0MB").
function fmtBytesCompact(n) {
  n = Number(n) || 0;
  if (n <= 0) return '0MB';
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + 'GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + 'MB';
  if (n >= 1024) return Math.round(n / 1024) + 'KB';
  return Math.round(n) + 'B';
}
function fmtSpeed(bps) {
  const v = Number(bps) || 0;
  if (v <= 0) return '';
  return `${fmtBytesCompact(v)}/s`;
}
function fmtEta(sec) {
  const s = Math.ceil(Number(sec) || 0);
  if (s <= 0) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
function fmtDateTime(ms) {
  if (!ms) return '';
  const d = new Date(Number(ms));
  if (isNaN(d.getTime())) return '';
  const p = (v) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function isTouchUi() {
  try { return !!(window.matchMedia && window.matchMedia('(hover: none)').matches); } catch (_) { return false; }
}

// ==================== App version ====================
// Version source of truth: Cargo.toml / Cargo package version, displayed as v x.x.xx.
function formatAppVersion(v) {
  const raw = String(v ?? '').trim();
  const m = raw.match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!m) return raw ? `v${raw}` : '';
  return `v${m[1]}.${m[2]}.${m[3].padStart(2, '0')}`;
}
async function tauriCurrentWindow() {
  try { return (window.__TAURI__ && window.__TAURI__.window && window.__TAURI__.window.getCurrentWindow) ? window.__TAURI__.window.getCurrentWindow() : null; }
  catch (_) { return null; }
}
async function windowMinimize() { const w = await tauriCurrentWindow(); if (w) { try { await w.minimize(); } catch (_) {} } }
async function windowToggleMaximize() { const w = await tauriCurrentWindow(); if (w) { try { await w.toggleMaximize(); } catch (_) {} } }
async function windowClose() { const w = await tauriCurrentWindow(); if (w) { try { await w.close(); } catch (_) {} } }
async function syncMaximizeButton() {
  const w = await tauriCurrentWindow();
  if (!w) return;
  try {
    const max = await w.isMaximized();
    setMorphIcon($('tbMaxIcon'), max ? 'copy' : 'square', true);
    const btn = $('tbMax');
    if (btn) { const label = tr(max ? '还原' : '最大化'); btn.title = label; btn.setAttribute('aria-label', label); }
  } catch (_) {}
}
async function loadAppVersion() {
  let v = '';
  try { v = await invoke('app_version'); } catch (_) {
    try { if (window.__TAURI__ && window.__TAURI__.app && window.__TAURI__.app.getVersion) v = await window.__TAURI__.app.getVersion(); } catch (_) {}
  }
  const display = formatAppVersion(v || '1.1.19');
  state.version = display;
  const verEl = $('appVersion');
  if (verEl) verEl.textContent = `${display} · ${tr('重要信息使用 Windows DPAPI 加密存储')}`;
  const about = $('aboutVersion');
  if (about) about.textContent = display;
}

async function refreshSystemAccent() {
  try {
    const value = await invoke('system_accent_color');
    if (!/^#[0-9a-f]{6}$/i.test(value || '')) return;
    const rgb = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));
    const luminance = c => {
      const v = c.map(x => x / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
      return .2126 * v[0] + .7152 * v[1] + .0722 * v[2];
    };
    const l = luminance(rgb);
    const ink = (l + .05) / .05 >= 4.5 ? '#000000' : '#ffffff';
    const light = document.documentElement.dataset.theme === 'light';
    const bg = light ? [233, 233, 233] : [48, 48, 48];
    const contrast = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    let text = rgb.slice();
    const toward = light ? 0 : 255;
    while (contrast(luminance(text), luminance(bg)) < 4.5 && text.some(x => x !== toward)) {
      text = text.map(x => light ? Math.max(0, x - 5) : Math.min(255, x + 5));
    }
    const css = document.documentElement.style;
    css.setProperty('--studio-highlight', value);
    css.setProperty('--studio-ink', ink);
    css.setProperty('--studio-accent-text', `rgb(${text.join(',')})`);
  } catch (_) {}
}
window.addEventListener('focus', refreshSystemAccent);

// ==================== Language / localization ====================
const SETTINGS_NOTE_KEY = '两个平台默认分别保存到系统「音乐」文件夹下的「Netease」「QQMusic」，MV 默认保存到「MV」，安装程序与应用启动时会自动创建；点击下载位置文本框可直接选择文件夹，右侧「打开」可查看目录。所有设置修改后会自动保存。下载整理采用兼容模式：标签按标准写入（MP3 使用 ID3v2.3，FLAC / Ogg Vorbis 使用 Vorbis Comments，M4A 使用 iTunes ilst），默认开启高质量封面并以最高像素获取后写入标准 JPEG（关闭时写作正方形 JPEG 500×500 或以下），文本剔除非法字符；音频数据不会降级，仅在不兼容时通过 FFmpeg 转为同质量的兼容格式，并通过完整解码与标签校验后才会输出文件。';
function applyStaticI18n(root = document) {
  root.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = tr(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = tr(el.dataset.i18nHtml); });
  root.querySelectorAll('[data-i18n-quality]').forEach(el => { el.textContent = trQuality(el.dataset.i18nQuality); });
  root.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = tr(el.dataset.i18nTitle); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = tr(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-alt]').forEach(el => { el.alt = tr(el.dataset.i18nAlt); });
  root.querySelectorAll('[data-i18n-aria-label]').forEach(el => { el.setAttribute('aria-label', tr(el.dataset.i18nAriaLabel)); });
  const note = $('settingsNote');
  if (note) note.innerHTML = tr(SETTINGS_NOTE_KEY);
  // The Cover Flow lyric mode options use the same Chinese words as other UI
  // strings ("关闭" = Close), so translate them contextually here.
  const L = state.language;
  const optAuto = L === 'en' ? 'Auto' : L === 'zh-Hant' ? '自動' : '自动';
  const optOn = L === 'en' ? 'On' : L === 'zh-Hant' ? '開啟' : '开启';
  const optOff = L === 'en' ? 'Off' : L === 'zh-Hant' ? '關閉' : '关闭';
  const optLabels = [
    ['#setCoverflowLyrics', { auto: optAuto, on: optOn, off: optOff }],
  ];
  for (const [sel, labels] of optLabels) {
    document.querySelectorAll(sel + ' option').forEach(opt => {
      if (labels[opt.value]) opt.textContent = labels[opt.value];
    });
  }
}
function viewMetaFor(view) {
  switch (view) {
    case 'search': return [tr('搜索下载'), tr('搜索歌曲或粘贴歌曲链接，按设置中的音质下载')];
    case 'library': return [tr('我的音乐'), tr('我喜欢的音乐与我的歌单')];
    case 'downloads': return [tr('任务'), tr('下载、转码与补全任务')];
    case 'account': return [tr('账号'), tr('网易云音乐与 QQ 音乐账号信息')];
    case 'settings': return [tr('设置'), tr('配置下载音质、标准输出、全局歌词与保存目录')];
    default: return [tr('发现'), tr('网易云音乐与 QQ 音乐推荐内容')];
  }
}
function refreshSearchTexts() {
  const status = $('searchStatus');
  const out = $('searchResults');
  if (!out) return;
  const detail = state.searchDetail;
  if (detail) { renderSearchDetail(); return; }
  const data = state.searchResultsData;
  if (!data || !data.items || !data.items.length) {
    if (status) status.textContent = '';
    out.classList.remove('hidden');
    out.className = 'song-list empty-state';
    out.textContent = data && data.error ? data.error : tr('输入关键词或粘贴歌曲链接开始搜索');
    return;
  }
  if (data.kind === 'song') {
    out.classList.remove('hidden');
    renderSongs(out, data.items, tr('没有找到相关歌曲'));
    if (status) status.textContent = tr('找到 {n} 首歌曲', { n: data.items.length });
  } else {
    out.classList.remove('hidden');
    renderSearchCards(out, data.kind, data.items);
    if (status) status.textContent = data.kind === 'album' ? tr('找到 {n} 张专辑', { n: data.items.length }) : tr('找到 {n} 位艺术家', { n: data.items.length });
  }
}
function normalizeLangPref(v) {
  return ['auto', 'zh', 'zh-Hant', 'en'].includes(v) ? v : 'auto';
}
async function resolveEffectiveLanguage(pref) {
  const p = normalizeLangPref(pref);
  if (p === 'zh' || p === 'zh-Hant' || p === 'en') return p;
  if (!state.systemLanguage) {
    try { state.systemLanguage = await invoke('system_language'); } catch (_) { state.systemLanguage = 'zh'; }
    if (!['zh', 'zh-Hant', 'en'].includes(state.systemLanguage)) state.systemLanguage = 'en';
  }
  return state.systemLanguage;
}
function documentLangCode(lang) {
  return lang === 'en' ? 'en' : lang === 'zh-Hant' ? 'zh-TW' : 'zh-CN';
}
function applyLanguage(lang, opts = {}) {
  state.language = (lang === 'en' || lang === 'zh-Hant') ? lang : 'zh';
  I18N.setLang(state.language);
  document.documentElement.lang = documentLangCode(state.language);
  closeInfoTip();
  applyStaticI18n();
  // Topbar title/subtitle
  const [title, sub] = viewMetaFor(state.view);
  $('viewTitle').textContent = title;
  $('viewSub').textContent = sub;
  // Settings language selector + platform labels
  const langSel = $('setLanguage');
  if (langSel) langSel.value = normalizeLangPref(state.settings && state.settings.language);
  // Sidebar, hero and top account button
  renderAccountArea();
  // Version footer / about
  if (state.version) {
    const verEl = $('appVersion');
    if (verEl) verEl.textContent = `${state.version} · ${tr('重要信息使用 Windows DPAPI 加密存储')}`;
    const about = $('aboutVersion');
    if (about) about.textContent = state.version;
  }
  // Player & play view dynamic texts
  const pq = $('playerQuality');
  const prevQ = pq && pq.options.length ? pq.value : undefined;
  const prevSrc = (pq && pq.dataset.source) || 'ne';
  fillPlayerQuality(prevSrc, prevQ);
  updatePlayOrderUI(false);
  syncLyricToolsUI();
  updateFavoriteUI(false);
  updateNowPlayingSource(state.player.current);
  syncPlayerStaticTexts();
  setActualQuality(state.player.actualQuality);
  if (state.player.current) syncPlayView(true);
  if (state.coverFlow && state.coverFlow.open) updateCoverFlowMeta();
  // Re-render the current view's dynamic content
  if (state.view === 'home') loadHomeContent(false);
  else if (state.view === 'search') refreshSearchTexts();
  else if (state.view === 'library') { loadLibrary(false); reRenderOpenPlaylistTracks(); }
  else if (state.view === 'downloads') { renderTasks(); if (state.taskTab === 'convert' || state.taskTab === 'repair') renderConvertPage(); }
  else if (state.view === 'account') renderAccountView();
  else if (state.view === 'settings') renderSettings();
  if (!$('playQueuePanel').classList.contains('hidden')) renderPlayQueue();
  renderDownloadNav();
  if (state.coverFlow && state.coverFlow.open) updateCoverFlowMeta();
}
function syncPlayerStaticTexts() {
  const s = state.player.current;
  if (!s) {
    $('playerTitle').textContent = tr('未在播放');
    $('playerArtist').textContent = tr('点击任意歌曲开始播放');
    $('playTitle').textContent = tr('未在播放');
    $('playArtist').textContent = tr('点击任意歌曲开始播放');
    $('playAlbum').textContent = '';
    const box = $('playLyrics');
    if (box && box.querySelector('.play-lyrics-empty')) box.innerHTML = `<div class="play-lyrics-empty">${tr('暂无歌词')}</div>`;
  }
}
function reRenderOpenPlaylistTracks() {
  if (!state.libraryPlaylist) return;
  const platform = libraryPlatform();
  const cached = state.cache[platform].library;
  if (cached) renderLibraryData(cached);
  renderLibraryLayout();
  if (state.libraryPlaylist.loading || state.libraryPlaylist.error) return;
  const songs = state.libraryPlaylist.songs || state.currentPlaylistSongs || [];
  renderSongs($('playlistTracks'), songs, tr('歌单为空'));
}
async function onLanguageChange() {
  const pref = normalizeLangPref($('setLanguage') ? $('setLanguage').value : 'auto');
  state.settings = state.settings || {};
  state.settings.language = pref;
  const eff = await resolveEffectiveLanguage(pref);
  applyLanguage(eff);
  await autoSaveSettings(true);
}

// ==================== Info tooltip (fixed global layer) ====================
let activeInfoTip = null;
let activeInfoTipPinned = false;
function infoTipText(tip) {
  if (!tip) return '';
  const src = tip.querySelector('.info-tip-pop');
  return (src ? src.textContent : (tip.dataset.tip || '')).trim();
}
function positionInfoTip(tip) {
  const pop = $('infoTipPop');
  if (!pop || !tip) return;
  const margin = 8;
  const r = tip.getBoundingClientRect();
  const pw = pop.offsetWidth || 260;
  const ph = pop.offsetHeight || 48;
  const vw = window.innerWidth || document.documentElement.clientWidth || 1024;
  const vh = window.innerHeight || document.documentElement.clientHeight || 768;
  let left = r.left + r.width / 2 - pw / 2;
  left = Math.max(margin, Math.min(left, vw - pw - margin));
  let top = r.bottom + 8;
  if (top + ph > vh - margin) top = r.top - ph - 8;
  top = Math.max(margin, Math.min(top, vh - ph - margin));
  pop.style.left = Math.round(left) + 'px';
  pop.style.top = Math.round(top) + 'px';
}
function closeInfoTip() {
  const pop = $('infoTipPop');
  if (pop) { pop.classList.remove('show'); pop.textContent = ''; pop.style.left = ''; pop.style.top = ''; }
  if (activeInfoTip) activeInfoTip.setAttribute('aria-expanded', 'false');
  activeInfoTip = null;
  activeInfoTipPinned = false;
}
function openInfoTip(tip, pinned) {
  if (!tip) return;
  const pop = $('infoTipPop');
  if (!pop) return;
  const text = infoTipText(tip);
  if (!text) return;
  if (activeInfoTip && activeInfoTip !== tip) activeInfoTip.setAttribute('aria-expanded', 'false');
  activeInfoTip = tip;
  activeInfoTipPinned = !!pinned;
  tip.setAttribute('aria-expanded', 'true');
  pop.textContent = text;
  pop.classList.add('show');
  positionInfoTip(tip);
}
function initInfoTips(root = document) {
  root.querySelectorAll('.info-tip').forEach(tip => {
    if (tip.dataset.tipBound) return;
    tip.dataset.tipBound = '1';
    tip.setAttribute('role', 'button');
    tip.setAttribute('aria-expanded', 'false');
    const canHover = () => { try { return window.matchMedia('(hover: hover) and (pointer: fine)').matches; } catch (_) { return true; } };
    tip.addEventListener('mouseenter', () => {
      if (!canHover()) return;
      if (activeInfoTip && activeInfoTip !== tip && activeInfoTipPinned) return;
      openInfoTip(tip, false);
    });
    tip.addEventListener('mouseleave', () => {
      if (canHover() && activeInfoTip === tip && !activeInfoTipPinned) closeInfoTip();
    });
    tip.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeInfoTip === tip && activeInfoTipPinned) closeInfoTip();
      else openInfoTip(tip, true);
    });
    tip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        if (activeInfoTip === tip && activeInfoTipPinned) closeInfoTip();
        else openInfoTip(tip, true);
      }
    });
  });
}
let infoTooltipGlobalBound = false;
function initInfoTooltipSystem() {
  initInfoTips(document);
  if (infoTooltipGlobalBound) return;
  infoTooltipGlobalBound = true;
  // Any interaction outside the active (i) icon dismisses the tooltip:
  // clicks/taps, scrolling, wheel, touch swipe/drag, window resize, Esc.
  document.addEventListener('pointerdown', (e) => {
    if (!activeInfoTip) return;
    if (e.target && e.target.closest && e.target.closest('.info-tip')) return;
    closeInfoTip();
  }, { capture: true, passive: true });
  document.addEventListener('wheel', () => { if (activeInfoTip) closeInfoTip(); }, { capture: true, passive: true });
  document.addEventListener('touchstart', (e) => {
    if (!activeInfoTip) return;
    if (e.target && e.target.closest && e.target.closest('.info-tip')) return;
    closeInfoTip();
  }, { capture: true, passive: true });
  document.addEventListener('touchmove', () => { if (activeInfoTip) closeInfoTip(); }, { capture: true, passive: true });
  document.addEventListener('scroll', () => { if (activeInfoTip) closeInfoTip(); }, { capture: true, passive: true });
  window.addEventListener('resize', () => { if (activeInfoTip) closeInfoTip(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && activeInfoTip) closeInfoTip(); }, true);
}

// ==================== Morphicons ====================
function setMorphIcon(el, name, animate = true) {
  if (!el) return;
  const icon = (window.MORPH_ICONS || {})[name];
  if (!icon) return;
  if (!el.dataset.state) {
    el.icon = icon;
    el.dataset.state = name;
  } else if (el.dataset.state !== name) {
    el.dataset.state = name;
    if (!animate) {
      if (typeof el.set === 'function') el.set(icon);
      else el.icon = icon;
    } else if (typeof el.morphTo === 'function') el.morphTo(icon, 'snappy');
    else el.icon = icon;
  }
}
function initMorphIcons(root = document) {
  root.querySelectorAll('morph-icon[data-icon]').forEach(el => {
    if (!el.hasAttribute('size')) el.setAttribute('size', el.dataset.size || '18');
    if (!el.hasAttribute('stroke-width')) el.setAttribute('stroke-width', el.dataset.stroke || '1.9');
    if (!el.hasAttribute('reduced-motion')) el.setAttribute('reduced-motion', 'user');
    setMorphIcon(el, el.dataset.icon);
  });
}
function updatePlayIcons() {
  const a = audioEl();
  const name = (!a.src || a.paused) ? 'play' : 'pause';
  setMorphIcon($('playPauseMini'), name);
  setMorphIcon($('playPauseBig'), name);
  const flow = $('coverFlow');
  if (flow) flow.classList.toggle('cf-paused', !a.src || a.paused);
}

// ==================== Play order (shuffle / in-order / list-loop / single-loop) ====================
const PLAY_ORDERS = [
  { id: 'random', label: '随机', icon: 'shuffle' },
  { id: 'order', label: '顺序', icon: 'list-ordered' },
  { id: 'list', label: '列表循环', icon: 'repeat' },
  { id: 'single', label: '单曲循环', icon: 'repeat-1' },
];
const PLAY_ORDER_STORAGE_KEY = 'musichub.playOrder';
function playOrderInfo(id = state.player.mode) {
  return PLAY_ORDERS.find(o => o.id === id) || PLAY_ORDERS[2];
}
function loadPlayOrder() {
  try {
    const saved = localStorage.getItem(PLAY_ORDER_STORAGE_KEY);
    if (PLAY_ORDERS.some(o => o.id === saved)) return saved;
  } catch (_) {}
  return 'list';
}
function savePlayOrder() {
  try { localStorage.setItem(PLAY_ORDER_STORAGE_KEY, state.player.mode); } catch (_) {}
}
function updatePlayOrderUI(animate = false) {
  const info = playOrderInfo();
  const label = tr(info.label);
  const btn = $('playModeBtn');
  if (btn) {
    btn.title = tr('播放顺序：{mode}（点击切换）', { mode: label });
    btn.setAttribute('aria-label', tr('播放顺序：{mode}', { mode: label }));
    btn.dataset.mode = info.id;
  }
  const text = $('playModeText');
  if (text) text.textContent = label;
  const mini = $('miniPlayOrderBtn');
  if (mini) {
    mini.title = tr('播放顺序：{mode}（点击切换）', { mode: label });
    mini.setAttribute('aria-label', tr('播放顺序：{mode}', { mode: label }));
    mini.dataset.mode = info.id;
    setMorphIcon($('miniPlayOrderIcon'), info.icon, animate);
  }
  // Same-position icon swap uses morphicons spring "snappy" at 1x speed.
  setMorphIcon($('playModeIcon'), info.icon, animate);
  const a = audioEl();
  if (a) a.loop = state.player.mode === 'single';
}
function cyclePlayOrder() {
  const idx = PLAY_ORDERS.findIndex(o => o.id === state.player.mode);
  const next = PLAY_ORDERS[(idx + 1 + PLAY_ORDERS.length) % PLAY_ORDERS.length];
  state.player.mode = next.id;
  state.player.history = [];
  savePlayOrder();
  updatePlayOrderUI(true);
  toast(tr('播放顺序：{mode}', { mode: tr(next.label) }));
}
// ==================== Cover loading / retry (visible area only) ====================
// Backoff delays (ms) for automatic image retries. List covers are loaded and
// retried only while their row is inside the current visible list viewport;
// off-screen rows keep their URL in data-cover-src and are never preloaded.
const COVER_RETRY_DELAYS = [700, 1500, 3000, 5000, 8000, 12000];
// Keep enough proxied cover data URLs for the Cover Flow window plus the
// current play/meta covers, without retaining dozens of large base64 strings.
const COVER_DATA_CACHE_MAX = 16;
const listCoverObservers = new WeakMap();
const listCoverState = new WeakMap();
// Natural aspect ratios remembered from loaded covers. NetEase's resize
// parameter crops to the requested box, so resize URLs must match the ratio.
const coverAspectCache = new Map();
function rememberCoverAspect(url, img) {
  if (!url || !img || !img.naturalWidth || !img.naturalHeight) return;
  cacheSet(coverAspectCache, String(url), img.naturalWidth / img.naturalHeight, 500);
}
function coverAspectFor(url) {
  const ar = url ? coverAspectCache.get(String(url)) : 0;
  return ar > 0 ? ar : 0;
}

async function fetchCoverData(url) {
  if (!url) return '';
  const cached = state.coverDataCache.get(url);
  if (cached) return cached;
  try {
    const dataUrl = await invoke('fetch_cover', { url });
    if (dataUrl) { cacheSet(state.coverDataCache, url, dataUrl, COVER_DATA_CACHE_MAX); return dataUrl; }
  } catch (_) {}
  return '';
}

const MINI_COVER_RETRY_LIMIT = COVER_RETRY_DELAYS.length;
let miniCoverToken = 0;
let miniCoverTimer = null;

function setMiniCover(pic) {
  const wrap = $('playerCoverWrap'), img = $('playerCover');
  if (!wrap || !img) return;
  const token = ++miniCoverToken;
  if (miniCoverTimer) { clearTimeout(miniCoverTimer); miniCoverTimer = null; }
  img.onload = null; img.onerror = null;
  wrap.classList.remove('has-cover');
  img.removeAttribute('src');
  if (!pic) return;
  const isCurrent = () => token === miniCoverToken;
  let failures = 0;
  const fail = () => {
    if (!isCurrent()) return;
    img.onload = null; img.onerror = null;
    wrap.classList.remove('has-cover');
    img.removeAttribute('src');
    if (failures >= MINI_COVER_RETRY_LIMIT) return;
    const delay = COVER_RETRY_DELAYS[failures];
    failures++;
    if (miniCoverTimer) clearTimeout(miniCoverTimer);
    miniCoverTimer = setTimeout(() => {
      miniCoverTimer = null;
      if (isCurrent()) retryLoad();
    }, delay);
  };
  const applySrc = (src, isProxy) => {
    if (!isCurrent()) return;
    img.onload = () => {
      if (!isCurrent()) return;
      img.onload = null; img.onerror = null;
      wrap.classList.add('has-cover');
      rememberCoverAspect(pic, img);
    };
    img.onerror = () => {
      if (!isCurrent()) return;
      if (isProxy) { try { state.coverDataCache.delete(pic); } catch (_) {} }
      fail();
    };
    img.src = src;
    if (img.complete && img.naturalWidth > 0 && img.onload) img.onload();
  };
  const retryLoad = async () => {
    if (!isCurrent()) return;
    const dataUrl = await fetchCoverData(pic);
    if (!isCurrent()) return;
    if (!dataUrl) { fail(); return; }
    applySrc(dataUrl, true);
  };
  // First attempt uses the direct URL for instant display; retries go through
  // the Rust fetch proxy (with its own transport retries) and backoff.
  applySrc(pic, false);
}

// ==================== Last played session persistence ====================
const PLAYBACK_SESSION_KEY = 'musichub.playbackSession.v1';
let lastPlaybackSessionSave = 0;

function songForSession(s) {
  if (!s || typeof s !== 'object') return null;
  const out = {};
  for (const k of Object.keys(s)) {
    const v = s[k];
    if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  if (Array.isArray(s.artists)) out.artists = s.artists.map(({name,mid,id}) => ({name,mid,id}));
  const ok = out.source === 'qq' ? !!out.mid : out.id != null;
  return ok ? out : null;
}

function currentPlaybackTime(a) {
  const p = state.player, s = p.current;
  if (!s) return 0;
  if (a && a.src && p.loadedKey === songPlaybackKey(s)) {
    const t = Number(a.currentTime);
    if (isFinite(t) && t > 0) return t;
  }
  return p.resumeKey === songPlaybackKey(s) ? (Number(p.resumeTime) || 0) : 0;
}

function audioLoadedForCurrent() {
  const a = audioEl();
  const s = state.player.current;
  return !!(a && a.src && s && state.player.loadedKey === songPlaybackKey(s));
}

function playbackClockTime() {
  const a = audioEl();
  if (audioLoadedForCurrent()) return Math.max(0, Number(a.currentTime) || 0);
  const s = state.player.current;
  if (s && state.player.resumeKey === songPlaybackKey(s)) return Math.max(0, Number(state.player.resumeTime) || 0);
  return 0;
}

function savePlaybackSession(force = false) {
  const now = Date.now();
  if (!force && now - lastPlaybackSessionSave < 1500) return;
  lastPlaybackSessionSave = now;
  try {
    const p = state.player, s = p.current;
    if (!s || !Array.isArray(p.queue) || !p.queue.length) return;
    const a = audioEl();
    const queue = p.queue.map(songForSession).filter(Boolean);
    if (!queue.length) return;
    let idx = Number(p.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= queue.length) {
      idx = queue.findIndex(x => songPlaybackKey(x) === songPlaybackKey(s));
      const curForFallback = songForSession(s);
      if (idx < 0 && curForFallback) { queue.push(curForFallback); idx = queue.length - 1; }
    }
    const cur = queue[idx] || songForSession(s);
    if (!cur) return;
    const total = a && isFinite(a.duration) && a.duration > 0
      ? a.duration
      : (Number(cur.duration) || Number(p.resumeDuration) || 0);
    let time = currentPlaybackTime(a);
    if (total > 0) time = Math.min(time, Math.max(0, total - 0.1));
    const data = {
      v: 1, queue, index: idx,
      time: Number.isFinite(time) ? Number(time.toFixed(2)) : 0,
      duration: total || 0,
      history: (p.history || []).filter(i => Number.isInteger(i) && i >= 0 && i < queue.length).slice(-200),
      mode: p.mode || 'list',
      savedAt: now,
    };
    let json = JSON.stringify(data);
    if (json.length > 1600000) {
      // Very large queues: keep the current track so the last played song still restores.
      data.queue = [cur]; data.index = 0; data.history = [];
      json = JSON.stringify(data);
    }
    localStorage.setItem(PLAYBACK_SESSION_KEY, json);
  } catch (_) {}
}

function loadPlaybackSession() {
  try {
    const raw = localStorage.getItem(PLAYBACK_SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== 1 || !Array.isArray(data.queue)) return null;
    const queue = data.queue.map(songForSession).filter(Boolean);
    if (!queue.length) return null;
    let idx = Number(data.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= queue.length) idx = 0;
    const time = Math.max(0, Number(data.time) || 0);
    const duration = Math.max(0, Number(data.duration) || 0);
    const history = Array.isArray(data.history)
      ? data.history.filter(i => Number.isInteger(i) && i >= 0 && i < queue.length)
      : [];
    return { queue, index: idx, time, duration, history };
  } catch (_) { return null; }
}

function restorePlaybackSession() {
  const data = loadPlaybackSession();
  if (!data) return false;
  const s = data.queue[data.index];
  const p = state.player;
  p.queue = data.queue;
  p.index = data.index;
  p.history = data.history;
  p.current = s;
  const total = Number(s.duration) || data.duration || 0;
  const dur = total > 0 ? total : 0;
  const time = dur > 0 ? Math.min(data.time, Math.max(0, dur - 0.2)) : data.time;
  p.resumeTime = time;
  p.resumeDuration = dur;
  p.resumeKey = songPlaybackKey(s);
  // Reflect the restored track immediately in the mini player bar and player view.
  $('playerTitle').textContent = s.name || tr('未知歌曲');
  $('playerArtist').innerHTML = playerMetaHtml(s) || esc(s.artist || '');
  updateNowPlayingSource(s);
  updateFavoriteUI(false);
  updatePlayIcons();
  const source = songSource(s);
  const pq = $('playerQuality');
  if (pq && pq.dataset.source !== source) fillPlayerQuality(source);
  if (pq) setQualitySelects(pq.value);
  $('playTitle').dataset.songKey = '';
  setActualQuality(null);
  setMiniCover(s.pic || '');
  applyCoverTheme(s);
  loadPlayerLyrics(s);
  syncPlayView(true);
  updateProgressUI(audioEl());
  pushSmtc(true);
  renderPlayQueueIfOpen();
  return true;
}

function setupLazyCovers(container) {
  if (!container) return;
  const prev = listCoverObservers.get(container);
  if (prev) { prev.disconnect(); listCoverObservers.delete(container); }
  const imgs = Array.from(container.querySelectorAll('img[data-cover-src]'));
  if (!imgs.length) return;
  if (!('IntersectionObserver' in window)) {
    imgs.forEach(img => { img.src = img.dataset.coverSrc; });
    return;
  }
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const img = entry.target;
      let st = listCoverState.get(img);
      if (!st) {
        st = { visible: false, loading: false, loaded: false, attempt: 0, gen: 0, timer: null };
        listCoverState.set(img, st);
      }
      if (entry.isIntersecting) {
        const wasVisible = st.visible;
        st.visible = true;
        if (!st.loaded && !st.loading) {
          if (!wasVisible && st.attempt > COVER_RETRY_DELAYS.length) st.attempt = 0;
          beginCoverLoad(img, container);
        }
      } else {
        st.visible = false;
        st.gen = (st.gen || 0) + 1;
        st.loading = false;
        if (st.timer) { clearTimeout(st.timer); st.timer = null; }
      }
    }
  }, { root: null, rootMargin: '0px', threshold: 0.01 });
  listCoverObservers.set(container, io);
  imgs.forEach(img => {
    if (!listCoverState.has(img)) listCoverState.set(img, { visible: false, loading: false, loaded: false, attempt: 0, gen: 0, timer: null });
    io.observe(img);
  });
}

function beginCoverLoad(img, container) {
  const st = listCoverState.get(img);
  if (!st || !st.visible || st.loaded || st.loading) return;
  const url = img.dataset.coverSrc;
  if (!url) return;
  if (st.timer) { clearTimeout(st.timer); st.timer = null; }
  const gen = st.gen = (st.gen || 0) + 1;
  const attempt = st.attempt || 0; // retries already performed
  const alive = () => st.gen === gen && st.visible && img.isConnected && !st.loaded;
  const ok = () => {
    if (st.gen !== gen) return;
    img.onload = null; img.onerror = null;
    st.loading = false; st.loaded = true; st.attempt = 0;
    if (st.timer) { clearTimeout(st.timer); st.timer = null; }
    const io = listCoverObservers.get(container);
    if (io) io.unobserve(img);
    img.classList.add('cover-loaded');
    img.closest('.cover-slot')?.classList.add('has-cover');
    rememberCoverAspect(url, img);
  };
  const fail = () => {
    if (st.gen !== gen) return;
    img.onload = null; img.onerror = null;
    st.loading = false;
    img.removeAttribute('src');
    img.classList.remove('cover-loaded');
    img.closest('.cover-slot')?.classList.remove('has-cover');
    if (!st.visible || !img.isConnected) return;
    st.attempt = attempt + 1;
    if (st.attempt > COVER_RETRY_DELAYS.length) return;
    const delay = COVER_RETRY_DELAYS[attempt];
    st.timer = setTimeout(() => {
      st.timer = null;
      if (st.gen === gen && st.visible && img.isConnected && !st.loaded) beginCoverLoad(img, container);
    }, delay);
  };
  const apply = (src, isProxy) => {
    if (st.gen !== gen) return;
    img.onload = ok;
    img.onerror = () => {
      if (st.gen !== gen) return;
      // A cached proxy result that cannot be decoded must not poison later retries.
      if (isProxy) { try { state.coverDataCache.delete(url); } catch (_) {} }
      fail();
    };
    img.src = src;
    if (img.complete && img.naturalWidth > 0) ok();
  };
  st.loading = true;
  if (attempt === 0) {
    // Initial load: direct image request, only for the visible viewport area.
    apply(url, false);
    return;
  }
  // Retries: fetch through the Rust proxy (cached data URL), only while visible.
  const finishProxy = (dataUrl) => {
    if (!alive()) { if (st.gen === gen) st.loading = false; return; }
    if (!dataUrl) { fail(); return; }
    apply(dataUrl, true);
  };
  const cached = state.coverDataCache.get(url);
  if (cached) { finishProxy(cached); return; }
  invoke('fetch_cover', { url }).then(dataUrl => {
    if (!alive()) return '';
    if (dataUrl) cacheSet(state.coverDataCache, url, dataUrl, COVER_DATA_CACHE_MAX);
    return dataUrl || '';
  }).catch(() => '').then(finishProxy);
}

function cacheSong(s) { if (s && s.id) state.songs.set(s.id, s); }

function artistLinks(s) {
  const artists = s.artists?.length ? s.artists : [{name:s.artist}];
  return artists.map((a,i) => a.name ? `<button class="meta-link" data-track="artist" data-index="${i}" title="${esc(a.name)}">${esc(a.name)}</button>` : '').filter(Boolean).join(' / ');
}
function playerMetaHtml(s) {
  if (!s) return '';
  const artists = s.artists?.length ? s.artists : [{ name: s.artist }];
  const parts = [];
  const links = artists.map((a, i) => a && a.name
    ? `<button type="button" class="meta-link player-meta-link" data-track="artist" data-index="${i}" onclick="event.stopPropagation();visitTrack(state.player.current,'artist',${i})" title="${esc(a.name)}">${esc(a.name)}</button>`
    : '').filter(Boolean);
  if (links.length) parts.push(links.join(' / '));
  if (s.album) parts.push(`<button type="button" class="meta-link player-meta-link" data-track="album" onclick="event.stopPropagation();visitTrack(state.player.current,'album')" title="${esc(s.album)}">${esc(s.album)}</button>`);
  return parts.join('<span class="player-meta-sep"> · </span>');
}
function likeLabel(liked) { return liked ? tr('取消收藏') : tr('添加到收藏'); }
function songRow(s, idx, listId) {
  const isQq = s.source === 'qq';
  if (isQq) state.qqSongs.set(s.mid, s); else cacheSong(s);
  const pic = s.pic
    ? `<span class="cover-slot song-cover-slot"><img class="cover-art lazy-cover" alt="" data-cover-src="${esc(s.pic)}" decoding="async"></span>`
    : `<span class="cover-slot song-cover-slot"></span>`;
  const liked = isFavoriteSong(s);
  return `<div class="song-row track" data-row="${idx}" onclick="playFrom('${listId}',${idx},event)">
    <button class="track-index" data-track="play" title="${tr('播放')}"><span>${String(idx+1).padStart(2,'0')}</span></button>
    ${pic}
    <div class="song-main">
      <div class="track-name" title="${esc(s.name)}">${esc(s.name)}</div>
      <div class="track-sub">${s.max_quality ? `<span class="track-quality">${esc(trQuality(s.max_quality))}</span>` : ''}${s.vip ? '<span class="vip-badge">VIP</span>' : ''}${s.mv_id ? `<button type="button" class="vip-badge mv-badge" data-track="mv" title="${tr('观看 MV')}">MV</button>` : ''}<span class="track-artists">${artistLinks(s)}</span></div>
    </div>
    <button class="track-download" data-track="download" title="${tr('下载')}"><svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4q0 2 2 2h12q2 0 2-2v-4"/></svg></button>
    ${s.album ? `<button class="meta-link track-album" data-track="album" title="${esc(s.album)}">${esc(s.album)}</button>` : '<span class="track-album">—</span>'}
    <button class="track-like" data-track="like" title="${likeLabel(liked)}" aria-pressed="${liked}"><svg viewBox="0 0 24 24"><path d="M12 21 3.6 12.7C-2 6.8 6.2-1.3 12 5.4c5.8-6.7 14 1.4 8.4 7.3Z"/></svg></button>
    <span class="track-time">${s.duration ? fmtDuration(s.duration) : '—'}</span>
  </div>`;
}
// ==================== In-app MV player & downloader ====================
const mvViewer = { open:false, song:null, detail:null, token:0, wasPlaying:false, downloading:false, taskKey:'', folder:'', lastQuality:'' };
function setMvMessage(text, { spinner = false, official = false } = {}) {
  const box = $('mvMessage'); if (!box) return;
  box.classList.toggle('hidden', !text);
  $('mvMessageText').textContent = text || '';
  $('mvSpinner').classList.toggle('hidden', !spinner);
  $('mvOfficialBtn').classList.toggle('hidden', !official);
}
function stopMvVideo() {
  const video = $('mvVideo'); if (!video) return;
  video.onloadeddata = null; video.oncanplay = null; video.onerror = null;
  try { video.pause(); } catch (_) {}
  video.removeAttribute('src');
  try { video.load(); } catch (_) {}
}
async function openMvOfficial(song = mvViewer.song) {
  if (!song?.mv_id) return;
  const audio = audioEl(), wasPlaying = !audio.paused, previous = state.player.current;
  try {
    await invoke('open_mv', { source: songSource(song), id: String(song.mv_id) });
    if (wasPlaying && previous === state.player.current && audio === audioEl()) audio.pause();
  } catch (err) { toast(String(err), 'err'); }
}
function openMv(song) {
  if (!song?.mv_id || !$('mvView')) return;
  const audio = audioEl();
  mvViewer.wasPlaying = !audio.paused && !!audio.src;
  if (!audio.paused) audio.pause();
  mvViewer.open = true; mvViewer.song = song; mvViewer.detail = null; mvViewer.folder = '';
  const token = ++mvViewer.token;
  $('mvView').classList.remove('hidden');
  document.documentElement.classList.add('mv-open');
  $('mvTitle').textContent = song.name || 'MV';
  $('mvSub').textContent = song.artist || '';
  $('mvQuality').innerHTML = '';
  $('mvQuality').disabled = true;
  $('mvDownloadBtn').disabled = true;
  $('mvDownloadLabel').textContent = tr('下载 MV');
  $('mvProgress').classList.add('hidden');
  $('mvOpenFolderBtn').classList.add('hidden');
  stopMvVideo();
  setMvMessage(tr('正在获取 MV…'), { spinner: true });
  (async () => {
    try {
      const detail = await invoke('get_mv_detail', { source: songSource(song), id: String(song.mv_id) });
      if (!mvViewer.open || token !== mvViewer.token) return;
      mvViewer.detail = detail;
      const variants = Array.isArray(detail.variants) ? detail.variants : [];
      if (!variants.length) {
        setMvMessage(tr('该 MV 当前账号无法播放（可能需要会员或已下架）'), { official: true });
        return;
      }
      $('mvTitle').textContent = detail.name || song.name || 'MV';
      const dur = Number(detail.duration_ms) > 0 ? fmtDuration(Math.round(Number(detail.duration_ms) / 1000)) : '';
      $('mvSub').textContent = [detail.artist || song.artist || '', dur].filter(Boolean).join(' · ');
      $('mvQuality').innerHTML = variants.map(v => `<option value="${esc(String(v.quality))}">${esc(String(v.label || v.quality))}</option>`).join('');
      $('mvQuality').disabled = variants.length < 2 || mvViewer.downloading;
      $('mvDownloadBtn').disabled = mvViewer.downloading;
      const pick = variants.find(v => String(v.quality) === mvViewer.lastQuality) || variants[0];
      $('mvQuality').value = String(pick.quality);
      playMvVariant(pick, token);
    } catch (err) {
      if (!mvViewer.open || token !== mvViewer.token) return;
      setMvMessage(String(err || tr('MV 加载失败')), { official: true });
    }
  })();
}
function playMvVariant(variant, token = mvViewer.token, resumeAt = 0, autoPlay = true) {
  const old = $('mvVideo'); if (!old || !variant?.url) return;
  mvViewer.lastQuality = String(variant.quality);
  setMvMessage(tr('正在缓冲 MV…'), { spinner: true });
  // WebView2 can leave a reused media element stuck seeking after a source swap.
  // Replace the element so every quality starts on a clean pipeline.
  const video = old.cloneNode(false);
  old.replaceWith(video);
  let started = false;
  video.onloadeddata = () => { if (token === mvViewer.token && mvViewer.open) setMvMessage(''); };
  video.oncanplay = () => {
    if (started || token !== mvViewer.token || !mvViewer.open) return;
    started = true;
    if (resumeAt > 0 && isFinite(video.duration)) {
      try { video.currentTime = Math.min(resumeAt, Math.max(0, video.duration - 0.2)); } catch (_) {}
    }
    if (autoPlay) video.play().catch(() => {});
  };
  video.onerror = () => {
    if (token === mvViewer.token && mvViewer.open) setMvMessage(tr('MV 播放失败，可能需要会员或播放权限'), { official: true });
  };
  video.src = variant.url;
  video.load();
}
function closeMvViewer() {
  if (!mvViewer.open) return;
  mvViewer.open = false; mvViewer.token++; stopMvVideo();
  $('mvView').classList.add('hidden');
  document.documentElement.classList.remove('mv-open');
  const audio = audioEl();
  if (mvViewer.wasPlaying && audio.src && state.player.current === mvViewer.song && audio.paused) audio.play().catch(() => {});
  mvViewer.wasPlaying = false;
}
async function downloadCurrentMv() {
  if (!mvViewer.open || !mvViewer.detail || mvViewer.downloading) return;
  const song = mvViewer.song;
  const quality = $('mvQuality').value || undefined;
  mvViewer.downloading = true; mvViewer.taskKey = `mv:${songSource(song)}:${song.mv_id}`;
  $('mvDownloadBtn').disabled = true; $('mvQuality').disabled = true;
  $('mvDownloadLabel').textContent = tr('正在下载 MV…');
  $('mvOpenFolderBtn').classList.add('hidden');
  $('mvProgress').classList.remove('hidden');
  $('mvProgressFill').style.width = '0%';
  $('mvProgressText').textContent = tr('准备下载 MV…');
  try {
    const res = await invoke('download_mv', { source: songSource(song), id: String(song.mv_id), quality });
    mvViewer.taskKey = ''; // ignore any late progress event once the file is published
    mvViewer.folder = res.dir || '';
    $('mvProgressFill').style.width = '100%';
    $('mvProgressText').textContent = `${tr('MV 已保存')} · ${res.label || ''}${res.warning ? ' · ' + res.warning : ''}`;
    $('mvOpenFolderBtn').classList.remove('hidden');
    toast(tr('MV 已保存：{path}', { path: res.path }), 'ok');
  } catch (err) {
    $('mvProgress').classList.add('hidden');
    toast(String(err), 'err');
  } finally {
    mvViewer.downloading = false; mvViewer.taskKey = '';
    $('mvDownloadLabel').textContent = tr('下载 MV');
    if (mvViewer.open) {
      $('mvDownloadBtn').disabled = !mvViewer.detail;
      $('mvQuality').disabled = !mvViewer.detail || (mvViewer.detail.variants || []).length < 2;
    }
  }
}
async function cancelCurrentMvDownload() {
  if (!mvViewer.taskKey) return;
  $('mvProgressText').textContent = tr('正在取消…');
  try { await invoke('cancel_download', { taskKey: mvViewer.taskKey }); } catch (_) {}
}
async function openMvFolder() {
  if (!mvViewer.folder) return;
  try { await invoke('open_download_folder', { path: mvViewer.folder }); } catch (err) { toast(String(err), 'err'); }
}
function onTrackAction(e) {
  const button = e.target.closest('[data-track]');
  if (!button) return;
  const row = button.closest('.track'), list = row?.parentElement.id, i = Number(row?.dataset.row);
  const s = row ? state.lists[list]?.[i] : state.player.current;
  if (!s) return;
  switch (button.dataset.track) {
    case 'play': return playFrom(list,i);
    case 'mv': return openMv(s);
    case 'like': return toggleFavorite(s);
    case 'download': return enqueueSingleDownload(s);
    default: return visitTrack(s,button.dataset.track,Number(button.dataset.index)||0);
  }
}
const detailTrail = [];
function visitTrack(s,kind,index) {
  const platform = songSource(s);
  const it = kind === 'album' ? {name:s.album,mid:s.album_mid,id:s.album_id,pic:s.pic}
    : kind === 'artist' ? s.artists?.[index] || {name:s.artist} : s;
  if (!it.name) return;
  const player = !$('playView').classList.contains('hidden');
  if (player) closePlayerView();
  const view = state.view;
  if (view !== 'search') switchView('search');
  if (kind !== 'song' && !(platform === 'qq' ? it.mid : Number(it.id)>0)) {
    state.searchPlatform = platform;
    document.querySelectorAll('#searchPlatformTabs .tab').forEach(b=>b.classList.toggle('active',b.dataset.platform===platform));
    setSearchTypeUi(kind);
    $('searchInput').value = it.name;
    return doSearch();
  }
  doSearch._seq = (doSearch._seq || 0)+1;
  parseLink._seq = (parseLink._seq || 0)+1;
  detailTrail.push({view,player,previous:state.searchDetail,top:document.querySelector('.main').scrollTop});
  if (kind !== 'song') return openSearchCard(0,{kind,platform,items:[it]});
  state.searchDetail = {kind,platform,info:s,songs:[s]};
  $('searchResults').classList.add('hidden');
  renderSearchDetail();
  scrollSearchTargetTop($('searchDetail'));
}
function returnFromDetail() {
  const from = detailTrail.pop();
  if (!from) return closeSearchDetail();
  state.searchDetail = from.previous;
  renderSearchDetail();
  document.querySelector('.main').scrollTop = from.top;
  if (from.view !== 'search') switchView(from.view);
  if (from.player) openPlayerView();
}

function renderSkeleton(el, kind = 'song', count = 6) {
  if (!el) return;
  el.stopWindow?.();
  const n = Math.max(1, count);
  // Only lists that are scrollable by design should keep their own scroll container;
  // the home/search results must let the whole main view scroll instead.
  const keepScroll = el.dataset.scroll === '1' || el.classList.contains('scroll-list') || el.classList.contains('playlist-grid');
  if (keepScroll) el.dataset.scroll = '1';
  if (kind === 'cards') {
    el.className = 'playlist-grid skeleton-grid';
    el.innerHTML = Array.from({ length: n }, () => `<div class="playlist-card skeleton-card"><div class="skeleton skeleton-cover"></div><div style="flex:1;min-width:0"><div class="skeleton skeleton-line w70"></div><div class="skeleton skeleton-line w45 sm"></div></div></div>`).join('');
  } else {
    el.className = 'song-list skeleton-list';
    el.innerHTML = Array.from({ length: n }, () => `<div class="song-row skeleton-row"><div class="skeleton skeleton-cover"></div><div class="song-main"><div class="skeleton skeleton-line w55"></div><div class="skeleton skeleton-line w35 sm"></div></div><div class="skeleton skeleton-pill"></div></div>`).join('');
  }
}
// Keep global indices and the full scroll range, but only mount nearby rows.
function visibleRange(count, offset, height, step) {
  const size = Math.min(count, Math.ceil(height / step) + 24);
  const start = Math.min(count-size, Math.max(0, Math.floor(offset/step)-12));
  return [start, start+size];
}
function mountList(el, list, header, row, scroller, step) {
  el.stopWindow?.();
  if (list.length <= 200) {
    el.innerHTML = header + list.map(row).join('');
    setupLazyCovers(el);
    return;
  }
  el.classList.add('windowed');
  const spacer = '<div class="row-spacer" aria-hidden="true"></div>';
  el.innerHTML = header + spacer + spacer;
  const bottom = el.lastElementChild, top = bottom.previousElementSibling;
  bottom.style.height = `${step*list.length}px`;
  let first=0, end=0, frame=0;
  function paint() {
    frame=0;
    if (top.parentNode !== el) { stop(); return; }
    const offset = scroller.getBoundingClientRect().top - top.getBoundingClientRect().top;
    const [lo,hi] = visibleRange(list.length,offset,scroller.clientHeight,step);
    if (lo===first && hi===end) return;
    // Retain overlapping nodes so covers, focus and hover survive normal scrolling.
    while (first<end && first<lo) { top.nextElementSibling.remove(); first++; }
    while (end>first && end>hi) { bottom.previousElementSibling.remove(); end--; }
    if (first===end) first=end=lo;
    const html = (a,b) => list.slice(a,b).map((s,i)=>row(s,a+i)).join('');
    if (lo<first) top.insertAdjacentHTML('afterend',html(lo,first));
    if (hi>end) bottom.insertAdjacentHTML('beforebegin',html(end,hi));
    first=lo; end=hi;
    top.style.height=`${lo*step}px`;
    bottom.style.height=`${(list.length-hi)*step}px`;
    setupLazyCovers(el);
  }
  const schedule = () => { if (!frame) frame=requestAnimationFrame(paint); };
  const resize = new ResizeObserver(schedule);
  function stop() {
    resize.disconnect();
    scroller.removeEventListener('scroll',schedule);
    cancelAnimationFrame(frame);
    listCoverObservers.get(el)?.disconnect();
    el.classList.remove('windowed');
    delete el.stopWindow;
  }
  el.stopWindow=stop;
  scroller.addEventListener('scroll',schedule,{passive:true});
  resize.observe(scroller);
  resize.observe(el);
  paint();
}
function renderSongs(el, songs, emptyText) {
  el.stopWindow?.();
  state.lists[el.id] = songs || [];
  const keepScroll = el.dataset.scroll === '1' || el.classList.contains('scroll-list');
  if (keepScroll) el.dataset.scroll = '1';
  const cls = 'song-list' + (keepScroll ? ' scroll-list' : '');
  if (!songs || !songs.length) { el.className = cls + ' empty-state'; el.innerHTML = emptyText; setupLazyCovers(el); return; }
  el.className = cls;
  const header = `<div class="track track-head"><span>#</span><span>${tr('歌曲')}</span><span class="track-album">${tr('专辑')}</span><span>${tr('收藏')}</span><span class="track-time">${tr('时长')}</span></div>`;
  mountList(el,songs,header,(s,i)=>songRow(s,i,el.id),keepScroll ? el : document.querySelector('.main'),56);
}

// ==================== Session ====================
async function refreshSession() {
  try {
    const a = await invoke('session_status');
    state.account = a && a.logged_in ? a : null;
  } catch (e) { state.account = null; }
  state.cache.ne = { home: null, library: null };
  state.likedSets.ne = new Set();
  state.likedReady.ne = false;
  state.libraryLoading.ne = null;
  updateFavoriteUI(false);
  renderAccountArea();
  if (state.view === 'account') renderAccountView();
  if (state.view === 'home') await loadHomeContent(false);
  if (state.view === 'library' && state.libraryPlatform === 'ne') await loadLibrary(false);
}

function defaultHeroHtml() {
  return `<div class="hero-copy">
      <div class="pill">WELCOME TO MUSICHUB</div>
      <h2>${tr('把喜欢的音乐，<br><span class="grad-text">留在自己的设备里。</span>')}</h2>
      <p>${esc(tr('搜索网易云音乐与 QQ 音乐曲库、解析歌曲链接，按设置中的最高音质自动降级下载，并将封面、歌词与元数据完整写入音频文件。'))}</p>
      <div class="hero-actions">
        <button class="btn btn-primary btn-with-icon" onclick="openLogin('netease')"><morph-icon data-icon="qr-code" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('登录网易云账号')}</span></button>
        <button class="btn btn-ghost btn-with-icon" onclick="switchView('account')"><morph-icon data-icon="user-round" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('登录 QQ 音乐')}</span></button>
      </div>
    </div>
    <div class="hero-art">
      <div class="disc"></div>
      <morph-icon class="note n1" data-icon="music-2" data-size="26" data-stroke="1.8"></morph-icon><morph-icon class="note n2" data-icon="audio-lines" data-size="26" data-stroke="1.8"></morph-icon><morph-icon class="note n3" data-icon="music-2" data-size="20" data-stroke="1.8"></morph-icon>
    </div>`;
}

function renderAccountArea() {
  const a = state.account, q = state.qq;
  const names = [a && a.nickname, q && (q.nickname || tr('QQ 音乐用户'))].filter(Boolean);
  $('sidebarName').textContent = names.length ? names.join(' / ') : tr('未登录');
  const loginBtn = $('sidebarLoginBtn');
  loginBtn.innerHTML = `<morph-icon data-icon="${names.length ? 'user-round' : 'qr-code'}" data-size="14" data-stroke="1.9"></morph-icon><span>${esc(names.length ? tr('查看账号') : tr('扫码登录'))}</span>`;
  loginBtn.classList.add('btn-with-icon');
  initMorphIcons(loginBtn);
  const parts = [];
  if (a) parts.push(`${a.nickname} · ${tr('网易云 VIP')}${a.vip_level || 0}`);
  if (q) parts.push(`${q.nickname || tr('QQ 音乐用户')} · ${q.vip && Number(q.vip.svip) ? 'SVIP' : 'VIP'}${q.vip ? (q.vip.level || '') : ''}`);
  $('topAccountBtn').textContent = parts.length ? parts.join('  |  ') : tr('未登录');
  $('topAccountBtn').title = parts.length ? parts.join(' | ') : tr('账号');
  const hero = $('hero');
  hero.hidden = !!(a || q);
  if (a) {
    hero.innerHTML = `<div class="hero-copy">
      <div class="pill">${a.vip_type > 0 ? `VIP ${a.vip_level || ''} · ${tr('有效期至 {date}', { date: fmtDate(a.vip_expire) })}` : tr('已登录')}</div>
      <h2>${tr('你好，')}<span class="grad-text">${esc(a.nickname)}</span></h2>
      <p>${esc(a.signature || tr('今天想听点什么？从每日推荐开始，或者直接搜索想收藏的歌曲。'))}</p>
      <div class="hero-actions"><button class="btn btn-primary btn-with-icon" onclick="switchView('search')"><morph-icon data-icon="search" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('搜索歌曲')}</span></button><button class="btn btn-ghost btn-with-icon" onclick="switchView('library')"><morph-icon data-icon="heart" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('我的音乐')}</span></button></div>
    </div><div class="hero-art"><div class="disc"></div><morph-icon class="note n1" data-icon="music-2" data-size="26" data-stroke="1.8"></morph-icon><morph-icon class="note n2" data-icon="audio-lines" data-size="26" data-stroke="1.8"></morph-icon><morph-icon class="note n3" data-icon="music-2" data-size="20" data-stroke="1.8"></morph-icon></div>`;
  } else if (q) {
    hero.innerHTML = `<div class="hero-copy">
      <div class="pill">${tr('QQ 音乐已登录')}${q.vip ? ` · ${q.vip.svip && Number(q.vip.svip) ? 'SVIP' : 'VIP'} ${q.vip.level || ''} · ${tr('有效期至 {date}', { date: q.vip.overdate || tr('未知') })}` : ''}</div>
      <h2>${tr('你好，')}<span class="grad-text">${esc(q.nickname || tr('QQ 音乐用户'))}</span></h2>
      <p>${esc(tr('发现、搜索下载与我的音乐都已支持 QQ 音乐，可在各页面顶部的平台切换中切换平台。'))}</p>
      <div class="hero-actions"><button class="btn btn-primary btn-with-icon" onclick="switchView('search')"><morph-icon data-icon="search" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('搜索歌曲')}</span></button><button class="btn btn-ghost btn-with-icon" onclick="switchView('library')"><morph-icon data-icon="heart" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('我的音乐')}</span></button></div>
    </div><div class="hero-art"><div class="disc"></div><morph-icon class="note n1" data-icon="music-2" data-size="26" data-stroke="1.8"></morph-icon><morph-icon class="note n2" data-icon="audio-lines" data-size="26" data-stroke="1.8"></morph-icon><morph-icon class="note n3" data-icon="music-2" data-size="20" data-stroke="1.8"></morph-icon></div>`;
  } else {
    hero.innerHTML = defaultHeroHtml();
  }
  initMorphIcons(hero);
}

function renderAccountView() {
  const el = $('accountPanel');
  const a = state.account, q = state.qq;
  const ne = a ? `<div class="account-card">
    ${a.avatar ? `<img class="account-avatar" src="${esc(a.avatar)}">` : ''}
    <div style="flex:1;min-width:0">
      <h2 class="account-name">${esc(a.nickname)} <span class="badge ${a.vip_type > 0 ? 'green' : ''}">${a.vip_type > 0 ? tr('黑胶 VIP {level}', { level: a.vip_level || '' }) : tr('普通账号')}</span></h2>
      <p class="account-sign">${esc(a.signature || tr('这个人很懒，什么都没有写'))}</p>
      <div class="song-meta">${tr('网易云音乐 · UID {uid} · 会员到期 {date}', { uid: a.uid, date: fmtDate(a.vip_expire) })}</div>
    </div>
    <button class="btn btn-ghost btn-with-icon" onclick="confirmLogoutNe()"><morph-icon data-icon="log-out" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('退出网易云')}</span></button>
  </div>
  <div class="stats">
    <div class="stat"><b>${a.level ?? '-'}</b><span>${tr('网易云等级')}</span></div>
    <div class="stat"><b>${a.follows ?? 0}</b><span>${tr('关注')}</span></div>
    <div class="stat"><b>${a.followeds ?? 0}</b><span>${tr('粉丝')}</span></div>
    <div class="stat"><b>${a.vip_level || 0}</b><span>${tr('黑胶 VIP 等级')}</span></div>
  </div>` : `<div class="login-prompt"><p class="muted">${esc(tr('尚未登录网易云音乐，支持网易云 App 扫码或微信扫码。'))}</p><div class="search-row" style="flex-wrap:wrap"><button class="btn btn-primary btn-sm btn-with-icon" onclick="openLogin('netease')"><morph-icon data-icon="qr-code" data-size="14" data-stroke="1.9"></morph-icon><span>${tr('网易云扫码登录')}</span></button><button class="btn btn-primary btn-sm btn-with-icon" onclick="openLogin('wechat')"><morph-icon data-icon="message-circle" data-size="14" data-stroke="1.9"></morph-icon><span>${tr('微信扫码登录')}</span></button></div></div>`;
  const qqLogin = `<div class="qq-login-box">
    <div class="search-row" style="margin-bottom:12px;flex-wrap:wrap">
      <button class="btn btn-primary btn-sm btn-with-icon" onclick="qqQrLogin('qq')"><morph-icon data-icon="qr-code" data-size="14" data-stroke="1.9"></morph-icon><span>${tr('QQ 扫码登录')}</span></button>
      <button class="btn btn-primary btn-sm btn-with-icon" onclick="qqQrLogin('wx')"><morph-icon data-icon="message-circle" data-size="14" data-stroke="1.9"></morph-icon><span>${tr('微信扫码登录')}</span></button>
    </div>
    <div class="field-hint" style="margin:0 0 12px">${esc(tr('QQ 与微信账号不互通，请使用对应账号扫码登录。'))}</div>
    <div id="qqQrPanel" class="hidden" style="text-align:center">
      <div class="qr-wrap"><img id="qqQrImg" alt="${esc(tr('QQ 登录二维码'))}"><div class="qr-loading hidden" id="qqQrLoading">${tr('加载中…')}</div></div>
      <div class="login-status" id="qqQrStatus"></div>
      <button class="btn btn-ghost btn-sm btn-with-icon" onclick="qqRefreshQr()"><morph-icon data-icon="refresh-cw" data-size="14" data-stroke="2"></morph-icon><span>${tr('刷新二维码')}</span></button>
    </div>
    <details class="cred-import">
      <summary class="muted small"><morph-icon data-icon="file-input" data-size="14" data-stroke="1.9"></morph-icon> <span>${esc(tr('或导入 QQMusicapi 的 credential.json（备用）'))}</span></summary>
      <textarea id="qqCredInput" class="input" style="width:100%;height:78px;resize:vertical;margin-top:8px" placeholder="${esc(tr('粘贴 credential.json 完整内容…'))}"></textarea>
      <div class="login-actions"><button class="btn btn-primary btn-sm btn-with-icon" onclick="qqImport()"><morph-icon data-icon="file-input" data-size="14" data-stroke="1.9"></morph-icon><span>${tr('导入凭证并登录')}</span></button></div>
      <div class="login-status" id="qqImportStatus"></div>
    </details>
  </div>`;
  const qqAvatarImg = q && q.avatar
    ? `<img class="qq-avatar-img" src="${esc(q.avatar)}" alt="" loading="eager" referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
  const qq = q ? `<div class="account-card">
    <div class="account-avatar qq-avatar"><span class="qq-avatar-fallback">Q</span>${qqAvatarImg}</div>
    <div style="flex:1;min-width:0">
      <h2 class="account-name">${esc(q.nickname || tr('QQ 音乐用户'))} <span class="badge green">${q.vip && Number(q.vip.svip) ? 'SVIP' : 'VIP'} ${q.vip ? (q.vip.level || '') : ''}</span></h2>
      <p class="account-sign">${tr('QQ 音乐账号 · UID {uid}', { uid: q.musicid })}</p>
      <div class="song-meta">${tr('会员到期 {date}', { date: q.vip ? q.vip.overdate : tr('未知') })}</div>
    </div>
    <button class="btn btn-ghost btn-with-icon" onclick="confirmLogoutQq()"><morph-icon data-icon="log-out" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('退出 QQ 音乐')}</span></button>
  </div>
  <div class="stats">
    <div class="stat"><b>${q.vip && Number(q.vip.svip) ? 'SVIP' : 'VIP'}</b><span>${tr('会员类型')}</span></div>
    <div class="stat"><b>${q.vip ? (q.vip.level ?? '-') : '-'}</b><span>${tr('会员等级')}</span></div>
    <div class="stat"><b>${q.vip ? esc(q.vip.overdate || '-') : '-'}</b><span>${tr('到期时间')}</span></div>
  </div>` : `<div class="login-prompt"><p class="muted">${esc(tr('尚未登录 QQ 音乐，支持手机 QQ 扫码、微信扫码或导入凭证。'))}</p>${qqLogin}</div>`;
  const canExport = !!(a || q);
  const exportTitle = canExport ? '' : ` title="${esc(tr('请先登录至少一个账号'))}"`;
  const cookiePanel = `<div class="panel cookie-panel">
    <div class="cookie-panel-copy">
      <div class="section-head compact"><div><h2><morph-icon data-icon="cookie" data-size="18" data-stroke="1.9"></morph-icon><span>${tr('Cookie 组')}</span></h2><p class="muted">${esc(tr('在已登录的账号页面导出包含登录凭证的 Cookie 组文件，可在其他未登录的 MusicHub 中导入使用。'))}</p></div></div>
      <div class="cookie-panel-note"><morph-icon data-icon="shield-alert" data-size="14" data-stroke="1.9"></morph-icon><span>${esc(tr('导出文件包含明文凭证，请勿分享或上传到公共位置。'))}</span></div>
    </div>
    <div class="cookie-panel-actions">
      <button class="btn btn-primary btn-with-icon" onclick="openCookieExportWarn()" ${canExport ? '' : 'disabled'}${exportTitle}><morph-icon data-icon="export" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('导出 Cookie 组')}</span></button>
      <button class="btn btn-ghost btn-with-icon" onclick="importCookieBundle()"><morph-icon data-icon="cookie" data-size="15" data-stroke="1.9"></morph-icon><span>${tr('导入 Cookie 组')}</span></button>
    </div>
  </div>`;
  el.className = '';
  el.innerHTML = `<div class="two-col">
    <div class="panel"><div class="section-head compact"><div><h2>${tr('网易云音乐')}</h2><p class="muted">${tr('账号与会员信息')}</p></div></div>${ne}</div>
    <div class="panel"><div class="section-head compact"><div><h2>${tr('QQ 音乐')}</h2><p class="muted">${tr('账号与会员信息')}</p></div></div>${qq}</div>
  </div>
  ${cookiePanel}
  <div class="account-footnote song-meta"><morph-icon data-icon="shield-check" data-size="14" data-stroke="1.9"></morph-icon><span>${esc(tr('两个平台的登录凭证均使用 Windows DPAPI 加密保存于 %APPDATA%\\MusicHub，不保存明文 Cookie 或密码。'))}</span></div>`;
  initMorphIcons(el);
}

// ==================== Cookie bundle import / export ====================
let cookieBusy = false;
function cookiePlatformName(platform) {
  if (platform === 'qq') return tr('QQ 音乐');
  if (platform === 'netease') return tr('网易云音乐');
  return '';
}
function openCookieExportWarn() {
  if (cookieBusy) return;
  const names = [];
  if (state.account) names.push(tr('网易云音乐'));
  if (state.qq) names.push(tr('QQ 音乐'));
  if (!names.length) { toast(tr('请先登录至少一个账号'), 'err'); return; }
  const sep = state.language === 'en' ? ', ' : '、';
  $('cookieExportPlatforms').textContent = tr('将导出：{platforms}', { platforms: names.join(sep) });
  $('cookieExportModal').classList.remove('hidden');
}
function closeCookieExport(ok) {
  $('cookieExportModal').classList.add('hidden');
  if (ok) exportCookieBundle();
}
async function exportCookieBundle() {
  if (cookieBusy) return;
  cookieBusy = true;
  try {
    const res = await invoke('export_cookie_bundle');
    if (res && res.saved) toast(tr('Cookie 组已导出：{path}', { path: res.path }), 'ok');
  } catch (e) {
    toast(tr('Cookie 组导出失败：{err}', { err: String(e) }), 'err');
  } finally {
    cookieBusy = false;
  }
  if (state.view === 'account') renderAccountView();
}
async function importCookieBundle() {
  if (cookieBusy) return;
  cookieBusy = true;
  try {
    const res = await invoke('import_cookie_bundle');
    if (!res || res.cancelled) return;
    const sep = state.language === 'en' ? ', ' : '、';
    const okNames = (res.platforms || []).map(cookiePlatformName).filter(Boolean);
    const failed = res.failed || [];
    if (okNames.length) {
      state.qq = null;
      state.qqLoaded = false;
      await refreshSession();
      await qqRefresh(true);
      prefetchLibraries();
      if (failed.length) {
        const failNames = failed.map(f => cookiePlatformName(f.platform)).filter(Boolean).join(sep);
        toast(tr('已导入：{ok}；未导入：{failed}', { ok: okNames.join(sep), failed: failNames || tr('部分账号') }), 'err');
      } else {
        toast(tr('已导入 Cookie 组：{platforms}', { platforms: okNames.join(sep) }), 'ok');
      }
    } else if (failed.length) {
      const detail = failed.map(f => `${cookiePlatformName(f.platform)}：${f.error || tr('导入失败')}`).join(' ; ');
      toast(tr('Cookie 组导入失败：{err}', { err: detail }), 'err');
    }
  } catch (e) {
    toast(tr('Cookie 组导入失败：{err}', { err: String(e) }), 'err');
  } finally {
    cookieBusy = false;
  }
  if (state.view === 'account') renderAccountView();
}

async function confirmLogoutNe() {
  if (await askConfirm(tr('确定要退出当前网易云音乐账号吗？'), tr('退出账号'))) await doLogout();
}
async function confirmLogoutQq() {
  if (await askConfirm(tr('确定要退出当前 QQ 音乐账号吗？'), tr('退出账号'))) await qqLogout();
}
async function doLogout() {
  await invoke('logout');
  state.account = null;
  state.daily = []; state.liked = []; state.playlists = [];
  state.cache.ne = { home: null, library: null };
  state.likedSets.ne = new Set();
  state.likedReady.ne = false;
  state.libraryLoading.ne = null;
  updateFavoriteUI(false);
  renderAccountArea();
  if (state.view === 'account') renderAccountView();
  renderSongs($('dailyList'), [], tr('登录后查看每日推荐歌曲'));
  toast(tr('已退出登录'));
}

// ==================== Views ====================
function renderHomeQueue() {
  const box = $('homeQueue'), list = state.player.queue || [];
  const start = Math.max(0, Math.min(state.player.index, list.length - 6));
  $('homeQueueCount').textContent = tr('{n} 首', { n: list.length });
  box.innerHTML = list.slice(start, start + 6).map((s, offset) => {
    const i = start + offset;
    return `<button type="button" class="queue-preview" aria-current="${i === state.player.index}" onclick="playQueueIndex(${i})">
      <span>${i + 1}</span><span><strong>${esc(s.name || tr('未知歌曲'))}</strong><small>${esc(s.artist || '')}</small></span>
      <span>${s.duration ? fmtDuration(Number(s.duration)) : ''}</span></button>`;
  }).join('') || `<div class="queue-empty"><morph-icon data-icon="list-music" data-size="30"></morph-icon>${esc(tr('播放列表为空'))}</div>`;
  initMorphIcons(box);
}
// Keep browsing positions in memory. Settings and account always start at the top.
function scrollContext() {
  switch (state.view) {
    case 'library': {
      const detail = state.libraryPlaylist;
      const pane = detail ? `tracks:${detail.id}` : state.libraryCat;
      return [`library:${libraryPlatform()}:${pane}`, detail ? 'playlistTracks' : pane === 'liked' ? 'likedList' : 'playlistCards'];
    }
    case 'downloads': return [`tasks:${state.taskTab}`, ['convert','repair'].includes(state.taskTab) ? 'convertFileList' : null];
    case 'search': return [state.searchDetail ? 'searchDetail' : 'search'];
    case 'home': return [`home:${state.homePlatform}`];
    default: return [];
  }
}
function saveBrowsePosition() {
  const [key, id] = scrollContext();
  if (!key || (state.view === 'library' && state.libraryPlaylist?.loading)) return;
  const inner = id && $(id);
  state.viewScroll[key] = { top: document.querySelector('.main').scrollTop, inner: inner?.scrollTop || 0 };
}
function restoreBrowsePosition() {
  const [key, id] = scrollContext();
  const pos = state.viewScroll[key];
  const inner = id && $(id);
  if (inner) inner.scrollTop = pos?.inner || 0;
  document.querySelector('.main').scrollTop = pos?.top || 0;
}
function switchView(view) {
  saveBrowsePosition();
  state.view = view;
  if (view !== 'account') qqStopPoll();
  document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.view === view));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + view));
  const [metaTitle, metaSub] = viewMetaFor(view);
  $('viewTitle').textContent = metaTitle;
  $('viewSub').textContent = metaSub;
  const gCtl = $('globalTaskControls'); if (gCtl) gCtl.classList.toggle('hidden', view !== 'downloads');
  const libBar = $('libraryPlatformBar'); if (libBar) libBar.classList.toggle('hidden', view !== 'library');
  if (view === 'home') { renderHomeQueue(); loadHomeContent(false); }
  if (view === 'library') {
    const plat = libraryPlatform();
    state.libraryCat = state.libraryCatByPlatform[plat] || 'liked';
    loadLibrary(false);
    renderLibraryLayout();
  }
  if (view === 'account') { renderAccountView(); qqRefresh(); }
  if (view === 'settings') renderSettings();
  if (view === 'downloads') {
    renderTasks();
    if (state.taskTab === 'convert' || state.taskTab === 'repair') renderConvertPage();
  }
  if (typeof refreshTaskControlsUi === 'function') refreshTaskControlsUi();
  restoreBrowsePosition();
}

async function loadDaily(force = false) { return loadHomeContent(force); }

async function loadHomeContent(force = false) {
  const request = loadHomeContent.request = (loadHomeContent.request || 0) + 1;
  const el = $('dailyList');
  const p = state.homePlatform;
  const platform = p === 'qq' ? 'qq' : 'ne';
  const cached = state.cache[platform].home;
  if (cached && !force) {
    if (platform === 'ne') { $('dailyTitle').textContent = tr('每日推荐'); $('dailySub').textContent = tr('共 {n} 首 · 每天 6:00 更新', { n: cached.length }); }
    else { $('dailyTitle').textContent = tr('每日推荐'); $('dailySub').textContent = tr('共 {n} 首 · QQ 音乐每日推荐', { n: cached.length }); }
    renderSongs(el, cached, tr('暂无内容'));
    return;
  }
  if (platform === 'ne') {
    if (!state.account) { renderSongs(el, [], tr('登录后查看每日推荐歌曲')); $('dailySub').textContent = tr('登录后为你生成'); return; }
    $('dailyTitle').textContent = tr('每日推荐');
    $('dailySub').textContent = tr('正在加载…');
    renderSkeleton(el, 'song', 8);
    try {
      const songs = await invoke('get_daily');
      if (request !== loadHomeContent.request) return;
      state.cache.ne.home = songs; state.daily = songs;
      renderSongs(el, songs, tr('暂无每日推荐'));
      $('dailySub').textContent = tr('共 {n} 首 · 每天 6:00 更新', { n: songs.length });
    } catch (e) { if (request !== loadHomeContent.request) return; $('dailySub').textContent = tr('加载失败'); renderSongs(el, [], String(e)); }
  } else {
    if (!state.qq) { renderSongs(el, [], tr('请先在「账号」页面登录 QQ 音乐')); $('dailySub').textContent = tr('QQ 音乐未登录'); return; }
    $('dailyTitle').textContent = tr('每日推荐');
    $('dailySub').textContent = tr('正在加载…');
    renderSkeleton(el, 'song', 8);
    try {
      const data = await invoke('qq_daily');
      if (request !== loadHomeContent.request) return;
      const songs = (data && data.songs) || [];
      state.cache.qq.home = songs;
      renderSongs(el, songs, tr('暂无 QQ 音乐每日推荐'));
      $('dailySub').textContent = tr('共 {n} 首 · QQ 音乐每日推荐', { n: songs.length });
    } catch (e) { if (request !== loadHomeContent.request) return; $('dailySub').textContent = tr('加载失败'); renderSongs(el, [], String(e)); }
  }
  if (state.view === 'home') restoreBrowsePosition();
}

const LIBRARY_CATS = ['liked', 'collected', 'created'];
function libraryPlatform() { return state.libraryPlatform === 'qq' ? 'qq' : 'ne'; }
function isLikedPlaylist(p, platform) {
  const plat = platform || libraryPlatform();
  // NetEase marks the user's own default liked-music playlist with specialType 5
  // (other users' collected "liked music" playlists also use special 5 but have
  // subscribed=true, so they stay in the collected group).
  if (plat !== 'qq') return Number(p && p.special) === 5 && !(p && p.subscribed);
  const n = String((p && p.name) || '').trim();
  return n === '我喜欢' || n === '我喜欢的音乐';
}
function libraryPlaylistGroups(platform, data) {
  const all = ((data && data.lists) || []).filter(p => !isLikedPlaylist(p, platform));
  if (platform === 'qq') return { collected: [], created: all };
  return { collected: all.filter(p => !!p.subscribed), created: all.filter(p => !p.subscribed) };
}
function renderLibraryLayout() {
  const detail = state.libraryPlaylist;
  const catTabs = $('libraryCatTabs'), sub = $('librarySubHeader');
  if (catTabs) catTabs.classList.toggle('hidden', !!detail);
  if (sub) sub.classList.toggle('hidden', !detail);
  const panes = { liked: $('libraryPane-liked'), playlists: $('libraryPane-playlists'), tracks: $('libraryPane-tracks') };
  const cat = LIBRARY_CATS.includes(state.libraryCat) ? state.libraryCat : 'liked';
  const show = detail ? 'tracks' : (cat === 'liked' ? 'liked' : 'playlists');
  for (const k of Object.keys(panes)) if (panes[k]) panes[k].classList.toggle('hidden', k !== show);
  if (detail) {
    if ($('librarySubTitle')) $('librarySubTitle').textContent = detail.name || tr('歌单');
    if ($('librarySubMeta')) $('librarySubMeta').textContent = detail.loading ? tr('加载中…') : (detail.error ? tr('加载失败') : tr('{n} 首', { n: (detail.songs || []).length }));
  } else {
    document.querySelectorAll('#libraryCatTabs .library-cat-tab').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
    if ($('libraryPlaylistsTitle')) $('libraryPlaylistsTitle').textContent = cat === 'collected' ? tr('收藏的歌单') : tr('创建的歌单');
  }
}
function renderLibraryData(data) {
  state.currentLibrary = data;
  const platform = data.platform === 'qq' ? 'qq' : 'ne';
  const likedEl = $('likedList');
  const cards = $('playlistCards');
  renderSongs(likedEl, data.liked || [], tr('还没有喜欢的歌曲'));
  $('likedSub').textContent = tr('共 {n} 首 · {platform}', { n: (data.liked || []).length, platform: platform === 'qq' ? tr('QQ 音乐') : tr('网易云音乐') });
  const groups = libraryPlaylistGroups(platform, data);
  const cat = LIBRARY_CATS.includes(state.libraryCat) ? state.libraryCat : 'liked';
  const list = cat === 'collected' ? groups.collected : groups.created;
  const playlistCardHtml = (p) => `<button class="playlist-card" onclick="loadPlaylist(${p.id})">
      ${p.cover ? `<span class="cover-slot playlist-cover-slot" data-cover-title="${esc(p.name || '')}" data-cover-artist="${esc(p.creator || '')}"><img class="cover-art lazy-cover" alt="" data-cover-src="${esc(p.cover)}" decoding="async"></span>` : '<span class="cover-slot playlist-cover-slot"></span>'}
      <div style="min-width:0"><div class="playlist-name">${esc(p.name)}</div><div class="playlist-sub">${esc(tr('{creator} · {count} 首', { creator: p.creator || '', count: p.count }))}${p.subscribed ? tr(' · 收藏') : ''}</div></div>
    </button>`;
  if (cat !== 'liked') {
    $('playlistSub').textContent = tr('共 {n} 个歌单', { n: list.length });
    if (!list.length) {
      cards.className = 'playlist-grid empty-state';
      cards.innerHTML = (cat === 'collected' && platform === 'qq') ? tr('QQ 音乐暂无收藏的歌单') : (cat === 'collected' ? tr('暂无收藏歌单') : tr('暂无歌单'));
    } else {
      cards.className = 'playlist-grid';
      cards.innerHTML = list.map(playlistCardHtml).join('');
    }
    setupLazyCovers(cards);
  }
  renderLibraryLayout();
}
function rebuildLikedSet(platform, liked) {
  const set = new Set();
  (liked || []).forEach(song => { const key = favKeyFor(platform, song); if (key) set.add(key); });
  state.likedSets[platform] = set;
  state.likedReady[platform] = true;
}
async function fetchLibrary(platform) {
  if (platform === 'qq') {
    if (!state.qq) throw new Error(tr('请先在「账号」页面登录 QQ 音乐'));
    const [liked, lists] = await Promise.all([invoke('qq_liked'), invoke('qq_playlists')]);
    const data = { liked, lists, platform: 'qq' };
    state.cache.qq.library = data;
    rebuildLikedSet('qq', liked);
    return data;
  }
  if (!state.account) throw new Error(tr('请先登录网易云音乐'));
  const bundle = await invoke('get_ne_library');
  const liked = bundle.liked || [], lists = bundle.playlists || [];
  state.liked = liked; state.playlists = lists;
  const data = { liked, lists, platform: 'ne' };
  state.cache.ne.library = data;
  rebuildLikedSet('ne', liked);
  return data;
}
// Shared in-flight/cached loader. Liked data is fetched only at startup,
// when entering the library page, after login, or on manual refresh.
async function ensureLibrary(platform, force = false) {
  platform = platform === 'qq' ? 'qq' : 'ne';
  if (!force && state.cache[platform].library) return state.cache[platform].library;
  if (state.libraryLoading[platform]) return state.libraryLoading[platform];
  const task = fetchLibrary(platform).then((data) => {
    updateFavoriteUI();
    return data;
  }).finally(() => {
    if (state.libraryLoading[platform] === task) state.libraryLoading[platform] = null;
  });
  state.libraryLoading[platform] = task;
  return task;
}
function prefetchLibraries() {
  if (state.account) {
    ensureLibrary('ne').then(() => {
      if (state.view === 'library' && libraryPlatform() === 'ne') renderLibraryData(state.cache.ne.library);
    }).catch(() => {});
  }
  if (state.qq) {
    ensureLibrary('qq').then(() => {
      if (state.view === 'library' && libraryPlatform() === 'qq') renderLibraryData(state.cache.qq.library);
    }).catch(() => {});
  }
}
async function loadLibrary(force = false) {
  const platform = libraryPlatform();
  if (!force && state.cache[platform].library) {
    renderLibraryData(state.cache[platform].library);
    updateFavoriteUI();
    renderLibraryLayout();
    return;
  }
  const showLoggedOut = (likedMsg, likedSub, cardsMsg, subMsg) => {
    renderSongs($('likedList'), [], likedMsg);
    $('likedSub').textContent = likedSub;
    $('playlistCards').className = 'playlist-grid empty-state';
    $('playlistCards').innerHTML = cardsMsg;
    $('playlistSub').textContent = subMsg;
    state.currentLibrary = { liked: [], lists: [], platform };
    state.libraryPlaylist = null;
    renderLibraryLayout();
  };
  if (platform === 'ne') {
    if (!state.account) {
      showLoggedOut(tr('登录后查看收藏的歌曲'), tr('登录后查看'), tr('登录后查看歌单'), tr('登录后查看歌单'));
      return;
    }
  } else if (!state.qq) {
    showLoggedOut(tr('请先在「账号」页面登录 QQ 音乐'), tr('QQ 音乐未登录'), tr('请先登录 QQ 音乐'), tr('QQ 音乐未登录'));
    return;
  }
  $('likedSub').textContent = tr('加载中…');
  $('playlistSub').textContent = tr('加载中…');
  renderSkeleton($('likedList'), 'song', 6);
  renderSkeleton($('playlistCards'), 'cards', 6);
  renderLibraryLayout();
  try {
    const data = await ensureLibrary(platform, force);
    if (state.view === 'library' && libraryPlatform() === platform) {
      renderLibraryData(data);
      updateFavoriteUI();
      restoreBrowsePosition();
    }
  } catch (e) {
    if (state.view === 'library' && libraryPlatform() === platform) {
      $('likedSub').textContent = tr('加载失败');
      renderSongs($('likedList'), [], String(e));
    }
  }
}
function switchLibraryCategory(cat) {
  if (!LIBRARY_CATS.includes(cat)) cat = 'liked';
  saveBrowsePosition();
  const platform = libraryPlatform();
  state.libraryCat = cat;
  state.libraryCatByPlatform[platform] = cat;
  state.libraryPlaylist = null;
  state.currentPlaylistSongs = [];
  const main = document.querySelector('.main'); if (main) main.scrollTop = 0;
  const cached = state.cache[platform].library;
  if (cached) renderLibraryData(cached);
  else { renderLibraryLayout(); loadLibrary(false); }
  restoreBrowsePosition();
}
async function loadPlaylist(id) {
  const platform = libraryPlatform();
  const lists = (state.currentLibrary && state.currentLibrary.lists) || [];
  const p = lists.find(x => Number(x.id) === Number(id)) || lists.find(x => x.id === id);
  saveBrowsePosition();
  state.libraryPlaylist = { id, name: (p && p.name) || tr('歌单'), platform, loading: true, songs: [], error: '' };
  const detail = state.libraryPlaylist;
  state.currentPlaylistSongs = [];
  renderLibraryLayout();
  const el = $('playlistTracks');
  el.className = 'song-list scroll-list';
  renderSkeleton(el, 'song', 6);
  const main = document.querySelector('.main'); if (main) main.scrollTop = 0;
  try {
    const songs = platform === 'qq' ? await invoke('qq_playlist_tracks', { id }) : await invoke('get_playlist_tracks', { id });
    if (state.libraryPlaylist !== detail || libraryPlatform() !== platform) return;
    state.currentPlaylistSongs = songs || [];
    state.libraryPlaylist.songs = songs || [];
    state.libraryPlaylist.loading = false;
    state.libraryPlaylist.error = '';
    renderLibraryLayout();
    renderSongs(el, songs || [], tr('歌单为空'));
    if (state.view === 'library') restoreBrowsePosition();
  } catch (e) {
    if (state.libraryPlaylist !== detail || libraryPlatform() !== platform) return;
    state.libraryPlaylist.loading = false;
    state.libraryPlaylist.error = String(e);
    renderLibraryLayout();
    el.className = 'song-list scroll-list empty-state';
    el.textContent = String(e);
  }
}
function libraryCategoryBack() {
  if (!state.libraryPlaylist) return;
  saveBrowsePosition();
  state.libraryPlaylist = null;
  state.currentPlaylistSongs = [];
  const platform = libraryPlatform();
  const main = document.querySelector('.main'); if (main) main.scrollTop = 0;
  const cached = state.cache[platform].library;
  if (cached) renderLibraryData(cached); else { renderLibraryLayout(); loadLibrary(false); }
  restoreBrowsePosition();
}
function closePlaylist() { libraryCategoryBack(); }

async function batchDownloadSongs(songs, label) {
  if (!songs || !songs.length) { toast(tr('没有可下载的歌曲'), 'err'); return; }
  const ok = await askConfirm(tr('确定批量下载？共{total}首，下载耗时可能较久', { total: songs.length }), tr('批量下载'));
  if (!ok) return;
  // The whole batch keeps the settings that were effective when the user started it.
  const batchSettings = currentSettingsSnapshot();
  const batchId = `batch-${Date.now()}-${++taskSeq}`;
  toast(tr('开始批量下载{label}：共 {n} 首', { label, n: songs.length }));
  try { await invoke('begin_download_hold'); } catch (_) {}
  const tasks = [];
  for (let i = 0; i < songs.length; i++) {
    const s = songs[i];
    if (!s) continue;
    if (s.source === 'qq') state.qqSongs.set(s.mid, s); else cacheSong(s);
    const t = enqueueSongTask(s, { batchId, batchLabel: label, number: i, settingsSnapshot: batchSettings });
    if (t) tasks.push(t);
  }
  const pendingConfirm = tasks.filter(t => t.status === 'confirm').length;
  if (pendingConfirm) toast(tr('有 {n} 首歌曲已经下载过，请在「下载」中确认是否再次下载', { n: pendingConfirm }));
  let stoppedByDisk = false;
  let finished = 0;
  let cancelled = 0;
  const failures = [];
  try {
    for (const t of tasks) {
      const r = await t._promise;
      if (!r || r.cancelled) { cancelled++; continue; }
      if (r.ok) { finished++; continue; }
      failures.push({ name: t.title || tr('未知歌曲'), artist: t.artist || '', error: r.error || tr('下载失败') });
      if (r.diskFull) {
        stoppedByDisk = true;
        // Stop the rest of this batch from starting after the disk is full.
        state.downloadQueue = state.downloadQueue.filter(k => {
          const other = state.tasks.find(x => x.key === k);
          if (!other || other.batchId !== batchId) return true;
          if (other.status !== 'queued' && other.status !== 'confirm') return true;
          dropTask(other);
          const rr = other._resolve; other._resolve = null;
          if (rr) rr({ ok: false, cancelled: true });
          return false;
        });
        renderTasks();
        break;
      }
    }
  } finally {
    try { await invoke('end_download_hold'); } catch (_) {}
  }
  if (stoppedByDisk) {
    toast(tr('磁盘空间不足，已自动停止批量下载（已完成 {done}/{total} 首）', { done: finished, total: songs.length }), 'err');
  } else if (failures.length) {
    toast(tr('批量下载完成：成功 {ok} 首，失败 {failed} 首', { ok: finished, failed: failures.length }), 'err');
  } else if (cancelled) {
    toast(tr('批量下载已结束：完成 {ok} 首，取消 {cancelled} 首', { ok: finished, cancelled }), 'ok');
  } else {
    toast(tr('{label}批量下载完成', { label }), 'ok');
  }
  if (failures.length) {
    const summary = `${tr('成功 {ok} 首，失败 {failed} 首', { ok: finished, failed: failures.length })} · ${tr('以下歌曲下载失败：')}`;
    showDownloadErrorSummary(tr('下载失败汇总'), summary, failures);
  }
}
async function batchDownloadLiked() { await batchDownloadSongs((state.currentLibrary && state.currentLibrary.liked) || [], tr('我喜欢')); }
async function batchDownloadCurrentPlaylist() { await batchDownloadSongs(state.currentPlaylistSongs || [], tr('歌单')); }

// ==================== Search / link ====================
function looksLikeLink(text) {
  const t = String(text || '').trim();
  if (!t) return false;
  const urlMatch = t.match(/https?:\/\/[^\s]+/i);
  const probe = urlMatch ? urlMatch[0] : t;
  if (/^https?:\/\//i.test(probe)) return true;
  if (/^(music\.163\.com|y\.qq\.com|c\.y\.qq\.com|i\.y\.qq\.com|163cn\.tv)\//i.test(probe)) return true;
  if (/[?&](id|songid|songmid|mid)=\w+/i.test(t)) return true;
  if (/^[A-Za-z0-9]{14}$/.test(t)) return true;
  if (/^\d{5,}$/.test(t)) return true;
  return false;
}
function detectLinkPlatform(text) {
  const t = String(text || '');
  if (urlMatchHost(t)) {
    const host = urlMatchHost(t);
    if (/qq\.com$/i.test(host)) return 'qq';
    if (/163\.com$|163cn\.tv$/i.test(host)) return 'ne';
  }
  if (/songmid=|songid=/i.test(t)) return 'qq';
  if (/[?&]mid=/i.test(t)) return 'qq';
  const trimmed = t.trim();
  if (/^[A-Za-z0-9]{14}$/.test(trimmed)) return 'qq';
  if (/^\d{5,}$/.test(trimmed)) return 'ne';
  return '';
}
function urlMatchHost(text) {
  const m = String(text || '').match(/https?:\/\/([^/?#\s]+)/i);
  if (!m) return '';
  return m[1].replace(/^[^@]*@/, '').split(':')[0].toLowerCase();
}
function extractLinkInput(text) {
  const t = String(text || '').trim();
  const url = t.match(/https?:\/\/[^\s]+/i);
  return url ? url[0] : t;
}
function setSearchTypeUi(type) {
  state.searchType = type === 'album' || type === 'artist' ? type : 'song';
  document.querySelectorAll('#searchTypeTabs .tab').forEach(x => x.classList.toggle('active', x.dataset.type === state.searchType));
}
function resetSearchResults() {
  closeSearchDetail();
  state.searchResultsData = null;
  state.lists['searchResults'] = [];
  const out = $('searchResults');
  if (!out) return;
  out.classList.remove('hidden');
  out.className = 'song-list empty-state';
  out.textContent = tr('输入关键词或粘贴歌曲链接开始搜索');
  const status = $('searchStatus');
  if (status) status.textContent = '';
}
function renderSearchCardSkeleton(el, n = 6) {
  if (!el) return;
  el.stopWindow?.();
  el.classList.remove('hidden');
  el.className = 'result-grid skeleton-grid';
  el.innerHTML = Array.from({ length: Math.max(1, n) }, () => `<div class="result-card skeleton-card"><div class="skeleton result-cover"></div><div class="result-info"><div class="skeleton skeleton-line w70"></div><div class="skeleton skeleton-line w45 sm"></div></div></div>`).join('');
}
function renderSearchCards(el, kind, items) {
  el.stopWindow?.();
  const isAlbum = kind === 'album';
  if (!items || !items.length) {
    el.className = 'result-grid empty-state';
    el.textContent = isAlbum ? tr('没有找到相关专辑') : tr('没有找到相关艺术家');
    return;
  }
  el.className = 'result-grid';
  el.innerHTML = items.map((it, i) => {
    const pic = it.pic || '';
    const cover = pic
      ? `<span class="cover-slot result-cover-slot" data-cover-title="${esc(it.name || '')}" data-cover-artist="${esc(it.artist || it.creator || '')}"><img class="cover-art lazy-cover" alt="" data-cover-src="${esc(pic)}" decoding="async"></span>`
      : `<span class="cover-slot result-cover-slot result-cover-fallback" data-cover-title="${esc(it.name || '')}" data-cover-artist="${esc(it.artist || it.creator || '')}" aria-hidden="true">${isAlbum ? '♪' : '♫'}</span>`;
    const meta = isAlbum
      ? [it.artist, it.song_count ? tr('{n} 首', { n: it.song_count }) : '', it.year ? String(it.year) : ''].filter(Boolean).join(' · ')
      : [it.alias, it.song_count ? tr('{n} 首歌曲', { n: it.song_count }) : '', it.album_count ? tr('{n} 张专辑', { n: it.album_count }) : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="result-card ${isAlbum ? 'album-card' : 'artist-card'}" onclick="openSearchCard(${i})" aria-label="${esc(it.name || '')}">
      ${cover}
      <span class="result-info">
        <span class="result-name">${esc(it.name || '')}</span>
        <span class="result-meta">${esc(meta || (isAlbum ? tr('专辑') : tr('艺术家')))}</span>
      </span>
      <span class="result-arrow" aria-hidden="true"><morph-icon data-icon="chevron-right" data-size="18" data-stroke="2"></morph-icon></span>
    </button>`;
  }).join('');
  initMorphIcons(el);
  setupLazyCovers(el);
}

async function doSearch() {
  const kw = $('searchInput').value.trim();
  if (!kw) { toast(tr('请输入搜索关键词'), 'err'); return; }
  if (looksLikeLink(kw)) return parseLink();
  const pTabs = $('searchPlatformTabs'), tTabs = $('searchTypeTabs');
  if (pTabs) pTabs.classList.remove('hidden');
  if (tTabs) tTabs.classList.remove('hidden');
  closeSearchDetail();
  resetSearchPosition();
  const status = $('searchStatus');
  const out = $('searchResults');
  const type = state.searchType || 'song';
  const platform = state.searchPlatform === 'qq' ? 'qq' : 'ne';
  const seq = (doSearch._seq = (doSearch._seq || 0) + 1);
  out.classList.remove('hidden');
  status.textContent = tr('正在搜索…');
  state.searchResultsData = null;
  if (type === 'song') renderSkeleton(out, 'song', 6); else renderSearchCardSkeleton(out, 6);
  try {
    let items, msg;
    if (type === 'song') {
      items = platform === 'qq' ? await invoke('qq_search', { keyword: kw, limit: 30 }) : await invoke('search_songs', { keyword: kw, limit: 30 });
      msg = tr('找到 {n} 首歌曲', { n: items.length });
    } else if (type === 'album') {
      items = platform === 'qq' ? await invoke('qq_search_albums', { keyword: kw, limit: 30 }) : await invoke('search_albums', { keyword: kw, limit: 30 });
      msg = tr('找到 {n} 张专辑', { n: items.length });
    } else {
      items = platform === 'qq' ? await invoke('qq_search_artists', { keyword: kw, limit: 30 }) : await invoke('search_artists', { keyword: kw, limit: 30 });
      msg = tr('找到 {n} 位艺术家', { n: items.length });
    }
    if (seq !== doSearch._seq) return;
    state.searchResultsData = { kind: type, platform, items, keyword: kw };
    if (type === 'song') renderSongs(out, items, tr('没有找到相关歌曲'));
    else renderSearchCards(out, type, items);
    status.textContent = msg;
  } catch (e) {
    if (seq !== doSearch._seq) return;
    status.textContent = '';
    state.searchResultsData = { kind: type, platform, items: [], keyword: kw, error: String(e) };
    renderSongs(out, [], String(e));
    toast(String(e), 'err');
  }
}

async function parseLink() {
  const raw = $('searchInput').value.trim();
  if (!raw) { toast(tr('请粘贴歌曲链接或 ID'), 'err'); return; }
  const detected = detectLinkPlatform(raw);
  const platform = detected || state.searchPlatform || 'ne';
  closeSearchDetail();
  resetSearchPosition();
  const out = $('searchResults');
  out.classList.remove('hidden');
  const status = $('searchStatus');
  const seq = (parseLink._seq = (parseLink._seq || 0) + 1);
  status.textContent = tr('正在解析…');
  state.searchResultsData = null;
  renderSkeleton(out, 'song', 1);
  try {
    const res = await invoke('resolve_link', { platform, input: raw });
    if (seq !== parseLink._seq) return;
    const kind = (res && res.kind) || 'song';
    if (kind === 'song') {
      const song = res;
      if (song.source === 'qq') state.qqSongs.set(song.mid, song); else cacheSong(song);
      state.searchResultsData = { kind: 'song', platform: song.source || platform, items: [song], keyword: raw, link: true };
      $('searchDetail').classList.add('hidden');
      renderSongs(out, [song], '');
      status.textContent = tr('解析成功');
    } else {
      const songs = (res && res.songs) || [];
      for (const s of songs) { if (s.source === 'qq') state.qqSongs.set(s.mid, s); else cacheSong(s); }
      state.searchDetail = { kind, platform: res.source || platform, info: res, songs, loading: false };
      out.classList.add('hidden');
      renderSearchDetail();
      status.textContent = kind === 'playlist'
        ? tr('已解析歌单：{name}', { name: res.name || tr('歌单') })
        : kind === 'album'
          ? tr('已解析专辑：{name}', { name: res.name || tr('专辑') })
          : tr('已解析艺术家：{name}', { name: res.name || tr('艺术家') });
    }
    switchView('search');
    const target = kind === 'song' ? $('searchResults') : $('searchDetail');
    scrollSearchTargetTop(target);
  } catch (e) {
    if (seq !== parseLink._seq) return;
    status.textContent = '';
    $('searchDetail').classList.add('hidden');
    out.classList.remove('hidden');
    renderSongs(out, [], String(e));
    toast(String(e), 'err');
  }
}

async function openSearchCard(idx, data = state.searchResultsData) {
  if (!data || (data.kind !== 'album' && data.kind !== 'artist')) return;
  const it = data.items && data.items[Number(idx)];
  if (!it) return;
  const kind = data.kind, platform = data.platform;
  const detail = { kind, platform, info: it, songs: [], loading: true };
  saveBrowsePosition();
  state.searchDetail = detail;
  $('searchResults').classList.add('hidden');
  renderSearchDetail();
  const listEl = $('searchDetailList');
  renderSkeleton(listEl, 'song', 6);
  scrollSearchTargetTop($('searchDetail'));
  try {
    let res;
    if (kind === 'album') {
      res = platform === 'qq' ? await invoke('qq_album_detail', { mid: it.mid }) : await invoke('album_detail', { id: it.id });
    } else {
      res = platform === 'qq' ? await invoke('qq_artist_detail', { mid: it.mid }) : await invoke('artist_detail', { id: it.id });
    }
    if (state.searchDetail !== detail) return;
    const songs = (res && res.songs) || [];
    for (const s of songs) { if (s.source === 'qq') state.qqSongs.set(s.mid, s); else cacheSong(s); }
    detail.songs = songs;
    detail.info = Object.assign({}, it, res || {}, {
      pic: (res && res.pic) || it.pic || '',
      name: (res && res.name) || it.name || '',
      artist: (res && res.artist) || it.artist || '',
      alias: (res && res.alias) || it.alias || '',
      year: (res && res.year) || it.year || 0,
      album_count: (res && res.album_count) || it.album_count || 0,
      song_count: songs.length || (res && res.song_count) || it.song_count || 0,
    });
    detail.loading = false;
    renderSearchDetail();
  } catch (e) {
    if (state.searchDetail !== detail) return;
    detail.loading = false;
    detail.error = String(e);
    renderSearchDetail();
    toast(String(e), 'err');
  }
}

function renderSearchDetail() {
  const d = state.searchDetail;
  const panel = $('searchDetail'), listEl = $('searchDetailList');
  if (!panel || !listEl) return;
  if (!d) {
    panel.classList.add('hidden');
    const out = $('searchResults'); if (out) out.classList.remove('hidden');
    return;
  }
  panel.classList.remove('hidden');
  const it = d.info || {};
  const isAlbum = d.kind === 'album';
  const isPlaylist = d.kind === 'playlist';
  $('searchDetailTitle').textContent = it.name || (isAlbum ? tr('专辑') : isPlaylist ? tr('歌单') : tr('艺术家'));
  const cover = $('searchDetailCover'), coverSlot = $('searchDetailCoverSlot');
  if (cover && coverSlot) {
    cover.onload = null; cover.onerror = null;
    coverSlot.classList.remove('has-cover');
    if (it.pic) {
      coverSlot.style.display = '';
      cover.onload = () => { coverSlot.classList.add('has-cover'); rememberCoverAspect(it.pic, cover); };
      cover.onerror = () => coverSlot.classList.remove('has-cover');
      cover.src = it.pic;
      if (cover.complete && cover.naturalWidth > 0) { coverSlot.classList.add('has-cover'); rememberCoverAspect(it.pic, cover); }
    } else {
      cover.removeAttribute('src');
      coverSlot.style.display = 'none';
    }
  }
  const metaBits = [];
  if (isPlaylist) {
    if (it.creator || it.artist) metaBits.push(tr('创建者：{name}', { name: it.creator || it.artist }));
    if (it.song_count) metaBits.push(tr('共 {n} 首', { n: it.song_count }));
  } else if (d.kind === 'song') {
    metaBits.push(it.artist, it.album);
  } else if (isAlbum) {
    if (it.artist) metaBits.push(tr('艺术家：{name}', { name: it.artist }));
    if (it.year) metaBits.push(tr('发行年份：{year}', { year: it.year }));
    if (it.song_count) metaBits.push(tr('共 {n} 首', { n: it.song_count }));
    if (it.company) metaBits.push(it.company);
  } else {
    if (it.alias) metaBits.push(it.alias);
    if (it.song_count) metaBits.push(tr('共 {n} 首歌曲', { n: it.song_count }));
    if (it.album_count) metaBits.push(tr('{n} 张专辑', { n: it.album_count }));
  }
  $('searchDetailMeta').textContent = metaBits.join(' · ');
  const desc = $('searchDetailDesc');
  if (desc) { desc.textContent = it.description || ''; desc.classList.toggle('hidden', !it.description); }
  const btn = $('searchDetailBatchBtn');
  if (btn) { btn.disabled = !!d.loading || !d.songs || !d.songs.length; }
  if (d.error) {
    listEl.stopWindow?.();
    state.lists['searchDetailList'] = [];
    listEl.className = 'song-list empty-state';
    listEl.textContent = d.error;
    return;
  }
  if (d.loading) return;
  renderSongs(listEl, d.songs, tr('暂无可下载歌曲'));
}
function resetSearchPosition() {
  delete state.viewScroll.search;
  delete state.viewScroll.searchDetail;
  if (state.view === 'search') restoreBrowsePosition();
}
function closeSearchDetail() {
  detailTrail.length = 0;
  const returning = !!state.searchDetail;
  state.searchDetail = null;
  const panel = $('searchDetail'); if (panel) panel.classList.add('hidden');
  const out = $('searchResults'); if (out) out.classList.remove('hidden');
  if (returning && state.view === 'search') restoreBrowsePosition();
}
// Put the top of a search result panel (parsed playlist / album / artist) at the
// top of the scroll container.  Centering a tall panel scrolled deep into the
// song list and looked like the playlist jumped to its bottom.
function scrollSearchTargetTop(target) {
  if (!target || state.view !== 'search') return;
  const main = document.querySelector('.main');
  if (!main) return;
  const top = target.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop - 12;
  main.scrollTop = Math.max(0, top);
}
function batchDownloadSearchDetail() {
  const d = state.searchDetail;
  if (!d || !d.songs || !d.songs.length) { toast(tr('没有可下载的歌曲'), 'err'); return; }
  const label = (d.info && d.info.name) || (d.kind === 'album' ? tr('专辑') : d.kind === 'playlist' ? tr('歌单') : tr('艺术家'));
  batchDownloadSongs(d.songs, label);
}

// ==================== Download ====================
const DOWNLOAD_CONCURRENCY = 3;
const DOWNLOAD_HISTORY_KEY = 'musichub.downloadHistory.v1';
const TASK_ICONS = {
  pause: '<morph-icon data-icon="pause" data-size="15" data-stroke="2"></morph-icon>',
  play: '<morph-icon data-icon="play" data-size="15" data-stroke="2"></morph-icon>',
  x: '<morph-icon data-icon="x" data-size="16" data-stroke="2"></morph-icon>',
  trash: '<morph-icon data-icon="trash-2" data-size="16" data-stroke="2"></morph-icon>',
  alert: '<morph-icon data-icon="circle-alert" data-size="15" data-stroke="2"></morph-icon>',
  check: '<morph-icon data-icon="circle-check" data-size="14" data-stroke="2"></morph-icon>',
  retry: '<morph-icon data-icon="rotate-cw" data-size="14" data-stroke="2"></morph-icon>',
};

function showDownloadDoneToast(song, res, batch) {
  const name = song.name || song.title || tr('未知歌曲');
  const folder = res && res.path ? String(res.path).replace(/[\\/][^\\/]*$/, '') : '';
  if (res && res.dir_fallback) {
    toast(tr('下载完成：{name}（原下载目录无效，已自动回退）', { name }), 'ok');
  } else if (folder && !batch) {
    toast(tr('下载完成：{name}（已保存到 {path}）', { name, path: folder }), 'ok');
  } else {
    toast(tr('下载完成：{name}', { name }), 'ok');
  }
}

function loadDownloadHistory() {
  if (state.tasksLoaded) return;
  state.tasksLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(DOWNLOAD_HISTORY_KEY) || '[]');
    if (!Array.isArray(raw)) return;
    const seen = new Set();
    for (const h of raw) {
      if (!h || !h.key || !h.title || seen.has(h.key)) continue;
      seen.add(h.key);
      const size = Number(h.size) || 0;
      state.tasks.push({
        key: h.key, source: h.source === 'qq' ? 'qq' : 'ne', songId: Number(h.songId) || 0, mid: h.mid || '',
        title: h.title, artist: h.artist || '', status: 'done', paused: false, cancelRequested: false,
        percent: 100, received: size, total: size, speed: 0, eta: 0,
        stage: '', retryMsg: '', msg: h.msg || '', path: h.path || '', label: h.label || '', size,
        warning: h.warning || '', degraded: !!h.degraded, batchId: '', batchLabel: '', number: null,
        completedAt: Number(h.completedAt) || Date.now(), createdAt: Number(h.completedAt) || Date.now(), order: 0, history: true,
      });
    }
  } catch (_) {}
}
function persistDownloadHistory() {
  try {
    const done = state.tasks.filter(t => t.status === 'done').sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0)).slice(0, 300)
      .map(t => ({ key: t.key, source: t.source, songId: t.songId || 0, mid: t.mid || '', title: t.title, artist: t.artist || '', path: t.path || '', label: t.label || '', size: t.size || 0, warning: t.warning || '', degraded: !!t.degraded, msg: t.msg || '', completedAt: t.completedAt || 0 }));
    localStorage.setItem(DOWNLOAD_HISTORY_KEY, JSON.stringify(done));
  } catch (_) {}
}
const CONVERT_HISTORY_KEY = 'musichub.convertHistory.v1';
function loadConvertHistory() {
  try {
    const raw = JSON.parse(localStorage.getItem(CONVERT_HISTORY_KEY) || '[]');
    if (Array.isArray(raw)) {
      state.convert.history = raw.filter(h => h && h.id && h.name && (h.type === 'convert' || h.type === 'repair')).slice(0, 300);
    }
  } catch (_) { state.convert.history = []; }
}
function persistConvertHistory() {
  try { localStorage.setItem(CONVERT_HISTORY_KEY, JSON.stringify((state.convert.history || []).slice(0, 300))); } catch (_) {}
}
function findDoneTask(source, songId, mid) {
  if (source === 'qq') return state.tasks.find(t => t.status === 'done' && t.source === 'qq' && !!t.mid && t.mid === mid);
  return state.tasks.find(t => t.status === 'done' && t.source !== 'qq' && Number(t.songId) === Number(songId) && Number(songId) > 0);
}
function dropTask(task) {
  const i = state.tasks.indexOf(task);
  if (i >= 0) state.tasks.splice(i, 1);
  const qi = state.downloadQueue.indexOf(task.key);
  if (qi >= 0) state.downloadQueue.splice(qi, 1);
}
function resolveTask(task, result) {
  const r = task && task._resolve;
  if (task) task._resolve = null;
  if (r) r(result);
}
function enqueueSongTask(song, opts = {}) {
  const source = song && song.source === 'qq' ? 'qq' : 'ne';
  const songId = source === 'ne' ? (Number(song && song.id) || 0) : 0;
  const mid = source === 'qq' ? String((song && song.mid) || '') : '';
  if ((source === 'qq' && !mid) || (source === 'ne' && !songId)) { toast(tr('无效的歌曲'), 'err'); return null; }
  state.taskbarOrder.download = Date.now();
  state.suppressFlash.download = false;
  if (state.downloadQueuePaused) resumeDownloadsInternal();
  const already = findDoneTask(source, songId, mid);
  const order = ++taskSeq;
  const task = {
    key: `t${Date.now()}-${order}-${source}`, source, songId, mid,
    title: (song && song.name) || (source === 'qq' ? tr('QQ 歌曲 {mid}', { mid }) : tr('歌曲 {id}', { id: songId })),
    artist: (song && song.artist) || '',
    status: already ? 'confirm' : 'queued',
    paused: false, pausedByQueue: false, cancelRequested: false,
    percent: 0, received: 0, total: 0, speed: 0, eta: 0,
    stage: '', retryMsg: '', msg: '',
    path: '', label: '', size: 0, warning: '', degraded: false,
    prevPath: already ? (already.path || '') : '',
    batchId: opts.batchId || '', batchLabel: opts.batchLabel || '',
    settingsSnapshot: opts.settingsSnapshot || currentSettingsSnapshot(),
    number: (Number.isInteger(opts.number) ? opts.number : null),
    completedAt: 0, createdAt: Date.now(), order,
  };
  task._promise = new Promise((resolve) => { task._resolve = resolve; });
  state.tasks.unshift(task);
  if (already) {
    if (!state.confirmGroup) state.confirmGroup = { keys: [] };
    state.confirmGroup.keys.push(task.key);
  } else {
    state.downloadQueue.push(task.key);
  }
  renderTasks();
  if (!already) pumpDownloadQueue();
  return task;
}
function confirmReDownload(key) {
  const task = state.tasks.find(t => t.key === key);
  if (!task || task.status !== 'confirm') return;
  state.taskbarOrder.download = Date.now();
  state.suppressFlash.download = false;
  if (state.downloadQueuePaused) resumeDownloadsInternal();
  task.status = 'queued'; task.paused = false; task.pausedByQueue = false; task.createdAt = Date.now(); task.order = ++taskSeq;
  if (state.confirmGroup) state.confirmGroup.keys = state.confirmGroup.keys.filter(k => k !== key);
  if (!state.downloadQueue.includes(key)) state.downloadQueue.push(key);
  renderTasks();
  pumpDownloadQueue();
}
function activeDownloadCount() {
  return state.tasks.filter(t => t.status === 'running' || t.status === 'queued').length;
}
function downloadRemainingCount() {
  return state.tasks.filter(t => t.status === 'running' || t.status === 'queued' || t.status === 'confirm').length;
}
function downloadsPausedState() {
  return state.downloadQueuePaused && state.tasks.some(t => t.status === 'running' || t.status === 'queued');
}
function downloadActivelyRunning() {
  return state.tasks.some(t => t.status === 'running' && !t.paused && !t.cancelRequested)
    || (!state.downloadQueuePaused && state.tasks.some(t => t.status === 'queued'));
}
async function pauseDownloadsInternal() {
  state.downloadQueuePaused = true;
  for (const t of state.tasks) {
    if (t.status === 'running' && !t.paused) {
      t.paused = true; t.pausedByQueue = true; t.retryMsg = tr('正在暂停…'); t.speed = 0; t.eta = 0;
      try { await invoke('pause_download', { taskKey: t.key, paused: true }); } catch (_) {}
    }
  }
  renderTasks();
}
function resumeDownloadsInternal() {
  state.downloadQueuePaused = false;
  for (const t of state.tasks) {
    if (t.status === 'running' && t.pausedByQueue) {
      t.pausedByQueue = false; t.paused = false; t.retryMsg = tr('正在继续…');
      try { invoke('pause_download', { taskKey: t.key, paused: false }).catch(() => {}); } catch (_) {}
    }
  }
  renderTasks();
  pumpDownloadQueue();
}
async function togglePauseDownloads() {
  if (!downloadRemainingCount()) return;
  if (downloadsPausedState()) resumeDownloadsInternal();
  else await pauseDownloadsInternal();
}
async function stopDownloadsInternal() {
  const hasRunning = state.tasks.some(t => t.status === 'running');
  const hasQueued = state.tasks.some(t => t.status === 'queued');
  if (!hasRunning && !hasQueued) return;
  if (state.confirmGroup) state.confirmGroup = null;
  state.suppressFlash.download = true;
  for (const t of state.tasks) {
    if (t.status === 'running') {
      t.cancelRequested = true; t.retryMsg = tr('正在取消…'); t.speed = 0; t.eta = 0;
      t.pausedByQueue = false;
      if (t.paused) {
        t.paused = false;
        try { invoke('pause_download', { taskKey: t.key, paused: false }).catch(() => {}); } catch (_) {}
      }
      invoke('cancel_download', { taskKey: t.key }).catch(() => {});
    }
  }
  // Pending queued downloads stay in the list, held paused, so the user can
  // resume them later or clear the list.
  state.downloadQueuePaused = hasQueued;
  renderTasks();
}
async function stopDownloadsWithConfirm() {
  const running = state.tasks.filter(t => t.status === 'running').length;
  const queued = state.tasks.filter(t => t.status === 'queued').length;
  if (!running && !queued) return;
  const ok = await askConfirm(tr('确定要结束当前下载任务吗？正在下载的任务将被取消，未开始的任务会保留在列表中。'), tr('结束任务'));
  if (!ok) return;
  await stopDownloadsInternal();
}
async function clearDownloadsWithConfirm() {
  if (!state.tasks.some(t => t.status !== 'done')) return;
  if (downloadActivelyRunning()) return;
  const ok = await askConfirm(tr('确定要清空未完成的下载列表吗？'), tr('清空列表'));
  if (!ok) return;
  await clearActiveTasks();
}
function renderDownloadNav() {
  const nav = $('navDownloads'), text = $('navDownloadsText'), icon = $('navDownloadsIcon');
  if (!nav || !text) return;
  const dCount = downloadRemainingCount();
  const c = state.convert;
  const cCount = c.running && c.action === 'convert' ? Math.max(1, toolsRemainingCount()) : 0;
  const rCount = c.running && (c.action === 'repair' || c.action === 'fill') ? Math.max(1, toolsRemainingCount()) : 0;
  const total = dCount + cCount + rCount;
  const kinds = (dCount > 0 ? 1 : 0) + (cCount > 0 ? 1 : 0) + (rCount > 0 ? 1 : 0);
  nav.classList.remove('is-downloading');
  nav.classList.toggle('is-converting', total > 0);
  if (icon) { icon.dataset.icon = 'save'; setMorphIcon(icon, 'save', false); }
  if (total > 0) {
    if (kinds === 1) text.textContent = tr('剩余 {n} 首', { n: dCount || cCount || rCount });
    else text.textContent = tr('剩余 {d}/{c}/{r}', { d: dCount, c: cCount, r: rCount });
    const parts = [];
    if (dCount) parts.push(tr('下载 {n} 首', { n: dCount }));
    if (cCount) parts.push(tr('转码 {n} 项', { n: cCount }));
    if (rCount) parts.push(tr('补全 {n} 项', { n: rCount }));
    nav.title = parts.join(' · ');
  } else {
    text.textContent = tr('任务');
    nav.title = tr('任务');
  }
}
function runningTaskCount() { return state.tasks.filter(t => t.status === 'running').length; }
function pumpDownloadQueue() {
  if (state.downloadQueuePaused) { renderDownloadNav(); return; }
  while (runningTaskCount() < DOWNLOAD_CONCURRENCY) {
    let task = null;
    while (state.downloadQueue.length) {
      const k = state.downloadQueue.shift();
      const t = state.tasks.find(x => x.key === k);
      if (t && t.status === 'queued') { task = t; break; }
    }
    if (!task) break;
    runDownloadTask(task);
  }
  renderDownloadNav();
}
async function runDownloadTask(task) {
  if (!task || task.status !== 'queued') return;
  task.status = 'running'; task.paused = false; task.pausedByQueue = false; task.cancelRequested = false; task.stage = 'preparing'; task.retryMsg = ''; task.speed = 0; task.eta = 0; task.percent = 0; task.received = 0; task.total = 0;
  task.startedAt = Date.now();
  renderTasks();
  let result;
  try {
    const args = { taskKey: task.key };
    const snap = task.settingsSnapshot || currentSettingsSnapshot();
    if (snap && snap.auto_number && Number.isInteger(task.number)) args.number = task.number;
    if (task.settingsSnapshot) args.settings = task.settingsSnapshot;
    let res;
    if (task.source === 'qq') { args.mid = task.mid; res = await invoke('qq_download', args); }
    else { args.songId = task.songId; res = await invoke('download_song', args); }
    state.suppressFlash.download = false;
    task.status = 'done'; task.percent = 100; task.paused = false; task.cancelRequested = false; task.speed = 0; task.eta = 0; task.stage = ''; task.retryMsg = ''; task.error = '';
    task.size = Number(res.size) || task.size || 0;
    task.received = task.size || task.received; task.total = task.size || task.total;
    task.label = res.label || res.quality || res.level || '';
    task.warning = res.warning || ''; task.degraded = !!res.degraded;
    task.transcoded = !!res.transcoded; task.format = res.format || '';
    task.path = res.path || ''; task.completedAt = Date.now(); task.history = false;
    task.msg = `${trQuality(task.label)}${task.degraded ? tr('（已自动降级）') : ''}${task.transcoded ? tr(' · 已转换为兼容格式') : ''} · ${fmtBytes(task.size)}${task.warning ? ' · ' + task.warning : ''}`;
    persistDownloadHistory();
    showDownloadDoneToast(task, res, !!task.batchId);
    result = { ok: true, res };
  } catch (e) {
    const msg = String(e);
    const cancelled = task.cancelRequested || msg.includes('已取消下载');
    if (cancelled) {
      dropTask(task);
      result = { ok: false, cancelled: true };
    } else {
      state.suppressFlash.download = false;
      task.status = 'error'; task.paused = false; task.pausedByQueue = false; task.speed = 0; task.eta = 0; task.stage = ''; task.retryMsg = ''; task.msg = msg; task.error = msg;
      result = { ok: false, error: msg, diskFull: msg.includes('磁盘空间不足') };
      flashTaskbar();
      if (!task.batchId) {
        toast(tr('下载失败：{name} · {msg}', { name: task.title, msg }), 'err');
        showDownloadErrorSummary(tr('下载失败'), tr('该歌曲暂时无法下载，错误信息如下：'), [{ name: task.title, artist: task.artist || '', error: msg }]);
      }
    }
  }
  if (state.openTaskActions === task.key) state.openTaskActions = '';
  resolveTask(task, result);
  renderTasks();
  pumpDownloadQueue();
}
async function downloadSong(songId, opts = {}) {
  const song = state.songs.get(songId) || { id: songId, name: tr('歌曲 {id}', { id: songId }), artist: '' };
  return enqueueSingleDownload(song, opts);
}
async function enqueueSingleDownload(song, opts = {}) {
  const source = song && song.source === 'qq' ? 'qq' : 'ne';
  const busy = state.tasks.find(t => (t.status === 'queued' || t.status === 'running') && t.source === source && (source === 'qq' ? t.mid === song.mid : Number(t.songId) === Number(song.id)));
  if (busy) { toast(tr('该歌曲正在下载中，请稍候'), 'err'); return { ok: false, duplicate: true }; }
  const pending = state.tasks.find(t => t.status === 'confirm' && t.source === source && (source === 'qq' ? t.mid === song.mid : Number(t.songId) === Number(song.id)));
  if (pending) {
    toast(tr('该歌曲已经下载过，请在「下载」中确认是否再次下载'));
    switchView('downloads');
    switchTaskTab('download');
    return { ok: false, pendingConfirm: true };
  }
  const t = enqueueSongTask(song, { batchId: '', number: null });
  if (!t) return { ok: false, duplicate: true };
  if (t.status === 'confirm') {
    toast(tr('《{name}》已经下载过，请在「下载」中确认是否再次下载', { name: t.title }));
    switchView('downloads');
    switchTaskTab('download');
  } else {
    toast(tr('开始下载：{name}', { name: t.title }));
  }
  return t._promise;
}
async function togglePauseTask(key) {
  const task = state.tasks.find(t => t.key === key);
  if (!task || task.status !== 'running') return;
  const next = !task.paused;
  task.paused = next;
  task.pausedByQueue = false;
  task.retryMsg = next ? tr('正在暂停…') : tr('正在继续…');
  if (next) { task.speed = 0; task.eta = 0; }
  renderTasks();
  try {
    const res = await invoke('pause_download', { taskKey: key, paused: next });
    if ((!res || !res.ok) && task.status === 'running' && task.paused === next) {
      task.paused = !next; task.retryMsg = ''; renderTasks();
    }
  } catch (e) {
    if (task.status === 'running' && task.paused === next) { task.paused = !next; task.retryMsg = ''; renderTasks(); toast(String(e), 'err'); }
  }
}
async function cancelTask(key) {
  const task = state.tasks.find(t => t.key === key);
  if (!task) return;
  if (state.openTaskActions === key) state.openTaskActions = '';
  if (task.status === 'done') return;
  if (task.status === 'running') {
    state.suppressFlash.download = true;
    task.cancelRequested = true; task.pausedByQueue = false; task.retryMsg = tr('正在取消…'); task.speed = 0; task.eta = 0;
    if (task.paused) {
      task.paused = false;
      try { invoke('pause_download', { taskKey: key, paused: false }).catch(() => {}); } catch (_) {}
    }
    renderTasks();
    try {
      const res = await invoke('cancel_download', { taskKey: key });
      if ((!res || !res.ok) && task.status === 'running') {
        task.cancelRequested = false; task.retryMsg = ''; renderTasks();
      }
    } catch (_) {
      if (task.status === 'running') { task.cancelRequested = false; task.retryMsg = ''; renderTasks(); }
    }
    return;
  }
  // queued / confirm / error tasks are removed immediately
  state.suppressFlash.download = true;
  dropTask(task);
  if (state.confirmGroup) state.confirmGroup.keys = state.confirmGroup.keys.filter(k => k !== key);
  resolveTask(task, { ok: false, cancelled: true });
  renderTasks();
  pumpDownloadQueue();
}
function retryTask(key) {
  const task = state.tasks.find(t => t.key === key);
  if (!task || task.status !== 'error') return;
  state.taskbarOrder.download = Date.now();
  state.suppressFlash.download = false;
  if (state.downloadQueuePaused) resumeDownloadsInternal();
  task.status = 'queued'; task.msg = ''; task.error = ''; task.percent = 0; task.received = 0; task.total = 0; task.speed = 0; task.eta = 0; task.retryMsg = ''; task.paused = false; task.cancelRequested = false; task.createdAt = Date.now(); task.order = ++taskSeq;
  task._promise = new Promise((resolve) => { task._resolve = resolve; });
  if (!state.downloadQueue.includes(key)) state.downloadQueue.push(key);
  renderTasks();
  pumpDownloadQueue();
}
async function deleteTaskFileIfNeeded(task) {
  if (!(state.settings && state.settings.delete_file_on_record_remove !== false)) return true;
  if (!task || !task.path) return true;
  try { await invoke('delete_download_file', { path: task.path }); return true; }
  catch (e) { toast(tr('删除歌曲文件失败：{err}', { err: String(e) }), 'err'); return false; }
}
async function removeTask(key) {
  const task = state.tasks.find(t => t.key === key);
  if (!task || task.status !== 'done') return;
  const delFile = !!(state.settings && state.settings.delete_file_on_record_remove !== false && task.path);
  if (!(await deleteTaskFileIfNeeded(task))) return;
  dropTask(task);
  if (state.openTaskActions === key) state.openTaskActions = '';
  persistDownloadHistory();
  renderTasks();
  toast(delFile ? tr('已删除记录与歌曲文件：{name}', { name: task.title }) : tr('已从下载列表移除：{name}', { name: task.title }));
}
function switchTaskTab(tab) {
  if (state.view === 'downloads') saveBrowsePosition();
  state.taskTab = ['download', 'convert', 'repair', 'done'].includes(tab) ? tab : 'download';
  if (state.taskTab === 'convert' || state.taskTab === 'repair') state.convert.mode = state.taskTab;
  state.openTaskActions = '';
  renderTasks();
  if (state.taskTab === 'convert' || state.taskTab === 'repair') renderConvertPage();
  if (state.view === 'downloads') restoreBrowsePosition();
}
async function clearActiveTasks() {
  const active = state.tasks.filter(t => t.status !== 'done');
  if (!active.length) return;
  state.downloadQueue = [];
  if (state.confirmGroup) state.confirmGroup = null;
  state.suppressFlash.download = true;
  state.downloadQueuePaused = false;
  const keepDone = state.tasks.filter(t => t.status === 'done');
  const keepRunning = [];
  for (const t of active) {
    if (t.status === 'running') {
      t.cancelRequested = true; t.paused = false; t.pausedByQueue = false; t.retryMsg = tr('正在取消…'); t.speed = 0; t.eta = 0;
      keepRunning.push(t);
      invoke('pause_download', { taskKey: t.key, paused: false }).catch(() => {});
      invoke('cancel_download', { taskKey: t.key }).catch(() => {});
    } else {
      resolveTask(t, { ok: false, cancelled: true });
    }
  }
  state.tasks = keepDone.concat(keepRunning);
  state.openTaskActions = '';
  renderTasks();
  renderDownloadNav();
}
async function clearCompletedTasks() {
  const done = state.tasks.filter(t => t.status === 'done');
  const hist = (state.convert.history || []).slice();
  if (!done.length && !hist.length) return;
  const delFile = !(state.settings && state.settings.delete_file_on_record_remove === false);
  const anyPaths = done.some(t => !!t.path) || hist.some(h => !!h.path && !h.metaOnly);
  if (delFile && anyPaths) {
    const ok = await askConfirm(tr('将清空 {n} 条已完成任务记录，并同时删除对应音频文件（不会删除歌词文件；仅写入歌曲 ID 的记录不会删除原文件），确定继续吗？', { n: done.length + hist.length }), tr('清空已完成'));
    if (!ok) return;
  }
  let removed = 0, failed = 0;
  for (const t of done) {
    if (delFile && t.path) {
      try { await invoke('delete_download_file', { path: t.path }); }
      catch (_) { failed++; continue; }
    }
    dropTask(t);
    removed++;
  }
  const keepHist = [];
  for (const h of hist) {
    if (delFile && h.path && !h.metaOnly) {
      try { await invoke('delete_download_file', { path: h.path }); }
      catch (_) { failed++; keepHist.push(h); continue; }
    }
    removed++;
  }
  state.convert.history = keepHist;
  persistConvertHistory();
  if (state.openTaskActions) state.openTaskActions = '';
  persistDownloadHistory();
  renderTasks();
  if (failed) toast(tr('已清空 {ok} 条，{failed} 条因文件删除失败已保留', { ok: removed, failed }), 'err');
  else toast(tr('已清空已完成任务'));
}
async function removeConvertHistory(id) {
  const h = (state.convert.history || []).find(x => String(x.id) === String(id));
  if (!h) return;
  // "补全歌曲ID" (metaOnly) only wrote a tag into the original file, so the
  // original audio file must never be deleted together with its record.
  const delFile = !h.metaOnly && !(state.settings && state.settings.delete_file_on_record_remove === false) && !!h.path;
  if (delFile) {
    try { await invoke('delete_download_file', { path: h.path }); }
    catch (e) { toast(tr('删除歌曲文件失败：{err}', { err: String(e) }), 'err'); return; }
  }
  state.convert.history = (state.convert.history || []).filter(x => String(x.id) !== String(id));
  persistConvertHistory();
  renderTasks();
  toast(delFile ? tr('已删除记录与歌曲文件：{name}', { name: h.name || '' }) : tr('已从已完成任务移除：{name}', { name: h.name || '' }));
}
async function clearCurrentTaskTab() {
  if (state.taskTab === 'done') return clearCompletedTasks();
  return undefined;
}
function onTaskCardClick(event, key) {
  if (event && event.target && event.target.closest && event.target.closest('button')) return;
  if (!(lastPointerType === 'touch' || isTouchUi())) return;
  state.openTaskActions = state.openTaskActions === key ? '' : key;
  renderTasks();
}
function renderActiveTaskCard(t) {
  const open = state.openTaskActions === t.key;
  const confirm = t.status === 'confirm';
  const running = t.status === 'running';
  const queued = t.status === 'queued';
  const error = t.status === 'error';
  const paused = running && t.paused;
  const cls = `task-card ${t.status}${open ? ' actions-open' : ''}${paused ? ' paused' : ''}${t.cancelRequested ? ' cancelling' : ''}`;
  let info = '';
  if (confirm) {
    info = `<div class="task-confirm-msg">${TASK_ICONS.alert}<span>${tr('该歌曲已经下载过，是否再次下载？')}</span>${t.prevPath ? `<span class="task-prev-path">${esc(t.prevPath)}</span>` : ''}</div>`;
  } else if (error) {
    info = `<div class="task-msg err">${esc(t.msg || tr('下载失败'))}</div>`;
  } else if (queued) {
    info = `<div class="task-msg">${tr('排队等待下载…')}</div>`;
  } else if (running) {
    const prog = (t.total || t.received) ? `${fmtBytesCompact(t.received)}/${t.total ? fmtBytesCompact(t.total) : '?'}` : '';
    const bits = [];
    if (prog) bits.push(`<span class="task-bytes">${prog}</span>`);
    if (t.cancelRequested) bits.push(`<span class="task-state">${tr('正在取消…')}</span>`);
    else if (paused) bits.push(`<span class="task-state paused">${t.retryMsg || tr('已暂停')}</span>`);
    else if (t.retryMsg) bits.push(`<span class="task-state retry">${esc(t.retryMsg)}</span>`);
    else {
      if (t.speed > 0) bits.push(`<span class="task-speed">${fmtSpeed(t.speed)}</span>`);
      if (t.eta > 0) bits.push(`<span class="task-eta">${tr('剩余 {time}', { time: fmtEta(t.eta) })}</span>`);
      if (!prog && !t.speed) bits.push(`<span class="task-state">${tr('正在获取下载链接…')}</span>`);
    }
    info = `<div class="task-metrics">${bits.join('')}</div>`;
  }
  const pct = error ? 0 : Math.max(0, Math.min(100, Math.round(t.percent || 0)));
  const pctText = confirm ? tr('待确认') : queued ? tr('排队中') : error ? tr('失败') : paused ? tr('已暂停') : `${pct}%`;
  let actions = '';
  if (running) {
    const pTitle = t.paused ? tr('继续') : tr('暂停');
    actions += `<button type="button" class="task-action-btn task-pause-btn${t.paused ? ' active' : ''}" onclick="event.stopPropagation();togglePauseTask('${esc(t.key)}')" title="${pTitle}" aria-label="${pTitle}" ${t.cancelRequested ? 'disabled' : ''}>${t.paused ? TASK_ICONS.play : TASK_ICONS.pause}</button>`;
  }
  actions += `<button type="button" class="task-action-btn task-cancel-btn" onclick="event.stopPropagation();cancelTask('${esc(t.key)}')" title="${tr('取消')}" aria-label="${tr('取消')}">${TASK_ICONS.x}</button>`;
  const confirmBtn = confirm ? `<button type="button" class="btn btn-warn btn-sm task-confirm-btn" title="${tr('确认下载')}" aria-label="${tr('确认下载')}" onclick="event.stopPropagation();confirmReDownload('${esc(t.key)}')"><morph-icon data-icon="download"></morph-icon></button>` : '';
  const retryBtn = error ? `<button type="button" class="btn btn-ghost btn-sm task-retry-btn" onclick="event.stopPropagation();retryTask('${esc(t.key)}')">${TASK_ICONS.retry}<span>${tr('重试')}</span></button>` : '';
  const bar = (confirm || error) ? '' : `<div class="progress"><i style="width:${queued ? 0 : pct}%"></i></div>`;
  return `<div class="${cls}" data-task-key="${esc(t.key)}" onclick="onTaskCardClick(event,'${esc(t.key)}')">
    <div class="task-row">
      <div class="task-main">
        <div class="task-title"><span class="task-title-text">${esc(t.title)}</span>${t.artist ? `<span class="task-artist">${esc(t.artist)}</span>` : ''}</div>
        ${info}
      </div>
      <div class="task-right">
        <span class="task-pct">${pctText}</span>
        ${confirmBtn}${retryBtn}
        <span class="task-actions">${actions}</span>
      </div>
    </div>
    ${bar}
  </div>`;
}
function renderDoneTaskCard(t) {
  const open = state.openTaskActions === t.key;
  const folder = t.path ? String(t.path).replace(/[\\/][^\\/]*$/, '') : '';
  const openBtn = folder ? `<button type="button" class="task-link" onclick="event.stopPropagation();openFolderPath(this.dataset.folder)" data-folder="${esc(folder)}">${tr('打开文件夹')}</button>` : '';
  const when = fmtDateTime(t.completedAt);
  const msg = t.msg || `${trQuality(t.label || '')}${t.size ? ' · ' + fmtBytes(t.size) : ''}`;
  return `<div class="task-card done${open ? ' actions-open' : ''}" data-task-key="${esc(t.key)}" onclick="onTaskCardClick(event,'${esc(t.key)}')">
    <div class="task-row">
      <div class="task-main">
        <div class="task-title"><span class="task-title-text">${esc(t.title)}</span><span class="task-type-badge download"><morph-icon data-icon="download" data-size="11" data-stroke="2"></morph-icon><span>${esc(tr('下载'))}</span></span>${t.artist ? `<span class="task-artist">${esc(t.artist)}</span>` : ''}</div>
        <div class="task-msg">${esc(msg)}</div>
        <div class="task-path">${t.path ? `<span class="task-path-text">${esc(t.path)}</span>` : ''}${openBtn}${when ? `<span class="task-when">${esc(when)}</span>` : ''}</div>
      </div>
      <div class="task-right">
        <span class="task-done-badge">${TASK_ICONS.check}<span>${tr('已下载')}</span></span>
        <span class="task-actions">
          <button type="button" class="task-action-btn task-trash-btn" onclick="event.stopPropagation();removeTask('${esc(t.key)}')" title="${tr('移出列表')}" aria-label="${tr('移出列表')}">${TASK_ICONS.trash}</button>
        </span>
      </div>
    </div>
  </div>`;
}
let tasksRenderTimer = null;
function scheduleRenderTasks() {
  if (state.taskHoldRender) { state.taskRenderPending = true; return; }
  if (tasksRenderTimer) return;
  tasksRenderTimer = setTimeout(() => {
    tasksRenderTimer = null;
    if (state.taskHoldRender) { state.taskRenderPending = true; return; }
    renderTasks();
  }, 90);
}
function renderTasks() {
  const activeEl = $('downloadActiveList'), doneEl = $('completedTaskList');
  if (!activeEl || !doneEl) return;
  if (state.openTaskActions && !state.tasks.some(t => t.key === state.openTaskActions)) state.openTaskActions = '';
  const active = state.tasks.filter(t => t.status !== 'done').sort((a, b) => (a.order || 0) - (b.order || 0));
  const done = state.tasks.filter(t => t.status === 'done').sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const running = active.filter(t => t.status === 'running').length;
  const queued = active.filter(t => t.status === 'queued').length;
  const confirming = active.filter(t => t.status === 'confirm').length;
  const failed = active.filter(t => t.status === 'error').length;
  const sub = $('downloadSub');
  if (sub) {
    const parts = [];
    if (running) parts.push(downloadsPausedState() ? tr('已暂停 {n} 首', { n: running }) : tr('正在下载 {n} 首', { n: running }));
    if (queued) parts.push(tr('排队 {n} 首', { n: queued }));
    if (confirming) parts.push(tr('待确认 {n} 首', { n: confirming }));
    if (failed) parts.push(tr('失败 {n} 首', { n: failed }));
    sub.textContent = parts.length ? parts.join(' · ') : tr('实时显示下载进度');
  }
  if (active.length) { activeEl.className = 'task-list'; activeEl.innerHTML = active.map(renderActiveTaskCard).join(''); }
  else { activeEl.className = 'task-list empty-state'; activeEl.textContent = tr('暂无下载任务'); }
  initMorphIcons(activeEl);
  renderCompletedTasks();
  const tab = state.taskTab || 'download';
  document.querySelectorAll('#taskTabs .task-tab').forEach(b => b.classList.toggle('active', b.dataset.taskTab === tab));
  const paneDownload = $('tasksPane-download'), paneDone = $('tasksPane-done'), paneTools = $('tasksPane-tools');
  if (paneDownload) paneDownload.classList.toggle('hidden', tab !== 'download');
  if (paneDone) paneDone.classList.toggle('hidden', tab !== 'done');
  if (paneTools) paneTools.classList.toggle('hidden', !(tab === 'convert' || tab === 'repair'));
  const clearBtn = $('clearTasksBtn'); const clearTxt = $('clearTasksBtnText');
  if (clearBtn) {
    clearBtn.classList.toggle('hidden', tab !== 'done');
    clearBtn.disabled = tab === 'done' ? (done.length + (state.convert.history || []).length) === 0 : true;
  }
  if (clearTxt) clearTxt.textContent = tr('清空已完成');
  refreshTaskControlsUi();
  renderDownloadNav();
}
function renderConvertHistoryCard(h) {
  const folder = h.path ? String(h.path).replace(/[\\/][^\\/]*$/, '') : '';
  const openBtn = folder ? `<button type="button" class="task-link" onclick="event.stopPropagation();openFolderPath(this.dataset.folder)" data-folder="${esc(folder)}">${tr('打开文件夹')}</button>` : '';
  const when = fmtDateTime(h.completedAt);
  const isRepair = h.type === 'repair';
  const label = isRepair ? (h.metaOnly ? tr('补全歌曲ID') : tr('补全')) : tr('转码');
  const icon = isRepair ? (h.metaOnly ? 'save' : 'file-audio') : 'wrench';
  return `<div class="task-card done" data-history-id="${esc(h.id)}">
    <div class="task-row">
      <div class="task-main">
        <div class="task-title"><span class="task-title-text">${esc(h.name || '')}</span><span class="task-type-badge ${isRepair ? 'repair' : 'convert'}"><morph-icon data-icon="${icon}" data-size="11" data-stroke="2"></morph-icon><span>${esc(label)}</span></span></div>
        <div class="task-msg">${esc(h.detail || '')}</div>
        <div class="task-path">${h.path ? `<span class="task-path-text">${esc(h.path)}</span>` : ''}${openBtn}${when ? `<span class="task-when">${esc(when)}</span>` : ''}</div>
      </div>
      <div class="task-right">
        <span class="task-done-badge">${TASK_ICONS.check}<span>${esc(tr('已完成'))}</span></span>
        <span class="task-actions">
          <button type="button" class="task-action-btn task-trash-btn" onclick="event.stopPropagation();removeConvertHistory('${esc(h.id)}')" title="${esc(tr('移除'))}" aria-label="${esc(tr('移除'))}">${TASK_ICONS.trash}</button>
        </span>
      </div>
    </div>
  </div>`;
}
function renderCompletedTasks() {
  const el = $('completedTaskList');
  if (!el) return;
  const done = state.tasks.filter(t => t.status === 'done').sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  const hist = (state.convert.history || []).slice().sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0));
  if (!done.length && !hist.length) {
    el.className = 'task-list empty-state';
    el.textContent = tr('暂无已完成任务');
    return;
  }
  const items = [];
  for (const t of done) items.push({ ts: t.completedAt || 0, html: renderDoneTaskCard(t) });
  for (const h of hist) items.push({ ts: h.completedAt || 0, html: renderConvertHistoryCard(h) });
  items.sort((a, b) => b.ts - a.ts);
  el.className = 'task-list';
  el.innerHTML = items.map(x => x.html).join('');
  initMorphIcons(el);
}

// ==================== Convert & Repair ====================
const CONVERT_FORMAT_VALUES = ['mp3', 'flac', 'm4a', 'ogg', 'wav'];
const CONVERT_SR_VALUES = ['source', '32000', '44100', '48000', '96000', '192000'];
const CONVERT_BR_VALUES = ['source', '128', '160', '192', '256', '320'];
const CONVERT_CH_VALUES = ['original', 'stereo', 'mono'];
// Platform quality tiers, highest first; the legacy "default" pseudo-option is removed.
const NE_QUALITY_OPTIONS = [
  ['jymaster', '超清母带 24bit 192kHz Flac'],
  ['dolby', '杜比全景声 24bit 48kHz Mp4'],
  ['sky', '沉浸环绕 24bit 96kHz Flac'],
  ['jyeffect', '高清臻音 24bit 96kHz Flac'],
  ['hires', '高解析 24bit 96kHz Flac'],
  ['lossless', '无损 16bit 44.1kHz Flac'],
  ['exhigh', '极高 16bit 44.1kHz Mp3'],
  ['standard', '标准 16bit 44.1kHz Mp3'],
];
const QQ_QUALITY_OPTIONS = [
  ['AI00', '臻品母带 24bit 192kHz Flac'],
  ['Q003', '臻品全景声 7.1 24bit 48kHz Ogg'],
  ['Q001', '臻品全景声 5.1 24bit 48kHz Flac'],
  ['DT03', 'DTS:X 24bit 48kHz Mp4'],
  ['Q000', '臻品音质 24bit 48kHz Flac'],
  ['D004', '杜比全景声 24bit 48kHz Mp4'],
  ['TL01', '腾讯自研 AICodec 24bit 48kHz Nac'],
  ['F000', 'SQ 无损 16bit 44.1kHz Flac'],
  ['O801', 'OGG 640 16bit 44.1kHz Ogg'],
  ['O800', 'OGG 320 16bit 44.1kHz Ogg'],
  ['O600', 'OGG 192 16bit 44.1kHz Ogg'],
  ['O400', 'OGG 96 16bit 44.1kHz Ogg'],
  ['M800', 'MP3 320 16bit 44.1kHz Mp3'],
  ['M500', 'MP3 128 16bit 44.1kHz Mp3'],
  ['C600', 'AAC 192 16bit 44.1kHz M4a'],
  ['C400', 'AAC 96 16bit 44.1kHz M4a'],
  ['C200', 'AAC 48 16bit 44.1kHz M4a'],
];
const DEFAULT_NE_QUALITY = NE_QUALITY_OPTIONS[0][0];
const DEFAULT_QQ_QUALITY = QQ_QUALITY_OPTIONS[0][0];
const DEFAULT_REPAIR_QUALITY = 'original';
const DEFAULT_REPAIR_CHANNELS = 'original';
const DEFAULT_CONVERT_SR = '44100';
const DEFAULT_CONVERT_BR = '320';
const DEFAULT_CONVERT_CH = 'stereo';
const NE_QUALITY_VALUES = NE_QUALITY_OPTIONS.map(x => x[0]);
const QQ_QUALITY_VALUES = QQ_QUALITY_OPTIONS.map(x => x[0]);
const REPAIR_QUALITY_NE_VALUES = ['original', ...NE_QUALITY_VALUES];
const REPAIR_QUALITY_QQ_VALUES = ['original', ...QQ_QUALITY_VALUES];
const CHANNEL_OPTIONS = [['original', '原始声道数'], ['stereo', '双声道'], ['mono', '单声道']];
const REPAIR_CHANNEL_OPTIONS = [['highest', '最高'], ['original', '原始'], ['stereo', '双声道'], ['mono', '单声道']];
const DEVICE_PRESET_OPTIONS = [['original', '原始'], ['mp3', '普通 MP3'], ['pen', '点读笔'], ['bbk', '步步高词典笔']];

function setSelectOptions(id, options, kind = 'i18n') {
  const sel = $(id); if (!sel) return;
  const cur = sel.value;
  sel.replaceChildren(...options.map(([value, label]) => {
    const o = document.createElement('option');
    o.value = value;
    if (kind === 'quality') o.dataset.i18nQuality = label;
    else if (kind === 'mixed-quality' && value !== 'original') o.dataset.i18nQuality = label;
    else o.dataset.i18n = label;
    o.textContent = label;
    return o;
  }));
  if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
}
function normalizeSettingsOptionLists() {
  setSelectOptions('setNeQuality', NE_QUALITY_OPTIONS, 'quality');
  setSelectOptions('setQqQuality', QQ_QUALITY_OPTIONS, 'quality');
  const repairNe = [['original', '原始'], ...NE_QUALITY_OPTIONS];
  const repairQq = [['original', '原始'], ...QQ_QUALITY_OPTIONS];
  ['setRepairQualityNe', 'cvRepairQualityNe'].forEach(id => setSelectOptions(id, repairNe, 'mixed-quality'));
  ['setRepairQualityQq', 'cvRepairQualityQq'].forEach(id => setSelectOptions(id, repairQq, 'mixed-quality'));
  ['setChannels', 'setConvertChannels', 'cvChannels'].forEach(id => setSelectOptions(id, CHANNEL_OPTIONS, 'i18n'));
  ['setRepairChannels', 'cvRepairChannels'].forEach(id => setSelectOptions(id, REPAIR_CHANNEL_OPTIONS, 'i18n'));
  setSelectOptions('setDevicePreset', DEVICE_PRESET_OPTIONS, 'i18n');
}

function convertBaseName(p) { return String(p || '').split(/[\\/]/).pop() || String(p || ''); }

function convertAudioSummary(info) {
  if (!info) return '';
  const bits = [];
  if (info.title) bits.push(tr('歌名：{title}', { title: info.title }));
  if (info.artist) bits.push(tr('歌手：{artist}', { artist: info.artist }));
  if (info.container) bits.push(info.container);
  if (info.codec) bits.push(info.codec);
  if (info.sample_rate) bits.push(`${info.sample_rate} Hz`);
  if (info.channels) bits.push(`${info.channels} ${tr('声道')}`);
  if (info.bitrate_kbps) bits.push(`${info.bitrate_kbps} kbps`);
  bits.push(info.lossless ? tr('无损') : tr('有损'));
  if (info.comment) bits.push(tr('备注：{comment}', { comment: String(info.comment).slice(0, 40) }));
  return bits.join(' · ');
}

let convertListRenderTimer = null;
function scheduleRenderConvertList() {
  if (convertListRenderTimer) return;
  convertListRenderTimer = setTimeout(() => {
    convertListRenderTimer = null;
    renderConvertFileList();
    refreshTaskControlsUi();
    renderDownloadNav();
  }, 90);
}
function convertActionLabel(action) {
  if (action === 'convert') return tr('转码');
  if (action === 'fill') return tr('补全歌曲ID');
  return tr('补全');
}
function convertEntryMetrics(f) {
  const bits = [];
  const prog = (f.total || f.received) ? `${fmtBytesCompact(f.received || 0)}/${f.total ? fmtBytesCompact(f.total) : '?'}` : '';
  if (prog) bits.push(`<span class="task-bytes">${prog}</span>`);
  if (f.cancelRequested) bits.push(`<span class="task-state">${esc(tr('正在取消…'))}</span>`);
  else if (f.paused) bits.push(`<span class="task-state paused">${esc(f.retryMsg || tr('已暂停'))}</span>`);
  else if (f.retryMsg) bits.push(`<span class="task-state retry">${esc(f.retryMsg)}</span>`);
  else if (f.stage === 'processing') bits.push(`<span class="task-state">${esc(tr('正在写入信息…'))}</span>`);
  else if (f.action === 'repair') {
    if (f.speed > 0) bits.push(`<span class="task-speed">${fmtSpeed(f.speed)}</span>`);
    if (f.eta > 0) bits.push(`<span class="task-eta">${esc(tr('剩余 {time}', { time: fmtEta(f.eta) }))}</span>`);
    if (!prog && !f.speed) bits.push(`<span class="task-state">${esc(tr('正在获取下载链接…'))}</span>`);
  } else {
    bits.push(`<span class="task-state">${esc(tr('正在处理…'))}</span>`);
  }
  return `<div class="convert-file-metrics">${bits.join('')}</div>`;
}
function renderConvertFileList() {
  const el = $('convertFileList');
  if (!el) return;
  const files = state.convert.files || [];
  if (!files.length) {
    el.className = 'convert-file-list empty-state';
    el.textContent = tr('尚未导入音频文件');
    return;
  }
  el.className = 'convert-file-list';
  el.innerHTML = files.map(f => {
    let meta = '';
    if (f.status === 'probing') meta = tr('正在解析音频信息…');
    else if (f.info) meta = convertAudioSummary(f.info);
    let badge = '';
    const neId = f.info && f.info.netease_id;
    const qqMid = f.info && f.info.qq_mid;
    if (f.status === 'failed') badge = `<span class="convert-file-id">${esc(tr('失败'))}</span>`;
    else if (f.status === 'working') badge = `<span class="convert-file-id">${esc(convertActionLabel(f.action))}</span>`;
    else if (neId) badge = `<span class="convert-file-id ok">${esc(tr('歌曲 ID：{id}', { id: neId }))}</span>`;
    else if (qqMid) badge = `<span class="convert-file-id ok">${esc(tr('QQ 歌曲 ID：{id}', { id: qqMid }))}</span>`;
    else badge = `<span class="convert-file-id">${esc(tr('无歌曲 ID'))}</span>`;
    const working = f.status === 'working';
    const paused = working && f.paused;
    const failed = f.status === 'failed' || f.status === 'error';
    const cls = `convert-file-row${working ? ' working' : ''}${paused ? ' paused' : ''}${failed ? ' failed' : ''}`;
    let info = '';
    if (failed) info = `<div class="convert-file-error">${esc(f.error || tr('无法读取音频文件'))}</div>`;
    else if (working) info = convertEntryMetrics(f);
    const pct = working ? Math.max(0, Math.min(100, Math.round(Number(f.percent) || 0))) : 0;
    let pctText = '';
    if (failed) pctText = tr('失败');
    else if (working) pctText = paused ? tr('已暂停') : (f.action === 'repair' ? `${pct}%` : tr('处理中'));
    else if (f.status === 'probing') pctText = tr('解析中');
    else pctText = tr('待处理');
    const showBar = working && f.action === 'repair';
    let actions = '';
    if (working) {
      if (f.action === 'repair' && !f.cancelRequested) {
        const pTitle = f.paused ? tr('继续') : tr('暂停');
        actions += `<button type="button" class="task-action-btn task-pause-btn${f.paused ? ' active' : ''}" onclick="event.stopPropagation();togglePauseConvertEntry(${f.id})" title="${pTitle}" aria-label="${pTitle}">${f.paused ? TASK_ICONS.play : TASK_ICONS.pause}</button>`;
      }
      actions += `<button type="button" class="task-action-btn task-cancel-btn" onclick="event.stopPropagation();cancelConvertEntry(${f.id})" title="${esc(tr('取消'))}" aria-label="${esc(tr('取消'))}" ${f.cancelRequested ? 'disabled' : ''}>${TASK_ICONS.x}</button>`;
    } else {
      if (f.status === 'failed') actions += `<button type="button" class="btn btn-ghost btn-sm task-retry-btn" onclick="event.stopPropagation();retryToolEntry(${f.id})">${TASK_ICONS.retry}<span>${esc(tr('重试'))}</span></button>`;
      actions += `<button type="button" class="btn btn-ghost btn-sm convert-file-remove" onclick="event.stopPropagation();convertRemoveFile(${f.id})" title="${esc(tr('移除'))}" aria-label="${esc(tr('移除'))}"><morph-icon data-icon="x" data-size="14" data-stroke="2"></morph-icon></button>`;
    }
    return `<div class="${cls}" data-file-id="${f.id}">
      <div class="convert-file-main">
        <div class="convert-file-name"><span class="convert-file-title">${esc(f.name)}</span>${badge}</div>
        <div class="convert-file-meta">${esc(meta)}</div>
        ${info}
        ${showBar ? `<div class="progress convert-file-progress"><i style="width:${pct}%"></i></div>` : ''}
      </div>
      <div class="convert-file-right">
        <span class="convert-file-pct">${esc(pctText)}</span>
        ${actions}
      </div>
    </div>`;
  }).join('');
  initMorphIcons(el);
  updateConvertConstraints();
}

function convertQuickMetaDeps() {
  // Cover toggles are independent from text metadata; checking High-quality
  // album cover auto-enables the cover switches in the change handlers.
}

const MIRROR_CONTROL_MAP = {
  setMetadataWrite: { key: 'metadata_write', kind: 'chk' },
  setWriteCover: { key: 'write_cover', kind: 'chk' }, setRepairCover: { key: 'repair_cover', kind: 'chk' }, cvRepairCover: { key: 'repair_cover', kind: 'chk' },
  setHqCover: { key: 'hq_cover', kind: 'chk' }, setRepairHqCover: { key: 'hq_cover', kind: 'chk' }, cvHqCover: { key: 'hq_cover', kind: 'chk' },
  setLyricsSidecar: { key: 'lyrics_sidecar', kind: 'chk' }, setRepairLyricsSidecar: { key: 'lyrics_sidecar', kind: 'chk' }, cvLyricsSidecar: { key: 'lyrics_sidecar', kind: 'chk' },
  setLyricsEmbed: { key: 'lyrics_embed', kind: 'chk' }, setRepairLyricsEmbed: { key: 'lyrics_embed', kind: 'chk' }, cvLyricsEmbed: { key: 'lyrics_embed', kind: 'chk' },
  setLyricsTranslation: { key: 'lyrics_translation', kind: 'val' }, setRepairLyricsTranslation: { key: 'lyrics_translation', kind: 'val' }, cvLyricsTranslation: { key: 'lyrics_translation', kind: 'val' },
  setRepairOverwriteOriginal: { key: 'repair_overwrite_original', kind: 'chk' }, cvOverwriteOriginal: { key: 'repair_overwrite_original', kind: 'chk' },
  setRepairMatchMode: { key: 'repair_match_mode', kind: 'val' }, cvRepairMatchMode: { key: 'repair_match_mode', kind: 'val' },
  setRepairQualityNe: { key: 'repair_quality_ne', kind: 'val' }, cvRepairQualityNe: { key: 'repair_quality_ne', kind: 'val' },
  setRepairQualityQq: { key: 'repair_quality_qq', kind: 'val' }, cvRepairQualityQq: { key: 'repair_quality_qq', kind: 'val' },
  setRepairChannels: { key: 'repair_channels', kind: 'val' }, cvRepairChannels: { key: 'repair_channels', kind: 'val' },
};
function syncMetadataLyricsMirrors(s) {
  s = s || state.settings || {};
  const neQ = REPAIR_QUALITY_NE_VALUES.includes(s.repair_quality_ne) ? s.repair_quality_ne : DEFAULT_REPAIR_QUALITY;
  const qqQ = REPAIR_QUALITY_QQ_VALUES.includes(s.repair_quality_qq) ? s.repair_quality_qq : DEFAULT_REPAIR_QUALITY;
  const rCh = ['highest', 'original', 'stereo', 'mono'].includes(s.repair_channels) ? s.repair_channels : DEFAULT_REPAIR_CHANNELS;
  const pairs = [
    ['metadata_write', s.metadata_write !== false, 'chk', ['setMetadataWrite']],
    ['write_cover', s.write_cover !== false, 'chk', ['setWriteCover']],
    ['repair_cover', s.repair_cover !== false, 'chk', ['setRepairCover', 'cvRepairCover']],
    ['hq_cover', s.hq_cover !== false, 'chk', ['setHqCover', 'setRepairHqCover', 'cvHqCover']],
    ['lyrics_sidecar', s.lyrics_sidecar !== false, 'chk', ['setLyricsSidecar', 'setRepairLyricsSidecar', 'cvLyricsSidecar']],
    ['lyrics_embed', s.lyrics_embed !== false, 'chk', ['setLyricsEmbed', 'setRepairLyricsEmbed', 'cvLyricsEmbed']],
    ['lyrics_translation', ['classic', 'standard', 'none'].includes(s.lyrics_translation) ? s.lyrics_translation : 'standard', 'val', ['setLyricsTranslation', 'setRepairLyricsTranslation', 'cvLyricsTranslation']],
    ['repair_overwrite_original', s.repair_overwrite_original !== false, 'chk', ['setRepairOverwriteOriginal', 'cvOverwriteOriginal']],
    ['repair_match_mode', s.repair_match_mode === 'fuzzy' ? 'fuzzy' : 'exact', 'val', ['setRepairMatchMode', 'cvRepairMatchMode']],
    ['repair_quality_ne', neQ, 'val', ['setRepairQualityNe', 'cvRepairQualityNe']],
    ['repair_quality_qq', qqQ, 'val', ['setRepairQualityQq', 'cvRepairQualityQq']],
    ['repair_channels', rCh, 'val', ['setRepairChannels', 'cvRepairChannels']],
  ];
  for (const [, v, kind, ids] of pairs) {
    for (const id of ids) {
      const el = $(id); if (!el) continue;
      if (kind === 'chk') el.checked = !!v; else el.value = v;
    }
  }
  convertQuickMetaDeps();
  syncSettingsDependencies();
  syncRepairOverwriteUi();
}
function handleMirrorControlChange(sourceId) {
  const info = MIRROR_CONTROL_MAP[sourceId];
  if (!info) return false;
  const el = $(sourceId); if (!el) return false;
  const v = info.kind === 'chk' ? !!el.checked : el.value;
  const s = state.settings || (state.settings = {});
  s[info.key] = v;
  // Checking High-quality album cover auto-checks Write cover / Repair cover
  // (the user's own download or repair cover choices stay independent afterwards).
  if (info.key === 'hq_cover' && v === true) {
    s.write_cover = true;
    s.repair_cover = true;
  }
  // Choosing "原始" as the repair download quality never re-downloads audio;
  // the repair channel option follows it to "原始" automatically.
  if ((info.key === 'repair_quality_ne' || info.key === 'repair_quality_qq') && v === 'original') {
    s.repair_channels = 'original';
  }
  syncMetadataLyricsMirrors(s);
  autoSaveSettings(true);
  return true;
}
function syncOutputDirControls() {
  const s = state.settings || {};
  const set = (id, v) => { const el = $(id); if (el) el.value = String(v || ''); };
  set('setConvertOutputDir', s.convert_output_dir || '');
  set('setRepairOutputDir', s.repair_output_dir || '');
  set('cvOutputDir', state.convert.mode === 'repair' ? (s.repair_output_dir || '') : (s.convert_output_dir || ''));
}
function syncOverwriteDirUi() {
  const cLock = !!($('setConvertOverwriteOriginal') && $('setConvertOverwriteOriginal').checked);
  const cRow = $('rowConvertOutputDir');
  if (cRow) {
    cRow.classList.toggle('is-disabled', cLock);
    cRow.querySelectorAll('input,button').forEach(el => { el.disabled = cLock; });
  }
  const rLock = !!($('setRepairOverwriteOriginal') && $('setRepairOverwriteOriginal').checked);
  const rRow = $('rowRepairOutputDir');
  if (rRow) {
    rRow.classList.toggle('is-disabled', rLock);
    rRow.querySelectorAll('input,button').forEach(el => { el.disabled = rLock; });
  }
}
// Deep-copied settings snapshot taken when a task/batch starts.  Running tasks
// keep using this snapshot even if the user changes settings in the meantime;
// the new settings only apply to tasks started afterwards.
function currentSettingsSnapshot() {
  try { return JSON.parse(JSON.stringify(collectSettingsFromDom())); }
  catch (_) { try { return JSON.parse(JSON.stringify(state.settings || {})); } catch (__) { return null; } }
}
function isAnyPlatformLoggedIn() {
  return !!(state.account || state.qq);
}
function repairOverwriteEnabled() {
  const el = $('cvOverwriteOriginal');
  return !!(el && el.checked);
}
function convertQuickOverwriteEnabled() {
  const el = $('cvConvertOverwrite');
  return !!(el && el.checked);
}
function repairOutputDirLocked() {
  return state.convert.mode === 'repair' ? repairOverwriteEnabled() : convertQuickOverwriteEnabled();
}
function syncRepairOverwriteUi() {
  const locked = repairOutputDirLocked();
  const row = $('convertOutputRow');
  if (row) row.classList.toggle('is-disabled', locked);
  ['cvOutputDir', 'cvOutputPickBtn', 'cvOutputClearBtn'].forEach(id => {
    const el = $(id); if (!el) return;
    el.disabled = locked;
  });
  syncOverwriteDirUi();
}
async function pickConvertOutputDir() {
  const cur = (state.settings && state.settings.convert_output_dir) || '';
  try {
    const dir = await invoke('pick_folder', { defaultPath: cur || null, title: tr('选择输出文件夹') });
    if (!dir) return;
    state.settings = state.settings || {};
    state.settings.convert_output_dir = dir;
    syncOutputDirControls();
    await autoSaveSettings(true);
  } catch (e) { toast(String(e), 'err'); }
}
function clearConvertOutputDir() {
  state.settings = state.settings || {};
  state.settings.convert_output_dir = '';
  syncOutputDirControls();
  autoSaveSettings(true);
}
async function pickRepairOutputDir() {
  const cur = (state.settings && state.settings.repair_output_dir) || '';
  try {
    const dir = await invoke('pick_folder', { defaultPath: cur || null, title: tr('选择输出目录') });
    if (!dir) return;
    state.settings = state.settings || {};
    state.settings.repair_output_dir = dir;
    syncOutputDirControls();
    await autoSaveSettings(true);
  } catch (e) { toast(String(e), 'err'); }
}
function clearRepairOutputDir() {
  if ($('setRepairOverwriteOriginal') && $('setRepairOverwriteOriginal').checked) return;
  state.settings = state.settings || {};
  state.settings.repair_output_dir = '';
  syncOutputDirControls();
  autoSaveSettings(true);
}
async function pickQuickOutputDir() {
  if (repairOutputDirLocked()) return;
  const field = state.convert.mode === 'repair' ? 'repair_output_dir' : 'convert_output_dir';
  const cur = (state.settings && state.settings[field]) || '';
  try {
    const dir = await invoke('pick_folder', { defaultPath: cur || null, title: tr(state.convert.mode === 'repair' ? '选择输出目录' : '选择输出文件夹') });
    if (!dir) return;
    state.settings = state.settings || {};
    state.settings[field] = dir;
    syncOutputDirControls();
    await autoSaveSettings(true);
  } catch (e) { toast(String(e), 'err'); }
}
function clearQuickOutputDir() {
  if (repairOutputDirLocked()) return;
  const field = state.convert.mode === 'repair' ? 'repair_output_dir' : 'convert_output_dir';
  state.settings = state.settings || {};
  state.settings[field] = '';
  syncOutputDirControls();
  autoSaveSettings(true);
}
function syncConvertQuickSettings() {
  if (!$('cvFormat')) return;
  const s = state.settings || {};
  const set = (id, v) => { const el = $(id); if (!el) return; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; };
  const has = (id, v) => { const el = $(id); return el && [...el.options].some(o => o.value === v); };
  set('cvFormat', CONVERT_FORMAT_VALUES.includes(s.convert_format) ? s.convert_format : 'mp3');
  set('cvSampleRate', CONVERT_SR_VALUES.includes(s.convert_sample_rate) ? s.convert_sample_rate : DEFAULT_CONVERT_SR);
  set('cvBitrate', CONVERT_BR_VALUES.includes(s.convert_bitrate) ? s.convert_bitrate : DEFAULT_CONVERT_BR);
  set('cvChannels', CONVERT_CH_VALUES.includes(s.convert_channels) ? s.convert_channels : DEFAULT_CONVERT_CH);
  set('cvKeepMetadata', s.convert_keep_metadata !== false);
  set('cvKeepCover', s.convert_keep_cover !== false);
  set('cvKeepLyricsFile', s.convert_keep_lyrics_file !== false);
  set('cvKeepLyricsEmbed', s.convert_keep_lyrics_embed !== false);
  set('cvConvertOverwrite', s.convert_overwrite_original !== false);
  set('cvRepairQualityNe', has('cvRepairQualityNe', s.repair_quality_ne) ? s.repair_quality_ne : DEFAULT_REPAIR_QUALITY);
  set('cvRepairQualityQq', has('cvRepairQualityQq', s.repair_quality_qq) ? s.repair_quality_qq : DEFAULT_REPAIR_QUALITY);
  set('cvRepairChannels', ['highest', 'original', 'stereo', 'mono'].includes(s.repair_channels) ? s.repair_channels : DEFAULT_REPAIR_CHANNELS);
  syncMetadataLyricsMirrors(s);
  syncOutputDirControls();
  updateConvertConstraints();
  renderConvertRunState();
  syncRepairOverwriteUi();
}

function readConvertOptionsFromControls() {
  const val = (id) => $(id) ? $(id).value : 'source';
  return {
    format: val('cvFormat') || 'mp3',
    sampleRate: val('cvSampleRate') === 'source' ? null : (val('cvSampleRate') || DEFAULT_CONVERT_SR),
    bitrate: val('cvBitrate') === 'source' ? null : (val('cvBitrate') || DEFAULT_CONVERT_BR),
    channels: val('cvChannels') || DEFAULT_CONVERT_CH,
    keepMetadata: $('cvKeepMetadata') ? $('cvKeepMetadata').checked : true,
    keepCover: $('cvKeepCover') ? $('cvKeepCover').checked : true,
    keepLyricsFile: $('cvKeepLyricsFile') ? $('cvKeepLyricsFile').checked : true,
    keepLyricsEmbed: $('cvKeepLyricsEmbed') ? $('cvKeepLyricsEmbed').checked : true,
    overwriteOriginal: $('cvConvertOverwrite') ? $('cvConvertOverwrite').checked : true,
  };
}

function updateConvertConstraints() {
  const files = state.convert.files || [];
  const infos = files.map(f => f.info).filter(Boolean);
  const hasFiles = files.length > 0;
  const hasInfo = infos.length > 0;
  const probing = files.some(f => f.status === 'probing');
  const srs = infos.map(i => Number(i.sample_rate) || 0).filter(v => v > 0);
  const brs = infos.map(i => Number(i.bitrate_kbps) || 0).filter(v => v > 0);
  const minSr = srs.length ? Math.min(...srs) : 0;
  const minBr = brs.length ? Math.min(...brs) : 0;
  const hasLossy = infos.some(i => !i.lossless);
  const allLossless = hasInfo && !hasLossy;

  const fmt = $('cvFormat');
  if (fmt) {
    [...fmt.options].forEach(o => {
      const dis = hasFiles && hasInfo && (o.value === 'flac' || o.value === 'wav') && hasLossy;
      o.disabled = !!dis;
    });
    if (fmt.selectedOptions[0] && fmt.selectedOptions[0].disabled) fmt.value = 'mp3';
  }
  const chosenFmt = fmt ? fmt.value : 'mp3';
  const sr = $('cvSampleRate');
  if (sr) {
    [...sr.options].forEach(o => {
      if (o.value === 'source') { o.disabled = false; return; }
      const v = Number(o.value);
      let dis = hasInfo && minSr > 0 && v > minSr;
      if (chosenFmt === 'mp3' && ![32000, 44100, 48000].includes(v)) dis = true;
      o.disabled = !!dis;
    });
    if (sr.selectedOptions[0] && sr.selectedOptions[0].disabled) sr.value = 'source';
  }
  const br = $('cvBitrate');
  if (br) {
    const noBr = chosenFmt === 'flac' || chosenFmt === 'wav';
    br.disabled = noBr;
    [...br.options].forEach(o => {
      if (o.value === 'source') { o.disabled = false; return; }
      const v = Number(o.value);
      o.disabled = hasInfo && minBr > 0 && v > minBr;
    });
    if (noBr || (br.selectedOptions[0] && br.selectedOptions[0].disabled)) br.value = 'source';
  }
  const hint = $('convertConstraintHint');
  if (hint) {
    if (!hasFiles) hint.textContent = tr('请先导入音频文件；转码选项会根据本批音频的最低源质量动态限制。');
    else if (!hasInfo || probing) hint.textContent = tr('正在解析音频信息…');
    else if (hasFiles && files.some(f => f.status === 'error' && !f.info)) hint.textContent = tr('部分文件无法读取，将跳过这些文件；其余文件按最低源质量限制选项。');
    else {
      const kind = allLossless ? tr('无损') : tr('含压缩音频');
      hint.textContent = tr('本批最低源质量：{sr} Hz · {br} kbps · {kind}；高于最低源质量的格式 / 采样率 / 比特率已置灰不可选。', {
        sr: minSr || '—', br: minBr || '—', kind,
      });
    }
  }
}

function flashTaskbar() {
  state.lastFlashAt = Date.now();
  try { invoke('flash_taskbar').catch(() => {}); } catch (_) {}
}
function toolsRemainingCount() {
  return (state.convert.files || []).filter(f => f.status === 'ready' || f.status === 'working' || f.status === 'probing').length;
}
function toolsHasFailed(type) {
  const list = state.convert.files || [];
  if (type === 'convert') return list.some(f => f.status === 'failed' && f.failedAction === 'convert');
  return list.some(f => f.status === 'failed' && (f.failedAction === 'repair' || f.failedAction === 'fill'));
}
function toolTypeOfAction(action) { return action === 'convert' ? 'convert' : 'repair'; }
function toolsActiveType() { const c = state.convert; return c.running ? toolTypeOfAction(c.action) : ''; }
function toolsActivelyRunning() { const c = state.convert; return !!(c.running && !c.paused); }
function toolsPausedUi() { const c = state.convert; return !!(c.running && c.paused); }
function downloadOverallProgress() {
  const active = state.tasks.filter(t => t.status === 'queued' || t.status === 'running' || t.status === 'confirm');
  if (!active.length) return 0;
  let sum = 0;
  for (const t of active) if (t.status === 'running') sum += Math.max(0, Math.min(100, Number(t.percent) || 0)) / 100;
  return Math.max(0, Math.min(1, sum / active.length));
}
function toolsOverallProgress(type) {
  const c = state.convert;
  if (!c.running || toolTypeOfAction(c.action) !== type) return null;
  const total = Number(c.batchTotal) || 0;
  if (!total) return 0;
  let partial = 0;
  for (const e of c.files || []) {
    if (e.status === 'working') partial += e.action === 'repair' ? Math.max(0, Math.min(100, Number(e.percent) || 0)) / 100 : 0.5;
  }
  return Math.max(0, Math.min(1, ((Number(c.batchSettled) || 0) + partial) / total));
}
function updateTaskbarProgress() {
  const c = state.convert;
  const dlActive = downloadRemainingCount() > 0 || state.tasks.some(t => t.status === 'running');
  const convActive = c.running && toolTypeOfAction(c.action) === 'convert';
  const repActive = c.running && toolTypeOfAction(c.action) === 'repair';
  const types = [];
  if (dlActive) types.push({ type: 'download', order: state.taskbarOrder.download || 0, progress: downloadOverallProgress(), paused: downloadsPausedState() });
  if (convActive) types.push({ type: 'convert', order: state.taskbarOrder.convert || 0, progress: toolsOverallProgress('convert') || 0, paused: toolsPausedUi() });
  if (repActive) types.push({ type: 'repair', order: state.taskbarOrder.repair || 0, progress: toolsOverallProgress('repair') || 0, paused: toolsPausedUi() });
  let rep = null;
  for (const x of types) if (!rep || x.order >= rep.order) rep = x;
  if (!rep) {
    state.taskbarLast = { type: '', progress: null, state: 'clear' };
    if (state.taskbarSent !== 'clear') {
      state.taskbarSent = 'clear';
      try { invoke('set_taskbar_progress', { progress: null, state: null }).catch(() => {}); } catch (_) {}
    }
  } else {
    const st = rep.paused ? 'paused' : 'normal';
    state.taskbarLast = { type: rep.type, progress: rep.progress, state: st };
    const key = `${st}|${Math.round(rep.progress * 1000)}`;
    if (state.taskbarSent !== key) {
      state.taskbarSent = key;
      try { invoke('set_taskbar_progress', { progress: rep.progress, state: st }).catch(() => {}); } catch (_) {}
    }
  }
  // Natural completion of a download wave flashes the taskbar (manual cancel /
  // stop / clear set suppressFlash so they never flash).
  const dc = downloadRemainingCount();
  const prev = Number(state.prevTaskCounts.download) || 0;
  if (prev > 0 && dc === 0) {
    if (!state.suppressFlash.download) flashTaskbar();
    state.suppressFlash.download = false;
  }
  state.prevTaskCounts.download = dc;
}
function setTaskCtlBtn(btnId, opts) {
  const btn = $(btnId); if (!btn) return;
  btn.disabled = !!opts.disabled;
  btn.classList.toggle('is-paused', !!opts.paused);
  btn.title = opts.title || '';
  btn.setAttribute('aria-label', opts.title || '');
}
function refreshTaskControlsUi() {
  const c = state.convert;
  const tab = state.taskTab || 'download';
  const dRem = downloadRemainingCount();
  const tRem = toolsRemainingCount();
  const activeToolType = toolsActiveType();
  const convRem = c.running ? (activeToolType === 'convert' ? tRem : 0) : tRem;
  const repRem = c.running ? (activeToolType === 'repair' ? tRem : 0) : tRem;
  const setTabLabel = (id, count, name) => {
    const el = $(id); if (!el) return;
    el.textContent = count > 0 ? String(count) : name;
    const b = el.closest('.task-tab');
    if (b) b.title = count > 0 ? `${name} · ${tr('剩余 {n} 首', { n: count })}` : name;
  };
  setTabLabel('taskLabel-download', dRem, tr('下载'));
  setTabLabel('taskLabel-convert', convRem, tr('转码'));
  setTabLabel('taskLabel-repair', repRem, tr('补全'));
  const setTabError = (dataTab, has) => { const b = document.querySelector(`#taskTabs .task-tab[data-task-tab="${dataTab}"]`); if (b) b.classList.toggle('has-error', !!has); };
  setTabError('download', state.tasks.some(t => t.status === 'error'));
  setTabError('convert', toolsHasFailed('convert'));
  setTabError('repair', toolsHasFailed('repair'));
  const completedTotal = state.tasks.filter(t => t.status === 'done').length + (c.history || []).length;
  const dc = $('taskDoneCount'); if (dc) dc.textContent = String(completedTotal);
  const gWrap = $('globalTaskControls');
  if (gWrap) gWrap.classList.toggle('hidden', state.view !== 'downloads');
  const anyActive = dRem > 0 || !!c.running;
  const globalPaused = anyActive && (!downloadActivelyRunning() && !toolsActivelyRunning()) && (downloadsPausedState() || toolsPausedUi());
  setTaskCtlBtn('globalPauseBtn', { disabled: !anyActive, paused: globalPaused, title: globalPaused ? tr('继续') : tr('暂停') });
  setTaskCtlBtn('globalStopBtn', { disabled: !anyActive, title: tr('结束') });
  setTaskCtlBtn('globalClearBtn', { disabled: !((!downloadActivelyRunning() && !toolsActivelyRunning()) && (state.tasks.some(t => t.status !== 'done') || (c.files || []).length > 0)), title: tr('清空') });
  const dPaused = downloadsPausedState();
  setTaskCtlBtn('downloadPauseBtn', { disabled: dRem === 0, paused: dPaused, title: dPaused ? tr('继续') : tr('暂停') });
  setTaskCtlBtn('downloadStopBtn', { disabled: dRem === 0, title: tr('结束') });
  setTaskCtlBtn('downloadClearBtn', { disabled: downloadActivelyRunning() || !state.tasks.some(t => t.status !== 'done'), title: tr('清空') });
  const curToolType = tab === 'convert' ? 'convert' : 'repair';
  const toolsRunningCur = !!(c.running && toolTypeOfAction(c.action) === curToolType);
  const tPaused = !!(toolsRunningCur && c.paused);
  setTaskCtlBtn('toolsPauseBtn', { disabled: !toolsRunningCur, paused: tPaused, title: tPaused ? tr('继续') : tr('暂停') });
  setTaskCtlBtn('toolsStopBtn', { disabled: !toolsRunningCur, title: tr('结束') });
  setTaskCtlBtn('toolsClearBtn', { disabled: toolsActivelyRunning() || !(c.files || []).length, title: tr('清空') });
  const runBtn = $('convertRunBtn'); if (runBtn) runBtn.disabled = !!c.running;
  const fillBtn = $('fillIdBtn');
  if (fillBtn) { fillBtn.disabled = !!c.running; fillBtn.classList.toggle('hidden', c.mode !== 'repair'); }
  const pickBtn = $('convertPickFilesBtn'), pickDir = $('convertPickFolderBtn');
  if (pickBtn) pickBtn.disabled = !!c.running;
  if (pickDir) pickDir.disabled = !!c.running;
  const clearFiles = $('convertClearFilesBtn'); if (clearFiles) clearFiles.disabled = toolsActivelyRunning() || !(c.files || []).length;
  const txt = $('convertRunBtnText');
  if (txt) txt.textContent = c.mode === 'repair' ? tr('开始补全信息') : tr('开始转码');
  const icon = $('convertRunIcon');
  if (icon) { const nextIcon = c.mode === 'repair' ? 'file-audio' : 'wrench'; if (icon.dataset.icon !== nextIcon) { icon.dataset.icon = nextIcon; setMorphIcon(icon, nextIcon, false); } }
  const hint = $('convertRunHint');
  if (hint) hint.textContent = c.mode === 'repair'
    ? tr('优先读取备注中的歌曲 ID；无 ID 时按歌名搜索（先网易云音乐，再 QQ 音乐），匹配规则按「匹配模式」')
    : tr('按所选格式与参数转码输出，不会高于最低源质量');
  const quickTitle = $('convertQuickTitle'); if (quickTitle) quickTitle.textContent = c.mode === 'repair' ? tr('补全设置') : tr('转码设置');
  updateTaskbarProgress();
}
function renderConvertRunState() { refreshTaskControlsUi(); }
function closeConvertQuickSettings() {
  const pop = $('convertQuickPopover'); if (pop) pop.classList.add('hidden');
  const btn = $('convertSettingsBtn'); if (btn) btn.classList.remove('active');
}
function toggleConvertQuickSettings(ev) {
  if (ev && ev.stopPropagation) ev.stopPropagation();
  const pop = $('convertQuickPopover'); if (!pop) return;
  const willOpen = pop.classList.contains('hidden');
  if (willOpen) { syncConvertQuickSettings(); updateConvertConstraints(); setConvertMode(state.convert.mode, true); }
  pop.classList.toggle('hidden', !willOpen);
  const btn = $('convertSettingsBtn'); if (btn) btn.classList.toggle('active', willOpen);
}
function setConvertMode(mode, silent = false) {
  state.convert.mode = mode === 'repair' ? 'repair' : 'convert';
  if (state.taskTab === 'convert' || state.taskTab === 'repair') state.taskTab = state.convert.mode;
  const cp = $('convertModePanel-convert'), rp = $('convertModePanel-repair');
  if (cp) cp.classList.toggle('hidden', state.convert.mode !== 'convert');
  if (rp) rp.classList.toggle('hidden', state.convert.mode !== 'repair');
  syncOutputDirControls();
  syncRepairOverwriteUi();
  refreshTaskControlsUi();
}
function renderConvertPage() {
  if (!$('cvFormat')) return;
  syncConvertQuickSettings();
  setConvertMode(state.convert.mode, true);
  renderConvertFileList();
  refreshTaskControlsUi();
}

async function commitQuickSettings() {
  if (!$('cvFormat')) return;
  updateConvertConstraints();
  const s = state.settings || (state.settings = {});
  const val = (id, fb) => $(id) ? $(id).value : fb;
  const chk = (id, fb) => $(id) ? $(id).checked : fb;
  s.convert_format = CONVERT_FORMAT_VALUES.includes(val('cvFormat', 'mp3')) ? val('cvFormat', 'mp3') : 'mp3';
  s.convert_sample_rate = CONVERT_SR_VALUES.includes(val('cvSampleRate', DEFAULT_CONVERT_SR)) ? val('cvSampleRate', DEFAULT_CONVERT_SR) : DEFAULT_CONVERT_SR;
  s.convert_bitrate = CONVERT_BR_VALUES.includes(val('cvBitrate', DEFAULT_CONVERT_BR)) ? val('cvBitrate', DEFAULT_CONVERT_BR) : DEFAULT_CONVERT_BR;
  s.convert_channels = CONVERT_CH_VALUES.includes(val('cvChannels', DEFAULT_CONVERT_CH)) ? val('cvChannels', DEFAULT_CONVERT_CH) : DEFAULT_CONVERT_CH;
  s.convert_keep_metadata = chk('cvKeepMetadata', true);
  s.convert_keep_cover = chk('cvKeepCover', true);
  s.convert_keep_lyrics_file = chk('cvKeepLyricsFile', true);
  s.convert_keep_lyrics_embed = chk('cvKeepLyricsEmbed', true);
  s.convert_overwrite_original = chk('cvConvertOverwrite', s.convert_overwrite_original !== false);
  const quickDir = $('cvOutputDir') ? $('cvOutputDir').value.trim() : '';
  if (state.convert.mode === 'repair') s.repair_output_dir = quickDir;
  else s.convert_output_dir = quickDir;
  s.repair_quality_ne = REPAIR_QUALITY_NE_VALUES.includes(val('cvRepairQualityNe', DEFAULT_REPAIR_QUALITY)) ? val('cvRepairQualityNe', DEFAULT_REPAIR_QUALITY) : DEFAULT_REPAIR_QUALITY;
  s.repair_quality_qq = REPAIR_QUALITY_QQ_VALUES.includes(val('cvRepairQualityQq', DEFAULT_REPAIR_QUALITY)) ? val('cvRepairQualityQq', DEFAULT_REPAIR_QUALITY) : DEFAULT_REPAIR_QUALITY;
  s.repair_channels = ['highest', 'original', 'stereo', 'mono'].includes(val('cvRepairChannels', DEFAULT_REPAIR_CHANNELS)) ? val('cvRepairChannels', DEFAULT_REPAIR_CHANNELS) : DEFAULT_REPAIR_CHANNELS;
  s.repair_cover = chk('cvRepairCover', s.repair_cover !== false);
  s.hq_cover = chk('cvHqCover', s.hq_cover !== false);
  s.lyrics_sidecar = chk('cvLyricsSidecar', s.lyrics_sidecar !== false);
  s.lyrics_embed = chk('cvLyricsEmbed', s.lyrics_embed !== false);
  s.lyrics_translation = ['classic', 'standard', 'none'].includes(val('cvLyricsTranslation', 'standard')) ? val('cvLyricsTranslation', 'standard') : 'standard';
  s.repair_overwrite_original = chk('cvOverwriteOriginal', s.repair_overwrite_original !== false);
  s.repair_match_mode = val('cvRepairMatchMode', 'exact') === 'fuzzy' ? 'fuzzy' : 'exact';
  // Mirror the quick controls into the main Settings page so both places share
  // one source of truth and collectSettingsFromDom saves the same values.
  const mirror = (id, v) => { const el = $(id); if (!el) return; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; };
  mirror('setConvertFormat', s.convert_format);
  mirror('setConvertSampleRate', s.convert_sample_rate);
  mirror('setConvertBitrate', s.convert_bitrate);
  mirror('setConvertChannels', s.convert_channels);
  mirror('setConvertKeepMetadata', s.convert_keep_metadata);
  mirror('setConvertKeepCover', s.convert_keep_cover);
  mirror('setConvertKeepLyricsFile', s.convert_keep_lyrics_file);
  mirror('setConvertKeepLyricsEmbed', s.convert_keep_lyrics_embed);
  mirror('setConvertOverwriteOriginal', s.convert_overwrite_original);
  mirror('setRepairQualityNe', s.repair_quality_ne);
  mirror('setRepairQualityQq', s.repair_quality_qq);
  mirror('setRepairChannels', s.repair_channels);
  mirror('setRepairOverwriteOriginal', s.repair_overwrite_original);
  mirror('setRepairMatchMode', s.repair_match_mode);
  syncMetadataLyricsMirrors(s);
  syncOutputDirControls();
  syncOverwriteDirUi();
  updateConvertConstraints();
  try { await autoSaveSettings(true); } catch (_) {}
  refreshTaskControlsUi();
}

async function convertPickFiles() {
  if (state.convert.running) return;
  try {
    const paths = await invoke('pick_audio_files', { defaultPath: null, title: tr('选择音频文件') });
    if (paths && paths.length) convertAddPaths(paths);
  } catch (e) { toast(String(e), 'err'); }
}
async function convertPickFolder() {
  if (state.convert.running) return;
  try {
    const dir = await invoke('pick_folder', { defaultPath: null, title: tr('选择音频文件夹') });
    if (!dir) return;
    const paths = await invoke('scan_audio_folder', { path: dir });
    if (!paths || !paths.length) { toast(tr('文件夹中没有找到音频文件'), 'err'); return; }
    convertAddPaths(paths);
  } catch (e) { toast(String(e), 'err'); }
}
function convertAddPaths(paths) {
  const existing = new Set((state.convert.files || []).map(f => String(f.path).toLowerCase()));
  const added = [];
  for (const raw of (paths || [])) {
    const path = String(raw || '').trim();
    if (!path || existing.has(path.toLowerCase())) continue;
    existing.add(path.toLowerCase());
    const entry = {
      id: state.convert.nextId++, path, name: convertBaseName(path), status: 'probing', info: null, error: '',
      action: '', taskKey: '', percent: 0, received: 0, total: 0, speed: 0, eta: 0, stage: '', retryMsg: '',
      paused: false, cancelRequested: false, pausedByQueue: false, failedAction: '', skipRunSeq: -1,
    };
    state.convert.files.push(entry);
    added.push(entry);
  }
  if (!added.length) return;
  renderConvertFileList();
  refreshTaskControlsUi();
  renderDownloadNav();
  (async () => {
    for (const entry of added) {
      if (!state.convert.files.includes(entry)) continue;
      try {
        const info = await invoke('probe_audio_file', { path: entry.path });
        entry.info = info; entry.status = 'ready'; entry.error = '';
      } catch (e) {
        entry.status = 'error'; entry.error = String(e);
      }
      renderConvertFileList();
      refreshTaskControlsUi();
      renderDownloadNav();
    }
  })();
}
function convertRemoveFile(id) {
  const c = state.convert;
  const entry = (c.files || []).find(f => f.id === id);
  if (!entry) return;
  if (entry.status === 'working') { cancelConvertEntry(id); return; }
  c.files = c.files.filter(f => f.id !== id);
  renderConvertFileList();
  refreshTaskControlsUi();
  renderDownloadNav();
}
async function convertClearFiles() { await clearToolsWithConfirm(); }

const TOOL_CONCURRENCY = 3;

function releaseToolHold() {
  const c = state.convert;
  if (c.holdActive) { c.holdActive = false; try { invoke('end_download_hold').catch(() => {}); } catch (_) {} }
}
function toolEligible(e) {
  return e.status === 'ready' && e.skipRunSeq !== state.convert.runSeq;
}
function toolDispatch() {
  const c = state.convert;
  if (!c.running || c.paused || c.stopRequested) return;
  const limit = c.action === 'convert' ? 1 : TOOL_CONCURRENCY;
  while (c.activeWorkers < limit) {
    const next = (c.files || []).find(e => toolEligible(e));
    if (!next) break;
    runToolEntry(next);
  }
  checkToolBatchFinished();
}
function checkToolBatchFinished() {
  const c = state.convert;
  if (!c.running || c.activeWorkers > 0) return;
  if (c.stopRequested) { finishToolStop(); return; }
  if (c.paused) {
    if (!(c.files || []).some(e => toolEligible(e))) finishToolBatch();
    return;
  }
  if ((c.files || []).some(e => toolEligible(e))) { toolDispatch(); return; }
  finishToolBatch();
}
function finishToolBatch() {
  const c = state.convert;
  if (!c.running) return;
  c.running = false; c.paused = false; c.stopRequested = false;
  releaseToolHold();
  const action = c.action;
  const ok = c.runDone || 0, failed = c.runFailed || 0, skipped = c.runSkipped || 0;
  let summary;
  if (action === 'fill') {
    summary = (failed || skipped)
      ? tr('处理完成：成功 {ok} 首，跳过 {skipped} 首，失败 {failed} 首', { ok, skipped, failed })
      : tr('处理完成：成功 {ok} 首', { ok });
  } else {
    summary = failed ? tr('处理完成：成功 {ok} 个，失败 {failed} 个', { ok, failed }) : tr('处理完成：成功 {ok} 个', { ok });
  }
  c.statusText = summary;
  c.action = '';
  const statusEl = $('convertRunStatus'); if (statusEl) statusEl.textContent = summary;
  flashTaskbar();
  toast(summary, failed ? 'err' : 'ok');
  renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav(); renderTasks();
}
function finishToolStop() {
  const c = state.convert;
  if (!c.running) return;
  c.running = false; c.paused = false; c.stopRequested = false; c.activeWorkers = 0;
  releaseToolHold();
  c.statusText = tr('已结束');
  c.action = '';
  const statusEl = $('convertRunStatus'); if (statusEl) statusEl.textContent = c.statusText;
  toast(tr('已结束当前任务'));
  renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav(); renderTasks();
}
function runToolEntry(entry) {
  const c = state.convert;
  const action = c.action; const seq = c.runSeq;
  entry.status = 'working'; entry.action = action; entry.error = ''; entry.failedAction = '';
  entry.percent = 0; entry.received = 0; entry.total = 0; entry.speed = 0; entry.eta = 0;
  entry.stage = 'preparing'; entry.retryMsg = ''; entry.paused = false; entry.cancelRequested = false; entry.pausedByQueue = false;
  entry.taskKey = `cv-${entry.id}-${Date.now()}-${seq}`;
  entry.startedAt = Date.now();
  c.activeWorkers++;
  const settings = c.batchSettings; const options = c.batchOptions;
  renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
  (async () => {
    try {
      let res;
      if (action === 'convert') res = await invoke('convert_audio_file', { path: entry.path, options, settings, taskKey: entry.taskKey });
      else if (action === 'repair') res = await invoke('repair_audio_file', { path: entry.path, settings, taskKey: entry.taskKey });
      else res = await invoke('fill_audio_id', { path: entry.path, taskKey: entry.taskKey });
      if (state.convert !== c || c.runSeq !== seq || !c.files.includes(entry)) return;
      applyToolSuccess(entry, action, res);
    } catch (e) {
      if (state.convert !== c || c.runSeq !== seq || !c.files.includes(entry)) return;
      applyToolError(entry, action, e);
    } finally {
      if (state.convert === c && c.runSeq === seq) {
        c.activeWorkers = Math.max(0, c.activeWorkers - 1);
        renderConvertFileList();
        refreshTaskControlsUi();
        renderDownloadNav();
        if (c.running) {
          if (c.stopRequested) { if (c.activeWorkers === 0) finishToolStop(); }
          else if (!c.paused) toolDispatch();
          else checkToolBatchFinished();
        }
      } else {
        renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
      }
    }
  })();
}
function applyToolSuccess(entry, action, res) {
  const c = state.convert;
  let detail = '';
  let lrc = '';
  let metaOnly = false;
  let skipped = false;
  if (action === 'convert') {
    const idText = res.source === 'qq' ? String(res.qq_mid || '') : String(res.song_id || '');
    detail = tr('输出：{path}', { path: res.path || '' })
      + (res.id_lookup === 'filled' ? ' · ' + tr('已写入歌曲 ID（{platform}）：{id}', { platform: res.song_platform || '', id: idText }) : '')
      + (res.warning ? ` · ${res.warning}` : '');
  } else if (action === 'repair') {
    lrc = res.lrc || '';
    let how = '';
    if (res.match_method === 'fuzzy') {
      const score = Number(res.match_score) || 0;
      how = ' · ' + tr('按歌名模糊匹配（{platform}，相似度 {score}）：{title} - {artist}', { platform: res.song_platform || '', score: score.toFixed(2), title: res.matched_title || '', artist: res.matched_artist || '' });
    } else if (res.match_method === 'title') {
      how = ' · ' + tr('按歌名精确匹配（{platform}）：{title} - {artist}', { platform: res.song_platform || '', title: res.matched_title || '', artist: res.matched_artist || '' });
    } else if (res.source === 'qq') {
      how = ' · ' + tr('QQ 歌曲 ID：{id}', { id: res.qq_mid || '' });
    } else {
      how = ' · ' + tr('歌曲 ID：{id}', { id: res.song_id || '' });
    }
    if ((res.match_method === 'title' || res.match_method === 'fuzzy') && entry.info) {
      entry.info.netease_id = res.source === 'qq' ? null : (res.song_id || null);
      entry.info.qq_mid = res.source === 'qq' ? (res.qq_mid || '') : '';
    }
    detail = (res.replaced_original ? tr('已补全信息并覆盖原文件：{path}', { path: res.path || '' }) : tr('已补全信息并生成新文件：{path}', { path: res.path || '' }))
      + how
      + (res.lrc ? tr(' · 歌词文件：{path}', { path: res.lrc }) : '')
      + (res.warning ? ` · ${res.warning}` : '');
  } else {
    const platform = res.source === 'qq' ? 'QQ 音乐' : '网易云音乐';
    const idText = res.source === 'qq' ? String(res.qq_mid || '') : String(res.song_id || '');
    metaOnly = true;
    if (res.already) {
      skipped = true;
      detail = tr('已有歌曲 ID（{platform}）：{id}，未重复写入', { platform, id: idText });
    } else {
      detail = tr('已写入歌曲 ID（{platform}）：{id} · 按歌名精确匹配：{title} - {artist}', { platform, id: idText, title: res.matched_title || (entry.info && entry.info.title) || '', artist: res.matched_artist || '' });
      if (entry.info) {
        entry.info.netease_id = res.source === 'qq' ? null : (res.song_id || null);
        entry.info.qq_mid = res.source === 'qq' ? (res.qq_mid || '') : '';
        entry.info.song_source = res.source || '';
      }
    }
  }
  // Completed items leave the pending list and are archived into "Completed tasks".
  c.files = c.files.filter(f => f !== entry);
  c.batchSettled = (c.batchSettled || 0) + 1;
  if (skipped) c.runSkipped = (c.runSkipped || 0) + 1; else c.runDone = (c.runDone || 0) + 1;
  const hist = {
    id: `${Date.now()}-${action === 'convert' ? 'convert' : 'repair'}-${entry.id}-${Math.random().toString(36).slice(2, 6)}`,
    type: action === 'convert' ? 'convert' : 'repair',
    name: entry.name, path: res.path || '', lrc: lrc || '', detail, completedAt: Date.now(),
  };
  if (metaOnly) hist.metaOnly = true;
  c.history.unshift(hist);
  persistConvertHistory();
}
function applyToolError(entry, action, e) {
  const c = state.convert;
  const seq = c.runSeq;
  const msg = String(e && e.message ? e.message : e);
  const cancelled = entry.cancelRequested || c.stopRequested || msg.includes('已取消');
  entry.paused = false; entry.pausedByQueue = false; entry.speed = 0; entry.eta = 0; entry.retryMsg = '';
  if (cancelled) {
    entry.status = 'ready'; entry.action = ''; entry.taskKey = '';
    entry.percent = 0; entry.received = 0; entry.total = 0; entry.stage = ''; entry.cancelRequested = false; entry.error = '';
    entry.skipRunSeq = c.stopRequested ? -1 : seq;
    return;
  }
  entry.status = 'failed'; entry.failedAction = action; entry.error = msg; entry.failedAt = Date.now();
  entry.action = ''; entry.taskKey = ''; entry.cancelRequested = false;
  c.batchSettled = (c.batchSettled || 0) + 1;
  c.runFailed = (c.runFailed || 0) + 1;
  flashTaskbar();
  toast(tr('任务失败：{name}', { name: entry.name }), 'err');
}
async function togglePauseTools() {
  const c = state.convert;
  if (!c.running) return;
  if (c.paused) {
    c.paused = false;
    for (const e of c.files) {
      if (e.status === 'working' && e.pausedByQueue) {
        e.pausedByQueue = false; e.paused = false; e.retryMsg = tr('正在继续…');
        try { await invoke('pause_download', { taskKey: e.taskKey, paused: false }); } catch (_) {}
      }
    }
    renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
    toolDispatch();
  } else {
    c.paused = true;
    for (const e of c.files) {
      if (e.status === 'working' && e.action === 'repair' && !e.paused) {
        e.paused = true; e.pausedByQueue = true; e.retryMsg = tr('正在暂停…'); e.speed = 0; e.eta = 0;
        try { await invoke('pause_download', { taskKey: e.taskKey, paused: true }); } catch (_) {}
      }
    }
    renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
  }
}
async function stopToolsInternal() {
  const c = state.convert;
  if (!c.running) return;
  c.stopRequested = true;
  c.paused = false;
  for (const e of c.files) {
    if (e.status === 'working') {
      e.cancelRequested = true; e.pausedByQueue = false; e.retryMsg = tr('正在取消…'); e.speed = 0; e.eta = 0;
      if (e.paused) {
        e.paused = false;
        try { invoke('pause_download', { taskKey: e.taskKey, paused: false }).catch(() => {}); } catch (_) {}
      }
      if (e.taskKey) { try { invoke('cancel_download', { taskKey: e.taskKey }).catch(() => {}); } catch (_) {} }
    }
  }
  renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
  if (c.activeWorkers === 0) finishToolStop();
}
async function stopToolsWithConfirm() {
  const c = state.convert;
  if (!c.running) return;
  if (state.taskTab === 'convert' || state.taskTab === 'repair') {
    const curType = state.taskTab === 'convert' ? 'convert' : 'repair';
    if (toolTypeOfAction(c.action) !== curType) return;
  }
  const ok = await askConfirm(tr('确定要结束当前任务吗？正在进行的任务将被取消，未开始的项目会保留在列表中。'), tr('结束任务'));
  if (!ok) return;
  await stopToolsInternal();
}
async function clearToolsInternal() {
  const c = state.convert;
  for (const e of c.files) {
    if (e.status === 'working' && e.taskKey) {
      if (e.paused) { try { invoke('pause_download', { taskKey: e.taskKey, paused: false }).catch(() => {}); } catch (_) {} }
      try { invoke('cancel_download', { taskKey: e.taskKey }).catch(() => {}); } catch (_) {}
    }
  }
  c.runSeq++;
  c.running = false; c.paused = false; c.stopRequested = false; c.activeWorkers = 0;
  c.files = []; c.statusText = ''; c.action = '';
  releaseToolHold();
  const statusEl = $('convertRunStatus'); if (statusEl) statusEl.textContent = '';
  renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
}
async function clearToolsWithConfirm() {
  const c = state.convert;
  if (!(c.files || []).length) return;
  if (toolsActivelyRunning()) return;
  const ok = await askConfirm(tr('确定要清空当前列表吗？未完成的任务将被移除。'), tr('清空列表'));
  if (!ok) return;
  await clearToolsInternal();
}
function retryToolEntry(id) {
  const c = state.convert;
  const entry = (c.files || []).find(f => f.id === id);
  if (!entry || entry.status !== 'failed') return;
  const action = entry.failedAction || (c.mode === 'repair' ? 'repair' : 'convert');
  entry.status = 'ready'; entry.failedAction = ''; entry.error = ''; entry.skipRunSeq = -1;
  renderConvertFileList(); refreshTaskControlsUi();
  if (!c.running) startToolBatch(action);
}
async function togglePauseConvertEntry(id) {
  const entry = (state.convert.files || []).find(f => f.id === id);
  if (!entry || entry.status !== 'working' || entry.action !== 'repair' || !entry.taskKey) return;
  const next = !entry.paused;
  entry.paused = next; entry.pausedByQueue = false; entry.retryMsg = next ? tr('正在暂停…') : tr('正在继续…');
  if (next) { entry.speed = 0; entry.eta = 0; }
  renderConvertFileList();
  try {
    const res = await invoke('pause_download', { taskKey: entry.taskKey, paused: next });
    if ((!res || !res.ok) && entry.status === 'working' && entry.paused === next) { entry.paused = !next; entry.retryMsg = ''; renderConvertFileList(); }
  } catch (e) {
    if (entry.status === 'working' && entry.paused === next) { entry.paused = !next; entry.retryMsg = ''; renderConvertFileList(); toast(String(e), 'err'); }
  }
}
function cancelConvertEntry(id) {
  const entry = (state.convert.files || []).find(f => f.id === id);
  if (!entry || entry.status !== 'working' || entry.cancelRequested) return;
  entry.cancelRequested = true; entry.pausedByQueue = false; entry.retryMsg = tr('正在取消…'); entry.speed = 0; entry.eta = 0;
  entry.skipRunSeq = state.convert.runSeq;
  if (entry.paused) {
    entry.paused = false;
    try { invoke('pause_download', { taskKey: entry.taskKey, paused: false }).catch(() => {}); } catch (_) {}
  }
  renderConvertFileList();
  if (entry.taskKey) { try { invoke('cancel_download', { taskKey: entry.taskKey }).catch(() => {}); } catch (_) {} }
}
async function startToolBatch(action) {
  const c = state.convert;
  if (c.running) return;
  const files = c.files || [];
  if (!files.length) { toast(tr('请先导入音频文件'), 'err'); return; }
  if (action !== 'convert' && !isAnyPlatformLoggedIn()) { toast(tr('请先登录网易云音乐或 QQ 音乐账号后再使用补全功能'), 'err'); return; }
  await commitQuickSettings();
  const taskSettings = currentSettingsSnapshot();
  const convertOptions = action === 'convert' ? readConvertOptionsFromControls() : null;
  closeConvertQuickSettings();
  // Probe failures become failed items for this action: marked, skipped, and reported.
  let addedFail = false;
  for (const e of files) {
    if (e.status === 'error') {
      e.status = 'failed'; e.failedAction = action; e.error = e.error || tr('无法读取音频文件'); e.failedAt = Date.now(); addedFail = true;
    }
    if (e.status === 'ready') e.skipRunSeq = -1;
  }
  const ready = files.filter(e => e.status === 'ready');
  if (!ready.length) {
    renderConvertFileList(); refreshTaskControlsUi();
    if (addedFail) { flashTaskbar(); toast(tr('没有可处理的音频文件（存在无法读取的文件）'), 'err'); }
    else toast(tr('没有待处理的项目'), 'err');
    return;
  }
  if (addedFail) flashTaskbar();
  const wantMode = action === 'convert' ? 'convert' : 'repair';
  if (c.mode !== wantMode) {
    c.mode = wantMode;
    if (state.taskTab === 'convert' || state.taskTab === 'repair') state.taskTab = wantMode;
    setConvertMode(wantMode, true);
  }
  c.action = action; c.running = true; c.paused = false; c.stopRequested = false;
  c.runSeq++;
  c.activeWorkers = 0;
  c.batchSettings = taskSettings; c.batchOptions = convertOptions;
  c.batchTotal = ready.length; c.batchSettled = 0; c.runDone = 0; c.runFailed = 0; c.runSkipped = 0;
  c.statusText = '';
  const type = toolTypeOfAction(action);
  state.taskbarOrder[type] = Date.now();
  if (!c.holdActive) { c.holdActive = true; try { await invoke('begin_download_hold'); } catch (_) {} }
  const statusEl = $('convertRunStatus'); if (statusEl) statusEl.textContent = '';
  renderConvertFileList(); refreshTaskControlsUi(); renderDownloadNav();
  toolDispatch();
}
async function runConvertOrRepair() { await startToolBatch(state.convert.mode === 'repair' ? 'repair' : 'convert'); }
async function runFillSongId() { await startToolBatch('fill'); }
async function togglePauseAllTasks() {
  const dActive = downloadRemainingCount() > 0;
  const tActive = state.convert.running;
  if (!dActive && !tActive) return;
  const allPaused = (!dActive || downloadsPausedState()) && (!tActive || toolsPausedUi());
  if (allPaused) {
    if (dActive) resumeDownloadsInternal();
    if (tActive && state.convert.paused) await togglePauseTools();
  } else {
    if (dActive && !downloadsPausedState()) await pauseDownloadsInternal();
    if (tActive && !state.convert.paused) await togglePauseTools();
  }
}
async function stopAllTasks() {
  const dActive = downloadRemainingCount() > 0 || state.tasks.some(t => t.status === 'running');
  const tActive = state.convert.running;
  if (!dActive && !tActive) return;
  const ok = await askConfirm(tr('确定要结束所有正在进行的任务吗？正在运行的任务将被取消，未开始的项目会保留在列表中。'), tr('结束任务'));
  if (!ok) return;
  if (dActive) await stopDownloadsInternal();
  if (tActive) await stopToolsInternal();
}
async function clearAllTasks() {
  if (downloadActivelyRunning() || toolsActivelyRunning()) return;
  const dAct = state.tasks.some(t => t.status !== 'done');
  const tAct = (state.convert.files || []).length > 0;
  if (!dAct && !tAct) return;
  const ok = await askConfirm(tr('确定要清空未完成的任务列表吗？'), tr('清空列表'));
  if (!ok) return;
  if (dAct) await clearActiveTasks();
  if (tAct) await clearToolsInternal();
  refreshTaskControlsUi();
}

// ==================== Login ====================
let loginQrId = null;
let loginStartSeq = 0;
function stopLoginPolling() {
  if (state.loginTimer) { clearTimeout(state.loginTimer); state.loginTimer = null; }
  loginQrId = null;
  loginStartSeq++;
}
function loginPollActive(kind, id) {
  return state.loginTab === kind && loginQrId === id;
}

function openLogin(tab = 'netease') {
  $('loginModal').classList.remove('hidden');
  switchLoginTab(tab);
}
function closeLogin() {
  stopLoginPolling();
  $('loginModal').classList.add('hidden');
}

function switchLoginTab(tab) {
  stopLoginPolling();
  state.loginTab = tab;
  document.querySelectorAll('#loginTabs .tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  ['netease', 'wechat'].forEach(t => $('pane-' + t).classList.toggle('hidden', t !== tab));
  if (tab === 'netease' || tab === 'wechat') startQrLogin(tab);
}

function setLoginStatus(kind, msg, cls = '') {
  const el = $('status-' + kind);
  el.textContent = msg;
  el.className = 'login-status ' + cls;
}

async function startQrLogin(kind) {
  stopLoginPolling();
  const seq = ++loginStartSeq;
  const img = $('qr-' + kind), loading = $('qr-loading-' + kind);
  img.classList.remove('show'); img.removeAttribute('src');
  loading.classList.remove('hidden'); loading.textContent = tr('加载中…');
  setLoginStatus(kind, tr('正在获取二维码…'));
  try {
    const d = await invoke('start_login', { kind });
    if (seq !== loginStartSeq || state.loginTab !== kind) return;
    loginQrId = d.id;
    img.src = d.image; img.classList.add('show'); loading.classList.add('hidden');
    setLoginStatus(kind, kind === 'wechat' ? tr('请使用微信扫描二维码，并在微信中点击允许登录') : tr('请使用网易云音乐 App 扫码登录'));
    pollLogin(kind, d.id);
  } catch (e) {
    if (seq !== loginStartSeq || state.loginTab !== kind) return;
    loading.textContent = tr('获取失败');
    setLoginStatus(kind, String(e), 'err');
  }
}

async function pollLogin(kind, id) {
  if (!loginPollActive(kind, id)) return;
  try {
    const r = await invoke('poll_login', { kind, id });
    if (!loginPollActive(kind, id)) return;
    if (r.logged_in) {
      setLoginStatus(kind, tr('登录成功！'), 'ok');
      await afterLogin();
      return;
    }
    const rawMsg = state.language === 'en' ? '' : (r.message || '');
    if (r.code === 800 || r.code === 403) { setLoginStatus(kind, rawMsg || tr('二维码已失效，请刷新'), 'err'); return; }
    if (r.code === 802) setLoginStatus(kind, rawMsg || tr('已扫码，请在手机上确认'));
    else if (r.code === 801 || r.code === 408) setLoginStatus(kind, rawMsg || (kind === 'wechat' ? tr('等待使用微信扫码…') : tr('等待扫码…')));
    else if (r.message) setLoginStatus(kind, tr(r.message));
    if (loginPollActive(kind, id)) state.loginTimer = setTimeout(() => pollLogin(kind, id), kind === 'wechat' ? 300 : 2000);
  } catch (e) {
    if (!loginPollActive(kind, id)) return;
    setLoginStatus(kind, String(e), 'err');
    state.loginTimer = setTimeout(() => pollLogin(kind, id), 3000);
  }
}

async function afterLogin() {
  stopLoginPolling();
  $('loginModal').classList.add('hidden');
  await refreshSession();
  prefetchLibraries();
  toast(tr('登录成功，会话已加密保存'), 'ok');
}

// ==================== QQ Music ====================
async function qqRefresh(force = false) {
  const prev = state.qq && state.qq.musicid;
  if (!state.qqLoaded || force) {
    try {
      const s = await invoke('qq_status');
      state.qq = s && s.logged_in ? s : null;
    } catch (_) { state.qq = null; }
    state.qqLoaded = true;
  }
  const now = state.qq && state.qq.musicid;
  if (prev !== now) {
    state.cache.qq = { home: null, library: null };
    state.likedSets.qq = new Set();
    state.likedReady.qq = false;
    state.libraryLoading.qq = null;
    updateFavoriteUI(false);
    if (state.qq) prefetchLibraries();
  }
  renderAccountArea();
  if (state.view === 'account') renderAccountView();
  if (state.qq) {
    if (state.view === 'home' && state.homePlatform === 'qq') loadHomeContent(false);
    if (state.view === 'library' && state.libraryPlatform === 'qq') loadLibrary(false);
  }
}

let qqQrKind = null, qqQrTimer = null;
function qqStopPoll() { if (qqQrTimer) { clearTimeout(qqQrTimer); qqQrTimer = null; } qqQrKind = null; }
async function qqQrLogin(kind) {
  qqStopPoll();
  qqQrKind = kind;
  const panel = $('qqQrPanel'); if (!panel) return;
  panel.classList.remove('hidden');
  const img = $('qqQrImg'), loading = $('qqQrLoading'), st = $('qqQrStatus');
  img.classList.remove('show'); img.removeAttribute('src'); loading.classList.remove('hidden'); loading.textContent = tr('加载中…');
  st.textContent = tr('正在获取二维码…'); st.className = 'login-status';
  try {
    const d = await invoke('qq_login_start', { kind });
    if (qqQrKind !== kind) return;
    img.src = d.image; img.classList.add('show'); loading.classList.add('hidden');
    st.textContent = kind === 'wx' ? tr('请使用微信扫描二维码，并在微信中点击允许登录') : tr('请使用手机 QQ 扫码登录');
    qqPollQr(kind);
  } catch (e) { loading.textContent = tr('获取失败'); st.textContent = String(e); st.className = 'login-status err'; }
}
async function qqPollQr(kind) {
  if (qqQrKind !== kind) return;
  try {
    const r = await invoke('qq_login_poll', { kind });
    if (qqQrKind !== kind) return;
    if (r.logged_in) {
      const st = $('qqQrStatus'); if (st) { st.textContent = tr('登录成功！'); st.className = 'login-status ok'; }
      qqStopPoll(); state.qq = null; state.qqLoaded = false;
      await qqRefresh(true);
      toast(tr('QQ 音乐登录成功'), 'ok');
      return;
    }
    const st = $('qqQrStatus'); if (!st) return;
    const rawQqMsg = state.language === 'en' ? '' : (r.message || '');
    st.textContent = rawQqMsg || (r.code === 801 ? tr('等待扫码…') : r.code === 802 ? tr('已扫码，请确认') : '');
    st.className = 'login-status';
    if (r.code === 800 || r.code === 403) { st.className = 'login-status err'; return; }
    qqQrTimer = setTimeout(() => qqPollQr(kind), kind === 'wx' ? 300 : 2000);
  } catch (e) { const st = $('qqQrStatus'); if (st) { st.textContent = String(e); st.className = 'login-status err'; } qqQrTimer = setTimeout(() => qqPollQr(kind), 3000); }
}
function qqRefreshQr() { if (qqQrKind) qqQrLogin(qqQrKind); }
async function qqImport() {
  const text = $('qqCredInput').value.trim();
  const st = $('qqImportStatus');
  if (!text) { st.textContent = tr('请粘贴 credential.json 内容'); st.className = 'login-status err'; return; }
  st.textContent = tr('正在验证并加密保存凭证…'); st.className = 'login-status';
  try {
    await invoke('qq_import', { jsonText: text });
    st.textContent = tr('导入成功'); st.className = 'login-status ok';
    $('qqCredInput').value = '';
    state.qq = null; state.qqLoaded = false;
    await qqRefresh(true);
    toast(tr('QQ 音乐登录成功'), 'ok');
  } catch (e) { st.textContent = String(e); st.className = 'login-status err'; }
}

async function qqLogout() {
  qqStopPoll();
  await invoke('qq_logout');
  state.qq = null; state.qqLoaded = true; state.qqSongs.clear();
  state.cache.qq = { home: null, library: null };
  state.likedSets.qq = new Set();
  state.likedReady.qq = false;
  state.libraryLoading.qq = null;
  updateFavoriteUI(false);
  renderAccountArea();
  if (state.view === 'account') renderAccountView();
  if (state.view === 'library' && state.libraryPlatform === 'qq') loadLibrary(false);
  if (state.view === 'home' && state.homePlatform === 'qq') loadHomeContent(false);
  toast(tr('已退出 QQ 音乐'));
}

async function qqDownloadSong(mid, opts = {}) {
  const song = state.qqSongs.get(mid) || { mid, source: 'qq', name: tr('QQ 歌曲 {mid}', { mid }), artist: '' };
  const s = Object.assign({}, song, { source: 'qq', mid });
  return enqueueSingleDownload(s, opts);
}

// ==================== Settings ====================
const NAMING_DEFAULT = '{title} - {artist}';
function namingInput(platform) { return $(platform === 'qq' ? 'setQqNaming' : 'setNeNaming'); }
function namingPreviewEl(platform) { return $(platform === 'qq' ? 'setQqNamingPreview' : 'setNeNamingPreview'); }
function renderNamingSample(tpl) {
  const tplStr = (tpl || '').trim() || NAMING_DEFAULT;
  const title = tr('晴天'), artist = tr('周杰伦'), album = tr('叶惠美');
  return tplStr.replaceAll('{title}', title).replaceAll('{artist}', artist).replaceAll('{album}', album)
    .replaceAll('%title%', title).replaceAll('%artist%', artist).replaceAll('%album%', album);
}
function updateNamingPreview(platform) {
  const input = namingInput(platform); if (!input) return;
  const el = namingPreviewEl(platform);
  if (el) el.textContent = tr('实际示例：{sample}', { sample: renderNamingSample(input.value) });
}
function insertNaming(platform, token) {
  const input = namingInput(platform); if (!input) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  input.value = input.value.slice(0, start) + token + input.value.slice(end);
  input.focus();
  const pos = start + token.length;
  try { input.setSelectionRange(pos, pos); } catch (_) {}
  updateNamingPreview(platform);
  autoSaveSettings(false);
}
function resetNaming(platform) {
  const input = namingInput(platform); if (!input) return;
  input.value = NAMING_DEFAULT;
  updateNamingPreview(platform);
  autoSaveSettings(false);
}
function downloadDirTarget(platform) {
  const key = platform === 'qq' ? 'qq' : platform === 'mv' ? 'mv' : 'ne';
  return { key, input: $(key === 'qq' ? 'setQqDir' : key === 'mv' ? 'setMvDir' : 'setNeDir') };
}
function setDefaultDir(platform) {
  const dirs = state.defaultDirs || {};
  const { key, input } = downloadDirTarget(platform);
  if (input) input.value = dirs[key] || '';
  autoSaveSettings(true);
}
let pickingDir = false;
async function pickDownloadDir(platform) {
  if (pickingDir) return;
  pickingDir = true;
  const { key, input } = downloadDirTarget(platform);
  const dirs = state.defaultDirs || {};
  const current = ((input && input.value.trim()) || dirs[key] || '').trim();
  const title = key === 'qq' ? tr('选择 QQ 音乐下载目录') : key === 'mv' ? tr('选择 MV 保存目录') : tr('选择网易云音乐下载目录');
  try {
    const picked = await invoke('pick_folder', { defaultPath: current || null, title });
    if (picked && input) {
      input.value = picked;
      await autoSaveSettings(true);
    }
  } catch (e) { toast(String(e), 'err'); }
  finally { pickingDir = false; }
}
async function openFolderPath(path) {
  const target = String(path || '').trim();
  if (!target) { toast(tr('下载目录为空'), 'err'); return; }
  try { await invoke('open_download_folder', { path: target }); }
  catch (e) { toast(String(e), 'err'); }
}
function openDownloadDir(platform) {
  const dirs = state.defaultDirs || {};
  const { key, input } = downloadDirTarget(platform);
  const path = ((input && input.value.trim()) || dirs[key] || '').trim();
  return openFolderPath(path);
}

function effectiveTheme() {
  const pref = (state.settings && state.settings.theme) || 'system';
  if (pref === 'light' || pref === 'dark') return pref;
  try { return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (_) { return 'dark'; }
}
function applyThemeSetting() {
  const theme = effectiveTheme();
  document.documentElement.classList.toggle('liquid-glass', state.settings?.liquid_glass === true);
  document.documentElement.classList.toggle('motion-off', state.settings?.ui_animations === false);
  document.documentElement.classList.toggle('hide-translation', state.settings?.show_lyric_translation === false);
  document.documentElement.classList.toggle('square-covers', state.settings?.rounded_covers === false);
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.themePref = (state.settings && state.settings.theme) || 'system';
  document.documentElement.style.colorScheme = theme;
  refreshSystemAccent();
  syncLyricToolsUI();
}
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const reduceMotion = () => motionPreference.matches || state.settings?.ui_animations === false;
const scrollBehavior = () => reduceMotion() ? 'auto' : 'smooth';
const settingsChapters = [];
const optionGroups = new Map();
function syncSettingsDependencies() {
  for (const [select,group] of optionGroups) {
    group.querySelectorAll('input').forEach((input,i) => {
      const option = select.options[i];
      input.checked = option.selected;
      input.disabled = select.disabled || option.disabled;
      input.nextElementSibling.textContent = option.text.replace(/\s+\d+bit\s+.*$/i,'');
      input.parentElement.title = option.text;
    });
  }
}
// Arrange the continuous settings page as the tree from the product spec:
// 设置 → 下载, 转码, 补全, 界面与显示, 关于. 下载 contains 音频, 元数据, 歌词,
// 命名与编号, 下载记录, 保存位置 and 设备预设. Existing controls are moved (never
// cloned), so ids, listeners, saved values and option groups stay intact.
function buildSettingsChapters() {
  const tree = document.querySelector('#view-settings .settings-tree');
  if (!tree || tree.dataset.chapterized === '1') return;
  const group = id => $(id)?.closest('section.settings-group');
  const audio = group('setNeQuality'), metadata = group('setMetadataWrite'), lyrics = group('setLyricsSidecar');
  const naming = group('setAutoNumber'), records = group('setDeleteFileWithRecord'), locations = group('setNeDir'), preset = group('setDevicePreset');
  const convert = group('setConvertFormat'), repair = group('setRepairQualityNe');
  const theme = group('setTheme'), appearance = group('setLanguage');
  const githubPanel = $('settingsGithub');
  const versionPanel = $('aboutVersion')?.closest('.panel');
  const notePanel = $('settingsNote')?.closest('.panel');
  if (![audio, metadata, lyrics, naming, records, locations, preset, convert, repair, theme, appearance].every(Boolean)) return;

  const make = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
  const bodyOf = section => section.querySelector(':scope > .settings-group-body');
  const chapterTitle = label => { const h = make('h3', 'settings-l2 settings-chapter-title'); h.dataset.i18n = label; h.textContent = tr(label); return h; };
  const blockTitle = label => { const h = make('h4', 'settings-block-title'); h.dataset.i18n = label; h.textContent = tr(label); return h; };
  const reuse = (section, key, label) => {
    section.className = 'settings-chapter';
    section.dataset.chapter = key;
    const h = section.querySelector('.settings-l2');
    if (h) { h.classList.add('settings-chapter-title'); h.dataset.i18n = label; h.textContent = tr(label); }
    const head = section.querySelector(':scope > .settings-subhead');
    if (head) head.classList.add('settings-chapter-head');
    return { key, label, element: section };
  };

  // 下载: 音频 / 元数据 / 歌词 / 命名与编号 / 下载记录 / 保存位置 / 设备预设
  const download = make('section', 'settings-chapter');
  download.dataset.chapter = 'download';
  const downloadBody = make('div', 'settings-group-body');
  const addBlock = (key, titleKey, src) => {
    const block = make('div', 'settings-block');
    block.dataset.child = key;
    if (titleKey) {
      const title = blockTitle(titleKey);
      const tip = src ? src.querySelector(':scope > .settings-subhead > .info-tip') : null;
      if (tip) title.append(tip);
      block.append(title);
    }
    const body = src ? bodyOf(src) : null;
    if (body) block.append(body);
    downloadBody.append(block);
  };
  addBlock('download-audio', '音频', audio);
  addBlock('download-metadata', '元数据', metadata);
  addBlock('download-lyrics', '歌词', lyrics);
  addBlock('download-naming', '命名与编号', naming);
  addBlock('download-records', '下载记录', records);
  addBlock('download-locations', '保存位置', locations);
  addBlock('download-preset', '', preset);
  download.append(chapterTitle('下载'), downloadBody);

  // 界面与显示: 显示语言, 主题色, Cover Flow 歌词显示, 渐显封面, 界面动画, 液态玻璃按钮, 显示歌词译文, 实时频谱显示
  const appearanceBody = bodyOf(appearance);
  const themeRow = theme.querySelector('.settings-row');
  const languageRow = $('setLanguage')?.closest('.settings-row');
  if (appearanceBody && themeRow) {
    if (languageRow && languageRow.parentElement === appearanceBody) languageRow.after(themeRow);
    else appearanceBody.prepend(themeRow);
  }

  // 关于: 作者头像以及相关信息
  const about = make('section', 'settings-chapter');
  about.dataset.chapter = 'about';
  const aboutBody = make('div', 'settings-group-body');
  const aboutBlock = make('div', 'settings-block');
  aboutBlock.dataset.child = 'about-info';
  [githubPanel, versionPanel, notePanel].forEach((p, i) => {
    if (!p) return;
    if (i === 0) p.style.marginTop = '0';
    aboutBlock.append(p);
  });
  aboutBody.append(aboutBlock);
  about.append(chapterTitle('关于'), aboutBody);

  // 还原: restore every setting on this page to its default value.
  const resetChapter = make('section', 'settings-chapter');
  resetChapter.dataset.chapter = 'reset';
  const resetBody = make('div', 'settings-group-body');
  const resetBlock = make('div', 'settings-block');
  resetBlock.dataset.child = 'reset-settings';
  const resetTitle = blockTitle('还原默认设置');
  const resetRow = make('div', 'settings-row settings-row-top reset-settings-row');
  const resetText = make('div', 'settings-row-text');
  const resetDesc = make('div', 'settings-row-desc');
  resetDesc.dataset.i18n = '将所有设置恢复为默认值。不会影响已登录的账号与登录状态、收藏的歌曲、下载与任务记录、本地文件及当前播放状态。';
  resetDesc.textContent = tr(resetDesc.dataset.i18n);
  resetText.append(resetDesc);
  const resetBtn = make('button', 'btn btn-danger reset-settings-btn');
  resetBtn.type = 'button';
  resetBtn.id = 'resetAllSettingsBtn';
  resetBtn.dataset.i18n = '还原所有设置';
  resetBtn.textContent = tr('还原所有设置');
  resetBtn.onclick = () => resetAllSettings();
  resetRow.append(resetText, resetBtn);
  resetBlock.append(resetTitle, resetRow);
  resetBody.append(resetBlock);
  resetChapter.append(chapterTitle('还原'), resetBody);

  const chapters = [
    { key: 'download', label: '下载', element: download },
    reuse(convert, 'convert', '转码'),
    reuse(repair, 'repair', '补全'),
    reuse(appearance, 'appearance', '界面与显示'),
    { key: 'about', label: '关于', element: about },
    { key: 'reset', label: '还原', element: resetChapter },
  ];
  tree.replaceChildren(...chapters.map(c => c.element));
  tree.dataset.chapterized = '1';
  settingsChapters.push(...chapters);
}
function initSettingsNavigation() {
  const nav = $('settingsTabs'), main = document.querySelector('.main'), view = $('view-settings');
  buildSettingsChapters();
  if (nav) {
    nav.replaceChildren();
    for (const ch of settingsChapters) {
      const button = document.createElement('button');
      button.type = 'button'; button.dataset.chapter = ch.key;
      ch.element.id ||= `settings-chapter-${ch.key}`;
      button.setAttribute('aria-controls', ch.element.id);
      button.onclick = () => scrollSettingsTo(ch.element);
      nav.append(button);
      ch.button = button;
    }
  }
  for (const select of document.querySelectorAll('#view-settings select')) {
    if (['setDevicePreset','setConvertSampleRate','setConvertBitrate','setLanguage'].includes(select.id)) continue;
    const group = document.createElement('div');
    group.className = 'option-group';
    group.setAttribute('role','radiogroup');
    const label = document.querySelector(`label[for="${select.id}"]`);
    if (label) {
      label.id ||= select.id+'Label';
      group.setAttribute('aria-labelledby',label.id);
    }
    for (const option of select.options) {
      const wrap = document.createElement('label'), radio = document.createElement('input');
      radio.type='radio'; radio.name=select.id+'Choice'; radio.value=option.value;
      radio.onchange=()=>{
        if (!radio.checked) return;
        select.value=radio.value;
        select.dispatchEvent(new Event('change',{bubbles:true}));
        syncSettingsDependencies();
      };
      wrap.append(radio,document.createElement('span'));
      group.append(wrap);
    }
    select.hidden = true;
    select.after(group);
    optionGroups.set(select,group);
  }
  let frame;
  const refresh = () => {
    if (state.view !== 'settings' || frame) return;
    frame=requestAnimationFrame(()=>{frame=0;updateSettingsAnchor();});
  };
  if (main) main.addEventListener('scroll',refresh,{passive:true});
  const resize = new ResizeObserver(refresh);
  if (main) resize.observe(main);
  if (nav) resize.observe(nav);
  if (view) resize.observe(view);
  applySettingsTab();
}
function scrollSettingsTo(target) {
  if (!target) return;
  const main = document.querySelector('.main'), nav = $('settingsTabs');
  if (!main || !nav) return;
  const padTop = parseFloat(getComputedStyle(main).paddingTop) || 0;
  const top = main.scrollTop + target.getBoundingClientRect().top - main.getBoundingClientRect().top - padTop - nav.offsetHeight - 12;
  main.scrollTo({ top: Math.max(0, top), behavior: scrollBehavior() });
}
function positionSettingsMarker(nav, button) {
  if (!nav || !button) return;
  const rect = button.getBoundingClientRect(), width = rect.width, visibleWidth = nav.clientWidth;
  const left = rect.left - nav.getBoundingClientRect().left - nav.clientLeft + nav.scrollLeft;
  const outside = left < nav.scrollLeft || left + width > nav.scrollLeft + visibleWidth;
  if (nav.style.getPropertyValue('--marker-x') !== `${left}px`) nav.style.setProperty('--marker-x', `${left}px`);
  if (nav.style.getPropertyValue('--marker-width') !== `${width}px`) nav.style.setProperty('--marker-width', `${width}px`);
  if (button.getAttribute('aria-current') !== 'location') {
    nav.querySelector('[aria-current]')?.removeAttribute('aria-current');
    button.setAttribute('aria-current', 'location');
  }
  if (outside) nav.scrollTo({ left: left - (visibleWidth - width) / 2, behavior: scrollBehavior() });
}
function updateSettingsAnchor() {
  if (state.view !== 'settings' || !settingsChapters.length) return;
  const nav = $('settingsTabs'), main = document.querySelector('.main');
  if (!nav || !main) return;
  const line = nav.getBoundingClientRect().bottom + 12;
  const edge = line + 1.5;
  const atBottom = main.scrollTop + main.clientHeight >= main.scrollHeight - 2;
  let current = settingsChapters[0];
  if (atBottom) current = settingsChapters[settingsChapters.length - 1];
  else for (const ch of settingsChapters) { if (ch.element.getBoundingClientRect().top <= edge) current = ch; else break; }
  positionSettingsMarker(nav, current.button);
}
function applySettingsTab() {
  for (const ch of settingsChapters) if (ch.button) ch.button.textContent = tr(ch.label);
  const nav = $('settingsTabs');
  if (nav) nav.setAttribute('aria-label', tr('设置'));
  syncSettingsDependencies();
  requestAnimationFrame(updateSettingsAnchor);
}
function switchSettingsTab(tab) {
  const target = $(tab) || settingsChapters.find(ch => ch.key === tab)?.element;
  if (target) scrollSettingsTo(target);
}

function renderSettings() {
  const raw = state.settings || {};
  const s = Object.assign({}, raw);
  const set = (id, v) => { const el = $(id); if (!el) return; if (el.type === 'checkbox') el.checked = !!v; else el.value = v || ''; };
  const hasOpt = (id, v) => { const el = $(id); return el && [...el.options].some(o => o.value === v); };
  set('setNeQuality', hasOpt('setNeQuality', s.netease_quality) ? s.netease_quality : DEFAULT_NE_QUALITY);
  set('setQqQuality', hasOpt('setQqQuality', s.qq_quality) ? s.qq_quality : DEFAULT_QQ_QUALITY);
  set('setChannels', ['original', 'stereo', 'mono'].includes(s.channels) ? s.channels : 'original');
  set('setMetadataWrite', s.metadata_write !== false);
  set('setWriteCover', s.write_cover !== false);
  set('setRepairCover', s.repair_cover !== false);
  set('setHqCover', s.hq_cover !== false);
  set('setLyricsSidecar', s.lyrics_sidecar !== false);
  set('setLyricsEmbed', s.lyrics_embed !== false);
  set('setLyricsTranslation', ['classic', 'standard', 'none'].includes(s.lyrics_translation) ? s.lyrics_translation : 'standard');
  set('setTheme', ['system', 'dark', 'light'].includes(s.theme) ? s.theme : 'system');
  set('setDevicePreset', ['original', 'mp3', 'pen', 'bbk'].includes(s.device_preset) ? s.device_preset : 'original');
  set('setNeDir', s.netease_dir || (state.defaultDirs && state.defaultDirs.ne) || '');
  set('setNeNaming', s.netease_naming || NAMING_DEFAULT);
  set('setQqDir', s.qq_dir || (state.defaultDirs && state.defaultDirs.qq) || '');
  set('setMvDir', s.mv_dir || (state.defaultDirs && state.defaultDirs.mv) || '');
  set('setQqNaming', s.qq_naming || NAMING_DEFAULT);
  set('setLanguage', normalizeLangPref(s.language));
  set('setCoverflowLyrics', s.coverflow_lyrics || 'auto');
  set('setSpectrumEnabled', s.spectrum_enabled !== false);
  set('setLiquidGlass', s.liquid_glass === true);
  set('setUiAnimations', s.ui_animations !== false);
  set('setShowLyricTranslation', s.show_lyric_translation !== false);
  set('setAutoNumber', s.auto_number !== false);
  set('setProgressiveCover', s.progressive_cover === true);
  set('setRoundedCovers', s.rounded_covers !== false);
  set('setDeleteFileWithRecord', s.delete_file_on_record_remove === true);
  set('setConvertFormat', ['mp3', 'flac', 'm4a', 'ogg', 'wav'].includes(s.convert_format) ? s.convert_format : 'mp3');
  set('setConvertSampleRate', ['source', '32000', '44100', '48000', '96000', '192000'].includes(s.convert_sample_rate) ? s.convert_sample_rate : DEFAULT_CONVERT_SR);
  set('setConvertBitrate', ['source', '128', '160', '192', '256', '320'].includes(s.convert_bitrate) ? s.convert_bitrate : DEFAULT_CONVERT_BR);
  set('setConvertChannels', ['original', 'stereo', 'mono'].includes(s.convert_channels) ? s.convert_channels : DEFAULT_CONVERT_CH);
  set('setConvertKeepMetadata', s.convert_keep_metadata !== false);
  set('setConvertKeepCover', s.convert_keep_cover !== false);
  set('setConvertKeepLyricsFile', s.convert_keep_lyrics_file !== false);
  set('setConvertKeepLyricsEmbed', s.convert_keep_lyrics_embed !== false);
  set('setConvertOverwriteOriginal', s.convert_overwrite_original !== false);
  set('setConvertOutputDir', s.convert_output_dir || '');
  set('setRepairQualityNe', hasOpt('setRepairQualityNe', s.repair_quality_ne) ? s.repair_quality_ne : DEFAULT_REPAIR_QUALITY);
  set('setRepairQualityQq', hasOpt('setRepairQualityQq', s.repair_quality_qq) ? s.repair_quality_qq : DEFAULT_REPAIR_QUALITY);
  set('setRepairChannels', ['highest', 'original', 'stereo', 'mono'].includes(s.repair_channels) ? s.repair_channels : DEFAULT_REPAIR_CHANNELS);
  set('setRepairOutputDir', s.repair_output_dir || '');
  set('setRepairOverwriteOriginal', s.repair_overwrite_original !== false);
  set('setRepairMatchMode', s.repair_match_mode === 'fuzzy' ? 'fuzzy' : 'exact');
  if (typeof syncConvertQuickSettings === 'function') syncConvertQuickSettings();
  const dirs = state.defaultDirs || {};
  const neDir = $('setNeDir'), qqDir = $('setQqDir'), mvDir = $('setMvDir');
  const musicDefault = tr('默认：系统 Music 文件夹');
  if (neDir) neDir.placeholder = dirs.ne ? tr('默认：{dir}', { dir: dirs.ne }) : musicDefault;
  if (qqDir) qqDir.placeholder = dirs.qq ? tr('默认：{dir}', { dir: dirs.qq }) : musicDefault;
  if (mvDir) mvDir.placeholder = dirs.mv ? tr('默认：{dir}', { dir: dirs.mv }) : musicDefault;
  syncSettingsDependencies();
  updateNamingPreview('ne');
  updateNamingPreview('qq');
  applySettingsTab();
}

// One-click presets: only adjust download-related settings, never lock or touch
// save locations, theme, language, cover flow lyrics or spectrum settings.
function applyDevicePreset(preset) {
  const s = state.settings || (state.settings = {});
  const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
  const setChk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
  if (preset === 'mp3') {
    setVal('setNeQuality', 'exhigh');
    setVal('setQqQuality', 'M800');
    setVal('setChannels', 'stereo');
    setChk('setMetadataWrite', true);
    setChk('setWriteCover', true);
    setChk('setRepairCover', true);
    setChk('setHqCover', false);
    s.cover_limit = 300;
    setChk('setLyricsSidecar', true);
    setVal('setLyricsTranslation', 'standard');
    setChk('setLyricsEmbed', false);
  } else if (preset === 'bbk') {
    setVal('setNeQuality', 'exhigh');
    setVal('setQqQuality', 'M800');
    setVal('setChannels', 'stereo');
    setChk('setMetadataWrite', false);
    setChk('setWriteCover', false);
    setChk('setRepairCover', false);
    setChk('setHqCover', false);
    s.cover_limit = 0;
    setChk('setLyricsSidecar', false);
    setVal('setLyricsTranslation', 'none');
    setChk('setLyricsEmbed', false);
  } else if (preset === 'pen') {
    setVal('setNeQuality', 'hires');
    setVal('setQqQuality', 'Q000');
    setVal('setChannels', 'stereo');
    setChk('setMetadataWrite', true);
    setChk('setWriteCover', true);
    setChk('setRepairCover', true);
    setChk('setHqCover', true);
    s.cover_limit = 500;
    setChk('setLyricsSidecar', true);
    setVal('setLyricsTranslation', 'none');
    setChk('setLyricsEmbed', false);
  } else {
    preset = 'original';
    setVal('setNeQuality', DEFAULT_NE_QUALITY);
    setVal('setQqQuality', DEFAULT_QQ_QUALITY);
    setVal('setChannels', 'original');
    setChk('setMetadataWrite', true);
    setChk('setWriteCover', true);
    setChk('setRepairCover', true);
    setChk('setHqCover', true);
    s.cover_limit = 500;
    setChk('setLyricsSidecar', true);
    setVal('setLyricsTranslation', 'standard');
    setChk('setLyricsEmbed', true);
  }
  s.device_preset = preset;
  setVal('setDevicePreset', preset);
  syncSettingsDependencies();
  autoSaveSettings(true);
}

// ---------- Auto-saving settings (no explicit save button) ----------
let settingsSaveTimer = null;
let settingsSaveSeq = 0;
let settingsSaveQueue = Promise.resolve();
function collectSettingsFromDom() {
  const cur = state.settings || {};
  const val = (id, fallback) => { const el = $(id); return el ? el.value : fallback; };
  const chk = (id, fallback) => { const el = $(id); return el ? el.checked : fallback; };
  const neQ = val('setNeQuality', cur.netease_quality || DEFAULT_NE_QUALITY);
  const qqQ = val('setQqQuality', cur.qq_quality || DEFAULT_QQ_QUALITY);
  return Object.assign({}, cur, {
    netease_quality: NE_QUALITY_VALUES.includes(neQ) ? neQ : DEFAULT_NE_QUALITY,
    qq_quality: QQ_QUALITY_VALUES.includes(qqQ) ? qqQ : DEFAULT_QQ_QUALITY,
    metadata_write: chk('setMetadataWrite', cur.metadata_write !== false),
    write_cover: chk('setWriteCover', cur.write_cover !== false),
    repair_cover: chk('setRepairCover', cur.repair_cover !== false),
    hq_cover: chk('setHqCover', cur.hq_cover !== false),
    cover_limit: [0, 300, 500].includes(Number(cur.cover_limit)) ? Number(cur.cover_limit) : 500,
    channels: val('setChannels', cur.channels || 'original') || 'original',
    lyrics_sidecar: chk('setLyricsSidecar', cur.lyrics_sidecar !== false),
    lyrics_embed: chk('setLyricsEmbed', cur.lyrics_embed !== false),
    lyrics_translation: (() => { const v = val('setLyricsTranslation', cur.lyrics_translation || 'standard'); return ['classic', 'standard', 'none'].includes(v) ? v : 'standard'; })(),
    theme: (() => { const v = val('setTheme', cur.theme || 'system'); return ['system', 'dark', 'light'].includes(v) ? v : 'system'; })(),
    device_preset: (() => { const v = val('setDevicePreset', cur.device_preset || 'original'); return ['original', 'mp3', 'pen', 'bbk'].includes(v) ? v : 'original'; })(),
    delete_file_on_record_remove: chk('setDeleteFileWithRecord', cur.delete_file_on_record_remove === true),
    convert_format: (() => { const v = val('setConvertFormat', cur.convert_format || 'mp3'); return ['mp3', 'flac', 'm4a', 'ogg', 'wav'].includes(v) ? v : 'mp3'; })(),
    convert_sample_rate: (() => { const v = val('setConvertSampleRate', cur.convert_sample_rate || DEFAULT_CONVERT_SR); return ['source', '32000', '44100', '48000', '96000', '192000'].includes(v) ? v : DEFAULT_CONVERT_SR; })(),
    convert_bitrate: (() => { const v = val('setConvertBitrate', cur.convert_bitrate || DEFAULT_CONVERT_BR); return ['source', '128', '160', '192', '256', '320'].includes(v) ? v : DEFAULT_CONVERT_BR; })(),
    convert_channels: (() => { const v = val('setConvertChannels', cur.convert_channels || DEFAULT_CONVERT_CH); return ['original', 'stereo', 'mono'].includes(v) ? v : DEFAULT_CONVERT_CH; })(),
    convert_keep_metadata: chk('setConvertKeepMetadata', cur.convert_keep_metadata !== false),
    convert_keep_cover: chk('setConvertKeepCover', cur.convert_keep_cover !== false),
    convert_keep_lyrics_file: chk('setConvertKeepLyricsFile', cur.convert_keep_lyrics_file !== false),
    convert_keep_lyrics_embed: chk('setConvertKeepLyricsEmbed', cur.convert_keep_lyrics_embed !== false),
    convert_overwrite_original: chk('setConvertOverwriteOriginal', cur.convert_overwrite_original !== false),
    convert_output_dir: $('setConvertOutputDir') ? $('setConvertOutputDir').value.trim() : (cur.convert_output_dir || ''),
    repair_upgrade_audio: false,
    repair_overwrite_original: chk('setRepairOverwriteOriginal', cur.repair_overwrite_original !== false),
    repair_match_mode: (() => { const v = val('setRepairMatchMode', cur.repair_match_mode || 'exact'); return v === 'fuzzy' ? 'fuzzy' : 'exact'; })(),
    repair_quality_ne: (() => { const v = val('setRepairQualityNe', cur.repair_quality_ne || DEFAULT_REPAIR_QUALITY); return REPAIR_QUALITY_NE_VALUES.includes(v) ? v : DEFAULT_REPAIR_QUALITY; })(),
    repair_quality_qq: (() => { const v = val('setRepairQualityQq', cur.repair_quality_qq || DEFAULT_REPAIR_QUALITY); return REPAIR_QUALITY_QQ_VALUES.includes(v) ? v : DEFAULT_REPAIR_QUALITY; })(),
    repair_channels: (() => { const v = val('setRepairChannels', cur.repair_channels || DEFAULT_REPAIR_CHANNELS); return ['highest', 'original', 'stereo', 'mono'].includes(v) ? v : DEFAULT_REPAIR_CHANNELS; })(),
    repair_output_dir: $('setRepairOutputDir') ? $('setRepairOutputDir').value.trim() : (cur.repair_output_dir || ''),
    netease_dir: ($('setNeDir') ? $('setNeDir').value.trim() : (cur.netease_dir || '')),
    qq_dir: ($('setQqDir') ? $('setQqDir').value.trim() : (cur.qq_dir || '')),
    mv_dir: ($('setMvDir') ? $('setMvDir').value.trim() : (cur.mv_dir || '')),
    netease_naming: ($('setNeNaming') ? $('setNeNaming').value.trim() : '') || cur.netease_naming || NAMING_DEFAULT,
    qq_naming: ($('setQqNaming') ? $('setQqNaming').value.trim() : '') || cur.qq_naming || NAMING_DEFAULT,
    language: normalizeLangPref($('setLanguage') ? $('setLanguage').value : (cur.language || 'auto')),
    progressive_cover: chk('setProgressiveCover', cur.progressive_cover === true),
    rounded_covers: chk('setRoundedCovers', cur.rounded_covers !== false),
    liquid_glass: chk('setLiquidGlass', cur.liquid_glass === true),
    ui_animations: chk('setUiAnimations', cur.ui_animations !== false),
    show_lyric_translation: chk('setShowLyricTranslation', cur.show_lyric_translation !== false),
    coverflow_lyrics: $('setCoverflowLyrics') ? $('setCoverflowLyrics').value : (cur.coverflow_lyrics || 'auto'),
    spectrum_enabled: chk('setSpectrumEnabled', cur.spectrum_enabled !== false),
    auto_number: chk('setAutoNumber', cur.auto_number !== false),
  });
}
function setSettingsStatus(text, cls = 'ok') {
  const st = $('settingsStatus');
  if (!st) return;
  st.textContent = text || '';
  st.className = 'login-status settings-autosave-status' + (text ? ' ' + cls : '');
}
async function autoSaveSettings(immediate = false) {
  if (settingsSaveTimer) { clearTimeout(settingsSaveTimer); settingsSaveTimer = null; }
  if (!immediate) {
    settingsSaveTimer = setTimeout(() => { settingsSaveTimer = null; autoSaveSettings(true); }, 320);
    return;
  }
  const s = collectSettingsFromDom();
  const seq = ++settingsSaveSeq;
  // Unlock the AudioContext during the user gesture when the spectrum is enabled.
  if (s.spectrum_enabled) warmSpectrumAudio();
  try {
    // Serialize complete snapshots so a slower older request cannot overwrite
    // a newer change on disk. Keep the queue usable after a failed save.
    const request = settingsSaveQueue.catch(() => {}).then(() => invoke('save_settings', { settings: s }));
    settingsSaveQueue = request;
    const saved = await request;
    if (seq !== settingsSaveSeq) return;
    state.settings = saved;
    applyThemeSetting();
    syncSettingsDependencies();
    if (state.coverFlow && state.coverFlow.open) syncCoverFlowLyric(true);
    applySpectrumSetting();
    if (typeof syncConvertQuickSettings === 'function') syncConvertQuickSettings();
    setSettingsStatus(tr('已自动保存'), 'ok');
    clearTimeout(autoSaveSettings._hide);
    autoSaveSettings._hide = setTimeout(() => { if (seq === settingsSaveSeq) setSettingsStatus('', 'ok'); }, 2200);
  } catch (e) {
    if (seq === settingsSaveSeq) { setSettingsStatus(String(e), 'err'); toast(String(e), 'err'); }
  }
}

async function resetAllSettings() {
  const ok = await askConfirm(
    tr('确定要将所有设置还原为默认值吗？账号与登录状态、收藏歌曲、下载与任务记录、本地文件及播放状态不会被影响。'),
    tr('还原所有设置')
  );
  if (!ok) return;
  // Cancel a pending debounce and serialize behind any in-flight save so an
  // older snapshot can never overwrite the freshly reset defaults on disk.
  if (settingsSaveTimer) { clearTimeout(settingsSaveTimer); settingsSaveTimer = null; }
  const seq = ++settingsSaveSeq;
  try {
    const request = settingsSaveQueue.catch(() => {}).then(() => invoke('reset_settings'));
    settingsSaveQueue = request;
    const saved = await request;
    if (seq !== settingsSaveSeq) return;
    state.settings = saved;
    normalizeSettingsOptionLists();
    renderSettings();
    applyThemeSetting();
    if (typeof applySpectrumSetting === 'function') applySpectrumSetting();
    if (typeof refreshCoverLoadingForSetting === 'function') refreshCoverLoadingForSetting();
    const eff = await resolveEffectiveLanguage(saved.language);
    applyLanguage(eff);
    renderSettings();
    setSettingsStatus(tr('已还原为默认设置'), 'ok');
    clearTimeout(autoSaveSettings._hide);
    autoSaveSettings._hide = setTimeout(() => setSettingsStatus('', 'ok'), 2200);
    toast(tr('已还原所有设置为默认值'));
  } catch (e) {
    setSettingsStatus(String(e), 'err');
    toast(String(e), 'err');
  }
}

// ==================== Player ====================
const NE_QUALITIES = NE_QUALITY_OPTIONS;
const QQ_QUALITIES = QQ_QUALITY_OPTIONS;
const DEFAULT_THEME = '210, 210, 214';
// Derive a higher-resolution cover URL for large displays.  QQ Music's
// photo_new service supports fixed buckets (300/500/800/1200; R1000 is 404);
// NetEase's image CDN accepts a `param={w}y{h}` resize query, but it crops
// non-square artwork to the requested box. Match the natural aspect ratio so
// irregular covers keep their full shape, and leave unknown shapes untouched.
function hiresCoverUrl(url, size = 1200, aspect = 0) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  if (/^(data:|blob:)/i.test(raw)) return raw;
  const qq = raw.replace(/(\/T\d{3})(?:R\d+x\d+)?(M000[^/?#]+\.(?:jpe?g|png|webp))/i, `$1R${size}x${size}$2`);
  if (qq !== raw) return qq;
  if (/music\.126\.net/i.test(raw)) {
    const ar = Number(aspect) > 0 ? Number(aspect) : coverAspectFor(raw);
    if (!(ar > 0)) return raw;
    let w = size, h = size;
    if (ar >= 1) h = Math.max(1, Math.round(size / ar));
    else w = Math.max(1, Math.round(size * ar));
    try {
      const u = new URL(raw);
      u.searchParams.set('param', `${w}y${h}`);
      return u.toString();
    } catch (_) {}
  }
  return raw;
}
const audioEl = () => $('audio');
function songSource(s) { return s.source === 'qq' ? 'qq' : 'ne'; }
function songKey(s) { return s.source === 'qq' ? s.mid : String(s.id); }
function songPlaybackKey(s) { return s ? `${songSource(s)}:${songKey(s)}` : ''; }
function songSourceName(s) { return songSource(s) === 'qq' ? tr('QQ 音乐') : tr('网易云音乐'); }

// ==================== Favorites (like / unlike) ====================
function favKeyFor(platform, song) {
  if (!song) return '';
  if (platform === 'qq') {
    const mid = song.mid != null ? String(song.mid).trim() : '';
    if (mid) return mid;
    const id = Number(song.id);
    return id > 0 ? String(id) : '';
  }
  const id = Number(song.id);
  return id > 0 ? String(id) : '';
}
function favKeyOf(song) { return favKeyFor(songSource(song), song); }
function isFavoriteSong(song) {
  if (!song) return false;
  const platform = songSource(song);
  const key = favKeyFor(platform, song);
  return !!key && state.likedSets[platform].has(key);
}
function updateNowPlayingSource(s) {
  const platform = s ? songSource(s) : '';
  const name = s ? songSourceName(s) : '';
  const playerEl = $('playerSource');
  if (playerEl) {
    playerEl.textContent = name;
    if (s) playerEl.dataset.platform = platform; else delete playerEl.dataset.platform;
    playerEl.classList.toggle('hidden', !s);
  }
  const playEl = $('playSource');
  if (playEl) {
    playEl.textContent = s ? name : 'MusicHub';
    playEl.dataset.platform = platform;
  }
}
function updateRowFavorites() {
  document.querySelectorAll('.track-like').forEach(btn => {
    const row = btn.closest('.track');
    const liked = isFavoriteSong(state.lists[row.parentElement.id]?.[row.dataset.row]);
    if (btn.getAttribute('aria-pressed') !== String(liked)) {
      btn.setAttribute('aria-pressed', String(liked));
      btn.title = likeLabel(liked);
    }
  });
}
let displayedLikes = {};
function updateFavoriteUI(animate = true) {
  if (displayedLikes.ne !== state.likedSets.ne || displayedLikes.qq !== state.likedSets.qq) {
    displayedLikes = {...state.likedSets};
    updateRowFavorites();
  }
  const s = state.player.current;
  const enabled = !!s;
  const liked = enabled && isFavoriteSong(s);
  const busy = state.favBusy;
  const tip = busy && enabled ? tr('正在更新收藏状态…') : (!enabled ? tr('收藏（暂无播放歌曲）') : (liked ? tr('取消收藏') : tr('添加到收藏')));
  const defs = [
    { btn: 'playerFavBtn', icon: 'playerFavIcon', text: null },
    { btn: 'playFavBtn', icon: 'playFavIcon', text: 'playFavText' },
  ];
  for (const d of defs) {
    const btn = $(d.btn), icon = $(d.icon);
    if (btn) {
      btn.disabled = !enabled || busy;
      btn.classList.toggle('is-fav', liked);
      btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
      btn.title = tip;
      btn.setAttribute('aria-label', tip);
    }
    if (icon) setMorphIcon(icon, liked ? 'heart-filled' : 'heart', animate);
    if (d.text) { const t = $(d.text); if (t) t.textContent = liked ? tr('已收藏') : tr('收藏'); }
  }
}
function applyFavoriteLocal(platform, song, liked) {
  const key = favKeyFor(platform, song);
  if (!key) return;
  const set = state.likedSets[platform];
  if (liked) set.add(key); else set.delete(key);
  state.likedReady[platform] = true;
  const data = state.cache[platform].library;
  if (data && Array.isArray(data.liked)) {
    if (liked) {
      if (!data.liked.some(x => favKeyFor(platform, x) === key)) {
        const entry = platform === 'qq'
          ? { ...song, source: 'qq' }
          : { ...song, id: Number(song.id) || 0 };
        data.liked = [entry, ...data.liked];
      }
    } else {
      data.liked = data.liked.filter(x => favKeyFor(platform, x) !== key);
    }
    state.cache[platform].library = data;
    if (platform === 'ne') { state.liked = data.liked; state.playlists = data.lists || state.playlists; }
    if (state.view === 'library' && state.libraryPlatform === platform) renderLibraryData(data);
  }
  updateFavoriteUI(true);
}
async function toggleFavorite(s = state.player.current) {
  if (!s) { toast(tr('当前没有播放歌曲'), 'err'); return; }
  if (state.favBusy) return;
  const platform = songSource(s);
  if (platform === 'ne' && !state.account) { toast(tr('请先登录网易云音乐'), 'err'); return; }
  if (platform === 'qq' && !state.qq) { toast(tr('请先登录 QQ 音乐'), 'err'); return; }
  const key = favKeyFor(platform, s);
  if (!key) { toast(tr('歌曲信息不完整，无法收藏'), 'err'); return; }
  state.favBusy = true;
  updateFavoriteUI(false);
  try {
    if (!state.likedReady[platform]) {
      try { await ensureLibrary(platform); }
      catch (e) { throw new Error(tr('无法获取收藏状态：{err}', { err: e })); }
    }
    const target = !state.likedSets[platform].has(key);
    if (platform === 'qq') {
      await invoke('qq_set_like', { mid: String(s.mid || ''), songId: Number(s.id) || 0, liked: target });
    } else {
      await invoke('ne_set_like', { songId: Number(s.id) || 0, liked: target });
    }
    state.favBusy = false;
    applyFavoriteLocal(platform, s, target);
    updateRowFavorites();
    const songName = s.name || tr('未知歌曲');
    toast(target ? tr('已收藏：{name}', { name: songName }) : tr('已取消收藏：{name}', { name: songName }), 'ok');
  } catch (e) {
    state.favBusy = false;
    updateFavoriteUI(false);
    updateRowFavorites();
    toast(tr('收藏操作失败：{err}', { err: e }), 'err');
  }
}

// ==================== Cover save & cross-platform favorite context menu ====================
let favMenuSong = null;
let touchPress = null;
let suppressTouchClickUntil = 0;
let suppressContextMenuUntil = 0;
let suppressOutsideClickUntil = 0;
function songForCoverContext(target) {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  const cfItem = el.closest('#coverFlow .cf-item');
  if (cfItem) return state.coverFlow?.queue?.[Number(cfItem.dataset.cfIndex)] || null;
  if (el.closest('#searchDetailCoverSlot')) {
    const info = state.searchDetail?.info;
    if (info) return { ...info, artist: info.artist || info.creator || '' };
    const img = $('searchDetailCover');
    return img && img.src ? { name: '', artist: '', pic: img.dataset.coverSrc || img.src } : null;
  }
  const queueBtn = el.closest('.play-queue-item');
  if (queueBtn && el.closest('.play-queue-cover-slot')) {
    return state.player.queue[Number(queueBtn.dataset.queueIndex)] || null;
  }
  const row = el.closest('.track');
  if (row && el.closest('.song-cover-slot')) {
    return state.lists[row.parentElement?.id]?.[Number(row.dataset.row)] || null;
  }
  if (el.closest('#playCoverWrap, #playerCoverWrap')) return state.player.current || null;
  const slot = el.closest('.cover-slot');
  if (slot && slot.dataset.coverTitle) {
    const img = slot.querySelector('img');
    const pic = (img && (img.dataset.coverSrc || img.currentSrc || img.getAttribute('src'))) || '';
    return pic ? { name: slot.dataset.coverTitle, artist: slot.dataset.coverArtist || '', pic } : null;
  }
  return null;
}
function songForFavoriteContext(target) {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  if (el.closest('#playFavBtn, #playerFavBtn')) return state.player.current || null;
  const row = el.closest('.track');
  if (row && el.closest('.track-like')) {
    return state.lists[row.parentElement?.id]?.[Number(row.dataset.row)] || null;
  }
  return null;
}
function favoriteButtonFromTarget(target) {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  const btn = el.closest('#playFavBtn, #playerFavBtn, .track-like');
  return btn && !btn.disabled ? btn : null;
}
function neteaseHighestCoverUrl(url) {
  const raw = String(url || '').trim();
  if (!raw || /^(data:|blob:)/i.test(raw) || !/music\.126\.net/i.test(raw)) return raw;
  // NetEase's ?param=WxH query returns a resized copy; drop it to fetch the
  // original uploaded artwork at its full resolution.
  try {
    const u = new URL(raw);
    u.searchParams.delete('param');
    return u.toString();
  } catch (_) {
    return raw.replace(/([?&])param=\d+y\d+(&?)/i, (m, p1, rest) => rest ? p1 : '').replace(/[?&]$/, '');
  }
}
function coverSaveUrl(song) {
  const pic = song && song.pic ? String(song.pic) : '';
  if (!pic) return '';
  if (/^(data:|blob:)/i.test(pic)) return pic;
  if (/music\.126\.net/i.test(pic)) return neteaseHighestCoverUrl(pic);
  if (songSource(song) === 'qq' || /y\.gtimg\.cn|qq\.com/i.test(pic)) return hiresCoverUrl(pic, 1200);
  return pic;
}
async function saveCoverFromContext(song) {
  if (!song || !song.pic) { toast(tr('当前歌曲没有封面图片'), 'err'); return; }
  const artist = song.artist || song.creator || (song.artists || []).map(a => a && (a.name || a)).filter(Boolean).join(' / ');
  try {
    const saved = await invoke('save_cover_image', {
      url: coverSaveUrl(song), title: song.name || '', artist,
    });
    if (saved) toast(tr('封面图片已保存：{path}', { path: saved }), 'ok');
  } catch (e) {
    toast(tr('保存封面失败：{err}', { err: String(e && e.message ? e.message : e) }), 'err');
  }
}
function hideContextMenu() {
  const menu = $('customContextMenu');
  if (menu) menu.classList.add('hidden');
  favMenuSong = null;
}
function showFavoriteContextMenu(x, y, song) {
  const menu = $('customContextMenu');
  if (!menu) return;
  favMenuSong = song;
  const item = $('favOtherPlatformItem');
  if (item) {
    const target = songSource(song) === 'qq' ? 'ne' : 'qq';
    const loggedIn = target === 'qq' ? !!state.qq : !!state.account;
    item.disabled = !loggedIn;
    item.classList.toggle('is-disabled', !loggedIn);
    item.setAttribute('aria-disabled', loggedIn ? 'false' : 'true');
  }
  menu.classList.remove('hidden');
  const rect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - rect.width - 8, x + 2));
  const top = Math.max(8, Math.min(window.innerHeight - rect.height - 8, y + 2));
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
}
function handleAppContextMenu(e) {
  if (Date.now() < suppressContextMenuUntil) return;
  const saveSong = songForCoverContext(e.target);
  if (saveSong) {
    hideContextMenu(); cancelTouchPress();
    if (lastPointerType !== 'mouse') {
      suppressTouchClickUntil = Date.now() + 900;
      suppressContextMenuUntil = Date.now() + 900;
    }
    saveCoverFromContext(saveSong);
    return;
  }
  const favSong = songForFavoriteContext(e.target);
  if (favSong) {
    cancelTouchPress();
    if (lastPointerType !== 'mouse') {
      suppressTouchClickUntil = Date.now() + 900;
      suppressContextMenuUntil = Date.now() + 900;
    }
    const x = Number.isFinite(e.clientX) ? e.clientX : 0;
    const y = Number.isFinite(e.clientY) ? e.clientY : 0;
    showFavoriteContextMenu(x, y, favSong);
    return;
  }
  hideContextMenu();
}
function normMatchText(value) {
  return String(value || '').replace(/<[^>]*>/g, '').normalize('NFKC').toLowerCase()
    .replace(/[\s\-_'"“”‘’.,，。·:：;；!！?？()（）\[\]【】{}《》<>\/\\]+/g, '');
}
function artistSetFor(song) {
  const list = Array.isArray(song?.artists) && song.artists.length
    ? song.artists.map(a => (a && typeof a === 'object' ? a.name : a))
    : String(song?.artist || '').split(/[\/,&，、;；]/);
  return new Set(list.map(normMatchText).filter(Boolean));
}
function matchTitleExact(source, cand) {
  const a = normMatchText(source && source.name), b = normMatchText(cand && cand.name);
  return !!a && a === b;
}
function matchArtists(source, cand) {
  const a = artistSetFor(source), b = artistSetFor(cand);
  if (!a.size || !b.size) return false;
  for (const name of a) if (!b.has(name)) return false;
  return true;
}
async function findOtherPlatformSong(song, target) {
  const queries = [];
  const primary = [song.name, song.artist].filter(Boolean).join(' ').trim();
  if (primary) queries.push(primary);
  if (song.name && !queries.includes(song.name)) queries.push(song.name);
  for (const keyword of queries) {
    const list = target === 'qq'
      ? await invoke('qq_search', { keyword, limit: 10 })
      : await invoke('search_songs', { keyword, limit: 10 });
    if (!Array.isArray(list) || !list.length) continue;
    let best = null, bestDiff = Infinity;
    for (const cand of list) {
      if (!cand || !matchTitleExact(song, cand) || !matchArtists(song, cand)) continue;
      const d1 = Number(song.duration) || 0, d2 = Number(cand.duration) || 0;
      let diff = 50;
      if (d1 > 0 && d2 > 0) {
        diff = Math.abs(d1 - d2);
        if (diff > 25) continue;
      }
      if (!best || diff < bestDiff) { best = cand; bestDiff = diff; }
    }
    if (best) return best;
  }
  return null;
}
async function favoriteToOtherPlatform(song) {
  if (!song) { toast(tr('当前没有播放歌曲'), 'err'); return; }
  const from = songSource(song);
  const target = from === 'qq' ? 'ne' : 'qq';
  const platformName = target === 'qq' ? tr('QQ 音乐') : tr('网易云音乐');
  if (target === 'qq' && !state.qq) { toast(tr('请先登录 QQ 音乐'), 'err'); return; }
  if (target === 'ne' && !state.account) { toast(tr('请先登录网易云音乐'), 'err'); return; }
  if (state.favBusy) return;
  state.favBusy = true;
  try {
    let matched;
    try { matched = await findOtherPlatformSong(song, target); }
    catch (e) {
      throw new Error(tr('搜索另一平台失败：{err}', { err: String(e && e.message ? e.message : e) }));
    }
    if (!matched) {
      throw new Error(tr('未能准确匹配另一平台的歌曲：{name} - {artist}', {
        name: song.name || tr('未知歌曲'), artist: song.artist || tr('未知艺术家'),
      }));
    }
    const key = favKeyFor(target, matched);
    if (!key) throw new Error(tr('匹配结果缺少平台标识，无法收藏'));
    if (!state.likedReady[target]) { try { await ensureLibrary(target); } catch (_) {} }
    if (!state.likedSets[target].has(key)) {
      if (target === 'qq') {
        await invoke('qq_set_like', { mid: String(matched.mid || ''), songId: Number(matched.id) || 0, liked: true });
      } else {
        await invoke('ne_set_like', { songId: Number(matched.id) || 0, liked: true });
      }
    }
    applyFavoriteLocal(target, matched, true);
    updateRowFavorites();
    toast(tr('已收藏到{platform}：{name}', { platform: platformName, name: matched.name || song.name || '' }), 'ok');
  } catch (e) {
    toast(String(e && e.message ? e.message : e), 'err');
  } finally {
    state.favBusy = false;
    updateFavoriteUI(false);
  }
}
function favoriteToOtherPlatformFromMenu() {
  const song = favMenuSong;
  hideContextMenu();
  if (song) favoriteToOtherPlatform(song);
}
function cancelTouchPress() {
  if (touchPress && touchPress.timer) clearTimeout(touchPress.timer);
  touchPress = null;
}
function touchContextTarget(target) {
  const el = target instanceof Element ? target : null;
  if (!el) return null;
  const btn = favoriteButtonFromTarget(el);
  if (btn) {
    const song = songForFavoriteContext(btn);
    return song ? { kind: 'fav', song } : null;
  }
  const song = songForCoverContext(el);
  return song && song.pic ? { kind: 'cover', song } : null;
}
function initTouchContextActions() {
  document.addEventListener('pointerdown', (e) => {
    if ((e.pointerType || 'mouse') === 'mouse') return;
    const hit = touchContextTarget(e.target);
    if (!hit) return;
    cancelTouchPress();
    const x = e.clientX, y = e.clientY;
    const timer = setTimeout(() => {
      if (!touchPress) return;
      touchPress = null;
      suppressTouchClickUntil = Date.now() + 900;
      suppressContextMenuUntil = Date.now() + 900;
      if (hit.kind === 'fav') showFavoriteContextMenu(x + 10, y + 10, hit.song);
      else saveCoverFromContext(hit.song);
    }, 560);
    touchPress = { timer, x, y, pointerId: e.pointerId };
  }, { passive: true, capture: true });
  document.addEventListener('pointermove', (e) => {
    if (!touchPress || e.pointerId !== touchPress.pointerId) return;
    if (Math.hypot(e.clientX - touchPress.x, e.clientY - touchPress.y) > 12) cancelTouchPress();
  }, { passive: true, capture: true });
  ['pointerup', 'pointercancel'].forEach(type => document.addEventListener(type, (e) => {
    if (touchPress && (type === 'pointercancel' || e.pointerId === touchPress.pointerId)) cancelTouchPress();
  }, { passive: true, capture: true }));
  window.addEventListener('blur', cancelTouchPress);
  document.addEventListener('click', (e) => {
    const now = Date.now();
    if (now < suppressOutsideClickUntil) {
      suppressOutsideClickUntil = 0;
      if (!(e.target instanceof Element) || !e.target.closest('#customContextMenu')) {
        e.preventDefault(); e.stopPropagation(); return;
      }
    }
    if (now < suppressTouchClickUntil) {
      if (e.target instanceof Element && e.target.closest('#customContextMenu')) {
        suppressTouchClickUntil = 0;
        return;
      }
      suppressTouchClickUntil = 0;
      e.preventDefault(); e.stopPropagation();
    }
  }, true);
  document.addEventListener('pointerdown', (e) => {
    const menu = $('customContextMenu');
    if (!menu || menu.classList.contains('hidden')) return;
    if (!(e.target instanceof Element) || !e.target.closest('#customContextMenu')) {
      hideContextMenu();
      if ((e.pointerType || 'mouse') !== 'mouse') suppressOutsideClickUntil = Date.now() + 450;
    }
  }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hideContextMenu(); });
  window.addEventListener('blur', hideContextMenu);
  window.addEventListener('resize', hideContextMenu);
  document.addEventListener('scroll', hideContextMenu, true);
}

let lastSmtcPush = 0;
async function pushSmtc(force = false) {
  const now = Date.now();
  if (!force && now - lastSmtcPush < 850) return;
  lastSmtcPush = now;
  const s = state.player.current;
  const a = audioEl();
  const hasMedia = !!s;
  const hasSrc = audioLoadedForCurrent();
  const playing = hasSrc && !a.paused && !a.ended;
  const pending = s && state.player.resumeKey === songPlaybackKey(s) ? (Number(state.player.resumeTime) || 0) : 0;
  const duration = hasMedia
    ? (hasSrc && isFinite(a.duration) && a.duration > 0
        ? a.duration
        : (Number(s.duration) || (pending ? Number(state.player.resumeDuration) || 0 : 0)))
    : 0;
  const srcTime = hasSrc && isFinite(a.currentTime) ? Number(a.currentTime) || 0 : 0;
  const position = hasMedia ? (srcTime > 0 ? srcTime : pending) : 0;
  const payload = {
    title: hasMedia ? (s.name || tr('未知歌曲')) : '',
    artist: hasMedia ? (s.artist || '') : '',
    album: hasMedia ? (s.album || '') : '',
    cover: s ? (s.pic || '') : '',
    playing,
    position: Number(position.toFixed(2)),
    duration: Number((duration || 0).toFixed(2)),
    hasMedia,
  };
  try { await invoke('smtc_update', payload); } catch (_) {}
}

const PLAY_QUALITY_KEY = 'musichub.playQuality.v1';
function loadPlayQualityPrefs() {
  try {
    const o = JSON.parse(localStorage.getItem(PLAY_QUALITY_KEY) || '{}') || {};
    state.playQuality = { ne: typeof o.ne === 'string' ? o.ne : '', qq: typeof o.qq === 'string' ? o.qq : '' };
  } catch (_) { state.playQuality = { ne: '', qq: '' }; }
}
function savePlayQualityPrefs() {
  try { localStorage.setItem(PLAY_QUALITY_KEY, JSON.stringify(state.playQuality || {})); } catch (_) {}
}
function onPlayQualityChange(value) {
  const src = ($('playerQuality') && $('playerQuality').dataset.source === 'qq') ? 'qq' : 'ne';
  if (!state.playQuality) state.playQuality = { ne: '', qq: '' };
  state.playQuality[src] = value;
  savePlayQualityPrefs();
  setQualitySelects(value);
  playCurrent(true);
}
function fillPlayerQuality(source, prefer) {
  const platform = source === 'qq' ? 'qq' : 'ne';
  const list = platform === 'qq' ? QQ_QUALITIES : NE_QUALITIES;
  const settingPref = platform === 'qq' ? (state.settings && state.settings.qq_quality) : (state.settings && state.settings.netease_quality);
  const savedPref = state.playQuality ? state.playQuality[platform] : '';
  const def = [prefer, savedPref, settingPref, list[0][0]].find(v => v && list.some(([k]) => k === v)) || list[0][0];
  const val = def;
  // Playback quality selectors show only the quality name (e.g. 无损 / 臻品音质),
  // without bit depth, sample rate or container details.
  const shortQuality = (label) => String(label).replace(/\s+\d+bit\s+.*$/i, '').trim();
  const opts = list.map(([v, l]) => `<option value="${v}">${esc(trQuality(shortQuality(l)))}</option>`).join('');
  const sel = $('playerQuality'), ps = $('playQualitySelect');
  sel.innerHTML = opts; sel.value = val; sel.dataset.source = source;
  if (ps) { ps.innerHTML = opts; ps.value = val; ps.dataset.source = source; }
}
function setQualitySelects(value) {
  const sel = $('playerQuality'), ps = $('playQualitySelect');
  if (sel && [...sel.options].some(o => o.value === value)) sel.value = value;
  if (ps && [...ps.options].some(o => o.value === value)) ps.value = value;
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4;
    }
    h /= 6;
  }
  return [h, s, l];
}
function hslToRgb(h, s, l) {
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) { const v = Math.round(l * 255); return [v, v, v]; }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [Math.round(hue2rgb(p, q, h + 1 / 3) * 255), Math.round(hue2rgb(p, q, h) * 255), Math.round(hue2rgb(p, q, h - 1 / 3) * 255)];
}
function extractThemeFromDataUrl(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) { resolve(DEFAULT_THEME); return; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = 28; c.height = 28;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, 28, 28);
        const d = ctx.getImageData(0, 0, 28, 28).data;
        const buckets = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
          if (a < 128) continue;
          const [h, s, l] = rgbToHsl(r, g, b);
          if (l < 0.08 || l > 0.94 || s < 0.10) continue;
          const bi = Math.min(11, Math.floor(h * 12));
          const w = 0.35 + s * 1.4 + (1 - Math.abs(l - 0.5) * 2) * 0.4;
          buckets[bi].w += w; buckets[bi].r += r * w; buckets[bi].g += g * w; buckets[bi].b += b * w;
        }
        let best = null;
        for (const bk of buckets) if (bk.w > 0 && (!best || bk.w > best.w)) best = bk;
        if (!best) { resolve(DEFAULT_THEME); return; }
        const [h, s, l] = rgbToHsl(best.r / best.w, best.g / best.w, best.b / best.w);
        const ns = Math.max(0.34, Math.min(0.78, s));
        const nl = Math.max(0.56, Math.min(0.72, l));
        const [r, g, b] = hslToRgb(h, ns, nl);
        resolve(`${r}, ${g}, ${b}`);
      } catch (_) { resolve(DEFAULT_THEME); }
    };
    img.onerror = () => resolve(DEFAULT_THEME);
    img.src = dataUrl;
  });
}
function cacheSet(map, key, value, max) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value);
}
let playCoverRetryTimer = null;
let playCoverNatural = { w: 0, h: 0 };
function fitPlayCoverFrame(w, h) {
  const frame = $('playCoverFrame'), wrap = $('playCoverWrap');
  if (!frame || !wrap) return;
  const host = wrap.closest('.play-main') || wrap;
  const W = host.clientWidth;
  if (!w || !h || !W) {
    frame.style.width = '100%';
    frame.style.height = '100%';
    wrap.style.width = '100%';
    wrap.style.height = '100%';
    return;
  }
  const ar = w / h;
  let fw, fh;
  if (ar >= 1) { fw = W; fh = W / ar; } else { fh = W; fw = W * ar; }
  const fwCss = `${fw.toFixed(1)}px`, fhCss = `${fh.toFixed(1)}px`;
  frame.style.width = fwCss;
  frame.style.height = fhCss;
  // The clickable/focusable wrapper hugs the artwork for portrait/landscape covers too.
  wrap.style.width = fwCss;
  wrap.style.height = fhCss;
}
async function applyCoverTheme(s) {
  const reqId = ++state.player.coverReqId;
  const pic = s ? (s.pic || '') : '';
  const coverImg = $('playCover'), hiImg = $('playCoverHi'), fallback = $('playCoverFallback');
  const bgArt = $('playBgArt');
  const showFallback = () => {
    if (coverImg) coverImg.style.display = 'none';
    if (hiImg) hiImg.style.display = 'none';
    if (fallback) fallback.style.display = 'grid';
  };
  const showCover = () => {
    if (coverImg) coverImg.style.display = 'block';
    if (fallback) fallback.style.display = 'none';
  };
  const resetHi = () => {
    if (!hiImg) return;
    hiImg.onload = null; hiImg.onerror = null;
    hiImg.classList.remove('is-visible');
    hiImg.removeAttribute('src');
    hiImg.style.display = 'none';
  };
  if (playCoverRetryTimer) { clearTimeout(playCoverRetryTimer); playCoverRetryTimer = null; }
  if (coverImg) { coverImg.onload = null; coverImg.onerror = null; }
  resetHi();
  playCoverNatural = { w: 0, h: 0 };
  fitPlayCoverFrame(0, 0);
  if (!pic) {
    showFallback();
    if (coverImg) coverImg.removeAttribute('src');
    if (bgArt) bgArt.style.backgroundImage = '';
    document.documentElement.style.setProperty('--theme-rgb', DEFAULT_THEME);
    return;
  }
  showFallback();
  if (coverImg) coverImg.removeAttribute('src');
  if (bgArt) bgArt.style.backgroundImage = '';
  document.documentElement.style.setProperty('--theme-rgb', state.coverColorCache.get(pic) || DEFAULT_THEME);
  const isCurrent = () => reqId === state.player.coverReqId;
  const progressive = !(state.settings && state.settings.progressive_cover === false);
  let failures = 0, done = false, runSeq = 0, imgSeq = 0;

  const loadInto = (img, src) => new Promise((resolve) => {
    if (!img || !src || !isCurrent()) { resolve(false); return; }
    const seq = ++imgSeq;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      img.onload = null; img.onerror = null;
      resolve(!!ok && seq === imgSeq && isCurrent());
    };
    img.onload = () => finish(true);
    img.onerror = () => finish(false);
    img.src = src;
    if (img.complete && img.naturalWidth > 0) finish(true);
  });

  const applyMeta = (img, dataUrl) => {
    if (!isCurrent()) return;
    showCover();
    if (img && img.naturalWidth && img.naturalHeight) {
      playCoverNatural = { w: img.naturalWidth, h: img.naturalHeight };
      rememberCoverAspect(pic, img);
      fitPlayCoverFrame(playCoverNatural.w, playCoverNatural.h);
    }
    const bgSrc = dataUrl || (img && (img.currentSrc || img.src)) || '';
    if (bgArt && bgSrc) bgArt.style.backgroundImage = `url(${JSON.stringify(bgSrc)})`;
    if (dataUrl) {
      extractThemeFromDataUrl(dataUrl).then((theme) => {
        if (!isCurrent()) return;
        cacheSet(state.coverColorCache, pic, theme, 300);
        document.documentElement.style.setProperty('--theme-rgb', theme || DEFAULT_THEME);
      }).catch(() => {});
    }
  };

  const scheduleRetry = () => {
    if (!isCurrent() || done) return;
    if (failures >= COVER_RETRY_DELAYS.length) return;
    const delay = COVER_RETRY_DELAYS[failures];
    failures++;
    if (playCoverRetryTimer) clearTimeout(playCoverRetryTimer);
    playCoverRetryTimer = setTimeout(() => {
      playCoverRetryTimer = null;
      if (isCurrent()) run();
    }, delay);
  };

  const runDirect = async (seq) => {
    const hiPic = hiresCoverUrl(pic, 800);
    let usedUrl = hiPic || pic;
    let dataUrl = '';
    if (hiPic) {
      dataUrl = state.coverDataCache.get(hiPic) || '';
      if (!dataUrl && hiPic !== pic) dataUrl = await fetchCoverData(hiPic);
      if (!isCurrent() || seq !== runSeq) return false;
    }
    if (!dataUrl) {
      usedUrl = pic;
      dataUrl = state.coverDataCache.get(pic) || '';
      if (!dataUrl) dataUrl = await fetchCoverData(pic);
      if (!isCurrent() || seq !== runSeq) return false;
    }
    const finalSrc = dataUrl || usedUrl || pic;
    const ok = await loadInto(coverImg, finalSrc);
    if (!ok) {
      if (dataUrl) { try { state.coverDataCache.delete(usedUrl); } catch (_) {} }
      return false;
    }
    if (!isCurrent() || seq !== runSeq) return false;
    applyMeta(coverImg, dataUrl);
    return true;
  };

  const runProgressive = async (seq) => {
    // 1) Low-resolution cover first so an image is visible right away.
    let lowOk = await loadInto(coverImg, pic);
    if (!isCurrent() || seq !== runSeq) return false;
    if (!lowOk) {
      let lowData = state.coverDataCache.get(pic) || '';
      if (!lowData) lowData = await fetchCoverData(pic);
      if (!isCurrent() || seq !== runSeq) return false;
      if (lowData) lowOk = await loadInto(coverImg, lowData);
      if (!isCurrent() || seq !== runSeq) return false;
    }
    if (lowOk) applyMeta(coverImg, '');
    // 2) High-resolution cover loads in the background and fades in over it.
    const playAr = playCoverNatural.w && playCoverNatural.h ? playCoverNatural.w / playCoverNatural.h : 0;
    const hiPic = hiresCoverUrl(pic, 800, playAr) || pic;
    let hiSrc = '';
    if (hiPic) {
      hiSrc = state.coverDataCache.get(hiPic) || '';
      if (!hiSrc) hiSrc = await fetchCoverData(hiPic);
      if (!isCurrent() || seq !== runSeq) return false;
    }
    if (!hiSrc && hiPic !== pic) {
      hiSrc = state.coverDataCache.get(pic) || '';
      if (!hiSrc) hiSrc = await fetchCoverData(pic);
      if (!isCurrent() || seq !== runSeq) return false;
    }
    if (hiSrc && hiImg) {
      const pre = new Image();
      const ready = await new Promise((resolve) => {
        let settled = false;
        const donePre = (ok) => { if (settled) return; settled = true; resolve(!!ok); };
        pre.onload = () => donePre(true);
        pre.onerror = () => donePre(false);
        pre.src = hiSrc;
        if (pre.complete && pre.naturalWidth > 0) donePre(true);
      });
      if (!isCurrent() || seq !== runSeq) return false;
      if (ready) {
        hiImg.style.display = 'block';
        const okHi = await loadInto(hiImg, hiSrc);
        if (!isCurrent() || seq !== runSeq) return false;
        if (okHi) {
          if (!lowOk) showCover();
          hiImg.classList.add('is-visible');
          applyMeta(hiImg, hiSrc);
          return true;
        }
      }
    }
    return lowOk;
  };

  const run = async () => {
    if (done || !isCurrent()) return;
    const seq = ++runSeq;
    const ok = progressive ? await runProgressive(seq) : await runDirect(seq);
    if (!isCurrent() || seq !== runSeq) return;
    if (ok) { done = true; return; }
    showFallback();
    if (coverImg) coverImg.removeAttribute('src');
    resetHi();
    playCoverNatural = { w: 0, h: 0 };
    fitPlayCoverFrame(0, 0);
    scheduleRetry();
  };
  run();
}

function refreshCoverLoadingForSetting() {
  if (state.player.current) applyCoverTheme(state.player.current);
  if (state.coverFlow && state.coverFlow.open) {
    clearCoverFlowTrack();
    layoutCoverFlow();
  }
}

// ---------- Cover Flow ----------
function applyCoverFlowGlow(color) {
  const rgb = color || DEFAULT_THEME;
  const flow = $('coverFlow'), glow = $('coverFlowGlow');
  if (flow) flow.style.setProperty('--cf-rgb', rgb);
  if (glow) glow.style.setProperty('--cf-rgb', rgb);
}

let cfMouseTimer = 0;
function clearCoverFlowMouseTimer() {
  if (cfMouseTimer) { clearTimeout(cfMouseTimer); cfMouseTimer = 0; }
}
// Show Cover Flow controls (top bar, prev/next arrows, download) while the
// mouse or a touch swipe is active; hide them again after a short idle period.
function onCoverFlowMouseActivity(e) {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  if (e && e.pointerType && !['mouse', 'touch', 'pen'].includes(e.pointerType)) return;
  const flow = $('coverFlow');
  if (!flow) return;
  flow.classList.add('cf-mouse-active');
  clearCoverFlowMouseTimer();
  cfMouseTimer = setTimeout(() => {
    cfMouseTimer = 0;
    const el = $('coverFlow');
    if (el) el.classList.remove('cf-mouse-active');
  }, 2600);
}
function coverFlowDownload() {
  const cf = state.coverFlow;
  if (!cf || !cf.open || !cf.queue.length) return;
  const idx = Math.max(0, Math.min(cf.queue.length - 1, cf.displayIndex ?? cf.index));
  const s = cf.queue[idx];
  if (!s) return;
  onCoverFlowMouseActivity();
  if (s.source === 'qq') { state.qqSongs.set(s.mid, s); qqDownloadSong(s.mid); }
  else { cacheSong(s); downloadSong(s.id); }
}

function updateCoverFlowMeta(displayIndex) {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  const n = cf.queue.length;
  const rawIdx = Number.isInteger(displayIndex) ? displayIndex : (cf.displayIndex ?? cf.index);
  const idx = Math.max(0, Math.min(n - 1, rawIdx));
  const count = $('coverFlowCount');
  if (count) count.textContent = n ? `${idx + 1} / ${n}` : '0 / 0';
  const prev = $('coverFlowPrev'), next = $('coverFlowNext');
  if (prev) prev.disabled = idx <= 0;
  if (next) next.disabled = idx >= n - 1;
  const s = cf.queue[idx] || state.player.current;
  if (!s) return;
  const title = $('coverFlowTitle');
  if (title) title.textContent = s.name || tr('未知歌曲');
  const sub = $('coverFlowSub');
  if (sub) sub.textContent = [s.artist, s.album].filter(Boolean).join(' · ') || tr('未知艺术家');
  const playing = idx === state.player.index;
  const badge = $('coverFlowState');
  if (badge) {
    badge.textContent = playing ? tr('正在播放') : '';
    badge.classList.toggle('is-playing', playing);
    badge.classList.toggle('hidden', !playing);
  }
}

function clearCoverFlowSlideAnims() {
  const track = $('coverFlowTrack');
  if (!track) return;
  if (track._cfSlideAnims) {
    for (const anim of track._cfSlideAnims) { try { anim.cancel(); } catch (_) {} }
    track._cfSlideAnims = null;
  }
  track.style.transform = '';
  track.style.opacity = '';
}

function cancelCoverFlowSlide() {
  const cf = state.coverFlow;
  if (!cf) return;
  cf.slideToken = (cf.slideToken || 0) + 1;
  cf.sliding = false;
  cf.slideTarget = cf.index;
  clearCoverFlowSlideAnims();
}

const cfDelay = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Animate Cover Flow selection to `target` without blocking callers.
// Adjacent steps use the CSS card transitions; short gaps slide through each
// intermediate cover; large jumps (e.g. shuffle) slide the old strip out and
// the target strip in so even big changes read as a continuous swipe.
async function animateCoverFlowTo(target) {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  cf.slideTarget = target;
  if (cf.sliding) return;
  cf.sliding = true;
  const token = ++cf.slideToken;
  clearCoverFlowSlideAnims();
  try {
    while (cf.open && token === cf.slideToken) {
      const to = cf.slideTarget;
      if (to === cf.index) break;
      if (reduceMotion()) { cf.index=to; layoutCoverFlow(); break; }
      const delta = to - cf.index;
      const ad = Math.abs(delta);
      if (ad <= 4) {
        for (let step = 0; step < ad; step++) {
          if (!cf.open || token !== cf.slideToken) return;
          if (cf.slideTarget === cf.index) break;
          if (Math.abs(cf.slideTarget - cf.index) > 4) break;
          cf.index += Math.sign(cf.slideTarget - cf.index);
          layoutCoverFlow();
          if (cf.slideTarget === cf.index) break;
          await cfDelay(95);
        }
        if (cf.slideTarget === cf.index) break;
        continue;
      }
      const track = $('coverFlowTrack'), stage = $('coverFlowStage');
      if (!track || !stage) { cf.index = to; layoutCoverFlow(); break; }
      const dir = Math.sign(delta);
      const stageW = stage.clientWidth || window.innerWidth;
      const dist = Math.min(stageW * 0.48, 540);
      const out = track.animate(
        [{ transform: 'translateX(0px)', opacity: 1 }, { transform: `translateX(${(-dir * dist).toFixed(1)}px)`, opacity: 0 }],
        { duration: 165, easing: 'cubic-bezier(.4,0,.75,.35)', fill: 'forwards' }
      );
      track._cfSlideAnims = [out];
      try { await out.finished; } catch (_) {}
      if (!cf.open || token !== cf.slideToken) return;
      const swapTo = cf.slideTarget;
      const inDir = Math.sign(swapTo - cf.index) || dir;
      cf.index = swapTo;
      layoutCoverFlow();
      const inn = track.animate(
        [{ transform: `translateX(${(inDir * dist).toFixed(1)}px)`, opacity: 0 }, { transform: 'translateX(0px)', opacity: 1 }],
        { duration: 300, easing: 'cubic-bezier(.16,.78,.24,1)', fill: 'both' }
      );
      track._cfSlideAnims = [out, inn];
      try { await inn.finished; } catch (_) {}
      if (!cf.open || token !== cf.slideToken) return;
      clearCoverFlowSlideAnims();
    }
  } finally {
    if (token === cf.slideToken) {
      clearCoverFlowSlideAnims();
      cf.sliding = false;
      if (cf.open) layoutCoverFlow();
    }
  }
}

function refreshCoverFlowPlaying() {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  const idx = state.player.index;
  const changed = cf.playingIndex !== idx;
  cf.playingIndex = idx;
  const flow = $('coverFlow');
  if (flow) flow.classList.toggle('cf-paused', !audioEl().src || audioEl().paused);
  if (changed && idx >= 0 && idx < cf.queue.length) {
    // Next / previous / auto-advance: smoothly slide the newly playing song's
    // cover to the center, taking over whatever cover the user was browsing.
    animateCoverFlowTo(idx);
    return;
  }
  const track = $('coverFlowTrack');
  if (track) {
    for (const el of track.children) {
      el.classList.toggle('playing', Number(el.dataset.cfIndex) === idx);
    }
  }
  updateCoverFlowMeta();
}

// Fit a cover inside the square Cover Flow slot while keeping its natural
// aspect ratio, so non-square / irregular covers show in full without cropping.
function fitCoverFlowFrame(item, w, h) {
  const cf = state.coverFlow;
  const size = (cf && cf.size) || 300;
  if (!item) return;
  if (!w || !h) {
    item.style.setProperty('--cf-w', size + 'px');
    item.style.setProperty('--cf-h', size + 'px');
    return;
  }
  const ar = w / h;
  let fw, fh;
  if (ar >= 1) { fw = size; fh = size / ar; } else { fh = size; fw = size * ar; }
  item.style.setProperty('--cf-w', fw.toFixed(1) + 'px');
  item.style.setProperty('--cf-h', fh.toFixed(1) + 'px');
}

async function loadCoverFlowArt(item, idx) {
  const cf = state.coverFlow;
  if (!cf || !cf.open || !item) return;
  const s = cf.queue[idx];
  if (!s) return;
  const pic = s.pic || '';
  const token = pic || '__none__';
  if (item.dataset.cfLoadedPic === token) return;
  item.dataset.cfLoadedPic = token;
  delete item.dataset.cfNatW;
  delete item.dataset.cfNatH;
  fitCoverFlowFrame(item, 0, 0);
  item.classList.remove('cf-img-ready', 'cf-img-hi-ready');
  const img = item.querySelector('.cf-img:not(.cf-img-hi)');
  const hiImg = item.querySelector('.cf-img-hi');
  if (hiImg) { hiImg.onload = null; hiImg.onerror = null; hiImg.removeAttribute('src'); }
  const cachedColor = pic ? state.coverColorCache.get(pic) : '';
  const currentToken = () => state.coverFlow && state.coverFlow.open && item.isConnected && item.dataset.cfLoadedPic === token;
  const applyTheme = (theme) => {
    if (!theme || item.dataset.cfLoadedPic !== token) return;
    item.style.setProperty('--cf-rgb', theme);
    if (state.coverFlow && state.coverFlow.open && (state.coverFlow.displayIndex ?? state.coverFlow.index) === idx) applyCoverFlowGlow(theme);
  };
  item.style.setProperty('--cf-rgb', cachedColor || DEFAULT_THEME);
  if ((cf.displayIndex ?? cf.index) === idx) applyCoverFlowGlow(cachedColor || DEFAULT_THEME);
  if (!pic || !img) return;
  if (cachedColor) applyTheme(cachedColor);
  const progressive = !(state.settings && state.settings.progressive_cover === false);
  const setNat = (sourceImg) => {
    if (!sourceImg || !sourceImg.naturalWidth || !sourceImg.naturalHeight) return;
    item.dataset.cfNatW = String(sourceImg.naturalWidth);
    item.dataset.cfNatH = String(sourceImg.naturalHeight);
    rememberCoverAspect(pic, sourceImg);
    fitCoverFlowFrame(item, sourceImg.naturalWidth, sourceImg.naturalHeight);
  };
  const loadImg = (target, src) => new Promise((resolve) => {
    if (!target || !src || !currentToken()) { resolve(false); return; }
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      target.onload = null; target.onerror = null;
      resolve(!!ok && currentToken());
    };
    target.onload = () => finish(true);
    target.onerror = () => finish(false);
    target.src = src;
    if (target.complete && target.naturalWidth > 0) finish(true);
  });
  const extractColor = (dataUrl) => {
    if (!dataUrl || cachedColor) return;
    extractThemeFromDataUrl(dataUrl).then((theme) => {
      cacheSet(state.coverColorCache, pic, theme, 300);
      applyTheme(theme);
    }).catch(() => {});
  };
  if (progressive) {
    // Low-resolution cover first so every cover displays an image quickly.
    const lowSrc = state.coverDataCache.get(pic) || pic;
    let lowOk = await loadImg(img, lowSrc);
    if (!lowOk && currentToken()) {
      const lowData = state.coverDataCache.get(pic) || await fetchCoverData(pic);
      if (currentToken() && lowData) lowOk = await loadImg(img, lowData);
    }
    if (!currentToken()) return;
    if (lowOk) {
      item.classList.add('cf-img-ready');
      setNat(img);
    }
    extractColor(state.coverDataCache.get(pic) || '');
    // High-resolution cover fades in on top once it is available.
    const cfAr = item.dataset.cfNatW && item.dataset.cfNatH ? Number(item.dataset.cfNatW) / Number(item.dataset.cfNatH) : 0;
    const hiPic = hiresCoverUrl(pic, 1200, cfAr);
    let hiSrc = '';
    if (hiPic) {
      hiSrc = state.coverDataCache.get(hiPic) || await fetchCoverData(hiPic);
      if (!currentToken()) return;
    }
    if (!hiSrc && hiPic && hiPic !== pic) {
      hiSrc = state.coverDataCache.get(pic) || await fetchCoverData(pic);
      if (!currentToken()) return;
    }
    if (hiSrc && hiImg) {
      const hiOk = await loadImg(hiImg, hiSrc);
      if (!currentToken()) return;
      if (hiOk) {
        if (!lowOk) img.classList.remove('cf-img-ready');
        item.classList.add('cf-img-ready', 'cf-img-hi-ready');
        setNat(hiImg);
        extractColor(hiSrc);
      }
    }
    return;
  }
  // Progressive loading disabled: load the high-resolution cover directly.
  const hiPic = hiresCoverUrl(pic, 1200);
  let dataUrl = '';
  if (hiPic) {
    dataUrl = state.coverDataCache.get(hiPic) || '';
    if (!dataUrl && hiPic !== pic) dataUrl = await fetchCoverData(hiPic);
    if (!currentToken()) return;
  }
  if (!dataUrl) {
    dataUrl = state.coverDataCache.get(pic) || '';
    if (!dataUrl) dataUrl = await fetchCoverData(pic);
    if (!currentToken()) return;
  }
  const targetSrc = dataUrl || hiPic || pic;
  const ok = await loadImg(img, targetSrc);
  if (!currentToken()) return;
  if (ok) {
    item.classList.add('cf-img-ready');
    setNat(img);
  }
  const colorSource = dataUrl || (/^(data:|blob:)/i.test(pic) ? pic : '');
  extractColor(colorSource);
}

function createCoverFlowItem(idx) {
  const cf = state.coverFlow;
  const s = cf.queue[idx];
  const el = document.createElement('button');
  el.className = 'cf-item' + (idx === state.player.index ? ' playing' : '');
  el.type = 'button';
  el.dataset.cfIndex = String(idx);
  const name = s.name || tr('未知歌曲');
  const label = `${name}${s.artist ? ' - ' + s.artist : ''}`;
  el.title = label;
  el.setAttribute('aria-label', label);
  el.innerHTML = `<span class="cf-frame">
      <span class="cf-halo" aria-hidden="true"></span>
      <span class="cf-art">
        <img class="cf-img" alt="" decoding="async" referrerpolicy="no-referrer">
        <img class="cf-img cf-img-hi" alt="" decoding="async" referrerpolicy="no-referrer">
        <span class="cf-fallback" aria-hidden="true"><morph-icon data-icon="music-2" data-size="46" data-stroke="1.4"></morph-icon></span>
        <span class="cf-shade" aria-hidden="true"></span>
        <span class="cf-now" aria-hidden="true"><i></i><i></i><i></i></span>
      </span>
    </span>`;
  el.addEventListener('click', () => onCoverFlowItemClick(idx));
  initMorphIcons(el);
  return el;
}

let cfDrag = null;
let cfDragRaf = 0;
function cancelCoverFlowDragRaf() {
  if (cfDragRaf) { try { cancelAnimationFrame(cfDragRaf); } catch (_) {} cfDragRaf = 0; }
}
function clearCoverFlowTrack() {
  const track = $('coverFlowTrack');
  if (!track) return;
  for (const el of track.children) {
    el.querySelectorAll('img').forEach(img => { img.onload = null; img.onerror = null; img.removeAttribute('src'); });
  }
  track.innerHTML = '';
}
function positionCoverFlowItems(center, geom) {
  const cf = state.coverFlow;
  const track = $('coverFlowTrack');
  if (!cf || !track) return -1;
  const { size, step, spread, range } = geom;
  const len = cf.queue.length;
  if (!len) return 0;
  const nearest = Math.max(0, Math.min(len - 1, Math.round(center)));
  cf.displayIndex = nearest;
  // Keep only a small window of cards in the DOM (visible covers plus one
  // preloaded buffer on each side), recentred continuously while dragging.
  const win = range + 1;
  const lo = Math.max(0, nearest - win);
  const hi = Math.min(len - 1, nearest + win);
  for (const el of Array.from(track.children)) {
    const idx = Number(el.dataset.cfIndex);
    if (idx < lo || idx > hi) {
      el.querySelectorAll('img').forEach(img => { img.onload = null; img.onerror = null; img.removeAttribute('src'); });
      el.remove();
    }
  }
  const existing = new Set(Array.from(track.children, el => Number(el.dataset.cfIndex)));
  for (let idx = lo; idx <= hi; idx++) {
    if (!existing.has(idx)) {
      const el = createCoverFlowItem(idx);
      track.appendChild(el);
      existing.add(idx);
      loadCoverFlowArt(el, idx);
    }
  }
  for (const el of Array.from(track.children)) {
    const idx = Number(el.dataset.cfIndex);
    const off = idx - center;
    const a = Math.abs(off);
    if (el.dataset.cfNatW && el.dataset.cfNatH) fitCoverFlowFrame(el, Number(el.dataset.cfNatW), Number(el.dataset.cfNatH));
    else fitCoverFlowFrame(el, 0, 0);
    // Continuous interpolation between the centre slot and the side slots so
    // covers follow the pointer/finger in real time during a drag.
    let x, z, ry, scale, opacity;
    if (a <= 1) {
      x = off * step;
      z = -a * size * 0.22;
      ry = -56 * off;
      scale = 1 - 0.14 * a;
      opacity = 1 - 0.22 * a;
    } else {
      const sgn = off > 0 ? 1 : -1;
      x = sgn * (step + (a - 1) * spread);
      z = -a * size * 0.22;
      ry = sgn > 0 ? -56 : 56;
      scale = Math.max(0.58, 0.86 - (a - 1) * 0.075);
      opacity = Math.max(0.28, 0.78 - (a - 1) * 0.17);
    }
    el.style.setProperty('--cf-x', x.toFixed(1) + 'px');
    el.style.setProperty('--cf-z', z.toFixed(1) + 'px');
    el.style.setProperty('--cf-ry', ry.toFixed(2) + 'deg');
    el.style.setProperty('--cf-s', scale.toFixed(3));
    el.style.setProperty('--cf-o', Math.max(0, Math.min(1, opacity)).toFixed(3));
    el.style.zIndex = String(Math.round(100 - a * 10));
    const hidden = a > range;
    const isSel = idx === nearest;
    el.classList.toggle('cf-hidden', hidden);
    el.classList.toggle('selected', isSel);
    el.classList.toggle('side', !isSel);
    el.classList.toggle('playing', idx === state.player.index);
    el.tabIndex = isSel ? 0 : -1;
    if (hidden) el.setAttribute('aria-hidden', 'true'); else el.removeAttribute('aria-hidden');
    el.setAttribute('aria-current', isSel ? 'true' : 'false');
  }
  const sel = track.querySelector(`.cf-item[data-cf-index="${nearest}"]`);
  applyCoverFlowGlow(sel ? (sel.style.getPropertyValue('--cf-rgb') || DEFAULT_THEME) : DEFAULT_THEME);
  return nearest;
}

function layoutCoverFlow() {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  const stage = $('coverFlowStage'), track = $('coverFlowTrack');
  if (!stage || !track) return;
  const flow = $('coverFlow');
  const topbar = document.querySelector('.cover-flow-top');
  const footer = document.querySelector('.cover-flow-footer');
  const w = stage.clientWidth || window.innerWidth;
  const vh = (flow && flow.clientHeight) || window.innerHeight || 600;
  const topH = topbar ? topbar.offsetHeight : 0;
  const stageH = stage.clientHeight || Math.max(120, vh - topH);
  const stageTop = stage.offsetTop || topH;
  const trackTop = stageTop + stageH * 0.35;
  // The glow is a direct child of .cover-flow (not the clipped stage), so set
  // its center to the cover track center; otherwise the stage top would cut it.
  const glow = $('coverFlowGlow');
  if (glow) {
    glow.style.top = Math.round(trackTop) + 'px';
    glow.style.setProperty('--cf-glow-top', Math.round(trackTop) + 'px');
  }
  // Reserve room below the cover for the title / artist / lyric block so the
  // song title can never overlap the album cover at any window size.
  const footerMin = vh < 600 ? 104 : (vh < 760 ? 122 : 142);
  const gap = 12;
  const maxByFooter = 2 * (vh - footerMin - gap - trackTop);
  const maxByTop = 2 * (trackTop - topH - 6);
  const hardMax = Math.min(620, w * 0.30, stageH * 0.60, vh * 0.56, maxByFooter, maxByTop);
  const size = Math.round(Math.max(112, Math.min(620, hardMax)));
  cf.size = size;
  track.style.setProperty('--cf-size', size + 'px');
  const step = size * 0.64;
  const spread = size * 0.30;
  let range = 3;
  while (range < 5) {
    const nextRange = range + 1;
    const xNext = step + (nextRange - 1) * spread;
    if (xNext > w / 2 - size * 0.24) break;
    range = nextRange;
  }
  cf.range = range;
  cf.geom = { size, step, spread, range };
  cf.displayIndex = cf.index;
  positionCoverFlowItems(cf.index, cf.geom);
  const coverBottom = trackTop + size / 2;
  if (footer) {
    const maxTop = Math.max(0, vh - footerMin);
    const wantTop = Math.max(vh * 0.5, coverBottom + gap);
    const top = Math.max(0, Math.min(wantTop, maxTop));
    footer.style.top = Math.round(top) + 'px';
  }
  const navTop = stageTop + stageH * 0.35;
  const prevBtn = $('coverFlowPrev'), nextBtn = $('coverFlowNext');
  if (prevBtn) prevBtn.style.top = navTop + 'px';
  if (nextBtn) nextBtn.style.top = navTop + 'px';
  if (flow) flow.classList.toggle('cf-paused', !audioEl().src || audioEl().paused);
  updateCoverFlowMeta(cf.index);
  syncCoverFlowLyric();
}

function openCoverFlow() {
  if (!state.player.current) {
    toast(tr('还没有播放歌曲，请先点击歌曲播放'), 'err');
    return;
  }
  const queue = (state.player.queue || []).filter(Boolean);
  if (!queue.length) return;
  state.player.lyricSizeOpen = false;
  setLyricToolsVisible(false);
  syncLyricToolsUI();
  const cf = state.coverFlow;
  cf.queue = queue.slice();
  const cur = currentQueueIndex();
  cf.index = cur >= 0 && cur < cf.queue.length ? cur : 0;
  cf.playingIndex = state.player.index;
  cf.open = true;
  cf.size = 0;
  cf.dragJustEnded = 0;
  cf.displayIndex = cf.index;
  cf.geom = null;
  cf.sliding = false;
  cf.slideTarget = cf.index;
  cf.slideToken = (cf.slideToken || 0) + 1;
  cf.lyricVisible = false;
  cf.lyricLine = -2;
  cf.lyricLinesRef = null;
  cf.lyricWords = [];
  cf.lyricFitWidth = 0;
  stopCoverFlowLyricLoop();
  stopPlayerControlsIdleTimer();
  const pvNow = $('playView');
  if (pvNow) pvNow.classList.remove('controls-idle');
  clearCoverFlowSlideAnims();
  cfDrag = null;
  cancelCoverFlowDragRaf();
  const ae = document.activeElement;
  if (ae && ae !== document.body && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) {
    try { ae.blur(); } catch (_) {}
  }
  $('playQueuePanel').classList.add('hidden');
  state.player.queueOpen = false;
  const pv = $('playView');
  if (pv) pv.classList.add('cover-flow-open');
  const flow = $('coverFlow');
  if (flow) flow.classList.remove('hidden', 'cf-dragging', 'cf-paused', 'cf-mouse-active');
  updateFullscreenIcons(state.fullscreen);
  clearCoverFlowMouseTimer();
  clearCoverFlowTrack();
  applyCoverFlowGlow(DEFAULT_THEME);
  layoutCoverFlow();
  requestAnimationFrame(() => { if (state.coverFlow.open) layoutCoverFlow(); });
}

function closeCoverFlow() {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  cf.open = false;
  cancelCoverFlowSlide();
  cfDrag = null;
  cancelCoverFlowDragRaf();
  clearCoverFlowMouseTimer();
  const flow = $('coverFlow');
  if (flow) flow.classList.add('hidden');
  if (flow) flow.classList.remove('cf-dragging', 'cf-mouse-active');
  const pv = $('playView');
  if (pv) pv.classList.remove('cover-flow-open');
  // Preserve the artwork while the outgoing overlay fades, even on rapid re-entry.
  const release = () => { if (!cf.open) clearCoverFlowTrack(); };
  const exit = flow?.getAnimations().find(a=>a.transitionProperty==='opacity');
  if (exit) exit.finished.then(release,release);
  else release();
  stopCoverFlowLyricLoop();
  const lyricEl = $('coverFlowLyric');
  if (lyricEl) {
    lyricEl.classList.add('hidden');
    lyricEl.innerHTML = '';
    lyricEl.classList.remove('is-empty');
    lyricEl.style.fontSize = '';
  }
  cf.lyricVisible = false;
  cf.lyricLine = -2;
  cf.lyricLinesRef = null;
  cf.lyricWords = [];
  cf.lyricFitWidth = 0;
  requestAnimationFrame(resumePlayerAfterCoverFlow);
}

function setCoverFlowIndex(idx) {
  const cf = state.coverFlow;
  if (!cf || !cf.open || !cf.queue.length) return;
  const next = Math.max(0, Math.min(cf.queue.length - 1, idx));
  if (next === cf.index) return;
  cancelCoverFlowSlide();
  cf.index = next;
  cf.slideTarget = next;
  layoutCoverFlow();
}

function stepCoverFlow(delta) {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  setCoverFlowIndex(cf.index + delta);
}

async function onCoverFlowItemClick(idx) {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  if (cf.dragJustEnded && performance.now() - cf.dragJustEnded < 400) return;
  if (idx !== cf.index) { setCoverFlowIndex(idx); return; }
  if (idx === state.player.index) { closeCoverFlow(); return; }
  closeCoverFlow();
  await playQueueIndex(idx);
}

// Enter on a selected non-playing cover: start playback while staying in
// Cover Flow (do not return to the regular player view).
async function playCoverFlowSelection() {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  const idx = cf.index;
  if (idx === state.player.index) return;
  cancelCoverFlowSlide();
  await playQueueIndex(idx);
}

function applyCoverFlowLiveDrag() {
  cfDragRaf = 0;
  const cf = state.coverFlow;
  if (!cf || !cf.open || !cfDrag || !cfDrag.active) return;
  const geom = cf.geom;
  const len = cf.queue.length;
  if (!geom || !len) return;
  const unit = cfDrag.unit || Math.max(80, geom.size * 0.44);
  let center = cf.index - cfDrag.dx / unit;
  const maxCenter = len - 1;
  if (center < 0) center *= 0.35;
  else if (center > maxCenter) center = maxCenter + (center - maxCenter) * 0.35;
  cfDrag.center = center;
  const prevDisplay = cf.displayIndex;
  const nearest = positionCoverFlowItems(center, geom);
  if (nearest !== prevDisplay) updateCoverFlowMeta(nearest);
}
function scheduleCoverFlowLiveDrag() {
  if (cfDragRaf) return;
  cfDragRaf = requestAnimationFrame(applyCoverFlowLiveDrag);
}

function cfDragUnit(pointerType, size) {
  // Touch drags map finger travel to cover movement more directly (and with a
  // smaller unit than before) so covers stay glued to the finger; mouse drags
  // keep a slightly calmer ratio.
  return pointerType === 'touch' ? Math.max(62, size * 0.33) : Math.max(86, size * 0.44);
}

function onCoverFlowPointerDown(e) {
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  cancelCoverFlowSlide();
  cancelCoverFlowDragRaf();
  const now = performance.now();
  const geom = cf.geom || { size: cf.size || 300 };
  const pointerType = e.pointerType || 'mouse';
  cfDrag = {
    id: e.pointerId, pointerType, startX: e.clientX, startY: e.clientY, dx: 0,
    active: false, lastX: e.clientX, lastT: now, lastMoveT: now, vel: 0,
    samples: [{ x: e.clientX, t: now }],
    unit: cfDragUnit(pointerType, geom.size || cf.size || 300),
    center: cf.index,
  };
}

function onCoverFlowPointerMove(e) {
  if (!cfDrag || e.pointerId !== cfDrag.id) return;
  let dx = e.clientX - cfDrag.startX;
  const dy = e.clientY - cfDrag.startY;
  const threshold = cfDrag.pointerType === 'touch' ? 5 : 8;
  if (!cfDrag.active) {
    if (Math.abs(dx) < threshold) return;
    if (Math.abs(dy) > Math.abs(dx) * 1.15) { cfDrag = null; return; }
    cfDrag.active = true;
    // Re-anchor at the activation point so live movement starts smoothly with
    // no jump; covers then follow the pointer/finger immediately.
    cfDrag.startX = e.clientX;
    cfDrag.startY = e.clientY;
    dx = 0;
    cfDrag.lastX = e.clientX;
    cfDrag.lastT = performance.now();
    cfDrag.lastMoveT = cfDrag.lastT;
    cfDrag.vel = 0;
    cfDrag.samples = [{ x: e.clientX, t: cfDrag.lastT }];
    const stage = $('coverFlowStage');
    const flow = $('coverFlow');
    if (stage && stage.setPointerCapture) { try { stage.setPointerCapture(e.pointerId); } catch (_) {} }
    if (flow) flow.classList.add('cf-dragging');
  } else {
    const now = performance.now();
    const dt = Math.max(1, now - cfDrag.lastT);
    const instV = (e.clientX - cfDrag.lastX) / dt; // px per ms
    cfDrag.vel = cfDrag.vel * 0.55 + instV * 0.45;
    cfDrag.lastX = e.clientX;
    cfDrag.lastT = now;
    cfDrag.lastMoveT = now;
    cfDrag.samples.push({ x: e.clientX, t: now });
    // Keep only the last ~110 ms of movement for a stable fling velocity.
    while (cfDrag.samples.length > 2 && now - cfDrag.samples[0].t > 110) cfDrag.samples.shift();
    cfDrag.dx = dx;
    // Apply synchronously inside the pointer event rather than waiting for the
    // next animation frame: this removes a frame of lag and feels more responsive.
    cancelCoverFlowDragRaf();
    applyCoverFlowLiveDrag();
  }
  if (e.cancelable) e.preventDefault();
}

function endCoverFlowDrag(e) {
  if (!cfDrag) return;
  if (e && e.pointerId !== undefined && e.pointerId !== cfDrag.id) return;
  // Touch pointers have implicit capture on the pressed cover; when the drag
  // moves capture to the stage, the child's bubbling lostpointercapture must
  // not end the gesture.
  if (e && e.type === 'lostpointercapture') {
    const stageEl = $('coverFlowStage');
    if (stageEl && e.target !== stageEl) return;
  }
  const drag = cfDrag;
  cfDrag = null;
  cancelCoverFlowDragRaf();
  const stage = $('coverFlowStage');
  if (stage && stage.releasePointerCapture && stage.hasPointerCapture && stage.hasPointerCapture(drag.id)) {
    try { stage.releasePointerCapture(drag.id); } catch (_) {}
  }
  const flow = $('coverFlow');
  if (flow) flow.classList.remove('cf-dragging');
  if (!drag.active) return;
  const cf = state.coverFlow;
  if (!cf || !cf.open) return;
  cf.dragJustEnded = performance.now();
  const geom = cf.geom || { size: cf.size || 300, step: (cf.size || 300) * 0.64, spread: (cf.size || 300) * 0.30, range: cf.range || 3 };
  const unit = drag.unit || Math.max(80, geom.size * 0.44);
  const len = cf.queue.length;
  if (!len) return;
  const dx = drag.dx;
  const now = performance.now();
  const idle = now - drag.lastMoveT;
  let speed = 0;
  if (idle <= 140) {
    const samples = drag.samples || [];
    if (samples.length >= 2) {
      const first = samples[0], last = samples[samples.length - 1];
      const dt = Math.max(1, last.t - first.t);
      speed = (last.x - first.x) / dt;
    } else {
      speed = drag.vel;
    }
  }
  const absSpeed = Math.abs(speed);
  const isTouch = drag.pointerType === 'touch';
  // Momentum: projected fling distance grows linearly with flick speed, and
  // harder swipes get an extra boost so a strong flick can skip many covers.
  let momentum = 0;
  if (absSpeed > 0.16) {
    const flingMs = isTouch ? 380 : 310;
    const boostMs = absSpeed > 0.9 ? (isTouch ? 560 : 380) * (absSpeed - 0.9) : 0;
    const projectedPx = absSpeed * flingMs + boostMs;
    momentum = -Math.sign(speed) * Math.min(60 * unit, projectedPx / unit);
  }
  let targetFloat = (cf.index - dx / unit) + momentum;
  if (Math.abs(dx) < 10 && absSpeed < 0.25) targetFloat = cf.index;
  const target = Math.max(0, Math.min(len - 1, Math.round(targetFloat)));
  if (target !== cf.index) {
    if (Math.abs(target - cf.index) >= 2) animateCoverFlowTo(target);
    else setCoverFlowIndex(target);
  } else {
    layoutCoverFlow();
  }
}

// ---------- Full player view ----------
const PLAY_CONTROLS_IDLE_MS = 3000;
let playIdleTimer = null;
function playerControlsIdleAllowed() {
  const pv = $('playView');
  if (!pv || pv.classList.contains('hidden')) return false;
  if (state.coverFlow && state.coverFlow.open) return false;
  if (state.player.queueOpen) return false;
  if (document.querySelector('.modal-mask:not(.hidden)')) return false;
  return true;
}
function stopPlayerControlsIdleTimer() {
  if (playIdleTimer) { clearTimeout(playIdleTimer); playIdleTimer = null; }
}
function updateIdleSpectrumShift() {
  const pv = $('playView'), row = document.querySelector('.play-control-row'), prog = document.querySelector('.play-progress-row'), controls = document.querySelector('.play-controls'), spec = document.querySelector('.play-spectrum-wrap');
  if (!pv || !row || !controls) return;
  const cs = getComputedStyle(controls);
  const gap = parseFloat(cs.rowGap) || 0;
  const padBottom = parseFloat(cs.paddingBottom) || 0;
  const specMargin = spec ? (parseFloat(getComputedStyle(spec).marginBottom) || 0) : 0;
  const rowH = row.getBoundingClientRect().height;
  const progH = prog ? prog.getBoundingClientRect().height : 0;
  // Both the control row and the progress row fade out when idle; slide the
  // spectrum all the way down across their combined space and the bottom
  // padding so its lower edge sits flush against the bottom of the window.
  const shift = Math.max(0, Math.round(rowH + progH + gap * 2 + padBottom + specMargin));
  pv.style.setProperty('--idle-spectrum-shift', shift + 'px');
}
function resetPlayerControlsIdleTimer() {
  stopPlayerControlsIdleTimer();
  if (!playerControlsIdleAllowed()) return;
  playIdleTimer = setTimeout(() => {
    playIdleTimer = null;
    if (!playerControlsIdleAllowed()) return;
    if (CSS.supports('selector(select:open)') && $('playQualitySelect').matches(':open')) {
      resetPlayerControlsIdleTimer();
      return;
    }
    const pv = $('playView');
    if (pv) pv.classList.add('controls-idle');
    updateIdleSpectrumShift();
  }, PLAY_CONTROLS_IDLE_MS);
}
function wakePlayerControls() {
  if (!playerControlsIdleAllowed()) return;
  const pv = $('playView');
  if (pv) pv.classList.remove('controls-idle');
  resetPlayerControlsIdleTimer();
}
function onPlayerPointerActivity() {
  if (!playerControlsIdleAllowed()) return;
  wakePlayerControls();
}
function openPlayerView() {
  if (!state.player.current) {
    toast(tr('还没有播放歌曲，请先点击歌曲播放'), 'err');
    return;
  }
  $('playView').classList.remove('hidden');
  document.documentElement.classList.add('play-open');
  $('playQueuePanel').classList.add('hidden');
  state.player.queueOpen = false;
  updateFullscreenIcons(state.fullscreen);
  warmSpectrumAudio();
  fitPlayCoverFrame(playCoverNatural.w, playCoverNatural.h);
  syncLyricToolsUI();
  syncPlayView(true);
  updateProgressUI(audioEl());
  state.player.activeLyric = -1;
  syncPlayLyrics();
  wakePlayerControls();
  applySpectrumSetting();
  startPlayerLoop();
}
function closePlayerView() {
  closeCoverFlow();
  stopPlayerControlsIdleTimer();
  cancelSpectrumDecay();
  $('playView').classList.remove('controls-idle');
  $('playView').classList.add('hidden');
  document.documentElement.classList.remove('play-open');
  $('playQueuePanel').classList.add('hidden');
  state.player.queueOpen = false;
  state.player.lyricSizeOpen = false;
  hideLyricToolsNow();
  syncLyricToolsUI();
}
function watchMiniTitle() {
  const title=$('playerTitle');
  function measure() {
    const text=title.firstElementChild;
    if (!text) return;
    const distance=text.offsetWidth-title.clientWidth;
    text.style.setProperty('--travel',`${-distance}px`);
    text.style.setProperty('--travel-time',`${Math.max(5,distance/32+2)}s`);
    text.classList.toggle('marquee',distance>1);
  }
  function wrap() {
    if (title.firstElementChild) return;
    const span=document.createElement('span');
    span.textContent=title.textContent;
    title.title=span.textContent;
    title.replaceChildren(span);
    measure();
  }
  new MutationObserver(wrap).observe(title,{childList:true});
  new ResizeObserver(measure).observe(title);
  wrap();
}
function togglePlaylistPanel(force) {
  const panel = $('playQueuePanel');
  const show = typeof force === 'boolean' ? force : panel.classList.contains('hidden');
  panel.classList.toggle('hidden', !show);
  state.player.queueOpen = show;
  if (show) {
    stopPlayerControlsIdleTimer();
    const pv = $('playView');
    if (pv) pv.classList.remove('controls-idle');
    renderPlayQueue();
  } else {
    resetPlayerControlsIdleTimer();
  }
}
function renderPlayQueue() {
  const list = state.player.queue || [];
  const box = $('playQueueList');
  // Changing tracks used to replace the whole list several times per click.
  if (list.length && box.queueRef === list && box.queueLang === state.language &&
      box.queueLength === list.length) {
    const next = box.querySelector(`[data-queue-index="${state.player.index}"]`);
    const previous = box.querySelector('.active');
    if (previous !== next) {
      previous?.classList.remove('active');
      next?.classList.add('active');
    }
    return;
  }
  box.stopWindow?.();
  box.queueLength = list.length;
  box.queueRef = list;
  box.queueLang = state.language;
  $('playQueueCount').textContent = list.length;
  $('playQueueSub').textContent = tr('{n} 首', { n: list.length });
  if (!list.length) { box.innerHTML = `<div class="play-queue-empty">${tr('播放列表为空')}</div>`; setupLazyCovers(box); return; }
  mountList(box,list,'',(s, i) => `<button data-queue-index="${i}" class="play-queue-item ${i === state.player.index ? 'active' : ''}" onclick="playQueueIndex(${i})">
    ${s.pic ? `<span class="cover-slot play-queue-cover-slot"><img class="cover-art lazy-cover" alt="" data-cover-src="${esc(s.pic)}" decoding="async"></span>` : '<span class="cover-slot play-queue-cover-slot"></span>'}
    <div class="play-queue-main"><div class="play-queue-name"><span class="play-queue-name-text">${esc(s.name || tr('未知歌曲'))}</span>${s.vip ? '<span class="vip-badge">VIP</span>' : ''}</div><div class="play-queue-artist">${esc(s.artist || '')}</div></div>
    <div class="play-queue-dur">${s.duration ? fmtDuration(Number(s.duration)) : ''}</div>
  </button>`,box,58);
}
async function playQueueIndex(i) {
  if (!state.player.queue[i]) return;
  const cur = currentQueueIndex();
  if (state.player.mode === 'random' && cur >= 0 && cur !== i) rememberPlayedIndex();
  state.player.index = i;
  renderPlayQueueIfOpen();
  await playCurrent(false);
}
function renderPlayQueueIfOpen() { if (!$('playQueuePanel').classList.contains('hidden')) renderPlayQueue(); }
// actualQuality state: null | 'loading' | 'error' | { label, quality, degraded }
function setActualQuality(info) {
  state.player.actualQuality = info || null;
  const el = $('playActualQuality');
  if (!el) return;
  if (!info) { el.textContent = tr('音质 —'); return; }
  if (info === 'loading') { el.textContent = tr('正在获取音质…'); return; }
  if (info === 'error') { el.textContent = tr('音质获取失败'); return; }
  const label = trQuality(info.label || info.quality || '');
  el.textContent = `${label}${info.degraded ? tr(' · 已自动降级') : ''}`;
}
function syncPlayView(forceMeta = false) {
  const s = state.player.current;
  const a = audioEl();
  updateNowPlayingSource(s);
  const hasVip = !!(s && s.vip);
  const pvip = $('playerVipBadge'); if (pvip) pvip.classList.toggle('hidden', !hasVip);
  const plvip = $('playVipBadge'); if (plvip) plvip.classList.toggle('hidden', !hasVip);
  for (const id of ['playMvBadge','playerMvBadge']) $(id).classList.toggle('hidden', !s?.mv_id);
  if (s) {
    const key = `${songSource(s)}:${songKey(s)}`;
    if (forceMeta || $('playTitle').dataset.songKey !== key) {
      $('playTitle').dataset.songKey = key;
      $('playSource').textContent = songSourceName(s);
      $('playTitle').innerHTML = `<button class="meta-link" data-track="song">${esc(s.name || tr('未知歌曲'))}</button>`;
      $('playArtist').innerHTML = artistLinks(s) || esc(tr('未知艺术家'));
      $('playAlbum').innerHTML = s.album ? `<button class="meta-link" data-track="album">${esc(tr('专辑 · {album}', { album: s.album }))}</button>` : '';
    }
  }
  updatePlayIcons();
  updateFavoriteUI();
  const qlen = (state.player.queue || []).length;
  $('playQueueCount').textContent = qlen;
  const qsub = $('playQueueSub'); if (qsub) qsub.textContent = tr('{n} 首', { n: qlen });
  renderPlayQueueIfOpen();
  if (state.coverFlow && state.coverFlow.open) refreshCoverFlowPlaying();
}
function setProgressBuffering(on) {
  const v = !!on;
  if (state.player.buffering === v) return;
  state.player.buffering = v;
  document.querySelectorAll('#playerBar .player-progress, .play-progress-row').forEach(el => el.classList.toggle('is-buffering', v));
}
function syncPlayerProgressTimes() {
  const prog = document.querySelector('#playerBar .player-progress');
  if (!prog) return;
  const tc = $('timeCur'), td = $('timeDur');
  const hidden = prog.classList.contains('times-hidden');
  if (!hidden) {
    const w = Math.max(tc ? tc.offsetWidth : 0, td ? td.offsetWidth : 0, 28);
    if (w > 0) prog._timeW = w;
  }
  const tw = Math.max(Number(prog._timeW) || 28, 28);
  const cs = getComputedStyle(prog);
  const gap = parseFloat(cs.columnGap || cs.gap) || 8;
  const needed = tw * 2 + gap * 2 + 44;
  const narrow = prog.clientWidth > 0 && prog.clientWidth < needed;
  prog.classList.toggle('times-hidden', narrow);
}
function updateProgressUI(a) {
  const hasSrc = audioLoadedForCurrent();
  let d = hasSrc && isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
  let cur = hasSrc ? (Number(a.currentTime) || 0) : 0;
  if (!hasSrc || !d) {
    const s = state.player.current;
    if (s) {
      const pending = state.player.resumeKey === songPlaybackKey(s);
      const pendingTime = pending ? (Number(state.player.resumeTime) || 0) : 0;
      if (!d) d = Number(s.duration) || (pending ? (Number(state.player.resumeDuration) || 0) : 0);
      if (!hasSrc) cur = pendingTime;
      else if (pending) cur = pendingTime;
      if (d > 0) cur = Math.min(cur, d);
    }
  }
  const pct = d > 0 ? (cur / d * 100) : 0;
  // The range inputs use step 0.1; write only when the sanitized value changes.
  const pctVal = Math.round(pct * 10) / 10;
  const pctCss = pct.toFixed(2) + '%';
  for (const el of [$('progressBar'), $('playProgress')]) {
    if (!el) continue;
    if (el._lastPct !== pctVal) { el._lastPct = pctVal; el.value = pctVal; }
    if (el._lastPctCss !== pctCss) { el._lastPctCss = pctCss; el.style.setProperty('--pct', pctCss); }
  }
  const curStr = fmtDuration(cur), durStr = fmtDuration(d);
  const tc = $('timeCur'); if (tc && tc.textContent !== curStr) tc.textContent = curStr;
  const td = $('timeDur'); if (td && td.textContent !== durStr) td.textContent = durStr;
  const pc = $('playTimeCur'); if (pc && pc.textContent !== curStr) pc.textContent = curStr;
  const pd = $('playTimeDur'); if (pd && pd.textContent !== durStr) pd.textContent = durStr;
  syncPlayerProgressTimes();
}
let playerLoopStarted = false;
function playerLoopWanted() {
  const a = audioEl();
  return !$('playView').classList.contains('hidden')
    && !(state.coverFlow && state.coverFlow.open)
    && !!a.src && !a.paused && !a.ended;
}
function startPlayerLoop() {
  if (playerLoopStarted || !playerLoopWanted()) return;
  playerLoopStarted = true;
  const tick = () => {
    if (!playerLoopWanted()) {
      playerLoopStarted = false;
      return;
    }
    updateProgressUI(audioEl());
    syncPlayLyrics();
    updatePlaySpectrum();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function resumePlayerAfterCoverFlow() {
  if (state.coverFlow && state.coverFlow.open) return;
  if ($('playView').classList.contains('hidden')) return;
  const a = audioEl();
  updateProgressUI(a);
  syncPlayLyrics();
  wakePlayerControls();
  if (!a.paused) { updatePlaySpectrum(); startPlayerLoop(); }
  else drawPlaySpectrumIdle();
}

// Sessions saved before 1.1.13 lack MV metadata. Refresh only the playing
// song, never every item in a restored queue.
async function restoreMvMetadata(s) {
  if (!s || 'mv_id' in s || !songKey(s)) return;
  try {
    const info = await invoke('resolve_link',{platform:songSource(s),input:songKey(s)});
    if (songPlaybackKey(info) !== songPlaybackKey(s)) return;
    s.mv_id = info.mv_id || null;
    if (state.player.current === s) {
      for (const id of ['playMvBadge','playerMvBadge']) $(id).classList.toggle('hidden', !s.mv_id);
    }
  } catch (_) { /* An unavailable MV must not block audio or lyrics. */ }
}
async function loadPlayerLyrics(s) {
  restoreMvMetadata(s);
  const reqId = ++state.player.lyricReqId;
  state.player.lyricLines = [];
  state.player.wordTimed = false;
  state.player.activeLyric = -1;
  state.player.lyricEls = [];
  state.player.lyricWordEls = [];
  const box = $('playLyrics');
  if (box) box.innerHTML = `<div class="play-lyrics-empty">${tr('正在加载歌词…')}</div>`;
  syncCoverFlowLyric(true);
  try {
    const data = await invoke('get_rich_lyrics', { source: songSource(s), key: songKey(s) });
    if (reqId !== state.player.lyricReqId) return;
    state.player.lyricLines = (data && data.lines) || [];
    state.player.wordTimed = !!(data && data.word_timed);
    renderPlayLyrics();
  } catch (e) {
    if (reqId !== state.player.lyricReqId) return;
    state.player.lyricLines = [];
    state.player.lyricEls = [];
    state.player.lyricWordEls = [];
    if (box) box.innerHTML = `<div class="play-lyrics-empty">${tr('暂无歌词')}</div>`;
    syncCoverFlowLyric(true);
  }
}
function renderPlayLyrics() {
  const box = $('playLyrics');
  if (!box) return;
  const lines = state.player.lyricLines || [];
  if (!lines.length) {
    box.innerHTML = `<div class="play-lyrics-empty">${tr('暂无歌词')}</div>`;
    state.player.lyricEls = [];
    state.player.lyricWordEls = [];
    syncCoverFlowLyric(true);
    return;
  }
  box.innerHTML = lines.map((l, i) => {
    const words = Array.isArray(l.words) && l.words.length
      ? l.words.map(w => `<span class="lyric-word" data-t="${Number(w.time) || 0}" data-e="${(Number(w.time) || 0) + (Number(w.duration) || 0)}">${esc(w.text)}</span>`).join('')
      : esc(l.text || '');
    const trans = l.trans ? `<span class="play-lyric-trans">${esc(l.trans)}</span>` : '';
    return `<div class="play-lyric-line" data-i="${i}" data-time="${Number(l.time) || 0}" onclick="seekToTime(${Number(l.time) || 0})"><span class="play-lyric-orig">${words}</span>${trans}</div>`;
  }).join('');
  // Cache the line / word nodes and their timestamps so per-frame syncing does
  // not query the DOM or re-parse data attributes.
  const lineEls = Array.from(box.querySelectorAll('.play-lyric-line'));
  state.player.lyricEls = lineEls;
  state.player.lyricWordEls = lineEls.map(el => {
    const list = [];
    for (const w of el.querySelectorAll('.lyric-word')) {
      const t = Number(w.dataset.t) || 0;
      list.push({ el: w, t, e: Number(w.dataset.e) || t, state: 0 });
    }
    return list;
  });
  state.player.activeLyric = -1;
  syncPlayLyrics();
  syncCoverFlowLyric(true);
}
function scrollLyricIntoCenter(box, el, smooth = true) {
  if (!box || !el) return;
  // Keep the active line near the top of the lyrics area (about one previous
  // line group above it), matching the reference player layout.
  const target = el.offsetTop - box.clientHeight * 0.14;
  box.scrollTo({ top: Math.max(0, target), behavior: smooth ? scrollBehavior() : 'auto' });
}
function syncPlayLyrics() {
  const box = $('playLyrics');
  const lines = state.player.lyricLines || [];
  if (!box || !lines.length) return;
  // Strict synchronization against the media clock: no artificial look-ahead,
  // so line activation and per-word progress land on their exact timestamps.
  const cur = playbackClockTime();
  let idx = -1;
  for (let i = 0; i < lines.length; i++) { if ((Number(lines[i].time) || 0) <= cur) idx = i; else break; }
  const lineEls = state.player.lyricEls || [];
  const wordEls = state.player.lyricWordEls || [];
  const prev = state.player.activeLyric;
  if (idx !== prev) {
    if (prev >= 0 && lineEls[prev]) lineEls[prev].classList.remove('active');
    const prevWords = wordEls[prev];
    if (prevWords) {
      for (let i = 0; i < prevWords.length; i++) {
        const w = prevWords[i];
        if (w.state !== 0) { w.state = 0; w.el.classList.remove('sung', 'singing'); }
      }
    }
    state.player.activeLyric = idx;
    if (idx >= 0 && lineEls[idx]) {
      lineEls[idx].classList.add('active');
      scrollLyricIntoCenter(box, lineEls[idx]);
    }
  }
  const words = idx >= 0 ? wordEls[idx] : null;
  if (words) {
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      // 0 = upcoming, 1 = singing now, 2 = finished.
      const s = cur >= w.e ? 2 : (cur >= w.t ? 1 : 0);
      if (s !== w.state) {
        w.state = s;
        w.el.classList.toggle('sung', s === 2);
        w.el.classList.toggle('singing', s === 1);
      }
    }
  }
}

// ---------- Cover Flow single-line lyrics ----------
// In "auto" mode the line is shown only when the window is large enough to
// leave room under the song info; "on" / "off" force it regardless of size.
const COVER_FLOW_LYRIC_MIN_W = 820;
const COVER_FLOW_LYRIC_MIN_H = 560;
let cfLyricLoopStarted = false;
let cfLyricRaf = 0;

function coverFlowLyricMode() {
  const m = state.settings && state.settings.coverflow_lyrics;
  return (m === 'on' || m === 'off') ? m : 'auto';
}
function coverFlowLyricShouldShow() {
  const mode = coverFlowLyricMode();
  if (mode === 'off') return false;
  if (mode === 'on') return true;
  return window.innerWidth >= COVER_FLOW_LYRIC_MIN_W && window.innerHeight >= COVER_FLOW_LYRIC_MIN_H;
}
function stopCoverFlowLyricLoop() {
  if (cfLyricRaf) { try { cancelAnimationFrame(cfLyricRaf); } catch (_) {} cfLyricRaf = 0; }
  cfLyricLoopStarted = false;
}
function startCoverFlowLyricLoop() {
  if (cfLyricLoopStarted) return;
  const cf = state.coverFlow, a = audioEl();
  if (!cf || !cf.open || !cf.lyricVisible || !(state.player.lyricLines || []).length) return;
  if (!a.src || a.paused || a.ended) return;
  cfLyricLoopStarted = true;
  const tick = () => {
    const c = state.coverFlow, au = audioEl();
    if (!c || !c.open || !c.lyricVisible || !au.src || au.paused || au.ended) {
      cfLyricLoopStarted = false;
      cfLyricRaf = 0;
      return;
    }
    syncCoverFlowLyric();
    cfLyricRaf = requestAnimationFrame(tick);
  };
  cfLyricRaf = requestAnimationFrame(tick);
}
function fitCoverFlowLyricLine(el) {
  if (!el) return;
  el.style.fontSize = '';
  if (!el.clientWidth) return;
  const base = parseFloat(getComputedStyle(el).fontSize) || 18;
  const sw = el.scrollWidth, cw = el.clientWidth;
  if (sw > cw + 1) {
    const size = Math.max(12, Math.floor(base * (cw / sw) * 10) / 10 - 0.2);
    el.style.fontSize = size + 'px';
  }
}
function syncCoverFlowLyric(force = false) {
  const cf = state.coverFlow;
  const el = $('coverFlowLyric');
  if (!cf || !cf.open || !el) return;
  const want = coverFlowLyricShouldShow();
  if (!want) {
    if (cf.lyricVisible !== false || el.innerHTML || !el.classList.contains('hidden')) {
      el.classList.add('hidden');
      el.innerHTML = '';
      el.classList.remove('is-empty');
      el.style.fontSize = '';
    }
    cf.lyricVisible = false;
    cf.lyricLine = -2;
    cf.lyricLinesRef = null;
    cf.lyricWords = [];
    stopCoverFlowLyricLoop();
    return;
  }
  if (cf.lyricVisible !== true) {
    cf.lyricVisible = true;
    cf.lyricLine = -2;
    cf.lyricLinesRef = null;
    cf.lyricWords = [];
  }
  const lines = state.player.lyricLines || [];
  if (!lines.length) {
    el.classList.add('hidden');
    el.innerHTML = '';
    el.classList.remove('is-empty');
    el.style.fontSize = '';
    cf.lyricLine = -1;
    cf.lyricWords = [];
    cf.lyricLinesRef = lines;
    stopCoverFlowLyricLoop();
    return;
  }
  el.classList.remove('hidden');
  const cur = playbackClockTime();
  let idx = -1;
  for (let i = 0; i < lines.length; i++) { if ((Number(lines[i].time) || 0) <= cur) idx = i; else break; }
  const lineChanged = force || cf.lyricLinesRef !== lines || cf.lyricLine !== idx;
  if (lineChanged) {
    cf.lyricLinesRef = lines;
    cf.lyricLine = idx;
    cf.lyricWords = [];
    const line = idx >= 0 ? lines[idx] : null;
    if (!line) {
      el.innerHTML = '';
      el.classList.add('is-empty');
      el.style.fontSize = '';
    } else {
      el.classList.remove('is-empty');
      const frag = document.createDocumentFragment();
      if (Array.isArray(line.words) && line.words.length) {
        for (const w of line.words) {
          const t = Number(w.time) || 0;
          const e = t + (Number(w.duration) || 0);
          const span = document.createElement('span');
          span.className = 'cf-lyric-word';
          span.textContent = w.text || '';
          frag.appendChild(span);
          cf.lyricWords.push({ el: span, t, e, state: 0 });
        }
      } else {
        frag.appendChild(document.createTextNode(line.text || ''));
      }
      el.replaceChildren(frag);
      fitCoverFlowLyricLine(el);
    }
  }
  // Same exact media-clock rules as the full player lyrics.
  const words = cf.lyricWords || [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const s = cur >= w.e ? 2 : (cur >= w.t ? 1 : 0);
    if (s !== w.state) {
      w.state = s;
      w.el.classList.toggle('sung', s === 2);
      w.el.classList.toggle('singing', s === 1);
    }
  }
  const a = audioEl();
  if (a.src && !a.paused && !a.ended) startCoverFlowLyricLoop(); else stopCoverFlowLyricLoop();
}

// ---------- Player lyric zoom (Ctrl + +/- and Ctrl + mouse wheel) ----------
const LYRIC_ZOOM_KEY = 'musichub.lyricScale';
const LYRIC_ZOOM_MIN = 0.6;
const LYRIC_ZOOM_MAX = 2.0;
const LYRIC_ZOOM_STEP = 0.1;
function loadLyricZoom() {
  try {
    const v = Number(localStorage.getItem(LYRIC_ZOOM_KEY));
    if (Number.isFinite(v) && v > 0) return Math.round(Math.max(LYRIC_ZOOM_MIN, Math.min(LYRIC_ZOOM_MAX, v)) * 100) / 100;
  } catch (_) {}
  return 1;
}
function recenterActiveLyric(instant = true) {
  const box = $('playLyrics');
  if (!box || $('playView').classList.contains('hidden')) return;
  if (state.coverFlow && state.coverFlow.open) return;
  const el = (state.player.lyricEls || [])[state.player.activeLyric];
  if (el) scrollLyricIntoCenter(box, el, !instant);
}
function applyLyricZoom(scale, persist = false) {
  const v = Math.round(Math.max(LYRIC_ZOOM_MIN, Math.min(LYRIC_ZOOM_MAX, Number(scale) || 1)) * 100) / 100;
  state.player.lyricZoom = v;
  document.documentElement.style.setProperty('--lyric-scale', String(v));
  if (persist) { try { localStorage.setItem(LYRIC_ZOOM_KEY, String(v)); } catch (_) {} }
  recenterActiveLyric(true);
  syncLyricToolsUI();
}
function zoomLyrics(delta) {
  const next = Math.round((state.player.lyricZoom + delta * LYRIC_ZOOM_STEP) * 100) / 100;
  const clamped = Math.round(Math.max(LYRIC_ZOOM_MIN, Math.min(LYRIC_ZOOM_MAX, next)) * 100) / 100;
  if (clamped === state.player.lyricZoom) return;
  applyLyricZoom(clamped, true);
}
function syncLyricToolsUI() {
  const tools = $('playLyricTools'); if (!tools) return;
  const panel = $('playLyricSizePanel'), sizeBtn = $('playTextSizeBtn'), transBtn = $('playTranslateBtn');
  const open = !!state.player.lyricSizeOpen;
  if (panel) panel.classList.toggle('open', open);
  if (sizeBtn) {
    sizeBtn.classList.toggle('is-active', open);
    sizeBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  if (transBtn) {
    const on = !state.settings || state.settings.show_lyric_translation !== false;
    transBtn.classList.toggle('is-off', !on);
    transBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const label = tr(on ? '隐藏歌词翻译' : '显示歌词翻译');
    transBtn.title = label;
    transBtn.setAttribute('aria-label', label);
  }
  const scale = Number(state.player.lyricZoom) || 1;
  const zin = $('playLyricZoomIn'), zout = $('playLyricZoomOut');
  if (zin) zin.disabled = scale >= LYRIC_ZOOM_MAX - 0.001;
  if (zout) zout.disabled = scale <= LYRIC_ZOOM_MIN + 0.001;
}
function toggleLyricSizePanel() {
  state.player.lyricSizeOpen = !state.player.lyricSizeOpen;
  syncLyricToolsUI();
}
async function toggleLyricTranslationQuick() {
  const next = state.settings && state.settings.show_lyric_translation === false;
  state.settings = state.settings || {};
  state.settings.show_lyric_translation = next;
  const chk = $('setShowLyricTranslation'); if (chk) chk.checked = next;
  applyThemeSetting();
  syncLyricToolsUI();
  try {
    const saved = await invoke('save_settings', { settings: state.settings });
    if (saved) state.settings = saved;
  } catch (e) { toast(String(e), 'err'); }
  applyThemeSetting();
  syncLyricToolsUI();
  recenterActiveLyric();
}
let lyricToolsHideTimer = 0;
function setLyricToolsVisible(visible, delay = 0) {
  const tools = $('playLyricTools'); if (!tools) return;
  if (lyricToolsHideTimer) { clearTimeout(lyricToolsHideTimer); lyricToolsHideTimer = 0; }
  if (visible) { tools.classList.add('is-visible'); return; }
  const hide = () => {
    lyricToolsHideTimer = 0;
    const wrap = document.querySelector('.play-lyrics-wrap');
    if (tools.matches(':hover') || (wrap && wrap.matches(':hover'))) return;
    tools.classList.remove('is-visible');
  };
  if (delay > 0) lyricToolsHideTimer = setTimeout(hide, delay); else hide();
}
let lyricTouchHideTimer = 0;
function hideLyricToolsNow() {
  if (lyricTouchHideTimer) { clearTimeout(lyricTouchHideTimer); lyricTouchHideTimer = 0; }
  const tools = $('playLyricTools');
  if (tools) tools.classList.remove('is-visible');
}
function revealLyricToolsForTouch() {
  setLyricToolsVisible(true);
  if (lyricTouchHideTimer) clearTimeout(lyricTouchHideTimer);
  // Keep touch users from being left with hovering-only tools: reveal on the
  // first tap and fade them back out after a few seconds of inactivity.
  lyricTouchHideTimer = setTimeout(hideLyricToolsNow, 6000);
}
function initLyricTools() {
  const wrap = document.querySelector('.play-lyrics-wrap'), tools = $('playLyricTools');
  if (!wrap || !tools) return;
  wrap.addEventListener('mouseenter', () => { if (lastPointerType === 'mouse') setLyricToolsVisible(true); });
  wrap.addEventListener('mouseleave', () => { if (lastPointerType === 'mouse') setLyricToolsVisible(false, 180); });
  tools.addEventListener('mouseenter', () => { if (lastPointerType === 'mouse') setLyricToolsVisible(true); });
  tools.addEventListener('mouseleave', () => { if (lastPointerType === 'mouse') setLyricToolsVisible(false, 180); });
  tools.addEventListener('pointerdown', () => { if (lastPointerType !== 'mouse' || isTouchUi()) revealLyricToolsForTouch(); }, true);
  // Touch devices have no hover: the first tap on the lyrics area only reveals
  // the lyric-size / translate tools (no accidental seek); once they are shown,
  // tapping a lyric line seeks as usual. Tool buttons never seek.
  wrap.addEventListener('click', (e) => {
    const touchLike = lastPointerType !== 'mouse' || isTouchUi();
    if (!touchLike) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t && t.closest('#playLyricTools')) { revealLyricToolsForTouch(); return; }
    if (!tools.classList.contains('is-visible')) {
      e.preventDefault();
      e.stopPropagation();
      revealLyricToolsForTouch();
      return;
    }
    revealLyricToolsForTouch();
  }, true);
  syncLyricToolsUI();
}
function handleLyricZoomKey(e) {
  if (!e.ctrlKey || e.metaKey || e.altKey) return false;
  const pv = $('playView');
  if (!pv || pv.classList.contains('hidden')) return false;
  if (document.querySelector('.modal-mask:not(.hidden)')) return false;
  const code = e.code || '';
  const key = e.key || '';
  let dir = 0;
  if (code === 'Equal' || code === 'NumpadAdd' || key === '+' || key === '=') dir = 1;
  else if (code === 'Minus' || code === 'NumpadSubtract' || key === '-' || key === '_') dir = -1;
  if (!dir) return false;
  e.preventDefault();
  if (!(state.coverFlow && state.coverFlow.open)) zoomLyrics(dir);
  return true;
}
let lyricWheelAccum = 0;
let lyricWheelResetTimer = null;
function onPlayerLyricWheel(e) {
  if (!e.ctrlKey) return;
  const pv = $('playView');
  if (!pv || pv.classList.contains('hidden')) return;
  if (document.querySelector('.modal-mask:not(.hidden)')) return;
  e.preventDefault();
  if (state.coverFlow && state.coverFlow.open) return;
  const unit = e.deltaMode === 1 ? 40 : (e.deltaMode === 2 ? 800 : 1);
  const dy = (Number(e.deltaY) || 0) * unit;
  if (!dy) return;
  // Reverse direction immediately instead of carrying a stale remainder.
  if ((lyricWheelAccum > 0 && dy < 0) || (lyricWheelAccum < 0 && dy > 0)) lyricWheelAccum = 0;
  lyricWheelAccum += dy;
  if (lyricWheelResetTimer) clearTimeout(lyricWheelResetTimer);
  lyricWheelResetTimer = setTimeout(() => { lyricWheelAccum = 0; lyricWheelResetTimer = null; }, 180);
  let steps = 0;
  while (Math.abs(lyricWheelAccum) >= 100 && steps < 3) {
    const dir = lyricWheelAccum < 0 ? 1 : -1;
    zoomLyrics(dir);
    lyricWheelAccum += dir * 100;
    steps++;
  }
}

// ---------- Realtime left/right channel spectrum (QQ Music style) ----------
const SPECTRUM_FRONT_SCALE = 1 / 1.4;
const SPECTRUM_BACK_OPACITY = 0.4;
function spectrumLevel(db) {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(1, (db + 53) / 45));
}
function spectrumTargets(freq, binHz, levels) {
  // Interpolate Blackman FFT peaks onto the measured linear frequency axis.
  const step = 1800 / (levels.length - 1);
  levels.fill(0);
  for (let b = 1; b < freq.length - 1 && b * binHz < 2000; b++) {
    const db = freq[b], left = freq[b - 1], right = freq[b + 1];
    if (!(db > -72) || db < left || db <= right) continue;
    const delta = Number.isFinite(left + right) ?
      .5 * (left - right) / (left + right - 2 * db) : 0;
    const hz = (b + delta) * binHz;
    // Correct window gain, then taper bass and spread louder peaks further.
    const peak = db + 13.56 + 4.5 * delta * delta;
    const weighted = peak + 6 - 6 * Math.pow(500 / Math.max(45, hz), .82);
    const center = (hz - 45) / step;
    for (let i = Math.max(0, Math.ceil(center - 5)); i <= Math.min(levels.length - 1, center + 5); i++) {
      const level = spectrumLevel(weighted + 4 - .28 * Math.abs(i - center) * step);
      levels[i] = Math.max(levels[i], level);
    }
  }
}
// Rates are fractions of full wave height per second. At 60 Hz on a
// 93 px canvas the final descent is ~12 px/frame, or ~6 when paused.
const SPECTRUM_END_RATE = 7.7;
const SPECTRUM_PAUSE_RATE = 3.85;
function spectrumFollow(current, target, dt, rate) {
  if (target >= current) return target + (current - target) * Math.exp(-dt / .023);
  // Integrate both parts if the frame straddles the transition.
  const bodyTime = Math.min(dt, Math.max(0, current - .25) / rate);
  return Math.max(target, current - bodyTime * rate - (dt - bodyTime) * SPECTRUM_END_RATE);
}
function decayPausedSpectrum(sp, dt) {
  const drop = SPECTRUM_PAUSE_RATE * dt;
  let peak = 0;
  for (let i = 0; i < sp.bands; i++) {
    sp.curL[i] = Math.max(0, sp.curL[i] - drop);
    sp.curR[i] = Math.max(0, sp.curR[i] - drop);
    peak = Math.max(peak, sp.curL[i], sp.curR[i]);
  }
  return peak;
}
function spectrumReleaseRate(sp, dt) {
  // Compare short and long envelopes. Hold the last motion estimate through
  // silence so the release itself doesn't register as a new transient.
  const fast = 1 - Math.exp(-dt / .018), slow = 1 - Math.exp(-dt / .17);
  let sum = 0, peak = 0, change = 0;
  for (let i = 0; i < sp.bands; i++) {
    const level = Math.max(sp.targetL[i], sp.targetR[i]);
    sp.fastLevels[i] += (level - sp.fastLevels[i]) * fast;
    sp.slowLevels[i] += (level - sp.slowLevels[i]) * slow;
    change += Math.abs(sp.fastLevels[i] - sp.slowLevels[i]);
    peak = Math.max(peak, level);
    sum += sp.curL[i] + sp.curR[i];
  }
  if (peak > .06) sp.motion += (change / sp.bands - sp.motion) * (1 - Math.exp(-dt / .23));
  const mean = sum / (2 * sp.bands);
  const density = Math.min(1, Math.max(0, (mean - .12) / .08));
  // Clear sustained notes promptly and avoid smearing rapid beats together.
  const distance = Math.max(0, .08 - sp.motion, sp.motion - .11);
  // Prevent successive loud peaks from keeping the whole canvas elevated.
  const headroom = Math.min(1, Math.max(0, (mean - .4) / .15));
  const rate = Math.min(SPECTRUM_END_RATE, 2.4 + 4.5 * Math.min(1, distance / .025) + 1.4 * headroom);
  return 5.4 + (rate - 5.4) * density;
}
function followSpectrumBands(sp, dt) {
  const rate = spectrumReleaseRate(sp, dt);
  // Mirror frequency order only. A silent channel must stay flat.
  for (let i = 0; i < sp.bands; i++) {
    const l = sp.targetL[i], r = sp.targetR[i];
    const j = sp.bands - 1 - i;
    sp.curL[i] = spectrumFollow(sp.curL[i], l, dt, rate);
    sp.curR[j] = spectrumFollow(sp.curR[j], r, dt, rate);
  }
}
function spectrumSettingEnabled() {
  return !(state.settings && state.settings.spectrum_enabled === false);
}
function warmSpectrumAudio() {
  if (!spectrumSettingEnabled()) return false;
  if (!('AudioContext' in window || 'webkitAudioContext' in window)) return false;
  const sp = spectrumState;
  try {
    if (!sp.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      sp.ctx = new AC();
      sp.ctx.addEventListener('statechange', () => {
        if (sp.ctx && sp.ctx.state === 'running') {
          ensureSpectrumAudioGraph();
          if (!$('playView').classList.contains('hidden') && !audioEl().paused) updatePlaySpectrum();
        }
      });
    }
    if (sp.ctx.state === 'suspended') {
      const p = sp.ctx.resume();
      if (p && p.catch) p.catch(() => {});
    }
    return sp.ctx.state === 'running';
  } catch (_) { return false; }
}
function ensureSpectrumAudioGraph() {
  const sp = spectrumState;
  if (sp.sourceNode) return true;
  if (!spectrumSettingEnabled()) return false;
  if (!sp.ctx || sp.ctx.state !== 'running') return false;
  const a = audioEl();
  if (!a || !a.src || a.readyState < 1) return false;
  try {
    const src = sp.ctx.createMediaElementSource(a);
    const splitter = sp.ctx.createChannelSplitter(2);
    const anL = sp.ctx.createAnalyser();
    const anR = sp.ctx.createAnalyser();
    anL.fftSize = anR.fftSize = sp.ctx.sampleRate > 64000 ? 2048 : 1024;
    anL.smoothingTimeConstant = anR.smoothingTimeConstant = 0;
    anL.minDecibels = -95; anR.minDecibels = -95;
    anL.maxDecibels = -10; anR.maxDecibels = -10;
    const silent = sp.ctx.createGain();
    silent.gain.value = 0;
    // Direct source -> destination keeps playback audible; the splitter /
    // analyser branch passes through a silent gain so it is processed without
    // duplicating the sound.
    src.connect(sp.ctx.destination);
    // Speaker mixing duplicates genuine mono, preserving hard-panned stereo.
    const stereo = sp.ctx.createGain();
    stereo.channelCount = 2;
    stereo.channelCountMode = 'explicit';
    src.connect(stereo);
    stereo.connect(splitter);
    splitter.connect(anL, 0);
    splitter.connect(anR, 1);
    anL.connect(silent);
    anR.connect(silent);
    silent.connect(sp.ctx.destination);
    sp.sourceNode = src;
    sp.splitter = splitter;
    sp.silentGain = silent;
    sp.analyserL = anL;
    sp.analyserR = anR;
    sp.freqL = new Float32Array(anL.frequencyBinCount);
    sp.freqR = new Float32Array(anR.frequencyBinCount);
    if (!sp.curL) {
      const n = sp.bands;
      sp.curL = new Float32Array(n);
      sp.curR = new Float32Array(n);
      sp.targetL = new Float32Array(n);
      sp.targetR = new Float32Array(n);
      sp.fastLevels = new Float32Array(n);
      sp.slowLevels = new Float32Array(n);
    }
    return true;
  } catch (_) { return false; }
}
function applySpectrumSetting() {
  const wrap = $('playSpectrumWrap');
  if (!wrap) return;
  const enabled = spectrumSettingEnabled();
  wrap.classList.toggle('hidden', !enabled);
  if (!enabled) {
    cancelSpectrumDecay();
    const sp = spectrumState;
    if (sp.ctx2d && sp.canvas) { try { sp.ctx2d.clearRect(0, 0, sp.canvas.width, sp.canvas.height); } catch (_) {} }
    return;
  }
  if (!$('playView').classList.contains('hidden') && !(state.coverFlow && state.coverFlow.open)) {
    const a = audioEl();
    if (a.src && !a.paused && !a.ended) updatePlaySpectrum();
    else drawPlaySpectrumIdle();
  }
}
function ensureSpectrumCanvas() {
  const sp = spectrumState;
  const canvas = $('playSpectrum');
  if (!canvas) return false;
  if (sp.canvas !== canvas || !sp.ctx2d) {
    sp.canvas = canvas;
    sp.ctx2d = canvas.getContext('2d');
  }
  if (!sp.ctx2d) return false;
  const cw = Math.max(1, canvas.clientWidth || 560);
  const ch = Math.max(1, canvas.clientHeight || 52);
  const dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
  const bw = Math.max(1, Math.round(cw * dpr));
  const bh = Math.max(1, Math.round(ch * dpr));
  if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
  sp.w = cw; sp.h = ch;
  sp.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
  return true;
}
function spectrumThemeRgb() {
  return (document.documentElement.style.getPropertyValue('--theme-rgb') || DEFAULT_THEME).trim() || DEFAULT_THEME;
}
function fillSpectrumArea(ctx, vals, cw, ch, color, alpha, scale = 1) {
  const n = vals.length;
  if (!n) return;
  const baseY = ch;
  const maxH = ch * scale;
  const step = cw / (n - 1 || 1);
  ctx.beginPath();
  ctx.moveTo(0, baseY);
  ctx.lineTo(0, baseY - vals[0] * maxH);
  for (let i = 1; i < n - 1; i++) {
    ctx.quadraticCurveTo(i * step, baseY - vals[i] * maxH,
      (i + .5) * step, baseY - (vals[i] + vals[i + 1]) * .5 * maxH);
  }
  ctx.lineTo(cw, baseY - vals[n - 1] * maxH);
  ctx.lineTo(cw, baseY);
  ctx.closePath();
  ctx.fillStyle = alpha >= 0.999 ? `rgb(${color})` : `rgba(${color}, ${alpha})`;
  ctx.fill();
}
function renderSpectrumFrame(ctx, cw, ch) {
  const sp = spectrumState;
  const color = spectrumThemeRgb();
  ctx.clearRect(0, 0, cw, ch);
  if (!sp.curL) return;
  fillSpectrumArea(ctx, sp.curR, cw, ch, color, SPECTRUM_BACK_OPACITY);
  fillSpectrumArea(ctx, sp.curL, cw, ch, color, 1, SPECTRUM_FRONT_SCALE);
}
function cancelSpectrumDecay() {
  const sp = spectrumState;
  sp.decayActive = false;
  if (sp.decayRaf) {
    try { cancelAnimationFrame(sp.decayRaf); } catch (_) {}
    sp.decayRaf = 0;
  }
}
function drawPlaySpectrumIdle() {
  cancelSpectrumDecay();
  spectrumState.lastFrameAt = 0;
  if (!spectrumSettingEnabled()) return;
  const pv = $('playView');
  if (!pv || pv.classList.contains('hidden')) return;
  if (state.coverFlow && state.coverFlow.open) return;
  if (!ensureSpectrumCanvas()) return;
  const sp = spectrumState, ctx = sp.ctx2d, cw = sp.w, ch = sp.h;
  ctx.clearRect(0, 0, cw, ch);
  if (sp.curL) sp.curL.fill(0);
  if (sp.curR) sp.curR.fill(0);
  if (sp.fastLevels) sp.fastLevels.fill(0);
  if (sp.slowLevels) sp.slowLevels.fill(0);
  sp.motion = 0;
}
// When the song is paused the wave keeps falling smoothly toward the baseline
// instead of vanishing in a single frame.
function startSpectrumPauseDecay() {
  if (!spectrumSettingEnabled()) return;
  const sp = spectrumState;
  cancelSpectrumDecay();
  const pv = $('playView');
  if (!pv || pv.classList.contains('hidden') || (state.coverFlow && state.coverFlow.open)) { drawPlaySpectrumIdle(); return; }
  if (!sp.curL || !sp.curR) { drawPlaySpectrumIdle(); return; }
  let initialMax = 0;
  for (let i = 0; i < sp.curL.length; i++) {
    initialMax = Math.max(initialMax, sp.curL[i], sp.curR[i]);
  }
  if (initialMax < 0.012) { drawPlaySpectrumIdle(); return; }
  sp.decayActive = true;
  let last = performance.now();
  const step = (now) => {
    if (!sp.decayActive) { sp.decayRaf = 0; return; }
    const a = audioEl();
    const pvNow = $('playView');
    if ((a.src && !a.paused && !a.ended) || !spectrumSettingEnabled() || !pvNow || pvNow.classList.contains('hidden')
        || (state.coverFlow && state.coverFlow.open)) {
      sp.decayActive = false; sp.decayRaf = 0; return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    const maxVal = decayPausedSpectrum(sp, dt);
    if (maxVal < 0.012) {
      sp.decayActive = false; sp.decayRaf = 0;
      drawPlaySpectrumIdle();
      return;
    }
    if (ensureSpectrumCanvas()) renderSpectrumFrame(sp.ctx2d, sp.w, sp.h);
    sp.decayRaf = requestAnimationFrame(step);
  };
  sp.decayRaf = requestAnimationFrame(step);
}
function updatePlaySpectrum() {
  if (!spectrumSettingEnabled()) return;
  const wrap = $('playSpectrumWrap'), pv = $('playView');
  if (!wrap || wrap.classList.contains('hidden') || !pv || pv.classList.contains('hidden')) return;
  if (state.coverFlow && state.coverFlow.open) return;
  if (!ensureSpectrumCanvas()) return;
  const sp = spectrumState, ctx = sp.ctx2d, cw = sp.w, ch = sp.h;
  const a = audioEl();
  if (!a.src || a.paused || a.ended) {
    if (!sp.decayActive) drawPlaySpectrumIdle();
    return;
  }
  if (sp.decayActive) cancelSpectrumDecay();
  if (!sp.sourceNode) ensureSpectrumAudioGraph();
  if (!sp.analyserL || !sp.analyserR || !sp.curL || !sp.curR || !sp.freqL || !sp.freqR) {
    ctx.clearRect(0, 0, cw, ch);
    return;
  }
  try {
    sp.analyserL.getFloatFrequencyData(sp.freqL);
    sp.analyserR.getFloatFrequencyData(sp.freqR);
  } catch (_) { drawPlaySpectrumIdle(); return; }
  const binHz = sp.ctx.sampleRate / sp.analyserL.fftSize;
  const now = performance.now();
  const dt = sp.lastFrameAt ? Math.max(0.001, Math.min(0.1, (now - sp.lastFrameAt) / 1000)) : 1 / 60;
  sp.lastFrameAt = now;
  spectrumTargets(sp.freqL, binHz, sp.targetL);
  spectrumTargets(sp.freqR, binHz, sp.targetR);
  followSpectrumBands(sp, dt);
  renderSpectrumFrame(ctx, cw, ch);
}
function seekToTime(t) {
  const a = audioEl();
  if (!audioLoadedForCurrent() || !isFinite(a.duration)) {
    const s = state.player.current;
    if (!audioLoadedForCurrent() && s) {
      const total = Number(s.duration) || Number(state.player.resumeDuration) || 0;
      if (total <= 0) return;
      state.player.resumeKey = songPlaybackKey(s);
      state.player.resumeDuration = total;
      state.player.resumeTime = Math.max(0, Math.min(total, Number(t) || 0));
      updateProgressUI(a);
      syncPlayLyrics();
      syncCoverFlowLyric();
      pushSmtc(true);
      savePlaybackSession(true);
    }
    return;
  }
  a.currentTime = Math.max(0, Math.min(a.duration, Number(t) || 0));
  updateProgressUI(a);
  syncPlayLyrics();
  syncCoverFlowLyric();
  pushSmtc(true);
  savePlaybackSession(true);
}
function seekAudioBy(delta) {
  const a = audioEl();
  if (!audioLoadedForCurrent()) {
    const s = state.player.current;
    if (!s) return;
    const total = Number(s.duration) || Number(state.player.resumeDuration) || 0;
    if (total <= 0) return;
    const cur = state.player.resumeKey === songPlaybackKey(s) ? (Number(state.player.resumeTime) || 0) : 0;
    state.player.resumeKey = songPlaybackKey(s);
    state.player.resumeDuration = total;
    state.player.resumeTime = Math.max(0, Math.min(total, cur + delta));
    updateProgressUI(a);
    syncPlayLyrics();
    syncCoverFlowLyric();
    pushSmtc(true);
    savePlaybackSession(true);
    return;
  }
  const cur = Number(a.currentTime) || 0;
  const dur = isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
  const target = Math.max(0, Math.min(dur || Infinity, cur + delta));
  try { a.currentTime = target; } catch (_) { return; }
  updateProgressUI(a);
  syncPlayLyrics();
  syncCoverFlowLyric();
  pushSmtc(true);
  savePlaybackSession(true);
}
// Player-view keyboard shortcuts: L / Z toggle favorite, Space toggles
// play/pause of the current song.  ArrowLeft / ArrowRight seek ±5s in the
// normal player, and slide covers while Cover Flow is open.
function handlePlayerShortcut(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const target = e.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return false;
  const playView = $('playView');
  if (!playView || playView.classList.contains('hidden')) return false;
  if (document.querySelector('.modal-mask:not(.hidden)')) return false;
  const code = e.code || '';
  const key = (e.key || '').toLowerCase();
  const isLike = code === 'KeyL' || code === 'KeyZ' || key === 'l' || key === 'z';
  const isLeft = code === 'ArrowLeft' || key === 'arrowleft';
  const isRight = code === 'ArrowRight' || key === 'arrowright';
  const isSpace = code === 'Space' || key === ' ' || key === 'spacebar';
  const isEnter = code === 'Enter' || code === 'NumpadEnter' || key === 'enter';
  const cfOpen = !!(state.coverFlow && state.coverFlow.open);
  if (!isLike && !isLeft && !isRight && !isSpace && !(isEnter && cfOpen)) return false;
  e.preventDefault();
  if (isEnter) {
    if (!e.repeat) playCoverFlowSelection();
    return true;
  }
  if (isLike) {
    if (!e.repeat) toggleFavorite();
  } else if (isLeft) {
    if (cfOpen) stepCoverFlow(-1); else seekAudioBy(-5);
  } else if (isRight) {
    if (cfOpen) stepCoverFlow(1); else seekAudioBy(5);
  } else if (isSpace) {
    if (!e.repeat) togglePlay();
  }
  return true;
}

async function playFrom(listId, idx, ev) {
  if (ev && ev.target && ev.target.closest('button')) return;
  const list = state.lists[listId] || [];
  if (!list[idx]) return;
  if (listId === 'searchResults') {
    // 搜索点播：播放列表只包含当前这一首
    state.player.queue = [list[idx]];
    state.player.index = 0;
  } else {
    state.player.queue = list;
    state.player.index = idx;
  }
  state.player.history = [];
  state.player.current = state.player.queue[state.player.index];
  openPlayerView();
  await playCurrent(false);
}

// The backend's lookup deadline is 10 s. Leave time for the IPC result.
const PLAY_URL_TIMEOUT_MS = 12000;
let startupTimer = 0;
function clearAudioStartup(a) {
  clearTimeout(startupTimer);
  startupTimer = 0;
  a.onplaying = null;
  a.onloadedmetadata = null;
}
function failAudio(a, reason) {
  clearAudioStartup(a);
  setProgressBuffering(false);
  a.pause();
  a.removeAttribute('src');
  a.load();
  state.player.loadedKey = '';
  setActualQuality('error');
  updatePlayIcons();
  updateProgressUI(a);
  pushSmtc(true);
  savePlaybackSession(true);
  toast(tr('播放失败：{err}', { err: reason }), 'err');
}
function startAudio(a, info, s, reqId) {
  let url;
  try { url = new URL(info.url); } catch (_) { throw tr('音频加载失败'); }
  if (!['https:', 'http:'].includes(url.protocol)) throw tr('音频加载失败');
  const current = () => reqId === state.player.playReqId && a.src === url.href;
  a.onplaying = () => {
    if (!current() || a.paused) return;
    clearAudioStartup(a);
    setProgressBuffering(false);
    setActualQuality(info);
    const quality = trQuality(info.label || info.quality || '');
    toast(info.degraded ? tr('正在播放：{name}（已自动降级为 {quality}）', { name: s.name, quality }) : tr('正在播放：{name}', { name: s.name }));
  };
  startupTimer = setTimeout(() => {
    if (current()) failAudio(a, tr('音频加载失败'));
  }, 18000);
  a.src = url.href;
  a.load();
}
async function playCurrent(keepTime = false) {
  const s = state.player.queue[state.player.index];
  if (!s) return;
  warmSpectrumAudio();
  state.player.current = s;
  const reqId = ++state.player.playReqId;
  if (state.view === 'home') renderHomeQueue();
  const a = audioEl();
  const playbackKey = songPlaybackKey(s);
  const pendingTime = state.player.resumeKey === playbackKey ? (Number(state.player.resumeTime) || 0) : 0;
  const currentSrcTime = keepTime && a.src ? (Number(a.currentTime) || 0) : 0;
  const resumeAt = keepTime ? (currentSrcTime || pendingTime) : pendingTime;
  if (state.player.resumeKey !== playbackKey) {
    state.player.resumeTime = 0; state.player.resumeKey = ''; state.player.resumeDuration = 0;
  }
  // Stop the previous track before requesting the new URL.  If the request
  // fails, nothing from the previous song may keep playing in the background.
  clearAudioStartup(a);
  a.pause();
  a.removeAttribute('src');
  a.load();
  state.player.loadedKey = '';
  a.loop = state.player.mode === 'single';
  setProgressBuffering(true);
  $('playerTitle').textContent = s.name || tr('未知歌曲');
  $('playerArtist').innerHTML = playerMetaHtml(s) || esc(s.artist || '');
  updateNowPlayingSource(s);
  updateFavoriteUI();
  updatePlayIcons();
  updateProgressUI(a);
  pushSmtc(true);
  savePlaybackSession(true);
  setMiniCover(s.pic || '');
  const source = songSource(s);
  if ($('playerQuality').dataset.source !== source) fillPlayerQuality(source);
  const q = $('playerQuality').value;
  setQualitySelects(q);
  // 立即刷新播放页元数据、主题色与歌词
  $('playTitle').dataset.songKey = '';
  setActualQuality('loading');
  applyCoverTheme(s);
  loadPlayerLyrics(s);
  syncPlayView(true);
  try {
    // Never let a stalled source lookup block playback controls: fail cleanly
    // after a short timeout so previous/next songs remain usable.
    const info = await new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(tr('获取音质超时，请稍后重试'));
      }, PLAY_URL_TIMEOUT_MS);
      invoke('play_url', { source, key: songKey(s), quality: q, mediaMid: s.media_mid || '' }).then((res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      }, (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
    });
    if (reqId !== state.player.playReqId) return;
    a.onloadedmetadata = () => {
      if (reqId !== state.player.playReqId) return;
      ensureSpectrumAudioGraph();
      if (resumeAt > 0) {
        try {
          const d = isFinite(a.duration) && a.duration > 0 ? a.duration : 0;
          a.currentTime = d ? Math.min(resumeAt, Math.max(0, d - 0.05)) : resumeAt;
        } catch (_) {}
      }
      if (state.player.resumeKey === playbackKey) {
        state.player.resumeTime = 0; state.player.resumeKey = ''; state.player.resumeDuration = 0;
      }
      updateProgressUI(a);
      savePlaybackSession(true);
      a.play().catch((err) => {
        if (reqId !== state.player.playReqId || !a.src) return;
        clearTimeout(startupTimer);
        if (err && err.name === 'NotAllowedError') toast(tr('播放/暂停'));
        else if (!err || err.name !== 'AbortError') return failAudio(a, tr('音频加载失败'));
        updatePlayIcons();
      });
    };
    startAudio(a, info, s, reqId);
    state.player.loadedKey = playbackKey;
    pushSmtc(true);
  } catch (e) {
    if (reqId !== state.player.playReqId) return;
    failAudio(a, e);
  }
}

function togglePlay() { const a = audioEl(); if (!audioLoadedForCurrent()) { if (state.player.queue.length) playCurrent(false); return; } warmSpectrumAudio(); if (a.paused) a.play().catch(() => {}); else a.pause(); }
function currentQueueIndex() {
  const len = state.player.queue.length;
  const idx = Number(state.player.index);
  return Number.isInteger(idx) && idx >= 0 && idx < len ? idx : -1;
}
function rememberPlayedIndex() {
  const idx = currentQueueIndex();
  if (idx < 0) return;
  const h = state.player.history;
  if (h[h.length - 1] !== idx) h.push(idx);
  if (h.length > 500) h.splice(0, h.length - 500);
}
function pickRandomIndex(len, cur) {
  if (len <= 1) return 0;
  let next = cur;
  while (next === cur) next = Math.floor(Math.random() * len);
  return next;
}
function replayCurrent() {
  const a = audioEl();
  if (!state.player.current) return;
  if (!a.src) { playCurrent(false); return; }
  try { a.currentTime = 0; } catch (_) {}
  a.play().catch(() => playCurrent(false));
  updatePlayIcons();
  pushSmtc(true);
}
function stopAtQueueEnd(notify = false) {
  const a = audioEl();
  a.pause();
  try { a.currentTime = 0; } catch (_) {}
  updatePlayIcons();
  updateProgressUI(a);
  renderPlayQueueIfOpen();
  pushSmtc(true);
  savePlaybackSession(true);
  if (notify) toast(tr('已播放到列表末尾'));
}
// `fromEnded` is true when called by the audio `ended` event (auto-advance).
function nextSong(fromEnded = false) {
  const len = state.player.queue.length;
  if (!len) return;
  const mode = state.player.mode;
  const cur = currentQueueIndex();
  // 单曲循环：自然播完重播当前曲；手动“下一首”仍切到下一首。
  if (mode === 'single' && fromEnded) { replayCurrent(); return; }
  // 顺序播放：播放到列表末尾后停止；手动下一首到尾同样停止。
  if (mode === 'order' && cur >= len - 1) { stopAtQueueEnd(!fromEnded); return; }
  if (mode === 'random') {
    if (len === 1) { if (fromEnded) replayCurrent(); else playCurrent(false); return; }
    if (cur >= 0) rememberPlayedIndex();
    state.player.index = pickRandomIndex(len, cur);
  } else {
    state.player.index = ((cur >= 0 ? cur : -1) + 1) % len;
  }
  renderPlayQueueIfOpen();
  playCurrent(false);
  if (fromEnded) pushSmtc(true);
}
function prevSong() {
  const len = state.player.queue.length;
  if (!len) return;
  const cur = currentQueueIndex();
  if (state.player.mode === 'random') {
    const h = state.player.history;
    let prev = -1;
    while (h.length) {
      const cand = h.pop();
      if (cand >= 0 && cand < len && cand !== cur) { prev = cand; break; }
    }
    if (prev < 0) prev = pickRandomIndex(len, cur);
    state.player.index = prev;
  } else {
    state.player.index = (cur <= 0 ? len : cur) - 1;
  }
  renderPlayQueueIfOpen();
  playCurrent(false);
}
function playerDownload() { const s = state.player.current; if (!s) { toast(tr('当前没有播放歌曲'), 'err'); return; } if (s.source === 'qq') { state.qqSongs.set(s.mid, s); qqDownloadSong(s.mid); } else { cacheSong(s); downloadSong(s.id); } }

// ==================== Init ====================
// ==================== GitHub profile (settings footer) ====================
const GITHUB_PROFILE_KEY = 'musichub.githubProfile.v2';
let githubRetryTimer = 0;
let githubRetryDelay = 3000;
function renderGithubProfile(p) {
  if (!p) return;
  const img = $('githubAvatar'), name = $('githubName'), login = $('githubLogin');
  if (img && p.avatar_data) img.src = p.avatar_data;
  if (name) name.textContent = p.name || p.login || 'expiredwolf';
  if (login) login.textContent = '@' + (p.login || 'expiredwolf');
}
function loadCachedGithubProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(GITHUB_PROFILE_KEY) || 'null');
    if (p && p.avatar_data) renderGithubProfile(p);
  } catch (_) {}
}
async function refreshGithubProfileOnce() {
  if (githubRetryTimer) { clearTimeout(githubRetryTimer); githubRetryTimer = 0; }
  try {
    const p = await invoke('github_profile');
    if (!p || !p.avatar_data) throw new Error('empty');
    try { localStorage.setItem(GITHUB_PROFILE_KEY, JSON.stringify(p)); } catch (_) {}
    renderGithubProfile(p);
    githubRetryDelay = 3000;
  } catch (_) {
    const delay = githubRetryDelay;
    githubRetryDelay = Math.min(30000, Math.round(githubRetryDelay * 1.7));
    githubRetryTimer = setTimeout(() => { githubRetryTimer = 0; refreshGithubProfileOnce(); }, delay);
  }
}

window.addEventListener('DOMContentLoaded', async () => {
  document.querySelectorAll('input[type="checkbox"]').forEach(el => el.setAttribute('role', 'switch'));
  // Load persisted settings first so the saved display language applies before
  // any dynamic view is rendered.
  try { state.defaultDirs = await invoke('get_default_dirs'); } catch (_) { state.defaultDirs = null; }
  try { state.settings = await invoke('get_settings'); } catch (_) { state.settings = null; }
  const langPref = normalizeLangPref(state.settings && state.settings.language);
  state.language = await resolveEffectiveLanguage(langPref);
  I18N.setLang(state.language);
  document.documentElement.lang = documentLangCode(state.language);
  normalizeSettingsOptionLists();
  applyThemeSetting();
  applyStaticI18n();
  try {
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    const onSysTheme = () => { if (((state.settings && state.settings.theme) || 'system') === 'system') applyThemeSetting(); };
    if (mq.addEventListener) mq.addEventListener('change', onSysTheme); else if (mq.addListener) mq.addListener(onSysTheme);
  } catch (_) {}
  (async () => {
    const w = await tauriCurrentWindow();
    if (w && w.onResized) { try { await w.onResized(() => { syncMaximizeButton(); }); } catch (_) {} }
    syncMaximizeButton();
  })();
  {
    const [t0, s0] = viewMetaFor(state.view);
    $('viewTitle').textContent = t0;
    $('viewSub').textContent = s0;
  }
  initMorphIcons(document);
  document.addEventListener('click',onTrackAction);
  watchMiniTitle();
  initSettingsNavigation();
  initInfoTooltipSystem();
  applyLyricZoom(loadLyricZoom());
  initLyricTools();
  initTouchContextActions();
  state.player.mode = loadPlayOrder();
  updatePlayOrderUI(false);
  updateFavoriteUI(false);
  renderAccountArea();
  syncPlayerStaticTexts();
  setActualQuality(null);
  restorePlaybackSession();
  renderHomeQueue();
  $('homeQuery').setAttribute('aria-label', tr('搜索歌曲'));
  $('homeSearch').addEventListener('submit', (event) => {
    event.preventDefault();
    const term = $('homeQuery').value.trim();
    if (!term) { $('homeQuery').focus(); return; }
    state.searchPlatform = state.homePlatform;
    document.querySelectorAll('#searchPlatformTabs .tab').forEach(b => b.classList.toggle('active', b.dataset.platform === state.searchPlatform));
    setSearchTypeUi('song');
    $('searchInput').value = term;
    switchView('search');
    doSearch();
  });
  loadAppVersion();
  document.querySelectorAll('.nav-item').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));
  $('sidebarLoginBtn').addEventListener('click', () => switchView('account'));
  $('topAccountBtn').addEventListener('click', () => switchView('account'));
  document.querySelectorAll('#loginTabs .tab').forEach(b => b.addEventListener('click', () => switchLoginTab(b.dataset.tab)));
  $('loginModal').addEventListener('click', (e) => { if (e.target.id === 'loginModal') closeLogin(); });
  $('confirmModal').addEventListener('click', (e) => { if (e.target.id === 'confirmModal') closeConfirm(false); });
  $('cookieExportModal').addEventListener('click', (e) => { if (e.target.id === 'cookieExportModal') closeCookieExport(false); });
  $('searchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });
  // Pasting a song link into the search box resolves it automatically.
  $('searchInput').addEventListener('paste', () => {
    setTimeout(() => {
      const v = $('searchInput').value.trim();
      if (looksLikeLink(v)) parseLink();
    }, 40);
  });
  document.querySelectorAll('#searchTypeTabs .tab').forEach(b => b.addEventListener('click', () => {
    const type = b.dataset.type || 'song';
    if (state.searchType === type) return;
    setSearchTypeUi(type);
    resetSearchResults();
    const kw = $('searchInput').value.trim();
    if (kw && !looksLikeLink(kw)) doSearch();
  }));
  // Track the last pointer type so task cards can reveal their action buttons
  // on a touch tap (and keep them hidden until hover with a mouse).
  document.addEventListener('pointerdown', (e) => { lastPointerType = e.pointerType || 'mouse'; }, { capture: true, passive: true });
  // Settings auto-save (no explicit save button anymore).
  $('setLiquidGlass').addEventListener('change', () => autoSaveSettings(true));
  $('setUiAnimations').addEventListener('change', () => autoSaveSettings(true));
  $('setShowLyricTranslation').addEventListener('change', async () => {
    await autoSaveSettings(true);
    recenterActiveLyric();
  });
  ['setNeQuality', 'setQqQuality', 'setChannels', 'setMetadataWrite', 'setWriteCover', 'setRepairCover', 'setHqCover', 'setRepairHqCover', 'setLyricsSidecar', 'setRepairLyricsSidecar', 'setLyricsEmbed', 'setRepairLyricsEmbed', 'setLyricsTranslation', 'setRepairLyricsTranslation', 'setTheme', 'setCoverflowLyrics', 'setSpectrumEnabled', 'setAutoNumber', 'setProgressiveCover', 'setRoundedCovers', 'setDeleteFileWithRecord', 'setConvertFormat', 'setConvertSampleRate', 'setConvertBitrate', 'setConvertChannels', 'setConvertKeepMetadata', 'setConvertKeepCover', 'setConvertKeepLyricsFile', 'setConvertKeepLyricsEmbed', 'setConvertOverwriteOriginal', 'setRepairQualityNe', 'setRepairQualityQq', 'setRepairChannels', 'setRepairOverwriteOriginal', 'setRepairMatchMode'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', () => {
      if (MIRROR_CONTROL_MAP[id]) { handleMirrorControlChange(id); return; }
      if (id === 'setProgressiveCover') {
        autoSaveSettings(true).then(() => refreshCoverLoadingForSetting());
        return;
      }
      if (id === 'setRoundedCovers') {
        state.settings = state.settings || {};
        state.settings.rounded_covers = el.checked;
        applyThemeSetting();
        autoSaveSettings(true);
        return;
      }
      autoSaveSettings(true);
    });
  });
  ['cvFormat', 'cvSampleRate', 'cvBitrate', 'cvChannels', 'cvKeepMetadata', 'cvKeepCover', 'cvKeepLyricsFile', 'cvKeepLyricsEmbed', 'cvConvertOverwrite', 'cvLyricsTranslation', 'cvRepairQualityNe', 'cvRepairQualityQq', 'cvRepairChannels', 'cvRepairMatchMode', 'cvRepairCover', 'cvHqCover', 'cvLyricsSidecar', 'cvLyricsEmbed', 'cvOverwriteOriginal'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('change', () => {
      // Checking High-quality album cover auto-checks Repair cover (and the
      // download cover toggle so HQ cover works everywhere it is enabled).
      if (id === 'cvHqCover' && el.checked) {
        for (const coverId of ['cvRepairCover', 'setRepairCover', 'setWriteCover']) {
          const c = $(coverId); if (c) c.checked = true;
        }
        state.settings = state.settings || {};
        state.settings.write_cover = true;
        state.settings.repair_cover = true;
      }
      if (id === 'cvConvertOverwrite' || id === 'cvOverwriteOriginal') syncRepairOverwriteUi();
      // Choosing "原始" as the repair download quality auto-selects the "原始" channel option.
      if ((id === 'cvRepairQualityNe' || id === 'cvRepairQualityQq') && el.value === 'original') {
        const ch = $('cvRepairChannels'); if (ch) ch.value = 'original';
        const sch = $('setRepairChannels'); if (sch) sch.value = 'original';
      }
      commitQuickSettings();
    });
  });
  const presetEl = $('setDevicePreset');
  if (presetEl) presetEl.addEventListener('change', () => applyDevicePreset(presetEl.value));
  ['setNeNaming', 'setQqNaming'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', () => { updateNamingPreview(id === 'setQqNaming' ? 'qq' : 'ne'); autoSaveSettings(false); });
  });
  // Hold task list re-rendering while a pointer is pressed so tap/click on a
  // task action button is never lost to a progress re-render.
  ['downloadActiveList', 'completedTaskList'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('pointerdown', () => { state.taskHoldRender = true; });
  });
  const releaseTaskHold = () => {
    if (!state.taskHoldRender) return;
    state.taskHoldRender = false;
    if (state.taskRenderPending) { state.taskRenderPending = false; setTimeout(renderTasks, 40); }
  };
  window.addEventListener('pointerup', releaseTaskHold);
  window.addEventListener('pointercancel', releaseTaskHold);
  // Tapping outside an open task card closes its revealed action buttons.
  document.addEventListener('pointerdown', (e) => {
    if (!state.openTaskActions) return;
    if (e.target && e.target.closest && e.target.closest('.task-card')) return;
    state.openTaskActions = '';
    if (state.view === 'downloads') renderTasks();
  }, { capture: true, passive: true });
  window.addEventListener('wheel', onPlayerLyricWheel, { passive: false });
  const bindPlatform = (id, key, onChange) => {
    document.querySelectorAll(`#${id} .tab`).forEach(b => b.addEventListener('click', () => {
      if (key === 'libraryPlatform' || key === 'homePlatform') saveBrowsePosition();
      document.querySelectorAll(`#${id} .tab`).forEach(x => x.classList.toggle('active', x === b));
      state[key] = b.dataset.platform;
      if (onChange) onChange();
    }));
  };
  bindPlatform('homePlatformTabs', 'homePlatform', () => {
    loadHomeContent(false);
    restoreBrowsePosition();
  });
  bindPlatform('searchPlatformTabs', 'searchPlatform', () => {
    closeSearchDetail();
    const kw = $('searchInput').value.trim();
    if (kw && !looksLikeLink(kw)) doSearch();
    else if (!kw || !looksLikeLink(kw)) {
      state.searchResultsData = null;
      const out = $('searchResults');
      if (out && !state.lists['searchResults']) {
        out.classList.remove('hidden');
        out.className = 'song-list empty-state';
        out.textContent = tr('输入关键词或粘贴歌曲链接开始搜索');
      }
    }
  });
  bindPlatform('libraryPlatformTabs', 'libraryPlatform', () => {
    const platform = libraryPlatform();
    state.libraryCat = state.libraryCatByPlatform[platform] || 'liked';
    state.libraryPlaylist = null;
    state.currentPlaylistSongs = [];
    const main = document.querySelector('.main'); if (main) main.scrollTop = 0;
    loadLibrary(false);
    renderLibraryLayout();
    restoreBrowsePosition();
  });
  // Gear quick-settings popover: close when clicking elsewhere or pressing Esc.
  document.addEventListener('pointerdown', (e) => {
    const pop = $('convertQuickPopover');
    if (!pop || pop.classList.contains('hidden')) return;
    if (e.target && e.target.closest && (e.target.closest('#convertQuickPopover') || e.target.closest('#convertSettingsBtn'))) return;
    closeConvertQuickSettings();
  }, { capture: true, passive: true });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeConvertQuickSettings();
  });

  const pb = $('playerBar');
  const syncPlayerH = () => document.documentElement.style.setProperty('--player-h', (pb.offsetHeight || 84) + 'px');
  syncPlayerH();
  if (window.ResizeObserver) new ResizeObserver(syncPlayerH).observe(pb);
  syncPlayerProgressTimes();
  window.addEventListener('resize', syncPlayerProgressTimes);
  if (window.ResizeObserver) {
    const pp = document.querySelector('#playerBar .player-progress');
    if (pp) new ResizeObserver(syncPlayerProgressTimes).observe(pp);
  }
  window.addEventListener('resize', () => {
    syncPlayerH();
    fitPlayCoverFrame(playCoverNatural.w, playCoverNatural.h);
    syncPlayerProgressTimes();
    if (state.coverFlow && state.coverFlow.open) { layoutCoverFlow(); syncCoverFlowLyric(true); }
    if (!$('playView').classList.contains('hidden')) {
      if ($('playView').classList.contains('controls-idle')) updateIdleSpectrumShift();
      if (!audioEl().paused && !(state.coverFlow && state.coverFlow.open)) updatePlaySpectrum();
      else if (audioEl().paused && !spectrumState.decayActive) drawPlaySpectrumIdle();
    }
  });

  const a = audioEl();
  a.crossOrigin = 'anonymous';
  const pvEl = $('playView');
  if (pvEl) ['pointermove', 'pointerdown', 'wheel', 'touchstart', 'touchmove'].forEach(type => pvEl.addEventListener(type, onPlayerPointerActivity, { passive: true }));
  const resumeSpectrumOnGesture = () => {
    const sp = spectrumState;
    if (!sp.ctx) return;
    if (sp.ctx.state === 'suspended') {
      const p = sp.ctx.resume();
      if (p && p.catch) p.catch(() => {});
    }
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach(type => document.addEventListener(type, resumeSpectrumOnGesture, { capture: true, passive: true }));
  a.addEventListener('timeupdate', () => {
    const cfOpen = state.coverFlow && state.coverFlow.open;
    if (!playerLoopStarted && !cfOpen) {
      updateProgressUI(a);
      syncPlayLyrics();
    }
    if (cfOpen && !cfLyricLoopStarted) syncCoverFlowLyric();
    pushSmtc(false);
    savePlaybackSession(false);
  });
  a.addEventListener('play', () => { updatePlayIcons(); updateProgressUI(a); syncPlayLyrics(); syncCoverFlowLyric(); ensureSpectrumAudioGraph(); cancelSpectrumDecay(); updatePlaySpectrum(); startPlayerLoop(); pushSmtc(true); savePlaybackSession(true); });
  a.addEventListener('pause', () => { setProgressBuffering(false); updatePlayIcons(); syncCoverFlowLyric(); startSpectrumPauseDecay(); pushSmtc(true); savePlaybackSession(true); });
  a.addEventListener('ended', () => { setProgressBuffering(false); nextSong(true); });
  a.addEventListener('loadstart', () => setProgressBuffering(true));
  a.addEventListener('waiting', () => setProgressBuffering(true));
  a.addEventListener('stalled', () => setProgressBuffering(true));
  a.addEventListener('canplay', () => setProgressBuffering(false));
  a.addEventListener('playing', () => setProgressBuffering(false));
  a.addEventListener('loadedmetadata', () => { syncPlayView(false); updateProgressUI(a); syncPlayLyrics(); syncCoverFlowLyric(); pushSmtc(true); savePlaybackSession(true); });
  a.addEventListener('durationchange', () => { updateProgressUI(a); pushSmtc(true); });
  a.addEventListener('seeking', () => { updateProgressUI(a); syncPlayLyrics(); syncCoverFlowLyric(); });
  a.addEventListener('error', () => {
    if (a.src && a.error) { setProgressBuffering(false); failAudio(a, tr('音频加载失败')); }
  });
  a.addEventListener('seeked', () => { updateProgressUI(a); syncPlayLyrics(); syncCoverFlowLyric(); pushSmtc(true); savePlaybackSession(true); });
  const seekByPct = (v) => {
    const loaded = audioLoadedForCurrent();
    const d = loaded ? (a.duration || 0) : 0;
    if (d) {
      a.currentTime = d * (Number(v) / 100);
      updateProgressUI(a);
      syncPlayLyrics();
      syncCoverFlowLyric();
      pushSmtc(true);
      savePlaybackSession(true);
      return;
    }
    const s = state.player.current;
    if (loaded || !s) return;
    const total = Number(s.duration) || Number(state.player.resumeDuration) || 0;
    if (total <= 0) return;
    state.player.resumeKey = songPlaybackKey(s);
    state.player.resumeDuration = total;
    state.player.resumeTime = Math.max(0, Math.min(total, total * (Number(v) / 100)));
    updateProgressUI(a);
    syncPlayLyrics();
    syncCoverFlowLyric();
    pushSmtc(true);
    savePlaybackSession(true);
  };
  $('progressBar').addEventListener('input', (e) => seekByPct(e.target.value));
  $('playProgress').addEventListener('input', (e) => seekByPct(e.target.value));
  window.addEventListener('beforeunload', () => savePlaybackSession(true));
  window.addEventListener('pagehide', () => savePlaybackSession(true));
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePlaybackSession(true); });
  $('playerQuality').addEventListener('change', (e) => { onPlayQualityChange(e.target.value); });
  $('playQualitySelect').addEventListener('change', (e) => { onPlayQualityChange(e.target.value); });
  $('mvQuality').addEventListener('change', (e) => {
    if (!mvViewer.open || !mvViewer.detail || mvViewer.downloading) return;
    const variant = (mvViewer.detail.variants || []).find(v => String(v.quality) === e.target.value);
    if (!variant) return;
    const video = $('mvVideo');
    const pos = isFinite(video.currentTime) ? video.currentTime : 0;
    const wasPlaying = !video.paused;
    playMvVariant(variant, mvViewer.token, pos, wasPlaying || pos === 0);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F11' || e.code === 'F11') {
      e.preventDefault();
      if (!e.repeat) toggleFullscreen();
      return;
    }
    if (mvViewer.open) {
      if (e.key === 'Escape') { e.preventDefault(); closeMvViewer(); }
      return;
    }
    if (e.key === 'Escape' && !$('cookieExportModal').classList.contains('hidden')) { closeCookieExport(false); return; }
    if (e.key === 'Escape' && !$('closeWarnModal').classList.contains('hidden')) { cancelCloseWarning(); return; }
    if (e.key === 'Escape' && state.coverFlow && state.coverFlow.open) { closeCoverFlow(); return; }
    if (e.key === 'Escape' && !$('playView').classList.contains('hidden')) { closePlayerView(); return; }
    if (handleLyricZoomKey(e)) return;
    handlePlayerShortcut(e);
  });
  const cfStage = $('coverFlowStage');
  if (cfStage) {
    cfStage.addEventListener('pointerdown', onCoverFlowPointerDown);
    cfStage.addEventListener('pointermove', onCoverFlowPointerMove);
    cfStage.addEventListener('pointerup', endCoverFlowDrag);
    cfStage.addEventListener('pointercancel', endCoverFlowDrag);
    cfStage.addEventListener('lostpointercapture', endCoverFlowDrag);
    cfStage.addEventListener('dragstart', (e) => e.preventDefault());
  }
  const cfFlow = $('coverFlow');
  if (cfFlow) {
    // Mouse movement reveals the top-right download button; it hides again after idle.
    cfFlow.addEventListener('pointermove', onCoverFlowMouseActivity, { passive: true });
    cfFlow.addEventListener('pointerdown', onCoverFlowMouseActivity, { passive: true });
    cfFlow.addEventListener('pointerleave', (e) => {
      if (e && e.pointerType && e.pointerType !== 'mouse') return;
      const cf = state.coverFlow;
      if (cf && cf.open) { clearCoverFlowMouseTimer(); cfFlow.classList.remove('cf-mouse-active'); }
    });
  }

  try {
    await listen('close-blocked', (ev) => {
      openCloseWarning(ev && ev.payload ? ev.payload.active : 0);
    });
  } catch (_) {}

  try {
    await listen('mv-progress', (ev) => {
      const p = ev.payload || {};
      if (!mvViewer.downloading || !mvViewer.taskKey || p.task_key !== mvViewer.taskKey) return;
      if (p.stage === 'muxing') {
        $('mvProgressFill').style.width = '100%';
        $('mvProgressText').textContent = tr('正在封装并校验时间轴…');
        return;
      }
      if (typeof p.percent === 'number') $('mvProgressFill').style.width = `${Math.max(0, Math.min(100, p.percent))}%`;
      let text = '';
      if (p.stage === 'downloading') text = `${tr('下载中')} ${Number(p.percent) || 0}%${p.total ? ' · ' + fmtBytes(Number(p.total)) : ''}`;
      else if (p.stage === 'retry') text = p.message || tr('网络波动，正在自动重试…');
      else if (p.stage === 'resuming') text = p.message || tr('正在续传…');
      else if (p.stage === 'paused') text = tr('已暂停');
      else text = p.message || `${tr('下载中')} ${Number(p.percent) || 0}%`;
      $('mvProgressText').textContent = text;
    });
  } catch (_) {}

  try {
    await listen('media-command', (ev) => {
      if (mvViewer.open) return;
      const p = ev.payload || {};
      const a = audioEl();
      if (p.action === 'toggle') {
        togglePlay();
      } else if (p.action === 'play') {
        if (a.src) a.play().catch(() => {});
        else if (state.player.queue.length) playCurrent(false);
      } else if (p.action === 'pause') {
        if (a.src) a.pause();
      } else if (p.action === 'next') {
        nextSong();
      } else if (p.action === 'previous') {
        prevSong();
      } else if (p.action === 'seek') {
        const d = a.duration;
        if (isFinite(d) && d > 0) {
          a.currentTime = Math.max(0, Math.min(d, Number(p.position) || 0));
          updateProgressUI(a);
          syncPlayLyrics();
          syncCoverFlowLyric();
          pushSmtc(true);
        }
      }
    });
  } catch (_) {}

  try {
    await listen('download-progress', (ev) => {
      const p = ev.payload || {};
      let t = null;
      if (p.task_key) t = state.tasks.find(x => x.key === p.task_key);
      if (!t) t = state.tasks.find(x => x.status === 'running' && ((p.mid && x.mid === p.mid) || (!p.mid && !x.mid && Number(x.songId) === Number(p.song_id))));
      if (!t || t.status !== 'running') return;
      if (typeof p.received === 'number') t.received = p.received;
      if (typeof p.total === 'number' && p.total > 0) t.total = p.total;
      if (typeof p.percent === 'number') t.percent = p.percent;
      if (p.stage === 'error') {
        if (p.error) t.retryMsg = String(p.error);
      } else if (p.stage === 'paused') {
        t.paused = true; t.stage = 'paused'; t.speed = 0; t.eta = 0; t.retryMsg = '';
        if (t.cancelRequested) t.retryMsg = tr('正在取消…');
      } else if (p.stage === 'resumed') {
        t.paused = false; t.stage = 'downloading'; t.retryMsg = '';
      } else if (p.stage === 'downloading') {
        t.stage = 'downloading';
        if (!t.paused && !t.cancelRequested) {
          t.retryMsg = '';
          if (typeof p.speed === 'number') t.speed = p.speed;
          t.eta = (p.eta !== null && p.eta !== undefined) ? Number(p.eta) : 0;
        }
      } else if (p.stage === 'retry') {
        t.stage = 'retry'; t.speed = 0; t.eta = 0;
        if (!t.paused && !t.cancelRequested) t.retryMsg = p.message || tr('网络波动，正在自动重试…');
        if (!t.cancelRequested) t.paused = false;
      } else if (p.stage === 'resuming') {
        t.stage = 'resuming';
        if (!t.paused && !t.cancelRequested) t.retryMsg = p.message || tr('连接中断，正在续传…');
      }
      scheduleRenderTasks();
    });
  } catch (_) {}
  try {
    await listen('repair-progress', (ev) => {
      const p = ev.payload || {};
      if (!p.task_key) return;
      const entry = (state.convert.files || []).find(f => f.taskKey === p.task_key && f.status === 'working');
      if (!entry) return;
      if (typeof p.received === 'number') entry.received = p.received;
      if (typeof p.total === 'number' && p.total > 0) entry.total = p.total;
      if (typeof p.percent === 'number') entry.percent = p.percent;
      if (p.stage === 'error') {
        if (p.error) entry.retryMsg = String(p.error);
      } else if (p.stage === 'paused') {
        entry.paused = true; entry.stage = 'paused'; entry.speed = 0; entry.eta = 0; entry.retryMsg = '';
        if (entry.cancelRequested) entry.retryMsg = tr('正在取消…');
      } else if (p.stage === 'resumed') {
        entry.paused = false; entry.stage = 'downloading'; entry.retryMsg = '';
      } else if (p.stage === 'downloading') {
        entry.stage = 'downloading';
        if (!entry.paused && !entry.cancelRequested) {
          entry.retryMsg = '';
          if (typeof p.speed === 'number') entry.speed = p.speed;
          entry.eta = (p.eta !== null && p.eta !== undefined) ? Number(p.eta) : 0;
        }
      } else if (p.stage === 'retry') {
        entry.stage = 'retry'; entry.speed = 0; entry.eta = 0;
        if (!entry.paused && !entry.cancelRequested) entry.retryMsg = p.message || tr('网络波动，正在自动重试…');
        if (!entry.cancelRequested) entry.paused = false;
      } else if (p.stage === 'resuming') {
        entry.stage = 'resuming';
        if (!entry.paused && !entry.cancelRequested) entry.retryMsg = p.message || tr('连接中断，正在续传…');
      } else if (p.stage === 'processing') {
        entry.stage = 'processing'; entry.percent = 100; entry.speed = 0; entry.eta = 0; entry.retryMsg = '';
      }
      scheduleRenderConvertList();
    });
  } catch (_) {}
  loadDownloadHistory();
  loadConvertHistory();
  loadCachedGithubProfile();
  renderTasks();
  renderDownloadNav();
  refreshGithubProfileOnce();
  loadPlayQualityPrefs();
  if (state.settings) fillPlayerQuality(state.player.current ? songSource(state.player.current) : 'ne');
  await refreshSession();
  await qqRefresh();
  prefetchLibraries();
  await loadHomeContent(false);
  renderSettings();
  applySpectrumSetting();
  syncPlayerH();
});
