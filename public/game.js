import { initArchive } from './archive.js';
import { initDisplay } from './display.js';

const build = '043606d39b4f72de';
const home = 101000000;
const defaultRelease = 'a1ae33b2-14f6-409f-be93-896ebb368774';
const canvas = document.getElementById('canvas');
const select = document.getElementById('map-select');
const notice = document.getElementById('notice');
const status = document.getElementById('status');
const retry = document.getElementById('retry');
const display = initDisplay();

let archive;
let current;
let revision;
let failed = false;
let fieldLoading = false;
let runtimeReady = false;
let fetchCount = 0;
let pendingAssets = 0;
let nativeReady = false;
let settleTimer;
let needsBoot = true;
let navigation = 0;
let shopReady = false;
let shop;
import('./shop.js').then(({ initShop }) => {
  shop = initShop({ getContext: () => ({
    ready: shopReady && !failed,
    release: revision?.release_id,
    label: revision ? revision.region_slug.toUpperCase() + ' ' + revision.version_label : ''
  }) });
  shop.setReady(shopReady);
}).catch(error => display.printErr('无法载入时装商城', error.message));

function loading(message) {
  shopReady = false;
  shop?.setReady(false);
  status.textContent = message;
  notice.hidden = false;
  select.disabled = true;
  archive?.setBusy(true);
}

function enableControls() {
  select.disabled = !archive;
  archive?.setBusy(false);
}

function fail(message, returnHome = false) {
  failed = true;
  shopReady = false;
  shop?.setReady(false);
  notice.hidden = false;
  status.textContent = message;
  retry.hidden = false;
  retry.textContent = returnHome ? '返回魔法密林' : '重新进入';
  retry.onclick = () => returnHome ? location.assign('/legacy.html') : location.reload();
  enableControls();
  display.printErr(message);
}

function playURL(id, releaseId) {
  const url = new URL(location.href);
  url.searchParams.set('map', id);
  url.searchParams.set('release', releaseId);
  return url;
}

function selectCurrent(id) {
  current = id;
  const name = archive.name(id) || '地图 ' + id;
  document.title = name + ' · MapleStory';
  select.querySelector('option[data-unlisted]')?.remove();
  select.value = String(id);
  if (select.selectedIndex === -1) {
    const option = new Option(name, id, true, true);
    option.dataset.unlisted = '';
    select.add(option);
  }
  history.replaceState(null, '', playURL(id, revision.release_id));
  archive.show(id, revision.release_id);
}

async function travel(id, preferred, strict = false) {
  if (!Number.isSafeInteger(id) || id < 0 || id > 999999999) throw new Error('地图编号无效。');
  const request = ++navigation;
  select.disabled = true;
  archive.setBusy(true);
  let next;
  try {
    next = await archive.resolve(id, preferred, strict);
  } catch (error) {
    if (request !== navigation) return;
    enableControls();
    throw error;
  }
  if (request !== navigation) return;
  if (failed) {
    location.assign(playURL(id, next.release_id));
    return;
  }
  const changedRelease = revision?.release_id !== next.release_id;
  if (!needsBoot && !changedRelease && current === id) {
    enableControls();
    canvas.focus({ preventScroll: true });
    return;
  }
  clearTimeout(settleTimer);
  nativeReady = false;
  revision = next;
  loading('正在载入 ' + next.region_slug.toUpperCase() + ' v' + next.version_label + '…');
  window.Module.mapleConfig = {
    // The loader treats JS 0 as missing. 2**32 passes its positive-ID check
    // and becomes map 0 at the native WebAssembly i32 boundary.
    map: id === 0 ? 2 ** 32 : id, release: next.release_id, region: next.region_slug,
    version: next.version_label, released_on: next.released_on || null
  };
  display.print('载入地图', id, next.region_slug.toUpperCase(), 'v' + next.version_label);
  if (needsBoot) {
    needsBoot = false;
    const script = document.createElement('script');
    script.src = asset((jspi ? 'acgame_client_jspi' : 'acgame_client') + '.js');
    script.onerror = () => fail('无法取得游戏客户端，请检查本地服务后重试。');
    document.head.append(script);
  } else {
    try {
      if (changedRelease) window.Module.ccall('MapleHistoryReloadRelease', null, [], []);
      else window.Module.ccall('MapleHistoryWarpToMap', null, ['number'], [id]);
    } catch (error) {
      display.printErr(error.message || error);
      location.assign(playURL(id, next.release_id));
    }
  }
}

select.addEventListener('change', async () => {
  const target = Number(select.value);
  try {
    await travel(target, select.selectedOptions[0]?.dataset.release || revision?.release_id || defaultRelease);
  } catch (error) {
    if (current !== undefined) select.value = String(current);
    document.getElementById('map-feedback').textContent = error.message;
    enableControls();
  }
});

// Keep typing and menu navigation out of the native game's keyboard handlers.
for (const type of ['keydown', 'keyup', 'keypress']) {
  document.addEventListener(type, event => {
    if (event.target.closest?.('input, select, textarea, button, summary, pre, a')) event.stopPropagation();
  });
}
canvas.addEventListener('pointerdown', () => canvas.focus());
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('wheel', event => event.preventDefault(), { passive: false });

