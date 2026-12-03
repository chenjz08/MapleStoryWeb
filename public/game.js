const release = '798b9729-694f-45fa-9867-b2ebd736c83d';
const build = '043606d39b4f72de';
const home = 100000000;
const url = new URL(location.href);
const requested = Number(url.searchParams.get('map'));
let current = Number.isSafeInteger(requested) && requested > 0 && requested < 1000000000
  ? requested : home;

const select = document.getElementById('map-select');
const canvas = document.getElementById('canvas');
const notice = document.getElementById('notice');
const status = document.getElementById('status');
const retry = document.getElementById('retry');
const catalog = new Map();
let failed = false;
let loadingMap = false;
let fileCount = 0;

function showCurrentMap(id) {
  current = id;
  document.title = (catalog.get(id)?.name || '地图 ' + id) + ' · MapleStory';
  select.querySelector('option[data-unlisted]')?.remove();
  if (!catalog.has(id)) {
    const option = new Option('地图 ' + id, id);
    option.dataset.unlisted = '';
    option.hidden = true;
    select.add(option);
  }
  select.value = String(id);
}

function fail(message) {
  failed = true;
  select.disabled = catalog.size === 0;
  status.textContent = message;
  notice.hidden = false;
  retry.hidden = false;
}

retry.addEventListener('click', () => {
  if (retry.dataset.returnHome) location.assign('/');
  else location.reload();
});

// Keep keyboard navigation in the map menu separate from SDL's window handlers.
for (const type of ['keydown', 'keyup', 'keypress']) {
  select.addEventListener(type, event => event.stopPropagation());
}
select.addEventListener('change', () => {
  const id = Number(select.value);
  if (!catalog.has(id) || select.disabled) return;
  url.searchParams.set('map', id);
  if (failed || !window.Module?.ccall) {
    location.assign(url);
    return;
  }
  select.disabled = true;
  status.textContent = '正在前往' + catalog.get(id).name + '…';
  notice.hidden = false;
  window.Module.mapleConfig.map = id;
  try {
    window.Module.ccall('MapleHistoryWarpToMap', null, ['number'], [id]);
  } catch {
    location.assign(url);
  }
});

// Suspend a missing field load before the native client attempts its fallback field.
const fetchResource = window.fetch.bind(window);
window.fetch = async (...args) => {
  const response = await fetchResource(...args);
  if (!response.ok && new URL(response.url).pathname.startsWith('/api/releases/' + release + '/assets/Map/Map/')) {
    retry.dataset.returnHome = 'true';
    retry.textContent = '返回射手村';
    fail('当前模式无法载入这张地图。');
    return new Promise(() => {});
  }
  return response;
};
// SDL measures the canvas during startup and in its resize handler. Give it
// the native 800 × 600 surface there, then scale the displayed frame with CSS.
window.addEventListener('resize', () => {
  if (canvas.classList.contains('fit')) {
    canvas.classList.remove('fit');
    requestAnimationFrame(() => canvas.classList.add('fit'));
  }
}, { capture: true });
canvas.addEventListener('pointerdown', () => canvas.focus());
canvas.addEventListener('contextmenu', event => event.preventDefault());
canvas.addEventListener('wheel', event => event.preventDefault(), { passive: false });

window.addEventListener('acgame-field-entered', ({ detail }) => {
  if (failed) return;
  if (Number.isSafeInteger(detail)) {
    showCurrentMap(detail);
    url.searchParams.set('map', detail);
    history.replaceState(null, '', url);
  }
  fileCount = 0;
  loadingMap = true;
  select.disabled = true;
  status.textContent = '正在载入地图…';
  notice.hidden = false;
});
window.addEventListener('acgame-fetching', () => {
  if (loadingMap && !failed) status.textContent = '正在载入地图资源 · ' + ++fileCount;
});
window.addEventListener('acgame-field-ready', () => {
  if (failed) return;
  loadingMap = false;
  canvas.classList.add('fit');
  notice.hidden = true;
  select.disabled = false;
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
  mapleConfig: { map: current, release, region: 'gms', version: '73', released_on: '2009-06-23' },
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

async function start() {
  const response = await fetchResource('/maps.json');
  if (!response.ok) throw new Error('地图目录加载失败');
  const groups = new Map();
  for (const map of await response.json()) {
    catalog.set(map.id, map);
    if (!groups.has(map.group)) {
      const group = document.createElement('optgroup');
      group.label = map.group;
      select.append(group);
      groups.set(map.group, group);
    }
    const option = new Option(map.name, map.id);
    option.title = map.english + ' · ' + map.id;
    groups.get(map.group).append(option);
  }
  showCurrentMap(current);
  const script = document.createElement('script');
  script.src = asset(client + '.js');
  script.onerror = () => fail('无法取得游戏客户端，请检查本地服务后重试。');
  document.head.append(script);
}

start().catch(() => fail('无法读取地图目录，请检查本地服务后重试。'));
