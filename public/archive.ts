import type { MapBranch, MapEntry, MapRevision } from './types.js';

interface MapHistory {
  map_id: number;
  display_name: string;
  branches: MapBranch[];
}

const bundledRelease: MapRevision = {
  release_id: '798b9729-694f-45fa-9867-b2ebd736c83d',
  region_slug: 'gms', version_label: '73', released_on: '2009-06-23'
};

async function readJSON(path: string): Promise<MapHistory> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(response.status === 404
    ? '此地图或版本尚未收录在当前目录中。' : '无法读取地图归档，请稍后重试。');
  return response.json();
}

export function initArchive(catalog: MapEntry[]) {
  const local = new Map(catalog.map(map => [map.id, map]));
  const names = new Map(catalog.map(map => [map.id, map.name]));
  const histories = new Map<number, Promise<MapBranch[]>>();

  function history(id: number) {
    let request = histories.get(id);
    if (!request) {
      request = readJSON('/play/maps/' + id + '.json').then(data => {
        if (data.map_id !== id || !Array.isArray(data.branches)) throw new Error('地图归档数据不完整。');
        if (!names.has(id)) names.set(id, data.display_name);
        return data.branches;
      }).catch(error => {
        histories.delete(id);
        throw error;
      });
      histories.set(id, request);
    }
    return request;
  }

  async function resolve(id: number, preferredRelease = local.get(id)?.release || bundledRelease.release_id, strict = false, region = 'gms'): Promise<MapRevision> {
    if (local.has(id) && !local.get(id)?.release && preferredRelease === bundledRelease.release_id) return bundledRelease;
    const branches = await history(id);
    const revisions = branches.flatMap(branch => branch.revisions);
    const exact = revisions.find(revision => revision.release_id === preferredRelease);
    if (exact) return exact;
    if (strict && preferredRelease) throw new Error('当前地图没有所选版本，或该版本尚未缓存。');
    const branch = branches.find(row => row.region_slug === region && row.revisions.length)
      || branches.find(row => row.revisions.length);
    if (!branch) throw new Error('当前模式下没有可玩的地图版本。');
    return branch.revisions.filter(revision => revision.is_region_baseline || revision.changed_from_previous).at(-1)
      ?? branch.revisions[branch.revisions.length - 1];
  }

  return { resolve, name: (id: number) => names.get(id) };
}
