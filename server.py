"""Serve the standalone game and cache the Archive resources it requests."""

import argparse
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import tempfile
import threading
import time
import zipfile
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from screen_attack import patch_screen_attack

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public'
CACHE = ROOT / '.cache'
ARCHIVE = 'https://maplearchive.app'
BUILD = '043606d39b4f72de'
RUNTIME = {
    'acgame_client.js': '0e4d414d74df3b3c170199171cc4dad25077d775d7eac84436b48b355115a12b',
    'acgame_client.wasm': '3d29238ebc9796a7fa7fdb0c8c5bdd37ab0bbd96c366c9d4ccdcd953a43c3982',
    'acgame_client_jspi.js': '4b9130ffa887048e2f4444ff783e96e3649609dcace0d8b5ef70094791f0c933',
    'acgame_client_jspi.wasm': '24d57ae5ea344428bafaef212497df751c6d939cff97cc9785c9197153ccfa38',
    'acgame_client.data': '68904d0d89e8becec81bae7b973ff0bb392ac8cd16d99f90404f6e6a0850b8c0',
}
# In build 043606d39b4f72de, function 3174 registers the localized NPC name
# (1001), optional title (1002), script label (1003), and decimal ID (1003).
# Suppress only the last two calls to the label renderer, including their
# backgrounds. Each range includes the call's arguments to keep the stack balanced.
NPC_LABEL_PATCHES = {
    'acgame_client.wasm': (
        (0x33C7BA, '20 01 20 02 20 04 20 09 41 eb 07 20 05 20 08 10 c0 05'),
        (0x33C84A, '20 01 20 0c 20 04 20 09 41 eb 07 20 02 20 03 10 c0 05'),
    ),
    'acgame_client_jspi.wasm': (
        (0x1EC744, '20 01 20 03 41 34 6a 20 04 20 07 41 eb 07 20 05 41 01 6a 22 05 20 02 41 08 6a 10 c0 05'),
        (0x1EC790, '20 01 20 0b 20 04 20 07 41 eb 07 20 05 41 01 6a 20 02 10 c0 05'),
    ),
}
# Function 349 seeds the window layout record for the minimap (ID 4).
# Change its default x and y from 8 to 0 while preserving the stored mode.
MINIMAP_POSITION_PATCHES = {
    'acgame_client.wasm': (0x1471A, 0x14725),
    'acgame_client_jspi.wasm': (0x104D7, 0x104E2),
}
MIME = {'html': 'text/html; charset=utf-8', 'css': 'text/css', 'js': 'text/javascript',
        'wasm': 'application/wasm', 'data': 'application/octet-stream', 'json': 'application/json; charset=utf-8',
        'png': 'image/png', 'ico': 'image/x-icon'}
UUID = r'[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}'
MAP_ID = r'(?:0|[1-9][0-9]{0,8})'
ASSET = re.compile(rf'/api/releases/{UUID}/(?:warp-table|(?:assets|contents)/.+|scene-sprites/[A-Za-z0-9_=-]+)')
SHOP_CATEGORIES = {'cap', 'coat', 'longcoat', 'pants', 'shoes', 'glove', 'cape',
                   'accessory', 'shield', 'weapon', 'ring'}
SHOP_NAMES = {}
REVISION_FIELDS = ('release_id', 'region_slug', 'version_label', 'released_on', 'name',
                   'street_name', 'portal_count', 'life_count', 'is_region_baseline', 'changed_from_previous')
BUNDLED = {}
PACKED = {}
MISSING = set()
OFFLINE = False
LOCKS = [threading.Lock() for _ in range(128)]
DOWNLOADS = threading.Semaphore(12)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


UPSTREAM = build_opener(NoRedirect())


