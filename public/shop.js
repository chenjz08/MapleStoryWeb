import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from './vue.js';
import { createFittingRoom } from "./shop-preview.js";
import { grantShopItem, hasShopItem, readShopAppearance, readShopBag } from "./shop-native.js";
const categories = {
    cap: '帽子', accessory: '饰品', longcoat: '套装', coat: '上衣', pants: '裤裙',
    shoes: '鞋子', glove: '手套', cape: '披风', shield: '盾牌', weapon: '武器', ring: '戒指'
};
const featured = [1002785, 1052014, 1102005, 1002968, 1022083, 1072189, 1042168, 1082040, 1702020];
const pageSize = 10;
function readOwned(owned) {
    try {
        for (const key of Object.keys(localStorage)) {
            const receipt = /^maplestory-shop:(?:owned|[0-9a-f-]{36}):(\d{7})$/.exec(key);
            if (receipt && localStorage.getItem(key) === '1')
                owned.add(Number(receipt[1]));
        }
    }
    catch { /* Keep in-session receipts when browser storage is unavailable. */ }
    return owned;
}
const normalize = (value) => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const nameOf = (item) => item.nameZh || item.name;
const slotOf = (item) => item.category === 'accessory' ? Math.floor(item.id / 10000) : item.category;
export function useShop({ dialog, avatar, ready, hash, revision, setHash, focusGame }) {
    const owned = shallowRef(new Set());
    const items = shallowRef([]);
    const bag = shallowRef([]);
    const outfit = shallowRef(new Map());
    const selected = shallowRef(null);
    const search = ref('');
    const category = ref('');
    const ownedOnly = ref(false);
    const page = ref(0);
    const lockerPage = ref(0);
    const bagPage = ref(0);
    const buying = ref(false);
    const loading = ref(false);
    const loadError = ref('');
    const feedback = ref('');
    const drawing = ref('');
    const receipts = new Set();
    let release;
    let appearance;
    let preview;
    let request;
    let fitted = new Map();
    let session = 0;
    let fittingRequest = 0;
    const catalog = computed(() => new Map(items.value.map(item => [item.id, item])));
    const categoriesInStock = computed(() => Object.entries(categories)
        .filter(([key]) => items.value.some(item => item.category === key)));
    const matches = computed(() => {
        const query = normalize(search.value);
        return items.value.filter(item => (!ownedOnly.value || owned.value.has(item.id))
            && (!category.value || item.category === category.value)
            && (!query || [item.id, item.name, item.nameZh].some(value => normalize(value).includes(query))));
    });
    const pages = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize)));
    const cards = computed(() => matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize));
    const best = computed(() => items.value.slice(0, 5));
    const locker = computed(() => [...owned.value].reverse().map(id => catalog.value.get(id)).filter(item => item !== undefined));
    const lockerPages = computed(() => Math.max(1, Math.ceil(locker.value.length / 12)));
    const lockerItems = computed(() => locker.value.slice(lockerPage.value * 12, (lockerPage.value + 1) * 12));
    const bagPages = computed(() => Math.ceil(bag.value.reduce((max, entry) => Math.max(max, entry.slot), 1) / 12));
    const bagItems = computed(() => bag.value.flatMap(({ id, slot }) => {
        const index = slot - 1 - bagPage.value * 12;
        if (index < 0 || index >= 12)
            return [];
        const item = catalog.value.get(id);
        const title = '装备背包第 ' + slot + ' 格 · ' + (item ? nameOf(item) + ' · ' : '') + id;
        const style = { gridColumn: index % 4 + 1, gridRow: Math.floor(index / 4) + 1 };
        return [{ id, slot, item, title, style, icon: item ? item.icon : equipmentIcon(release, id) }];
    }));
    const inBag = computed(() => {
        // Refresh when the native bag snapshot or the purchase receipt changes.
        const item = selected.value;
        if (!item || !owned.value.has(item.id))
            return false;
        return bag.value.some(entry => entry.id === item.id) || hasShopItem(item.id);
    });
    const buyText = computed(() => buying.value ? '正在放入背包…' : inBag.value ? '已领取'
        : selected.value && owned.value.has(selected.value.id) ? '免费领回背包' : '购买 · 0 点券');
    const detail = computed(() => {
        const item = selected.value;
        return item ? [categories[item.category], item.id, item.nameZh && item.name].filter(Boolean).join(' · ') : '';
    });
    const emptyText = computed(() => loading.value ? '正在读取商品目录…'
        : loadError.value || (!items.value.length ? '当前版本没有可用的时装。'
            : ownedOnly.value && !owned.value.size ? '还没有购买时装。' : '没有符合条件的时装。'));
    async function drawPreview() {
        if (!preview || !release)
            return;
        const serial = ++fittingRequest;
        const openSession = session;
        const target = new Map(outfit.value);
        drawing.value = '正在试穿…';
        try {
            await preview.render(release, [...target.values()], appearance);
            if (serial !== fittingRequest || openSession !== session)
                return;
            fitted = target;
            drawing.value = '';
        }
        catch (error) {
            if (serial !== fittingRequest || openSession !== session)
                return;
            outfit.value = new Map(fitted);
            drawing.value = '预览素材暂不可用';
            feedback.value = error instanceof Error ? error.message : '无法加载试穿素材。';
        }
    }
    function clearOutfit() {
        outfit.value = new Map();
        selected.value = null;
        feedback.value = '';
        drawPreview();
    }
    function removeItem(item) {
        const next = new Map(outfit.value);
        next.delete(slotOf(item));
        outfit.value = next;
        if (selected.value?.id === item.id)
            selected.value = null;
        drawPreview();
    }
    function selectItem(item) {
        if (buying.value)
            return;
        selected.value = item;
        feedback.value = '';
        if (item.category === 'ring') {
            feedback.value = '此类戒指的名称或特效不会显示在站姿预览中。';
            return;
        }
        const next = new Map(outfit.value);
        if (item.category === 'longcoat') {
            next.delete('coat');
            next.delete('pants');
        }
        if (item.category === 'coat' || item.category === 'pants')
            next.delete('longcoat');
        next.set(slotOf(item), item);
        outfit.value = next;
        drawPreview();
    }
    function setTab(showOwned) {
        ownedOnly.value = showOwned;
        page.value = 0;
    }
    function revealItem(item) {
        let index = matches.value.indexOf(item);
        if (index < 0) {
            search.value = category.value = '';
            if (ownedOnly.value && !owned.value.has(item.id))
                setTab(false);
            index = matches.value.indexOf(item);
        }
        page.value = Math.floor(Math.max(0, index) / pageSize);
        selectItem(item);
    }
    async function purchase() {
        const item = selected.value;
        if (!item || buying.value || inBag.value)
            return;
        if (!ready.value || !release || revision.value?.release_id !== release) {
            feedback.value = '当前地图已切换，请重新进入商城。';
            return;
        }
        buying.value = true;
        feedback.value = '';
        try {
            const asset = item.asset.replace(/^\/api\/releases\/[^/]+\//, '/api/releases/' + release + '/');
            const { alreadyOwned } = await grantShopItem(item.id, asset);
            const next = new Set(owned.value).add(item.id);
            owned.value = next;
            receipts.add(item.id);
            lockerPage.value = 0;
            bag.value = readShopBag();
            const position = bag.value.find(entry => entry.id === item.id);
            if (position)
                bagPage.value = Math.floor((position.slot - 1) / 12);
            try {
                localStorage.setItem('maplestory-shop:owned:' + item.id, '1');
            }
            catch { /* The session keeps its receipt. */ }
            feedback.value = alreadyOwned ? '角色已拥有「' + nameOf(item) + '」。'
                : '已将「' + nameOf(item) + '」放入装备背包。按 I 可穿戴。';
        }
        catch (error) {
            feedback.value = error instanceof Error ? error.message : '未能放入背包，请重试。';
        }
        finally {
            buying.value = false;
            if (!ready.value || revision.value?.release_id !== release || hash.value !== '#cash-shop')
                close({ keepHash: true });
        }
    }
    function cancelPending() {
        ++session;
        ++fittingRequest;
        request?.abort();
        preview?.clear();
    }
    function close({ keepHash = false } = {}) {
        if (buying.value || !dialog.value?.open)
            return;
        dialog.value.close();
        cancelPending();
        if (!keepHash && hash.value === '#cash-shop')
            setHash('');
        focusGame();
    }
    async function loadCatalog() {
        const openSession = session;
        request?.abort();
        const controller = new AbortController();
        request = controller;
        loading.value = true;
        loadError.value = '';
        try {
            const response = await fetch('/shop/catalog.json', { signal: controller.signal });
            if (!response.ok)
                throw new Error('当前版本的时装目录暂不可用。');
            const data = await response.json();
            if (openSession !== session || request !== controller)
                return;
            const priority = (id) => {
                const index = featured.indexOf(id);
                return index < 0 ? featured.length : index;
            };
            items.value = data.items.sort((a, b) => priority(a.id) - priority(b.id) || a.id - b.id);
            category.value = '';
        }
        catch (error) {
            const failure = error instanceof Error ? error : null;
            if (openSession === session && request === controller && failure?.name !== 'AbortError') {
                loadError.value = failure?.message || '商品目录加载失败。';
            }
        }
        finally {
            if (openSession === session && request === controller)
                loading.value = false;
        }
    }
    function open() {
        const current = revision.value;
        const box = dialog.value;
        if (!ready.value || !current || !box || box.open)
            return;
        ++session;
        release = current.release_id;
        appearance = readShopAppearance();
        owned.value = readOwned(new Set(receipts));
        bag.value = readShopBag();
        items.value = [];
        lockerPage.value = bagPage.value = 0;
        selected.value = null;
        outfit.value = new Map();
        fitted = new Map();
        search.value = category.value = feedback.value = '';
        setTab(false);
        box.showModal();
        if (hash.value !== '#cash-shop')
            setHash('#cash-shop');
        drawPreview();
        loadCatalog();
    }
    function canvasClick(event) {
        const canvas = event.currentTarget;
        if (!(canvas instanceof HTMLCanvasElement))
            return;
        const box = canvas.getBoundingClientRect();
        const right = (box.right - event.clientX) * canvas.width / box.width;
        const bottom = (box.bottom - event.clientY) * canvas.height / box.height;
        if (right >= 156 && right <= 229 && bottom >= 2 && bottom <= 35)
            open();
    }
    onMounted(() => { if (avatar.value)
        preview = createFittingRoom(avatar.value); });
    onBeforeUnmount(cancelPending);
    watch([ready, hash], () => {
        if (ready.value && hash.value === '#cash-shop')
            open();
        else
            close({ keepHash: true });
    }, { flush: 'post' });
    return reactive({
        owned, outfit, selected, search, category, ownedOnly, page, lockerPage, bagPage,
        buying, loading, loadError, feedback, drawing, categoriesInStock,
        matches, pages, cards, best, lockerPages, lockerItems, bagPages, bagItems,
        inBag, buyText, detail, emptyText, nameOf, clearOutfit, removeItem, selectItem,
        setTab, revealItem, purchase, loadCatalog, close, canvasClick
    });
}
function equipmentIcon(release, id) {
    if (!release)
        return null;
    const type = Math.floor(id / 10000);
    const folders = { 100: 'Cap', 101: 'Accessory', 102: 'Accessory', 103: 'Accessory', 104: 'Coat',
        105: 'Longcoat', 106: 'Pants', 107: 'Shoes', 108: 'Glove', 109: 'Shield', 110: 'Cape', 111: 'Ring' };
    const folder = folders[type] || ((type >= 121 && type <= 159) || type === 170 ? 'Weapon' : '');
    if (!folder)
        return null;
    const path = 'Character/' + folder + '/' + String(id).padStart(8, '0') + '.img';
    const token = btoa(JSON.stringify({ asset_path: path, canvas_path: ['info', 'icon'] }))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return '/api/releases/' + release + '/scene-sprites/' + token;
}
