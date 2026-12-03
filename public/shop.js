import { createFittingRoom } from './shop-preview.js';
import { grantShopItem, hasShopItem, readShopAppearance } from './shop-native.js';

const categories = {
  cap: '帽子', accessory: '饰品', longcoat: '套装', coat: '上衣', pants: '裤裙',
  shoes: '鞋子', glove: '手套', cape: '披风', shield: '盾牌', weapon: '武器', ring: '戒指'
};
const featured = [1002785, 1052014, 1102005, 1002968, 1022083, 1072189, 1042168, 1082040, 1702020];
const pageSize = 9;

function readOwned(release, owned) {
  const prefix = 'maplestory-shop:' + release + ':';
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) owned.add(Number(key.slice(prefix.length)));
    }
  } catch { /* Keep in-session receipts when browser storage is unavailable. */ }
  return owned;
}

const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();
const nameOf = item => item.nameZh || item.name;
const slotOf = item => item.category === 'accessory' ? Math.floor(item.id / 10000) : item.category;

export function initShop({ getContext }) {
  const dialog = document.getElementById('cash-shop');
  const trigger = document.getElementById('shop-open');
  const canvas = document.getElementById('canvas');
  const find = id => dialog.querySelector('#' + id);
  const grid = find('shop-grid');
  const search = find('shop-search');
  const category = find('shop-category');
  const buy = find('shop-buy');
  const feedback = find('shop-feedback');
  const preview = createFittingRoom(find('shop-avatar'));
  const loadouts = find('shop-outfit');
  const offered = find('shop-offered');
  const collection = find('shop-collection');
  const receipts = new Map();
  let release, owned, items = [], looks = new Map(), fitted = new Map();
  let selected = null, page = 0, ownedOnly = false, buying = false;
  let openSession = 0, fittingRequest = 0, request;
  let appearance;

  function announce(text) { feedback.textContent = text; }
  function itemIcon(item) {
    const image = document.createElement('img');
    image.src = item.icon;
    image.alt = '';
    image.onerror = () => { image.hidden = true; };
    image.className = 'shop-item-icon';
    return image;
  }

  function listOutfit() {
    loadouts.replaceChildren();
    for (const item of looks.values()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.title = '取消试穿 ' + nameOf(item);
      button.setAttribute('aria-label', button.title);
      button.textContent = nameOf(item) + ' ×';
      button.disabled = buying;
      button.onclick = () => {
        looks.delete(slotOf(item));
        if (selected?.id === item.id) selected = null;
        drawPreview();
        renderPage();
      };
      loadouts.append(button);
    }
    find('shop-reset').disabled = buying || looks.size === 0;
    find('shop-outfit-empty').hidden = looks.size > 0;
  }

  async function drawPreview() {
    const serial = ++fittingRequest;
    const session = openSession;
    const target = new Map(looks);
    const label = find('shop-drawing');
    label.textContent = '正在试穿…';
    label.hidden = false;
    listOutfit();
    try {
      await preview.render(release, [...target.values()], appearance);
      if (serial !== fittingRequest || session !== openSession) return;
      fitted = target;
      label.hidden = true;
    } catch (error) {
      if (serial !== fittingRequest || session !== openSession) return;
      looks = new Map(fitted);
      label.textContent = '预览素材暂不可用';
      announce(error.message || '无法加载试穿素材。');
      listOutfit();
      renderPage();
    }
  }

  function selectItem(item) {
    if (buying) return;
    selected = item;
    announce('');
    if (item.category === 'ring') {
      announce('此类戒指的名称或特效不会显示在站姿预览中。');
    } else {
      if (item.category === 'longcoat') { looks.delete('coat'); looks.delete('pants'); }
      if (item.category === 'coat' || item.category === 'pants') looks.delete('longcoat');
      looks.set(slotOf(item), item);
      drawPreview();
    }
    renderPage();
  }

  function renderPage() {
    const query = normalize(search.value);
    const matches = items.filter(item => (!ownedOnly || owned.has(item.id))
      && (!category.value || item.category === category.value)
      && (!query || [item.id, item.name, item.nameZh].some(v => normalize(v).includes(query))));
    const pages = Math.max(1, Math.ceil(matches.length / pageSize));
    page = Math.min(Math.max(page, 0), pages - 1);
    grid.replaceChildren();
    for (const item of matches.slice(page * pageSize, (page + 1) * pageSize)) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'shop-card';
      card.dataset.itemId = item.id;
      card.disabled = buying;
      card.setAttribute('aria-pressed', String(item.id === selected?.id));
      card.title = item.name + ' · ' + item.id;
      const art = document.createElement('span');
      art.className = 'shop-art';
      art.append(itemIcon(item));
      const info = document.createElement('span');
      info.className = 'shop-card-info';
      const title = document.createElement('strong');
      title.textContent = nameOf(item);
      const price = document.createElement('span');
      price.className = 'shop-price';
      price.textContent = owned.has(item.id) ? '已购' : '0 点券';
      info.append(title, price);
      card.append(art, info);
      card.onclick = event => {
        selectItem(item);
        if (event.detail === 0) grid.querySelector('[data-item-id="' + item.id + '"]')?.focus();
      };
      grid.append(card);
    }
    find('shop-empty').hidden = !!matches.length;
    find('shop-empty').textContent = ownedOnly && !owned.size ? '还没有购买时装。' : '没有符合条件的时装。';
    find('shop-total').textContent = matches.length + ' 款';
    find('shop-page').textContent = (page + 1) + ' / ' + pages;
    find('shop-prev').disabled = buying || page === 0;
    find('shop-next').disabled = buying || page + 1 >= pages;
    const inBag = selected && owned.has(selected.id) && hasShopItem(selected.id);
    const detail = find('shop-detail');
    detail.replaceChildren();
    if (selected) {
      const title = document.createElement('strong');
      title.textContent = nameOf(selected);
      const meta = document.createElement('small');
      meta.textContent = [categories[selected.category], selected.id, selected.nameZh && selected.name].filter(Boolean).join(' · ');
      detail.append(title, meta);
    } else detail.textContent = '选择一件时装试穿';
    buy.disabled = buying || !selected || inBag;
    buy.textContent = buying ? '正在放入背包…' : inBag ? '已领取'
      : selected && owned.has(selected.id) ? '免费领回背包' : '购买 · 0 点券';
  }

  function setTab(showOwned) {
    ownedOnly = showOwned;
    offered.setAttribute('aria-pressed', String(!showOwned));
    collection.setAttribute('aria-pressed', String(showOwned));
    page = 0; renderPage();
  }

  buy.onclick = async () => {
    if (!selected || buying || buy.disabled) return;
    const item = selected;
    const context = getContext();
    if (!context.ready || context.release !== release) { announce('当前地图已切换，请重新进入商城。'); return; }
    buying = true;
    find('shop-close').disabled = true;
    listOutfit();
    renderPage();
    announce('');
    try {
      const { alreadyOwned } = await grantShopItem(item.id, item.asset);
      owned.add(item.id);
      // Store each receipt independently so purchases in other tabs are preserved.
      try { localStorage.setItem('maplestory-shop:' + release + ':' + item.id, '1'); } catch { /* The current session keeps its receipt. */ }
      announce(alreadyOwned ? '角色已拥有「' + nameOf(item) + '」。' : '已将「' + nameOf(item) + '」放入装备背包。按 I 可穿戴。');
    } catch (error) {
      announce(error.message || '未能放入背包，请重试。');
    } finally {
      buying = false;
      find('shop-close').disabled = false;
      if (!getContext().ready || getContext().release !== release) closeShop();
      else { listOutfit(); renderPage(); }
    }
  };

  function closeShop() {
    if (buying || !dialog.open) return;
    dialog.close();
    openSession++;
    fittingRequest++;
    request?.abort();
    preview.clear();
    if (location.hash === '#cash-shop') {
      const url = new URL(location.href);
      url.hash = '';
      history.replaceState(null, '', url);
    }
    canvas.focus({ preventScroll: true });
  }
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    closeShop();
  });
  for (const type of ['keydown', 'keyup', 'keypress']) dialog.addEventListener(type, e => e.stopPropagation());
  find('shop-close').onclick = closeShop;
  find('shop-reset').onclick = () => { looks.clear(); selected = null; announce(''); drawPreview(); renderPage(); };
  search.oninput = category.onchange = () => { page = 0; renderPage(); };
  offered.onclick = () => setTab(false);
  collection.onclick = () => setTab(true);
  find('shop-prev').onclick = () => { page--; renderPage(); };
  find('shop-next').onclick = () => { page++; renderPage(); };
  find('shop-retry').onclick = loadCatalog;

  async function loadCatalog() {
    const session = openSession;
    request?.abort();
    request = new AbortController();
    find('shop-retry').hidden = true;
    find('shop-empty').textContent = '正在读取商品目录…';
    find('shop-empty').hidden = false;
    try {
      const response = await fetch('/shop/' + release + '/catalog.json', { signal: request.signal });
      if (!response.ok) throw new Error('当前版本的时装目录暂不可用。');
      const data = await response.json();
      if (session !== openSession) return;
      const priority = id => { const i = featured.indexOf(id); return i < 0 ? featured.length : i; };
      items = data.items.sort((a,b) => priority(a.id) - priority(b.id) || a.id-b.id);
      category.replaceChildren(new Option('所有部位', ''));
      for (const [key, label] of Object.entries(categories)) {
        if (items.some(item => item.category === key)) category.add(new Option(label, key));
      }
      renderPage();
      if (!items.length) find('shop-empty').textContent = '当前版本没有可用的时装。';
    } catch (error) {
      if (session !== openSession || error.name === 'AbortError') return;
      find('shop-empty').textContent = error.message || '商品目录加载失败。';
      find('shop-retry').hidden = false;
    }
  }

  function openShop() {
    const context = getContext();
    if (!context.ready || dialog.open) return;
    openSession++;
    appearance = readShopAppearance();
    release = context.release;
    owned = readOwned(release, receipts.get(release) || new Set());
    receipts.set(release, owned);
    items = []; selected = null; looks = new Map(); fitted = new Map();
    search.value = ''; category.value = '';
    find('shop-version').textContent = context.label;
    announce('');
    setTab(false);
    dialog.showModal();
    if (location.hash !== '#cash-shop') {
      const url = new URL(location.href);
      url.hash = 'cash-shop';
      history.replaceState(null, '', url);
    }
    drawPreview();
    loadCatalog();
  }
  trigger.onclick = openShop;
  window.addEventListener('hashchange', () => {
    if (location.hash === '#cash-shop') openShop();
    else closeShop();
  });
  canvas.addEventListener('click', event => {
    const box = canvas.getBoundingClientRect();
    const right = (box.right - event.clientX) * canvas.width / box.width;
    const bottom = (box.bottom - event.clientY) * canvas.height / box.height;
    if (right >= 156 && right <= 229 && bottom >= 2 && bottom <= 35) openShop();
  });
  return {
    setReady(ready) {
      trigger.disabled = !ready;
      if (!ready && dialog.open && !buying) closeShop();
      if (ready && location.hash === '#cash-shop') openShop();
    }
  };
}
