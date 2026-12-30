"""Build a Mac app tree and carry POSIX metadata separately on Windows."""
from pathlib import Path
import hashlib, plistlib, gzip, struct, tarfile, zipfile, json, shutil, subprocess, sys
from tools import cache,root,run
version=json.loads((root/'package.json').read_text())['version']
def info(f):
    with f.open('rb') as stream: b=stream.read(65536)
    if b[:4]!=b'\xcf\xfa\xed\xfe':return
    pos=32
    loads=[];sig=False;minimum=0
    for _ in range(struct.unpack_from('<I',b,16)[0]):
        cmd,n=struct.unpack_from('<II',b,pos)
        if cmd in (12,24,0x80000018,0x8000001f,0x80000023):
            loads.append(b[pos+24:pos+n].split(b'\0')[0].decode())
        if cmd==29:sig=True
        if cmd in (50,36):minimum=struct.unpack_from('<I',b,pos+(12 if cmd==50 else 8))[0]
        pos+=n
    return b[4],sig,minimum,loads

def sign(binary,plist=None,resources=None):
    args=[next((cache/'codesign').rglob('rcodesign.exe')),'sign']
    if plist:
        args+=['--info-plist-file',plist,'--binary-identifier',plistlib.loads(plist.read_bytes())['CFBundleIdentifier']]
    if resources:args+=['--code-resources-file',resources]
    res=subprocess.run([*args,binary],capture_output=True)
    if res.returncode:raise RuntimeError(str(binary)+' '+res.stderr.decode(errors='replace')[-900:])
def write(f,b):
    f.parent.mkdir(exist_ok=True,parents=True)
    f.write_bytes(b)
def base(arch):
    p=cache/('mac-'+arch)
    # Always start from a new staging tree to avoid shipping stale local files.
    if p.exists():
        assert p.resolve().parent==cache.resolve() and arch in ('arm64','x64')
        from tempfile import mkdtemp
        p.rename(Path(mkdtemp(prefix='previous-',dir=cache))/p.name)
    contents=p/'Lunaria.app/Contents'
    res=contents/'Resources'
    modes={'Applications':0o777}
    write(p/'Applications',b'/Applications')
    def put(f,data,mode):
        if not f.resolve().is_relative_to(p):raise ValueError(f)
        write(f,data)
        if mode:modes[f.relative_to(p).as_posix()]=mode
    with zipfile.ZipFile(next(cache.glob('electron-*-darwin-'+arch+'.zip'))) as z:
        for e in z.infolist():
            if e.is_dir() or e.filename.endswith('default_app.asar'):continue
            name=e.filename.replace('Electron.app/Contents/','').replace('Electron Helper','Lunaria Helper').replace('MacOS/Electron','MacOS/Lunaria')
            f=(contents/name if e.filename.startswith('Electron.app/') else res/'Notices/Electron'/name)
            mode=e.external_attr>>16
            put(f,z.read(e),0o777 if mode>>12==10 else 0o755 if mode&0o111 else 0)
    for plist in [contents/'Info.plist',*contents.glob('Frameworks/*.app/Contents/Info.plist')]:
        data=plistlib.loads(plist.read_bytes())
        exe=data.get('CFBundleExecutable',plist.parent.parent.stem).replace('Electron','Lunaria')
        suffix=exe.split('(')[-1].strip(')').lower() if '(' in exe else ''
        data.update(CFBundleExecutable=exe,CFBundleName=exe,CFBundleDisplayName=exe,
            CFBundleIdentifier='com.lunaria.player'+('' if exe=='Lunaria' else '.helper'+('.'+suffix if suffix else '')),
            CFBundleShortVersionString=version,CFBundleVersion=version,LSApplicationCategoryType='public.app-category.music')
        data.pop('ElectronAsarIntegrity',None)
        for key in list(data):
            if key.endswith('UsageDescription'):data.pop(key)
        write(plist,plistlib.dumps(data))
    if (root/'assets/Lunaria.icns').exists():shutil.copyfile(root/'assets/Lunaria.icns',res/'electron.icns')
    runtime=res/'runtime'
    for name in ['ffmpeg','ffprobe']:
        put(runtime/'bin'/name,gzip.open(cache/f'{name}-darwin-{arch}.gz').read(),0o755)
    for suffix in ['README','LICENSE']:write(res/'Notices'/('FFmpeg.'+suffix),(cache/f'darwin-{arch}.{suffix}').read_bytes())
    triplet='aarch64' if arch=='arm64' else 'x86_64'
    with tarfile.open(next(cache.glob('cpython-*'+triplet+'*.tar.gz'))) as t:
        for member in t:
            name=member.name
            if not member.isfile():continue
            if not (name=='python/bin/python3.12' or name.startswith('python/lib/')):continue
            if any(ex in name for ex in ('/site-packages/','/__pycache__/','/idlelib/','/ensurepip/','/config-3.12','/pkgconfig/')):continue
            put(runtime/name,t.extractfile(member).read(),0o755 if member.mode&0o111 else 0)
    with zipfile.ZipFile(cache/'certifi.whl') as z:
        for f in z.namelist():
            if not f.endswith('/'):put(runtime/'vendor'/f,z.read(f),0)
    n=0;mins=set();deps=set()
    for f in contents.rglob('*'):
        if not f.is_file():continue
        meta=info(f)
        if not meta:continue
        cpu,signed,minimum,loads=meta
        assert cpu==(12 if arch=='arm64' else 7),(f,cpu)
        n+=1;mins.add(hex(minimum))
        deps.update(l for l in loads if not l.startswith(('/System/','/usr/lib/','@')))
        modes[f.relative_to(p).as_posix()]=0o755
        if f==contents/'MacOS/Lunaria':continue
        if f.parent.name=='MacOS':sign(f,f.parent.parent/'Info.plist')
        elif not signed:sign(f)
        assert info(f)[1],f
    assert not deps,deps
    print(arch,n,'Mach-O files',mins,flush=True)
    (cache/(arch+'.json')).write_text(json.dumps(modes,indent=1))
if __name__=='__main__':
    for arch in sys.argv[1:] or ['arm64','x64']:base(arch)
