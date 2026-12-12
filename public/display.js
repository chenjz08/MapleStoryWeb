import { onBeforeUnmount, onMounted, ref } from './vue.js';
export function useDisplay(canvas, shopDialog) {
    const windowFit = ref(false);
    const canvasFit = ref(false);
    const shopScale = ref(1);
    const events = new AbortController();
    let resizeFrame = 0;
    function toggleWindowFit() {
        windowFit.value = !windowFit.value;
        canvas.value?.focus({ preventScroll: true });
    }
    function resize() {
        shopScale.value = Math.min(document.documentElement.clientWidth / 800, window.innerHeight / 600);
        const element = canvas.value;
        if (!canvasFit.value || !element)
            return;
        // SDL samples CSS sizes during its resize handler. Temporarily expose the
        // native 800 × 600 size before scaling the finished frame again.
        element.classList.remove('fit');
        cancelAnimationFrame(resizeFrame);
        resizeFrame = requestAnimationFrame(() => element.classList.add('fit'));
    }
    onMounted(() => {
        resize();
        window.addEventListener('resize', resize, { capture: true, signal: events.signal });
        window.addEventListener('keydown', event => {
            if (event.key !== 'Escape' || shopDialog.value?.open || !windowFit.value
                || (event.target instanceof Element && event.target.closest('#pets-control[open]')))
                return;
            event.preventDefault();
            event.stopImmediatePropagation();
            toggleWindowFit();
        }, { capture: true, signal: events.signal });
    });
    onBeforeUnmount(() => {
        events.abort();
        cancelAnimationFrame(resizeFrame);
    });
    return { windowFit, canvasFit, shopScale, toggleWindowFit };
}
