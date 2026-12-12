export interface MapEntry {
  id: number;
  name: string;
  english?: string;
  group: string;
  release?: string;
}

export interface MapRevision {
  release_id: string;
  region_slug: string;
  version_label: string;
  released_on?: string | null;
  is_region_baseline?: boolean;
  changed_from_previous?: boolean;
}

export interface MapBranch {
  region_slug: string;
  revisions: MapRevision[];
}

export type ShopCategory = 'cap' | 'accessory' | 'longcoat' | 'coat' | 'pants' | 'shoes' | 'glove' | 'cape' | 'shield' | 'weapon' | 'ring';

export interface ShopItem {
  id: number;
  name: string;
  nameZh: string;
  category: ShopCategory;
  asset: string;
  icon: string;
}

export interface Appearance {
  gender: number;
  skin: number;
  face: number;
  hair: number;
  equipment: number[];
  cosmetic: number[];
}

export interface MapleConfig {
  map: number;
  release: string;
  region: string;
  version: string;
  released_on: string | null;
}

export interface NativeModule {
  mapleConfig?: MapleConfig;
  canvas: HTMLCanvasElement;
  jspi: boolean;
  locateFile(name: string): string;
  print: typeof console.log;
  printErr: typeof console.error;
  setStatus(message: string): void;
  onRuntimeInitialized(): void;
  onAbort(reason: unknown): void;
  ccall?: (name: string, result: null, parameterTypes: string[], values: number[]) => void;
  _SDL_calloc?: (count: number, size: number) => number;
  _SDL_free?: (pointer: number) => void;
}

export interface NativeFilesystem {
  readFile(path: string): Uint8Array<ArrayBuffer>;
  writeFile(path: string, bytes: Uint8Array<ArrayBuffer>): void;
}

export interface WarmAsset {
  tStarted: number;
  done: boolean;
  bytes: ArrayBuffer | null;
  owner?: symbol;
  promise?: Promise<ArrayBuffer | null>;
}

declare global {
  interface Window {
    Module?: NativeModule;
    FS?: NativeFilesystem;
    HEAPU8: Uint8Array<ArrayBuffer>;
    HEAPU32: Uint32Array<ArrayBuffer>;
    wasmTable: WebAssembly.Table;
    wasmExports?: { MapleHistoryScreenAttackField?: WebAssembly.Global };
    _malloc(size: number): number;
    _Emscripten_force_free(pointer: number): void;
    __wzWarm?: Map<string, WarmAsset>;
  }
  interface WindowEventMap {
    'acgame-field-entered': CustomEvent<number>;
    'acgame-fetching': CustomEvent<string>;
    'acgame-field-ready': Event;
    'acgame-release-loaded': Event;
  }
}
