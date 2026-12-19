"""Loopback-only host for an existing production build. No calls to real accounts
or filesystem dialogs. Native chooser/storage paths are disposable browser fixtures.
Usage: python3 tests/ui-session/serve.py --dist dist [--port 4178]
"""
import argparse, json, mimetypes, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HERE = Path(__file__).resolve().parent
class Host(ThreadingHTTPServer):
    daemon_threads = True
    def __init__(self, dist, port=0):
        self.dist = Path(dist).resolve(strict=True)
        self.entry = (self.dist/'index.html').read_bytes()
        marker = b'<title>'
        if marker not in self.entry: raise ValueError('not an Instant TeX distribution')
        self.entry = self.entry.replace(marker, b'<script src="/__fixture/bridge.js"></script>'+marker, 1)
        self.bridge = (HERE/'bridge.js').read_text().replace('__SYNTHETIC_ARTICLE__',json.dumps((HERE/'spring.tex').read_text(),ensure_ascii=False))
        super().__init__(('127.0.0.1',port), Handler)
    def origin(self): return f'http://127.0.0.1:{self.server_port}'
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_): pass
    def do_GET(self):
        if self.headers.get('Host') not in {f'127.0.0.1:{self.server.server_port}',f'localhost:{self.server.server_port}'}: return self.send_error(403)
        raw=unquote(urlsplit(self.path).path)
        if raw in ('/', '/index.html'):
            data, mime = self.server.entry,'text/html; charset=utf-8'
        elif raw=='/__fixture/bridge.js':
            data, mime = self.server.bridge.encode(),'text/javascript; charset=utf-8'
        elif raw=='/favicon.ico':
            self.send_response(204);self.end_headers();return
        elif raw.startswith('/assets/') or raw=='/export.html':
            fp=(self.server.dist/raw.lstrip('/')).resolve()
            if not fp.is_relative_to(self.server.dist) or not fp.is_file():return self.send_error(404)
            data, mime=fp.read_bytes(),mimetypes.guess_type(fp.name)[0] or 'application/octet-stream'
        else: return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type',mime);self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff');self.send_header('Content-Length',str(len(data)));self.end_headers()
        try:self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):pass
if __name__=='__main__':
    ap=argparse.ArgumentParser();ap.add_argument('--dist',type=Path,required=True);ap.add_argument('--port',type=int,default=4178);args=ap.parse_args()
    server=Host(args.dist,args.port);print(server.origin(),flush=True)
    try:server.serve_forever()
    except KeyboardInterrupt:pass