// Suspend missing field loads before the native client's fallback can loop.
const fetchResource = window.fetch.bind(window);
window.fetch = async (...args) => {
  const request = args[0];
  const isAsset = String(request?.url || request).includes('/api/releases/');
  if (isAsset) {
    pendingAssets++;
    clearTimeout(settleTimer);
  }
  try {
    const response = await fetchResource(...args);
    if (!response.ok && /\/api\/releases\/[^/]+\/assets\/Map\/Map\//.test(new URL(response.url).pathname)) {
      fail('当前模式无法载入这张地图。', true);
      return new Promise(() => {});
    }
    return response;
  } finally {
    if (isAsset) {
      pendingAssets--;
      finishWhenLoaded();
    }
  }
};

window.addEventListener('acgame-field-entered', ({ detail }) => {
  if (failed || !revision || !Number.isSafeInteger(detail)) return;
  clearTimeout(settleTimer);
  nativeReady = false;
  selectCurrent(detail);
  fieldLoading = true;
  fetchCount = 0;
  loading('正在载入地图…');
});
window.addEventListener('acgame-fetching', ({ detail }) => {
  if (!fieldLoading || failed) return;
  const file = String(detail || '').split('?')[0].split('/').at(-1);
  status.textContent = '正在载入地图资源 · ' + ++fetchCount + (file ? ' · ' + file : '');
});
window.addEventListener('acgame-field-ready', () => {
  nativeReady = true;
  finishWhenLoaded();
});

// Some versions announce the field before fetching its NPCs and HUD. Wait for
// that chain to finish before unlocking travel or registering an offline visit.
function finishWhenLoaded() {
  if (!fieldLoading || !nativeReady || pendingAssets || failed) return;
  clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    fieldLoading = false;
    display.fitCanvas();
    notice.hidden = true;
    shopReady = true;
    shop?.setReady(true);
    enableControls();
    canvas.focus({ preventScroll: true });
    display.print('地图已就绪', current);
    fetchResource('/play/visited/' + current + '/' + revision.release_id, { method: 'POST' })
      .catch(error => display.printErr('无法记录本地地图缓存', error.message));
  }, 180);
}

const jspi = new URL(location.href).searchParams.get('client') !== 'asyncify'
  && typeof WebAssembly !== 'undefined' && 'Suspending' in WebAssembly && 'promising' in WebAssembly;
function asset(name) {
  if (name === 'acgame_client_jspi.data') name = 'acgame_client.data';
  return '/game/client/' + name + '?build=' + build;
}

window.Module = {
  canvas, jspi, locateFile: asset, print: display.print, printErr: display.printErr,
  setStatus(message) {
    if (runtimeReady || failed || !message) return;
    const progress = /Downloading data.*?([0-9]+)\s*\/\s*([0-9]+)/i.exec(message);
    if (progress && Number(progress[2]) > 0) {
      status.textContent = '正在载入客户端数据 · ' + Math.min(100, Math.floor(100 * progress[1] / progress[2])) + '%';
    }
  },
  onRuntimeInitialized() {
    runtimeReady = true;
    display.ready();
    if (!failed) status.textContent = '正在载入角色、界面和场景素材…';
  },
  onAbort(reason) {
    display.printErr(reason);
    fail('客户端已停止。请检查客户端日志后重试。', true);
  }
};
window.addEventListener('unhandledrejection', event => {
  if (!failed && (!notice.hidden || event.reason instanceof WebAssembly.RuntimeError)) {
    display.printErr(event.reason);
    fail('客户端或游戏素材加载失败。请检查客户端日志后重试。', true);
  }
});
window.addEventListener('error', event => {
  if (!failed && event.error instanceof WebAssembly.RuntimeError) fail('游戏运行中断，请重新进入。', true);
});

async function start() {
  const response = await fetchResource('/maps.json');
  if (!response.ok) throw new Error('无法读取本地地图目录。');
  const catalog = await response.json();
  const groups = new Map();
  const seenNames = new Set();
  const repeatedNames = new Set();
  for (const { name } of catalog) {
    if (seenNames.has(name)) repeatedNames.add(name);
    seenNames.add(name);
  }
  for (const map of catalog) {
    if (!groups.has(map.group)) {
      const group = document.createElement('optgroup');
      group.label = map.group;
      groups.set(map.group, group);
      select.add(group);
    }
    const label = repeatedNames.has(map.name) ? map.name + ' · ' + map.id : map.name;
    const option = new Option(label, map.id);
    if (map.release) option.dataset.release = map.release;
    groups.get(map.group).append(option);
  }
  archive = initArchive({ catalog, onTravel: travel });
  archive.setBusy(true);
  const params = new URL(location.href).searchParams;
  const raw = params.get('map');
  const id = raw !== null && /^\d{1,9}$/.test(raw) ? Number(raw) : home;
  await travel(id, params.get('release') || (id === home ? defaultRelease : undefined), !!params.get('release'));
}
start().catch(error => fail(error.message || '无法读取地图目录。', true));
