"""Inline the browser edition and hash the JS blocks for a file-safe CSP."""
from pathlib import Path
import base64, hashlib, json, re
root=Path(__file__).resolve().parents[1]
version=json.loads((root/'package.json').read_text(encoding='utf8'))['version']
out=root/'dist'
out.mkdir(parents=True,exist_ok=True)
def read(name):return (root/name).read_text(encoding='utf8')
def web_build():
    html=read('index.html')
    styles='\n'.join(read(name) for name in ['styles.css','styles-candy.css','desktop.css','web/web.css'])
    scripts=[read(name).strip() for name in ['quotes.js','web/browser.js','app.js']]
    definitions={}
    for f in sorted((root/'assets').iterdir()):
        if f.suffix not in {'.png','.svg'}:continue
        mime='image/svg+xml' if f.suffix=='.svg' else 'image/png'
        data=base64.b64encode(f.read_bytes()).decode()
        key='--art-'+f.stem
        definitions[key]=[mime,data]
        pattern=r'''url\(['"]?(?:\./)?assets/'''+re.escape(f.name)+r'''['"]?\)'''
        styles=re.sub(pattern,'var('+key+')',styles)
        scripts=[re.sub(pattern,'var('+key+')',s) for s in scripts]
    assert 'url(assets/' not in styles and not any('</script' in s for s in scripts)
    html=re.sub(r'<link rel="stylesheet"[^>]+>\s*','',html)
    html=html.replace('</head>','<style>'+styles+'</style></head>')
    scripts.insert(0,"""(() => {
  const artwork="""+json.dumps(definitions)+""";
  for(const [key,[type,data]] of Object.entries(artwork)){
    const decoded=atob(data),bytes=new Uint8Array(decoded.length);
    for(let i=0;i<bytes.length;i++)bytes[i]=decoded.charCodeAt(i);
    const file=URL.createObjectURL(new Blob([bytes],{type}));
    document.documentElement.style.setProperty(key,'url("'+file+'")');
  }
})();""")
    html=re.sub(r'<script src="[^"]+"></script>', '',html)
    assert not re.search(r'<(?:link|script)\s+[^>]*(?:src|href)=',html)
    hashes=' '.join("'sha256-"+base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()+"'" for s in scripts)
    html=html.replace("script-src 'self'",'script-src '+hashes).replace("connect-src 'none'","connect-src 'self'")
    html=html.replace("img-src 'self' file: data: blob:", "img-src 'self' data: blob:").replace("media-src 'self' file: blob:","media-src 'self' blob:")
    html=html.replace('</body>','\n'.join('<script>'+s+'</script>' for s in scripts)+'</body>')
    dest=out/f'Lunaria-{version}.html'
    html=html.replace('<!doctype html>', '<!doctype html>\n<!--\n'+read('LICENSE')+'-->')
    dest.write_bytes(html.encode('utf8'))
    print('Single HTML',dest.stat().st_size)
    return dest
if __name__=='__main__':web_build()
