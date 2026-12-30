"""Build and package the Windows x64 app with a private runtime and local web UI."""
from pathlib import Path
import hashlib,json,os,sys,shutil,tarfile,zipfile,subprocess
from browser import web_build,out,version,root
cache=root/'.cache'
stage=cache/'win-final'/('Lunaria-'+version)
exe=stage/'Lunaria.exe'
lock=root/'scripts/win.lock.json'
def run(*args,**kw):subprocess.run([str(x) for x in args],check=True,**kw)
def fetch():
    for asset in json.loads(lock.read_text(encoding='utf8')):
        f=cache/asset['file'];f.parent.mkdir(parents=True,exist_ok=True)
        if not f.exists():
            run('curl.exe','-fsSL','--retry','3',asset['url'],'-o',str(f)+'.part')
            Path(str(f)+'.part').replace(f)
        if 'sha256:'+hashlib.sha256(f.read_bytes()).hexdigest()!=asset['digest']:raise RuntimeError(f)
    if not (cache/'package/win/x64/7za.exe').exists():
        run('tar.exe','xf',cache/'7z.tgz','-C',cache,'package/win/x64')
    if not (cache/'nsis/Bin/makensis.exe').exists():
        run(cache/'package/win/x64/7za.exe','x','-y',cache/'nsis-3.0.4.2.7z','-o'+str(cache/'nsis'))
def copytree(a,b):
    shutil.copytree(a,b,dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__','*.pyc','*.pyo','.DS_Store','data','downloads','vendor'))
def put(f,raw):
    f.parent.mkdir(exist_ok=True,parents=True);f.write_bytes(raw)
def stage_windows():
    fetch()
    if stage.exists():
        from tempfile import mkdtemp
        if stage.resolve().parent!=(cache/'win-final').resolve():raise ValueError('stage path')
        stage.rename(Path(mkdtemp(prefix='previous-win-',dir=cache))/stage.name)
    stage.mkdir(exist_ok=True,parents=True)
    with zipfile.ZipFile(cache/'electron-v45.8.2-win32-x64.zip') as z:
        for e in z.infolist():
            if e.is_dir() or e.filename.endswith('default_app.asar'):continue
            z.extract(e,stage)
    (stage/'electron.exe').rename(exe)
    run(cache/'rcedit-x64.exe',exe,'--set-icon',root/'assets/Lunaria.ico','--set-file-version',version+'.0',
        '--set-product-version',version+'.0','--set-version-string','ProductName','Lunaria',
        '--set-version-string','CompanyName','Lunaria','--set-version-string','OriginalFilename','Lunaria.exe',
        '--set-version-string','InternalName','Lunaria','--set-version-string','FileDescription','Lunaria Music Player')
    res=stage/'resources'
    runtime=res/'runtime'
    with tarfile.open(next(cache.glob('cpython-3.12*windows*.tar.gz'))) as py:
        for m in py:
            if not m.isfile() or any(p in m.name.lower() for p in ('/site-packages/','/scripts/','/__pycache__/','/idlelib/','/ensurepip/','/include/','/libs/')):continue
            f=runtime/m.name
            if not f.resolve().is_relative_to(runtime.resolve()):raise ValueError(m.name)
            put(f,py.extractfile(m).read())
    with zipfile.ZipFile(cache/'certifi.whl') as z:z.extractall(runtime/'vendor')
    for name in ['ffmpeg','ffprobe']:
        (runtime/'bin').mkdir(exist_ok=True)
        shutil.copyfile(cache/(name+'-win32-x64.exe'),runtime/'bin'/(name+'.exe'))
    notices=res/'Notices';notices.mkdir(exist_ok=True)
    for f in ['win32-x64.LICENSE','win32-x64.README']:shutil.copy(cache/f,notices)
    shutil.copy(lock,notices)
    update()
def update():
    res=stage/'resources';app=res/'app';app.mkdir(exist_ok=True,parents=True)
    meta=json.loads((root/'package.json').read_text(encoding='utf8'))
    (app/'package.json').write_text(json.dumps({k:meta[k] for k in ('name','main','version','productName')}),encoding='utf8')
    for name in ['app.js','index.html','quotes.js','styles.css','styles-candy.css','desktop.css']:shutil.copy(root/name,app)
    for folder in ['assets','electron','web']:copytree(root/folder,app/folder)
    copytree(root/'media_backend',res/'media_backend')
    from dependencies import install_dependencies
    install_dependencies(res)
    shutil.copy(root/'THIRD_PARTY_NOTICES.md',res/'media_backend/THIRD_PARTY_NOTICES.md')
    shutil.copy(web_build(),res/'Lunaria.html')
    put(stage/'Lunaria-Web.cmd',b'@echo off\r\nstart "" "%~dp0Lunaria.exe" --http\r\n')
    (stage/'使用说明.txt').write_text((root/'README.md').read_text(encoding='utf8'),encoding='utf-8-sig')
    for f in ['python/python.exe','python/python312.dll','python/vcruntime140.dll','bin/ffmpeg.exe','bin/ffprobe.exe','vendor/certifi/cacert.pem']:
        assert (res/'runtime'/f).exists(),f
    assert not (res/'default_app.asar').exists()
    print('Stage:',exe,flush=True)
def package():
    # Emit a precise uninstall manifest. Never recursively delete a user-selected directory.
    lines=[]
    for f in sorted(stage.rglob('*'),key=lambda f:-len(f.parts)):
        action='RMDir' if f.is_dir() else 'Delete'
        lines.append(action+' "$INSTDIR\\'+str(f.relative_to(stage)).replace('$','$$')+'"')
    manifest=cache/'win-remove-final.nsh'
    manifest.write_text('\n'.join(lines),encoding='utf-8-sig')
    setup=out/f'Lunaria-{version}-Windows-x64-Installer.exe'
    run(cache/'nsis/Bin/makensis.exe','/V2','/INPUTCHARSET','UTF8','/DVERSION='+version,'/DSTAGE='+str(stage),
        '/DICON='+str(root/'assets/Lunaria.ico'),'/DOUTPUT='+str(setup),'/DREMOVE='+str(manifest),root/'scripts/setup.nsi')
    print('Installer',setup.stat().st_size,flush=True)
    portable=out/f'Lunaria-{version}-Windows-x64.zip'
    with zipfile.ZipFile(portable,'w',zipfile.ZIP_DEFLATED,compresslevel=5) as z:
        for f in sorted(stage.rglob('*')):
            if f.is_file():z.write(f,f.relative_to(stage.parent).as_posix())
    with zipfile.ZipFile(portable) as z:assert z.testzip() is None
    print('Portable',portable.stat().st_size,flush=True)
if __name__=='__main__':
    option=sys.argv[1] if len(sys.argv)>1 else 'all'
    if option in ['all','stage']:stage_windows()
    if option=='update':update()
    if option in ['all','package']:package()
