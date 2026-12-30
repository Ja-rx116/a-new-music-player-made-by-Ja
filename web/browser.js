(() => {
  'use strict';
  if (window.lunariaDesktop) return;
  const $ = id => document.getElementById(id);
  const fragment = new URLSearchParams(location.hash.slice(1));
  const served = location.protocol === 'http:' && location.hostname === '127.0.0.1';
  const sessionKey = 'lunaria-bridge-session';
  if (served && fragment.has('session')) {
    sessionStorage.setItem(sessionKey, fragment.get('session'));
    history.replaceState(null, '', location.pathname);
  }
  const token = served && sessionStorage.getItem(sessionKey);
  if (token) {
    document.title='Lunaria · 浏览器版';
    window.lunariaDesktop = {http:true, invoke:async(op,args)=>{
      if(op==='paste')return navigator.clipboard.readText();
      const res = await fetch('/api', {method:'POST', cache:'no-store',
        headers:{'Content-Type':'application/json','X-Lunaria':token},
        body:JSON.stringify({op,args})});
      if(res.status===403)throw Error('连接已过期，请从 Lunaria 的网页模式窗口重新打开。');
      const result=await res.json();
      if(!result.ok)throw Error(result.error||'本机服务不可用。');
      return result.data;
    }};
    return;
  }
  // Local-only edition. Persist copies of chosen files, never their revocable blob URLs.
  document.documentElement.classList.add('local-web');
  document.title='Lunaria · 单文件版';
  $('revealFolder').textContent='导出歌单信息';
  $('chooseFolderSettings').hidden=true;
  $('loginForm').querySelector('.remember-line').lastChild.textContent=' 在这个浏览器中记住我';
  document.querySelector('.about-group p').textContent='单文件版将音乐和背景保存在这个浏览器中。移动 HTML 文件、切换浏览器或清理站点数据可能使这些记录不可用。请保留原始音乐文件。';
  document.querySelector('#view-library .heading-sub').textContent='导入的副本保存在本浏览器。请保留原始文件。';
  document.querySelector('#view-downloads .heading-sub').textContent='输入歌名和歌手，选择要前往的音乐网站。';
  document.querySelector('#view-downloads h1').textContent='去找一首歌';
  document.querySelector('#across button').textContent='打开搜索页';
  document.querySelector('#view-downloads .search-pref label').hidden=true;
  $('siteToOpen').insertAdjacentHTML('beforebegin','<span>默认打开的平台</span>');
  $('platforms').insertAdjacentHTML('afterend','<div class="browser-tip"><h3>想自动识别多个版本？</h3><p>这个 HTML 文件可以离线听歌、存歌单、记日程。自动识别链接和转码需要本地组件。仅在你有权使用且平台允许的情况下使用桌面组件。搜索词会发送到所选网站。</p><button class="outline-button" data-view-link="library">去导入本地音乐</button></div>');
  const pages={
    qq:q=>'https://y.qq.com/n/ryqq/search?w='+q,
    netease:q=>'https://music.163.com/#/search/m/?s='+q+'&type=1',
    bili:q=>'https://search.bilibili.com/all?keyword='+q,
    douyin:q=>'https://www.douyin.com/search/'+q+'?type=video'
  };
  const db=new Promise((resolve,reject)=>{
    const req=indexedDB.open('LunariaWeb-v1',1);
    req.onupgradeneeded=()=>{
      req.result.createObjectStore('files',{keyPath:'id'});
      req.result.createObjectStore('settings');
    };
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(Error('浏览器没有授予本地存储权限。请使用普通浏览窗口。'));
  });
  async function access(store,mode,work){
    const database=await db;
    return new Promise((resolve,reject)=>{
      const tr=database.transaction(store,mode);
      const req=work(tr.objectStore(store));
      tr.oncomplete=()=>resolve(req?.result);
      tr.onabort=()=>reject(Error('保存失败，请检查浏览器的可用空间。'));
      tr.onerror=()=>reject(Error('浏览器无法读写本地音乐库。'));
    });
  }
  const get=k=>access('settings','readonly',s=>s.get(k));
  const set=(k,v)=>access('settings','readwrite',s=>s.put(v,k));
  const urls=new Map();
  function url(id,blob){
    if(!urls.has(id))urls.set(id,URL.createObjectURL(blob));
    return urls.get(id);
  }
  function pick(directory=false,picture=false){
    return new Promise(resolve=>{
      const el=document.createElement('input');
      el.type='file';el.multiple=!picture;
      if(directory)el.webkitdirectory=true;
      el.accept=picture?'image/png,image/jpeg,image/webp,image/gif':'audio/*,video/mp4,video/webm,.flac,.m4a,.opus';
      el.oncancel=()=>resolve([]);
      el.onchange=()=>resolve(Array.from(el.files));
      el.click();
    });
  }
  const safeFile=f=>/\.(mp3|mp4|webm|m4a|m4v|aac|flac|wav|ogg|opus|mov)$/i.test(f.name);
  const folder='浏览器本地音乐库';
  let user='';
  async function invoke(op,a={}){
    if(op==='profile'){
      user=await get('name')||'';
      const image=await get('wall');
      return {name:user,wall:image?url('wall',image):null};
    }
    if(op==='login'){
      if(!a.name?.trim()||a.name.length>36)throw Error('请填写 1 至 36 字的昵称。');
      user=a.name.trim();
      await set('name',a.remember?user:'');
      return user;
    }
    if(!user)throw Error('请先登录。');
    switch(op){
      case 'wall':{
        const [image]=await pick(false,true);
        if(!image)return null;
        if(!/^image\/(png|jpeg|webp|gif)$/.test(image.type))throw Error('请选择图片。');
        await set('wall',image);
        if(urls.has('wall'))URL.revokeObjectURL(urls.get('wall'));
        urls.delete('wall');
        return url('wall',image);
      }
      case 'import':{
        const files=(await pick(a.directory)).filter(safeFile);
        if(!files.length)return null;
        const rows=files.map(file=>({id:crypto.randomUUID(),name:file.name,added:Date.now(),file}));
        await access('files','readwrite',s=>{for(const r of rows)s.put(r);});
        return {count:rows.length};
      }
      case 'library':{
        const [items,metadata]=await Promise.all([access('files','readonly',s=>s.getAll()),get('meta')]);
        return {folder,playlists:metadata?.playlists,current:metadata?.current,
          tracks:items.sort((a,b)=>b.added-a.added).map(({id,name,added,file})=>({
            id,title:name.replace(/\.[^.]+$/,''),artist:'本地音乐',album:name.split('.').pop().toUpperCase(),added,
            date:new Date(added).toLocaleDateString('zh-CN'),size:file.size,url:url(id,file),
            ...metadata?.songs?.[id]
          }))};
      }
      case 'save':return set('meta',a);
      case 'reveal':{
        const library=await invoke('library');
        const entries=(library.playlists||[]).map(p=>({name:p.name,tracks:p.trackIds.map(id=>library.tracks.find(t=>t.id===id)?.title).filter(Boolean)}));
        const link=document.createElement('a');
        link.download='Lunaria-歌单.json';
        link.href=URL.createObjectURL(new Blob([JSON.stringify(entries,null,2)],{type:'application/json'}));
        link.click();setTimeout(()=>URL.revokeObjectURL(link.href),60000);return '';
      }
      case 'openSite':{
        if(!Object.hasOwn(pages,a.key)||!a.query?.trim())throw Error('请输入歌名或歌手。');
        window.open(pages[a.key](encodeURIComponent(a.query.trim())),'_blank','noopener,noreferrer');return;
      }
      case 'resetSearch':return;
      default:throw Error('请在已配置 MediaGrab 的桌面版或本机网页模式使用此功能。');
    }
  }
  window.lunariaDesktop={localWeb:true,invoke};
})();