def load_packs():
    resources = ROOT / 'resources'
    BUNDLED.update(json.loads((resources / 'play-maps.json').read_bytes()))
    for path in sorted(resources.glob('*.zip')):
        with zipfile.ZipFile(path) as pack:
            for name in pack.namelist():
                if name == 'shop/cms-names.json':
                    SHOP_NAMES.update(json.loads(pack.read(name)))
                elif not name.endswith('/'):
                    PACKED['/' + name] = path
    missing = resources / 'missing.txt'
    if missing.is_file():
        MISSING.update(missing.read_text(encoding='utf-8').splitlines())


def store_stream(path, stream, digest=None, length=None):
    checksum = hashlib.sha256() if digest else None
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as out:
            while chunk := stream.read(256 * 1024):
                out.write(chunk)
                if checksum:
                    checksum.update(chunk)
            if checksum and checksum.hexdigest() != digest:
                raise ValueError('client file does not match the pinned build')
            if length is not None and out.tell() != int(length):
                raise ValueError('incomplete archive response')
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def cache_file(target, digest=None):
    key = hashlib.sha256(target.encode()).hexdigest()
    path = CACHE / key
    missing = CACHE / (key + '.404')
    with LOCKS[int(key[:4], 16) % len(LOCKS)]:
        if path.is_file():
            return path
        if target in PACKED:
            CACHE.mkdir(exist_ok=True)
            with zipfile.ZipFile(PACKED[target]) as pack, pack.open(target[1:]) as stream:
                store_stream(path, stream, digest)
            return path
        if target in MISSING or missing.is_file() or OFFLINE:
            return None
        request = Request(ARCHIVE + target, headers={'User-Agent': 'MapleChamber/1.0', 'Accept-Encoding': 'identity'})
        CACHE.mkdir(exist_ok=True)
        with DOWNLOADS:
            try:
                response = UPSTREAM.open(request, timeout=60)
            except HTTPError as error:
                error.close()
                if error.code != 404:
                    raise
                missing.touch()
                return None
            with response:
                encoded = response.headers.get('Content-Encoding', 'identity').lower()
                if encoded == 'gzip':
                    with gzip.GzipFile(fileobj=response) as stream:
                        store_stream(path, stream, digest)
                elif encoded == 'identity':
                    store_stream(path, response, digest, response.headers.get('Content-Length'))
                else:
                    raise ValueError('unexpected upstream encoding: ' + encoded)
    return path


def stored(target):
    return target in PACKED or (CACHE / hashlib.sha256(target.encode()).hexdigest()).is_file()


def patched_client(source, name):
    client = bytearray(source.read())
    if hashlib.sha256(client).hexdigest() != RUNTIME[name]:
        raise ValueError('Client patches require the pinned client build')
    for offset, instructions in NPC_LABEL_PATCHES[name]:
        expected = bytes.fromhex(instructions)
        end = offset + len(expected)
        if client[offset:end] != expected:
            raise ValueError('NPC label instructions do not match the pinned client build')
        client[offset:end] = b'\x01' * len(expected)  # WebAssembly nop
    for offset, expected, replacement in zip(
        MINIMAP_POSITION_PATCHES[name],
        ('42 88 80 80 80 10', '42 84 80 80 80 80 01'),
        ('42 80 80 80 80 10', '42 04 01 01 01 01 01'),
    ):
        instructions = bytes.fromhex(expected)
        end = offset + len(instructions)
        if client[offset:end] != instructions:
            raise ValueError('Minimap position instructions do not match the pinned client build')
        client[offset:end] = bytes.fromhex(replacement)
    return patch_screen_attack(client, name)


def shop_catalog():
    items = {}
    for target in sorted(path for path in PACKED if re.fullmatch(rf'/api/releases/{UUID}/cash-shop', path)):
        prefix = target.removesuffix('cash-shop')
        source = cache_file(target)
        for row in json.loads(source.read_bytes()).get('entries', []):
            item_id, category, token = row['item_id'], row.get('category'), row.get('icon_token')
            if (category not in SHOP_CATEGORIES or not token or item_id in items
                    or not row.get('name') or not 1000000 <= item_id < 1800000):
                continue
            asset = f'{prefix}assets/Character/{category.capitalize()}/{item_id:08d}.img'
            icon = prefix + 'scene-sprites/' + token
            if not (stored(asset) and stored(icon)):
                continue
            items[item_id] = {'id': item_id, 'name': row['name'], 'nameZh': SHOP_NAMES.get(str(item_id), ''),
                              'category': category, 'gender': row.get('gender', 2), 'price': 0, 'icon': icon, 'asset': asset}
    # Put bundled pieces first so the first page is immediately available.
    return {'items': sorted(items.values(), key=lambda item: item['asset'] not in PACKED)}


