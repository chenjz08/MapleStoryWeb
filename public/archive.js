const bundledRelease = {
  release_id: '798b9729-694f-45fa-9867-b2ebd736c83d',
  region_slug: 'gms', version_label: '73', released_on: '2009-06-23'
};

async function readJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(response.status === 404
    ? '此地图或版本尚未收录在当前目录中。' : '无法读取地图归档，请稍后重试。');
  return response.json();
}

function indexMap(local, remote) {
  const names = remote?.regional_names || [];
  const chinese = names.find(row => row.region_slug === 'cms');
  const id = local?.id ?? remote.map_id;
  const name = local?.name || chinese?.name || remote?.display_name || '地图 ' + id;
  const aliases = [name, local?.english, remote?.display_name, ...names.map(row => row.name)];
  const areas = [local?.group, remote?.street_name, ...names.map(row => row.street_name)];
  return { id, name, aliases: aliases.filter(Boolean).map(normalize), areas: areas.filter(Boolean).map(normalize) };
}

function normalize(value) {
  return value.normalize('NFKC').trim().toLowerCase();
}

function matches(maps, input) {
  const query = normalize(input);
  if (!query) return [];
  const hits = [];
  for (const map of maps.values()) {
    const id = String(map.id);
    let rank;
    if (id === query || map.aliases.includes(query)) rank = 0;
    else if (id.startsWith(query) || map.aliases.some(name => name.startsWith(query))) rank = 1;
    else if (map.aliases.some(name => name.includes(query))) rank = 2;
    else if (map.areas.some(area => area.includes(query))) rank = 3;
    else continue;
    hits.push({ rank, map });
  }
  return hits.sort((a, b) => a.rank - b.rank).slice(0, 40).map(hit => hit.map);
}

function changed(revision) {
  return revision.is_region_baseline || revision.changed_from_previous;
}

function archiveLink(id, revision) {
  const params = revision && new URLSearchParams({ region: revision.region_slug, version: revision.version_label });
  return 'https://maplearchive.app/#maps/' + id + (params ? '?' + params : '');
}

