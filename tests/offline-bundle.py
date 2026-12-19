"""Unix smoke test for the native package-consent boundary (no internet needed).
python tests/offline-bundle.py [--cache /path/to/tectonic-cache]
Optional --cache is a warmed Tectonic v33 cache (contains bundles/ and formats/)
for the included two-page calibration document. It is only read, never modified.
"""
import argparse, http.server, os, pathlib, shutil, subprocess, tempfile, threading

BASE=pathlib.Path(__file__).resolve().parents[1]
PRE=(BASE/'tests/fixtures/bidirectional-sync.tex').read_text()
DEFAULT='https://relay.fullyjustified.net/default_bundle_v33.tar'
def key(s):return ''.join(c if c.isascii() and (c.isalnum() or c in ' _-.') else f',{ord(c)},' for c in s)
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--cache',type=pathlib.Path)
    args=parser.parse_args();binary=shutil.which(os.environ.get('INSTANT_TEX_TEST_ENGINE','tectonic'))
    assert binary,'Tectonic 0.17.0 is required';requests=[]
    class Sink(http.server.BaseHTTPRequestHandler):
        def log_message(self,*a):pass
        def do_GET(self):requests.append(self.path);self.send_error(404)
        def do_HEAD(self):requests.append(self.path);self.send_error(404)
        def do_CONNECT(self):requests.append(self.path);self.send_error(502)
    sink=http.server.ThreadingHTTPServer(('127.0.0.1',0),Sink)
    thread=threading.Thread(target=sink.serve_forever,daemon=True);thread.start()
    try:
        # The configured package endpoint itself belongs to the test and cannot
        # forward. The consent-positive control proves that it records a real request.
        with tempfile.TemporaryDirectory() as temp:
            top=pathlib.Path(temp);src=top/'job';src.mkdir();(src/'main.tex').write_text(PRE)
            cache=top/'cache';cache.mkdir();cfg=top/'config/tectonic';cfg.mkdir(parents=True)
            home=top/'home';home.mkdir();bindir=top/'bin';bindir.mkdir()
            r=top/'native';subprocess.run([os.environ.get('RUSTC','rustc'),'--edition=2021',str(BASE/'tests/native-compile.rs'),'-o',str(r)],check=True)
            url=f'http://127.0.0.1:{sink.server_port}/only-this-test.tar';config=cfg/'config.toml';config.write_text(f'[[default_bundles]]\nurl = "{url}"\n')
            before=config.read_bytes();spawns=top/'spawn.log';shim=bindir/'tectonic'
            import shlex
            shim.write_text(f'#!/bin/sh\nprintf "%s\\n" "$*" >> {shlex.quote(str(spawns))}\nexec {shlex.quote(binary)} "$@"\n');shim.chmod(0o700)
            env={**os.environ,'PATH':str(bindir)+':'+os.environ['PATH'],'HOME':str(home),'XDG_CONFIG_HOME':str(cfg.parent),'XDG_CACHE_HOME':str(top/'xdg-cache'),'TECTONIC_CACHE_DIR':str(cache)}
            for v in list(env):
                if v.lower().endswith('_proxy') or v=='INSTANT_TEX_OFFLINE_BUNDLE':env.pop(v)
            def run(*arg,overrides=None):
                return subprocess.run([str(r),str(src),*arg],env={**env,**(overrides or {})},capture_output=True,timeout=40)
            assert run().returncode and not spawns.exists() and not requests and list(cache.iterdir())==[]
            if args.cache:
                original=args.cache.resolve();digest=(original/'bundles/hashes'/key(DEFAULT)).read_text().strip()
                assert len(digest)==64 and all(c in '0123456789abcdef' for c in digest)
                # No index file, no freshness lock: BundleCache::new and ensure_index
                # would both be allowed to contact the server under bare --only-cached.
                hashes=cache/'bundles/hashes';hashes.mkdir(parents=True)
                (hashes/key(url)).write_text(digest+'\n')
                data=cache/'bundles/data'/digest;shutil.copytree(original/'bundles/data'/digest,data)
                if (original/'formats').is_dir():shutil.copytree(original/'formats',cache/'formats')
                no_net=run();assert not no_net.returncode,no_net.stderr.decode()
                assert (src/'main.pdf').read_bytes().startswith(b'%PDF-') and (src/'main.synctex.gz').stat().st_size>30
                assert not requests and '--bundle ./.instant-tex-bundle' in spawns.read_text() and not (src/'.instant-tex-bundle').exists()
                # Select a different custom source after a successful warm run. F5
                # must not silently reuse the first bundle's bytes.
                config.write_text(f'[[default_bundles]]\nurl="{url}.different"\n');prev=spawns.read_text()
                assert run().returncode and spawns.read_text()==prev and not requests
                config.write_bytes(before)
                # A missing requested package fails as a local lookup. It never
                # re-enters the old remote backend just to retrieve a single file.
                (src/'main.tex').write_text(PRE.replace('\\begin{document}',r'\usepackage{instant-offline-impossible}'+'\n'+r'\begin{document}'))
                bad=run();assert bad.returncode and b'instant-offline-impossible' in bad.stderr and not requests
                assert not (src/'.instant-tex-bundle').exists()
            # Positive control with a separately empty cache. Every network route
            # belongs to this loopback server and it cannot forward any traffic.
            positive=top/'positive';positive.mkdir()
            permitted=run('--warm',overrides={'TECTONIC_CACHE_DIR':str(positive)})
            assert permitted.returncode and requests,(permitted.stderr.decode(),requests)
            assert config.read_bytes()==before
            print(f'PASS: cold cache blocked before compiler spawn; optional warm check={bool(args.cache)}; only opt-in reached the loopback sink ({len(requests)} requests).')
    finally:sink.shutdown();sink.server_close();thread.join()
if __name__=='__main__':main()