def field_available(map_id, release):
    number = str(map_id).zfill(9)
    return stored(f'/api/releases/{release}/assets/Map/Map/Map{number[0]}/{number}.img')


def local_metadata(map_id):
    visited = CACHE / 'play' / 'visited'
    if map_id is None:
        ids = list(BUNDLED)
        if visited.is_dir():
            ids.extend(p.name for p in visited.iterdir() if p.is_dir() and p.name not in BUNDLED)
        maps = []
        for key in ids:
            history = local_metadata(key)
            if history:
                revision = history['branches'][0]['revisions'][0]
                maps.append({'map_id': int(key), 'display_name': revision['name'],
                             'street_name': revision['street_name'], 'regional_names': []})
        return maps

    revisions = list(BUNDLED.get(map_id, []))
    for marker in sorted((visited / map_id).glob('*.json')):
        revisions.append(json.loads(marker.read_bytes()))
    branches = {}
    for revision in revisions:
        if field_available(map_id, revision['release_id']):
            branches.setdefault(revision['region_slug'], []).append(revision)
    if not branches:
        return None
    rows = [{'region_slug': region, 'revisions': sorted(versions, key=lambda r: r['released_on'] or '')}
            for region, versions in branches.items()]
    return {'map_id': int(map_id), 'display_name': rows[0]['revisions'][0]['name'], 'branches': rows}


def compact_metadata(data, map_id):
    if map_id is None:
        return [{k: row[k] for k in ('map_id', 'display_name', 'street_name', 'regional_names')}
                for row in data]
    branches = []
    for branch in data['branches']:
        revisions = [{key: row[key] for key in REVISION_FIELDS} for row in branch['revisions']]
        branches.append({'region_slug': branch['region_slug'], 'revisions': revisions})
    return {'map_id': data['map_id'], 'display_name': data['display_name'], 'branches': branches}


def archive_metadata(map_id=None):
    if OFFLINE:
        return local_metadata(map_id)
    url = '/api/maps/' + map_id if map_id is not None else '/api/maps?lang=en'
    path = CACHE / 'play' / ((map_id or 'catalog') + '.json')
    with LOCKS[hash(url) % len(LOCKS)]:
        cached = json.loads(path.read_bytes()) if path.is_file() else None
        if cached is not None and time.time() - path.stat().st_mtime < 3600:
            return cached
        request = Request(ARCHIVE + url, headers={'User-Agent': 'MapleStoryWeb/1.0', 'Accept-Encoding': 'gzip'})
        try:
            with UPSTREAM.open(request, timeout=15) as response:
                body = response.read()
                if response.headers.get('Content-Encoding') == 'gzip':
                    body = gzip.decompress(body)
                data = compact_metadata(json.loads(body), map_id)
        except (OSError, HTTPException, ValueError, EOFError) as error:
            if isinstance(error, HTTPError):
                error.close()
            if cached is not None:
                return cached
            local = local_metadata(map_id)
            if local or isinstance(error, HTTPError) and error.code == 404:
                return local
            raise
        path.parent.mkdir(parents=True, exist_ok=True)
        store_stream(path, io.BytesIO(json_bytes(data)))
        return data


def remember_field(map_id, release):
    if OFFLINE or any(r['release_id'] == release for r in BUNDLED.get(map_id, [])):
        return True
    if not field_available(map_id, release):
        return False
    marker = CACHE / 'play' / 'visited' / map_id / (release + '.json')
    if marker.is_file():
        return True
    history = archive_metadata(map_id)
    if history:
        for branch in history['branches']:
            for revision in branch['revisions']:
                if revision['release_id'] == release:
                    marker.parent.mkdir(parents=True, exist_ok=True)
                    store_stream(marker, io.BytesIO(json_bytes(revision)))
                    return True
    return False


