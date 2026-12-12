// Native ABI of archived client 043606d39b4f72de (shared by JSPI and Asyncify).
// The character model is updated by the client inventory handler. Read it for
// ownership and fitting; the simulator alone writes inventory and equipment.
const character = 386720;
const simulator = 385740;
const simulatorPlayer = 385712;
const equipBag = character + 184;
const equipment = character + 256;
const cosmetic = character + 384;
const equipCount = 32;

function word(address) {
  return window.HEAPU32[address >>> 2];
}

function range(start, end) {
  const ids = [];
  for (let address = start; address < end; address += 4) {
    const item = word(address);
    ids.push(item ? word(item + 4) : 0);
  }
  return ids;
}

export function readShopAppearance() {
  return {
    gender: window.HEAPU8[character + 20],
    skin: window.HEAPU8[character + 21],
    face: word(character + 24), hair: word(character + 28),
    equipment: range(equipment, equipment + 4 * equipCount).filter(Boolean),
    cosmetic: range(cosmetic, cosmetic + 4 * equipCount).filter(Boolean),
  };
}

export function readShopBag() {
  const slots = range(word(equipBag), word(equipBag + 4));
  const items = [];
  for (let slot = 1; slot < slots.length; slot++) {
    if (slots[slot]) items.push({ id: slots[slot], slot });
  }
  return items;
}

// Positive slots are in the EQUIP bag; negative slots are worn by the player.
function inventorySlot(id) {
  const slot = range(word(equipBag), word(equipBag + 4)).indexOf(id, 1);
  if (slot > 0) return slot;
  for (const [base, offset] of [[equipment, 0], [cosmetic, 100]]) {
    const worn = range(base, base + 4 * equipCount).indexOf(id, 1);
    if (worn > 0) return -(offset + worn);
  }
  return 0;
}

export function hasShopItem(id) {
  return Number.isInteger(id) && id > 0 && !!inventorySlot(id);
}

// Submit the same typed local chat event used by the game's command line.
// Event 12 owns its libc++ string and the native queue moves that string when
// accepting the event. This does not open chat, type over a draft or apply gear.
function enqueueItem(id) {
  const endpoint = word(simulator);
  if (!endpoint) throw new Error('角色尚未进入地图。');
  const text = new TextEncoder().encode('/item ' + id);
  const capacity = 16; // A seven-digit equipment ID always fits, including NUL.
  const packet = window.Module._SDL_calloc(1, 128);
  if (!packet) throw new Error('无法建立物品请求。');
  try {
    const data = window._malloc(capacity);
    if (!data) throw new Error('无法建立物品请求。');
    const bytes = window.HEAPU8;
    const words = window.HEAPU32;
    bytes.set(text, data);
    bytes[data + text.length] = 0;
    words[(packet + 12) >>> 2] = data;
    words[(packet + 16) >>> 2] = text.length;
    words[(packet + 20) >>> 2] = (0x80000000 | capacity) >>> 0;
    bytes[packet + 24] = 1;
    bytes[packet + 112] = 12;
    try {
      const send = window.wasmTable.get(word(word(endpoint) + 8));
      send(endpoint, packet);
    } finally {
      // A moved string is reset to short/empty by the native move constructor.
      if (window.HEAPU8[packet + 23] & 0x80) window._Emscripten_force_free(data);
    }
  } finally {
    window.Module._SDL_free(packet);
  }
}

const inFlight = new Map();
const awaitingDelivery = new Set();
window.addEventListener('acgame-release-loaded', () => awaitingDelivery.clear());

async function deliver(id, asset, release, key) {
  let slot = inventorySlot(id);
  if (slot) {
    awaitingDelivery.delete(key);
    return { slot, alreadyOwned: true };
  }
  if (!awaitingDelivery.has(key)) {
    const prefix = '/api/releases/' + release + '/assets/Character/';
    if (typeof asset !== 'string' || !asset.startsWith(prefix) || !asset.endsWith('/' + String(id).padStart(8, '0') + '.img')) {
      throw new Error('商品与当前游戏版本不符。');
    }
    if (!(await fetch(asset, { method: 'HEAD' })).ok) throw new Error('当前角色版本缺少这件时装的穿戴素材，可以在商城试穿。');
    if (window.Module.mapleConfig.release !== release) throw new Error('地图版本已更换，请重新选择。');
    slot = inventorySlot(id);
    if (slot) return { slot, alreadyOwned: true };
    // The server's usable range ends one slot before the client's UI vector.
    const player = word(simulatorPlayer);
    if (!player) throw new Error('角色尚未进入地图。');
    const serverBag = player + 8 + 184;
    if (!range(word(serverBag), word(serverBag + 4)).slice(1).includes(0)) {
      throw new Error('装备背包已满，请先腾出一个格子。');
    }
    enqueueItem(id);
    awaitingDelivery.add(key);
  }
  // Only acknowledge delivery once the native inventory has applied it.
  // A retry after a timeout observes the original request instead of enqueueing twice.
  const end = performance.now() + 20000;
  while (window.Module.mapleConfig.release === release && performance.now() < end) {
    slot = inventorySlot(id);
    if (slot) {
      awaitingDelivery.delete(key);
      return { slot, alreadyOwned: false };
    }
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('尚未确认物品到账，请检查装备背包后再试。');
}

export function grantShopItem(id, asset) {
  if (!Number.isInteger(id) || id < 1000000 || id >= 2000000) {
    return Promise.reject(new Error('无效的装备编号。'));
  }
  const release = window.Module.mapleConfig.release;
  const key = release + '/' + id;
  if (!inFlight.has(key)) {
    if (inFlight.size) return Promise.reject(new Error('上一件物品正在发放，请稍后再试。'));
    inFlight.set(key, deliver(id, asset, release, key).finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}
