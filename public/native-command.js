// Submit the same typed local chat event used by the game's command line.
// Event 12 owns its libc++ string and the native queue moves that string when
// accepting the event. The command is submitted without changing the chat field.
export function sendLocalCommand(command) {
    const { Module, wasmTable } = window;
    const endpoint = window.HEAPU32[385740 >>> 2];
    if (!endpoint || !Module?._SDL_calloc || !Module._SDL_free)
        throw new Error('角色尚未进入地图。');
    const text = new TextEncoder().encode(command);
    const capacity = 16;
    if (text.length >= capacity)
        throw new Error('本地命令过长。');
    const packet = Module._SDL_calloc(1, 128);
    if (!packet)
        throw new Error('无法建立本地命令。');
    try {
        const data = window._malloc(capacity);
        if (!data)
            throw new Error('无法建立本地命令。');
        const { HEAPU32: words, HEAPU8: bytes } = window;
        bytes.set(text, data);
        bytes[data + text.length] = 0;
        words[(packet + 12) >>> 2] = data;
        words[(packet + 16) >>> 2] = text.length;
        words[(packet + 20) >>> 2] = (0x80000000 | capacity) >>> 0;
        bytes[packet + 24] = 1;
        bytes[packet + 112] = 12;
        try {
            const vtable = words[endpoint >>> 2];
            const send = wasmTable.get(words[(vtable + 8) >>> 2]);
            send(endpoint, packet);
        }
        finally {
            // A moved string is reset to short/empty by the native move constructor.
            if (window.HEAPU8[packet + 23] & 0x80)
                window._Emscripten_force_free(data);
        }
    }
    finally {
        Module._SDL_free(packet);
    }
}
