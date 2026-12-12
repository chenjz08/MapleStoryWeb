// Reader for classic WZ character IMG properties and their standing-frame canvases.
const utf16 = new TextDecoder('utf-16le');
const latin = new TextDecoder('windows-1252');
let keyPromise;
function imageKeys() {
    if (!keyPromise)
        keyPromise = (async () => {
            const key = new Uint8Array(32);
            [0x13, 0x08, 0x06, 0xb4, 0x1b, 0x0f, 0x33, 0x52].forEach((v, i) => { key[i * 4] = v; });
            const aes = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt']);
            const streams = [new Uint8Array(65536)];
            for (const seed of [[0x4d, 0x23, 0xc7, 0x2b], [0xb9, 0x7d, 0x63, 0xe9]]) {
                const iv = Uint8Array.from([...seed, ...seed, ...seed, ...seed]);
                // CBC encryption of zero blocks produces WZ's repeated block keystream.
                streams.push(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, aes, streams[0])));
            }
            return streams;
        })();
    return keyPromise;
}
class Reader {
    bytes;
    key;
    view;
    pos = 0;
    constructor(bytes, key) {
        this.bytes = bytes;
        this.key = key;
        this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    }
    byte() { return this.bytes[this.pos++]; }
    i8() { return this.view.getInt8(this.pos++); }
    i32() { const n = this.view.getInt32(this.pos, true); this.pos += 4; return n; }
    packed() { const n = this.i8(); return n === -128 ? this.i32() : n; }
    string() {
        const length = this.i8();
        const wide = length > 0;
        const count = (length === -128 || length === 127) ? this.i32() : Math.abs(length);
        const size = wide ? count * 2 : count;
        if (count < 0 || size > this.bytes.length - this.pos)
            throw new Error('无效的 IMG 字符串');
        const text = this.bytes.slice(this.pos, this.pos + size);
        this.pos += size;
        for (let i = 0; i < size; i++) {
            const mask = wide ? (0xaaaa + (i >> 1)) >> (8 * (i & 1)) : 0xaa + i;
            text[i] ^= this.key[i] ^ mask;
        }
        return (wide ? utf16 : latin).decode(text);
    }
    stringRef() {
        const type = this.byte();
        if (type === 0 || type === 0x73)
            return this.string();
        if (type !== 1 && type !== 0x1b)
            throw new Error('未知的 IMG 属性名编码');
        const offset = this.i32(), resume = this.pos;
        this.pos = offset;
        const name = this.string();
        this.pos = resume;
        return name;
    }
    properties() {
        this.pos += 2;
        const count = this.packed();
        const props = Object.create(null);
        for (let i = 0; i < count; i++) {
            const name = this.stringRef(), type = this.byte();
            switch (type) {
                case 0:
                    props[name] = null;
                    break;
                case 2:
                case 11:
                    props[name] = this.view.getInt16(this.pos, true);
                    this.pos += 2;
                    break;
                case 3:
                case 19:
                    props[name] = this.packed();
                    break;
                case 4:
                    if (this.byte() === 128)
                        this.pos += 4;
                    break;
                case 5:
                    this.pos += 8;
                    break;
                case 8:
                    props[name] = this.stringRef();
                    break;
                case 9: {
                    const size = this.i32(), end = this.pos + size;
                    if (size < 0 || end > this.bytes.length)
                        throw new Error('无效的 IMG 属性长度');
                    props[name] = this.extended();
                    this.pos = end;
                    break;
                }
                case 20:
                    if (this.byte() === 128)
                        this.pos += 8;
                    break;
                default: throw new Error('未知的 IMG 属性类型 ' + type);
            }
        }
        return props;
    }
    extended() {
        switch (this.stringRef()) {
            case 'Property': return this.properties();
            case 'Shape2D#Vector2D': return { x: this.packed(), y: this.packed() };
            case 'UOL':
                this.pos++;
                return { uol: this.stringRef() };
            case 'Canvas': {
                this.pos++;
                const props = this.byte() === 1 ? this.properties() : Object.create(null);
                const w = this.packed(), h = this.packed(), format = this.packed() + this.byte();
                this.pos += 4;
                const size = this.i32();
                if (size < 1 || size > this.bytes.length - this.pos)
                    throw new Error('无效的 IMG 像素长度');
                props.bitmap = { w, h, format, data: this.bytes.subarray(this.pos + 1, this.pos + size), key: this.key };
                return props;
            }
            default: return null; // Other sized properties (e.g. sound) are skipped by the caller.
        }
    }
}
export async function readIMG(bytes) {
    for (const key of await imageKeys()) {
        const reader = new Reader(bytes, key);
        if (reader.stringRef() === 'Property')
            return reader.properties();
    }
    throw new Error('此版本使用了试穿台尚不支持的 IMG 格式');
}
function isNode(value) {
    return typeof value === 'object' && value !== null && !('data' in value && 'format' in value);
}
export function nodeAt(root, path, depth = 0) {
    if (depth > 16)
        return null;
    let node = root;
    for (let i = 0; i < path.length; i++) {
        const child = node[path[i]];
        if (!isNode(child))
            return null;
        node = child;
        if (typeof node.uol === 'string') {
            const target = path.slice(0, i);
            for (const step of node.uol.split('/')) {
                if (step === '..')
                    target.pop();
                else if (step !== '.')
                    target.push(step);
            }
            return nodeAt(root, [...target, ...path.slice(i + 1)], depth + 1);
        }
    }
    return node;
}
export async function decodeBitmap({ w, h, format, data, key }) {
    if (w < 1 || h < 1 || w * h > 1048576)
        throw new Error('无效的图层尺寸');
    if ((data[0] & 15) !== 8 || ((data[0] << 8) + data[1]) % 31 !== 0) {
        const source = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const plain = new Uint8Array(data.length);
        let used = 0, pos = 0;
        while (pos < data.length) {
            const size = source.getInt32(pos, true);
            pos += 4;
            if (size < 1 || size > data.length - pos || size > key.length)
                throw new Error('无效的 IMG 像素块');
            for (let i = 0; i < size; i++)
                plain[used++] = data[pos++] ^ key[i];
        }
        data = plain.subarray(0, used);
    }
    // Classic IMG streams often end at a zlib sync-flush block without BFINAL or Adler32.
    const flushed = data.at(-4) === 0 && data.at(-3) === 0 && data.at(-2) === 255 && data.at(-1) === 255;
    const compressed = flushed ? new Blob([data.subarray(2), new Uint8Array([1, 0, 0, 255, 255])]) : new Blob([data]);
    const stream = compressed.stream().pipeThrough(new DecompressionStream(flushed ? 'deflate-raw' : 'deflate'));
    const src = new Uint8Array(await new Response(stream).arrayBuffer());
    const pixels = new Uint8ClampedArray(w * h * 4);
    const expected = w * h * (format === 2 ? 4 : 2);
    if (src.length !== expected)
        throw new Error('此装备使用了其他像素格式');
    for (let i = 0; i < w * h; i++) {
        const j = i * 4, k = i * 2;
        if (format === 2) {
            pixels[j] = src[j + 2];
            pixels[j + 1] = src[j + 1];
            pixels[j + 2] = src[j];
            pixels[j + 3] = src[j + 3];
        }
        else if (format === 1) {
            pixels[j] = (src[k + 1] & 15) * 17;
            pixels[j + 1] = (src[k] >> 4) * 17;
            pixels[j + 2] = (src[k] & 15) * 17;
            pixels[j + 3] = (src[k + 1] >> 4) * 17;
        }
        else if (format === 513) {
            const word = src[k] | (src[k + 1] << 8);
            pixels[j] = (word >> 11) * 255 / 31;
            pixels[j + 1] = ((word >> 5) & 63) * 255 / 63;
            pixels[j + 2] = (word & 31) * 255 / 31;
            pixels[j + 3] = 255;
        }
        else {
            throw new Error('不支持的装备图层格式 ' + format);
        }
    }
    return { w, h, pixels };
}
