export function initDisplay() {
  const shell = document.getElementById('play-shell');
  const canvas = document.getElementById('canvas');
  const fitButtons = ['window-fit-toggle', 'shop-window-fit-toggle'].map(id => document.getElementById(id));

  function fitCanvas() {
    canvas.classList.add('fit');
  }

  // SDL samples CSS dimensions during resize. In windowed mode keep its
  // rendering surface at 800 × 600 and scale the finished frame for display.
  window.addEventListener('resize', () => {
    if (!canvas.classList.contains('fit')) return;
    canvas.classList.remove('fit');
    requestAnimationFrame(fitCanvas);
  }, { capture: true });

  function setWindowFit(active) {
    shell.classList.toggle('window-fit', active);
    for (const button of fitButtons) {
      button.setAttribute('aria-pressed', String(active));
      button.textContent = active ? '退出适应' : '适应窗口';
      button.title = active ? '恢复原布局' : '让完整画面等比适应浏览器窗口';
    }
    if (!document.querySelector('dialog[open]')) canvas.focus({ preventScroll: true });
  }
  for (const button of fitButtons) {
    button.addEventListener('click', () => setWindowFit(!shell.classList.contains('window-fit')));
  }

  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]') || !shell.classList.contains('window-fit')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setWindowFit(false);
  }, { capture: true });

  return { fitCanvas };
}
