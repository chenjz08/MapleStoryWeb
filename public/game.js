import { computed, createApp, onBeforeUnmount, onMounted, ref, shallowRef } from './vue.js';
import { initArchive } from "./archive.js";
import { createCombatPreload } from "./combat-preload.js";
import { useDisplay } from "./display.js";
import { installMinimapMarkers } from "./minimap-markers.js";
import { usePets } from "./pets.js";
import { useScreenAttack } from "./screen-attack.js";
import { useShop } from "./shop.js";
const build = '043606d39b4f72de';
const home = 101000000;
const defaultRelease = 'a1ae33b2-14f6-409f-be93-896ebb368774';
function readBookmark() {
    const { searchParams } = new URL(location.href);
    const map = searchParams.get('map');
    const release = searchParams.get('release');
    return {
        id: map !== null && /^\d{1,9}$/.test(map) ? Number(map) : home,
        release
    };
}
function mapGroups(catalog) {
    const groups = new Map();
    const names = new Map();
    for (const { name } of catalog)
        names.set(name, (names.get(name) || 0) + 1);
    for (const map of catalog) {
        const label = (names.get(map.name) ?? 0) > 1 ? map.name + ' · ' + map.id : map.name;
        const group = groups.get(map.group);
        if (group)
            group.push({ ...map, label });
        else
            groups.set(map.group, [{ ...map, label }]);
    }
    return groups;
}
createApp({
    setup() {
        const canvas = ref(null);
        const petLayer = ref(null);
        const shopDialog = ref(null);
        const avatar = ref(null);
        const status = ref('正在载入客户端…');
        const phase = ref('loading');
        const resolving = ref(false);
        const mapError = ref('');
        const selectedMap = ref(null);
        const groups = shallowRef(new Map());
        const unlisted = ref(null);
        const revision = shallowRef(null);
        const hash = ref(location.hash);
        const ready = computed(() => phase.value === 'ready');
        const canTravel = computed(() => groups.value.size > 0 && !resolving.value && phase.value !== 'loading');
        const display = useDisplay(canvas, shopDialog);
        const combatPreload = createCombatPreload();
        const activePets = usePets(petLayer, ready, shopDialog);
        const screenAttack = useScreenAttack(canvas, ready, shopDialog);
        const shop = useShop({
            dialog: shopDialog, avatar, ready: computed(() => ready.value && !resolving.value), hash, revision,
            setHash(value) {
                const url = new URL(location.href);
                url.hash = value;
                history.replaceState(history.state, '', url);
                hash.value = url.hash;
            },
            focusGame: () => canvas.value?.focus({ preventScroll: true })
        });
        let archive;
        let catalogById;
        let current;
        let runtime;
        let script;
        let fetchResource;
        let previousModule;
        let runtimeReady = false;
        let fieldLoading = false;
        let nativeReady = false;
        let pendingAssets = 0;
        let fetchCount = 0;
        let settleTimer;
        let navigation = 0;
        let alive = true;
        const returnHome = ref(true);
        const events = new AbortController();
        const listenerOptions = { signal: events.signal };
        function closePets(event) {
            if (event.currentTarget instanceof HTMLDetailsElement)
                event.currentTarget.open = false;
            canvas.value?.focus({ preventScroll: true });
        }
        function leavePets(event) {
            const details = event.currentTarget;
            const next = event.relatedTarget;
            if (details instanceof HTMLDetailsElement && (!(next instanceof Node) || !details.contains(next)))
                details.open = false;
        }
        function showLoading(message) {
            phase.value = 'loading';
            mapError.value = '';
            status.value = message;
        }
        function fail(message, goHome = false) {
            if (!alive)
                return;
            clearTimeout(settleTimer);
            ++navigation;
            resolving.value = false;
            phase.value = 'failed';
            mapError.value = '';
            returnHome.value = goHome;
            status.value = message;
            console.error(message);
        }
        function retry() {
            if (returnHome.value)
                location.assign('/');
            else
                location.reload();
        }
        const retryLabel = computed(() => phase.value === 'failed' && returnHome.value ? '返回魔法密林' : '重新进入');
        function playURL(id, release) {
            const url = new URL(location.href);
            url.searchParams.set('map', String(id));
            url.searchParams.set('release', release);
            return url;
        }
        async function travel(id, preferred, strict = false) {
            if (!Number.isSafeInteger(id) || id < 0 || id > 999999999)
                throw new Error('地图编号无效。');
            const token = ++navigation;
            resolving.value = true;
            try {
                let next;
                try {
                    next = await archive.resolve(id, preferred, strict, revision.value?.region_slug);
                }
                catch (error) {
                    if (alive && token === navigation)
                        throw error;
                    return;
                }
                if (!alive || token !== navigation)
                    return;
                if (phase.value === 'failed') {
                    location.assign(playURL(id, next.release_id));
                    return;
                }
                const changedRelease = revision.value?.release_id !== next.release_id;
                if (script && !changedRelease && current === id) {
                    mapError.value = '';
                    canvas.value?.focus({ preventScroll: true });
                    return;
                }
                clearTimeout(settleTimer);
                fieldLoading = nativeReady = false;
                revision.value = next;
                combatPreload.setRelease(next.release_id);
                showLoading('正在载入 ' + next.region_slug.toUpperCase() + ' v' + next.version_label + '…');
                runtime.mapleConfig = {
                    // The loader rejects JS 0. 2**32 becomes map 0 at the WASM i32 boundary.
                    map: id === 0 ? 2 ** 32 : id, release: next.release_id, region: next.region_slug,
                    version: next.version_label, released_on: next.released_on || null
                };
                console.log('载入地图', id, next.region_slug.toUpperCase(), 'v' + next.version_label);
                if (!script) {
                    script = document.createElement('script');
                    script.src = asset((runtime.jspi ? 'acgame_client_jspi' : 'acgame_client') + '.js');
                    script.addEventListener('error', () => fail('无法取得游戏客户端，请检查本地服务后重试。'), listenerOptions);
                    document.head.append(script);
                }
                else {
                    try {
                        if (!runtime.ccall)
                            throw new Error('地图切换接口尚未就绪。');
                        if (changedRelease)
                            runtime.ccall('MapleHistoryReloadRelease', null, [], []);
                        else
                            runtime.ccall('MapleHistoryWarpToMap', null, ['number'], [id]);
                    }
                    catch (error) {
                        console.error(error);
                        location.assign(playURL(id, next.release_id));
                    }
                }
            }
            finally {
                if (alive && token === navigation)
                    resolving.value = false;
            }
        }
        async function chooseMap(event) {
            if (!(event.target instanceof HTMLSelectElement))
                return;
            const id = Number(event.target.value);
            selectedMap.value = id;
            try {
                await travel(id, catalogById.get(id)?.release || revision.value?.release_id || defaultRelease);
            }
            catch (error) {
                selectedMap.value = current ?? null;
                mapError.value = error instanceof Error ? error.message : String(error);
            }
        }
        function syncHash() {
            hash.value = location.hash;
        }
        async function syncBookmark() {
            syncHash();
            if (!archive)
                return;
            const { id, release } = readBookmark();
            if (id === current && (!release || release === revision.value?.release_id) && !resolving.value)
                return;
            selectedMap.value = id;
            try {
                await travel(id, release || (id === home ? defaultRelease : undefined), Boolean(release));
            }
            catch (error) {
                selectedMap.value = current ?? null;
                mapError.value = error instanceof Error ? error.message : String(error);
            }
        }
        function fieldEntered({ detail: id }) {
            if (phase.value === 'failed' || !revision.value || !Number.isSafeInteger(id))
                return;
            clearTimeout(settleTimer);
            nativeReady = false;
            current = id;
            const name = archive.name(id) || '地图 ' + id;
            document.title = name + ' · MapleStory';
            selectedMap.value = id;
            unlisted.value = catalogById.has(id) ? null : { id, label: name };
            history.replaceState(history.state, '', playURL(id, revision.value.release_id));
            fieldLoading = true;
            fetchCount = 0;
            showLoading('正在载入地图…');
            combatPreload.preload(fetchResource);
        }
        // Native field entry can precede the final NPC and HUD asset requests.
        function finishWhenLoaded() {
            if (!alive || !fieldLoading || !nativeReady || pendingAssets || phase.value === 'failed')
                return;
            clearTimeout(settleTimer);
            settleTimer = setTimeout(() => {
                fieldLoading = false;
                display.canvasFit.value = true;
                phase.value = 'ready';
                canvas.value?.focus({ preventScroll: true });
                if (current === undefined || !revision.value)
                    return;
                fetchResource('/play/visited/' + current + '/' + revision.value.release_id, { method: 'POST' })
                    .catch(error => console.error('无法记录本地地图缓存', error.message));
            }, 180);
        }
        async function fetchGameResource(...args) {
            const isAsset = (args[0] instanceof Request ? args[0].url : String(args[0])).includes('/api/releases/');
            if (isAsset) {
                pendingAssets++;
                clearTimeout(settleTimer);
            }
            try {
                const response = await fetchResource.call(window, ...args);
                if (alive && isAsset && !response.ok && response.url && /\/api\/releases\/[^/]+\/assets\/Map\/Map\//.test(new URL(response.url).pathname)) {
                    fail('当前模式无法载入这张地图。', true);
                    // Suspend the native fallback before it can loop on a missing field.
                    return new Promise(() => { });
                }
                return response;
            }
            finally {
                if (isAsset) {
                    pendingAssets--;
                    finishWhenLoaded();
                }
            }
        }
        function asset(name) {
            if (name === 'acgame_client_jspi.data')
                name = 'acgame_client.data';
            return '/game/client/' + name + '?build=' + build;
        }
        onMounted(async () => {
            if (!canvas.value)
                return;
            fetchResource = window.fetch;
            previousModule = window.Module;
            runtime = window.Module = {
                canvas: canvas.value,
                jspi: new URL(location.href).searchParams.get('client') !== 'asyncify'
                    && typeof WebAssembly !== 'undefined' && 'Suspending' in WebAssembly && 'promising' in WebAssembly,
                locateFile: asset, print: console.log, printErr: console.error,
                setStatus(message) {
                    if (!alive || runtimeReady || phase.value === 'failed' || !message)
                        return;
                    const progress = /Downloading data.*?([0-9]+)\s*\/\s*([0-9]+)/i.exec(message);
                    if (progress && Number(progress[2]) > 0) {
                        status.value = '正在载入客户端数据 · ' + Math.min(100, Math.floor(100 * Number(progress[1]) / Number(progress[2]))) + '%';
                    }
                },
                onRuntimeInitialized() {
                    installMinimapMarkers(window.FS);
                    runtimeReady = true;
                    if (alive && phase.value !== 'failed')
                        status.value = '正在载入角色、界面和场景素材…';
                },
                onAbort(reason) {
                    console.error(reason);
                    fail('客户端已停止，请重新进入。', true);
                }
            };
            window.fetch = fetchGameResource;
            window.addEventListener('acgame-field-entered', fieldEntered, listenerOptions);
            window.addEventListener('acgame-fetching', ({ detail }) => {
                if (!fieldLoading || phase.value === 'failed')
                    return;
                const file = String(detail || '').split('?')[0].split('/').at(-1);
                status.value = '正在载入地图资源 · ' + ++fetchCount + (file ? ' · ' + file : '');
            }, listenerOptions);
            window.addEventListener('acgame-field-ready', () => {
                nativeReady = true;
                finishWhenLoaded();
            }, listenerOptions);
            window.addEventListener('unhandledrejection', event => {
                if (phase.value !== 'failed' && (!ready.value || event.reason instanceof WebAssembly.RuntimeError)) {
                    console.error(event.reason);
                    fail('客户端或游戏素材加载失败，请重新进入。', true);
                }
            }, listenerOptions);
            window.addEventListener('error', event => {
                if (phase.value !== 'failed' && event.error instanceof WebAssembly.RuntimeError) {
                    fail('游戏运行中断，请重新进入。', true);
                }
            }, listenerOptions);
            window.addEventListener('hashchange', syncHash, listenerOptions);
            window.addEventListener('popstate', syncBookmark, listenerOptions);
            for (const type of ['keydown', 'keyup', 'keypress']) {
                document.addEventListener(type, event => {
                    if (event.target instanceof Element && event.target.closest('input, select, button, summary'))
                        event.stopPropagation();
                }, listenerOptions);
            }
            try {
                const response = await fetchResource('/maps.json', { signal: events.signal });
                if (!response.ok)
                    throw new Error('无法读取本地地图目录。');
                const catalog = await response.json();
                if (!alive)
                    return;
                archive = initArchive(catalog);
                catalogById = new Map(catalog.map(map => [map.id, map]));
                groups.value = mapGroups(catalog);
                const { id, release } = readBookmark();
                selectedMap.value = id;
                await travel(id, release || (id === home ? defaultRelease : undefined), Boolean(release));
            }
            catch (error) {
                fail(error instanceof Error ? error.message : '无法读取地图目录。', true);
            }
        });
        onBeforeUnmount(() => {
            alive = false;
            events.abort();
            combatPreload.clear();
            clearTimeout(settleTimer);
            script?.remove();
            if (window.fetch === fetchGameResource)
                window.fetch = fetchResource;
            if (window.Module === runtime)
                window.Module = previousModule;
        });
        return {
            canvas, petLayer, activePets, closePets, leavePets, screenAttack, shopDialog, avatar, status, phase, mapError, groups, unlisted, selectedMap,
            canTravel, chooseMap, retry, retryLabel, shop, ...display
        };
    }
}).mount('#app');
