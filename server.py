"""Serve the standalone game and cache the Archive resources it requests."""

import argparse
import gzip
import hashlib
import os
import shutil
import tempfile
import threading
import zipfile
from http.client import HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / 'public'
CACHE = ROOT / '.cache'
ARCHIVE = 'https://maplearchive.app'
RELEASE = '798b9729-694f-45fa-9867-b2ebd736c83d'
BUILD = '043606d39b4f72de'
RUNTIME = {
    'acgame_client.js': '0e4d414d74df3b3c170199171cc4dad25077d775d7eac84436b48b355115a12b',
    'acgame_client.wasm': '3d29238ebc9796a7fa7fdb0c8c5bdd37ab0bbd96c366c9d4ccdcd953a43c3982',
    'acgame_client_jspi.js': '4b9130ffa887048e2f4444ff783e96e3649609dcace0d8b5ef70094791f0c933',
    'acgame_client_jspi.wasm': '24d57ae5ea344428bafaef212497df751c6d939cff97cc9785c9197153ccfa38',
    'acgame_client.data': '68904d0d89e8becec81bae7b973ff0bb392ac8cd16d99f90404f6e6a0850b8c0',
}
STATIC = {'/': 'index.html', '/index.html': 'index.html', '/style.css': 'style.css', '/game.js': 'game.js',
          '/maps.json': 'maps.json'}
MIME = {'html': 'text/html; charset=utf-8', 'css': 'text/css', 'js': 'text/javascript',
        'wasm': 'application/wasm', 'data': 'application/octet-stream', 'json': 'application/json; charset=utf-8'}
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
    for path in sorted(resources.glob('*.zip')):
        with zipfile.ZipFile(path) as pack:
            for name in pack.namelist():
                if not name.endswith('/'):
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


class Handler(BaseHTTPRequestHandler):
    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            url = urlsplit(self.path)
            path = url.path
            if path == '/favicon.ico':
                self.send_response(204)
                self.end_headers()
                return
            if path in STATIC:
                file = PUBLIC / STATIC[path]
                mime = MIME[file.suffix[1:]]
            elif path.startswith('/game/client/') and path.removeprefix('/game/client/') in RUNTIME:
                if url.query not in ('', 'build=' + BUILD):
                    self.send_error(404, 'Unknown client build')
                    return
                name = path.removeprefix('/game/client/')
                file = cache_file(path + '?build=' + BUILD, RUNTIME[name])
                mime = MIME[name.split('.')[-1]]
            elif path.startswith('/api/releases/' + RELEASE + '/') and not url.scheme and not url.netloc:
                decoded = unquote(path)
                if any(part in ('.', '..') for part in decoded.split('/')) or '\\' in decoded:
                    self.send_error(400)
                    return
                file = cache_file(url.path + ('?' + url.query if url.query else ''))
                mime = 'text/plain' if path.endswith('/warp-table') else 'application/octet-stream'
            else:
                self.send_error(404)
                return
            if file is None or not file.is_file():
                self.send_error(404)
                return
            with file.open('rb') as source:
                self.send_response(200)
                self.send_header('Content-Type', mime)
                self.send_header('Content-Length', str(os.fstat(source.fileno()).st_size))
                self.end_headers()
                if self.command != 'HEAD':
                    shutil.copyfileobj(source, self.wfile)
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
