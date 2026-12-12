import { onBeforeUnmount, onMounted, reactive } from './vue.js';
import { readPlayerPosition } from "./player-position.js";
const body = [
    '.....oo....oo..', '.....oho..oho..', '.....obooooho..', '....obbbohboo..',
    '..oobbmhbbebbo.', '.obbbmmhbbbbbo.', 'obbbmmbbhhbooo.', 'obbbobhbbbbo...',
    '.oo..oobbbbo...', '.....obooobo...'
];
const feet = [
    ['.....obooobo...', '....ooo.ooo....'],
    ['.....obo..obo..', '....ooo...ooo..'],
    ['....obo..obo...', '...ooo..ooo....']
];
const palette = { o: '#2b1e38', b: '#87688c', m: '#56395f', h: '#b597ae', e: '#fff1b2' };
function drawPixels(ctx, rows, x, y) {
    for (const [row, pixels] of rows.entries()) {
        for (let col = 0; col < pixels.length; col++) {
            const color = palette[pixels[col]];
            if (!color)
                continue;
            ctx.fillStyle = color;
            ctx.fillRect(x + col, y + row, 1, 1);
        }
    }
}
function pointBehind(trail, distance) {
    for (let index = trail.length - 1; index > 0; index--) {
        const next = trail[index];
        const prior = trail[index - 1];
        if (prior.distance > distance)
            continue;
        const progress = (distance - prior.distance) / (next.distance - prior.distance);
        return {
            x: prior.x + (next.x - prior.x) * progress,
            y: prior.y + (next.y - prior.y) * progress
        };
    }
    return trail[0];
}
export function usePets(layer, ready, shopDialog) {
    const activePets = reactive([true, true, true]);
    const positions = [null, null, null];
    let frame = 0;
    let ctx = null;
    let trail = [];
    let lastTime = 0;
    let lastMotion = -Infinity;
    function animate(time) {
        if (!ctx)
            return;
        frame = requestAnimationFrame(animate);
        const player = ready.value && !shopDialog.value?.open && activePets.some(Boolean) && readPlayerPosition();
        if (!player) {
            if (trail.length)
                ctx.clearRect(0, 0, 800, 600);
            trail = [];
            return;
        }
        const screenX = player.x - player.cameraX + 400;
        const side = player.facing ? -1 : 1;
        const room = player.facing ? screenX : 800 - screenX;
        const spacing = Math.max(12, Math.min(24, (room - 9) / 3));
        const previous = trail.at(-1);
        const traveled = previous ? Math.hypot(player.x - previous.x, player.y - previous.y) : 0;
        const reset = !previous || traveled > 160;
        if (reset) {
            trail = [{ x: player.x + side * 90, y: player.y, distance: 0 }, { ...player, distance: 90 }];
            lastMotion = -Infinity;
        }
        else if (traveled) {
            const distance = previous.distance + traveled;
            trail.push({ ...player, distance });
            while (trail.length > 2 && trail[1].distance < distance - 92)
                trail.shift();
            lastMotion = time;
        }
        const following = time - lastMotion < 160;
        const elapsed = Math.min(50, time - (lastTime || time));
        ctx.clearRect(0, 0, 800, 600);
        let rank = 0;
        for (let i = 0; i < activePets.length; i++) {
            if (!activePets[i]) {
                positions[i] = null;
                continue;
            }
            const gap = ++rank * spacing;
            const target = following ? pointBehind(trail, trail[trail.length - 1].distance - gap)
                : { x: player.x + side * gap, y: player.y };
            const point = positions[i] = (reset ? null : positions[i]) ?? { x: target.x, y: target.y };
            const moving = Math.hypot(target.x - point.x, target.y - point.y) > 1.5;
            const blend = 1 - Math.exp(-elapsed / (55 + rank * 16));
            point.x += (target.x - point.x) * blend;
            point.y += (target.y - point.y) * blend;
            const phase = time / 85 + rank * 1.25;
            const hop = moving ? Math.max(0, Math.sin(phase)) * 4 : 0;
            ctx.save();
            ctx.translate(Math.round(point.x - player.cameraX + 400), Math.round(point.y - player.cameraY + 300 - hop));
            if (!player.facing)
                ctx.scale(-1, 1);
            drawPixels(ctx, body, -7, -12);
            drawPixels(ctx, feet[moving ? Math.floor(phase) % feet.length : 0], -7, -2);
            ctx.restore();
        }
        lastTime = time;
    }
    onMounted(() => {
        ctx = layer.value?.getContext('2d') ?? null;
        if (ctx)
            frame = requestAnimationFrame(animate);
    });
    onBeforeUnmount(() => cancelAnimationFrame(frame));
    return activePets;
}
