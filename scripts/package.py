import json, plistlib, shutil, sys, hashlib, os, subprocess
from pathlib import Path
from stage import root,cache,version,write,run,sign,info
out=root/'dist'
out.mkdir(exist_ok=True,parents=True)
def digest(data):return hashlib.sha256(data).digest()
def install(src,dst):
    shutil.copytree(src,dst,dirs_exist_ok=True,ignore=shutil.ignore_patterns('__pycache__','*.pyc','data','downloads','vendor','.DS_Store','*.exe'))
def build(arch):
    p=cache/('mac-'+arch)
    contents=p/'Lunaria.app/Contents'
    res=contents/'Resources'
    app=res/'app'
    app.mkdir(exist_ok=True)
    for name in ['index.html','quotes.js','app.js','styles.css','styles-candy.css','desktop.css','package.json']:
        shutil.copyfile(root/name,app/name)
    for directory in ['assets','electron','web']:install(root/directory,app/directory)
    install(root/'media_backend',res/'media_backend')
    from dependencies import install_dependencies
    install_dependencies(res)
    package=(app/'package.json')
    data=json.loads(package.read_text(encoding='utf8'))
    package.write_text(json.dumps({k:data[k] for k in ['name','version','main','productName']},ensure_ascii=False),encoding='utf8')
    shutil.copyfile(root/'assets/Lunaria.icns',res/'electron.icns')
    shutil.copyfile(root/'README.md',res/'Notices/Lunaria.md')
    shutil.copyfile(root/'scripts/runtime.lock.json',res/'Notices/runtime.lock.json')
    modes=cache/(arch+'.json')
    manifest=json.loads(modes.read_text())
    assert (res/'runtime/python/bin/python3.12').is_file()
    assert not list(contents.rglob('*.exe'))
    # Resource envelopes use the POSIX representation, never NTFS link placeholders.
    f1={};f2={}
    for f in sorted(contents.rglob('*')):
        if not f.is_file():continue
        name=f.relative_to(contents).as_posix()
        if name in ('Info.plist','PkgInfo','MacOS/Lunaria') or name.startswith('_CodeSignature/'):continue
        raw=f.read_bytes()
        if name.startswith('Resources/'):f1[name]=hashlib.sha1(raw).digest()
        if manifest.get(f.relative_to(p).as_posix())==0o777:
            f2[name]={'symlink':raw.decode()}
        else:f2[name]={'hash2':digest(raw)}
    seal=contents/'_CodeSignature/CodeResources'
    write(seal,plistlib.dumps(dict(files=f1,files2=f2,rules={'^Resources/':True},
           rules2={'^.*':True,'^Info\\.plist$':dict(omit=True,weight=20),'^PkgInfo$':dict(omit=True,weight=20)})))
    main=contents/'MacOS/Lunaria'
    sign(main,contents/'Info.plist',seal)
    assert info(main)[1]
    label='Apple-Silicon' if arch=='arm64' else 'Intel'
    dest=out/('Lunaria-'+version+'-'+label+'.dmg')
    part=dest.with_suffix('.partial')
    print('Creating',dest.name,len(f2),'sealed resources',flush=True)
    run(cache/'writer.exe',p,modes,part)
    assert part.read_bytes()[-512:-508]==b'koly'
    part.replace(dest)
    print(dest.name,dest.stat().st_size,digest(dest.read_bytes()).hex(),flush=True)
    return dest
if __name__=='__main__':
    for arch in sys.argv[1:] or ['arm64','x64']:build(arch)
