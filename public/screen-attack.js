import { computed, onBeforeUnmount, onMounted, ref } from './vue.js';
import { sendLocalCommand } from "./native-command.js";
import { readPlayerPosition } from "./player-position.js";
export function useScreenAttack(canvas, ready, shopDialog) {
    const events = new AbortController();
    const offline = ref(false);
    const active = ref(false);
    const available = computed(() => offline.value && ready.value
        && Boolean(window.wasmExports?.MapleHistoryScreenAttackField));
    let frame = 0;
    let previous = null;
    function observeAttack() {
        frame = requestAnimationFrame(observeAttack);
        const guard = window.wasmExports?.MapleHistoryScreenAttackField;
        const player = active.value && available.value && !shopDialog.value?.open
            && document.activeElement === canvas.value && readPlayerPosition();
        if (!player) {
            if (guard)
                guard.value = 0;
            previous = null;
            return;
        }
        const before = previous;
        previous = player;
        if (!guard || before?.actor !== player.actor || before?.field !== player.field
            || !player.attackTime || before.attackTime === player.attackTime)
            return;
        try {
            guard.value = player.field;
            sendLocalCommand('/viewhit');
        }
        catch (error) {
            guard.value = 0;
            console.error(error);
        }
    }
    function toggle() {
        if (!available.value)
            return;
        active.value = !active.value;
        previous = readPlayerPosition();
        canvas.value?.focus({ preventScroll: true });
    }
    onMounted(async () => {
        frame = requestAnimationFrame(observeAttack);
        try {
            const response = await fetch('/play/mode.json', { signal: events.signal });
            if (response.ok)
                offline.value = (await response.json()).offline === true;
        }
        catch {
            offline.value = false;
        }
    });
    onBeforeUnmount(() => {
        events.abort();
        cancelAnimationFrame(frame);
        const guard = window.wasmExports?.MapleHistoryScreenAttackField;
        if (guard)
            guard.value = 0;
    });
    return { active, available, toggle };
}
