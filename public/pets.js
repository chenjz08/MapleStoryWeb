import { onBeforeUnmount, onMounted, reactive } from './vue.js';
import { readPlayerPosition } from './player-position.js';

const wings = [
  ['o........', 'oo.......', 'omo......', 'omb......', 'ombho....', 'ombbho...', '.obmmbo..', '..oobmbo.', '....obmoo', '.....oooo'],
  ['.........', 'oo.......', 'omoo.....', 'obbhbo...', '.obmmhboo', '..ooobmbo', '.....oooo'],
  ['.........', '.........', '....ooooo', '..oobbboo', '.obbmmoo.', 'obmmoo...', 'omoo.....', 'oo.......']
];
const body = [
  '.oo...oo.', '.obo.obo.', '.obooobo.', '.obbbbbo.', 'obhhbhhbo',
  'obebbebbo', 'obbbbbhbo', '.obhhbbo.', '..obboo..', '...oo....'
];
const palettes = [
  { o: '#211538', b: '#7653ab', m: '#ae78d2', h: '#ccaae7', e: '#ffe7aa' },
  { o: '#17272f', b: '#3f7887', m: '#68a7a7', h: '#a1d2cd', e: '#ffedb0' },
  { o: '#301b31', b: '#a85d79', m: '#df8799', h: '#f2b2bb', e: '#ffe5aa' }
];

function drawPixels(ctx, rows, x, y, palette) {
  for (const [row, pixels] of rows.entries()) {
    for (let col = 0; col < pixels.length; col++) {
      const color = palette[pixels[col]];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x + col, y + row, 1, 1);
    }
  }
}

export function usePets(layer, ready, shopDialog) {
  const activePets = reactive([true, true, true]);
  const positions = [null, null, null];
  let frame, ctx, previous, lastTime;

  function animate(time) {
    frame = requestAnimationFrame(animate);
    const player = ready.value && !shopDialog.value.open && activePets.some(Boolean) && readPlayerPosition();
    if (!player) {
      if (previous) ctx.clearRect(0, 0, 800, 600);
      previous = null;
      return;
    }
    const movedMap = !previous || Math.hypot(player.x - previous.x, player.y - previous.y) > 160;
    const elapsed = Math.min(50, time - (lastTime || time));
    const screenX = player.x - player.cameraX + 400;
    const screenY = player.y - player.cameraY + 300;
    let side = player.facing ? -1 : 1;
    if (screenX < 86) side = 1;
    if (screenX > 714) side = -1;
    const vertical = screenY < 88 ? 1 : -1;

    ctx.clearRect(0, 0, 800, 600);
    for (let i = 0; i < activePets.length; i++) {
      if (!activePets[i]) {
        positions[i] = null;
        continue;
      }
      const targetX = player.x + side * (26 + i * 23);
      const targetY = player.y + vertical * [47, 66, 52][i];
      const point = positions[i] = movedMap || !positions[i] ? { x: targetX, y: targetY } : positions[i];
      const blend = 1 - Math.exp(-elapsed / (85 + i * 45));
      point.x += (targetX - point.x) * blend;
      point.y += (targetY - point.y) * blend;

      const phase = time / 95 + i * 1.45;
      const wing = wings[[0, 1, 2, 1][Math.floor(phase) % 4]];
      const bob = Math.sin(phase * 0.75) * 3;
      ctx.save();
      ctx.translate(Math.round(point.x - player.cameraX + 400), Math.round(point.y - player.cameraY + 300 + bob));
      if (!player.facing) ctx.scale(-1, 1);
      drawPixels(ctx, wing, -12, -5, palettes[i]);
      ctx.save();
      ctx.scale(-1, 1);
      drawPixels(ctx, wing, -12, -5, palettes[i]);
      ctx.restore();
      drawPixels(ctx, body, -4, -4, palettes[i]);
      ctx.restore();
    }
    previous = player;
    lastTime = time;
  }

  onMounted(() => {
    ctx = layer.value.getContext('2d');
    if (ctx) frame = requestAnimationFrame(animate);
  });
  onBeforeUnmount(() => cancelAnimationFrame(frame));

  return activePets;
}
