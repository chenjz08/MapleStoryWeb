import { readIMG, nodeAt, decodeBitmap } from "./shop-img.js";
// Front-to-back drawing order from the game's embedded zmap.img.
const zOrder = `emotionOverBody weaponWristOverGlove capeOverHead weaponOverGlove gloveWristOverHair gloveOverHair
handOverHair weaponOverHand shieldOverHair gloveWristBelowWeapon gloveBelowWeapon handBelowWeapon
weaponOverArm gloveWristBelowMailArm mailArmOverHair gloveBelowMailArm armOverHair mailArmOverHairBelowWeapon
armOverHairBelowWeapon weaponBelowArm capOverHair accessoryEarOverHair accessoryOverHair hairOverHead
accessoryEyeOverCap capAccessory cap hair accessoryEye accessoryEyeShadow accessoryFace
capAccessoryBelowAccFace accessoryEar capBelowAccessory accessoryFaceOverFaceBelowCap face
accessoryEyeBelowFace accessoryFaceBelowFace hairShade head cape gloveWrist mailArm glove hand arm weapon
shield weaponOverArmBelowHead gloveWristBelowHead mailArmBelowHeadOverMailChest gloveBelowHead
armBelowHeadOverMailChest mailArmBelowHead armBelowHead weaponOverBody mailChestTop gloveWristOverBody
mailChestOverHighest pantsOverMailChest mailChest shoesTop pantsOverShoesBelowMailChest shoesOverPants
mailChestOverPants pants shoes pantsBelowShoes mailChestBelowPants gloveOverBody body gloveWristBelowBody
gloveBelowBody capAccessoryBelowBody shieldBelowBody capeBelowBody hairBelowBody weaponBelowBody
backHairOverCape backWing backWeaponOverShield backShield backCapOverHair backHair backCap backWeaponOverHead
backHairBelowCapWide backHairBelowCapNarrow backHairBelowCap backCape backAccessoryOverHead
backAccessoryFaceOverHead backHead backMailChestOverPants backPantsOverMailChest backMailChest
backPantsOverShoesBelowMailChest backShoes backPants backShoesBelowPants backPantsBelowShoes
backMailChestBelowPants backWeaponOverGlove backGloveWrist backGlove backBody backAccessoryEar
backAccessoryFace backCapAccessory backMailChestAccessory backShieldBelowBody backHairBelowHead backWeapon`.split(/\s+/);
const characterFiles = {
    body: '00002000.img', head: '00012000.img', face: 'Face/00021004.img', hair: 'Hair/00031040.img',
    coat: 'Coat/01040014.img', pants: 'Pants/01062000.img', weapon: 'Weapon/01302000.img'
};
const hairSlots = { hairOverHead: 'H1', hair: 'H2', hairBelowBody: 'Hb', hairShade: 'Hs' };
const artCache = new Map();
async function characterIMG(url) {
    const response = await fetch(url);
    if (!response.ok)
        throw new Error('此版本尚无该时装的试穿素材。');
    return readIMG(new Uint8Array(await response.arrayBuffer()));
}
function standPath(root, slot, weaponFamily) {
    const face = ['face', '101', '102', '103'].includes(slot);
    const poses = face
        ? [['default', '0'], ['default'], ['stand1', '0']]
        : [['stand1', '0'], ['stand2', '0'], ['default', '0'], ['default'], ['front']];
    // Cash weapons carry separate pose sets for the compatible weapon families.
    const families = Object.keys(root).filter(key => /^\d+$/.test(key));
    const prefixes = [[]];
    for (const family of new Set([String(weaponFamily), ...families])) {
        if (root[family])
            prefixes.push([family]);
    }
    for (const prefix of prefixes) {
        for (const pose of poses) {
            const path = [...prefix, ...pose];
            const frame = nodeAt(root, path);
            if (frame?.bitmap || frame && Object.keys(frame).some(name => nodeAt(root, [...path, name])?.bitmap))
                return path;
        }
    }
    return null;
}
function point(value) {
    if (typeof value !== 'object' || value === null || !('x' in value) || !('y' in value))
        return;
    if (typeof value.x === 'number' && typeof value.y === 'number')
        return { x: value.x, y: value.y };
}
async function readLayers(url, slot, weaponFamily) {
    let root = await characterIMG(url);
    let path = standPath(root, slot, weaponFamily);
    const link = nodeAt(root, ['info'])?.link;
    if (!path && /^\d{1,8}$/.test(String(link))) {
        const linked = String(link).padStart(8, '0') + '.img';
        root = await characterIMG(url.replace(/\d+\.img$/, linked));
        path = standPath(root, slot, weaponFamily);
    }
    const frame = path && nodeAt(root, path);
    if (!path || !frame)
        throw new Error('这件商品没有可显示的站姿图层。');
    const layers = [];
    for (const name of frame.bitmap ? [''] : Object.keys(frame)) {
        let partPath = name ? [...path, name] : path;
        let node = nodeAt(root, partPath);
        if (name === 'hairShade' && !node?.bitmap) {
            partPath = [...partPath, '0'];
            node = nodeAt(root, partPath);
        }
        if (!node?.bitmap || /^(?:ear|lefEar|highlefEar|weapon\d+)$/.test(name))
            continue;
        let sprite = node;
        if (typeof node._inlink === 'string')
            sprite = nodeAt(root, node._inlink.split('/')) || sprite;
        if (typeof node._outlink === 'string') {
            const match = /^Character\/([\w/]+\.img)\/(.+)$/.exec(node._outlink);
            if (match) {
                const other = await characterIMG(url.slice(0, url.indexOf('/Character/') + 11) + match[1]);
                sprite = nodeAt(other, match[2].split('/')) || sprite;
            }
        }
        if (!sprite.bitmap)
            continue;
        const { w, h, pixels } = await decodeBitmap(sprite.bitmap);
        const image = document.createElement('canvas');
        image.width = w;
        image.height = h;
        const context = image.getContext('2d');
        if (!context)
            continue;
        context.putImageData(new ImageData(pixels, w, h), 0, 0);
        const z = node.z ?? sprite.z ?? name;
        const order = typeof z === 'string' ? zOrder.indexOf(z) : -1;
        const zIndex = typeof z === 'number' ? -1 - z : order < 0 ? zOrder.length : order;
        const anchors = {};
        const anchorMap = nodeAt(node, ['map']) ?? nodeAt(sprite, ['map']);
        if (anchorMap) {
            for (const [name, value] of Object.entries(anchorMap)) {
                const anchor = point(value);
                if (anchor)
                    anchors[name] = anchor;
            }
        }
        layers.push({ name, image, origin: point(node.origin) ?? point(sprite.origin) ?? { x: 0, y: 0 }, anchors, zIndex });
    }
    if (!layers.length)
        throw new Error('这件商品没有可显示的站姿图层。');
    const vslot = nodeAt(root, ['info'])?.vslot;
    return { slot, vslot: typeof vslot === 'string' ? vslot : '', layers };
}
function figurePart(url, slot, weaponFamily) {
    const key = (slot === 'weapon' ? weaponFamily : '') + slot + ':' + url;
    const cached = artCache.get(key);
    if (cached)
        return cached;
    const oldest = artCache.keys().next().value;
    if (artCache.size >= 48 && oldest !== undefined)
        artCache.delete(oldest);
    const pending = readLayers(url, slot, weaponFamily).catch(error => { artCache.delete(key); throw error; });
    artCache.set(key, pending);
    return pending;
}
function assemble(parts) {
    const bones = new Map();
    const positioned = [];
    const hat = parts.find(part => part.slot === 'cap');
    for (const part of parts) {
        for (const layer of part.layers) {
            if (part.slot === 'hair') {
                const hidden = hairSlots[layer.name];
                if (hidden && hat?.vslot.includes(hidden))
                    continue;
                if (layer.name === 'hair' && !hat?.vslot.includes('H1'))
                    continue;
            }
            let x = 0, y = 0;
            for (const [name, offset] of Object.entries(layer.anchors)) {
                const bone = bones.get(name);
                if (bone) {
                    x = bone.x - offset.x;
                    y = bone.y - offset.y;
                    break;
                }
            }
            for (const [name, offset] of Object.entries(layer.anchors)) {
                if (!bones.has(name))
                    bones.set(name, { x: x + offset.x, y: y + offset.y });
            }
            positioned.push({ layer, x: x - layer.origin.x, y: y - layer.origin.y });
        }
    }
    return positioned.sort((a, b) => b.layer.zIndex - a.layer.zIndex);
}
const folders = {
    100: 'Cap', 101: 'Accessory', 102: 'Accessory', 103: 'Accessory', 104: 'Coat',
    105: 'Longcoat', 106: 'Pants', 107: 'Shoes', 108: 'Glove', 109: 'Shield', 110: 'Cape'
};
function appearanceParts(base, items, look) {
    const outfit = new Map();
    let weaponFamily = 30;
    const file = (id) => String(id).padStart(8, '0') + '.img';
    function wear(id, asset, priority) {
        const type = Math.floor(id / 10000);
        const folder = folders[type] || ((type >= 121 && type <= 159) || type === 170 ? 'Weapon' : null);
        if (!folder)
            return; // Rings, pendants and other stat/effect-only slots have no standing sprite.
        const slot = folder === 'Accessory' ? String(type) : folder.toLowerCase();
        if (slot === 'weapon' && type !== 170)
            weaponFamily = type - 100;
        outfit.set(slot, { asset: asset || base + folder + '/' + file(id), priority });
    }
    for (const [slot, path] of Object.entries(characterFiles))
        outfit.set(slot, { asset: base + path, priority: 0 });
    if (look) {
        if (Number.isInteger(look.skin)) {
            outfit.set('body', { asset: base + file(2000 + look.skin) });
            outfit.set('head', { asset: base + file(12000 + look.skin) });
        }
        if (look.face)
            outfit.set('face', { asset: base + 'Face/' + file(look.face) });
        if (look.hair)
            outfit.set('hair', { asset: base + 'Hair/' + file(look.hair) });
        if (Array.isArray(look.equipment)) {
            for (const slot of ['coat', 'pants', 'weapon'])
                outfit.delete(slot);
            for (const id of look.equipment)
                wear(id, null, 1);
        }
        for (const id of look.cosmetic || [])
            wear(id, null, 2);
    }
    for (const item of items)
        wear(item.id, item.asset, 3);
    const longcoat = outfit.get('longcoat');
    if (longcoat) {
        const single = Math.max(outfit.get('coat')?.priority ?? -1, outfit.get('pants')?.priority ?? -1);
        if ((longcoat.priority ?? -1) >= single) {
            outfit.delete('coat');
            outfit.delete('pants');
        }
        else
            outfit.delete('longcoat');
    }
    return [...outfit].map(([slot, part]) => figurePart(part.asset, slot, weaponFamily));
}
export function createFittingRoom(canvas) {
    const context = canvas.getContext('2d');
    if (!context)
        throw new Error('无法初始化时装试穿画布。');
    const ctx = context;
    let generation = 0;
    function clear() {
        generation++;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    async function render(releaseId, items, appearance) {
        const run = ++generation;
        const base = '/api/releases/' + encodeURIComponent(releaseId) + '/assets/Character/';
        const parts = await Promise.all(appearanceParts(base, items, appearance));
        if (run !== generation)
            return;
        const layers = assemble(parts);
        const halfWidth = Math.max(...layers.map(({ layer, x }) => Math.max(-x, x + layer.image.width)));
        const top = Math.max(...layers.map(({ y }) => -y));
        const bottom = canvas.height - 5;
        const scale = Math.min((canvas.width / 2 - 2) / Math.max(1, halfWidth), (bottom - 3) / Math.max(1, top), 2);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = false;
        for (const { layer, x, y } of layers) {
            const left = Math.round(canvas.width / 2 + x * scale), upper = Math.round(bottom + y * scale);
            const right = Math.round(canvas.width / 2 + (x + layer.image.width) * scale);
            const lower = Math.round(bottom + (y + layer.image.height) * scale);
            ctx.drawImage(layer.image, left, upper, right - left, lower - upper);
        }
    }
    return { render, clear };
}