def json_bytes(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


class Handler(BaseHTTPRequestHandler):
    def send_json(self, data):
        if data is None:
            self.send_error(404)
            return
        payload = json_bytes(data)
        self.send_response(200)
        self.send_header('Content-Type', MIME['json'])
        self.send_header('Content-Length', str(len(payload)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(payload)

    def do_POST(self):
        match = re.fullmatch(rf'/play/visited/({MAP_ID})/({UUID})', self.path)
        if not match:
            self.send_error(404)
            return
        try:
            if not remember_field(*match.groups()):
                self.send_error(404)
                return
            self.send_response(204)
            self.end_headers()
        except (OSError, HTTPException, ValueError, EOFError) as error:
            self.log_error('Could not record visited field: %s', error)
            self.send_error(502)

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            url = urlsplit(self.path)
            path = url.path
            wasm_client = None
            if path in ('/', '/legacy.html'):
                path = '/index.html'
            if re.fullmatch(rf'/shop/(?:{UUID}/)?catalog\.json', path):
                self.send_json(shop_catalog())
                return
            if path == '/play/mode.json':
                self.send_json({'offline': OFFLINE})
                return
            if path == '/play/catalog.json':
                self.send_json(archive_metadata())
                return
            history = re.fullmatch(rf'/play/maps/({MAP_ID})\.json', path)
            if history:
                self.send_json(archive_metadata(history[1]))
                return
            if path == '/favicon.ico' or re.fullmatch(r'/[a-zA-Z0-9_-]+\.(?:html|js|css|json|png)', path):
                file = PUBLIC / path[1:]
                mime = MIME[file.suffix[1:]]
            elif path.startswith('/game/client/') and path.removeprefix('/game/client/') in RUNTIME:
                if url.query not in ('', 'build=' + BUILD):
                    self.send_error(404, 'Unknown client build')
                    return
                name = path.removeprefix('/game/client/')
                file = cache_file(path + '?build=' + BUILD, RUNTIME[name])
                mime = MIME[name.split('.')[-1]]
                if name in NPC_LABEL_PATCHES:
                    wasm_client = name
            elif ASSET.fullmatch(path) and not url.scheme and not url.netloc:
                decoded = unquote(path)
                if any(part in ('.', '..') for part in decoded.split('/')) or '\\' in decoded:
                    self.send_error(400)
                    return
                file = cache_file(url.path + ('?' + url.query if url.query else ''))
                if '/scene-sprites/' in path:
                    mime = 'image/png'
                elif path.endswith('/warp-table'):
                    mime = 'text/plain'
                else:
                    mime = 'application/octet-stream'
            else:
                self.send_error(404)
                return
            if file is None or not file.is_file():
                self.send_error(404)
                return
            with file.open('rb') as source:
                payload = patched_client(source, wasm_client) if wasm_client else None
                self.send_response(200)
                self.send_header('Content-Type', mime)
                self.send_header('Content-Length', str(len(payload) if payload is not None else os.fstat(source.fileno()).st_size))
                if payload is not None:
                    self.send_header('Cache-Control', 'no-store')
                self.end_headers()
                if self.command != 'HEAD':
                    if payload is None:
                        shutil.copyfileobj(source, self.wfile)
                    else:
                        self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (OSError, HTTPException, ValueError, EOFError, zipfile.BadZipFile) as error:
            self.log_error('Resource unavailable: %s', error)
            self.send_error(502, 'Archive resource unavailable')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--offline', action='store_true', help='Only read assets from local files')
    args = parser.parse_args()
    OFFLINE = args.offline
    load_packs()
    with ThreadingHTTPServer(('127.0.0.1', args.port), Handler) as server:
        print(f'MapleStory: http://127.0.0.1:{server.server_port}', flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
