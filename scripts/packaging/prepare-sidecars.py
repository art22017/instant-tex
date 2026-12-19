#!/usr/bin/env python3
"""Prepare only pinned, verified release executables. Does not run or log in to either tool."""
import argparse, hashlib, os, pathlib, shutil, sys, tarfile, tempfile, urllib.request, zipfile
ROOT=pathlib.Path(__file__).resolve().parents[2]
C='https://github.com/openai/codex/releases/download/rust-v0.178.0/'
T='https://github.com/tectonic-typesetting/tectonic/releases/download/tectonic%400.17.0/'
# Official release archive and extracted program SHA-256 (both must match).
FILES={
 'windows': {
  'tectonic.exe':(T+'tectonic-0.17.0-x86_64-pc-windows-msvc.zip','tectonic.exe','f61ce51f0b0ade1015b7de7ef368541c5424e9756ecbd0d7af97d6d48030845f','99ffcfdbf1ebf8bdda9e791942e3d06aedb12463fddc33f07de6f5211c8bf08d'),
  'codex.exe':(C+'codex-x86_64-pc-windows-msvc.exe.tar.gz','codex-x86_64-pc-windows-msvc.exe','52cc3086f23ad3e4fa07caf1cd7a2611f1909989c98aa2a98196e8d7c88d7b66','6eec5fe53d543a96e588e4c21810824b31154770dea9dac1ad2c1d9c8a177c42')},
 'linux':{
  'tectonic':(T+'tectonic-0.17.0-x86_64-unknown-linux-musl.tar.gz','tectonic','8533d07f9ccbd7a65824b9e0459041bca34af1eb33daba48f59215593753a3b7','a98aa59ad5c1df39a6c9e56cbfc5088f2b11d6c179c0130b97998e4bd46a46da'),
  'codex':(C+'codex-x86_64-unknown-linux-musl.tar.gz','codex-x86_64-unknown-linux-musl','0509630fd2a65c6dd96b3bb6fdd7e3922c78899b324be86748f6fc3535b8705f','fd1a66f8a2b9da897fab5da8918ed8fa34c821e16ab15c1ecf3dc82dce89d3f4')}}
def digest(p):
 h=hashlib.sha256()
 with p.open('rb') as stream:
  for buf in iter(lambda:stream.read(1024*1024),b''): h.update(buf)
 return h.hexdigest()
def check(p,expected):
 if digest(p)!=expected: raise RuntimeError(f'SHA-256 mismatch: {p.name}')
def prepare(target,verify):
 dest=ROOT/'.bundle-inputs'/target; dest.mkdir(parents=True,exist_ok=True)
 for name,(url,member,packed,unpacked) in FILES[target].items():
  output=dest/name
  if output.is_file() and digest(output)==unpacked:
   print(f'{target}/{name}: verified'); continue
  if verify: raise RuntimeError(f'{target}/{name}: absent or invalid')
  with tempfile.TemporaryDirectory(dir=dest) as d:
   archive=pathlib.Path(d)/'archive'; tmp=pathlib.Path(d)/'payload'
   with urllib.request.urlopen(urllib.request.Request(url,headers={'User-Agent':'Instant-TeX-Build/1.1'}),timeout=120) as r, archive.open('wb') as out: shutil.copyfileobj(r,out,1024*1024)
   check(archive,packed)
   if url.endswith('.zip'):
    with zipfile.ZipFile(archive) as z, z.open(member) as src, tmp.open('wb') as out: shutil.copyfileobj(src,out,1024*1024)
   else:
    with tarfile.open(archive,mode='r:gz') as tar:
     m=tar.getmember(member)
     if not m.isfile(): raise RuntimeError('Expected a regular executable, not a link or directory')
     with tar.extractfile(m) as src, tmp.open('wb') as out: shutil.copyfileobj(src,out,1024*1024)
   check(tmp,unpacked); tmp.chmod(0o755); os.replace(tmp,output); print(f'{target}/{name}: prepared')
if __name__=='__main__':
 parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--platform',required=True,type=str.lower,choices=FILES);parser.add_argument('--verify-only',action='store_true');args=parser.parse_args();prepare(args.platform,args.verify_only)
