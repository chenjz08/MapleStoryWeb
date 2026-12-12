import type { NativeFilesystem } from './types.js';

const mapHelper = '/embedded/Map/MapHelper.img';

// Original minimap dots in zlib-compressed, 32-bit BGRA canvas format.
const textures = {
  user: [6, 'eJxjYIAAFUW5/yDMgARAfKcn/8EYJocshiyHSxyXOQw47AUAQ5U2SQ=='],
  portal: [8, 'eJxjYECA/xtCikGYAQ3AxIH4PxSjqEOTg6vBkPtwGYLRzMEnT8h8YtyHz38AjKZ8ZQ=='],
  npc: [6, 'eJxjYIAAFUW5/yDMgARA/OpH4WAMk0MWQ5bDJY7LHAYc9gIAy1cw/Q==']
} satisfies Record<string, [side: number, data: string]>;

function wzString(flag: number, value: string) {
  return [flag, -value.length, ...Array.from(value, (char, i) => char.charCodeAt(0) ^ (0xaa + i))];
}

function littleEndian(value: number) {
  return [value, value >>> 8, value >>> 16, value >>> 24];
}

function property(name: string, body: number[]) {
  return [...wzString(0, name), 9, ...littleEndian(body.length), ...body];
}

function branch(properties: number[][]) {
  return [...wzString(0x73, 'Property'), 0, 0, properties.length, ...properties.flat()];
}

function texture(name: string, [side, data]: [number, string]) {
  const pixels = Array.from(atob(data), char => char.charCodeAt(0));
  return property(name, [
    ...wzString(0x73, 'Canvas'), 0, 0, side, side, 2, 0, 0, 0, 0, 0,
    ...littleEndian(pixels.length + 1), 0, ...pixels
  ]);
}

export function installMinimapMarkers(fs?: NativeFilesystem) {
  if (!fs) return;
  const original = fs.readFile(mapHelper);
  // The pinned, unencrypted IMG has three root properties; keep their offsets.
  if (original.length !== 187026 || original[0] !== 0x73 || original[12] !== 3) return;
  const markers = branch([
    ...Object.entries(textures).map(([name, image]) => texture(name, image)),
    texture('startnpc', textures.npc),
    texture('endnpc', textures.npc)
  ]);
  const addition = property('minimap', branch(['classic', 'beta', 'bigbang'].map(theme => property(theme, markers))));
  const patched = new Uint8Array(original.length + addition.length);
  patched.set(original);
  patched[12] = 4;
  patched.set(addition, original.length);
  fs.writeFile(mapHelper, patched);
}
