const assets = [
    'Character/Afterimage/swordOL.img',
    'Character/Afterimage/hit.img',
    'Effect/BasicEff.img',
    'Sound/Weapon.img',
    'Sound/Mob.img',
    'Sound/Game.img'
];
export function createCombatPreload() {
    const entries = new Map();
    const owner = Symbol();
    let release;
    function clear() {
        for (const [url, controller] of entries) {
            controller.abort();
            if (window.__wzWarm?.get(url)?.owner === owner)
                window.__wzWarm.delete(url);
        }
        entries.clear();
    }
    function setRelease(id) {
        if (release === id)
            return;
        clear();
        release = id;
    }
    function preload(fetchResource) {
        if (!release)
            return;
        // The pinned native loader takes this promise instead of fetching the asset again.
        const warm = window.__wzWarm ||= new Map();
        for (const asset of assets) {
            const url = '/api/releases/' + encodeURIComponent(release) + '/assets/' + asset;
            if (entries.has(url) || warm.has(url))
                continue;
            const controller = new AbortController();
            // This list is bounded to the current release and is cleared on travel.
            const entry = { tStarted: Infinity, done: false, bytes: null, owner };
            warm.set(url, entry);
            entries.set(url, controller);
            entry.promise = fetchResource.call(window, url, { signal: controller.signal, priority: 'low' })
                .then(response => response.ok ? response.arrayBuffer() : null)
                .catch(() => null)
                .then(bytes => {
                entry.bytes = bytes;
                entry.done = true;
                if (!bytes) {
                    if (warm.get(url) === entry)
                        warm.delete(url);
                    if (entries.get(url) === controller)
                        entries.delete(url);
                }
                return bytes;
            });
        }
    }
    return { setRelease, preload, clear };
}
