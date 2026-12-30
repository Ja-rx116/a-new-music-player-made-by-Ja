"""Prepare a pinned, local build toolchain. Windows x64, Python 3.11+."""
import json, os, subprocess as sp, hashlib, shutil, zipfile, tarfile
from pathlib import Path
root=Path(__file__).resolve().parents[1]
cache=root/'.cache'
cache.mkdir(exist_ok=True)
def run(*args,**kw): sp.run(args,check=True,**kw)
def prepare():
    for d in json.loads((root/'scripts/runtime.lock.json').read_text()):
        f=cache/d['file']
        if not f.exists():
            run('curl.exe','-fsSL','--retry','3',d['url'],'-o',str(f)+'.part')
            Path(str(f)+'.part').replace(f)
        if 'sha256:'+hashlib.sha256(f.read_bytes()).hexdigest()!=d['digest']:
            raise RuntimeError(f'Unexpected checksum: {f}')
    if not (cache/'go/bin/go.exe').exists():run('tar.exe','xf',cache/'go.zip','-C',cache)
    if not (cache/'package/win/x64/7za.exe').exists():run('tar.exe','xf',cache/'7z.tgz','-C',cache,'package/win/x64')
    if not list((cache/'codesign').rglob('rcodesign.exe')):
        zipfile.ZipFile(next(cache.glob('apple-codesign*.zip'))).extractall(cache/'codesign')
    zipfile.ZipFile(cache/'godmg.zip').extractall(cache)
    src=next((cache/'github.com/jetbrains').glob('go-dmg-writer@*'))
    file=src/'dmg.go'
    code=file.read_text().replace('parentPath := filepath.Dir(path)','info = sourceInfo{info, path}\n\t\tparentPath := filepath.Dir(path)').replace('target, err := os.Readlink(p.path)','raw, err := os.ReadFile(p.path)\n\t\t\ttarget := string(raw)')
    file.write_text(code+'''
// Modified for Lunaria. Preserve UNIX modes and links when staging on NTFS.
var SourceModes=map[string]os.FileMode{}
type sourceInfo struct { os.FileInfo; path string }
func (s sourceInfo) Mode() os.FileMode {
 if s.IsDir() { return os.ModeDir|0755 }
 if mode, ok:=SourceModes[s.path];ok{
  if mode==0777{return os.ModeSymlink|0777}
  return mode
 }
 return 0644
}
''')
    (src/'cmd').mkdir(exist_ok=True)
    shutil.copy(root/'scripts/writer.go',src/'cmd/lunaria.go')
    run(cache/'go/bin/go.exe','build','-o',cache/'writer.exe','./cmd/lunaria.go',cwd=src,env=dict(os.environ,GOCACHE=str(cache/'buildcache'),GOPATH=str(cache/'gp'),GOTELEMETRY='off'))
if __name__=='__main__':prepare()
