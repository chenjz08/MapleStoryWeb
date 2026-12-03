const release = '798b9729-694f-45fa-9867-b2ebd736c83d';
const build = '043606d39b4f72de';
const url = new URL(location.href);
const requestedMap = Number(url.searchParams.get('map'));
const map = Number.isSafeInteger(requestedMap) && requestedMap > 0 && requestedMap < 1000000000
  ? requestedMap : 130000100;

const chamberNames = { 130000100: 'Knights Chamber', 130000110: 'Knights Chamber 2nd Floor' };
const canvas = document.getElementById('canvas');
const notice = document.getElementById('notice');
const status = document.getElementById('status');
const retry = document.getElementById('retry');
let failed = false;
let loadingMap = false;
let fileCount = 0;

function fail(message) {
  failed = true;
  status.textContent = message;
  notice.hidden = false;
  retry.hidden = false;
}

retry.addEventListener('click', () => {
  if (retry.dataset.returnHome) location.assign('/');
  else location.reload();
});

// A portal can lead beyond the bundled floors when the server is offline.
async function checkOtherMap(id) {
  const mapFile = String(id).padStart(9, '0');
  const path = '/assets/Map/Map/Map' + mapFile[0] + '/' + mapFile + '.img';
  try {
    const response = await fetch('/api/releases/' + release + path, { method: 'HEAD' });
    if (response.ok) return;
  } catch {
    // The local server may have stopped while the client was running.
  }
  if (url.searchParams.get('map') !== String(id)) return;
  retry.dataset.returnHome = 'true';
  retry.textContent = '返回骑士殿堂';
  fail('当前模式无法载入这张地图。');
}
canvas.addEventListener('pointerdown', () => canvas.focus());
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('wheel', event => event.preventDefault(), { passive: false });

window.addEventListener('acgame-field-entered', ({ detail }) => {
  if (failed) return;
  if (Number.isSafeInteger(detail)) {
    url.searchParams.set('map', detail);
    history.replaceState(null, '', url);
    document.title = (chamberNames[detail] || 'Map ' + detail) + ' · MapleStory';
    if (!chamberNames[detail]) checkOtherMap(detail);
  }
  fileCount = 0;
  loadingMap = true;
  status.textContent = '正在载入地图…';
  notice.hidden = false;
});
window.addEventListener('acgame-fetching', () => {
  if (loadingMap && !failed) status.textContent = '正在载入地图资源 · ' + ++fileCount;
});
window.addEventListener('acgame-field-ready', () => {
  if (failed) return;
  loadingMap = false;
  notice.hidden = true;
  canvas.focus({ preventScroll: true });
});

const jspi = url.searchParams.get('client') !== 'asyncify'
  && typeof WebAssembly !== 'undefined'
  && 'Suspending' in WebAssembly && 'promising' in WebAssembly;
const client = jspi ? 'acgame_client_jspi' : 'acgame_client';
function asset(name) {
  if (name === 'acgame_client_jspi.data') name = 'acgame_client.data';
  return '/game/client/' + name + '?build=' + build;
}

window.Module = {
  canvas,
  jspi,
  mapleConfig: { map, release, region: 'gms', version: '73', released_on: '2009-06-23' },
  locateFile: asset,
  onRuntimeInitialized() {
    if (!failed) status.textContent = '正在载入角色、界面和场景素材…';
  },
  onAbort(reason) {
    console.error(reason);
    fail('客户端已停止。请检查本地服务后重试。');
  }
};

window.addEventListener('unhandledrejection', event => {
  if (!notice.hidden || event.reason instanceof WebAssembly.RuntimeError) {
    fail('客户端或游戏素材加载失败。请检查本地服务后重试。');
  }
});
window.addEventListener('error', event => {
  if (event.error instanceof WebAssembly.RuntimeError) fail('游戏运行中断，请重新进入。');
});

const script = document.createElement('script');
script.src = asset(client + '.js');
script.onerror = () => fail('无法取得游戏客户端，请检查本地服务后重试。');
document.head.append(script);
