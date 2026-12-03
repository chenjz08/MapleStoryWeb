export function initDisplay() {
  const shell = document.getElementById('play-shell');
  const canvas = document.getElementById('canvas');
  const theater = document.getElementById('theater-toggle');
  const fitButtons = ['window-fit-toggle', 'shop-window-fit-toggle'].map(id => document.getElementById(id));
  const fullscreen = document.getElementById('fullscreen');
  const original = document.getElementById('fullscreen-original');
  const message = document.getElementById('display-status');
  const log = document.getElementById('log-output');
  let fullMode = null;
  let fieldReady = false;

  function fitCanvas() {
    fieldReady = true;
    canvas.classList.toggle('fit', fullMode !== 'expanded');
  }

  // SDL samples CSS dimensions during resize. In windowed mode keep its
  // rendering surface at 800 × 600 and scale the finished frame for display.
  window.addEventListener('resize', () => {
    if (fullMode === 'expanded') {
      requestAnimationFrame(sizeExpanded);
    } else if (canvas.classList.contains('fit')) {
      canvas.classList.remove('fit');
      requestAnimationFrame(() => {
        if (fullMode !== 'expanded' && fieldReady) canvas.classList.add('fit');
      });
    }
  }, { capture: true });

  theater.addEventListener('click', () => {
    const active = shell.classList.toggle('theater');
    theater.setAttribute('aria-pressed', String(active));
    theater.textContent = active ? '退出剧院模式' : '剧院模式';
    canvas.focus({ preventScroll: true });
  });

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

  function sizeExpanded() {
    if (fullMode !== 'expanded' || !document.fullscreenElement) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (canvas.width !== Math.round(width)) canvas.width = Math.round(width);
    if (canvas.height !== Math.round(height)) canvas.height = Math.round(height);
  }

  function resetFullscreen() {
    if (!fullMode) return;
    fullMode = null;
    try {
      window.Module.ccall('MapleHistoryStretchedMode', null, ['number'], [0]);
    } catch (error) {
      addLine(true, [error]);
    }
    canvas.removeAttribute('data-full-mode');
    // SDL also handles fullscreenchange; restore the windowed surface after it.
    requestAnimationFrame(() => {
      if (fullMode) return;
      canvas.classList.remove('fit');
      canvas.width = 800;
      canvas.height = 600;
      window.dispatchEvent(new Event('resize'));
      if (fieldReady) canvas.classList.add('fit');
    });
  }

  function fullscreenError() {
    resetFullscreen();
    message.textContent = '浏览器未能进入全屏，请检查此页面的全屏权限。';
    message.hidden = false;
  }

  function enterFullscreen(stretched) {
    message.hidden = true;
    fullMode = stretched ? 'original' : 'expanded';
    canvas.dataset.fullMode = fullMode;
    canvas.classList.toggle('fit', stretched);
    canvas.focus({ preventScroll: true });
    try {
      window.Module.ccall('MapleHistoryStretchedMode', null, ['number'], [Number(stretched)]);
      canvas.parentElement.requestFullscreen().catch(fullscreenError);
    } catch {
      fullscreenError();
    }
  }

  fullscreen.addEventListener('click', () => enterFullscreen(false));
  original.addEventListener('click', () => enterFullscreen(true));
  document.addEventListener('fullscreenerror', fullscreenError);
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) resetFullscreen();
    else if (fullMode === 'expanded') {
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    }
  });

  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
    if (fullMode && document.fullscreenElement) {
      event.stopPropagation();
      document.exitFullscreen().catch(fullscreenError);
    } else if (shell.classList.contains('window-fit')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      setWindowFit(false);
    }
  }, { capture: true });

  function addLine(error, args) {
    const text = args.map(String).join(' ');
    (error ? console.error : console.log)(...args);
    const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 8;
    log.append(document.createTextNode(text + '\n'));
    while (log.childNodes.length > 300) log.firstChild.remove();
    if (follow) log.scrollTop = log.scrollHeight;
  }
  document.getElementById('client-log').addEventListener('toggle', event => {
    if (event.currentTarget.open) log.scrollTop = log.scrollHeight;
  });

  return {
    fitCanvas,
    print: (...args) => addLine(false, args),
    printErr: (...args) => addLine(true, args),
    ready() {
      fullscreen.disabled = original.disabled = !document.fullscreenEnabled || !canvas.parentElement.requestFullscreen;
      if (fullscreen.disabled) fullscreen.title = original.title = '当前浏览器不支持全屏';
    }
  };
}
