"""Insert a guarded local view-hit command into the pinned client."""

COMMAND = {
    'acgame_client.wasm': (0x364069, 0x364088, 0x36413A),
    'acgame_client_jspi.wasm': (0x202FB1, 0x202FCA, 0x203049),
}
FIELD_ADDRESS = 384200


def leb(value, signed=False):
    data = bytearray()
    while True:
        byte = value & 127
        value >>= 7
        if (not signed and value == 0) or (signed and value == -(byte >> 6)):
            data.append(byte)
            return bytes(data)
        data.append(byte | 128)


def read_leb(data, offset):
    value = 0
    shift = 0
    while data[offset] & 128:
        value |= (data[offset] & 127) << shift
        offset += 1
        shift += 7
    return value | (data[offset] << shift), offset + 1


def instructions(code):
    """Encode the small subset of WASM instructions used by the filter."""
    result = bytearray()
    for token in code.split():
        if token.startswith('i='):
            result.extend(b'\x41' + leb(int(token[2:]), signed=True))
        else:
            result.append(int(token, 16))
    return bytes(result)


def patch_screen_attack(client, name):
    # No function signatures or indices change. The inserted instructions do
    # not suspend, and Asyncify's original rewind condition remains in place.
    classify, match, filter_at = COMMAND[name]
    output = bytearray(client[:8])
    offset = 8
    while offset < len(client):
        section = client[offset]
        size, start = read_leb(client, offset + 1)
        end = start + size
        payload = client[start:end]
        if section == 6:
            guard, contents = read_leb(payload, 0)
            active = guard + 1
            payload = leb(guard + 2) + payload[contents:] + bytes.fromhex('7f 01 41 00 0b') * 2
        elif section == 7:
            count, contents = read_leb(payload, 0)
            key = b'MapleHistoryScreenAttackField'
            payload = leb(count + 1) + payload[contents:] + leb(len(key)) + key + b'\x03' + leb(guard)
        elif section == 10:
            position = start
            _, position = read_leb(client, position)
            while position < end:
                body_size, body = read_leb(client, position)
                body_end = body + body_size
                if body <= classify < body_end:
                    insertions = command_insertions(client, name, classify, match, filter_at, guard, active)
                    code = bytearray(client[body:body_end])
                    for address, addition in reversed(insertions):
                        code[address - body:address - body] = addition
                    payload = client[start:position] + leb(len(code)) + code + client[body_end:end]
                    break
                position = body_end
            else:
                raise ValueError('Local screen attack command is missing')
        output.append(section)
        output.extend(leb(len(payload)))
        output.extend(payload)
        offset = end
    return output


def command_insertions(client, name, classify, match, filter_at, guard, active):
    asyncify = name == 'acgame_client.wasm'
    expected_match = '0d 03' if asyncify else '0d 02'
    expected_filter = '20 03 23 02' if asyncify else '04 40 20 03'
    if (client[classify:classify+5] != bytes.fromhex('22 03 28 00 00')
            or client[match:match+2] != bytes.fromhex(expected_match)
            or client[filter_at:filter_at+4] != bytes.fromhex(expected_filter)):
        raise ValueError('Local screen attack instructions do not match the pinned client build')
    view = int.from_bytes(b'view', 'little')
    tail = int.from_bytes(b'whit', 'little')
    # Match the private command and its one-use authorization for this field.
    classify_code = instructions(
        f'20 03 28 00 00 i={view} 46 20 03 28 00 03 i={tail} 46 71 '
        f'23 {guard:02x} 45 45 71 23 {guard:02x} i={FIELD_ADDRESS} 28 02 00 46 71 24 {active:02x} '
        f'23 {active:02x} 04 40 i=0 24 {guard:02x} 0b'
    )
    match_code = instructions(f'23 {active:02x} 45 71')
    # Compare world coordinates with the same 800 × 600 camera used by the field.
    # Unsigned bounds also reject negative projected positions.
    filter_code = instructions(
        f'04 7f 23 {active:02x} 04 7f '
        f'20 03 28 02 1c i={FIELD_ADDRESS} 28 02 00 28 02 f8 01 6b i=400 6a i=800 49 '
        f'20 03 28 02 20 i={FIELD_ADDRESS} 28 02 00 28 02 fc 01 6b i=300 6a i=600 49 71 '
        '05 i=1 0b 05 i=0 0b'
    )
    return [
        (classify + 2, classify_code),
        (match, match_code),
        (filter_at + (2 if asyncify else 0), filter_code),
    ]
