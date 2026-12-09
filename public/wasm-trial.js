const canvas = document.querySelector("#trial");
const status = document.querySelector("#trial-status");
const frameTime = 1000 / 60;

function drawScene(ctx, solids) {
  const sky = ctx.createLinearGradient(0, 0, 0, 350);
  sky.addColorStop(0, "#284c55");
  sky.addColorStop(1, "#6e9285");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#f4d59b";
  ctx.beginPath();
  ctx.arc(641, 93, 41, 0, Math.PI * 2);
  ctx.fill();

  const ridge = (color, points) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 350);
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.lineTo(800, 350);
    ctx.fill();
  };
  ridge("#517b79", [[0, 290], [136, 146], [273, 277], [453, 161], [576, 273], [800, 190]]);
  ridge("#386166", [[0, 312], [104, 264], [234, 302], [376, 214], [546, 324], [698, 237], [800, 303]]);

  for (const [x, y, w, h] of solids) {
    ctx.fillStyle = "#18363c";
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = "#e2ad6f";
    ctx.fillRect(x, y, w, 4);
  }

}

function drawPlayer(ctx, x, y, width, height) {
  ctx.fillStyle = "#f2a483";
  ctx.fillRect(x, y, width, height);
  ctx.fillStyle = "#18363c";
  ctx.fillRect(x + 4, y + 5, width - 8, 9);
  ctx.fillStyle = "#f4e5c7";
  ctx.fillRect(x + 7, y + 8, 2, 3);
  ctx.fillRect(x + width - 9, y + 8, 2, 3);
}

async function start() {
  // URL fragments are only available in the browser.
  if (location.pathname === "/" && location.hash === "#cash-shop") {
    location.replace("/legacy.html" + location.search + location.hash);
    return;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D unavailable");
  const response = await fetch("/wasm-trial.wasm");
  if (!response.ok) throw new Error(`WASM request failed (${response.status})`);
  const { instance } = await WebAssembly.instantiateStreaming(response);
  const game = instance.exports;
  const solids = Array.from({ length: game.solid_count() }, (_, i) =>
    [0, 1, 2, 3].map(component => game.solid(i, component)));

  const scene = document.createElement("canvas");
  scene.width = canvas.width;
  scene.height = canvas.height;
  drawScene(scene.getContext("2d"), solids);
  const width = game.player_width();
  const height = game.player_height();
  const keys = new Set();
  const controls = new Set(["ArrowLeft", "ArrowRight", "KeyA", "KeyD", "Space"]);
  let jump = false;
  function clearInput() {
    keys.clear();
    jump = false;
  }
  canvas.addEventListener("keydown", event => {
    if (!controls.has(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    if (event.code === "Space" && !event.repeat) jump = true;
    keys.add(event.code);
  });
  canvas.addEventListener("keyup", event => keys.delete(event.code));
  canvas.addEventListener("blur", clearInput);
  window.addEventListener("blur", clearInput);

  let previous;
  let elapsed = 0;
  function frame(now) {
    elapsed += Math.min(now - (previous ?? now), 100);
    previous = now;
    const left = keys.has("ArrowLeft") || keys.has("KeyA");
    const right = keys.has("ArrowRight") || keys.has("KeyD");
    while (elapsed >= frameTime) {
      game.step(Number(right) - Number(left), Number(jump));
      jump = false;
      elapsed -= frameTime;
    }
    ctx.drawImage(scene, 0, 0);
    drawPlayer(ctx, game.player_x(), game.player_y(), width, height);
    requestAnimationFrame(frame);
  }

  status.hidden = true;
  if (document.activeElement === document.body) canvas.focus();
  requestAnimationFrame(frame);
}

start().catch(error => {
  status.textContent = "试玩加载失败，请刷新页面重试。";
  console.error(error);
});