export function initArchive({ catalog, onTravel }) {
  const form = document.getElementById('map-search-form');
  const input = document.getElementById('map-search');
  const suggestions = document.getElementById('map-results');
  const random = document.getElementById('map-random');
  const version = document.getElementById('map-version');
  const facts = document.getElementById('map-facts');
  const link = document.getElementById('map-archive-link');
  const feedback = document.getElementById('map-feedback');
  const local = new Map(catalog.map(map => [map.id, map]));
  const maps = new Map(catalog.map(map => [map.id, indexMap(map)]));
  const histories = new Map();
  let shownId, shownRelease, shownRegion = 'gms';
  let busy = false, pending = false, renderNumber = 0;
  const mode = readJSON('/play/mode.json').catch(() => ({ offline: false }));

  function updateSuggestions() {
    const options = matches(maps, input.value).map(map => new Option(map.name + ' · ' + map.id));
    suggestions.replaceChildren(...options);
  }

  const catalogReady = readJSON('/play/catalog.json').then(rows => {
    for (const row of rows) maps.set(row.map_id, indexMap(local.get(row.map_id), row));
    updateSuggestions();
  }).catch(() => { /* The bundled maps remain searchable while the archive is unavailable. */ });

  function history(id) {
    if (!histories.has(id)) {
      const request = readJSON('/play/maps/' + id + '.json').then(data => {
        if (data.map_id !== id || !Array.isArray(data.branches)) throw new Error('地图归档数据不完整。');
        if (!maps.has(id)) maps.set(id, indexMap(null, { map_id: id, display_name: data.display_name }));
        return data.branches;
      }).catch(error => {
        histories.delete(id);
        throw error;
      });
      histories.set(id, request);
    }
    return histories.get(id);
  }

  async function resolve(id, preferredRelease = local.get(id)?.release || bundledRelease.release_id, strict = false) {
    if (local.has(id) && !local.get(id).release && preferredRelease === bundledRelease.release_id) return bundledRelease;
    const branches = await history(id);
    const revisions = branches.flatMap(branch => branch.revisions);
    const exact = revisions.find(revision => revision.release_id === preferredRelease);
    if (exact) return exact;
    if (strict && preferredRelease) throw new Error('当前地图没有所选版本，或该版本尚未缓存。');
    const branch = branches.find(row => row.region_slug === shownRegion && row.revisions.length)
      || branches.find(row => row.revisions.length);
    if (!branch) throw new Error('当前模式下没有可玩的地图版本。');
    return branch.revisions.filter(changed).at(-1) || branch.revisions.at(-1);
  }

  function updateDisabled() {
    const disabled = busy || pending;
    form.querySelector('[type="submit"]').disabled = disabled;
    random.disabled = disabled;
    version.disabled = disabled || !version.options.length;
  }

  function renderFacts(revision) {
    const values = [
      ['地图编号', shownId], ['所属区域', revision.street_name],
      ['地区', revision.region_slug.toUpperCase()], ['版本', 'v' + revision.version_label],
      ['传送点', revision.portal_count], ['NPC 与怪物', revision.life_count],
      ['发行日期', revision.released_on], ['当时的地图名', revision.name]
    ];
    facts.replaceChildren(...values.map(([label, value]) => {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      const definition = document.createElement('dd');
      term.textContent = label;
      definition.textContent = value ?? '—';
      item.append(term, definition);
      return item;
    }));
  }

  async function show(id, releaseId) {
    const render = ++renderNumber;
    shownId = id;
    shownRelease = releaseId;
    input.placeholder = maps.get(id)?.name || '名称或地图编号';
    link.href = archiveLink(id);
    version.replaceChildren();
    facts.replaceChildren();
    feedback.textContent = '';
    updateDisabled();
    try {
      const [branches, { offline }] = await Promise.all([history(id), mode]);
      if (render !== renderNumber) return;
      let selected;
      for (const branch of branches) {
        const group = document.createElement('optgroup');
        group.label = branch.region_slug.toUpperCase();
        for (const rev of branch.revisions) {
          if (!offline && rev.release_id !== releaseId && !changed(rev)) continue;
          const note = rev.is_region_baseline ? '首次收录' : rev.changed_from_previous ? '地图变更' : '';
          const label = [group.label + ' v' + rev.version_label, rev.released_on, note].filter(Boolean).join(' · ');
          group.append(new Option(label, rev.release_id));
          if (rev.release_id === releaseId) selected = rev;
        }
        if (group.childElementCount) version.append(group);
      }
      version.value = releaseId;
      if (selected) {
        shownRegion = selected.region_slug;
        renderFacts(selected);
        link.href = archiveLink(id, selected);
      } else {
        feedback.textContent = '归档中没有当前客户端版本的地图资料。';
      }
      updateDisabled();
    } catch (error) {
      if (render === renderNumber) feedback.textContent = error.message;
    }
  }

  async function travel(target) {
    if (busy || pending) return;
    const render = renderNumber;
    pending = true;
    updateDisabled();
    feedback.textContent = '';
    try {
      const [id, releaseId] = await target();
      if (!busy && render === renderNumber) await onTravel(id, releaseId);
    } catch (error) {
      feedback.textContent = error.message;
      version.value = shownRelease;
    } finally {
      pending = false;
      updateDisabled();
    }
  }

  input.addEventListener('input', updateSuggestions);
  form.addEventListener('submit', event => {
    event.preventDefault();
    travel(async () => {
      const text = input.value.trim();
      if (!text) throw new Error('请输入地图名称或编号。');
      const selected = text.match(/ · (\d+)$/);
      if (selected && maps.has(Number(selected[1]))) return [Number(selected[1]), shownRelease];
      const query = normalize(text);
      const localMatch = catalog.find(map => [map.name, map.english, String(map.id)].some(name => normalize(name) === query));
      if (localMatch) return [localMatch.id, shownRelease];
      await catalogReady;
      const first = matches(maps, text)[0];
      const numeric = /^\d{1,9}$/.test(text) ? Number(text) : null;
      if (numeric !== null && maps.has(numeric)) return [numeric, shownRelease];
      if (first) return [first.id, shownRelease];
      if (numeric !== null && numeric > 0) return [numeric, shownRelease];
      throw new Error('没有找到匹配的地图。');
    });
  });
  random.addEventListener('click', () => travel(async () => {
    await catalogReady;
    const eligible = [...maps.keys()].filter(id => id >= 0 && id !== shownId && (id < 889200000 || id > 889299999));
    if (!eligible.length) throw new Error('当前目录没有其他可用地图。');
    return [eligible[Math.floor(Math.random() * eligible.length)], shownRelease];
  }));
  version.addEventListener('change', () => travel(() => [shownId, version.value]));

  updateDisabled();
  return { resolve, show, name: id => maps.get(id)?.name, setBusy(value) { busy = value; updateDisabled(); } };
}
